import type { MotionDatabase, MotionDatabaseEntry, MotionFeatureBone, MotionTrajectory } from 'cleo'
import { cryptoRandomId } from './ids'
import type { PrefabStamp } from '../features/prefabs/manifest'

// A Motion Database asset (`.motiondb`): the clips (and stretches of them) a motion-matching state may play, what
// it compares to choose a frame, and how fast it re-chooses. Like a blend space it belongs to a RIG, whose skeleton
// and clip names it is written against, and like one it is embedded: an AnimationState stores `motion.databaseId`
// AND a copy in `motion.database`, written on Apply and refreshed when the asset is saved, so a state carries what it
// plays through scene saves, templates and the published application. What is derived from the clips (the feature
// table) is baked where it plays and never stored.

export type { MotionDatabase, MotionDatabaseEntry, MotionFeatureBone, MotionTrajectory }

export type MotionDatabaseAsset = {
  id: string
  name: string
  /** The RIG whose skeleton and clips the database is written against. */
  rigId: string
  database: MotionDatabase
  /** The prefab that installed it, if one did: what an update of that prefab recognises it by. */
  prefab?: PrefabStamp
}

export function buildMotionDatabaseAsset(name: string, rigId: string, id?: string): MotionDatabaseAsset {
  return { id: id ?? cryptoRandomId(), name, rigId, database: { entries: [] } }
}

/** A stored record read back, or null when it is not one. Every optional field is kept only when it is sound. */
export function parseMotionDatabaseAsset(raw: unknown): MotionDatabaseAsset | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, any>
  if (typeof r.id !== 'string' || typeof r.name !== 'string') return null
  const db = r.database && typeof r.database === 'object' ? r.database : {}
  const entries: MotionDatabaseEntry[] = Array.isArray(db.entries)
    ? db.entries.filter((e: any) => e && typeof e.clip === 'string').map((e: any) => ({
      clip: e.clip,
      ...(Array.isArray(e.ranges) ? { ranges: e.ranges.filter(isSpan) } : {}),
      ...(Array.isArray(e.exclude) ? { exclude: e.exclude.filter(isSpan) } : {}),
      ...(Array.isArray(e.tags) ? { tags: e.tags.filter((t: unknown) => typeof t === 'string' && t) } : {}),
      ...(tagSpansOf(e.tagSpans) ? { tagSpans: tagSpansOf(e.tagSpans)! } : {}),
      ...(e.mirror ? { mirror: true } : {}),
      ...(isTraverse(e.traverse) ? { traverse: { contact: e.traverse.contact, height: e.traverse.height, ...(Number.isFinite(e.traverse.depth) ? { depth: e.traverse.depth } : {}) } } : {}),
      ...(isJump(e.jump) ? { jump: { takeoff: e.jump.takeoff, land: e.jump.land } } : {}),
      ...(Array.isArray(e.bias) ? { bias: e.bias.filter(isTriple) } : {}),
      ...(Array.isArray(e.noEntry) ? { noEntry: e.noEntry.filter(isSpan) } : {}),
      ...(Array.isArray(e.playThrough) ? { playThrough: e.playThrough.filter(isSpan) } : {}),
      ...(e.values && typeof e.values === 'object' ? { values: valuesOf(e.values) } : {}),
    }))
    : []
  return {
    id: r.id, name: r.name, rigId: typeof r.rigId === 'string' ? r.rigId : '', database: { ...db, entries },
    // Kept, or an installed database reads back as someone else's and an update of its prefab moves house.
    ...(r.prefab && typeof r.prefab === 'object' ? { prefab: r.prefab as PrefabStamp } : {}),
  }
}

const isTraverse = (t: any): t is { contact: number; height: number; depth?: number } =>
  !!t && typeof t === 'object' && Number.isFinite(t.contact) && Number.isFinite(t.height)
const isJump = (j: any): j is { takeoff: number; land: number } =>
  !!j && typeof j === 'object' && Number.isFinite(j.takeoff) && Number.isFinite(j.land)

const isSpan = (s: unknown): s is [number, number] =>
  Array.isArray(s) && s.length === 2 && s.every(v => typeof v === 'number' && Number.isFinite(v))
const isTriple = (s: unknown): s is [number, number, number] =>
  Array.isArray(s) && s.length === 3 && s.every(v => typeof v === 'number' && Number.isFinite(v))

/** An entry's stretch tags, each a list of `[start, end]`; anything else (and a tag with no stretch) left out. */
function tagSpansOf(raw: unknown): Record<string, [number, number][]> | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const out: Record<string, [number, number][]> = {}
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const spans = k && Array.isArray(v) ? v.filter(isSpan) : []
    if (spans.length) out[k] = spans
  }
  return Object.keys(out).length ? out : null
}

/** An entry's attribute values, each a number or a list of `[start, end, value]`; anything else left out. */
function valuesOf(raw: Record<string, unknown>): Record<string, number | [number, number, number][]> {
  const out: Record<string, number | [number, number, number][]> = {}
  for (const [k, v] of Object.entries(raw)) {
    if (typeof v === 'number' && Number.isFinite(v)) out[k] = v
    else if (Array.isArray(v)) out[k] = v.filter(isTriple)
  }
  return out
}

/** The engine-facing copy a state embeds: the database, detached from the asset. */
export function toRuntimeMotionDatabase(asset: MotionDatabaseAsset): MotionDatabase {
  return JSON.parse(JSON.stringify(asset.database))
}

const SIDE_WORD = /(^|[\s_.-])(left|right|Left|Right|LEFT|RIGHT)$/
const SIDE_CAMEL = /[a-z0-9](Left|Right)$/
const SIDE_SWAP: Record<string, string> = { left: 'right', right: 'left', Left: 'Right', Right: 'Left', LEFT: 'RIGHT', RIGHT: 'LEFT' }

/**
 * The tag a mirrored frame carries for `tag`, its side swapped (`turnLeft` -> `turnRight`). The engine's `mirroredTag`,
 * restated: this module must stay engine-free (the project worker reads databases through it). Pinned equal by
 * tests/motionDatabases.test.ts.
 */
export function mirroredTag(tag: string): string {
  const word = SIDE_WORD.exec(tag)
  const side = word ? word[2] : SIDE_CAMEL.exec(tag)?.[1]
  return side ? tag.slice(0, tag.length - side.length) + SIDE_SWAP[side] : tag
}

/**
 * Every tag a database's frames carry, whole-entry and stretch tags alike, in first-seen order: an entry's own, then
 * the side-swapped ones its mirror image carries when it is mirrored. The order the engine gives them their bits in
 * (`motionTags`), so a tag past MAX_MOTION_TAGS here tags no frame.
 */
export function databaseTags(db: Pick<MotionDatabase, 'entries'>): string[] {
  const out: string[] = []
  for (const e of db.entries ?? []) {
    const own: string[] = []
    for (const t of e.tags ?? []) if (t && !own.includes(t)) own.push(t)
    for (const [t, spans] of Object.entries(e.tagSpans ?? {})) if (t && spans?.length && !own.includes(t)) own.push(t)
    for (const t of own) if (!out.includes(t)) out.push(t)
    if (e.mirror) for (const t of own) { const m = mirroredTag(t); if (!out.includes(m)) out.push(m) }
  }
  return out
}

/**
 * The database assets a motion state links, in order: its set (`databaseIds`) when it has one, else its one
 * `databaseId`.
 */
export function motionDatabaseIdsOf(motion: { databaseId?: string; databaseIds?: string[] } | null | undefined): string[] {
  if (!motion) return []
  if (Array.isArray(motion.databaseIds) && motion.databaseIds.length) return motion.databaseIds.filter((id, i, all) => typeof id === 'string' && id && all.indexOf(id) === i)
  return typeof motion.databaseId === 'string' && motion.databaseId ? [motion.databaseId] : []
}

/**
 * Several databases as the one a motion state searches: the engine's `mergeMotionDatabases`, restated (this module
 * stays engine-free; pinned equal by tests/motionDatabases.test.ts). Each entry carries the database it comes from by
 * name, and the first database's matching settings measure them all. Names repeated are kept once; past 32, left out.
 */
export function mergeDatabaseAssets(assets: readonly MotionDatabaseAsset[]): MotionDatabase {
  const kept = assets.filter((a, i) => a.name && assets.findIndex(o => o.name === a.name) === i).slice(0, 32)
  const first = kept[0] ? toRuntimeMotionDatabase(kept[0]) : { entries: [] }
  const { entries: _e, ...settings } = first
  return { ...settings, entries: kept.flatMap(a => (a.database.entries ?? []).map(e => ({ ...JSON.parse(JSON.stringify(e)), database: a.name }))) }
}

type MachineLike = { states: any[]; layers?: { states: any[] }[] }

/**
 * Re-embed every motion state's database from the library, returning a NEW machine (or the same one when nothing
 * changed). Only the base layer plays motion states. A state whose database asset is gone has its copy CLEARED: it
 * then plays nothing and holds the bind pose, as a blend-space state does whose field is gone.
 */
export function reembedMotionDatabases<T extends MachineLike>(sm: T, dbs: MotionDatabaseAsset[]): T {
  if (!sm?.states) return sm
  let changed = false
  const states = sm.states.map(s => {
    const ids = motionDatabaseIdsOf(s.motion)
    if (!ids.length) return s
    // A set: every database it names that is there, as one; one database: as it is.
    const found = ids.map(id => dbs.find(d => d.id === id)).filter((a): a is MotionDatabaseAsset => !!a)
    const next = Array.isArray(s.motion.databaseIds) && s.motion.databaseIds.length
      ? (found.length ? mergeDatabaseAssets(found) : undefined)
      : (found[0] ? toRuntimeMotionDatabase(found[0]) : undefined)
    if (JSON.stringify(next ?? null) === JSON.stringify(s.motion.database ?? null)) return s
    changed = true
    const { database: _old, ...rest } = s.motion
    return { ...s, motion: next ? { ...rest, database: next } : rest }
  })
  return changed ? { ...sm, states } : sm
}

/** True when any state of a machine plays the given database. Decides who needs re-embedding. */
export function machineUsesMotionDatabase(sm: { states?: any[] } | null | undefined, id: string): boolean {
  return !!sm?.states?.some(s => motionDatabaseIdsOf(s.motion).includes(id))
}

/** True when any state of a machine is a motion state linking a database asset. */
export function machineHasMotionLinks(sm: { states?: any[] } | null | undefined): boolean {
  return !!sm?.states?.some(s => motionDatabaseIdsOf(s.motion).length > 0)
}
