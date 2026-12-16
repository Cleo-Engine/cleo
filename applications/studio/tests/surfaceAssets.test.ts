import { describe, it, expect } from 'vitest'
import { Scene, ColliderNode, WaterVolumeNode, FootstepsNode } from 'cleo'
import { buildSurfaceAsset, readSurfaceAsset, surfacesSampleIds } from '../src/utils/surfaces'
import { kindOfExt, KIND_EXT, KIND_LABEL } from '../src/utils/vfs'
import { planMerge } from '../src/utils/bundleMerge'
import type { LocalState } from '../src/utils/bundleMerge'
import { BUNDLE_FORMAT_VERSION } from '../src/utils/bundle'
import type { BundleData } from '../src/utils/bundle'
import { edgesOfAsset, walkRefs } from '../src/utils/assetEdges'
import type { EdgeSpec } from '../src/utils/assetEdges'
import { collectReferencedSurfaceIds } from '../src/utils/references'
import { projectGameData } from '../src/features/publish/projectGameData'

/**
 * The `.surface` asset kind in Studio: its file kind, the samples it plays, a bundle merge re-minting a colliding
 * surface and carrying every link to it (collider, water, a landscape's surfaces, a Footsteps node), the reference
 * graph, the scene's own reference list, and the application data shipping the library.
 */

const wood = () => ({
  ...buildSurfaceAsset('Wood', 'wood'),
  footsteps: { sampleId: 'step.wav', slice: '*', volume: -3, pitchVariation: 1, volumeVariation: 0.2 },
  impacts: { sampleId: 'knock.wav', slice: '', volume: 0, pitchVariation: 0, volumeVariation: 0 },
})

describe('the surface asset kind', () => {
  it('is a .surface file, a silent surface when new, and reads back through the engine parser', () => {
    expect(KIND_EXT.surface).toBe('.surface')
    expect(KIND_LABEL.surface).toBe('surface')
    expect(kindOfExt('.surface')).toBe('surface')
    const s = buildSurfaceAsset('Gravel')
    expect(s.name).toBe('Gravel')
    expect(s.footsteps).toBeUndefined()
    expect(readSurfaceAsset({ name: 'no id' })).toBeNull()
    expect(surfacesSampleIds([wood(), wood()])).toEqual(['step.wav', 'knock.wav'])
  })

  it('links to the samples it plays, and what names it links to it', () => {
    const edges = edgesOfAsset('surface', wood())
    expect(edges.map(e => [e.to.kind, e.to.id])).toEqual([['soundSample', 'step.wav'], ['soundSample', 'knock.wav']])
    const out: EdgeSpec[] = []
    walkRefs({ collider: { surface: 'wood', shapes: [] }, waterVolume: { soundSurface: 'mud', columns: [{ surface: 1.5 }] } }, out)
    expect(out.map(e => [e.to.kind, e.to.id])).toEqual([['surface', 'wood'], ['surface', 'mud']])
  })
})

describe('a bundle merge', () => {
  const local = (over: Partial<LocalState> = {}): LocalState => ({
    materialIds: new Set(), terrainMaterialIds: new Set(), templateIds: new Set(), modelIds: new Set(),
    scriptIds: new Set(), animationFieldIds: new Set(), animationIds: new Set(), tilesetIds: new Set(),
    sceneIds: new Set(), sceneNames: new Set(),
    textures: new Map(), audio: new Map(), audioSourceIds: new Set(), soundSampleIds: new Set(),
    vfsPaths: new Set(), vfsFolders: new Set(), surfaceIds: new Set(),
    ...over,
  } as LocalState)

  const bundle = (): BundleData => ({
    manifest: { formatVersion: BUNDLE_FORMAT_VERSION, kind: 'project', createdAt: 0 },
    scenes: {
      s1: {
        scene: {
          name: 'root', children: [
            { type: 'collider', name: 'Deck', collider: { mass: 0, shapes: [], surface: 'wood' }, children: [] },
            { type: 'waterVolume', name: 'Pond', waterVolume: { waterType: 'pool', soundSurface: 'wood' }, children: [] },
            { type: 'footsteps', name: 'Feet', footsteps: { event: 'footstep', fallbackSurface: 'wood' }, children: [] },
          ],
        },
        savedAt: 0,
      } as any,
    },
    libraries: {
      materials: [], terrainMaterials: [], templates: [], models: [], scripts: [], animationFields: [], animations: [], tilesets: [],
      surfaces: [wood()],
    },
    vfs: { version: 1, folders: [], entries: [{ path: '/Wood.surface', kind: 'surface', assetId: 'wood', created: 0 }] } as any,
    textures: [],
  })

  it('keeps a surface id the project does not have', () => {
    const plan = planMerge(bundle(), local())
    expect(plan.surfaces.map(s => s.id)).toEqual(['wood'])
  })

  it('re-mints a colliding surface and carries every link to it, and its samples follow theirs', () => {
    const plan = planMerge(bundle(), local({ surfaceIds: new Set(['wood']), soundSampleIds: new Set(['step.wav']) }))
    const id = plan.surfaces[0].id
    expect(id).not.toBe('wood')
    const [deck, pond, feet] = (plan.scenes[0].data as any).scene.children
    expect(deck.collider.surface).toBe(id)
    expect(pond.waterVolume.soundSurface).toBe(id)
    expect(feet.footsteps.fallbackSurface).toBe(id)
    expect(plan.vfsEntries.find(e => e.kind === 'surface')!.assetId).toBe(id)
  })
})

describe('a scene naming surfaces', () => {
  it('lists what its colliders, water and Footsteps nodes are made of', () => {
    const scene = new Scene()
    const deck = new ColliderNode('Deck')
    deck.surface = 'wood'
    scene.addNode(deck)
    scene.addNode(new WaterVolumeNode('Pond', { soundSurface: 'water' }))
    scene.addNode(new FootstepsNode('Feet', { fallbackSurface: 'grass' }))
    scene.addNode(new ColliderNode('Plain'))
    expect([...collectReferencedSurfaceIds(scene)].sort()).toEqual(['grass', 'water', 'wood'])
  })
})

describe('the game data', () => {
  it('ships every surface and the default with the audio settings', () => {
    const data = projectGameData({
      manifest: { sceneMetas: [{ id: 's1', name: 'Main' }], mainSceneId: 's1' },
      scenes: { s1: { scene: { name: 'root', children: [] } } },
      libraries: { surfaces: [wood()], audioSettings: { defaultSurface: 'wood' } },
    })
    expect(data.config.audio.surfaces.map((s: any) => s.id)).toEqual(['wood'])
    expect(data.config.audio.defaultSurface).toBe('wood')
  })
})
