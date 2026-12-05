import { cellToWorld, neighbours, worldToCell, type GridSpec } from 'cleo'

// A tilemap's cells in world space, for the 2D view: the cell under a point (the zoom chip), and where a move lands
// on an isometric or hexagonal map (snap2D.ts), whose cells are not rectangles a step and an origin can describe. Read
// against the map node's own world position: the tilemap's origin is only refreshed by its per-frame update, which
// Studio never runs.

/** What this reads of a tilemap node. */
export interface CellMapLike {
  worldPosition: ArrayLike<number>
  tilemap: { grid: GridSpec }
}

/** The cell of `map` under the world point (`x`, `y`), of any grid kind. */
export function mapCellAt(map: CellMapLike, x: number, y: number): [col: number, row: number] {
  const o = map.worldPosition
  const [col, row] = worldToCell(map.tilemap.grid, x - o[0], y - o[1])
  return [col, row]
}

/** The world centre of cell (`col`, `row`) of `map`. */
export function mapCellCentre(map: CellMapLike, col: number, row: number): [number, number] {
  const o = map.worldPosition
  const p = cellToWorld(map.tilemap.grid, col, row)
  return [p[0] + o[0], p[1] + o[1]]
}

/** Where a move on a non-rectangular grid lands: a cell's centre, and the next cell over for an arrow key. */
export interface CellSnap2D {
  /** The centre of the cell under (`x`, `y`). */
  centre: (x: number, y: number) => [number, number]
  /**
   * One cell on from `at` in the arrow's direction `dir`: the neighbour whose centre lies most that way. A point off
   * its cell's centre goes to that centre first, so the next press moves it a whole cell.
   */
  step: (at: readonly [number, number], dir: readonly [number, number]) => [number, number]
}

/** The cell snap of `map` (its position read now, as a drag or a nudge begins). */
export function cellSnapFor(map: CellMapLike): CellSnap2D {
  const grid = map.tilemap.grid
  const ox = map.worldPosition[0], oy = map.worldPosition[1]
  const centreOf = (col: number, row: number): [number, number] => {
    const p = cellToWorld(grid, col, row)
    return [p[0] + ox, p[1] + oy]
  }
  return {
    centre: (x, y) => {
      const [col, row] = worldToCell(grid, x - ox, y - oy)
      return centreOf(col, row)
    },
    step: (at, dir) => {
      const [col, row] = worldToCell(grid, at[0] - ox, at[1] - oy)
      const here = centreOf(col, row)
      if (Math.hypot(at[0] - here[0], at[1] - here[1]) > 1e-6) return here
      const len = Math.hypot(dir[0], dir[1])
      if (!(len > 0)) return here
      const dx = dir[0] / len, dy = dir[1] / len
      let best: [number, number] = here
      let bestDot = 0.25
      for (const [c, r] of neighbours(grid, col, row)) {
        const p = centreOf(c, r)
        const vx = p[0] - here[0], vy = p[1] - here[1]
        const d = (vx * dx + vy * dy) / Math.max(Math.hypot(vx, vy), 1e-9)
        if (d > bestDot + 1e-9) { bestDot = d; best = p }
      }
      return best
    },
  }
}
