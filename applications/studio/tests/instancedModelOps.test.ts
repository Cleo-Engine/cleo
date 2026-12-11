import { describe, it, expect, beforeAll } from 'vitest'
import { mat4, quat } from 'gl-matrix'
import {
  setGLContext, setDevice, WebGL2Device, Geometry, Material, Model, ModelNode, Node, InstancedModelNode,
} from 'cleo'

// Studio's Instanced Model operations (features/instancedModels/instancedModelOps.ts): what a model flattens into, when
// a prototype is stale, and merging placed copies of a model into one Instanced Model, which must draw each copy
// where it stood.

const ops = await import('../src/features/instancedModels/instancedModelOps')
const proto = await import('../src/features/instancedModels/instancedPrototype')
const { instantiateModelAsset, MODEL_ID_VAR } = await import('../src/utils/models')
const { SCRIPT_ID_VAR } = await import('../src/utils/scripts')

/** Parsing a model allocates a mesh: the engine suite's stub device, unknown calls a no-op. */
beforeAll(() => {
  let n = 0
  const constants: Record<string, number> = {
    UNSIGNED_SHORT: 0x1403, UNSIGNED_INT: 0x1405, ARRAY_BUFFER: 0x8892,
    ELEMENT_ARRAY_BUFFER: 0x8893, STATIC_DRAW: 0x88e4, FLOAT: 0x1406, TRIANGLES: 0x0004,
  }
  const objects = new Set(['createVertexArray', 'createBuffer', 'createTexture'])
  const gl = new Proxy({}, {
    get: (_t, key: string) => (key in constants ? constants[key]
      : objects.has(key) ? () => ({ id: ++n })
      : () => undefined),
  })
  setGLContext(gl as any)
  setDevice(new WebGL2Device(gl as unknown as WebGL2RenderingContext))
})

/** A model asset: one box mesh, its root offset, turned and scaled as an import might leave it. */
async function boxAsset(id = 'box', size = 1): Promise<any> {
  const node = new ModelNode('Box', new Model(Geometry.Cube(size, size, size), Material.Basic({ color: [1, 1, 1] })))
  node.setPosition([0.5, 0, -0.25])
  node.setRotation([0, 90, 0])
  node.setScale([2, 1, 2])
  return { id, name: 'Box', nodeJson: await node.serialize(), textureIds: [], materialIds: [], thumbnail: '' }
}

/** A placed copy of `asset` under `parent`, as a drop makes one. */
function copyOf(asset: any, parent: Node, at: number[], library: any[]): Node {
  const id = instantiateModelAsset(asset, parent, [], library, [])
  const copy = parent.children.find(c => c.id === id)!
  copy.setPosition(at as any)
  copy.updateTransforms(parent.worldTransform)
  return copy
}

/** The asset root's own transform, as boxAsset saves it. */
const ROOT = mat4.fromRotationTranslationScale(mat4.create(), quat.fromEuler(quat.create(), 0, 90, 0), [0.5, 0, -0.25], [2, 1, 2])

describe('a model flattened for instancing', () => {
  it('carries its geometry, its pivot (where a copy of it stands) and a hash of its sources', async () => {
    const asset = await boxAsset()
    const p = proto.buildInstancedPrototype(asset, [asset], [])
    expect(p.models.length).toBe(1)
    expect(p.modelId).toBe('box')
    expect(p.pivot).toEqual([0.5, 0, -0.25])
    expect(typeof p.sourceHash).toBe('string')
    // A LOD-wrapped copy stands on its wrapper: no pivot.
    const lodded = { ...asset, cullDistance: 50 }
    expect(proto.buildInstancedPrototype(lodded, [lodded], []).pivot).toEqual([0, 0, 0])
  })

  it('refuses a skinned model', () => {
    const skinned = { id: 's', name: 'Char', nodeJson: { type: 'model', model: { jointIndices: [1] }, children: [] } }
    expect(proto.instancingRefusal(skinned as any)).toMatch(/skinned/)
    expect(proto.instancingRefusal(undefined)).toMatch(/gone/)
  })

  it('is re-flattened when its model changed since, and only then', async () => {
    const asset = await boxAsset()
    const node = ops.newInstancedModel(asset, { models: [asset], materials: [] })
    const root = new Node('root')
    root.addChild(node)
    expect(ops.refreshInstancedPrototypes(root, { models: [asset], materials: [] })).toBe(0)
    const edited = { ...asset, nodeJson: { ...asset.nodeJson, scale: [3, 1, 3] } }
    expect(ops.refreshInstancedPrototypes(root, { models: [edited], materials: [] })).toBe(1)
    expect(node.prototype!.sourceHash).toBe(proto.instancedSourceHash(edited, [edited], []))
    // A template's serialized tree, likewise.
    const json = await node.serialize()
    expect(ops.refreshInstancedPrototypesJson(json, { models: [edited], materials: [] })).toBe(0)
    expect(ops.refreshInstancedPrototypesJson(json, { models: [asset], materials: [] })).toBe(1)
  })
})

describe('merging placed copies', () => {
  it('makes one Instanced Model whose instances draw where each copy stood', async () => {
    const asset = await boxAsset()
    const library = [asset]
    const parent = new Node('parent')
    parent.setPosition([1, 2, 3])
    parent.updateTransforms()
    const a = copyOf(asset, parent, [4, 0, 0], library)
    const b = copyOf(asset, parent, [-2, 0, 5], library)
    b.setRotation([0, 30, 0]); b.setScale([4, 2, 4]); b.updateTransforms(parent.worldTransform)

    const plan = ops.mergePlan([a, b], library)
    expect(plan?.kind).toBe('merge')
    const node = ops.mergedInstancedModel(plan as any, { models: library, materials: [] })
    expect(node.parent).toBe(parent)
    expect(node.instanceCount).toBe(2)
    // The prototype has the asset root's transform baked into its vertices (v' = ROOT · v), and a copy draws v at its
    // root's world matrix: so instance i must draw v' at m with m · ROOT = the copy's world matrix.
    for (const [i, copy] of [a, b].entries()) {
      const m = mat4.create()
      node.instanceWorldMatrix(i, m)
      const drawn = mat4.multiply(mat4.create(), m, ROOT)
      for (let k = 0; k < 16; k++) expect(Math.abs(drawn[k] - copy.worldTransform[k]), `instance ${i} [${k}]`).toBeLessThan(1e-4)
    }
  })

  it('says why it cannot merge', async () => {
    const asset = await boxAsset('a')
    const other = await boxAsset('b')
    const library = [asset, other]
    const parent = new Node('parent')
    const a = copyOf(asset, parent, [0, 0, 0], library)
    const b = copyOf(other, parent, [1, 0, 0], library)
    expect(ops.mergePlan([a, b], library)).toMatchObject({ kind: 'refused', reason: expect.stringMatching(/different models/) })
    const c = copyOf(asset, parent, [2, 0, 0], library)
    c.setVariable(SCRIPT_ID_VAR, 'script-1', 'string')
    expect(ops.mergePlan([a, c], library)).toMatchObject({ kind: 'refused', reason: expect.stringMatching(/script/) })
    const d = copyOf(asset, parent, [3, 0, 0], library)
    d.addChild(new Node('lamp'))
    expect(ops.mergePlan([a, d], library)).toMatchObject({ kind: 'refused', reason: expect.stringMatching(/children/) })
    const e = copyOf(asset, parent, [4, 0, 0], library)
    e.setScale([2, 3, 2]); e.updateTransforms(parent.worldTransform)
    expect(ops.mergePlan([a, e], library)).toMatchObject({ kind: 'refused', reason: expect.stringMatching(/stretched/) })
    // Not every node a copy: no row at all.
    expect(ops.mergePlan([a, new Node('plain')], library)).toBeNull()
    expect(a.getVariable(MODEL_ID_VAR)).toBe('a')
  })

  it('breaks instances back out into copies standing where they were', async () => {
    const asset = await boxAsset()
    const library = [asset]
    const parent = new Node('parent')
    const a = copyOf(asset, parent, [4, 0, 1], library)
    a.setRotation([0, 60, 0]); a.updateTransforms(parent.worldTransform)
    const before = mat4.clone(a.worldTransform)
    const plan = ops.mergePlan([a], library) as any
    const node = ops.mergedInstancedModel(plan, { models: library, materials: [] })
    parent.removeChild(a)
    const [copy] = ops.brokenOutCopies(node, [0], { models: library, materials: [] })
    copy.updateTransforms(parent.worldTransform)
    for (let k = 0; k < 16; k++) expect(Math.abs(copy.worldTransform[k] - before[k])).toBeLessThan(1e-4)
    expect(node).toBeInstanceOf(InstancedModelNode)
  })
})
