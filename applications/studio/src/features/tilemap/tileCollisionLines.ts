import { MathUtils, TILE_ONE_WAY, TILE_SHAPE, TILE_SLOPE, TILE_SOLID } from 'cleo'

// What the tile collision overlay draws (the eye menu's "Tile collision", utils/editorHelpers.ts): a map's collision as
// the 2D physics reads it (Tilemap.collision2DAt), as line pairs in the map node's own space. Solid cells as the
// outline of the regions they make (runs of cell edges joined, so a wall of a hundred tiles is four lines), one-way
// platforms as their top edge, slopes as their floor line, a tile's own outline (TileMeta.shape) as the convex piece a
// body meets (solid, or one-way). Cell (col, row) spans x [col·w, (col+1)·w] and y [-(row+1)·h, -row·h]: rows grow
// downward, as in the physics.

export interface LineSet { positions: [number, number, number][]; indices: number[] }
export interface TileCollisionLines { solid: LineSet; oneWay: LineSet; slope: LineSet }

type Sample = (col: number, row: number, slope: [number, number]) => number
/** A shaped cell's outline (tile-local, 0..1 from its bottom-left) and whether it is one-way (Tilemap.collision2DShapeAt). */
type ShapeAt = (col: number, row: number) => { points: number[]; oneWay: boolean } | null
interface CellRect { minCol: number; minRow: number; maxCol: number; maxRow: number }

/** Past this many cells in the painted rectangle the overlay draws nothing rather than stall the view. */
export const TILE_COLLISION_MAX_CELLS = 1_000_000

const empty = (): LineSet => ({ positions: [], indices: [] })

function segment(set: LineSet, x0: number, y0: number, x1: number, y1: number): void {
  const i = set.positions.length
  set.positions.push([x0, y0, 0], [x1, y1, 0])
  set.indices.push(i, i + 1)
}

export function tileCollisionLines(sample: Sample, bounds: CellRect | null, cellWidth: number, cellHeight: number,
  maxCells = TILE_COLLISION_MAX_CELLS, shapeAt?: ShapeAt): TileCollisionLines {
  const out: TileCollisionLines = { solid: empty(), oneWay: empty(), slope: empty() }
  if (!bounds || !(cellWidth > 0) || !(cellHeight > 0)) return out
  const cols = bounds.maxCol - bounds.minCol + 1
  const rows = bounds.maxRow - bounds.minRow + 1
  if (cols <= 0 || rows <= 0 || cols * rows > maxCells) return out

  // The kinds over the painted rectangle and a one-cell border (always empty), so neighbours need no range checks.
  const W = cols + 2, H = rows + 2
  const kind = new Uint8Array(W * H)
  const slopes = new Map<number, [number, number]>()
  const shapes: { col: number; row: number; points: number[]; oneWay: boolean }[] = []
  const s: [number, number] = [0, 0]
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const k = sample(bounds.minCol + c, bounds.minRow + r, s)
      const at = (r + 1) * W + (c + 1)
      kind[at] = k
      if (k === TILE_SLOPE) slopes.set(at, [s[0], s[1]])
      if (k === TILE_SHAPE && shapeAt) {
        const shape = shapeAt(bounds.minCol + c, bounds.minRow + r)
        if (shape) shapes.push({ col: c, row: r, ...shape })
      }
    }
  }
  const solidAt = (c: number, r: number) => kind[(r + 1) * W + (c + 1)] === TILE_SOLID
  const x = (c: number) => (bounds.minCol + c) * cellWidth
  const yTop = (r: number) => -(bounds.minRow + r) * cellHeight

  // Horizontal edges, joined along each row: a solid cell's top (nothing solid above) and bottom, a one-way's top.
  for (let r = 0; r < rows; r++) {
    let top = -1, bottom = -1, oneWay = -1
    for (let c = 0; c <= cols; c++) {
      const inRow = c < cols
      const solid = inRow && solidAt(c, r)
      const t = solid && !solidAt(c, r - 1)
      const b = solid && !solidAt(c, r + 1)
      const o = inRow && kind[(r + 1) * W + (c + 1)] === TILE_ONE_WAY
      if (t && top < 0) top = c
      if (!t && top >= 0) { segment(out.solid, x(top), yTop(r), x(c), yTop(r)); top = -1 }
      if (b && bottom < 0) bottom = c
      if (!b && bottom >= 0) { segment(out.solid, x(bottom), yTop(r + 1), x(c), yTop(r + 1)); bottom = -1 }
      if (o && oneWay < 0) oneWay = c
      if (!o && oneWay >= 0) { segment(out.oneWay, x(oneWay), yTop(r), x(c), yTop(r)); oneWay = -1 }
    }
  }
  // Vertical edges, joined down each column.
  for (let c = 0; c < cols; c++) {
    let left = -1, right = -1
    for (let r = 0; r <= rows; r++) {
      const solid = r < rows && solidAt(c, r)
      const l = solid && !solidAt(c - 1, r)
      const rt = solid && !solidAt(c + 1, r)
      if (l && left < 0) left = r
      if (!l && left >= 0) { segment(out.solid, x(c), yTop(left), x(c), yTop(r)); left = -1 }
      if (rt && right < 0) right = r
      if (!rt && right >= 0) { segment(out.solid, x(c + 1), yTop(right), x(c + 1), yTop(r)); right = -1 }
    }
  }
  // Slopes: the floor line across the cell, from its left edge's height to its right edge's.
  for (const [at, [h0, h1]] of slopes) {
    const c = (at % W) - 1, r = Math.floor(at / W) - 1
    const bottom = yTop(r + 1)
    segment(out.slope, x(c), bottom + h0 * cellHeight, x(c + 1), bottom + h1 * cellHeight)
  }
  // Shaped tiles: the hull a body meets, round the cell.
  for (const shape of shapes) {
    const pairs: [number, number][] = []
    for (let i = 0; i + 1 < shape.points.length; i += 2) pairs.push([shape.points[i], shape.points[i + 1]])
    const hull = MathUtils.convexHull2D(pairs)
    const left = x(shape.col), bottom = yTop(shape.row + 1)
    const set = shape.oneWay ? out.oneWay : out.solid
    for (let i = 0; i < hull.length; i++) {
      const a = hull[i], b = hull[(i + 1) % hull.length]
      segment(set, left + a[0] * cellWidth, bottom + a[1] * cellHeight, left + b[0] * cellWidth, bottom + b[1] * cellHeight)
    }
  }
  return out
}
