import { describe, it, expect } from 'vitest'
import { Scene, MusicNode, parseMusic } from 'cleo'
import { buildMusicAsset, linkMusicToNode, reembedMusic, detachMusic, musicAssetsSampleIds, readMusicAsset } from '../src/utils/musicAssets'
import { kindOfExt, KIND_EXT } from '../src/utils/vfs'
import { planMerge } from '../src/utils/bundleMerge'
import type { LocalState } from '../src/utils/bundleMerge'
import { BUNDLE_FORMAT_VERSION } from '../src/utils/bundle'
import type { BundleData } from '../src/utils/bundle'
import { edgesOfAsset } from '../src/utils/assetEdges'
import { collectPublishedSoundIds, collectReferencedMusicIds } from '../src/utils/references'

/**
 * The `.music` asset kind in Studio: its file kind, the samples a piece of music plays, linking and re-embedding into Music nodes,
 * a bundle merge carrying re-minted music's links and its stems' samples, and publishing shipping a node's samples.
 */

const theme = () => {
  const a = buildMusicAsset('Theme', 'theme')
  a.music = parseMusic({
    ...a.music,
    stems: [{ id: 'pads', name: 'Pads', sampleId: 'pads.wav', volume: 0 }],
    stingers: [{ id: 'hit', name: 'Hit', sampleId: 'hit.wav', at: 'bar', volume: 0 }],
  })
  return a
}

describe('the music asset kind', () => {
  it('is a .music file, a looping section when new, and reads back through the engine parser', () => {
    expect(KIND_EXT.music).toBe('.music')
    expect(kindOfExt('.music')).toBe('music')
    expect(buildMusicAsset('New').music.sections[0].loop).toBe(true)
    expect(readMusicAsset({ id: 'x', music: { tempo: 90 } })!.music.tempo).toBe(90)
    expect(musicAssetsSampleIds([theme()])).toEqual(['pads.wav', 'hit.wav'])
    expect(edgesOfAsset('music', theme()).map(e => e.to.id)).toEqual(['pads.wav', 'hit.wav'])
  })

  it('links onto a node as a copy, re-embeds on save, and unlinks keeping the copy', () => {
    const scene = new Scene()
    const node = new MusicNode('Score')
    scene.addNode(node)
    const asset = theme()
    linkMusicToNode(node, asset)
    expect(node.musicId).toBe('theme')
    expect(node.music.stems[0].sampleId).toBe('pads.wav')
    expect([...collectReferencedMusicIds(scene)]).toEqual(['theme'])
    asset.music = parseMusic({ ...asset.music, tempo: 96 })
    expect(reembedMusic(scene, asset)).toBe(1)
    expect(node.music.tempo).toBe(96)
    expect(detachMusic(scene, 'theme')).toBe(true)
    expect(node.musicId).toBeNull()
    expect(node.music.tempo).toBe(96)
  })

  it('ships the samples a Music node plays', async () => {
    const node = new MusicNode('Score', { music: theme().music })
    const set = new Set<string>()
    collectPublishedSoundIds(await node.serialize(), set)
    expect([...set].sort()).toEqual(['hit.wav', 'pads.wav'])
  })

  it('re-mints colliding music in a merge, and its node link and samples follow', async () => {
    const node = new MusicNode('Score', { musicId: 'theme', music: theme().music })
    const bundle: BundleData = {
      manifest: { formatVersion: BUNDLE_FORMAT_VERSION, kind: 'project', createdAt: 0 },
      scenes: { s1: { scene: { name: 'root', children: [await node.serialize()] }, savedAt: 0 } as any },
      libraries: { materials: [], terrainMaterials: [], templates: [], models: [], scripts: [], animationFields: [], animations: [], tilesets: [], musicAssets: [theme()] },
      vfs: { version: 1, folders: [], entries: [] } as any,
      textures: [],
    }
    const local = {
      materialIds: new Set(), terrainMaterialIds: new Set(), templateIds: new Set(), modelIds: new Set(), scriptIds: new Set(),
      animationFieldIds: new Set(), animationIds: new Set(), tilesetIds: new Set(), sceneIds: new Set(), sceneNames: new Set(),
      textures: new Map(), audio: new Map(), audioSourceIds: new Set(), soundSampleIds: new Set(['pads.wav']),
      vfsPaths: new Set(), vfsFolders: new Set(), musicIds: new Set(['theme']),
    } as unknown as LocalState
    const plan = planMerge(bundle, local)
    const id = plan.musicAssets[0].id
    expect(id).not.toBe('theme')
    const saved = (plan.scenes[0].data as any).scene.children[0]
    expect(saved.music.musicId).toBe(id)
  })
})
