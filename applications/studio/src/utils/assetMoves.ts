import { baseOf, dirOf, ensureExt, isUnder, joinPath, stemOf, type VfsEntry, type VfsIndex } from './vfs'
import { moveRefusal, renameRefusal } from './assetRoots'
import { moduleIdOfVfsPath } from './scriptGraph'

// Moving and renaming in the Assets explorer, planned as data: what the agent's `asset_files` asks for, checked
// against the explorer's index before anything changes, so a batch either applies whole or not at all. Pure, so
// the explorer's own handlers, the agent bridge and the unit tests read the same rules.

/** One move: `to` ending in "/" (or naming a folder that exists) moves into it; any other path is the new path. */
export interface AssetMove { from: string; to: string }

/** What the explorer's roots allow (utils/assetRoots.ts). */
export interface MoveRules {
  /** The external roots (Poly Haven, Creator): nothing moves into one. */
  roots?: readonly string[]
  /** An asset the Cleo Creator sync keeps in step, which cannot be renamed here. */
  isLinked?: (entry: VfsEntry) => boolean
}

export interface PlannedMoves {
  /** [old path, new path], in order, ready for applyMoves. */
  pairs: [string, string][]
  errors: string[]
}

const clean = (p: string): string => {
  const t = p.trim().replace(/\\/g, '/').replace(/\/{2,}/g, '/')
  const abs = t.startsWith('/') ? t : `/${t}`
  return abs.length > 1 ? abs.replace(/\/$/, '') : abs
}

/**
 * The pairs `moves` make, or why not. A script may be named by its `.ts` file as well as its `.script` entry; a new
 * name keeps the asset's extension (it encodes the kind). Refused (utils/assetRoots.ts): a root, anything into an
 * external root (Poly Haven, Creator; moving OUT of one into the application's folders is fine), renaming what Cleo
 * Creator keeps in step; then a folder into itself, a path nothing is at, and a destination already taken (by the index
 * or an earlier move). A new name in the same folder is a rename, which a source's downloads allow.
 */
export function planAssetMoves(vfs: VfsIndex, moves: readonly AssetMove[], rules: MoveRules = {}): PlannedMoves {
  const roots = rules.roots ?? []
  const entries = new Map<string, VfsEntry>(vfs.entries.map(e => [e.path, e]))
  const folders = new Set(vfs.folders)
  const taken = new Set<string>([...entries.keys(), ...folders])
  const pairs: [string, string][] = []
  const errors: string[] = []

  for (const move of moves) {
    let from = clean(move.from)
    if (!entries.has(from) && !folders.has(from) && from.endsWith('.ts') && entries.has(`${from.slice(0, -3)}.script`)) from = `${from.slice(0, -3)}.script`
    const entry = entries.get(from)
    const isFolder = folders.has(from)
    if (!entry && !isFolder) { errors.push(`nothing is at "${move.from}"`); continue }
    if (from === '/') { errors.push('the root folder cannot move'); continue }

    const into = move.to.trim().endsWith('/') || folders.has(clean(move.to)) || clean(move.to) === '/'
    let to = into ? joinPath(clean(move.to), baseOf(from)) : clean(move.to)
    if (entry) to = joinPath(to.slice(0, to.lastIndexOf('/')) || '/', ensureExt(baseOf(to), entry.kind, entry.path))
    if (to === from) continue
    const renamed = entry ? stemOf(to) !== stemOf(from) : baseOf(to) !== baseOf(from)
    const refused = (dirOf(to) === dirOf(from) ? null : moveRefusal(from, to, roots))
      ?? (renamed ? renameRefusal(from, roots, !!entry && !!rules.isLinked?.(entry)) : null)
    if (refused) { errors.push(`"${from}" -> "${to}": ${refused}`); continue }
    if (isFolder && isUnder(to, from)) { errors.push(`"${from}" cannot move into itself`); continue }
    if (taken.has(to)) { errors.push(`"${to}" already exists`); continue }
    if (entry && !stemOf(to).trim()) { errors.push(`"${move.to}" has no name`); continue }

    pairs.push([from, to])
    // Later moves see this one: its old place is free, its new place is taken (a folder's whole subtree).
    const shift = (p: string) => isFolder && isUnder(p, from) ? to + p.slice(from.length) : p
    taken.delete(from)
    if (isFolder) for (const p of [...taken]) if (isUnder(p, from)) { taken.delete(p); taken.add(shift(p)) }
    taken.add(to)
    if (entry) { entries.delete(from); entries.set(to, { ...entry, path: to }) }
    else {
      for (const [p, e] of [...entries]) if (isUnder(p, from)) { entries.delete(p); entries.set(shift(p), { ...e, path: shift(p) }) }
      for (const f of [...folders]) if (isUnder(f, from)) { folders.delete(f); folders.add(shift(f)) }
    }
  }
  return { pairs, errors }
}

/**
 * Where every entry ends up after `pairs` (a folder's entries with it): old path -> new path, for the entries that
 * move. Script module ids (`/Shared/Math`) follow from these.
 */
export function movedEntries(vfs: VfsIndex, pairs: readonly [string, string][]): Map<string, { entry: VfsEntry; to: string }> {
  let at = new Map<string, VfsEntry>(vfs.entries.map(e => [e.path, e]))
  const origin = new Map<string, string>(vfs.entries.map(e => [e.path, e.path]))
  for (const [from, to] of pairs) {
    const next = new Map<string, VfsEntry>()
    const nextOrigin = new Map<string, string>()
    for (const [p, e] of at) {
      const moved = p === from ? to : isUnder(p, from) ? to + p.slice(from.length) : p
      next.set(moved, e)
      nextOrigin.set(moved, origin.get(p)!)
    }
    at = next
    origin.clear()
    for (const [k, v] of nextOrigin) origin.set(k, v)
  }
  const out = new Map<string, { entry: VfsEntry; to: string }>()
  for (const [p, e] of at) {
    const was = origin.get(p)!
    if (was !== p) out.set(was, { entry: e, to: p })
  }
  return out
}

/** The script modules `pairs` move: old module id -> new. */
export function movedScriptModules(vfs: VfsIndex, pairs: readonly [string, string][]): Map<string, string> {
  const out = new Map<string, string>()
  for (const [was, { entry, to }] of movedEntries(vfs, pairs))
    if (entry.kind === 'script') out.set(moduleIdOfVfsPath(was), moduleIdOfVfsPath(to))
  return out
}
