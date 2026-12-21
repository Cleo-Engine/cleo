import type { AnimationConditionGroup, AnimationStateMachine, AnimationStyle } from 'cleo'
import { databaseTags, motionDatabaseIdsOf, type MotionDatabaseAsset } from '../../utils/motionDatabases'

// The animator's styles as the Parameters panel edits them: a list (the first whose conditions hold plays), each with
// its conditions and what it swaps, tags for tags and clips for clips. Pure helpers, each returning a new list.

/** A style's conditions as the condition tree edits them: its tree, else its flat list ANDed. */
export function styleCondition(style: AnimationStyle): AnimationConditionGroup {
  return style.condition ?? { op: 'and', children: [...(style.conditions ?? [])] }
}

/** A new style at the end, named `name` or "Style", "Style 2"... as the list has none of those yet. */
export function addStyle(list: readonly AnimationStyle[], name = 'Style'): AnimationStyle[] {
  const taken = new Set(list.map(s => s.name))
  let unique = name
  for (let n = 2; taken.has(unique); n++) unique = `${name} ${n}`
  return [...list, { name: unique, condition: { op: 'and', children: [] } }]
}

export function patchStyle(list: readonly AnimationStyle[], index: number, patch: Partial<AnimationStyle>): AnimationStyle[] {
  return list.map((s, i) => {
    if (i !== index) return s
    const next: AnimationStyle = { ...s, ...patch }
    // The tree replaces the flat list: the engine reads the list only when there is no tree.
    if (patch.condition) delete next.conditions
    for (const key of Object.keys(patch) as (keyof AnimationStyle)[]) if (patch[key] === undefined) delete next[key]
    return next
  })
}

export function removeStyle(list: readonly AnimationStyle[], index: number): AnimationStyle[] {
  return list.filter((_, i) => i !== index)
}

/** One place earlier (-1) or later (1): the first in the list whose conditions hold plays. */
export function moveStyle(list: readonly AnimationStyle[], index: number, dir: -1 | 1): AnimationStyle[] {
  const to = index + dir
  if (to < 0 || to >= list.length) return [...list]
  const next = [...list]
  ;[next[index], next[to]] = [next[to], next[index]]
  return next
}

/** The tags searched in place of `from` (none: `from` is searched as it is). */
export function withTagSwap(style: AnimationStyle, from: string, into: readonly string[] | null): AnimationStyle {
  const tags = { ...(style.tags ?? {}) }
  if (into && into.length) tags[from] = [...into]
  else delete tags[from]
  const next: AnimationStyle = { ...style, tags }
  if (!Object.keys(tags).length) delete next.tags
  return next
}

/** The clip played in place of `from` (none or the same: `from` plays as it is). */
export function withClipSwap(style: AnimationStyle, from: string, into: string | null): AnimationStyle {
  const clips = { ...(style.clips ?? {}) }
  if (into && into !== from) clips[from] = into
  else delete clips[from]
  const next: AnimationStyle = { ...style, clips }
  if (!Object.keys(clips).length) delete next.clips
  return next
}

/** A swap's key renamed (a clip or tag picked anew on its row), keeping what it swaps in and its place in the list. */
export function renameSwap<T>(map: Record<string, T> | undefined, from: string, to: string): Record<string, T> {
  return Object.fromEntries(Object.entries(map ?? {}).map(([k, v]) => [k === from ? to : k, v]))
}

/** The motion database tags the machine's motion states can swap: every tag of the databases they play. */
export function machineMotionTags(sm: AnimationStateMachine, databases: readonly MotionDatabaseAsset[]): string[] {
  const ids = new Set<string>()
  for (const layer of [sm, ...(sm.layers ?? [])]) for (const s of layer.states) for (const id of motionDatabaseIdsOf(s.motion)) ids.add(id)
  const out = new Set<string>()
  for (const db of databases) if (ids.has(db.id)) for (const t of databaseTags(db.database)) out.add(t)
  return [...out]
}

/** The databases the machine's motion states search as sets (by name): what a style can choose among. */
export function machineSetDatabases(sm: AnimationStateMachine, databases: readonly MotionDatabaseAsset[]): string[] {
  const out: string[] = []
  for (const layer of [sm, ...(sm.layers ?? [])]) for (const s of layer.states) {
    if (!s.motion?.databaseIds?.length) continue
    for (const id of s.motion.databaseIds) { const name = databases.find(d => d.id === id)?.name; if (name && !out.includes(name)) out.push(name) }
  }
  return out
}

/** The tags the machine's motion states search: what a style can swap. */
export function machineSearchedTags(sm: AnimationStateMachine): string[] {
  const out = new Set<string>()
  for (const layer of [sm, ...(sm.layers ?? [])]) for (const s of layer.states) for (const t of s.motion?.tags ?? []) out.add(t)
  return [...out]
}

/** A one-line account of what a style swaps, for its folded card. */
export function styleSummary(style: AnimationStyle): string {
  const tags = Object.keys(style.tags ?? {}).length, clips = Object.keys(style.clips ?? {}).length
  const parts = [tags ? `${tags} tag${tags === 1 ? '' : 's'}` : '', clips ? `${clips} clip${clips === 1 ? '' : 's'}` : ''].filter(Boolean)
  const named = [...(style.databases ?? []), ...(style.searchTags ?? [])]
  const dbs = named.length ? `searches ${named.join(', ')}` : ''
  if (!parts.length) return dbs || 'swaps nothing yet'
  return dbs ? `${dbs}; swaps ${parts.join(' and ')}` : `swaps ${parts.join(' and ')}`
}
