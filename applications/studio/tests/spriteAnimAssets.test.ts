import { describe, it, expect, afterEach } from 'vitest'
import { AnimatedSpriteNode, Scene, Sprite } from 'cleo'
import type { SpriteAnimationSet } from 'cleo'
import {
  BODY_PARAMS, buildSpriteAnimAsset, detachSpriteAnim, embeddedSpriteAnimSet, linkSpriteAnimToNode, readSpriteAnimAsset,
  reembedSpriteAnim, reembedSpriteAnimInJson, spriteAnimIdsIn, spriteAnimParams, type SpriteAnimAsset,
} from '../src/utils/spriteAnimAssets'
import { buildTilesetAsset, toRuntimeTileset } from '../src/utils/tilesets'

// A sprite animation asset: its clips and machine as the library keeps them, the copy a sprite embeds and the link
// it records, and the saved edit carried out to every sprite and template that links it.

const warrior = (): SpriteAnimationSet => ({
  id: 'x', name: 'x', defaultClip: 'idle',
  clips: [
    { name: 'idle', frames: [{ tile: 0 }, { tile: 1 }], fps: 6, loop: 'loop' },
    { name: 'run', frames: [{ tile: 4 }, { tile: 5 }, { tile: 6 }], fps: 10, loop: 'loop' },
    { name: 'attack', frames: [{ tile: 8, events: ['swing'] }, { tile: 9 }], fps: 12, loop: 'once', next: 'idle' },
  ],
  machine: {
    entry: 'idle',
    states: [{ name: 'idle', clip: 'idle' }, { name: 'run', clip: 'run' }, { name: 'attack', clip: 'attack' }],
    transitions: [
      { from: 'idle', to: 'run', condition: { param: 'speedX', op: 'gt', value: 0.1 } },
      { from: '*', to: 'attack', condition: { param: 'attack', op: 'trigger' } },
      { from: 'attack', to: 'idle', exitTime: 1, condition: { op: 'and', children: [{ param: 'stunned', op: 'false' }] } },
    ],
  },
})

describe('the asset', () => {
  it('starts with one empty clip, under its own id and name', () => {
    const a = buildSpriteAnimAsset('Bat', 'ts1')
    expect(a.tilesetId).toBe('ts1')
    expect(a.set).toMatchObject({ id: a.id, name: 'Bat', defaultClip: 'idle', clips: [{ name: 'idle', frames: [] }] })
  })

  it('reads back what it wrote, and drops what it cannot use', () => {
    const a = { ...buildSpriteAnimAsset('Knight', 'ts', warrior()), parameters: [{ name: 'stunned', type: 'bool' as const }], layout: { idle: [10, 20] as [number, number] } }
    expect(readSpriteAnimAsset(JSON.parse(JSON.stringify(a)))).toEqual(a)
    const odd = readSpriteAnimAsset({ id: 'q', set: { clips: 'no' }, parameters: [{ name: 'a', type: 'colour' }, { name: 'b', type: 'bool' }, { name: 'b', type: 'float' }], layout: { s: ['x', 1], t: [1, 2] } })!
    expect(odd.set.clips.map(c => c.name)).toEqual(['idle'])
    expect(odd.set.id).toBe('q')
    expect(odd.parameters).toEqual([{ name: 'b', type: 'bool' }])
    expect(odd.layout).toEqual({ t: [1, 2] })
    expect(readSpriteAnimAsset({ name: 'no id' })).toBeNull()
  })

  it('lists the body’s parameters, its own, and any a condition reads, each once', () => {
    const a: SpriteAnimAsset = { ...buildSpriteAnimAsset('K', null, warrior()), parameters: [{ name: 'grounded', type: 'float' }, { name: 'power', type: 'float' }] }
    const params = spriteAnimParams(a)
    expect(params.slice(0, BODY_PARAMS.length)).toEqual(BODY_PARAMS)
    expect(params.slice(BODY_PARAMS.length)).toEqual([
      { name: 'power', type: 'float' }, { name: 'attack', type: 'trigger' }, { name: 'stunned', type: 'bool' },
    ])
  })
})

describe('sprites linking it', () => {
  const scenes: Scene[] = []
  afterEach(() => { while (scenes.length) scenes.pop()!.dispose() })
  const tiles = () => buildTilesetAsset('Sheet', 'sheet.png', 64, 64, { tileWidth: 16, tileHeight: 16 })
  const sceneWith = (...nodes: AnimatedSpriteNode[]) => {
    const scene = new Scene()
    scenes.push(scene)
    for (const n of nodes) scene.addNode(n)
    return scene
  }

  it('embed a copy under the asset’s id, and take its tileset', () => {
    const asset = buildSpriteAnimAsset('Knight', null, warrior())
    const ts = toRuntimeTileset(tiles())
    const node = new AnimatedSpriteNode('k', new Sprite({}))
    linkSpriteAnimToNode(node, asset, ts)
    expect(node.animationSetId).toBe(asset.id)
    expect(node.animationSet).toEqual(embeddedSpriteAnimSet(asset))
    expect(node.animationSet).not.toBe(asset.set)
    expect(node.tileset?.id).toBe(ts.id)
    expect(node.state).toBe('idle')
    linkSpriteAnimToNode(node, null)
    expect(node.animationSetId).toBeNull()
    expect(node.animationSet?.clips).toHaveLength(3)
  })

  it('take a saved edit, and only those that link it', () => {
    const asset = buildSpriteAnimAsset('Knight', null, warrior())
    const linked = new AnimatedSpriteNode('a', new Sprite({}))
    const other = new AnimatedSpriteNode('b', new Sprite({}))
    linkSpriteAnimToNode(linked, asset)
    other.animationSet = warrior()
    const scene = sceneWith(linked, other)
    const edited = { ...asset, set: { ...asset.set, clips: asset.set.clips.slice(0, 2) } }
    expect(reembedSpriteAnim(scene, edited)).toBe(1)
    expect(linked.clipNames).toEqual(['idle', 'run'])
    expect(other.clipNames).toEqual(['idle', 'run', 'attack'])
    expect(detachSpriteAnim(scene, asset.id)).toBe(true)
    expect(linked.animationSetId).toBeNull()
    expect(linked.clipNames).toEqual(['idle', 'run'])
    expect(detachSpriteAnim(scene, asset.id)).toBe(false)
  })

  it('reach a template’s serialized sprites, leaving an unchanged tree as it was', () => {
    const asset = buildSpriteAnimAsset('Knight', null, warrior())
    const tree = {
      name: 'root', children: [
        { name: 'body', children: [{ name: 'sprite', animationSetId: asset.id, animationSet: { clips: [] } }] },
        { name: 'other', animationSetId: 'zzz', animationSet: { clips: [] } },
      ],
    }
    const out = reembedSpriteAnimInJson(tree, asset)
    expect(out).not.toBe(tree)
    expect(out.children[0].children[0].animationSet).toEqual(embeddedSpriteAnimSet(asset))
    expect(out.children[1]).toBe(tree.children[1])
    expect(reembedSpriteAnimInJson(out, asset)).toBe(out)
    expect([...spriteAnimIdsIn(tree)]).toEqual([asset.id, 'zzz'])
  })
})
