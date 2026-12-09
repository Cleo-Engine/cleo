import { describe, expect, it } from 'vitest'
import { DialogueNode, MusicNode, Node, RhythmNode, Scene } from 'cleo'
import type { CursorContext, StringArgument } from '@cleo/app-kit/code/cleoTsAnalysis'
import { applyEdits, fieldNameFor, pathFrom, planAssetDrop, planNodeDrop, quote } from '../src/features/nodeInspector/scriptEditor/scriptDrops'
import { chooseAnchor, eventCallOf, kindOf, stringChoices, usersOf } from '../src/features/nodeInspector/scriptEditor/scriptAnchors'
import { SCRIPT_ID_VAR } from '../src/utils/scripts'
import { TEMPLATE_ID_VAR } from '../src/utils/templates'

// What a node or asset dragged into the script editor writes, and which node its paths start from.

function world() {
  const scene = new Scene()
  const player = new Node('Player')
  const body = new Node('Body')
  const gate = new Node('Gate')
  const lamp = new Node('Lamp', 'light')
  const other = new Node('Player')
  scene.root.addChild(player)
  player.addChild(body)
  scene.root.addChild(gate)
  gate.addChild(lamp)
  scene.root.addChild(other)
  player.setVariable(SCRIPT_ID_VAR, 'script-1')
  other.setVariable(SCRIPT_ID_VAR, 'script-1')
  return { scene, player, body, gate, lamp, other }
}

const SOURCE = "import { Node } from 'cleo'\n\nexport default class Player extends Node {\n  speed = 3\n\n  onUpdate(delta: number) {\n    \n  }\n}\n"
const IN_METHOD = SOURCE.indexOf('{\n    \n') + 6
const FIELD_END = SOURCE.indexOf('speed = 3') + 'speed = 3'.length

function ctx(where: CursorContext['where'], extra: Partial<CursorContext> = {}): CursorContext {
  return { where, className: 'Player', baseName: 'Node', members: ['speed', 'name', 'parent', 'lamp'], fieldInsert: FIELD_END, memberIndent: '  ', overridable: [], ...extra }
}

describe('a node dropped into a method', () => {
  it('is reached by a path from the node the script runs on', () => {
    const { player, body, lamp } = world()
    expect(pathFrom(player, player)).toBe('.')
    expect(pathFrom(body, player)).toBe('..')
    expect(pathFrom(player, body)).toBe('Body')
    expect(pathFrom(player, lamp)).toBe('../Gate/Lamp')
  })

  it('is this for the script\'s own node, and a field for its parent like any other', () => {
    const { player, body } = world()
    const self = planNodeDrop({ source: SOURCE, offset: IN_METHOD, ctx: ctx('method'), anchor: body, target: body })!
    expect(applyEdits(SOURCE, self.edits)).toContain('    this\n')
    expect(planNodeDrop({ source: SOURCE, offset: FIELD_END + 1, ctx: ctx('class'), anchor: body, target: body })).toBeNull()
    const parent = planNodeDrop({ source: SOURCE, offset: IN_METHOD, ctx: ctx('method', { members: [] }), anchor: body, target: player })!
    const out = applyEdits(SOURCE, parent.edits)
    expect(out).toContain("  @node('..') player: Node\n")
    expect(out).toContain('    this.player\n')
  })

  it('goes on a line of its own past a statement or into a comment, inline where an expression is taken', () => {
    const { player, lamp } = world()
    const src = "import { Node } from 'cleo'\nexport default class P extends Node {\n  onStart() {\n    // TODO: once\n    const a = \n    return\n    this.go()\n  }\n}\n"
    const at = (text: string, delta = text.length) => src.indexOf(text) + delta
    const fieldInsert = at('extends Node {')
    const drop = (offset: number) => {
      const plan = planNodeDrop({ source: src, offset, ctx: { ...ctx('method', { members: [] }), fieldInsert }, anchor: player, target: lamp })!
      const out = applyEdits(src, plan.edits)
      return { out, caretText: out.slice(0, plan.caret) }
    }
    const ref = 'this.lamp'
    // The end of a comment: the next line, the comment untouched.
    const c = drop(at('// TODO: once'))
    expect(c.out).toContain(`    // TODO: once\n    ${ref}\n    const a = `)
    expect(c.caretText.endsWith(`    ${ref}`)).toBe(true)
    // The end of the method's opening line: one level in.
    expect(drop(at('onStart() {')).out).toContain(`  onStart() {\n    ${ref}\n    // TODO`)
    // After `=`: right there. After `return`: with a space.
    expect(drop(at('const a = ')).out).toContain(`const a = ${ref}\n`)
    expect(drop(at('    return')).out).toContain(`    return ${ref}\n`)
    // The end of a statement: below it. Before a line's code: above it.
    expect(drop(at('this.go()')).out).toContain(`    this.go()\n    ${ref}\n  }`)
    const above = drop(at('    this.go()', 4))
    expect(above.out).toContain(`    ${ref}\n    this.go()`)
    expect(above.caretText.endsWith(ref)).toBe(true)
    // In the middle of code: right there.
    expect(drop(at('this.go(', 'this.go('.length)).out).toContain(`this.go(${ref})`)
  })

  it('outside the class is the name alone', () => {
    const { player, lamp } = world()
    const plan = planNodeDrop({ source: SOURCE, offset: 0, ctx: ctx('module'), anchor: player, target: lamp })!
    expect(applyEdits(SOURCE, plan.edits).startsWith("'Lamp'import")).toBe(true)
  })
})

describe('a node dropped in, in a method or between the members', () => {
  it('declares a typed field filled before onStart, and writes this.<field> in a method', () => {
    const { player, lamp } = world()
    const plan = planNodeDrop({ source: SOURCE, offset: IN_METHOD, ctx: ctx('method', { members: ['speed'] }), anchor: player, target: lamp })!
    const out = applyEdits(SOURCE, plan.edits)
    expect(out).toContain("import { Node, LightNode } from 'cleo'\nimport { node } from 'cleo/decorators'\n")
    expect(out).toContain("  speed = 3\n  @node('../Gate/Lamp') lamp: LightNode\n")
    expect(out).toContain('    this.lamp\n')
    expect(out.slice(0, plan.caret)).toMatch(/this\.lamp$/)
  })

  it('between the members declares the field only', () => {
    const { player, lamp } = world()
    const plan = planNodeDrop({ source: SOURCE, offset: FIELD_END + 1, ctx: ctx('class', { members: [] }), anchor: player, target: lamp })!
    const out = applyEdits(SOURCE, plan.edits)
    expect(out).toContain("@node('../Gate/Lamp') lamp: LightNode")
    expect(out).not.toContain('this.lamp')
    expect(plan.caret).toBeUndefined()
  })

  it('reuses a field that already holds the node, and names a new one apart from the members', () => {
    const { player, lamp } = world()
    const has = SOURCE.replace('speed = 3', "speed = 3\n  @node('../Gate/Lamp') gateLight: Node")
    const plan = planNodeDrop({ source: has, offset: has.indexOf('{\n    \n') + 6, ctx: ctx('method'), anchor: player, target: lamp })!
    expect(applyEdits(has, plan.edits)).toContain('    this.gateLight\n')
    expect(applyEdits(has, plan.edits).match(/@node\(/g)).toHaveLength(1)
    expect(fieldNameFor('Lamp', ['lamp', 'lamp2'])).toBe('lamp3')
    expect(fieldNameFor('Gate Lamp (old)', [])).toBe('gateLampOld')
    expect(fieldNameFor('3D Model', [])).toBe('_3DModel')
    expect(fieldNameFor('class', [])).toBe('class2')
  })

  it('finds the node by name when the script runs on no node, and types a scripted node as its script', () => {
    const { lamp } = world()
    const plan = planNodeDrop({
      source: SOURCE, offset: IN_METHOD, ctx: ctx('method', { members: [] }), anchor: null, target: lamp,
      targetScript: { className: 'Flicker', specifier: '@/Lights/Flicker' },
    })!
    const out = applyEdits(SOURCE, plan.edits)
    expect(out).toContain("@find('Lamp') lamp: Flicker")
    expect(out).toContain("import { find } from 'cleo/decorators'\nimport Flicker from '@/Lights/Flicker'\n")
    expect(out).not.toContain('LightNode')
  })

  it('as the first member, leaves a blank line before the methods; imports past the header comment', () => {
    const { player, lamp } = world()
    const src = "import { Node } from 'cleo'\n\n//   @attribute speed = 5   // import { attribute } from 'cleo/decorators'\nexport default class P extends Node {\n  onStart() {\n    // TODO: once\n  }\n}\n"
    const brace = src.indexOf('extends Node {') + 'extends Node {'.length
    const offset = src.indexOf('// TODO: once') + '// TODO: once'.length
    const plan = planNodeDrop({ source: src, offset, ctx: { ...ctx('method', { members: [] }), fieldInsert: brace }, anchor: player, target: lamp })!
    const out = applyEdits(src, plan.edits)
    expect(out).toContain("import { Node, LightNode } from 'cleo'\nimport { node } from 'cleo/decorators'\n\n//   @attribute speed = 5   // import { attribute } from 'cleo/decorators'\n")
    expect(out).toContain("extends Node {\n  @node('../Gate/Lamp') lamp: LightNode\n\n  onStart() {\n    // TODO: once\n    this.lamp\n  }")
    expect(out.slice(0, plan.caret).endsWith('    this.lamp')).toBe(true)
  })

  it('from a node of a template copy, has a path only within that copy, else finds by name', () => {
    const { player, body, lamp } = world()
    // Player is a placed copy (or, in its template's tab, the template's root): its script is the template's.
    player.setVariable(TEMPLATE_ID_VAR, 'template-1')
    expect(pathFrom(body, player)).toBe('..')
    expect(pathFrom(player, body)).toBe('Body')
    expect(pathFrom(body, lamp)).toBeNull()
    const outside = applyEdits(SOURCE, planNodeDrop({ source: SOURCE, offset: IN_METHOD, ctx: ctx('method', { members: [] }), anchor: body, target: lamp })!.edits)
    expect(outside).toContain("@find('Lamp') lamp: LightNode")
    expect(outside).toContain("import { find } from 'cleo/decorators'")
    const inside = applyEdits(SOURCE, planNodeDrop({ source: SOURCE, offset: IN_METHOD, ctx: ctx('method', { members: [] }), anchor: body, target: player })!.edits)
    expect(inside).toContain("@node('..') player: Node")
  })

  it('closes an empty class on its own line', () => {
    const { player, lamp } = world()
    const src = "import { Node } from 'cleo'\nexport default class P extends Node {}\n"
    const at = src.indexOf('{}') + 1
    const plan = planNodeDrop({ source: src, offset: at, ctx: { ...ctx('class', { members: [] }), fieldInsert: at }, anchor: player, target: lamp })!
    expect(applyEdits(src, plan.edits)).toContain("extends Node {\n  @node('../Gate/Lamp') lamp: LightNode\n}")
  })
})

describe('an asset dropped in', () => {
  it('imports a script, spawns a template, loads a scene, and names the rest', () => {
    const script = planAssetDrop(SOURCE, IN_METHOD, ctx('method'), { kind: 'script', className: 'Door', specifier: '@/Doors/Door', module: false })!
    expect(applyEdits(SOURCE, script.edits)).toContain("import { Node } from 'cleo'\nimport Door from '@/Doors/Door'\n")
    expect(applyEdits(SOURCE, script.edits)).toContain('    Door\n')
    const mod = planAssetDrop(SOURCE, 0, ctx('module'), { kind: 'script', className: 'MathX', specifier: '@/Shared/MathX', module: true })!
    expect(applyEdits(SOURCE, mod.edits)).toContain("import * as MathX from '@/Shared/MathX'")

    expect(applyEdits(SOURCE, planAssetDrop(SOURCE, IN_METHOD, ctx('method'), { kind: 'template', name: 'Bullet' })!.edits)).toContain("this.scene?.instantiate('Bullet')")
    const scene = planAssetDrop(SOURCE, IN_METHOD, ctx('method'), { kind: 'scene', name: "Level's End" })!
    const out = applyEdits(SOURCE, scene.edits)
    expect(out).toContain("import { Node, Game } from 'cleo'")
    expect(out).toContain("Game.loadScene('Level\\'s End')")
    expect(out.slice(0, scene.caret)).toMatch(/End'\)$/)
    expect(applyEdits(SOURCE, planAssetDrop(SOURCE, IN_METHOD, ctx('method'), { kind: 'other', name: 'Step' })!.edits)).toContain("    'Step'\n")
    expect(quote("a'b\\c")).toBe("'a\\'b\\\\c'")
  })
})

describe('the node a script tab writes from', () => {
  it('is the selected user, else the pinned one, else the first', () => {
    const { scene, player, other } = world()
    const users = usersOf([scene], 'script-1')
    expect(users).toEqual([player, other])
    expect(chooseAnchor(users, other.id, null)).toBe(other)
    expect(chooseAnchor(users, 'not-a-user', other.id)).toBe(other)
    expect(chooseAnchor(users, null, null)).toBe(player)
    expect(chooseAnchor([], null, null)).toBeNull()
  })
})

describe('names inside a string argument', () => {
  const arg = (callee: string, extra: Partial<StringArgument> = {}): StringArgument =>
    ({ callee, engine: true, decorator: false, argIndex: 0, start: 0, end: 0, text: '', ...extra })

  it('offers node names for findNode and paths from the anchor for getNode and @node', () => {
    const { scene, player } = world()
    const names = stringChoices(arg('findNode'), player, null, scene).map(c => c.value)
    expect(names).toEqual(['Player', 'Body', 'Gate', 'Lamp'])
    const paths = stringChoices(arg('getNode'), player, null, scene)
    expect(paths[0]).toEqual({ value: 'Body', detail: 'Node' })
    expect(paths.map(c => c.value)).toContain('../Gate/Lamp')
    expect(paths.find(c => c.value === '../Gate/Lamp')?.detail).toBe('LightNode')
    expect(stringChoices(arg('node', { decorator: true }), player, null, scene).map(c => c.value)).toContain('../Gate')
    expect(stringChoices(arg('child', { decorator: true }), player, null, scene).map(c => c.value)).toEqual(['Body'])
    expect(stringChoices(arg('getNode'), null, null, scene)).toEqual([])
    expect(stringChoices(arg('findNode', { engine: false }), player, null, scene)).toEqual([])
  })

  it('in a template, offers its root node and keeps paths inside the copy', () => {
    const { scene, player, body } = world()
    player.setVariable(TEMPLATE_ID_VAR, 'template-1')
    // The tree shown is the template's: its root is a node of its own, unlike a scene's.
    expect(stringChoices(arg('findNode'), body, null, scene, player).map(c => c.value)).toEqual(['Player', 'Body'])
    expect(stringChoices(arg('getNode'), body, null, scene).map(c => c.value)).toEqual(['..'])
  })

  it('reads the name kind from the parameter type, else from the call', () => {
    expect(kindOf(arg('play', { pick: 'clip' }))).toBe('clip')
    expect(kindOf(arg('pressed', { receiver: 'Input' }))).toBe('action')
    expect(kindOf(arg('loadScene', { receiver: 'Game' }))).toBe('scene')
    expect(kindOf(arg('onAction', { decorator: true }))).toBe('action')
    expect(kindOf(arg('instantiate', { receiver: 'scene' }))).toBe('template')
    expect(kindOf(arg('pressed', { receiver: 'Input', argIndex: 1 }))).toBeNull()
    const { scene } = world()
    const ctx = { sceneRoot: scene.root, rigs: [], animations: [], templates: [], actions: ['Jump', 'Fire'] }
    expect(stringChoices(arg('started', { receiver: 'Input' }), null, ctx, scene).map(c => c.value)).toEqual(['Jump', 'Fire'])
  })

  it('offers the events the tree fires for a name an event call listens to or sends', () => {
    const { scene, player } = world()
    const music = new MusicNode('Score', { channel: 'score', music: { eventTracks: [
      { id: 'l', name: 'Lights', channel: 'lights', events: [{ beat: 0, name: 'Flash' }, { beat: 1, name: 'fx:Burst' }] },
      { id: 'o', name: 'Own', channel: '', events: [{ beat: 2, name: 'Drop' }] },
    ] } as any })
    scene.root.addChild(music)
    music.addChild(new RhythmNode('Chart'))
    scene.root.addChild(new DialogueNode('Talk', { dialogue: { lines: [{ id: 'a', speaker: '', text: 'Hi', event: 'Wave' }] } as any }))
    const listen = stringChoices(arg('onEvent', { decorator: true }), player, null, scene)
    const values = listen.map(c => c.value)
    expect(values).toEqual(expect.arrayContaining([
      'score:Beat', 'score:Section', 'lights:Flash', 'fx:Burst', 'score:Drop', 'rhythm:Hit', 'rhythm:ChartEnd',
      'dialogue:Line', 'dialogue:Wave', 'lights:*', 'score:*', 'rhythm:*',
    ]))
    expect(listen.find(c => c.value === 'lights:Flash')?.detail).toBe('Score · Lights')
    expect(new Set(values).size).toBe(values.length)
    // Sending: no whole channels.
    const send = stringChoices(arg('emit', { receiver: 'Events' }), player, null, scene).map(c => c.value)
    expect(send).toContain('lights:Flash')
    expect(send.some(v => v.endsWith(':*'))).toBe(false)
    // Which calls take an event's name.
    expect(eventCallOf(arg('on', { receiver: 'Events' }))).toBe('listen')
    expect(eventCallOf(arg('listen', { receiver: 'this' }))).toBe('listen')
    expect(eventCallOf(arg('eventDispatch', { decorator: true }))).toBe('send')
    expect(eventCallOf(arg('on', { receiver: 'Events', argIndex: 1 }))).toBeNull()
    expect(eventCallOf(arg('onEvent', { decorator: true, engine: false }))).toBeNull()
    expect(eventCallOf(arg('findNode'))).toBeNull()
  })
})
