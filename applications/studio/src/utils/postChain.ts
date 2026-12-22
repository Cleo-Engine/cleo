import { DEFAULT_POST_CHAIN, materialIndexOf } from 'cleo'
import type { PostChainEntry, PostEffectId } from 'cleo'

// What the Post-Processing section does to a camera's chain, apart from React so it is tested alone. Everything here
// takes and returns a RESOLVED chain (`resolvePostChain`): one entry for every effect the camera has.

/** The built-in effects the flat 2D frame never runs: both need the depth of a 3D scene. */
const NOT_IN_FLAT_2D: ReadonlySet<string> = new Set(['depthOfField', 'godRays'])

/** A row of the section: an entry, and where it stands in the chain. */
export interface ChainRow { entry: PostChainEntry; index: number }

/**
 * The rows to show, in the order they run. `art`: the passes a Camera 2D runs on the art's own pixels, always before
 * the rest; empty for another camera, which has no such size. `flat`: the scene is drawn by the flat 2D frame, so the
 * effects it never runs get no row. They stay in the chain, for the day the scene is drawn in full.
 */
export function chainRows(chain: readonly PostChainEntry[], opts: { camera2D: boolean; flat: boolean }): { art: ChainRow[]; screen: ChainRow[] } {
  const rows = chain.map((entry, index) => ({ entry, index }))
    .filter(r => !(opts.flat && NOT_IN_FLAT_2D.has(r.entry.effect)))
  const isArt = (r: ChainRow) => opts.camera2D && r.entry.resolution === 'art'
  return { art: rows.filter(isArt), screen: rows.filter(r => !isArt(r)) }
}

/** The chain with the row at `at` of `rows` moved one row up or down among them, past anything between that is not shown. */
export function moveRow(chain: readonly PostChainEntry[], rows: readonly ChainRow[], at: number, dir: -1 | 1): PostChainEntry[] {
  const from = rows[at], to = rows[at + dir]
  if (!from || !to) return [...chain]
  const next = chain.filter((_, i) => i !== from.index)
  next.splice(next.indexOf(to.entry) + (dir === 1 ? 1 : 0), 0, from.entry)
  return next
}

/** The chain with the pass at `index` on the art's pixels, or on the screen's. It goes last in the group it joins. */
export function setResolution(chain: readonly PostChainEntry[], index: number, resolution: 'art' | 'screen'): PostChainEntry[] {
  const entry = chain[index]
  if (!entry || materialIndexOf(entry.effect) === null) return [...chain]
  const { effect, enabled } = entry
  return [...chain.filter((_, i) => i !== index), { effect, enabled, ...(resolution === 'art' ? { resolution } : {}) }]
}

/**
 * The chain once the camera's materials are `nextIds` instead of `ids`. A `material:N` names a place in that list (a
 * CustomMaterial has no stable id of its own), so left alone it would hand a pass's order, switch and size to another.
 */
export function renumberChain(chain: readonly PostChainEntry[], ids: readonly string[], nextIds: readonly string[]): PostChainEntry[] {
  return chain.flatMap(entry => {
    const at = materialIndexOf(entry.effect)
    if (at === null) return [entry]
    const moved = nextIds.indexOf(ids[at])
    return moved === -1 ? [] : [{ ...entry, effect: `material:${moved}` as PostEffectId }]
  })
}

/** The default order, everything on, each pass keeping the size it runs at: what "Reset to default order" writes. */
export function defaultOrder(chain: readonly PostChainEntry[]): PostChainEntry[] {
  const materials = chain.filter(e => materialIndexOf(e.effect) !== null)
    .sort((a, b) => materialIndexOf(a.effect)! - materialIndexOf(b.effect)!)
  return [...DEFAULT_POST_CHAIN.map(effect => ({ effect, enabled: true })), ...materials.map(e => ({ ...e, enabled: true }))]
}

/** Whether two resolved chains run the same. */
export function sameChain(a: readonly PostChainEntry[], b: readonly PostChainEntry[]): boolean {
  return a.length === b.length && a.every((e, i) => e.effect === b[i].effect && e.enabled === b[i].enabled && e.resolution === b[i].resolution)
}

