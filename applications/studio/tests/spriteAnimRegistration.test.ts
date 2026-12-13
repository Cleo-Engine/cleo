import { describe, it, expect } from 'vitest'
import { AnimatedSpriteNode, Scene, Sprite } from 'cleo'
import { buildSpriteAnimAsset, linkSpriteAnimToNode } from '../src/utils/spriteAnimAssets'
import { kindOfExt, KIND_EXT } from '../src/utils/vfs'
import { edgesOfAsset } from '../src/utils/assetEdges'
import { collectReferencedSpriteAnimIds } from '../src/utils/references'
import { planMerge, remapDeep, type LocalState, type Remaps } from '../src/utils/bundleMerge'
import { BUNDLE_FORMAT_VERSION, type BundleData } from '../src/utils/bundle'
import { resyncScene } from '../src/utils/sceneResync'

// The `.spriteanim` kind across Studio: its file, what it depends on, what a scene links, an imported bundle whose ids
// collide, and a closed scene catching up with the library.

const asset = (id = 'anim', tilesetId: string | null = 'ts') => buildSpriteAnimAsset('Warrior', tilesetId, undefined, id)

describe('the sprite animation asset kind', () => {
  it('is a .spriteanim file that depends on its tileset', () => {
    expect(KIND_EXT.spriteAnim).toBe('.spriteanim')
    expect(kindOfExt('.spriteanim')).toBe('spriteAnim')
    expect(edgesOfAsset('spriteAnim', asset()).map(e => [e.to.kind, e.to.id])).toEqual([['tileset', 'ts']])
    expect(edgesOfAsset('spriteAnim', asset('a', null))).toEqual([])
  })

  it('is referenced by the scenes whose sprites link it', () => {
    const scene = new Scene()
    const node = new AnimatedSpriteNode('Hero', new Sprite({}))
    scene.addNode(node)
    expect([...collectReferencedSpriteAnimIds(scene)]).toEqual([])
    linkSpriteAnimToNode(node, asset())
    expect([...collectReferencedSpriteAnimIds(scene)]).toEqual(['anim'])
  })
})

describe('importing a bundle with sprite animations', () => {
  const r = (over: Partial<Remaps>): Remaps => ({
    tex: new Map(), mat: new Map(), tmat: new Map(), tpl: new Map(), model: new Map(), script: new Map(), afield: new Map(),
    anim: new Map(), rig: new Map(), tileset: new Map(), brain: new Map(), vfx: new Map(), seq: new Map(), surface: new Map(),
    music: new Map(), dialogue: new Map(), spriteAnim: new Map(), ctrl: new Map(), mask: new Map(), pose: new Map(),
    audio: new Map(), sound: new Map(), ...over,
  })

  it('moves a sprite\'s link and its embedded copy together', () => {
    const node = { animatedSprite: { animationSetId: 'old', animationSet: { id: 'old', name: 'Warrior', clips: [] } } }
    remapDeep(node, r({ spriteAnim: new Map([['old', 'new']]) }))
    expect(node.animatedSprite.animationSetId).toBe('new')
    expect(node.animatedSprite.animationSet.id).toBe('new')
  })

  it('re-mints a colliding asset, its set and its tileset link with it', () => {
    const local: LocalState = {
      materialIds: new Set(), terrainMaterialIds: new Set(), templateIds: new Set(), modelIds: new Set(), scriptIds: new Set(),
      animationFieldIds: new Set(), animationIds: new Set(), tilesetIds: new Set(['ts']), sceneIds: new Set(), sceneNames: new Set(),
      textures: new Map(), audio: new Map(), audioSourceIds: new Set(), soundSampleIds: new Set(),
      vfsPaths: new Set(), vfsFolders: new Set(), spriteAnimIds: new Set(['anim']),
    } as LocalState
    const bundle: BundleData = {
      manifest: { formatVersion: BUNDLE_FORMAT_VERSION, kind: 'assetpack', createdAt: 0 },
      scenes: {},
      libraries: {
        materials: [], terrainMaterials: [], templates: [], models: [], scripts: [], animationFields: [], animations: [],
        tilesets: [{ id: 'ts', name: 'Hero sheet' } as any],
        spriteAnimAssets: [asset()],
      },
      vfs: { version: 1, folders: [], entries: [{ path: 'Assets/Warrior.spriteanim', kind: 'spriteAnim', assetId: 'anim' }] } as any,
      textures: [],
    }
    const plan = planMerge(bundle, local)
    const [made] = plan.spriteAnimAssets
    expect(made.id).not.toBe('anim')
    expect(made.set.id).toBe(made.id)
    expect(made.tilesetId).toBe(plan.tilesets[0].id)
    expect(made.tilesetId).not.toBe('ts')
    expect(plan.vfsEntries.find(e => e.kind === 'spriteAnim')?.assetId).toBe(made.id)
  })
})

describe('a closed scene opening', () => {
  const maps = { scripts: new Map<string, string>() }
  const libs = (spriteAnimAssets: ReturnType<typeof asset>[]) => ({ materials: [], models: [], templates: [], terrainMaterials: [], scripts: [], spriteAnimAssets })
  it('takes the saved animation, and keeps its copy when the asset is gone', () => {
    const scene = new Scene()
    const node = new AnimatedSpriteNode('Hero', new Sprite({}))
    scene.addNode(node)
    const a = asset('anim', null)
    linkSpriteAnimToNode(node, a)
    const saved = { ...a, set: { ...a.set, clips: [...a.set.clips, { name: 'run', frames: [{ tile: 3 }], fps: 10, loop: 'loop' as const }] } }
    expect(resyncScene(scene, maps, libs([saved]), undefined)).toBe(true)
    expect(node.animationSet?.clips.map(c => c.name)).toEqual(['idle', 'run'])
    expect(resyncScene(scene, maps, libs([saved]), undefined)).toBe(false)
    expect(resyncScene(scene, maps, libs([]), undefined)).toBe(true)
    expect(node.animationSetId).toBeNull()
    expect(node.animationSet?.clips).toHaveLength(2)
  })
})

describe('a character sheet imported', () => {
  it('makes a clip a row, the first the default', async () => {
    const { spriteAnimFromSheet } = await import('../src/utils/spriteAnimAssets')
    const made = spriteAnimFromSheet('Knight', 'ts', [{ row: 0, tiles: [0, 1, 2] }, { row: 2, tiles: [8, 9] }])!
    expect(made.tilesetId).toBe('ts')
    expect(made.set.clips.map(c => [c.name, c.frames.map(f => f.tile)])).toEqual([['row 1', [0, 1, 2]], ['row 3', [8, 9]]])
    expect(made.set.defaultClip).toBe('row 1')
    expect(spriteAnimFromSheet('Empty', 'ts', [])).toBeNull()
  })
})
