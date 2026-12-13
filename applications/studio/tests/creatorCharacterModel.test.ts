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

// The Creator library, for the assets a character names (its Material assets, its kept upload): in memory.
const library = new Map<string, { meta: CreatorAssetMeta; files: { name: string; mime: string; blob: Blob }[] }>()
vi.mock('@cleo/app-kit/creatorLibrary', async orig => ({
  ...(await orig() as object),
  getCreatorAsset: async (id: string) => library.get(id)?.meta ?? null,
  getCreatorFiles: async (id: string, names?: string[]) => (library.get(id)?.files ?? []).filter(f => !names || names.includes(f.name)),
}))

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

describe('an uploaded character', () => {
  const skinMaterial = (normal?: string) => ({
    meta: {
      id: 'material_skin', kind: 'material', name: 'Skin', doc: {}, revision: 1, contentHash: 'm1', updatedAt: 0,
      fileNames: ['Skin.material.json', ...(normal ? [normal] : [])], privateFileNames: [],
    } as unknown as CreatorAssetMeta,
    files: [
      { name: 'Skin.material.json', mime: 'application/json', blob: new Blob([JSON.stringify({
        version: 1, material: Material.PBR({ baseColor: [0.9, 0.7, 0.6] }).serialize(),
        textures: normal ? { normalMap: { file: normal, config: { colorSpace: 'linear' } } } : {},
      })]) },
      ...(normal ? [{ name: normal, mime: 'image/png', blob: new Blob([new Uint8Array(4)]) }] : []),
    ],
  })
  const uploaded = (revision: number, output: Record<string, unknown>): CreatorAssetMeta => ({
    id: 'char_u', kind: 'character', name: 'Hero', doc: {}, revision, contentHash: `u${revision}`, updatedAt: 0,
    fileNames: ['Hero.anim.json', 'Hero.character.json'], privateFileNames: ['Hero.gltf'],
    sidecar: { output: { anim: 'Hero.anim.json', clips: [], source: ['Hero.gltf'], ...output } } as any,
  })
  const heroFiles = [{ name: 'Hero.anim.json', mime: 'application/json', blob: new Blob([JSON.stringify({ clips: [], sourceSkin: skin, rigName: 'Hero' })]) }] as any
  const withFaces = (host: any) => {
    const faces: any[] = [], rigFaces: Record<string, string | null> = {}
    host.putFace = (f: any) => { const i = faces.findIndex(x => x.id === f.id); if (i >= 0) faces[i] = f; else faces.push(f) }
    host.removeFace = (id: string) => { const i = faces.findIndex(x => x.id === id); if (i >= 0) faces.splice(i, 1) }
    host.setRigFace = (rigId: string, faceId: string | null, was?: string) => {
      const current = rigFaces[rigId] ?? null
      if (current && current !== was) return
      rigFaces[rigId] = faceId
    }
    return { faces, rigFaces }
  }

  it('brings its model from the files it came as, wearing the Creator materials it maps', async () => {
    parts = [{ name: 'Body', material: 'Skin' }, { name: 'Eyes', material: 'Eye' }]
    library.clear()
    library.set('material_skin', skinMaterial())
    library.set('char_u', { meta: uploaded(1, {}), files: [{ name: 'Hero.gltf', mime: 'model/gltf+json', blob: new Blob(['{}']) }] })
    const { host, materials, models } = harness(['rig_1'])
    const sync = await syncWith(host)
    sync.receiving = () => true
    const link = await sync.upsertCharacter(uploaded(1, { materials: { Skin: 'material_skin' } }), heroFiles, undefined)
    expect(models).toHaveLength(1)
    expect(models[0]).toMatchObject({ id: 'cr_char_u', rigId: 'rig_1' })
    // The Creator material came along as an asset of its own (synced now, ahead of its turn), named as in the Creator.
    const creatorMat = materials.find(m => m.id === 'cr_material_skin_mat')!
    expect(creatorMat.name).toBe('Skin')
    expect(sync.links.material_skin).toMatchObject({ kind: 'material', materialIds: ['cr_material_skin_mat'] })
    // The body wears an instance of it; the eyes, which map none, one of a material made from the file.
    const worn = models[0].materialIds.map((id: string) => materials.find(m => m.id === id)!)
    expect(worn.some((m: any) => m.instance?.parentMaterialId === 'cr_material_skin_mat')).toBe(true)
    expect(worn.some((m: any) => m.instance?.parentMaterialId === 'cr_char_u_mat_eye')).toBe(true)
    expect(link.modelKey).toBeTruthy()

    // A revision that changes neither the files nor the materials keeps the model as it is.
    let commits = 0
    const commit = host.commitModel
    host.commitModel = (m: any) => { commits++; commit(m) }
    const again = await sync.upsertCharacter(uploaded(2, { materials: { Skin: 'material_skin' } }), heroFiles, { ...link, syncVersion: 2 })
    expect(commits).toBe(0)
    expect(again.modelId).toBe('cr_char_u')
  })

  it('made from one of this project\'s own models, brings its clips back but never the model or its materials', async () => {
    parts = [{ name: 'Body', material: 'Skin' }]
    library.clear()
    library.set('material_skin', skinMaterial())
    library.get('material_skin')!.meta.sidecar = { output: { studioProject: 'proj_here' } } as any
    library.set('char_u', { meta: uploaded(1, {}), files: [{ name: 'Hero.gltf', mime: 'model/gltf+json', blob: new Blob(['{}']) }] })
    const { host, materials, models } = harness(['rig_1'])
    const sync = await syncWith(host)
    sync.receiving = () => true
    sync.projectId = 'proj_here'
    const link = await sync.upsertCharacter(uploaded(1, { materials: { Skin: 'material_skin' }, studioSource: { projectId: 'proj_here', modelId: 'm1' } }), heroFiles, undefined)
    expect(models).toHaveLength(0)
    expect(link.modelId).toBeUndefined()
    expect(link.rigId).toBe('rig_1')
    // Its Material asset, made from this project's material, is not brought back either.
    const mat = await sync.upsertMaterial(library.get('material_skin')!.meta, library.get('material_skin')!.files, undefined)
    expect(mat).toMatchObject({ kind: 'material', materialIds: [] })
    expect(materials.some(m => m.id === 'cr_material_skin_mat')).toBe(false)

    // Another project gets the model as usual.
    sync.projectId = 'proj_other'
    const elsewhere = await sync.upsertCharacter(uploaded(2, { materials: { Skin: 'material_skin' }, studioSource: { projectId: 'proj_here', modelId: 'm1' } }), heroFiles, undefined)
    expect(elsewhere.modelId).toBe('cr_char_u')
  })

  it('brings its wrinkles as a face over the Standard one, the skeleton\'s default; and takes it away again', async () => {
    parts = [{ name: 'Head', material: 'Skin' }]
    library.clear()
    library.set('material_skin', skinMaterial('skin_n.png'))
    const png = () => ({ mime: 'image/png', blob: new Blob([new Uint8Array(4)]) })
    library.set('char_u', { meta: uploaded(1, {}), files: [{ name: 'Hero.gltf', mime: 'model/gltf+json', blob: new Blob(['{}']) },
      { name: 'face.wrinkles.png', ...png() }, { name: 'face.regions.png', ...png() }] })
    const { host } = harness(['rig_1'])
    const { faces, rigFaces } = withFaces(host)
    const sync = await syncWith(host)
    sync.receiving = () => true
    const wrinkles = { normal: 'face.wrinkles.png', mask: 'face.regions.png', base: 'Skin', regions: [['browInnerUp'], [], [], []], strength: 1.5 }
    const link = await sync.upsertCharacter(uploaded(1, { materials: { Skin: 'material_skin' }, face: { wrinkles } }), heroFiles, undefined)
    expect(faces).toHaveLength(1)
    const face = faces[0]
    expect(face).toMatchObject({ id: 'cr_char_u_face', extends: 'standard', controls: {} })
    expect(face.wrinkles.normal).toBe('cr_char_u_face_face_wrinkles')
    expect(face.wrinkles.mask).toBe('cr_char_u_face_face_regions')
    // Over the normal map of the Creator material the head wears.
    expect(face.wrinkles.base).toBe('cr_material_skin_skin_n')
    expect(face.wrinkles.strength).toBe(1.5)
    expect(rigFaces.rig_1).toBe('cr_char_u_face')
    expect(link).toMatchObject({ faceId: 'cr_char_u_face' })
    expect(link.textureIds).toEqual(expect.arrayContaining(['cr_char_u_face_face_wrinkles', 'cr_char_u_face_face_regions']))

    // A face the project chose for the skeleton stays.
    rigFaces.rig_1 = 'mine'
    await sync.upsertCharacter(uploaded(2, { materials: { Skin: 'material_skin' }, face: { wrinkles } }), heroFiles, { ...link, syncVersion: 2 })
    expect(rigFaces.rig_1).toBe('mine')
    rigFaces.rig_1 = 'cr_char_u_face'

    // Wrinkles taken off in the Creator: the face goes, and the skeleton has none again.
    const off = await sync.upsertCharacter(uploaded(3, { materials: { Skin: 'material_skin' } }), heroFiles, { ...link, syncVersion: 2 })
    expect(faces).toHaveLength(0)
    expect(rigFaces.rig_1).toBeNull()
    expect(off.faceId).toBeUndefined()
  })
})
