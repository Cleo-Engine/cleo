import { enabledFeatures, featureById, featureOfNodeType, type Node } from 'cleo'
import type { ScriptAsset } from '../../../utils/scripts'
import { walkUserNodes } from '../nodeRefs'
import { count, note, warn, type Effect } from './effects'
import { scriptFacts } from './scriptFacts'

// What a project settings change does to the application, for the project tool's Effects: input actions scripts still
// read that are gone, actions a player cannot press on some device, a key on two actions, layers renamed under
// colliders that use them, and which scenes a section reaches.

interface Binding { source?: { device?: string; code?: string; button?: string | number; axis?: string } }
interface Action { name: string; bindings?: Binding[] }
interface InputMapLike { maps?: { name: string; actions?: Action[] }[] }

export interface ProjectEffectsInput {
  section: string
  before: unknown
  after: unknown
  scripts: readonly ScriptAsset[]
  /** The open scene's root and name: layer users and bodies are counted there. */
  root: Node | null
  openScene: string
  /** Template names, to say which autoloads do not exist. */
  templates: readonly { id: string; name: string }[]
}

const KEYBOARD = new Set(['key', 'mouse', 'pointer'])
const PAD = new Set(['gamepad', 'gamepadAxis'])

function actionsOf(map: unknown): Map<string, { map: string; action: Action }> {
  const out = new Map<string, { map: string; action: Action }>()
  for (const m of (map as InputMapLike | null)?.maps ?? []) for (const a of m.actions ?? []) out.set(a.name, { map: m.name, action: a })
  return out
}

function inputEffects(input: ProjectEffectsInput): Effect[] {
  const out: Effect[] = []
  const before = actionsOf(input.before)
  const after = actionsOf(input.after)
  const reads = new Map<string, string[]>()
  for (const s of input.scripts) for (const a of scriptFacts(s.source).actions) (reads.get(a) ?? reads.set(a, []).get(a)!).push(s.name)

  for (const [name] of before) {
    if (after.has(name)) continue
    const users = reads.get(name)
    if (users?.length) out.push(warn(`Action "${name}" is gone, but ${users.slice(0, 3).join(', ')}${users.length > 3 ? '…' : ''} still read${users.length === 1 ? 's' : ''} it.`))
  }
  // The actions this change made or changed: who can press them, and on what.
  const changed = [...after.values()].filter(({ action }) => JSON.stringify(before.get(action.name)?.action ?? null) !== JSON.stringify(action))
  for (const { action } of changed) {
    const devices = new Set((action.bindings ?? []).map(b => b.source?.device).filter(Boolean) as string[])
    const missing = [![...devices].some(d => KEYBOARD.has(d)) ? 'keyboard or mouse' : null, ![...devices].some(d => PAD.has(d)) ? 'gamepad' : null].filter(Boolean)
    if (!devices.size) out.push(warn(`Action "${action.name}" has no binding: nothing presses it.`))
    else if (missing.length) out.push(note(`Action "${action.name}" has no ${missing.join(' or ')} binding.`))
    if (!reads.has(action.name)) out.push(note(`No script reads "${action.name}" yet (@onAction('${action.name}') or Input.pressed('${action.name}')).`))
  }
  // A key on two actions of one map: both fire.
  const byMap = new Map<string, Map<string, string[]>>()
  for (const { map, action } of after.values()) {
    const keys = byMap.get(map) ?? byMap.set(map, new Map()).get(map)!
    for (const b of action.bindings ?? []) {
      if (b.source?.device !== 'key' || !b.source.code) continue
      const list = keys.get(b.source.code) ?? keys.set(b.source.code, []).get(b.source.code)!
      if (!list.includes(action.name)) list.push(action.name)
    }
  }
  const changedNames = new Set(changed.map(c => c.action.name))
  for (const [map, keys] of byMap) {
    for (const [code, names] of keys) {
      if (names.length > 1 && names.some(n => changedNames.has(n))) out.push(warn(`${code} is bound to ${names.join(' and ')} in the ${map} map: one press fires both.`))
    }
  }
  return out
}

function layerEffects(input: ProjectEffectsInput): Effect[] {
  const out: Effect[] = []
  const before = (input.before as string[] | null) ?? []
  const after = (input.after as string[] | null) ?? []
  for (let i = 0; i < Math.max(before.length, after.length); i++) {
    if (!before[i] || before[i] === after[i]) continue
    const bit = 1 << i
    let users = 0
    if (input.root) walkUserNodes(input.root, n => {
      const any = n as any
      if ((n.nodeType === 'collider' || n.nodeType === 'trigger') && ((any.layer & bit) || (typeof any.mask === 'number' && any.mask !== -1 && (any.mask & bit)))) users++
    })
    const what = after[i] ? `renamed "${before[i]}" -> "${after[i]}"` : `"${before[i]}" cleared`
    out.push(users
      ? note(`Layer ${i} ${what}: ${count(users, 'collider or trigger', 'colliders and triggers')} in ${input.openScene} use it; they keep the layer, only its name changes.`)
      : note(`Layer ${i} ${what}; nothing in ${input.openScene} uses it.`))
  }
  return out
}

export function projectEffects(input: ProjectEffectsInput): Effect[] {
  switch (input.section) {
    case 'input': return inputEffects(input)
    case 'layers': return layerEffects(input)
    case 'physics': {
      let bodies = 0
      if (input.root) walkUserNodes(input.root, n => { if (n.nodeType === 'collider' && ((n as any).mass ?? 0) > 0) bodies++ })
      return [note(`Physics applies to every scene; ${input.openScene} has ${count(bodies, 'moving body', 'moving bodies')}. Test with play_control.`)]
    }
    case 'render':
      return [note(`Render settings belong to the open scene (${input.openScene}): other scenes keep their own. capture {"camera":"app"} shows the result.`)]
    case 'autoloads': {
      const names = (input.after as string[] | null) ?? []
      const missing = names.filter(n => !input.templates.some(t => t.name === n || t.id === n))
      const out: Effect[] = []
      if (names.length) out.push(note(`Made at the start of every scene: ${names.map(n => input.templates.find(t => t.id === n)?.name ?? n).join(', ')}.`))
      if (missing.length) out.push(warn(`No template named ${missing.map(m => `"${m}"`).join(', ')}: nothing is made for ${missing.length === 1 ? 'it' : 'them'}.`))
      return out
    }
    case 'features': {
      const on = enabledFeatures((input.after as { disabled?: string[] } | null)?.disabled ?? [])
      const lost = new Map<string, number>()
      if (input.root) walkUserNodes(input.root, n => {
        const f = featureOfNodeType(n.nodeType)
        if (f && !on.has(f.id)) lost.set(f.id, (lost.get(f.id) ?? 0) + 1)
      })
      return [
        ...[...lost].map(([id, n]) => warn(`${input.openScene} uses ${featureById(id)?.label ?? id} (${count(n, 'node')}), which is now left out: the published application will not have ${n === 1 ? 'it' : 'them'}.`)),
        note(`Left out of the published application: ${['', ...((input.after as { disabled?: string[] } | null)?.disabled ?? [])].filter(Boolean).join(', ') || 'nothing'}. Studio keeps every feature. Only ${input.openScene} was checked for what uses them.`),
      ]
    }
    case 'embed': {
      const em = input.after as { enabled?: boolean; allowedOrigins?: string[] } | null
      return em?.enabled && !em.allowedOrigins?.length ? [warn('Embedding is on but allowedOrigins is empty: no page may drive the application. List the pages\' origins ("https://example.com").')] : []
    }
    case 'netsync': {
      const ns = input.after as { enabled?: boolean; playerTemplate?: string } | null
      if (!ns?.enabled) return []
      if (!ns.playerTemplate) return [note('No playerTemplate: nothing is made for a player who joins.')]
      return input.templates.some(t => t.name === ns.playerTemplate) ? [] : [warn(`No template named "${ns.playerTemplate}": a player who joins gets nothing.`)]
    }
    default:
      return []
  }
}
