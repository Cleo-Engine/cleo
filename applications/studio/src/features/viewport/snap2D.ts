import type { SnapGrid2D } from '@cleo/app-kit/gizmo/gizmoDrag'
import type { GridSpacing2D } from '../../utils/grid2D'

// What a drag in the 2D view snaps to: the grid the view shows. Its cells while Alt is held (always, with Grid snap
// on), else whole art pixels with Pixel snap on. Absolute, as the lines are: a node that starts between cells lands on
// one. The app-kit gizmo reads it (setGizmoSnapGrid), and so do the arrow-key nudge and drops.

export interface Snap2DPrefs {
  gridSnap2D: boolean
  pixelSnap2D: boolean
}

/** A node in the selection: enough to tell whether moving it moves the map the grid is on. */
export interface SnapTreeNode {
  parent?: SnapTreeNode | null
}

/** True when moving `moving` moves `map` too: it is the map, or the map is under it. */
export function movesGridMap(map: SnapTreeNode | null, moving: Iterable<SnapTreeNode>): boolean {
  if (!map) return false
  const set = new Set(moving)
  for (let n: SnapTreeNode | null | undefined = map; n; n = n.parent) if (set.has(n)) return true
  return false
}

/**
 * The 2D drag snap for the grid on screen (`spacing`, null: the world's unit grid) at `ppu` art pixels per unit.
 * A drag that moves the grid's own map keeps to the world's grid of the same cells instead (origin 0,0): lines that
 * travel with the map are no place to land it.
 */
export function resolveSnap2D(spacing: GridSpacing2D | null, ppu: number, prefs: Snap2DPrefs, movesTheMap = false): SnapGrid2D {
  const cell: [number, number] = spacing ? [spacing.cell[0], spacing.cell[1]] : [1, 1]
  const origin: [number, number] = spacing && !movesTheMap ? [spacing.origin[0], spacing.origin[1]] : [0, 0]
  return {
    cell,
    origin,
    pixel: ppu > 0 ? 1 / ppu : 0,
    gridAlways: prefs.gridSnap2D,
    pixelAlways: prefs.pixelSnap2D,
  }
}

/** `v` on the lines `step` apart through `origin`. */
export function onGrid1(v: number, step: number, origin: number): number {
  return step > 0 ? origin + Math.round((v - origin) / step) * step : v
}

/**
 * Where the arrow keys move a node in the 2D view, by `[dx, dy]` steps: one art pixel a step, or one cell with
 * `byCell`. A node off the step's lines lands on the nearest one in the direction of travel first, so the next press
 * moves it a whole step.
 */
export function nudge2D(at: readonly [number, number], dir: readonly [number, number], snap: SnapGrid2D, byCell: boolean): [number, number] {
  const out: [number, number] = [at[0], at[1]]
  for (const c of [0, 1] as const) {
    if (!dir[c]) continue
    const step = byCell ? snap.cell[c] : (snap.pixel > 0 ? snap.pixel : snap.cell[c])
    if (!(step > 0)) { out[c] += dir[c]; continue }
    const k = (at[c] - snap.origin[c]) / step
    const kr = Math.round(k)
    // Within a hair of a line, it is on it (float noise from earlier moves is not an offset).
    const onLine = Math.abs(k - kr) < 1e-6
    const from = onLine ? kr : (dir[c] > 0 ? Math.floor(k) : Math.ceil(k))
    out[c] = snap.origin[c] + (from + dir[c]) * step
  }
  return out
}

/**
 * `p` where a 2D placement lands (a drop, a new node): on the cells with grid snap on (or `alt`), else on whole art
 * pixels with pixel snap on, else where it is. The gizmo's move keeps to the same rule (app-kit planarSnapStep).
 */
export function snapPoint2D(p: readonly [number, number], snap: SnapGrid2D, alt = false): [number, number] {
  if ((alt || snap.gridAlways) && snap.cell[0] > 0 && snap.cell[1] > 0)
    return [onGrid1(p[0], snap.cell[0], snap.origin[0]), onGrid1(p[1], snap.cell[1], snap.origin[1])]
  if (snap.pixelAlways && snap.pixel > 0)
    return [onGrid1(p[0], snap.pixel, snap.origin[0]), onGrid1(p[1], snap.pixel, snap.origin[1])]
  return [p[0], p[1]]
}

/**
 * The grid a 2D rect's dragged edge lands on (the rect grips, RectGizmo): the cells with grid snap on (or `alt`), else
 * whole art pixels with pixel snap on, else none. The rule {@link snapPoint2D} keeps for a point.
 */
export function rectSnapGrid(snap: SnapGrid2D, alt = false): { step: [number, number]; origin: [number, number] } | null {
  if ((alt || snap.gridAlways) && snap.cell[0] > 0 && snap.cell[1] > 0)
    return { step: [snap.cell[0], snap.cell[1]], origin: [snap.origin[0], snap.origin[1]] }
  if (snap.pixelAlways && snap.pixel > 0) return { step: [snap.pixel, snap.pixel], origin: [snap.origin[0], snap.origin[1]] }
  return null
}
