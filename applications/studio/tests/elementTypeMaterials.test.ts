import { describe, it, expect, beforeAll } from 'vitest'
import { ElementModelNode, Material, Scene, TextureManager } from 'cleo'
import { resolveMaterialRefs, type MaterialAsset } from '../src/utils/materials'
import { walkRefs, type EdgeSpec } from '../src/utils/assetEdges'
import { collectSceneMaterialIds, collectSceneTextureIds } from '../src/utils/references'

// An Element Model draws each element type with a copy of a Material asset while Shaded (elementLook.typeMaterials,
// each linked by `elementMaterialId`): the copy follows the library, and the material and its textures count as used.

beforeAll(() => { void TextureManager.Instance })

const concrete: MaterialAsset = {
  id: 'mat-concrete', name: 'Concrete', textureIds: ['concrete_diff'], thumbnail: '',
  material: { ...Material.PBR({ baseColor: [1, 1, 1], roughness: 0.9 }).serialize(), textures: { baseColorTexture: 'concrete_diff' } },
} as unknown as MaterialAsset

const saved = () => ({
  type: 'elementModel', name: 'Model', children: [],
  elementLook: { typeMaterials: { IfcSlab: { material: Material.PBR({ baseColor: [0.2, 0.2, 0.2] }).serialize(), elementMaterialId: 'mat-concrete' } } },
})

describe('an Element Model\'s materials by element type, in Studio', () => {
  it('take the library material they link as a scene or a template is read', () => {
    const json = saved()
    resolveMaterialRefs(json, [concrete])
    expect(json.elementLook.typeMaterials.IfcSlab.material.textures).toEqual({ baseColorTexture: 'concrete_diff' })
    // A link to a material the library no longer has keeps the copy it was saved with.
    const orphan = saved()
    resolveMaterialRefs(orphan, [])
    expect(orphan.elementLook.typeMaterials.IfcSlab.material.baseColor).toEqual([0.2, 0.2, 0.2])
  })

  it('are references of the material they link', () => {
    const out: EdgeSpec[] = []
    walkRefs(saved(), out)
    expect(out).toContainEqual(expect.objectContaining({ to: { kind: 'material', id: 'mat-concrete' } }))
  })

  it('make a scene use the material and its textures', () => {
    const scene = new Scene()
    const node = new ElementModelNode('Model')
    scene.root.addChild(node)
    expect(node.setTypeMaterial('IfcSlab', Material.parse(concrete.material), 'mat-concrete')).toBe(true)
    expect([...collectSceneMaterialIds(scene)]).toContain('mat-concrete')
    expect([...collectSceneTextureIds(scene)]).toContain('concrete_diff')
  })
})
