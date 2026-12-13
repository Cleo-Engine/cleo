import { describe, it, expect, beforeAll } from 'vitest'
import { Material, Node, Model, ModelNode, Geometry, setGLContext, setDevice, WebGL2Device } from 'cleo'
import {
  ensureExt, extForEntry, kindOfExt, materialInstanceHome, reconcileVfs, MATERIAL_INSTANCES_FOLDER,
  type LibSnapshot, type VfsIndex,
} from '../src/utils/vfs'
import { kindOfFileName, relOfVfsPath } from '../src/utils/folder/layout'
import { buildInstanceAsset, flattenInstance } from '../src/utils/materialInstances'
import { applyMaterialAsset, getMaterialIdsOf, type MaterialAsset } from '../src/utils/materials'
import { captureCopyMaterials, markOwnSlot, ownSlots, replayCopyMaterials } from '../src/utils/copyMaterials'
import { MODEL_ID_VAR } from '../src/utils/models'

/**
 * A material instance is a `material` record shown and stored under its own extension, `.mati`. The kind never
 * changes, so everything keyed on (kind, id) -- the folder sink, the reference graph, bundles -- treats it as the
 * material it is; only the path's extension tells the two apart, and it follows the record.
 */

const libs = (over: Partial<LibSnapshot> = {}): LibSnapshot => ({
  materials: [], terrainMaterials: [], templates: [], models: [],
  scripts: [], animationFields: [], animations: [], rigs: [], tilesets: [], aiBrains: [], particleSystems: [], sequences: [], surfaces: [], musicAssets: [], dialogueAssets: [], animControllers: [], boneMasks: [], poseAssets: [], scenes: [],
  images: [], textures: [], audioSources: [], soundSamples: [], textureIds: [],
  ...over,
})
const EMPTY: VfsIndex = { version: 1, folders: [], entries: [] }

const parent: MaterialAsset = { id: 'p', name: 'Bricks', material: Material.PBR({}).serialize(), textureIds: [], thumbnail: '' }
const inst = buildInstanceAsset(parent, { id: 'i', name: 'Bricks · Crate', overrides: { roughness: 0.2 } })

describe('the .mati extension', () => {
  it('is a material, on disk too', () => {
    expect(kindOfExt('.mati')).toBe('material')
    expect(kindOfFileName('Bricks · Crate.mati')).toBe('material')
    expect(relOfVfsPath('/Walls/Bricks · Crate.mati', 'material')).toMatch(/Bricks · Crate\.mati$/)
  })

  it('survives a rename, which the plain material extension does not take over', () => {
    expect(ensureExt('Crate bricks', 'material', '/Walls/Bricks · Crate.mati')).toBe('Crate bricks.mati')
    expect(ensureExt('Crate bricks.mat', 'material', '/Walls/Bricks · Crate.mati')).toBe('Crate bricks.mati')
    expect(ensureExt('Stone', 'material', '/Walls/Bricks.mat')).toBe('Stone.mat')
    expect(extForEntry('model', '/Old.mesh')).toBe('.model')
  })
})

describe('reconcile', () => {
  it('indexes an instance under .mati, in a MaterialInstances folder beside its parent', () => {
    const first = reconcileVfs(EMPTY, libs({ materials: [parent] }), { landingFolder: '/Walls' }).next
    expect(first.entries[0].path).toBe('/Walls/Bricks.mat')
    const second = reconcileVfs(first, libs({ materials: [parent, inst] }), {
      landingFolder: '/Elsewhere',
      placeFolder: (kind, id, folderOf) => kind === 'material' && id === 'i' ? materialInstanceHome(folderOf('material', 'p'), []) : undefined,
    }).next
    expect(second.entries.find(e => e.assetId === 'i')?.path).toBe('/Walls/MaterialInstances/Bricks · Crate.mati')
    expect(second.entries.find(e => e.assetId === 'i')?.kind).toBe('material')
  })

  it('places a parent and its instance made in one batch together', () => {
    const out = reconcileVfs(EMPTY, libs({ materials: [parent, inst] }), {
      landingFolder: '/',
      placeFolder: (_kind, id, folderOf) => id === 'p' ? '/Walls' : id === 'i' ? materialInstanceHome(folderOf('material', 'p'), []) : undefined,
    }).next
    expect(out.entries.map(e => e.path).sort()).toEqual(['/Walls/Bricks.mat', '/Walls/MaterialInstances/Bricks · Crate.mati'])
  })

  it('renames a flattened instance to .mat in the same folder, never moving it', () => {
    const before = reconcileVfs(EMPTY, libs({ materials: [parent, inst] }), {
      placeFolder: () => '/Walls/Crates',
    }).next
    const after = reconcileVfs(before, libs({ materials: [flattenInstance(inst)] }), { prune: true }).next
    expect(after.entries.map(e => e.path)).toEqual(['/Walls/Crates/Bricks · Crate.mat'])
  })

  it('keeps instances of an external root\'s material out of it', () => {
    expect(materialInstanceHome('/Poly Haven/Bricks', ['/Poly Haven', '/Creator'])).toBe(MATERIAL_INSTANCES_FOLDER)
    expect(materialInstanceHome('/Creator/Foliage/Oak', ['/Poly Haven', '/Creator'])).toBe(MATERIAL_INSTANCES_FOLDER)
    expect(materialInstanceHome('/Walls', ['/Poly Haven'])).toBe('/Walls/MaterialInstances')
    expect(materialInstanceHome('/', [])).toBe('/MaterialInstances')
    expect(materialInstanceHome(undefined, [])).toBeUndefined()
  })
})

describe('a placed copy keeps its own links through a rebuild', () => {
  // A GL stub, as foliageRuleEdits.test.ts: a Model builds its mesh on construction.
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

  const copy = () => {
    const root = new Node('Crate')
    root.setVariable(MODEL_ID_VAR, 'm1', 'string')
    const body = new ModelNode('Body', new Model(Geometry.Cube(1, 1, 1), Material.PBR({})))
    root.addChild(body)
    return { root, body }
  }

  it('captures the marked slots by path and puts them back on the new tree', () => {
    const { root, body } = copy()
    applyMaterialAsset(body, inst, 0)
    markOwnSlot(body, 0)
    const captured = captureCopyMaterials(root)
    expect(captured).toEqual([{ path: 'Body', slot: 0, id: 'i' }])

    const rebuilt = copy()
    applyMaterialAsset(rebuilt.body, parent, 0)
    expect(replayCopyMaterials(rebuilt.root, captured, id => (id === 'i' ? inst : undefined))).toBe(1)
    expect(getMaterialIdsOf(rebuilt.body)[0]).toBe('i')
    expect(ownSlots(rebuilt.body)).toEqual([0])
    expect(rebuilt.body.model.material.properties.get('roughness')).toBeCloseTo(0.2)
  })

  it('drops a link whose material is gone: the slot keeps what the asset gave it', () => {
    const rebuilt = copy()
    applyMaterialAsset(rebuilt.body, parent, 0)
    expect(replayCopyMaterials(rebuilt.root, [{ path: 'Body', slot: 0, id: 'gone' }], () => undefined)).toBe(0)
    expect(getMaterialIdsOf(rebuilt.body)[0]).toBe('p')
  })
})
