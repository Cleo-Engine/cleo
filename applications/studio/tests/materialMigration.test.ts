import { describe, it, expect, beforeAll } from 'vitest'
import { Material, Node, Model, ModelNode, Geometry, setGLContext, setDevice, WebGL2Device } from 'cleo'
import { linkedMaterialIds, migrateLibraries, migrateSceneMaterialLinks, relinkCreatorCopies, rewriteMaterialLinks } from '../src/utils/materialMigration'
import { buildInstanceAsset, deterministicInstanceId, isMaterialInstance } from '../src/utils/materialInstances'
import { applyMaterialAsset, getMaterialIdsOf, type MaterialAsset } from '../src/utils/materials'
import { markOwnSlot, ownSlots } from '../src/utils/copyMaterials'
import type { ModelAsset } from '../src/utils/models'
import type { Template } from '../src/utils/templates'

/**
 * Opening a project converts every model's links to plain materials into links to material instances
 * (utils/materialMigration.ts). What has to hold: each owner gets one instance per material, a second run makes
 * nothing new, a placed copy keeps wearing what its model gives it, and what a copy wore of its own stays its own.
 */

const mat = (id: string, name = id): MaterialAsset => ({ id, name, material: Material.PBR({}).serialize(), textureIds: [], thumbnail: '' })
const v = (value: string) => ({ type: 'string', value })
const node = (name: string, variables: Record<string, unknown> = {}, children: any[] = []) => ({ name, variables, children })

const bricks = mat('bricks', 'Bricks')
const wood = mat('wood', 'Wood')
const crate: ModelAsset = {
  id: 'crate', name: 'Crate', thumbnail: '', materialIds: ['bricks'],
  nodeJson: node('Crate', {}, [node('Body', { __materialId: v('bricks'), __materialIds: v('["bricks"]') })]),
  lods: [{ distance: 20, generated: true, nodeJson: node('Body LOD1', { __lodMaterialId: v('bricks'), __lodLevel: v('1') }) }],
}

describe('libraries', () => {
  it('gives each model one instance per plain material, and relinks its levels and list', () => {
    const out = migrateLibraries({ materials: [bricks, wood], models: [crate], templates: [] })
    const id = deterministicInstanceId('model', 'crate', 'bricks')
    const inst = out.materials.find(m => m.id === id)
    expect(isMaterialInstance(inst)).toBe(true)
    expect(inst!.name).toBe('Bricks · Crate')
    expect(out.made).toBe(1)
    const model = out.models[0]
    expect([...linkedMaterialIds(model.nodeJson)]).toEqual([id])
    expect([...linkedMaterialIds(model.lods![0].nodeJson)]).toEqual([id])
    expect(model.materialIds).toEqual([id])
    // The input is untouched.
    expect([...linkedMaterialIds(crate.nodeJson)]).toEqual(['bricks'])
  })

  it('makes nothing more on a second run', () => {
    const first = migrateLibraries({ materials: [bricks, wood], models: [crate], templates: [] })
    const second = migrateLibraries(first)
    expect(second.made).toBe(0)
    expect(second.models[0]).toBe(first.models[0])
    expect(second.materials.length).toBe(first.materials.length)
  })

  it('points a template copy of a Creator model at the instance its sync made, and leaves it direct before that', () => {
    const bark = mat('cr_tree_bark', 'Tree Bark')
    const tree: ModelAsset = { id: 'cr_tree', name: 'Tree', thumbnail: '', materialIds: ['cr_tree_bark'],
      nodeJson: node('Tree', { __modelId: v('cr_tree') }, [node('Bark', { __materialId: v('cr_tree_bark') })]) }
    const tpl: Template = { id: 'grove', name: 'Grove', nodeJson: node('Grove', {}, [tree.nodeJson]) } as any
    const before = migrateLibraries({ materials: [bark], models: [tree], templates: [tpl] })
    expect(before.made).toBe(0)
    expect([...linkedMaterialIds(before.templates[0].nodeJson)]).toEqual(['cr_tree_bark'])
    const inst = buildInstanceAsset(bark, { id: deterministicInstanceId('model', 'cr_tree', 'cr_tree_bark'), name: 'Tree Bark Instance', owner: { kind: 'model', id: 'cr_tree', name: 'Tree' } })
    const after = migrateLibraries({ materials: [bark, inst], models: [tree], templates: [tpl] })
    expect(after.made).toBe(0)
    expect([...linkedMaterialIds(after.templates[0].nodeJson)]).toEqual([inst.id])
  })

  it('leaves Cleo Creator models alone', () => {
    const creator = { ...crate, id: 'cr_tree' }
    const out = migrateLibraries({ materials: [bricks], models: [creator], templates: [] })
    expect(out.made).toBe(0)
    expect(out.models[0]).toBe(creator)
  })

  it('points a template copy of a model at the model\'s instance, and the template\'s own links at its own', () => {
    const tpl: Template = {
      id: 'house', name: 'House', scripts: {},
      nodeJson: node('House', {}, [
        node('Crate', { __modelId: v('crate') }, [node('Body', { __materialId: v('bricks') })]),
        node('Floor', { __materialId: v('wood') }),
      ]),
    }
    const out = migrateLibraries({ materials: [bricks, wood], models: [crate], templates: [tpl] })
    const json = out.templates[0].nodeJson
    expect(json.children[0].children[0].variables.__materialId.value).toBe(deterministicInstanceId('model', 'crate', 'bricks'))
    expect(json.children[1].variables.__materialId.value).toBe(deterministicInstanceId('template', 'house', 'wood'))
  })

  it('lets a variant inherit its base\'s instance, and gives its own changes its own', () => {
    const base: Template = { id: 'base', name: 'Base', scripts: {}, nodeJson: node('Root', { __materialId: v('bricks') }, [node('Lid', { __materialId: v('wood') })]) }
    const variant: Template = {
      id: 'var', name: 'Var', scripts: {},
      nodeJson: node('Root', { __materialId: v('bricks') }, [node('Lid', { __materialId: v('bricks') })]),
      variant: { baseTemplateId: 'base', diff: { version: 2, nodes: { Lid: { merge: { variables: { __materialId: v('bricks') } } } }, added: [], removed: [], scripts: {} } as any },
    }
    const out = migrateLibraries({ materials: [bricks, wood], models: [], templates: [variant, base] })
    const v2 = out.templates.find(t => t.id === 'var')!
    // Both of the variant's links name bricks, which its diff links: the variant's own instance.
    const own = deterministicInstanceId('template', 'var', 'bricks')
    expect(v2.nodeJson.variables.__materialId.value).toBe(own)
    expect((v2.variant!.diff as any).nodes.Lid.merge.variables.__materialId.value).toBe(own)
    const b2 = out.templates.find(t => t.id === 'base')!
    expect(b2.nodeJson.children[0].variables.__materialId.value).toBe(deterministicInstanceId('template', 'base', 'wood'))
  })

  it('takes in a parent changed outside Studio', () => {
    const inst = buildInstanceAsset(bricks, { id: 'i', name: 'i', overrides: { roughness: 0.2 } })
    const changed = { ...bricks, material: { ...bricks.material, metallic: 0.7 } }
    const out = migrateLibraries({ materials: [changed, inst], models: [], templates: [] })
    const again = out.materials.find(m => m.id === 'i')!
    expect(again.material.metallic).toBe(0.7)
    expect(again.material.roughness).toBe(0.2)
  })

  it('rewrites list links and keeps their holes', () => {
    const json = node('A', { __materialIds: v('["bricks",null,"wood"]') })
    expect(rewriteMaterialLinks(json, id => (id === 'wood' ? 'w2' : null))).toBe(true)
    expect(json.variables.__materialIds.value).toBe('["bricks",null,"w2"]')
  })
})

describe('scenes', () => {
  beforeAll(() => {
    let n = 0
    const constants: Record<string, number> = {
      UNSIGNED_SHORT: 0x1403, UNSIGNED_INT: 0x1405, ARRAY_BUFFER: 0x8892,
      ELEMENT_ARRAY_BUFFER: 0x8893, STATIC_DRAW: 0x88e4, FLOAT: 0x1406, TRIANGLES: 0x0004,
    }
    const objects = new Set(['createVertexArray', 'createBuffer', 'createTexture'])
    const gl = new Proxy({}, {
      get: (_t, key: string) => (key in constants ? constants[key] : objects.has(key) ? () => ({ id: ++n }) : () => undefined),
    })
    setGLContext(gl as any)
    setDevice(new WebGL2Device(gl as unknown as WebGL2RenderingContext))
  })

  const model = (name: string, linked: MaterialAsset) => {
    const m = new ModelNode(name, new Model(Geometry.Cube(1, 1, 1), Material.PBR({})))
    applyMaterialAsset(m, linked, 0)
    return m
  }

  it('gives loose models the scene\'s instance, copies their model\'s, and marks a copy\'s own', () => {
    const lib = migrateLibraries({ materials: [bricks, wood], models: [crate], templates: [] })
    const materials = [...lib.materials]
    const loose = model('Wall', bricks)
    const copyRoot = new Node('Crate')
    copyRoot.setVariable('__modelId', 'crate', 'string')
    const body = model('Body', bricks)
    const lid = model('Lid', wood)
    copyRoot.addChild(body)
    copyRoot.addChild(lid)

    const count = migrateSceneMaterialLinks([loose, body, lid], {
      scene: { id: 's1', name: 'Yard' },
      materialOf: id => materials.find(m => m.id === id),
      createInstance: (parent, opts) => {
        const have = materials.find(m => m.id === opts.id)
        if (have) return have
        const made = buildInstanceAsset(parent, { id: opts.id, name: `${parent.name} · Yard`, owner: opts.owner })
        materials.push(made)
        return made
      },
      modelCopyOf: n => (n === body || n === lid ? { root: copyRoot, modelId: 'crate' } : null),
      inTemplateCopy: () => false,
    })
    expect(count).toBe(3)
    expect(getMaterialIdsOf(loose)[0]).toBe(deterministicInstanceId('scene', 's1', 'bricks'))
    expect(getMaterialIdsOf(body)[0]).toBe(deterministicInstanceId('model', 'crate', 'bricks'))
    expect(ownSlots(body)).toEqual([])
    expect(getMaterialIdsOf(lid)[0]).toBe(deterministicInstanceId('scene', 's1', 'wood'))
    expect(ownSlots(lid)).toEqual([0])
  })
  it("leaves a Creator model copy's Creator material direct until its sync has made the model's instance", () => {
    const bark = mat('cr_tree_bark', 'Tree Bark')
    const materials: MaterialAsset[] = [bark]
    const root = new Node('Tree')
    root.setVariable('__modelId', 'cr_tree', 'string')
    const part = model('Bark', bark)
    root.addChild(part)
    const ctx = {
      scene: { id: 's1', name: 'Yard' },
      materialOf: (id: string) => materials.find(m => m.id === id),
      createInstance: (parent: MaterialAsset, opts: any) => { const made = buildInstanceAsset(parent, { id: opts.id, name: 'x', owner: opts.owner }); materials.push(made); return made },
      modelCopyOf: (n: any) => (n === part ? { root, modelId: 'cr_tree' } : null),
      inTemplateCopy: () => false,
    }
    // Before the sync: nothing made, the link stays on the parent and is not marked the copy's own.
    expect(migrateSceneMaterialLinks([part], ctx)).toBe(0)
    expect(getMaterialIdsOf(part)[0]).toBe('cr_tree_bark')
    expect(materials).toHaveLength(1)
    // After it: the model's instance.
    const inst = buildInstanceAsset(bark, { id: deterministicInstanceId('model', 'cr_tree', 'cr_tree_bark'), name: 'Tree Bark Instance', owner: { kind: 'model', id: 'cr_tree', name: 'Tree' } })
    materials.push(inst)
    expect(migrateSceneMaterialLinks([part], ctx)).toBe(1)
    expect(getMaterialIdsOf(part)[0]).toBe(inst.id)
    expect(ownSlots(part)).toEqual([])
  })

  it("moves a Creator copy off an unedited scene instance onto the model's, and keeps an edited one", () => {
    const bark = mat('cr_tree_bark', 'Tree Bark')
    const leaves = mat('cr_tree_leaves', 'Tree Leaves')
    const scene = { kind: 'scene' as const, id: 's1', name: 'Yard' }
    const sceneBark = buildInstanceAsset(bark, { id: deterministicInstanceId('scene', 's1', bark.id), name: 'Tree Bark · Yard', owner: scene })
    const sceneLeaves = buildInstanceAsset(leaves, { id: deterministicInstanceId('scene', 's1', leaves.id), name: 'Tree Leaves · Yard', owner: scene, overrides: { roughness: 0.2 } })
    const modelOwner = { kind: 'model' as const, id: 'cr_tree', name: 'Tree' }
    const modelBark = buildInstanceAsset(bark, { id: deterministicInstanceId('model', 'cr_tree', bark.id), name: 'Tree Bark Instance', owner: modelOwner })
    const modelLeaves = buildInstanceAsset(leaves, { id: deterministicInstanceId('model', 'cr_tree', leaves.id), name: 'Tree Leaves Instance', owner: modelOwner })
    const materials = [bark, leaves, sceneBark, sceneLeaves, modelBark, modelLeaves]
    const root = new Node('Tree')
    root.setVariable('__modelId', 'cr_tree', 'string')
    const barkNode = model('Bark', sceneBark)
    const leafNode = model('Leaves', sceneLeaves)
    markOwnSlot(barkNode, 0)
    markOwnSlot(leafNode, 0)
    root.addChild(barkNode)
    root.addChild(leafNode)
    const ctx = {
      materialOf: (id: string) => materials.find(m => m.id === id),
      modelCopyOf: (n: any) => (n === barkNode || n === leafNode ? { root, modelId: 'cr_tree' } : null),
      inTemplateCopy: () => false,
    }
    expect(relinkCreatorCopies([barkNode, leafNode], ctx, 'other_model')).toBe(0)
    expect(relinkCreatorCopies([barkNode, leafNode], ctx)).toBe(1)
    expect(getMaterialIdsOf(barkNode)[0]).toBe(modelBark.id)
    expect(ownSlots(barkNode)).toEqual([])
    // The leaves' scene instance changes something: the user's choice, kept.
    expect(getMaterialIdsOf(leafNode)[0]).toBe(sceneLeaves.id)
    expect(ownSlots(leafNode)).toEqual([0])
  })
})
