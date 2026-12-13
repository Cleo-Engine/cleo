import { beforeAll, describe, expect, it, vi } from 'vitest'
import { Geometry, Material, Model, ModelNode, Node, setDevice, setGLContext, WebGL2Device } from 'cleo'
import type { CreatorAssetMeta } from '@cleo/app-kit/creatorLibrary'
import { creatorIds, planCreatorSync, type CreatorLinks } from '../src/features/creator/creatorLinks'
import { sidecarMaterialOf } from '../src/features/creator/creatorSync'
import { buildInstanceAsset, deterministicInstanceId, isMaterialInstance, rematerialize } from '../src/utils/materialInstances'
import { linkedMaterialIds } from '../src/utils/materialMigration'
import type { MaterialAsset } from '../src/utils/materials'

// A Creator foliage asset arrives as a model that wears its OWN instance of each part's Creator material: the
// parents are the Creator's (replaced by every re-sync), the instances are the project's (what the user edits on a
// placed tree survives the next bake). The importer is stubbed with a two-part tree, so this runs without a GPU.

/** The level the stubbed importer returns: parts named as the Creator names its glTF nodes. */
let parts: { name: string; color: [number, number, number] }[] = []

vi.mock('../src/utils/modelImport', () => ({
  parseBundleToRoot: async (_files: File[], name: string) => {
    const root = new Node(name)
    for (const p of parts) {
      // The Creator's bark: an ORM map, so its glTF factors are 1 (metallic 1 would draw a far LOD as metal).
      const mat = Material.PBR({ baseColor: p.color, metallic: 1, roughness: 1, textures: { metallicRoughnessTexture: `${p.name}_orm` } })
      root.addChild(new ModelNode(p.name, new Model(Geometry.Cube(1, 1, 1), mat)))
    }
    return { root }
  },
}))
vi.mock('../src/utils/modelThumbnails', async orig => ({ ...(await orig() as object), awaitSubtreeTexturesReady: async () => {} }))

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

const meta = (revision: number, materials: unknown[]): CreatorAssetMeta => ({
  id: 'foliage_f', kind: 'foliage', name: 'Fir', doc: {}, revision, contentHash: `h${revision}`, updatedAt: 0,
  fileNames: ['Fir_LOD0.glb'], privateFileNames: [],
  sidecar: { output: { lods: [{ file: 'Fir_LOD0.glb', distance: 0 }], cullDistance: 300, impostor: null, materials } } as any,
})
const files = [{ name: 'Fir_LOD0.glb', mime: 'model/gltf-binary', blob: new Blob() }] as any

function harness() {
  const materials: MaterialAsset[] = []
  const models: any[] = []
  const removed: string[] = []
  const put = (m: MaterialAsset) => {
    const i = materials.findIndex(x => x.id === m.id)
    if (i >= 0) materials[i] = m; else materials.push(m)
  }
  const host: any = {
    models: () => models,
    materials: () => materials,
    putMaterial: (m: MaterialAsset) => {
      put(m)
      // As EngineContext does: the instances of a replaced parent follow it.
      for (const inst of materials.filter(x => isMaterialInstance(x) && x.instance.parentMaterialId === m.id)) put(rematerialize(inst as any, m))
    },
    ensureMaterialInstance: (parent: MaterialAsset, opts: any) => {
      const have = materials.find(m => m.id === opts.id)
      if (have) return have
      const made = buildInstanceAsset(parent, { id: opts.id, name: opts.name, owner: opts.owner })
      materials.push(made)
      return made
    },
    commitModel: (m: any) => { const i = models.findIndex(x => x.id === m.id); if (i >= 0) models[i] = m; else models.push(m) },
    removeMaterial: (id: string) => { removed.push(id); const i = materials.findIndex(m => m.id === id); if (i >= 0) materials.splice(i, 1) },
    isUsed: () => false,
    referencedTextures: () => new Set<string>(),
    texturesChanged: () => {},
  }
  return { host, materials, models, removed }
}

async function syncWith(host: any) {
  const { CreatorSync } = await import('../src/features/creator/creatorSync')
  const sync = new CreatorSync(host) as any
  sync.putTexture = async () => {}
  sync.dropTextures = async () => {}
  sync.publishPins = () => {}
  sync.saveLinks = async () => {}
  return sync
}

describe('Creator foliage', () => {
  const sidecar = [
    { name: 'Bark', parts: ['Bark'], roughness: 0.85, metallic: 0 },
    { name: 'Needles', parts: ['Leaves'], roughness: 0.6, metallic: 0 },
  ]

  it('arrives as a model wearing its own instance of each Creator material, with the surface values as map fallbacks', async () => {
    parts = [{ name: 'Bark', color: [0.4, 0.3, 0.2] }, { name: 'Leaves', color: [0.1, 0.4, 0.1] }]
    const { host, materials, models } = harness()
    const sync = await syncWith(host)
    const link = await sync.upsertFoliage(meta(1, sidecar), files, undefined)

    const barkInst = creatorIds.instance('foliage_f', 'Bark')
    expect(barkInst).toBe(deterministicInstanceId('model', 'cr_foliage_f', 'cr_foliage_f_bark'))
    expect(link.materialIds).toEqual(['cr_foliage_f_bark', 'cr_foliage_f_leaves'])
    expect(link.instanceIds).toEqual([barkInst, creatorIds.instance('foliage_f', 'Leaves')])

    const parent = materials.find(m => m.id === 'cr_foliage_f_bark')!
    expect(isMaterialInstance(parent)).toBe(false)
    // The map still decides; the factors are what a far level without it draws.
    expect([parent.material.metallic, parent.material.roughness]).toEqual([0, 0.85])
    const inst = materials.find(m => m.id === barkInst)!
    expect(isMaterialInstance(inst) && inst.instance.owner).toEqual({ kind: 'model', id: 'cr_foliage_f', name: 'Fir' })
    expect(inst.name).toBe('Fir Bark Instance')

    const model = models[0]
    expect(model.id).toBe('cr_foliage_f')
    expect(model.materialIds).toEqual(link.instanceIds)
    expect([...linkedMaterialIds(model.nodeJson)].sort()).toEqual([...link.instanceIds].sort())
  })

  it('keeps what the user changed on an instance across a re-sync, and takes in the new parent', async () => {
    parts = [{ name: 'Bark', color: [0.4, 0.3, 0.2] }, { name: 'Leaves', color: [0.1, 0.4, 0.1] }]
    const { host, materials } = harness()
    const sync = await syncWith(host)
    const first = await sync.upsertFoliage(meta(1, sidecar), files, undefined)
    const barkInst = creatorIds.instance('foliage_f', 'Bark')
    // The user's edit: a rougher bark on this project's trees.
    const i = materials.findIndex(m => m.id === barkInst)
    const edited: any = { ...materials[i], instance: { ...(materials[i] as any).instance, overrides: { roughness: 0.3 } } }
    materials[i] = rematerialize(edited, materials.find(m => m.id === 'cr_foliage_f_bark')!)

    parts = [{ name: 'Bark', color: [0.6, 0.5, 0.4] }, { name: 'Leaves', color: [0.1, 0.4, 0.1] }]
    await sync.upsertFoliage(meta(2, sidecar), files, first)
    const after: any = materials.find(m => m.id === barkInst)
    expect(after.instance.overrides).toEqual({ roughness: 0.3 })
    expect(after.material.roughness).toBe(0.3)
    expect(after.material.baseColor.slice(0, 3)).toEqual([0.6, 0.5, 0.4])
    // Still one instance per part: the same records, not new ones.
    expect(materials.filter(m => isMaterialInstance(m))).toHaveLength(2)
  })

  it('drops a part\'s material and the model\'s instance of it when a revision loses the part', async () => {
    parts = [{ name: 'Bark', color: [0.4, 0.3, 0.2] }, { name: 'Leaves', color: [0.1, 0.4, 0.1] }]
    const { host, materials, removed } = harness()
    const sync = await syncWith(host)
    const first = await sync.upsertFoliage(meta(1, sidecar), files, undefined)
    parts = [{ name: 'Bark', color: [0.4, 0.3, 0.2] }]
    const second = await sync.upsertFoliage(meta(2, sidecar), files, first)
    expect(removed).toEqual([creatorIds.instance('foliage_f', 'Leaves'), 'cr_foliage_f_leaves'])
    expect(second.instanceIds).toEqual([creatorIds.instance('foliage_f', 'Bark')])
    expect(materials.map(m => m.id)).not.toContain('cr_foliage_f_leaves')
  })

  it('reads an older sidecar\'s materials by name, and a sidecar without values as a dielectric', () => {
    expect(sidecarMaterialOf([{ name: 'Bark' }], 'Bark')).toEqual({ name: 'Bark' })
    expect(sidecarMaterialOf([{ name: 'Needles', parts: ['Leaves'] }], 'Leaves')?.name).toBe('Needles')
    expect(sidecarMaterialOf(undefined, 'Bark')).toBeUndefined()
  })
})

describe('Creator sync versions', () => {
  const link = (over: Partial<CreatorLinks[string]> = {}): CreatorLinks[string] => ({
    kind: 'foliage', name: 'Fir', revision: 3, folder: '/Creator/Foliage/Fir', materialIds: [], textureIds: [], ...over,
  })
  const asset = (over: Partial<CreatorAssetMeta>): CreatorAssetMeta => ({ ...meta(3, []), ...over })

  it('re-applies a foliage link an older Studio made, once, without a new revision', () => {
    expect(planCreatorSync([asset({})], { foliage_f: link() }).upsert).toHaveLength(1)
    expect(planCreatorSync([asset({})], { foliage_f: link({ syncVersion: 2 }) }).upsert).toHaveLength(0)
    // A kind whose sync did not change is not rebuilt.
    expect(planCreatorSync([asset({ kind: 'motion' })], { foliage_f: link({ kind: 'motion' }) }).upsert).toHaveLength(0)
  })
})
