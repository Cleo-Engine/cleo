// The handler stubs a new script starts with: every handler the engine calls on a node of the script's base
// class, each an empty method saying when it runs. Pure text work over the engine's own classes, so the suite
// holds it (tests/scriptStubs.test.ts); scripts.ts wraps it in the starter's header and imports.
//
// Two things are read off the engine rather than kept by hand:
// - which handlers a class receives (`receives` below names the class that dispatches each one), and
// - whether a stub must call `super`: when an engine class between the base and the handler's declaration
//   implements it (a Sound's onStart plays it, a Character's onSpawn sets it up), a script method replacing
//   it would silently switch that off, so the stub calls it first.
//
// A few handlers change what the engine does merely by being defined, whatever their body. Those are written
// commented out, with what uncommenting does, so a fresh script never changes a node's behaviour.
import * as Cleo from 'cleo'

/** One handler a script may override. */
export interface HandlerStub {
  name: string
  /** Its parameters as written in the stub: `delta: number, time: number`. */
  params: string
  /** The names to pass to `super`: `delta, time`. */
  args: string
  /** A return annotation, `: unknown`; '' for none. */
  returns: string
  /** When the engine calls it: the stub's TODO line. */
  when: string
  /** What a body must hold to type-check (a return), or ''. */
  body?: string
  /** Defined at all, it changes what the engine does: written commented out, after this note. */
  commented?: string
  /** The engine class (by its export name) whose instances, and subclasses', receive it. */
  receives: string | readonly string[]
  /** Classes under `receives` that never get it (a UI element has no physics body). */
  except?: readonly string[]
}

const ALL = 'Node'
const SPATIAL_EXCEPT = ['UINode'] as const
const TWO_D = ['Room2DNode', 'CharacterBody2DNode', 'Body2DNode', 'SpriteNode'] as const

/** Every handler, in the order a starter lists them. */
export const HANDLER_STUBS: readonly HandlerStub[] = [
  { name: 'onConstruct', params: '', args: '', returns: '', receives: ALL,
    when: 'once per node when the scene loads, even while dormant: what a constructor would do' },
  { name: 'onSpawn', params: '', args: '', returns: '', receives: ALL,
    when: 'each time the node becomes live (again after a despawn)' },
  { name: 'onStart', params: '', args: '', returns: '', receives: ALL,
    when: 'once, on the first spawn; fields hold their authored values here' },
  { name: 'onUpdate', params: 'delta: number, time: number', args: 'delta, time', returns: '', receives: ALL,
    when: 'every frame; delta is the seconds since the last one' },
  { name: 'onThink', params: 'delta: number', args: 'delta', returns: '', receives: 'ControllerNode',
    when: 'every frame in the control pass, before any onUpdate: write or patch the intent through this.controlled?.drive()' },
  { name: 'onMove2D', params: 'dt: number, substep: number', args: 'dt, substep', returns: ': boolean', receives: 'CharacterBody2DNode',
    when: "a move of the application's own (a dash, a double jump); return true to own this substep",
    body: 'return false',
    commented: 'Uncommenting calls this on every physics substep (1/120 s or shorter), before the engine steers the body.' },
  { name: 'onPress', params: '', args: '', returns: '', receives: 'UIButtonNode',
    when: 'the button was pressed' },
  { name: 'onValueChanged', params: 'value: number', args: 'value', returns: '', receives: 'UISliderNode',
    when: 'the player moved the slider' },
  { name: 'onValueChanged', params: 'checked: boolean', args: 'checked', returns: '', receives: 'UIToggleNode',
    when: 'the player flipped the toggle' },
  { name: 'onValueChanged', params: 'value: string', args: 'value', returns: '', receives: 'UITextInputNode',
    when: 'the text changed' },
  { name: 'onSubmit', params: 'value: string', args: 'value', returns: '', receives: 'UITextInputNode',
    when: 'the player pressed Enter in the field' },
  { name: 'onCollision', params: 'other: Node', args: 'other', returns: '', receives: ALL, except: SPATIAL_EXCEPT,
    when: "this node's body started touching another body (both need a body)" },
  { name: 'onTrigger', params: 'other: Node', args: 'other', returns: '', receives: ALL, except: SPATIAL_EXCEPT,
    when: "a body first touched this node's trigger volume" },
  { name: 'onTriggerEnter', params: 'other: Node', args: 'other', returns: '', receives: ALL, except: SPATIAL_EXCEPT,
    when: 'a trigger overlap began, on either side of it' },
  { name: 'onTriggerExit', params: 'other: Node', args: 'other', returns: '', receives: ALL, except: SPATIAL_EXCEPT,
    when: 'that trigger overlap ended' },
  { name: 'onRoomEnter', params: 'other: Node', args: 'other', returns: '', receives: TWO_D,
    when: "the 2D camera's followed node walked into a room (heard by both)" },
  { name: 'onRoomExit', params: 'other: Node', args: 'other', returns: '', receives: TWO_D,
    when: 'the followed node left that room' },
  { name: 'onAnimationEvent', params: 'event: string, clip: string', args: 'event, clip', returns: '', receives: ['AnimatedSpriteNode', 'CharacterBody2DNode'],
    when: "a sprite clip's frame carried an event (on the sprite and its parent)" },
  { name: 'onAnimationFinished', params: 'clip: string', args: 'clip', returns: '', receives: ['AnimatedSpriteNode', 'CharacterBody2DNode'],
    when: 'a sprite clip that plays once reached its end' },
  { name: 'onAction', params: 'action: string, state: ActionState', args: 'action, state', returns: '', receives: ALL,
    when: 'an input action changed phase',
    commented: "Uncommenting hands this node every input action's changes, and counts every action as read (so on-screen controls show). For one action, put @onAction('Jump') on a method instead." },
  { name: 'onFadeStart', params: '', args: '', returns: '', receives: ALL,
    when: 'a gradual despawn or removal began (fade out what this node shows)' },
  { name: 'onDespawn', params: '', args: '', returns: '', receives: ALL,
    when: 'the node was removed or despawned: release what it owns' },
  { name: 'onSave', params: '', args: '', returns: ': unknown', receives: ALL,
    when: 'what a save keeps of this node, as plain data (it comes back to onRestore)',
    body: 'return undefined',
    commented: 'Uncommenting makes saves (SaveGame, and the scene\'s memory between visits) capture this node.' },
  { name: 'onRestore', params: 'data: unknown', args: 'data', returns: '', receives: ALL,
    when: 'a save restored this node; data is what onSave returned',
    commented: 'Goes with onSave above.' },
  { name: 'onReload', params: '', args: '', returns: '', receives: ALL,
    when: 'this script was saved while the application runs (hot reload): redo what onStart set up' },
]

type Ctor = abstract new (...args: never[]) => unknown

function engineClass(name: string): Ctor | undefined {
  const value = (Cleo as Record<string, unknown>)[name]
  return typeof value === 'function' ? value as Ctor : undefined
}

function inherits(base: Ctor, name: string): boolean {
  const cls = engineClass(name)
  return !!cls && (base === cls || base.prototype instanceof cls)
}

/** True if a script extending `base` receives `stub`. */
export function receives(base: Ctor, stub: HandlerStub): boolean {
  const on = typeof stub.receives === 'string' ? [stub.receives] : stub.receives
  return on.some(name => inherits(base, name)) && !(stub.except ?? []).some(name => inherits(base, name))
}

/**
 * True if an engine class at or above `base` IMPLEMENTS `method`: some prototype in the chain has it as its own,
 * below the one that first declares it (Node's empty handler, or UIButtonNode's own `onPress`). A script method
 * replaces the node's, so its stub must call `super` to keep that behaviour.
 */
export function needsSuper(base: Ctor, method: string): boolean {
  let owners = 0
  for (let p = base.prototype as object | null; p && p !== Object.prototype; p = Object.getPrototypeOf(p))
    if (Object.prototype.hasOwnProperty.call(p, method)) owners++
  return owners >= 2
}

/** The stubs for a script extending the engine class `baseName`, in starter order. */
export function stubsFor(baseName: string): HandlerStub[] {
  const base = engineClass(baseName) ?? engineClass('Node')!
  return HANDLER_STUBS.filter(stub => receives(base, stub))
}

/** One stub as class-body text, indented two spaces. */
export function stubText(stub: HandlerStub, baseName: string): string {
  const base = engineClass(baseName) ?? engineClass('Node')!
  const lines = [`  ${stub.name}(${stub.params})${stub.returns} {`]
  const keep = needsSuper(base, stub.name)
  const call = `super.${stub.name}(${stub.args})`
  if (keep && !stub.body) lines.push(`    ${call} // ${baseName}'s own ${stub.name}: keep it`)
  lines.push(`    // TODO: ${stub.when}`)
  if (stub.body) lines.push(keep ? `    return ${call} // ${baseName}'s own ${stub.name}` : `    ${stub.body}`)
  lines.push('  }')
  if (!stub.commented) return lines.join('\n')
  return [...commentLines(stub.commented), ...lines.map(l => `  // ${l.slice(2)}`)].join('\n')
}

/** `text` as `  // ` comment lines no wider than `width`. */
function commentLines(text: string, width = 112): string[] {
  const out: string[] = []
  let line = ''
  for (const word of text.split(/\s+/)) {
    if (line && `  // ${line} ${word}`.length > width) { out.push(`  // ${line}`); line = word }
    else line = line ? `${line} ${word}` : word
  }
  if (line) out.push(`  // ${line}`)
  return out
}

/** Every stub for `baseName`, as the class body of a new script. */
export function stubsBody(baseName: string): string {
  return stubsFor(baseName).map(stub => stubText(stub, baseName)).join('\n\n')
}

/** The types the live (uncommented) stubs name in their parameters: `Node` for `other: Node`. */
export function stubTypes(baseName: string): string[] {
  const live = stubsFor(baseName).filter(s => !s.commented).map(s => s.params).join(',')
  return /\bNode\b/.test(live) ? ['Node'] : []
}
