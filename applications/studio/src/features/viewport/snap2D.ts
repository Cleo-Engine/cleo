import type { SnapGrid2D } from '@cleo/app-kit/gizmo/gizmoDrag'
import type { Rect2 } from '@cleo/app-kit/gizmo/rectGizmoMath'
import type { GridSpacing2D } from '../../utils/grid2D'
import type { CellSnap2D } from '../../utils/gridCells2D'

// What a drag in the 2D view snaps to: the grid the view shows. Its cells while Alt is held (always, with Grid snap
// on), else whole art pixels with Pixel snap on. Absolute, as the lines are: a node that starts between cells lands in
// one. The app-kit gizmo reads it (setGizmoSnapGrid), and so do the arrow-key nudge and drops.
//
// A node lands IN a cell, not on its lines (cellLanding): a sprite, a collider or a room so that what it shows fills
// its cells; a group by what its nodes show together (landingFor), so they stay where they were in their cells; an
// empty node on a cell's middle. A rect's dragged edge lands on the lines (rectSnapGrid), and so does anything whose
// position is an origin rather than a thing in a cell: a tilemap (its cells are its lines), a parallax layer, a camera,
// or a group holding one.
//
// On an isometric or hexagonal map the cells are no rectangles: a move lands on the centre of the cell under it
// (`toCell`), Shift + an arrow steps to the next cell over (`stepCell`), and a rect's edge keeps to the art pixel.

/** The 2D snap: the gizmo's (app-kit SnapGrid2D), and the arrow keys' step to the next cell on a non-square grid. */
export interface Snap2D extends SnapGrid2D {
  stepCell?: CellSnap2D['step']
}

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

/** What is moved, for where in a cell it lands: the rect it shows in the view (null: none), with the node at `at`. */
export interface Moving2D {
  rect: Rect2 | null
  at: readonly [number, number]
}

/** How to look at a node for where it lands (the scene's own, or a test's). */
export interface LandingLook<N> {
  /** The rect it shows in the view itself, or null. */
  rect: (node: N) => Rect2 | null
  /** Its position is an origin, on the lines: a tilemap, a parallax layer, a camera. */
  onLines: (node: N) => boolean
  /** The nodes under it that move with it (not the editor's). */
  children: (node: N) => readonly N[]
  /** Where it is, in the view's plane. */
  at: (node: N) => readonly [number, number]
}

/**
 * What a move of `node` lands by: 'lines' when it, or anything under it, is placed by its origin (a tilemap, a
 * parallax layer, a camera); else its own rect, or the rect round everything under it that shows one (a template's
 * sprite, the torches of a group), so a group keeps its nodes where they were in their cells; null for nothing shown
 * (a cell's middle).
 */
export function landingFor<N>(node: N, look: LandingLook<N>): Moving2D | 'lines' | null {
  let lines = false
  let min0 = Infinity, min1 = Infinity, max0 = -Infinity, max1 = -Infinity
  const visit = (n: N, top: boolean) => {
    if (lines) return
    if (look.onLines(n)) { lines = true; return }
    const r = look.rect(n)
    if (r) {
      min0 = Math.min(min0, r.min[0]); min1 = Math.min(min1, r.min[1])
      max0 = Math.max(max0, r.max[0]); max1 = Math.max(max1, r.max[1])
    }
    // A node with a rect of its own lands by it; what hangs off it (a light, a hitbox) does not move the box.
    if (r && top) { for (const c of look.children(n)) if (anyOnLines(c)) { lines = true; return } return }
    for (const c of look.children(n)) visit(c, false)
  }
  const anyOnLines = (n: N): boolean => look.onLines(n) || look.children(n).some(anyOnLines)
  visit(node, true)
  if (lines) return 'lines'
  const at = look.at(node)
  return Number.isFinite(min0) ? { rect: { min: [min0, min1], max: [max0, max1] }, at: [at[0], at[1]] } : null
}

/** `v` into [0, m). */
const wrap = (v: number, m: number) => ((v % m) + m) % m

/**
 * Where in a cell a moved node lands, per axis, from the cell's lower-left corner (SnapGrid2D.landing). A rect a whole
 * number of cells across fills its cells, its edges on the lines (a one-tile sprite fills its tile, whatever its
 * pivot); any other rect sits centred in its cell; a node with no rect (`moving` null) lands on a cell's middle.
 */
export function cellLanding(cell: readonly [number, number], moving: Moving2D | null): [number, number] {
  const out: [number, number] = [cell[0] / 2, cell[1] / 2]
  const rect = moving?.rect
  if (!rect) return out
  for (const c of [0, 1] as const) {
    if (!(cell[c] > 0)) continue
    const span = (rect.max[c] - rect.min[c]) / cell[c]
    const whole = Math.round(span)
    out[c] = whole >= 1 && Math.abs(span - whole) < 1e-3
      ? wrap(moving.at[c] - rect.min[c], cell[c])
      : wrap(cell[c] / 2 + moving.at[c] - (rect.min[c] + rect.max[c]) / 2, cell[c])
  }
  return out
}

/**
 * The 2D drag snap for the grid on screen (`spacing`, null: the world's unit grid) at `ppu` art pixels per unit, for
 * `moving` (landingFor: a rect, for where in a cell it lands, 'lines' for an origin, null for a cell's middle). A drag
 * that moves the grid's own map keeps to the world's grid of the same cells instead (origin 0,0), on the lines: lines
 * that travel with the map are no place to land it, and its cells are its lines.
 */
export function resolveSnap2D(spacing: GridSpacing2D | null, ppu: number, prefs: Snap2DPrefs, movesTheMap = false,
  moving: Moving2D | 'lines' | null = null, cells: CellSnap2D | null = null): Snap2D {
  const cell: [number, number] = spacing ? [spacing.cell[0], spacing.cell[1]] : [1, 1]
  const origin: [number, number] = spacing && !movesTheMap ? [spacing.origin[0], spacing.origin[1]] : [0, 0]
  const snap: Snap2D = {
    cell,
    origin,
    landing: movesTheMap || moving === 'lines' ? [0, 0] : cellLanding(cell, moving),
    pixel: ppu > 0 ? 1 / ppu : 0,
    gridAlways: prefs.gridSnap2D,
    pixelAlways: prefs.pixelSnap2D,
  }
  // An isometric or hexagonal map's cells (`cells`, from gridCells2D.cellSnapFor): onto their centres. Not while the
  // map itself moves, which keeps to the world's lattice of its cell size.
  if (cells && spacing && spacing.kind !== 'orthogonal' && !movesTheMap) {
    snap.toCell = cells.centre
    snap.stepCell = cells.step
  }
  return snap
}

/** Where the cells' landing points start: the lines' origin moved into the cell by the snap's landing. */
function landingOrigin(snap: SnapGrid2D, c: 0 | 1): number {
  return snap.origin[c] + (snap.landing?.[c] ?? 0)
}

/** `v` on the lines `step` apart through `origin`. */
export function onGrid1(v: number, step: number, origin: number): number {
  return step > 0 ? origin + Math.round((v - origin) / step) * step : v
}

/**
 * Where the arrow keys move a node in the 2D view, by `[dx, dy]` steps: one art pixel a step, or one cell with
 * `byCell` (from cell to cell, landing in each as a drag does). A node off the step's points lands on the nearest one
 * in the direction of travel first, so the next press moves it a whole step.
 */
export function nudge2D(at: readonly [number, number], dir: readonly [number, number], snap: Snap2D, byCell: boolean): [number, number] {
  // A non-square grid's cells: on to the next one over (or this one's centre first).
  if (byCell && snap.stepCell) return snap.stepCell(at, dir)
  const out: [number, number] = [at[0], at[1]]
  for (const c of [0, 1] as const) {
    if (!dir[c]) continue
    const step = byCell ? snap.cell[c] : (snap.pixel > 0 ? snap.pixel : snap.cell[c])
    if (!(step > 0)) { out[c] += dir[c]; continue }
    const from0 = byCell ? landingOrigin(snap, c) : snap.origin[c]
    const k = (at[c] - from0) / step
    const kr = Math.round(k)
    // Within a hair of a line, it is on it (float noise from earlier moves is not an offset).
    const onLine = Math.abs(k - kr) < 1e-6
    const from = onLine ? kr : (dir[c] > 0 ? Math.floor(k) : Math.ceil(k))
    out[c] = from0 + (from + dir[c]) * step
  }
  return out
}

/**
 * `p` where a 2D placement lands (a drop, a new node): in the cells with grid snap on (or `alt`), as the snap's landing
 * says, else on whole art pixels with pixel snap on, else where it is. The gizmo's move keeps to the same rule (app-kit
 * planarSnapStep).
 */
export function snapPoint2D(p: readonly [number, number], snap: SnapGrid2D, alt = false): [number, number] {
  if ((alt || snap.gridAlways) && snap.toCell) return snap.toCell(p[0], p[1])
  if ((alt || snap.gridAlways) && snap.cell[0] > 0 && snap.cell[1] > 0)
    return [onGrid1(p[0], snap.cell[0], landingOrigin(snap, 0)), onGrid1(p[1], snap.cell[1], landingOrigin(snap, 1))]
  if (snap.pixelAlways && snap.pixel > 0)
    return [onGrid1(p[0], snap.pixel, snap.origin[0]), onGrid1(p[1], snap.pixel, snap.origin[1])]
  return [p[0], p[1]]
}

/**
 * The grid a 2D rect's dragged edge lands on (the rect grips, RectGizmo): the cells' lines with grid snap on (or
 * `alt`), else whole art pixels with pixel snap on, else none. An edge goes on a line, where a point goes in a cell
 * ({@link snapPoint2D}).
 */
export function rectSnapGrid(snap: SnapGrid2D, alt = false): { step: [number, number]; origin: [number, number] } | null {
  // A non-square grid has no lines an edge could keep to: the art pixel.
  if ((alt || snap.gridAlways) && snap.cell[0] > 0 && snap.cell[1] > 0 && !snap.toCell)
    return { step: [snap.cell[0], snap.cell[1]], origin: [snap.origin[0], snap.origin[1]] }
  if (snap.pixelAlways && snap.pixel > 0) return { step: [snap.pixel, snap.pixel], origin: [snap.origin[0], snap.origin[1]] }
  return null
}
