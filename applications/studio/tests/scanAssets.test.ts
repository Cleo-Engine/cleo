import { describe, it, expect } from 'vitest'
import { createHash } from 'crypto'
import { KIND_EXT, KIND_LABEL, ensureExt, kindOfExt, reconcileVfs, EMPTY_VFS, type LibSnapshot } from '../src/utils/vfs'
import { SCAN_FILE_EXT, type ScanAsset } from '../src/utils/scanAssets'
import { buildSceneRefs, collectReferencedPointCloudIds, collectReferencedSplatIds, SCENE_REFS_VERSION } from '../src/utils/references'
import { edgesOfAsset, edgesOfScene, walkRefs } from '../src/utils/assetEdges'
import { isDataRel, kindOfFileName, roleOfRel, scanOfRel, scanRel } from '../src/utils/folder/layout'
import { isAssetKind } from '../src/utils/folder/meta'
import { bundleToFolder, folderToBundle, LIB_OF_KIND, type FolderSnapshot } from '../src/utils/folder/projectCodec'
import { filesToRead, readFolderDelta, type ListedFile } from '../src/utils/folder/folderDelta'
import { packBundleAssets, inflateBundleAssets } from '../src/utils/bundleAssets'
import { bundleEntries, readBundle } from '../src/utils/bundleRead'
import { planMerge, remapDeep, type LocalState, type Remaps } from '../src/utils/bundleMerge'
import type { BundleData } from '../src/utils/bundle'
import { ASSET_CATEGORY, dragPayload, iconFor } from '../src/features/assets/assetKinds'
import { NODE_CATEGORY } from '../src/features/sceneInspector/nodeCategories'
import { ADD_ITEMS } from '../src/features/sceneInspector/addCatalog'
import { featureOfAddItem } from '../src/features/projectFeatures/featureUi'
import { isPackKind } from '../src/features/prefabs/libraries'

// Scan assets: a point cloud (`.pointcloud`) and a Gaussian splats capture (`.splats`), records in two libraries whose
// payloads live apart in the scan store. These hold the record half to every place an asset kind is handled (the
// explorer's index, references, the folder project, bundles) and the payload half to the folder's Scans/ files and
// the bundle's `scans` table.

const scan = (id: string, name: string, count = 1000): ScanAsset => ({
  id, name, thumbnail: 'data:image/png;base64,AA', source: { file: `${name}.las`, format: 'las', bytes: 4096 },
  summary: { count, bounds: { min: [0, 0, 0], max: [1, 2, 3] }, origin: [100, 0, 200], parts: 3 }, bytes: 12,
})

/** A payload's bytes: a header-like run, so a mixed-up or shifted copy shows. */
const payload = (seed: number) => new Uint8Array(Array.from({ length: 12 }, (_, i) => (seed * 31 + i * 7) & 255))

const libs = (over: Partial<LibSnapshot> = {}): LibSnapshot => ({
  materials: [], terrainMaterials: [], templates: [], models: [], scripts: [], animationFields: [], animations: [], rigs: [],
  tilesets: [], aiBrains: [], animControllers: [], boneMasks: [], poseAssets: [], scenes: [], images: [], textures: [],
  audioSources: [], soundSamples: [], particleSystems: [], sequences: [], surfaces: [], musicAssets: [], dialogueAssets: [],
  spriteAnimAssets: [], textureIds: [], ...over,
})

describe('the two scan kinds in the explorer', () => {
  it('map to their extensions and back, and keep them through a rename', () => {
    expect(KIND_EXT.pointCloud).toBe('.pointcloud')
    expect(KIND_EXT.splats).toBe('.splats')
    expect(kindOfExt('.pointcloud')).toBe('pointCloud')
    expect(kindOfExt('.SPLATS')).toBe('splats')
    expect(KIND_LABEL.pointCloud).toBe('point cloud')
    expect(KIND_LABEL.splats).toBe('Gaussian splats')
    expect(ensureExt('Site.mat', 'pointCloud')).toBe('Site.pointcloud')
    expect(ensureExt('Room', 'splats')).toBe('Room.splats')
  })

  it('index each library record under its extension', () => {
    const next = reconcileVfs(EMPTY_VFS, libs({ pointClouds: [scan('p1', 'Quarry')], splatAssets: [scan('s1', 'Statue')] }), { prune: true }).next
    expect(next.entries.map(e => [e.path, e.kind, e.assetId])).toEqual([
      ['/Quarry.pointcloud', 'pointCloud', 'p1'],
      ['/Statue.splats', 'splats', 's1'],
    ])
  })

  it('drag as a node-making payload, take the colour of the nodes that show them, and carry no prefab', () => {
    expect(dragPayload('pointCloud', 'p1')).toEqual([['text/cleo-point-cloud', 'p1']])
    expect(dragPayload('splats', 's1')).toEqual([['text/cleo-splats', 's1']])
    expect(ASSET_CATEGORY.pointCloud).toBe(NODE_CATEGORY.pointCloud)
    expect(ASSET_CATEGORY.splats).toBe(NODE_CATEGORY.splats)
    expect(iconFor('pointCloud')).not.toBe(iconFor('splats'))
    expect(isPackKind('pointCloud')).toBe(false)
    expect(isPackKind('splats')).toBe(false)
    expect(isPackKind('model')).toBe(true)
  })

  it('offer a node each in the Add catalog, gated by its own feature', () => {
    for (const [id, feature] of [['pointCloud', 'pointClouds'], ['splats', 'splats']]) {
      const item = ADD_ITEMS.find(i => i.id === id)
      expect(item?.category, id).toBe('data')
      expect(featureOfAddItem(id)).toBe(feature)
    }
  })
})

describe('what a scene shows of them', () => {
  // A stub with only what the collectors touch: the node-env suite has no GL context for a real Scene.
  const node = (over: any) => ({ isEditorOwned: false, ...over })
  const stage = () => ({
    nodes: [], landscapes: [], tilemaps: [], sprites: [], sounds: [], uiNodes: [], controllers: [],
    pointClouds: new Set([node({ pointCloudId: 'p1' }), node({ pointCloudId: '' }), node({ pointCloudId: 'preview', isEditorOwned: true })]),
    splatNodes: new Set([node({ splatsId: 's1' }), node({ splatsId: 's2' })]),
  }) as any

  it('collects both id fields, skipping an empty one and an editor-owned node', () => {
    expect([...collectReferencedPointCloudIds(stage())]).toEqual(['p1'])
    expect([...collectReferencedSplatIds(stage())].sort()).toEqual(['s1', 's2'])
    expect(collectReferencedPointCloudIds(null).size).toBe(0)
  })

  it('records them in the scene refs, which the reference graph reads back as edges', () => {
    const refs = buildSceneRefs(stage())
    expect(refs.version).toBe(SCENE_REFS_VERSION)
    expect(refs.pointCloudIds).toEqual(['p1'])
    expect(refs.splatIds?.sort()).toEqual(['s1', 's2'])
    const edges = edgesOfScene(refs as any).map(e => `${e.to.kind}:${e.to.id}`)
    expect(edges).toContain('pointCloud:p1')
    expect(edges).toContain('splats:s2')
  })

  it('finds a saved node naming one, in a template or anywhere a node tree is kept', () => {
    const out: { to: { kind: string; id: string } }[] = []
    walkRefs({ children: [{ type: 'pointCloud', pointCloudId: 'p1' }, { type: 'splats', splatsId: 's1' }] }, out as any)
    expect(out.map(e => `${e.to.kind}:${e.to.id}`).sort()).toEqual(['pointCloud:p1', 'splats:s1'])
    // A scan itself names nothing.
    expect(edgesOfAsset('pointCloud', scan('p1', 'Quarry'))).toEqual([])
  })
})

describe('a scan in a project folder', () => {
  it('names its payload file by kind and id, and reads it back', () => {
    expect(scanRel('p1', 'pointCloud')).toBe(`Scans/p1${SCAN_FILE_EXT.pointCloud}`)
    expect(scanRel('s:1', 'splats')).toBe('Scans/s%3A1.cgspl')
    expect(scanOfRel(scanRel('s:1', 'splats'))).toEqual({ id: 's:1', kind: 'splats' })
    expect(scanOfRel('Scans/p1.bin')).toBe(null)
    expect(roleOfRel(scanRel('p1', 'pointCloud'))).toBe('scan')
    expect(roleOfRel('Scans/notes.txt')).toBe('other')
    expect(isDataRel(scanRel('p1', 'pointCloud'))).toBe(true)
    // The record is an asset file of its own kind.
    expect(kindOfFileName('Quarry.pointcloud')).toBe('pointCloud')
    expect(kindOfFileName('Statue.splats')).toBe('splats')
    expect(isAssetKind('pointCloud') && isAssetKind('splats')).toBe(true)
    expect(LIB_OF_KIND.pointCloud).toBe('pointClouds')
    expect(LIB_OF_KIND.splats).toBe('splatAssets')
  })

  const project = (): BundleData => ({
    manifest: { formatVersion: 2, kind: 'project', createdAt: 0, projectName: 'Survey', sceneMetas: [] },
    scenes: {},
    libraries: {
      materials: [], terrainMaterials: [], templates: [], models: [], scripts: [], animationFields: [], animations: [], tilesets: [],
      pointClouds: [scan('p1', 'Quarry')], splatAssets: [scan('s1', 'Statue')],
    } as any,
    vfs: { version: 1, folders: ['/Scans'], entries: [
      { path: '/Scans/Quarry.pointcloud', kind: 'pointCloud', assetId: 'p1', created: 1 },
      { path: '/Scans/Statue.splats', kind: 'splats', assetId: 's1', created: 1 },
    ] },
    textures: [],
    // One handed over as the store's Blob, one as bytes: an export does the first, a read-back the second.
    scans: [
      { id: 'p1', kind: 'pointCloud', bytes: new Blob([payload(1)]) },
      { id: 's1', kind: 'splats', bytes: payload(2).slice().buffer },
    ],
  })

  /** Disk round trip of a snapshot: text files are what a reader gets back as bytes. */
  const asRead = (snapshot: FolderSnapshot): FolderSnapshot => {
    const files = new Map<string, string | Uint8Array>()
    for (const [rel, c] of snapshot.files) files.set(rel, typeof c === 'string' ? new TextEncoder().encode(c) : c)
    return { files, dirs: snapshot.dirs, blobs: snapshot.blobs }
  }

  it('writes the records in Assets/ and the payloads in Scans/, and reads both back', async () => {
    const { snapshot, notes } = await bundleToFolder(project(), { uid: 'u' })
    expect(notes).toEqual([])
    expect([...snapshot.files.keys()].sort()).toEqual([
      'Assets/Scans/Quarry.pointcloud', 'Assets/Scans/Quarry.pointcloud.meta', 'Assets/Scans/Statue.splats', 'Assets/Scans/Statue.splats.meta',
      'Scans/p1.cgpts', 'Scans/s1.cgspl', 'project.cleo',
    ])
    expect([...(snapshot.files.get('Scans/p1.cgpts') as Uint8Array)]).toEqual([...payload(1)])

    const read = await folderToBundle(asRead(snapshot))
    expect(read.blocked).toEqual([])
    // The thumbnail is not committed (Studio's cache keeps it), as for every rendered picture.
    expect(read.bundle.libraries.pointClouds).toEqual([{ ...scan('p1', 'Quarry'), thumbnail: '' }])
    expect(read.bundle.libraries.splatAssets).toEqual([{ ...scan('s1', 'Statue'), thumbnail: '' }])
    const back = new Map((read.bundle.scans ?? []).map(s => [s.id, s]))
    expect(back.get('p1')?.kind).toBe('pointCloud')
    expect([...new Uint8Array(back.get('p1')!.bytes as ArrayBuffer)]).toEqual([...payload(1)])
    expect([...new Uint8Array(back.get('s1')!.bytes as ArrayBuffer)]).toEqual([...payload(2)])
  })

  it('opening the folder puts a new or changed payload in the cache, and a deleted one out of it', async () => {
    const { snapshot } = await bundleToFolder(project(), { uid: 'u' })
    const sha = (c: string | Uint8Array) => createHash('sha256').update(typeof c === 'string' ? Buffer.from(c, 'utf8') : Buffer.from(c)).digest('hex')
    const listingOf = (files: Map<string, string | Uint8Array>): ListedFile[] => [...files].map(([rel, c]) => ({ rel, sha: sha(c) }))
    const open = (files: Map<string, string | Uint8Array>, previous = new Map()) => {
      const listing = listingOf(files)
      const read = new Map(filesToRead(listing, previous).map(rel => [rel, files.get(rel)!]))
      return readFolderDelta({ listing, dirs: snapshot.dirs, previous, read, getBlob: h => snapshot.blobs.get(h) })
    }

    const cold = await open(snapshot.files)
    expect(cold.scans.put.map(s => [s.id, s.kind, [...s.bytes]]).sort()).toEqual([['p1', 'pointCloud', [...payload(1)]], ['s1', 'splats', [...payload(2)]]])
    expect(cold.next.get('Scans/p1.cgpts')?.sha).toBe(sha(payload(1)))

    // Nothing changed: nothing is read again.
    expect(filesToRead(listingOf(snapshot.files), cold.next)).toEqual([])
    // A re-import elsewhere changed one; the other was deleted.
    const files = new Map(snapshot.files)
    files.set('Scans/p1.cgpts', payload(9))
    files.delete('Scans/s1.cgspl')
    const warm = await open(files, cold.next)
    expect(warm.scans.put.map(s => [s.id, [...s.bytes]])).toEqual([['p1', [...payload(9)]]])
    expect(warm.scans.removed).toEqual(['s1'])
  })
})

describe('a scan in an export bundle', () => {
  const bundle = (): BundleData => ({
    manifest: { formatVersion: 2, kind: 'project', createdAt: 0, sceneMetas: [] },
    scenes: {},
    libraries: { materials: [], terrainMaterials: [], templates: [], models: [], scripts: [], animationFields: [], animations: [], tilesets: [],
      pointClouds: [scan('p1', 'Quarry')], splatAssets: [scan('s1', 'Statue')] } as any,
    vfs: { version: 1, folders: [], entries: [] },
    textures: [],
    scans: [
      { id: 'p1', kind: 'pointCloud', bytes: new Blob([payload(1)]) },
      { id: 's1', kind: 'splats', bytes: payload(2).slice().buffer },
    ],
  })

  it('packs each payload into assets.bin as a side table and inflates it back, kinds and bytes', async () => {
    const b = bundle()
    const { blob, index } = await packBundleAssets(b)
    expect(b.scans).toEqual([])
    expect(index.scans?.map(s => [s.id, s.kind])).toEqual([['p1', 'pointCloud'], ['s1', 'splats']])
    const back = bundle()
    back.scans = undefined
    await inflateBundleAssets(back, blob, index)
    expect(back.scans!.map(s => [s.id, s.kind, [...new Uint8Array(s.bytes as ArrayBuffer)]]))
      .toEqual([['p1', 'pointCloud', [...payload(1)]], ['s1', 'splats', [...payload(2)]]])
  })

  it('writes the two libraries and reads them back with their payloads', async () => {
    const entries = await bundleEntries(bundle())
    const byPath = new Map(entries.map(e => [e.path, e.data]))
    expect(byPath.has('libraries/pointClouds.json')).toBe(true)
    expect(byPath.has('libraries/splatAssets.json')).toBe(true)
    const { bundle: read, transfer } = await readBundle({
      async json(p) { const d = byPath.get(p); return typeof d === 'string' ? JSON.parse(d) : null },
      async bytes(p) { const d = byPath.get(p); return d instanceof ArrayBuffer ? d : null },
      async scenePaths() { return [] },
    })
    expect(read.libraries.pointClouds?.map(p => p.id)).toEqual(['p1'])
    expect(read.libraries.splatAssets?.[0].summary).toEqual(scan('s1', 'Statue').summary)
    expect(read.scans?.map(s => s.id)).toEqual(['p1', 's1'])
    expect(transfer).toContain(read.scans![0].bytes)
  })

  it('re-mints an id the project already has, and moves the payload, the explorer entry and every node with it', () => {
    const b = bundle()
    b.manifest.sceneMetas = [{ id: 'sc', name: 'Site', updatedAt: 0 }]
    b.scenes = { sc: { scene: { type: 'node', name: 'root', id: 'r', children: [{ type: 'pointCloud', name: 'Quarry', id: 'n1', pointCloudId: 'p1', children: [] }] }, savedAt: 0 } as any }
    b.vfs.entries = [{ path: '/Quarry.pointcloud', kind: 'pointCloud', assetId: 'p1' }, { path: '/Statue.splats', kind: 'splats', assetId: 's1' }]
    const local: LocalState = {
      materialIds: new Set(), terrainMaterialIds: new Set(), templateIds: new Set(), modelIds: new Set(), scriptIds: new Set(),
      animationFieldIds: new Set(), animationIds: new Set(), rigIds: new Set(), tilesetIds: new Set(), aiBrainIds: new Set(),
      particleSystemIds: new Set(), sequenceIds: new Set(), surfaceIds: new Set(), musicIds: new Set(), dialogueIds: new Set(),
      animControllerIds: new Set(), boneMaskIds: new Set(), poseAssetIds: new Set(), sceneIds: new Set(), sceneNames: new Set(),
      textures: new Map(), audio: new Map(), audioSourceIds: new Set(), soundSampleIds: new Set(), vfsPaths: new Set(), vfsFolders: new Set(),
      pointCloudIds: new Set(['p1']), splatIds: new Set(),
    }
    const plan = planMerge(b, local)
    const id = plan.pointClouds[0].id
    expect(id).not.toBe('p1')
    expect(plan.splatAssets[0].id).toBe('s1')
    expect(plan.scans.map(s => s.id)).toEqual([id, 's1'])
    expect(plan.vfsEntries.find(e => e.kind === 'pointCloud')?.assetId).toBe(id)
    expect((plan.scenes[0].data.scene as any).children[0].pointCloudId).toBe(id)
  })

  it('leaves a node naming a scan alone when the remaps carry no scan tables (a prefab install)', () => {
    const node = { pointCloudId: 'p1', splatsId: 's1' }
    remapDeep(node, { tex: new Map(), mat: new Map() } as unknown as Remaps)
    expect(node).toEqual({ pointCloudId: 'p1', splatsId: 's1' })
  })
})
