import type { Dispatch, SetStateAction } from 'react'
import { applyCreateFolder, applyMoves, repairVfs, stemOf, type VfsIndex } from '../../utils/vfs'
import { movedEntries, movedScriptModules } from '../../utils/assetMoves'
import { moduleIdOfVfsPath, rewriteImportsForMoves } from '../../utils/scriptGraph'
import { renameAsset, type AssetDeps } from './assetKinds'

// The Assets explorer's moves, renames and new folders as one set of effects: what the explorer's own handlers do
// after its file manager has moved the rows, and what the agent's `asset_files` does with no file manager involved.
// Either way the index (and with it the desktop project folder, files and .metas) follows, each record whose name
// changed is renamed, and every script importing a moved script is rewritten to its new path.

export interface AssetOpsEnv {
  vfs: () => VfsIndex
  setVfs: Dispatch<SetStateAction<VfsIndex>>
  deps: () => AssetDeps
}

export interface MoveResult {
  /** The pairs that undo it: each move back, last first. */
  inverse: [string, string][]
  /** Records whose name changed, as "old -> new". */
  renamed: string[]
  /** Scripts whose imports were rewritten (their names). */
  rewritten: string[]
}

/**
 * The sources `pairs` (planned against `vfs`, the index BEFORE the move) rewrite: `@/` and relative imports of a
 * moved script follow it, and a moved script's own relative imports follow it too. Script id -> new source.
 */
export function importRewritesFor(vfs: VfsIndex, pairs: readonly [string, string][], deps: AssetDeps): Map<string, string> {
  const out = new Map<string, string>()
  const modules = movedScriptModules(vfs, pairs)
  if (modules.size === 0) return out
  const pathOf = new Map(vfs.entries.filter(e => e.kind === 'script').map(e => [e.assetId, e.path]))
  for (const script of deps.scripts) {
    const path = pathOf.get(script.id)
    const importerOld = path ? moduleIdOfVfsPath(path) : undefined
    const importerNew = importerOld ? modules.get(importerOld) ?? importerOld : undefined
    const source = rewriteImportsForMoves(script.source, importerOld, importerNew, modules)
    if (source !== script.source) out.set(script.id, source)
  }
  return out
}

/** Save the rewritten sources (see {@link importRewritesFor}); returns the scripts' names. */
export function applyImportRewrites(rewrites: ReadonlyMap<string, string>, deps: AssetDeps, renames?: ReadonlyMap<string, string>): string[] {
  const names: string[] = []
  for (const [id, source] of rewrites) {
    const script = deps.scripts.find(s => s.id === id)
    if (!script) continue
    // One write per script: a script both moved under a new name and rewritten takes both at once (the library
    // snapshot is the same for both, so two writes would have the second undo the first).
    deps.updateScriptAsset(id, { ...script, source, ...(renames?.has(id) ? { name: renames.get(id)! } : {}) })
    names.push(script.name)
  }
  return names
}

/** Apply planned moves (see planAssetMoves): the index, the records' names, and the scripts importing them. */
export function commitAssetMoves(env: AssetOpsEnv, pairs: readonly [string, string][]): MoveResult {
  const before = env.vfs()
  const deps = env.deps()
  const moved = movedEntries(before, pairs)
  // Only a direct move can change a name: a folder's contents keep theirs.
  const direct = new Set(pairs.map(([from]) => from))
  const renamed: string[] = []
  const rewrites = importRewritesFor(before, pairs, deps)
  const scriptRenames = new Map<string, string>()
  env.setVfs(v => repairVfs(applyMoves(v, [...pairs])).next)
  for (const [was, { entry, to }] of moved) {
    if (!direct.has(was) || stemOf(was) === stemOf(to)) continue
    if (entry.kind === 'script' && rewrites.has(entry.assetId)) scriptRenames.set(entry.assetId, stemOf(to))
    else renameAsset(entry.kind, entry.assetId, stemOf(to), deps)
    renamed.push(`${stemOf(was)} -> ${stemOf(to)}`)
  }
  const rewritten = applyImportRewrites(rewrites, deps, scriptRenames)
  return { inverse: pairs.map(([from, to]) => [to, from] as [string, string]).reverse(), renamed, rewritten }
}

/** Make a folder (and any folder above it that is missing). */
export function createAssetFolder(env: AssetOpsEnv, path: string): void {
  env.setVfs(v => repairVfs(applyCreateFolder(v, path)).next)
}

/** Take away an EMPTY folder: what undoing createAssetFolder does. A folder with anything in it stays. */
export function removeEmptyAssetFolder(env: AssetOpsEnv, path: string): boolean {
  const v = env.vfs()
  const inside = (p: string) => p === path || p.startsWith(`${path}/`)
  if (v.entries.some(e => inside(e.path)) || v.folders.some(f => f !== path && inside(f))) return false
  env.setVfs(cur => ({ ...cur, folders: cur.folders.filter(f => f !== path) }))
  return true
}
