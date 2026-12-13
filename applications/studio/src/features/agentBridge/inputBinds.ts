import { GAMEPAD_AXES, GAMEPAD_BUTTONS, KEY_CODES, MOUSE_BUTTONS, POINTER_AXES, TOUCH_GESTURES, COMPOSITE_PARTS, ACTION_KINDS } from 'cleo'
import type { ActionKind, BindingSource, CompositePart, InputMap, Processor } from 'cleo'
import { addAction, addBinding, addMap, removeAction, setActionKind } from '../input/inputMapEdits'

// project {section:"input", actions:[...]}: input actions in a few words. Each binding is a short string, so an agent
// binds a jump to Space and the pad's A without writing binding records:
//   "key:Space"  "key:KeyW>up" (a part of a vector or axis action)  "mouse:left"  "pad:a"  "pad:a@1" (player 2)
//   "axis:leftStickX>x"  "pointer:deltaX"  "touch:tap"  "virtual:<control id>"
//   "wasd" / "arrows" (four keys as up/down/left/right)  "stick:left" / "stick:right" (both axes, with a deadzone)
// What they become is what the Input panel writes (features/input/inputMapEdits.ts).

export interface ActionSpec {
  name: string
  /** The action map it is in (default: the first, Gameplay). A new name makes a new map. */
  map?: string
  kind?: ActionKind
  /** Its bindings, replacing the ones it has. */
  bind?: string[]
  remove?: boolean
}

interface Bound { source: BindingSource; part?: CompositePart; processors?: Processor[] }

const STICK_DEADZONE: Processor = { kind: 'deadzone', min: 0.15, max: 0.95 } as Processor

const oneOf = (list: readonly string[], v: string, what: string): string => {
  if (list.includes(v)) return v
  const lower = list.find(x => x.toLowerCase() === v.toLowerCase())
  if (lower) return lower
  throw new Error(`"${v}" is no ${what}: ${list.slice(0, 24).join(', ')}${list.length > 24 ? ', …' : ''}.`)
}

/** One binding string as the binding records it stands for (a shorthand stands for several). */
export function parseBind(text: string): Bound[] {
  const raw = text.trim()
  const lower = raw.toLowerCase()
  if (lower === 'wasd' || lower === 'arrows') {
    const keys = lower === 'wasd' ? ['KeyW', 'KeyS', 'KeyA', 'KeyD'] : ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']
    return (['up', 'down', 'left', 'right'] as const).map((part, i) => ({ source: { device: 'key', code: keys[i] } as BindingSource, part }))
  }
  const stick = /^stick:(left|right)$/i.exec(raw)
  if (stick) {
    const side = stick[1].toLowerCase()
    return [
      { source: { device: 'gamepadAxis', axis: `${side}StickX` } as BindingSource, part: 'x', processors: [STICK_DEADZONE] },
      { source: { device: 'gamepadAxis', axis: `${side}StickY` } as BindingSource, part: 'y', processors: [STICK_DEADZONE] },
    ]
  }
  const m = /^([a-z]+):([^>@\s]+)(?:@(\d))?(?:>([a-z]+))?$/i.exec(raw)
  if (!m) throw new Error(`"${raw}" is not a binding: "key:Space", "mouse:left", "pad:a", "axis:leftStickX>x", "wasd", "stick:left"...`)
  const [, device, what, player, partText] = m
  const part = partText ? oneOf(COMPOSITE_PARTS as readonly string[], partText, 'composite part') as CompositePart : undefined
  const p = player !== undefined ? { player: Number(player) - 1 } : {}
  if (player !== undefined && !(Number(player) >= 1 && Number(player) <= 4)) throw new Error(`"${raw}": players are @1 to @4.`)
  let source: BindingSource
  switch (device.toLowerCase()) {
    case 'key': source = { device: 'key', code: oneOf(KEY_CODES as readonly string[], what, 'key code (KeyboardEvent.code)') as any }; break
    case 'mouse': source = { device: 'mouse', button: oneOf(MOUSE_BUTTONS, what, 'mouse button') as any }; break
    case 'pointer': source = { device: 'pointer', axis: oneOf(POINTER_AXES, what, 'pointer axis') as any }; break
    case 'pad': case 'gamepad': source = { device: 'gamepad', button: oneOf(GAMEPAD_BUTTONS, what, 'gamepad button') as any, ...p }; break
    case 'axis': source = { device: 'gamepadAxis', axis: oneOf(GAMEPAD_AXES, what, 'gamepad axis') as any, ...p }; break
    case 'touch': source = { device: 'touch', gesture: oneOf(TOUCH_GESTURES, what, 'touch gesture') as any }; break
    case 'virtual': source = { device: 'virtual', control: what }; break
    default: throw new Error(`"${raw}": the devices are key, mouse, pointer, pad, axis, touch, virtual.`)
  }
  return [{ source, ...(part ? { part } : {}), ...(source.device === 'gamepadAxis' ? { processors: [STICK_DEADZONE] } : {}) }]
}

/** The action map with every spec applied: actions added, re-kinded, re-bound or removed. */
export function applyActions(map: InputMap, specs: readonly ActionSpec[]): { map: InputMap; lines: string[] } {
  let next = map
  const lines: string[] = []
  for (const spec of specs) {
    const name = String(spec.name ?? '').trim()
    if (!name) throw new Error('Every action needs a name.')
    if (spec.kind && !(ACTION_KINDS as readonly string[]).includes(spec.kind)) throw new Error(`An action's kind is ${ACTION_KINDS.join(', ')}.`)
    const mapName = spec.map ?? next.maps.find(m => m.actions.some(a => a.name === name))?.name ?? next.maps[0]?.name ?? 'Gameplay'
    if (!next.maps.some(m => m.name === mapName)) { next = addMap(next, mapName); lines.push(`new map ${mapName}`) }
    const has = next.maps.find(m => m.name === mapName)!.actions.find(a => a.name === name)
    if (spec.remove) {
      if (!has) throw new Error(`There is no action "${name}" in ${mapName}.`)
      next = removeAction(next, mapName, name)
      lines.push(`removed ${mapName}/${name}`)
      continue
    }
    const kind: ActionKind = spec.kind ?? has?.kind ?? (spec.bind?.some(b => /^(wasd|arrows|stick:)/i.test(b)) ? 'vector' : 'button')
    if (!has) next = addAction(next, mapName, kind, name)
    else if (spec.kind && spec.kind !== has.kind) next = setActionKind(next, mapName, name, spec.kind)
    if (spec.bind) {
      const bound = spec.bind.flatMap(parseBind)
      if (kind === 'button' && bound.some(b => b.part)) throw new Error(`${name} is a button: a part (>up, >x) belongs to an axis or vector action.`)
      // Replace its bindings: drop them, then add each (the Input panel mints their ids).
      next = { ...next, maps: next.maps.map(m => m.name !== mapName ? m : { ...m, actions: m.actions.map(a => a.name !== name ? a : { ...a, bindings: [] }) }) }
      for (const b of bound) {
        next = addBinding(next, mapName, name, b.source)
        if (b.part || b.processors) {
          next = { ...next, maps: next.maps.map(m => m.name !== mapName ? m : { ...m, actions: m.actions.map(a => {
            if (a.name !== name) return a
            const last = a.bindings[a.bindings.length - 1]
            return { ...a, bindings: [...a.bindings.slice(0, -1), { ...last, ...(b.part ? { part: b.part } : {}), ...(b.processors ? { processors: b.processors } : {}) }] }
          }) }) }
        }
      }
    }
    lines.push(`${has ? 'updated' : 'added'} ${mapName}/${name} (${kind}${spec.bind ? `: ${spec.bind.join(', ')}` : ''})`)
  }
  return { map: next, lines }
}
