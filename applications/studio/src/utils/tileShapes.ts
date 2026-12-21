import * as MathUtils from 'cleo/core/math'
import type { PixelRect, Pixels } from './spriteSheets'

// A tile's collider outline (TileMeta.shape): flat xy pairs in the tile's own square, 0..1 from its bottom-left,
// counter-clockwise. A body meets it as one convex piece, so the editor keeps it convex: a dragged point that would
// fold it in is still drawn, with a warning, and the outline the bodies meet is its hull.

export interface TileShapePreset {
  id: string
  label: string
  points: readonly number[]
}

/** The outlines offered in one click. */
export const TILE_SHAPE_PRESETS: readonly TileShapePreset[] = [
  { id: 'box', label: 'Box', points: [0, 0, 1, 0, 1, 1, 0, 1] },
  { id: 'bottomHalf', label: 'Bottom half', points: [0, 0, 1, 0, 1, 0.5, 0, 0.5] },
  { id: 'topHalf', label: 'Top half', points: [0, 0.5, 1, 0.5, 1, 1, 0, 1] },
  { id: 'leftHalf', label: 'Left half', points: [0, 0, 0.5, 0, 0.5, 1, 0, 1] },
  { id: 'rightHalf', label: 'Right half', points: [0.5, 0, 1, 0, 1, 1, 0.5, 1] },
  { id: 'rampUp', label: 'Ramp up to the right', points: [0, 0, 1, 0, 1, 1] },
  { id: 'rampDown', label: 'Ramp down to the right', points: [0, 0, 1, 0, 0, 1] },
  { id: 'chamfer', label: 'Box with cut corners', points: [0.25, 0, 0.75, 0, 1, 0.25, 1, 0.75, 0.75, 1, 0.25, 1, 0, 0.75, 0, 0.25] },
  { id: 'diamond', label: 'Diamond', points: [0.5, 0, 1, 0.5, 0.5, 1, 0, 0.5] },
]

/** The most corners "From alpha" gives an outline: enough for a rounded rock, few enough to drag by hand. */
export const ALPHA_OUTLINE_MAX_POINTS = 8

/** Into 0..1; a -0 (rounding a small negative) comes back as 0. */
/** The hull of flat xy pairs, counter-clockwise, as flat pairs (MathUtils.convexHull2D takes and gives [x, y]s). */
function hullOf(points: ArrayLike<number>): number[] {
  const pairs: [number, number][] = []
  for (let i = 0; i + 1 < points.length; i += 2) pairs.push([points[i], points[i + 1]])
  return MathUtils.convexHull2D(pairs).flat()
}

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v || 0)

/** The outline with every point inside the tile, each coordinate on the tile's pixel grid (`w` x `h` pixels). */
export function snapTileShape(points: readonly number[], w: number, h: number): number[] {
  const out = new Array<number>(points.length)
  for (let i = 0; i + 1 < points.length; i += 2) {
    out[i] = clamp01(Math.round(points[i] * w) / Math.max(1, w))
    out[i + 1] = clamp01(Math.round(points[i + 1] * h) / Math.max(1, h))
  }
  return out
}

/** What is wrong with an outline, for the editor to say; null when bodies meet it as drawn. */
export function tileShapeIssue(points: readonly number[]): string | null {
  if (points.length < 6) return 'An outline needs at least three corners.'
  for (const v of points) if (!(v >= 0 && v <= 1)) return 'Part of the outline is outside the tile.'
  if (!MathUtils.isConvexPolygon(points)) return 'The outline folds inward: bodies meet the shape around it (its hull).'
  return null
}

/** The outline bodies meet: the hull of the points, counter-clockwise. */
export const tileShapeHull = (points: readonly number[]): number[] => hullOf(points)

/**
 * The outline around a picture's opaque pixels, in pixels from `rect`'s top-left (y down): the hull of every row's
 * leftmost and rightmost opaque pixel. Empty when the picture has no pixel above `alphaMin`.
 */
export function alphaHull(img: Pixels, rect: PixelRect, alphaMin = 8): number[] {
  const [rx, ry, rw, rh] = rect
  const corners: number[] = []
  for (let y = Math.max(0, ry); y < Math.min(img.height, ry + rh); y++) {
    let first = -1, last = -1
    for (let x = Math.max(0, rx); x < Math.min(img.width, rx + rw); x++) {
      if (img.data[(y * img.width + x) * 4 + 3] > alphaMin) { if (first < 0) first = x; last = x }
    }
    if (first < 0) continue
    const top = y - ry, bottom = top + 1
    corners.push(first - rx, top, first - rx, bottom, last + 1 - rx, top, last + 1 - rx, bottom)
  }
  return corners.length ? hullOf(corners) : []
}

/**
 * A tile's outline read from its picture: the hull of its opaque pixels, cut to `maxPoints` corners and put on the
 * tile's pixel grid, in the tile's square (0..1 from the bottom-left). Null when the tile is empty.
 */
export function tileShapeFromAlpha(img: Pixels, rect: PixelRect, maxPoints = ALPHA_OUTLINE_MAX_POINTS, alphaMin = 8): number[] | null {
  const hull = alphaHull(img, rect, alphaMin)
  if (hull.length < 6) return null
  const [, , w, h] = rect
  const local: number[] = []
  for (let i = 0; i + 1 < hull.length; i += 2) local.push(hull[i] / w, 1 - hull[i + 1] / h)
  // Simplify, then snap; snapping can straighten a corner, so the hull is taken again.
  const snapped = hullOf(snapTileShape(MathUtils.simplifyConvexPolygon(hullOf(local), maxPoints), w, h))
  return snapped.length >= 6 ? snapped : null
}

/** The outline as a turned tile shows it, in the order the tilemap applies a cell's turn: diagonal, then the mirrors. */
export function orientTileShape(points: readonly number[], turn: { flipX?: boolean; flipY?: boolean; rot90?: boolean }): number[] {
  const out = new Array<number>(points.length)
  for (let i = 0; i + 1 < points.length; i += 2) {
    let x = points[i], y = points[i + 1]
    if (turn.rot90) { const t = x; x = y; y = t }
    if (turn.flipX) x = 1 - x
    if (turn.flipY) y = 1 - y
    out[i] = x
    out[i + 1] = y
  }
  return out
}

/** A point added halfway along the outline's edge from corner `edge` to the next. */
export function insertShapePoint(points: readonly number[], edge: number): number[] {
  const n = points.length / 2
  const a = edge % n, b = (edge + 1) % n
  const mid = [(points[a * 2] + points[b * 2]) / 2, (points[a * 2 + 1] + points[b * 2 + 1]) / 2]
  return [...points.slice(0, (a + 1) * 2), ...mid, ...points.slice((a + 1) * 2)]
}

/** The outline without corner `index`; never fewer than three corners. */
export function removeShapePoint(points: readonly number[], index: number): number[] {
  if (points.length <= 6) return [...points]
  return [...points.slice(0, index * 2), ...points.slice(index * 2 + 2)]
}
