import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  deleteCreatorAsset, getCreatorLinks, getStudioDirectory, memoryBackend, putCreatorAsset, resetCreatorChannel, setCreatorBackend,
  updateCreatorLinks, type CreatorAssetMeta,
} from '@cleo/app-kit/creatorLibrary'
import { TextureManager } from 'cleo'
import { setActiveProjectId } from '../src/utils/projectScope'
import { getCreatorPins } from '../src/features/creator/creatorPins'
import { placementFor, relocationFor } from '../src/utils/vfsPlacements'

// Which projects receive Cleo Creator's assets (app-kit creatorLibrary/links.ts), seen from the sync of one open
// project: nothing arrives unlinked; an asset the project stops receiving is frozen (neither updated nor removed,
// marked in the pins); linking again catches up, deletes included; an asset's own list narrows it further. And the
// first Studio to meet no settings links the projects that hold Creator assets, then lists the projects.
// Studio's kv store is a Map here; each kind's builder is stubbed to record what it was asked to build.

const kv = new Map<string, unknown>()
vi.mock('@cleo/app-kit/utils/idb', async orig => ({
  ...(await orig() as object),
  idbGet: async (key: string) => (kv.has(key) ? structuredClone(kv.get(key)) : null),
  idbSet: async (key: string, value: unknown) => { kv.set(key, structuredClone(value)) },
}))

// The sync's module pulls in much of Studio: loaded once, outside any test's time limit.
let CreatorSync: typeof import('../src/features/creator/creatorSync').CreatorSync
let projects: typeof import('../src/features/creator/creatorProjects')
beforeAll(async () => {
  ({ CreatorSync } = await import('../src/features/creator/creatorSync'))
  projects = await import('../src/features/creator/creatorProjects')
}, 600_000)

const settle = async () => { for (let i = 0; i < 30; i++) await new Promise(r => setTimeout(r, 0)) }

const pose = (name: string, hash: string) => ({
  id: 'pose_a', kind: 'pose' as const, name, doc: {}, sidecar: {}, contentHash: hash,
  files: [{ name: `${name}.pose.json`, mime: 'application/json', blob: new Blob(['{}']) }],
})

async function openSync(projectId: string) {
  setActiveProjectId(projectId)
  const removed: string[] = []
  const host = {
    isUsed: () => false, removePoseAsset: (id: string) => removed.push(id),
    removeAnimation: () => {}, removeModel: () => {}, removeParticleSystem: () => {}, removeMaterial: () => {},
    removeLandscapeGeometry: () => {}, removeTerrainMaterial: () => {},
    texturesChanged: () => {}, nameTextures: () => {}, forgetTextures: () => {},
  }
  const sync = new CreatorSync(host as any) as any
  const built: string[] = []
  sync.upsertPose = async (meta: CreatorAssetMeta) => {
    built.push(`${meta.id}@${meta.revision}`)
    const link = { kind: 'pose', name: meta.name, revision: meta.revision, folder: `/Creator/Poses/${meta.name}`, poseAssetId: `cr_${meta.id}`, materialIds: [], textureIds: [] }
    sync.links = { ...sync.links, [meta.id]: link }
    return link
  }
  await sync.start()
  await settle()
  return { sync, built, removed }
}

describe('the Creator sync receives only what its project is linked to', () => {
  let open: { sync: any } | null = null
  beforeEach(() => {
    kv.clear()
    setCreatorBackend(memoryBackend())
    resetCreatorChannel()
  })
  afterEach(() => {
    open?.sync.dispose()
    open = null
    resetCreatorChannel()
    setCreatorBackend(null)
  })

  it('an unlinked project gets nothing', async () => {
    await updateCreatorLinks({ link: [{ project: 'p2', on: true }] })
    await putCreatorAsset(pose('Grip', 'h1'))
    const o = open = await openSync('p1')
    await putCreatorAsset(pose('Grip', 'h2'))
    await settle()
    expect(o.built).toEqual([])
    expect(getCreatorPins().linked).toBe(false)
  })

  it('a linked project gets every asset and follows each edit', async () => {
    await updateCreatorLinks({ link: [{ project: 'p1', on: true }] })
    await putCreatorAsset(pose('Grip', 'h1'))
    const o = open = await openSync('p1')
    expect(o.built).toEqual(['pose_a@1'])
    await putCreatorAsset(pose('Grip', 'h2'))
    await settle()
    expect(o.built).toEqual(['pose_a@1', 'pose_a@2'])
    expect(getCreatorPins().linked).toBe(true)
  })

  it('unlinked, its copy is frozen: neither updated nor removed; linked again, it catches up', async () => {
    await updateCreatorLinks({ link: [{ project: 'p1', on: true }] })
    await putCreatorAsset(pose('Grip', 'h1'))
    const o = open = await openSync('p1')
    await updateCreatorLinks({ link: [{ project: 'p1', on: false }] })
    await settle()
    expect(getCreatorPins().frozen.has('pose:cr_pose_a')).toBe(true)
    await putCreatorAsset(pose('Grip', 'h2'))
    await deleteCreatorAsset('pose_a')
    await settle()
    expect(o.built).toEqual(['pose_a@1'])
    expect(o.removed).toEqual([])
    expect(o.sync.links.pose_a).toBeDefined()
    // Linked again: the delete it missed reaches it.
    await updateCreatorLinks({ link: [{ project: 'p1', on: true }] })
    await settle()
    expect(o.removed).toEqual(['cr_pose_a'])
    expect(o.sync.links.pose_a).toBeUndefined()
  })

  it('linked again, an asset edited meanwhile is brought up to date', async () => {
    await updateCreatorLinks({ link: [{ project: 'p1', on: true }] })
    await putCreatorAsset(pose('Grip', 'h1'))
    const o = open = await openSync('p1')
    await updateCreatorLinks({ link: [{ project: 'p1', on: false }] })
    await putCreatorAsset(pose('Grip', 'h2'))
    await putCreatorAsset(pose('Fist', 'h3'))
    await settle()
    expect(o.built).toEqual(['pose_a@1'])
    await updateCreatorLinks({ link: [{ project: 'p1', on: true }] })
    await settle()
    expect(o.built).toEqual(['pose_a@1', 'pose_a@3'])
    expect(getCreatorPins().frozen.size).toBe(0)
  })

  it('an asset limited to other projects is frozen here; put back on its list, it catches up', async () => {
    await updateCreatorLinks({ link: [{ project: 'p1', on: true }, { project: 'p2', on: true }] })
    await putCreatorAsset(pose('Grip', 'h1'))
    const o = open = await openSync('p1')
    await updateCreatorLinks({ only: { asset: 'pose_a', projects: ['p2'] } })
    await putCreatorAsset(pose('Grip', 'h2'))
    await settle()
    expect(o.built).toEqual(['pose_a@1'])
    expect(getCreatorPins().frozen.has('pose:cr_pose_a')).toBe(true)
    await updateCreatorLinks({ only: { asset: 'pose_a', projects: ['p1', 'p2'] } })
    await settle()
    expect(o.built).toEqual(['pose_a@1', 'pose_a@2'])
  })
})

describe('what a sync makes is filed in its /Creator folder from its first index', () => {
  beforeEach(() => {
    kv.clear()
    setCreatorBackend(memoryBackend())
    resetCreatorChannel()
  })
  afterEach(() => { resetCreatorChannel(); setCreatorBackend(null) })

  it('places each asset a host write makes, before the write', async () => {
    await updateCreatorLinks({ link: [{ project: 'p1', on: true }] })
    await putCreatorAsset({ ...pose('Grip', 'h1'), files: [{ name: 'Grip.pose.json', mime: 'application/json',
      blob: new Blob([JSON.stringify({ poses: [{ id: 'x', name: 'Grip', bones: [] }] })]) }] })
    setActiveProjectId('p1')
    const seen: (string | undefined)[] = []
    const host = {
      // At the moment of the write, the explorer would already file it in the asset's folder.
      putPoseAsset: (a: { id: string }) => { seen.push(placementFor('pose', a.id)) },
      texturesChanged: () => {}, nameTextures: () => {}, forgetTextures: () => {},
    }
    const sync = new CreatorSync(host as any) as any
    await sync.start()
    await settle()
    expect(sync.links.pose_a?.poseAssetId).toBeTruthy()
    expect(seen).toEqual(['/Creator/Poses/Grip'])
    sync.dispose()
  })

  it('files the textures a .glb parse registered: placed, and moved once if already indexed', () => {
    const sync = new CreatorSync({} as any) as any
    const tm = TextureManager.Instance
    const before = new Set(tm.textures.keys())
    tm.textures.set('glb_tex_1', {} as any)
    try {
      sync.applyingFolder = '/Creator/Foliage/Pine'
      sync.fileParsedTextures(before)
      expect(placementFor('texture', 'glb_tex_1')).toBe('/Creator/Foliage/Pine')
      expect(relocationFor('texture', 'glb_tex_1')).toBe('/Creator/Foliage/Pine')
      expect(relocationFor('image', 'glb_tex_1')).toBe('/Creator/Foliage/Pine')
    } finally { tm.textures.delete('glb_tex_1') }
  })
})

describe('the link settings Studio starts and the project list it publishes', () => {
  beforeEach(() => {
    kv.clear()
    setCreatorBackend(memoryBackend())
    resetCreatorChannel()
    const now = 1000
    kv.set('cleo_projects', [
      { id: 'p1', name: 'Valley', createdAt: now, updatedAt: now + 2, folder: { root: 'D:/Valley' }, cover: 'data:cover' },
      { id: 'p2', name: 'Sandbox', createdAt: now, updatedAt: now + 1, thumbnail: 'data:thumb' },
      { id: 'p3', name: 'Empty', createdAt: now, updatedAt: now },
    ])
    const link = (removed = false) => ({ kind: 'pose', name: 'x', revision: 1, folder: '/Creator/Poses/x', materialIds: [], textureIds: [], ...(removed ? { removed: true } : {}) })
    kv.set('p:p1:cleo_creator_links', { a: link(), b: link() })
    kv.set('p:p2:cleo_creator_links', { c: link(true) })
  })
  afterEach(() => {
    delete (globalThis as any).cleoDesktop
    resetCreatorChannel()
    setCreatorBackend(null)
  })

  it('links the projects that hold Creator assets, once', async () => {
    await projects.ensureCreatorLinks()
    expect((await getCreatorLinks()).projects).toEqual({ p1: true })   // p2's only asset was kept as removed
    await updateCreatorLinks({ link: [{ project: 'p1', on: false }] })
    await projects.ensureCreatorLinks()
    expect((await getCreatorLinks()).projects).toEqual({})
  })

  it('lists the projects with their pictures and Creator asset counts, migrating first', async () => {
    await projects.publishProjectDirectory()
    const dir = (await getStudioDirectory())!
    expect(dir.projects).toEqual([
      { id: 'p1', name: 'Valley', updatedAt: 1002, folder: true, creatorAssets: 2, image: 'data:cover' },
      { id: 'p2', name: 'Sandbox', updatedAt: 1001, folder: false, creatorAssets: 0, image: 'data:thumb' },
      { id: 'p3', name: 'Empty', updatedAt: 1000, folder: false, creatorAssets: 0 },
    ])
    expect((await getCreatorLinks()).projects).toEqual({ p1: true })
  })

  it('in the desktop app, lists only the folder projects (the only ones that open there)', async () => {
    (globalThis as any).cleoDesktop = { project: {} }
    await projects.publishProjectDirectory()
    expect((await getStudioDirectory())!.projects.map(p => p.id)).toEqual(['p1'])
  })
})
