import { describe, it, expect } from 'vitest'
import { BufferTarget, EncodedAudioPacketSource, EncodedPacket, EncodedVideoPacketSource, Output, WebMOutputFormat } from 'mediabunny'
import { parseWebVtt } from 'cleo'
import { KIND_EXT, KIND_LABEL, ensureExt, kindOfExt, reconcileVfs, EMPTY_VFS, type LibSnapshot } from '../src/utils/vfs'
import { SCAN_FILE_EXT, SCAN_MAGIC } from '../src/utils/scanAssets'
import { captionsAsVtt, codecLabel, formatVideoLength, videoPlaybackWarning, videoSummaryLine, type VideoAsset } from '../src/utils/videoAssets'
import { changedVideoCaptions } from '../src/utils/videoSources'
import { buildSceneRefs, collectReferencedVideoIds, SCENE_REFS_VERSION } from '../src/utils/references'
import { edgesOfAsset, edgesOfScene, walkRefs, type EdgeSpec } from '../src/utils/assetEdges'
import { isDataRel, kindOfFileName, roleOfRel, scanOfRel, scanRel } from '../src/utils/folder/layout'
import { isAssetKind } from '../src/utils/folder/meta'
import { bundleToFolder, folderToBundle, LIB_OF_KIND, type FolderSnapshot } from '../src/utils/folder/projectCodec'
import { packBundleAssets, inflateBundleAssets } from '../src/utils/bundleAssets'
import { bundleEntries, readBundle } from '../src/utils/bundleRead'
import { planMerge, remapDeep, type LocalState, type Remaps } from '../src/utils/bundleMerge'
import type { BundleData } from '../src/utils/bundle'
import { runUpload, videoFilesOf } from '../src/features/assets/uploadRouter'
import { ASSET_CATEGORY, deleteConsequence, dragPayload, iconFor } from '../src/features/assets/assetKinds'
import { isPackKind } from '../src/features/prefabs/libraries'
import { VIDEO_DRAG_MIME } from '../src/features/video/videoNodes'
import { snapFrameRate } from '../src/features/video/videoImport'

// Video assets (`.video`): a record in the libraries (utils/videoAssets.ts) whose file lives apart, in the scan store,
// as a payload of kind 'video'. These hold the record to every place an asset kind is handled (the explorer, the
// references, bundles, the project folder) and the file to the folder's Scans/ and the bundle's `scans` table, and
// check how an imported `.webm` is told from a sound.

const video = (id: string, name: string, over: Partial<VideoAsset> = {}): VideoAsset => ({
  id, name, thumbnail: 'data:image/jpeg;base64,AA==', source: { file: `${name}.mp4`, format: 'video/mp4', bytes: 4096 },
  summary: { width: 1920, height: 1080, duration: 83.4, fps: 30, codec: 'avc', hasAudio: true, audioCodec: 'aac', canDecode: true, rotation: 0 },
  bytes: 12, ...over,
})

/** A file's bytes: a recognisable run, so a mixed-up or shifted copy shows. */
const fileBytes = (seed: number) => new Uint8Array(Array.from({ length: 12 }, (_, i) => (seed * 31 + i * 7) & 255))

const libs = (over: Partial<LibSnapshot> = {}): LibSnapshot => ({
  materials: [], terrainMaterials: [], templates: [], models: [], scripts: [], animationFields: [], animations: [], rigs: [],
  tilesets: [], aiBrains: [], animControllers: [], boneMasks: [], poseAssets: [], scenes: [], images: [], textures: [],
  audioSources: [], soundSamples: [], particleSystems: [], sequences: [], surfaces: [], musicAssets: [], dialogueAssets: [],
  spriteAnimAssets: [], textureIds: [], ...over,
})

/** A real WebM: a VP9 picture and Opus sound, or the sound alone (packets written as they are, nothing encoded). */
async function webm(name: string, withPicture: boolean): Promise<File> {
  const output = new Output({ format: new WebMOutputFormat(), target: new BufferTarget() })
  const picture = withPicture ? new EncodedVideoPacketSource('vp9') : null
  if (picture) output.addVideoTrack(picture, { frameRate: 30 })
  const sound = new EncodedAudioPacketSource('opus')
  output.addAudioTrack(sound)
  await output.start()
  if (picture) await picture.add(new EncodedPacket(new Uint8Array([0x82, 0x49, 0x83, 0x42, 0, 0x13, 0xf0, 0x0f, 0x50]), 'key', 0, 1 / 30),
    { decoderConfig: { codec: 'vp09.00.10.08', codedWidth: 320, codedHeight: 180 } })
  await sound.add(new EncodedPacket(new Uint8Array([0xfc, 0xff, 0xfe]), 'key', 0, 0.02), { decoderConfig: { codec: 'opus', numberOfChannels: 2, sampleRate: 48000 } })
  await output.finalize()
  return new File([output.target.buffer!], name)
}

const file = (name: string) => new File([new Uint8Array([0])], name)

describe('a video file on its way in', () => {
  it('a .webm with a picture is a video; one with only sound stays audio', async () => {
    const clip = await webm('clip.webm', true)
    const song = await webm('song.webm', false)
    const picked = await videoFilesOf([clip, song, file('talk.mp4'), file('rock.png')])
    expect(picked.map(f => f.name)).toEqual(['clip.webm', 'talk.mp4'])

    const videos: string[] = [], sounds: string[] = []
    await runUpload([clip, song], {
      importModelFiles: async () => {}, emit: () => {},
      importVideos: async files => { videos.push(...files.map(f => f.name)) },
      importAudio: async files => { sounds.push(...files.map(f => f.name)) },
    })
    expect(videos).toEqual(['clip.webm'])
    expect(sounds).toEqual(['song.webm'])
  })

  it('takes every other video extension by its name, with the captions files named as it is', async () => {
    const files = ['a.mp4', 'b.M4V', 'c.mov', 'd.mkv', 'a.vtt', 'c.en.srt', 'other.vtt'].map(file)
    const picked = await videoFilesOf(files, async () => false)
    expect(picked.map(f => f.name)).toEqual(['a.mp4', 'b.M4V', 'c.mov', 'd.mkv', 'a.vtt', 'c.en.srt'])
    // Captions alone are not a video import.
    expect(await videoFilesOf([file('a.vtt')])).toEqual([])
  })

  it('a video with no importer set is still not taken for a sound', async () => {
    const sounds: string[] = []
    await runUpload([await webm('clip.webm', true)], {
      importModelFiles: async () => {}, emit: () => {}, importAudio: async files => { sounds.push(...files.map(f => f.name)) },
    })
    expect(sounds).toEqual([])
  })

  it('snaps a measured frame rate to the standard one it is within half a percent of', () => {
    expect(snapFrameRate(29.971)).toBeCloseTo(30000 / 1001, 6)
    expect(snapFrameRate(24.02)).toBe(24)
    expect(snapFrameRate(17.3)).toBe(17.3)
    expect(snapFrameRate(0)).toBe(30)
  })

  it('reads SubRip captions as WebVTT, and says when a codec will not play everywhere', () => {
    const srt = '1\r\n00:00:01,000 --> 00:00:02,500\r\nHello\r\n\r\n2\r\n00:00:03,000 --> 00:00:04,000\r\nThere\r\n'
    const vtt = captionsAsVtt(srt)
    expect(vtt.startsWith('WEBVTT\n\n')).toBe(true)
    expect(vtt).toContain('00:00:01.000 --> 00:00:02.500')
    expect(parseWebVtt(vtt).map(c => [c.start, c.end, c.text])).toEqual([[1, 2.5, 'Hello'], [3, 4, 'There']])
    expect(captionsAsVtt('WEBVTT\n\n00:01.000 --> 00:02.000\nHi')).toBe('WEBVTT\n\n00:01.000 --> 00:02.000\nHi')
    expect(videoPlaybackWarning({ codec: 'avc', canDecode: true })).toBe(null)
    expect(videoPlaybackWarning({ codec: 'hevc', canDecode: true })).toMatch(/HEVC/)
    expect(videoPlaybackWarning({ codec: 'prores', canDecode: false })).toMatch(/cannot decode/)
    expect(codecLabel('vp9')).toBe('VP9')
    expect(formatVideoLength(83.4)).toBe('1:23')
    expect(formatVideoLength(3723)).toBe('1:02:03')
    expect(videoSummaryLine(video('v1', 'Intro').summary)).toBe('1920 × 1080, 1:23, 30 fps, H.264, sound (AAC)')
  })
})

describe('a video in the explorer', () => {
  it('maps to its extension and back, and keeps it through a rename', () => {
    expect(KIND_EXT.video).toBe('.video')
    expect(kindOfExt('.video')).toBe('video')
    expect(KIND_LABEL.video).toBe('video')
    expect(ensureExt('Intro.mp4', 'video')).toBe('Intro.video')
  })

  it('is indexed under its extension, drags as a video, and is no prefab kind', () => {
    const next = reconcileVfs(EMPTY_VFS, libs({ videoAssets: [video('v1', 'Intro')] }), { prune: true }).next
    expect(next.entries.map(e => [e.path, e.kind, e.assetId])).toEqual([['/Intro.video', 'video', 'v1']])
    expect(dragPayload('video', 'v1')).toEqual([[VIDEO_DRAG_MIME, 'v1']])
    expect(ASSET_CATEGORY.video).toBe('cinematics')
    expect(iconFor('video')).not.toBe(iconFor('sequence'))
    expect(deleteConsequence('video')).toMatch(/go black; its file is deleted/)
    expect(isPackKind('video')).toBe(false)
  })

  it('keeps its file in the scan store as a payload of its own kind, not a container', () => {
    expect(SCAN_MAGIC.video).toBe('')
    expect(SCAN_FILE_EXT.video).toBe('.cgvid')
  })

  it('tells which videos a library change changed the captions of', () => {
    const before = [video('a', 'A'), video('b', 'B', { captions: 'WEBVTT\n' }), video('c', 'C')]
    const after = [video('a', 'A'), video('b', 'B', { captions: 'WEBVTT\n\nx' }), video('d', 'D')]
    expect(changedVideoCaptions(before, after).sort()).toEqual(['b', 'c'])
    expect(changedVideoCaptions(before, before)).toEqual([])
    // The library read in after a node asked: a video with captions is asked again, one without is not.
    expect(changedVideoCaptions([], [video('a', 'A'), video('b', 'B', { captions: 'WEBVTT\n' })])).toEqual(['b'])
  })
})

describe('what references a video', () => {
  const edges = (value: unknown) => { const out: EdgeSpec[] = []; walkRefs(value, out); return out.map(e => `${e.to.kind}:${e.to.id}@${e.field}`) }

  it('a Video or UI Video node names it by `videoId`, and a slot showing it by its texture id', () => {
    expect(edges({ children: [{ type: 'video', video: { videoId: 'v1' } }, { type: 'uiVideo', ui: { videoId: 'v2' } }] }))
      .toEqual(['video:v1@videoId', 'video:v2@videoId'])
    // A material showing a video: an edge to the video, never to a texture called `video:v3`.
    expect(edgesOfAsset('material', { id: 'm1', name: 'Screen', material: { textures: { emissive: 'video:v3', baseColor: 'wood.png' } } } as any)
      .map(e => `${e.to.kind}:${e.to.id}@${e.field}`)).toEqual(['video:v3@textures.emissive', 'texture:wood.png@textures.baseColor'])
    expect(edges({ textureId: 'video:v4' })).toEqual(['video:v4@textureId'])
    // A video itself names nothing.
    expect(edgesOfAsset('video', video('v1', 'Intro'))).toEqual([])
  })

  it('a scene records the videos it plays and shows in its refs, and its texture ids leave their pictures out', () => {
    // A stub with only what the collectors touch: the node-env suite has no GL context for a real Scene.
    const node = (over: object) => ({ isEditorOwned: false, getVariable: () => undefined, ...over })
    const stage = {
      nodes: new Set([
        node({ nodeType: 'video', videoId: 'v1' }),
        node({ nodeType: 'video', videoId: null }),
        node({ nodeType: 'video', videoId: 'preview', isEditorOwned: true }),
      ]),
      uiNodes: new Set([{ nodeType: 'uiVideo', videoId: 'v2' }, { nodeType: 'uiImage', textureId: 'video:v3' }]),
      landscapes: [], tilemaps: [], sprites: [], sounds: [], controllers: [],
    } as any
    expect([...collectReferencedVideoIds(stage)].sort()).toEqual(['v1', 'v2', 'v3'])
    expect(collectReferencedVideoIds(null).size).toBe(0)
    const refs = buildSceneRefs(stage)
    expect(refs.version).toBe(SCENE_REFS_VERSION)
    expect(refs.videoIds?.sort()).toEqual(['v1', 'v2', 'v3'])
    expect(refs.textureIds).not.toContain('video:v3')
    expect(edgesOfScene(refs as any).map(e => `${e.to.kind}:${e.to.id}`).filter(k => k.startsWith('video:')).sort())
      .toEqual(['video:v1', 'video:v2', 'video:v3'])
  })
})

describe('a video in a project folder', () => {
  it('names its file by kind and id, and reads it back', () => {
    expect(scanRel('v:1', 'video')).toBe('Scans/v%3A1.cgvid')
    expect(scanOfRel(scanRel('v:1', 'video'))).toEqual({ id: 'v:1', kind: 'video' })
    expect(roleOfRel(scanRel('v1', 'video'))).toBe('scan')
    expect(isDataRel(scanRel('v1', 'video'))).toBe(true)
    expect(kindOfFileName('Intro.video')).toBe('video')
    expect(isAssetKind('video')).toBe(true)
    expect(LIB_OF_KIND.video).toBe('videoAssets')
  })

  it('writes the record in Assets/ and the file in Scans/, and reads both back', async () => {
    const project: BundleData = {
      manifest: { formatVersion: 2, kind: 'project', createdAt: 0, projectName: 'Cinema', sceneMetas: [] },
      scenes: {},
      libraries: {
        materials: [], terrainMaterials: [], templates: [], models: [], scripts: [], animationFields: [], animations: [], tilesets: [],
        videoAssets: [video('v1', 'Intro', { captions: 'WEBVTT\n\n00:01.000 --> 00:02.000\nHi' })],
      } as any,
      vfs: { version: 1, folders: ['/Video'], entries: [{ path: '/Video/Intro.video', kind: 'video', assetId: 'v1', created: 1 }] },
      textures: [],
      scans: [{ id: 'v1', kind: 'video', bytes: new Blob([fileBytes(1)], { type: 'video/mp4' }) }],
    }
    const { snapshot, notes } = await bundleToFolder(project, { uid: 'u' })
    expect(notes).toEqual([])
    expect([...snapshot.files.keys()].sort()).toEqual(['Assets/Video/Intro.video', 'Assets/Video/Intro.video.meta', 'Scans/v1.cgvid', 'project.cleo'])
    expect([...(snapshot.files.get('Scans/v1.cgvid') as Uint8Array)]).toEqual([...fileBytes(1)])

    const files = new Map<string, string | Uint8Array>()
    for (const [rel, c] of snapshot.files) files.set(rel, typeof c === 'string' ? new TextEncoder().encode(c) : c)
    const read = await folderToBundle({ files, dirs: snapshot.dirs, blobs: snapshot.blobs } satisfies FolderSnapshot)
    expect(read.blocked).toEqual([])
    // The poster is not committed (Studio's cache keeps it), as for every rendered picture.
    expect(read.bundle.libraries.videoAssets).toEqual([{ ...project.libraries.videoAssets![0], thumbnail: '' }])
    const back = (read.bundle.scans ?? []).find(s => s.id === 'v1')
    expect(back?.kind).toBe('video')
    expect([...new Uint8Array(back!.bytes as ArrayBuffer)]).toEqual([...fileBytes(1)])
  })
})

describe('a video in an export bundle', () => {
  const bundle = (): BundleData => ({
    manifest: { formatVersion: 2, kind: 'project', createdAt: 0, sceneMetas: [] },
    scenes: {},
    libraries: { materials: [], terrainMaterials: [], templates: [], models: [], scripts: [], animationFields: [], animations: [], tilesets: [],
      videoAssets: [video('v1', 'Intro', { captions: 'WEBVTT\n' })] } as any,
    vfs: { version: 1, folders: [], entries: [] },
    textures: [],
    scans: [{ id: 'v1', kind: 'video', bytes: new Blob([fileBytes(1)], { type: 'video/mp4' }) }],
  })

  it('packs its file into assets.bin as a scan and inflates it back, kind and bytes', async () => {
    const { blob, index } = await packBundleAssets(bundle())
    expect(index.scans?.map(s => [s.id, s.kind])).toEqual([['v1', 'video']])
    const back = bundle()
    back.scans = undefined
    await inflateBundleAssets(back, blob, index)
    expect(back.scans!.map(s => [s.id, s.kind, [...new Uint8Array(s.bytes as ArrayBuffer)]])).toEqual([['v1', 'video', [...fileBytes(1)]]])
  })

  it('writes the library and reads it back with the file', async () => {
    const entries = await bundleEntries(bundle())
    const byPath = new Map(entries.map(e => [e.path, e.data]))
    expect(byPath.has('libraries/videoAssets.json')).toBe(true)
    const { bundle: read } = await readBundle({
      async json(p) { const d = byPath.get(p); return typeof d === 'string' ? JSON.parse(d) : null },
      async bytes(p) { const d = byPath.get(p); return d instanceof ArrayBuffer ? d : null },
      async scenePaths() { return [] },
    })
    expect(read.libraries.videoAssets).toEqual(bundle().libraries.videoAssets)
    expect(read.scans?.map(s => [s.id, s.kind, [...new Uint8Array(s.bytes as ArrayBuffer)]])).toEqual([['v1', 'video', [...fileBytes(1)]]])
  })

  it('re-mints an id the project has, and moves the file, the explorer entry, the nodes and the slots showing it', () => {
    const b = bundle()
    b.manifest.sceneMetas = [{ id: 'sc', name: 'Lobby', updatedAt: 0 }]
    b.scenes = { sc: { scene: { type: 'node', name: 'root', id: 'r', children: [
      { type: 'model', name: 'TV', id: 'n1', material: { textures: { emissive: 'video:v1', baseColor: 'video:other' } },
        children: [{ type: 'video', name: 'video', id: 'n2', video: { videoId: 'v1' }, children: [] }] },
    ] }, savedAt: 0 } as any }
    b.vfs.entries = [{ path: '/Intro.video', kind: 'video', assetId: 'v1' }]
    const local: LocalState = {
      materialIds: new Set(), terrainMaterialIds: new Set(), templateIds: new Set(), modelIds: new Set(), scriptIds: new Set(),
      animationFieldIds: new Set(), animationIds: new Set(), rigIds: new Set(), tilesetIds: new Set(), aiBrainIds: new Set(),
      particleSystemIds: new Set(), sequenceIds: new Set(), surfaceIds: new Set(), musicIds: new Set(), dialogueIds: new Set(),
      animControllerIds: new Set(), boneMaskIds: new Set(), poseAssetIds: new Set(), sceneIds: new Set(), sceneNames: new Set(),
      textures: new Map(), audio: new Map(), audioSourceIds: new Set(), soundSampleIds: new Set(), vfsPaths: new Set(), vfsFolders: new Set(),
      videoIds: new Set(['v1']),
    }
    const plan = planMerge(b, local)
    const id = plan.videoAssets[0].id
    expect(id).not.toBe('v1')
    expect(plan.scans.map(s => [s.id, s.kind])).toEqual([[id, 'video']])
    expect(plan.vfsEntries[0].assetId).toBe(id)
    const tv = (plan.scenes[0].data.scene as any).children[0]
    expect(tv.material.textures).toEqual({ emissive: `video:${id}`, baseColor: 'video:other' })
    expect(tv.children[0].video.videoId).toBe(id)
  })

  it('leaves a node naming a video alone when the remaps carry no video table (a prefab install)', () => {
    const node = { video: { videoId: 'v1' }, material: { textures: { emissive: 'video:v1' } } }
    remapDeep(node, { tex: new Map(), mat: new Map() } as unknown as Remaps)
    expect(node).toEqual({ video: { videoId: 'v1' }, material: { textures: { emissive: 'video:v1' } } })
  })
})
