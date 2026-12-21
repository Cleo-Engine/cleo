import { describe, expect, it } from 'vitest'
import { Camera, CameraNode, CharacterNode, ColliderNode, Node, Scene, TriggerNode } from 'cleo'
import { scriptFacts, unsentChannels } from '../src/features/agentBridge/effects/scriptFacts'
import { EFFECTS_MAX, effectsBlock, note, warn } from '../src/features/agentBridge/effects/effects'
import { appCamera, outOfView, sceneEffects } from '../src/features/agentBridge/effects/sceneEffects'
import { scriptEffects } from '../src/features/agentBridge/effects/scriptEffects'
import { projectEffects } from '../src/features/agentBridge/effects/projectEffects'
import { assetUseEffects } from '../src/features/agentBridge/effects/assetEffects'
import type { ScriptAsset } from '../src/utils/scripts'

// The Effects a change tool's answer ends with (agentBridge/effects/): what a scene, script or settings change does to
// the application, so the agent learns it in the same answer instead of from a test run.

const texts = (effects: { text: string }[]) => effects.map(e => e.text).join('\n')

describe('what a script plays, read from its source', () => {
  it('names its handlers, the actions it reads, the events it hears and sends, the nodes it looks up', () => {
    const f = scriptFacts(`
      import { Node, Input, Events } from 'cleo'
      import { attribute, onAction, onEvent, eventDispatch, find } from 'cleo/decorators'
      export default class PlayerNode extends Node {
        @find('Gun') gun!: Node
        // @onAction('Commented') is not read
        @onAction('Jump') jump() {}
        @onEvent('PlayerDied') died() {}
        @eventDispatch('Shot') shoot() {}
        onStart() { this.find('Muzzle') }
        onUpdate(delta: number) { if (Input.pressed('Fire')) Events.emit('Fired') }
      }`)
    expect(f.handlers).toEqual(['onStart', 'onUpdate'])
    expect(f.actions).toEqual(['Jump', 'Fire'])
    expect(f.listens).toEqual(['PlayerDied'])
    expect(f.sends).toEqual(expect.arrayContaining(['Fired', 'Shot']))
    expect(f.finds).toEqual(expect.arrayContaining(['Gun', 'Muzzle']))
  })

  it('says a channel is unsent only of global names: the engine sends the namespaced ones', () => {
    expect(unsentChannels(['PlayerDied', 'ui:Pressed', 'lights:*', 'Shot'], new Set(['Shot']))).toEqual(['PlayerDied'])
  })
})

describe('the Effects block', () => {
  it('puts problems first, says a line once, and counts what is past its limit', () => {
    const many = Array.from({ length: EFFECTS_MAX + 3 }, (_, i) => note(`n${i}`))
    const block = effectsBlock([note('a'), warn('b'), note('a'), ...many])
    const lines = block.split('\n')
    expect(lines[0]).toBe('Effects:')
    expect(lines[1]).toBe('- Problem: b')
    expect(lines[2]).toBe('- a')
    expect(lines.length).toBe(EFFECTS_MAX + 2)
    expect(lines.at(-1)).toMatch(/more of the same kind/)
    expect(effectsBlock([])).toBe('')
  })
})

function sceneWith(...nodes: Node[]): Scene {
  const s = new Scene()
  for (const n of nodes) s.root.addChild(n)
  s.root.updateTransforms(null)
  return s
}

const collider = (name: string, mass: number, position: [number, number, number], scale: [number, number, number] = [1, 1, 1], shapes = true) => {
  const c = new ColliderNode(name)
  c.mass = mass
  if (shapes) c.shapes = [{ type: 'box', width: 1, height: 1, depth: 1 } as any]
  c.setPosition(position).setScale(scale)
  return c
}

describe('scene Effects', () => {
  it('says a body falls with nothing under it, and how far it drops onto a floor', () => {
    const floor = collider('Floor', 0, [0, -0.5, 0], [10, 1, 10])
    const crate = collider('Crate', 1, [0, 3, 0])
    const lost = collider('Lost', 1, [50, 3, 0])
    const scene = sceneWith(floor, crate, lost)
    const out = texts(sceneEffects({ scene, touched: [crate, lost], dimension: '3D', scripts: [] }))
    expect(out).toMatch(/\/Lost \(mass 1\) falls: no static collider, landscape or tilemap under its footprint/)
    expect(out).toMatch(/\/Crate \(mass 1\) drops 2\.5 m onto \/Floor/)
    expect(out).not.toMatch(/\/Crate.*falls/)
  })

  it('flags shapes that touch nothing, a Character with no body, a scale of 0', () => {
    const bare = collider('Bare', 0, [0, 0, 0], [1, 1, 1], false)
    const trigger = new TriggerNode('Zone')
    const hero = new CharacterNode('Hero')
    const flat = new Node('Flat')
    flat.setScale([1, 0, 1])
    const scene = sceneWith(bare, trigger, hero, flat)
    const out = texts(sceneEffects({ scene, touched: [bare, trigger, hero, flat], dimension: '3D', scripts: [] }))
    expect(out).toMatch(/\/Bare: a Collider with no shapes touches nothing/)
    expect(out).toMatch(/\/Zone: a Trigger with no shapes detects nothing/)
    expect(out).toMatch(/\/Hero: a Character not under a Collider has no body/)
    expect(out).toMatch(/\/Flat has a scale of 0/)
  })

  it('finds the application camera and says what is out of its view', () => {
    const cam = new CameraNode('Game Camera', new Camera({ fov: 60, near: 0.1, far: 100 }))
    cam.camera.resize(1600, 900)
    const scene = sceneWith(cam)
    expect(appCamera(scene, '3D')).toBe(cam)
    // It looks along its forward, +Z.
    const ahead = { center: [0, 0, 10], size: [1, 1, 1], min: [-0.5, -0.5, 9.5], max: [0.5, 0.5, 10.5], radius: 0.5 }
    const behind = { ...ahead, center: [0, 0, -10], min: [-0.5, -0.5, -10.5], max: [0.5, 0.5, -9.5] }
    const aside = { ...ahead, center: [40, 0, 10], min: [39.5, -0.5, 9.5], max: [40.5, 0.5, 10.5] }
    expect(outOfView(cam as any, ahead)).toBe(false)
    expect(outOfView(cam as any, behind)).toBe(true)
    expect(outOfView(cam as any, aside)).toBe(true)
  })

  it('says how far a template change reaches', () => {
    const scene = sceneWith(new Node('Root part'))
    const out = texts(sceneEffects({
      scene, touched: [], dimension: '3D', scripts: [],
      template: { id: 't1', name: 'Goblin' },
      scenes: [{ id: 's1', name: 'Level 1', refs: { templateIds: ['t1'] } }, { id: 's2', name: 'Menu', refs: { templateIds: [] } }],
      variants: ['Goblin Chief'],
    }))
    expect(out).toMatch(/Template "Goblin" is placed in 1 scene \(Level 1\) and has 1 variant \(Goblin Chief\)/)
  })
})

const script = (over: Partial<ScriptAsset>): ScriptAsset => ({
  id: 'p1', name: 'Player', baseType: 'node', source: '', variables: [], kind: 'class', ...over,
} as ScriptAsset)

describe('GI bake Effects', () => {
  it('says once that a saved bake went stale, and how to save a new one', () => {
    const scene = sceneWith(collider('Floor', 0, [0, -0.5, 0], [10, 1, 10]))
    const out = texts(sceneEffects({
      scene, touched: [], dimension: '3D', scripts: [],
      giBakes: [
        { path: '/Hall GI', stale: true, fresh: true },
        { path: '/Cellar GI', stale: true, fresh: false },
        { path: '/Yard GI', stale: false, fresh: false },
      ],
    }))
    expect(out).toMatch(/GI Volume \/Hall GI: its saved bake no longer fits the static geometry round it/)
    expect(out).toMatch(/world_edit \{node:"\/Hall GI", bake:"gi"\}/)
    expect(out).not.toMatch(/Cellar GI|Yard GI/)
  })

  it('reads each baked volume\'s state from the renderer, stale ones fresh only the first time', async () => {
    const { giBakeStates } = await import('../src/features/agentBridge/effects/sceneEffects')
    const { GIVolumeNode } = await import('cleo')
    const hall = new GIVolumeNode('Hall GI', { bakeId: 'gi-hall' })
    const yard = new GIVolumeNode('Yard GI', { bakeId: 'gi-yard' })
    const bare = new GIVolumeNode('Bare GI')
    const scene = sceneWith(hall, yard, bare)
    const status = new Map([[hall, 'stale'], [yard, 'matches']])
    const host = { engine: { instance: { renderer: { gi: { bakeStatus: (v: unknown) => status.get(v as any) ?? 'none' } } } } } as any
    expect(giBakeStates(() => host, scene)).toEqual([
      { path: '/Hall GI', stale: true, fresh: true },
      { path: '/Yard GI', stale: false, fresh: false },
    ])
    expect(giBakeStates(() => host, scene)[0]).toEqual({ path: '/Hall GI', stale: true, fresh: false })
    // A new bake that goes stale is news again.
    hall.bakeId = 'gi-hall-2'
    expect(giBakeStates(() => host, scene)[0].fresh).toBe(true)
  })
})

describe('script Effects', () => {
  it('names its users, the field changes, the actions the project lacks and the events nobody sends', () => {
    const user = new Node('Hero')
    user.setVariable('__scriptId', 'p1')
    const scene = sceneWith(user)
    const before = [{ name: 'speed', type: { kind: 'number' }, access: 'public', default: 5, hidden: false }] as any
    const asset = script({
      source: "export default class P extends Node { @onAction('Dash') dash() {} @onEvent('BossDown') won() {} }",
      variables: [
        { name: 'speed', type: { kind: 'number' }, access: 'public', default: 8, hidden: false },
        { name: 'dash', type: { kind: 'number' }, access: 'public', default: 2, hidden: false },
      ] as any,
    })
    const out = texts(scriptEffects({
      asset, before, library: [asset], scriptPaths: new Map(), root: scene.root, openScene: 'Level 1',
      scenes: [{ name: 'Level 2', refs: { scriptIds: ['p1'] } }], templates: [],
      inputMap: { maps: [{ name: 'Gameplay', actions: [{ name: 'Jump', bindings: [] }] }] },
    }))
    expect(out).toMatch(/Runs on 1 node in Level 1, 1 other scene \(Level 2\): every one takes this version/)
    expect(out).toMatch(/New default for speed: nodes keep the value they stored/)
    expect(out).toMatch(/New field dash/)
    expect(out).toMatch(/It reads input action "Dash", which the project lacks/)
    expect(out).toMatch(/It listens for "BossDown", which no script sends yet/)
  })
})

describe('project Effects', () => {
  const map = (actions: any[]) => ({ maps: [{ name: 'Gameplay', actions }] })
  const key = (code: string) => ({ source: { device: 'key', code } })
  const pad = (button: string) => ({ source: { device: 'gamepad', button } })

  it('says when an action scripts read is gone, what a new one lacks, and a key on two actions', () => {
    const reader = script({ source: "class X { @onAction('Fire') f() {} }" })
    const out = texts(projectEffects({
      section: 'input',
      before: map([{ name: 'Fire', bindings: [key('KeyF')] }, { name: 'Jump', bindings: [key('Space'), pad('a')] }]),
      after: map([{ name: 'Jump', bindings: [key('Space'), pad('a')] }, { name: 'Dash', bindings: [key('Space')] }]),
      scripts: [reader], root: null, openScene: 'Level 1', templates: [],
    }))
    expect(out).toMatch(/Action "Fire" is gone, but Player still reads it/)
    expect(out).toMatch(/Action "Dash" has no gamepad binding/)
    expect(out).toMatch(/No script reads "Dash" yet/)
    expect(out).toMatch(/Space is bound to Jump and Dash in the Gameplay map/)
  })

  it('says render settings are the open scene\'s, and which autoloads do not exist', () => {
    expect(texts(projectEffects({ section: 'render', before: {}, after: {}, scripts: [], root: null, openScene: 'Level 1', templates: [] })))
      .toMatch(/belong to the open scene \(Level 1\)/)
    const auto = texts(projectEffects({ section: 'autoloads', before: [], after: ['t1', 'Ghost'], scripts: [], root: null, openScene: 'L', templates: [{ id: 't1', name: 'Game Manager' }] }))
    expect(auto).toMatch(/Made at the start of every scene: Game Manager, Ghost/)
    expect(auto).toMatch(/No template named "Ghost"/)
  })
})

describe('asset Effects', () => {
  it('names the scenes a changed asset reaches', () => {
    const scenes = [{ name: 'Level 1', refs: { materialIds: ['m1'] } }, { name: 'Menu', refs: { materialIds: [] } }]
    expect(texts(assetUseEffects('material', 'm1', true, scenes))).toMatch(/Used in 1 scene \(Level 1\)/)
    expect(assetUseEffects('material', 'm1', false, scenes)).toEqual([])
    expect(assetUseEffects('texture', 'x', true, scenes)).toEqual([])
  })
})
