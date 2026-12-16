import { describe, it, expect } from 'vitest'
import { Scene, Node, FaceNode } from 'cleo'
import { buildFaceAsset, type FaceAsset } from '../src/utils/faces'
import { buildFileManagerData, kindOfExt, reconcileVfs, KIND_EXT, KIND_LABEL, type LibSnapshot } from '../src/utils/vfs'
import { planMerge } from '../src/utils/bundleMerge'
import type { LocalState } from '../src/utils/bundleMerge'
import { BUNDLE_FORMAT_VERSION } from '../src/utils/bundle'
import type { BundleData } from '../src/utils/bundle'
import { edgesOfAsset, edgesOfScene, walkRefs } from '../src/utils/assetEdges'
import type { EdgeSpec } from '../src/utils/assetEdges'
import { buildSceneRefs, collectReferencedFaceIds } from '../src/utils/references'
import { projectGameData } from '../src/features/publish/projectGameData'
import type { PoseAsset } from '../src/utils/poseAssets'

/**
 * The `.face` asset kind in Studio: its file kind in the explorer, everything that names a face by id (a placed
 * model's `faceAsset`, a Face node's `face.asset`, a skeleton's `face`, a face's `extends`) and the pose assets a face's
 * bone poses come from, a bundle merge re-minting a colliding face across all of them, and the application data
 * shipping the faces with their pose bindings resolved.
 */

const pose = (): PoseAsset => ({
  id: 'mouthPoses', name: 'Mouth poses', rigId: 'rig1',
  poses: [{ id: 'open', name: 'Open', bones: [{ name: 'jaw', rotation: [0.2, 0, 0, 0.98] }] }],
})

/** A face that extends another and binds `jawOpen` to a morph and to a pose of a pose asset. */
const smile = (): FaceAsset => ({
  ...buildFaceAsset('Smile', [], 'smile'),
  extends: 'base',
  controls: {
    jawOpen: {
      morphs: [['mouthOpen', 1]],
      poses: [{ bones: [], weight: 1, ref: { asset: 'mouthPoses', pose: 'open' } }],
    },
  },
})
const base = (): FaceAsset => buildFaceAsset('Base', [], 'base')

const libs = (over: Partial<LibSnapshot> = {}): LibSnapshot => ({
  materials: [], terrainMaterials: [], templates: [], models: [],
  scripts: [], animationFields: [], animations: [], rigs: [], tilesets: [], aiBrains: [], particleSystems: [], sequences: [], surfaces: [], musicAssets: [], dialogueAssets: [], spriteAnimAssets: [], animControllers: [], boneMasks: [], poseAssets: [], scenes: [],
  images: [], textures: [], audioSources: [], soundSamples: [], textureIds: [],
  ...over,
})

describe('the face asset kind', () => {
  it('is a .face file in the explorer', () => {
    expect(KIND_EXT.face).toBe('.face')
    expect(KIND_LABEL.face).toBe('face')
    expect(kindOfExt('.face')).toBe('face')
    expect(kindOfExt('.FACE')).toBe('face')
    const { next } = reconcileVfs({ version: 1, folders: [], entries: [] }, libs({ faces: [smile()] }))
    expect(next.entries).toEqual([expect.objectContaining({ path: '/Smile.face', kind: 'face', assetId: 'smile' })])
    // Shown while the face exists, hidden (not dropped) once it is gone.
    expect(buildFileManagerData(next, libs({ faces: [smile()] })).map(e => e.id)).toEqual(['/Smile.face'])
    expect(buildFileManagerData(next, libs())).toEqual([])
  })

  it('is new and empty', () => {
    const empty = buildFaceAsset('Face')
    expect(empty.version).toBe(2)
    expect(empty.controls).toEqual({})
  })
})

describe('what names a face', () => {
  const kinds = (edges: EdgeSpec[]) => edges.map(e => [e.to.kind, e.to.id, e.field])

  it("a placed model's faceAsset and a Face node's face.asset, in any subtree", () => {
    const out: EdgeSpec[] = []
    walkRefs({
      type: 'model', name: 'Head', faceAsset: 'smile', children: [
        { type: 'face', name: 'Face', face: { asset: 'base', blink: false, held: { jawOpen: 0.5 } }, children: [] },
        // Not a Face node: an object under `face` names nothing.
        { type: 'node', name: 'Other', face: { asset: 'nope' }, children: [] },
      ],
    }, out)
    expect(kinds(out)).toEqual([['face', 'smile', 'faceAsset'], ['face', 'base', 'face.asset']])
    // A model asset's subtree is walked the same way.
    expect(kinds(edgesOfAsset('model', { id: 'm1', name: 'Head', nodeJson: { type: 'model', faceAsset: 'smile', children: [] } })))
      .toEqual([['face', 'smile', 'faceAsset']])
  })

  it("a skeleton's default face, by id only", () => {
    expect(kinds(edgesOfAsset('rig', { id: 'rig1', name: 'Rig', animationIds: [], face: 'smile' }))).toEqual([['face', 'smile', 'face']])
    // A project from before faces were assets may hold an embedded face there: it names nothing.
    expect(edgesOfAsset('rig', { id: 'rig1', name: 'Rig', animationIds: [], face: { slots: {} } })).toEqual([])
  })

  it('a face: the face it extends and the pose assets its bone poses come from', () => {
    expect(kinds(edgesOfAsset('face', smile()))).toEqual([
      ['face', 'base', 'extends'],
      ['pose', 'mouthPoses', 'controls.jawOpen.poses[0].ref.asset'],
    ])
    // The built-in Standard face is not an asset.
    expect(edgesOfAsset('face', { ...base(), extends: 'standard' })).toEqual([])
  })

  it("a scene: its models' faces and its Face nodes' assets", () => {
    const scene = new Scene()
    const head = new Node('Head')
    head.faceAsset = 'smile'
    scene.addNode(head)
    scene.addNode(new FaceNode('Face', { asset: 'base' }))
    scene.addNode(new FaceNode('Automatic'))
    expect([...collectReferencedFaceIds(scene)].sort()).toEqual(['base', 'smile'])
    const refs = buildSceneRefs(scene)
    expect(refs.faceIds.sort()).toEqual(['base', 'smile'])
    expect(edgesOfScene(refs).filter(e => e.to.kind === 'face').map(e => e.to.id).sort()).toEqual(['base', 'smile'])
  })
})

describe('a bundle merge', () => {
  const local = (over: Partial<LocalState> = {}): LocalState => ({
    materialIds: new Set(), terrainMaterialIds: new Set(), templateIds: new Set(), modelIds: new Set(),
    scriptIds: new Set(), animationFieldIds: new Set(), animationIds: new Set(), rigIds: new Set(), tilesetIds: new Set(),
    aiBrainIds: new Set(), particleSystemIds: new Set(), sequenceIds: new Set(), surfaceIds: new Set(), musicIds: new Set(),
    dialogueIds: new Set(), animControllerIds: new Set(), boneMaskIds: new Set(), poseAssetIds: new Set(),
    sceneIds: new Set(), sceneNames: new Set(),
    textures: new Map(), audio: new Map(), audioSourceIds: new Set(), soundSampleIds: new Set(),
    vfsPaths: new Set(), vfsFolders: new Set(),
    ...over,
  } as LocalState)

  const bundle = (): BundleData => ({
    manifest: { formatVersion: BUNDLE_FORMAT_VERSION, kind: 'project', createdAt: 0 },
    scenes: {
      s1: {
        scene: {
          name: 'root', children: [
            {
              type: 'model', name: 'Head', faceAsset: 'smile', children: [
                { type: 'face', name: 'Face', face: { asset: 'smile', blink: true }, children: [] },
              ],
            },
          ],
        },
        savedAt: 0,
      } as any,
    },
    libraries: {
      materials: [], terrainMaterials: [], templates: [], scripts: [], animationFields: [], animations: [], tilesets: [],
      models: [{ id: 'm1', name: 'Head', nodeJson: { type: 'model', name: 'Head', faceAsset: 'smile', children: [] } } as any],
      rigs: [{ id: 'rig1', name: 'Rig', animationIds: [], face: 'smile' } as any],
      poseAssets: [pose()],
      faces: [smile(), base()],
    },
    vfs: {
      version: 1, folders: [], entries: [
        { path: '/Smile.face', kind: 'face', assetId: 'smile', created: 0 },
        { path: '/Base.face', kind: 'face', assetId: 'base', created: 0 },
      ],
    } as any,
    textures: [],
  })

  it('keeps face ids the project does not have', () => {
    const plan = planMerge(bundle(), local())
    expect(plan.faces.map(f => f.id)).toEqual(['smile', 'base'])
    expect(plan.faces[0].extends).toBe('base')
    expect(plan.faces[0].controls.jawOpen.poses![0].ref!.asset).toBe('mouthPoses')
  })

  it('re-mints colliding faces and poses and carries every reference to them', () => {
    const plan = planMerge(bundle(), local({ faceIds: new Set(['smile', 'base']), poseAssetIds: new Set(['mouthPoses']) }))
    const [smileId, baseId] = plan.faces.map(f => f.id)
    const poseId = plan.poseAssets[0].id
    expect(smileId).not.toBe('smile')
    expect(baseId).not.toBe('base')
    expect(poseId).not.toBe('mouthPoses')
    // The face's own links: what it extends, and the pose asset its bone pose comes from (the pose in it is local).
    expect(plan.faces[0].extends).toBe(baseId)
    expect(plan.faces[0].controls.jawOpen.poses![0].ref).toEqual({ asset: poseId, pose: 'open' })
    // A placed model's link and a Face node's asset in a scene.
    const head = (plan.scenes[0].data as any).scene.children[0]
    expect(head.faceAsset).toBe(smileId)
    expect(head.children[0].face).toEqual({ asset: smileId, blink: true })
    // A model asset's subtree, and a skeleton's default face.
    expect((plan.models[0] as any).nodeJson.faceAsset).toBe(smileId)
    expect((plan.rigs[0] as any).face).toBe(smileId)
    // The explorer entries follow.
    expect(plan.vfsEntries.filter(e => e.kind === 'face').map(e => e.assetId)).toEqual([smileId, baseId])
  })
})

describe('the game data', () => {
  const game = (libraries: Record<string, unknown>) => projectGameData({
    manifest: { sceneMetas: [{ id: 's1', name: 'Main' }], mainSceneId: 's1' },
    scenes: { s1: { scene: { name: 'root', children: [] } } },
    libraries,
  })

  it('ships every face, each pose binding with the bones of the pose it names', () => {
    const data = game({ faces: [smile(), base()], poseAssets: [pose()] })
    expect(data.config.faces.map((f: FaceAsset) => f.id)).toEqual(['smile', 'base'])
    const binding = data.config.faces[0].controls.jawOpen.poses[0]
    expect(binding.ref).toEqual({ asset: 'mouthPoses', pose: 'open' })
    expect(binding.bones).toEqual([{ bone: 'jaw', rotation: [0.2, 0, 0, 0.98] }])
  })

  it('ships none when the project has none', () => {
    expect(game({}).config.faces).toBeUndefined()
  })
})
