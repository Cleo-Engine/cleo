import { beforeAll, describe, expect, it, vi } from 'vitest'
import { Geometry, Material, Model, ModelNode, Node, setDevice, setGLContext, WebGL2Device } from 'cleo'
import type { CreatorAssetMeta } from '@cleo/app-kit/creatorLibrary'
import { buildInstanceAsset, isMaterialInstance, rematerialize } from '../src/utils/materialInstances'
import type { MaterialAsset } from '../src/utils/materials'

// A character rigged in the Creator (its model came in static) arrives with its model: the skinned .glb the Creator
// wrote, as model cr_<cid>, on the rig its clips are on, wearing its own instance of each of its materials. The
// importer is stubbed with a two-part figure sharing one material, so this runs without a GPU.

let parts: { name: string; material: string }[] = []
vi.mock('../src/utils/modelImport', () => ({
  parseBundleToRoot: async (_files: File[], name: string) => {
    const root = new Node(name)
    const materialNames = new Map<ModelNode, string>()
    for (const p of parts) {
      const node = new ModelNode(p.name, new Model(Geometry.Cube(1, 1, 1), Material.PBR({ baseColor: [0.6, 0.5, 0.4] })))
      materialNames.set(node, p.material)
      root.addChild(node)
    }
    return { root, materialNames }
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

const skin = { joints: [{ nodeIndex: 0, inverseBindMatrix: Array(16).fill(0) }], skeleton: 0, nodeNames: [[0, 'mixamorig:Hips']] }
const meta = (revision: number, model = true): CreatorAssetMeta => ({
  id: 'char_s', kind: 'character', name: 'Statue', doc: {}, revision, contentHash: `h${revision}`, updatedAt: 0,
  fileNames: ['Statue.anim.json', 'Statue.character.json', ...(model ? ['Statue.rigged.glb'] : [])], privateFileNames: [],
  sidecar: { output: { anim: 'Statue.anim.json', clips: [], ...(model ? { model: 'Statue.rigged.glb' } : {}) } } as any,
})
const files = [
  { name: 'Statue.anim.json', mime: 'application/json', blob: new Blob([JSON.stringify({ clips: [], sourceSkin: skin, rigName: 'Statue' })]) },
  { name: 'Statue.rigged.glb', mime: 'model/gltf-binary', blob: new Blob() },
] as any

function harness(rigIds: string[]) {
  const materials: MaterialAsset[] = []
  const models: any[] = []
  const removed: string[] = [], removedRigs: string[] = []
  let r = 0
  const put = (m: MaterialAsset) => { const i = materials.findIndex(x => x.id === m.id); if (i >= 0) materials[i] = m; else materials.push(m) }
  const host: any = {
    models: () => models,
    materials: () => materials,
    putMaterial: (m: MaterialAsset) => {
      put(m)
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
    animations: () => [],
    putAnimation: () => {},
    removeAnimation: () => {},
    ensureRig: () => ({ id: rigIds[Math.min(r++, rigIds.length - 1)], name: 'Statue' }),
    linkAnimationToRig: () => {},
    removeRig: (id: string) => removedRigs.push(id),
    isUsed: () => false,
    referencedTextures: () => new Set<string>(),
    texturesChanged: () => {},
    nameTextures: () => {},
  }
  return { host, materials, models, removed, removedRigs }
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

describe('a character rigged in the Creator', () => {
  it('brings its model, on its clips’ rig, wearing its own instance of each material it names', async () => {
    parts = [{ name: 'Body', material: 'Skin' }, { name: 'Head', material: 'Skin' }]
    const { host, materials, models } = harness(['rig_1'])
    const sync = await syncWith(host)
    const link = await sync.upsertCharacter(meta(1), files, undefined)
    expect(models).toHaveLength(1)
    expect(models[0]).toMatchObject({ id: 'cr_char_s', name: 'Statue', rigId: 'rig_1' })
    // One material for the two parts that share it, under an id that cannot meet a clip's.
    expect(link.materialIds).toEqual(['cr_char_s_mat_skin'])
    expect(link).toMatchObject({ modelId: 'cr_char_s', rigId: 'rig_1' })
    const parent = materials.find(m => m.id === 'cr_char_s_mat_skin')!
    expect(parent.name).toBe('Statue Skin')
    expect(link.instanceIds).toHaveLength(1)
    expect(models[0].materialIds).toEqual(link.instanceIds)
  })

  it('a skeleton edited in the Creator moves it to the new rig, and the old rig goes', async () => {
    parts = [{ name: 'Body', material: 'Skin' }]
    const { host, models, removedRigs } = harness(['rig_1', 'rig_2'])
    const sync = await syncWith(host)
    const first = await sync.upsertCharacter(meta(1), files, undefined)
    const second = await sync.upsertCharacter(meta(2), files, first)
    expect(models[0].rigId).toBe('rig_2')
    expect(second.rigId).toBe('rig_2')
    expect(removedRigs).toEqual(['rig_1'])
  })

  it('a character with no model file (rigged elsewhere) brings none', async () => {
    parts = [{ name: 'Body', material: 'Skin' }]
    const { host, models } = harness(['rig_1'])
    const sync = await syncWith(host)
    const link = await sync.upsertCharacter(meta(1, false), files, undefined)
    expect(models).toHaveLength(0)
    expect(link.modelId).toBeUndefined()
    expect(link.materialIds).toEqual([])
  })
})
