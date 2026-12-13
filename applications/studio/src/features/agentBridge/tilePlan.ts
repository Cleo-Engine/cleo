// world_edit {tiles}: what an agent writes for a tilemap, turned into cell writes. Pure, so the grammar is unit-tested:
//   rows + legend: a picture of the map, one string per row going DOWN from `origin` [col, row] (rows run down, as the
//     tilemap's do), one character per cell; the legend says what each character is ("#": 3 a tile index, "g": "Grass"
//     a terrain of the layer's tileset, autotiled, ".": null erases); a character the legend does not name (a space)
//     leaves its cell as it is.
//   cells: [[col, row, tile], ...]
//   fill: [{ rect: [c0, r0, c1, r1], tile }] (inclusive)
// A terrain's cells are gathered and painted together, so its edges join up as one region.

export type TileValue = number | string | null

export interface TilesSpec {
  rows?: string[]
  legend?: Record<string, TileValue>
  origin?: number[]
  cells?: [number, number, TileValue][]
  fill?: { rect: number[]; tile: TileValue }[]
}

export interface TilePlan {
  /** Tile writes in order: an index, or null to erase. */
  writes: { col: number; row: number; tile: number | null }[]
  /** Rectangles filled with one tile (faster than their cells one by one). */
  rects: { c0: number; r0: number; c1: number; r1: number; tile: number | null }[]
  /** Cells to paint with each terrain, by its name. */
  terrains: Map<string, [number, number][]>
  /** How many cells the plan touches, for the cap. */
  cells: number
}

/** At most this many cells in one call: a map bigger than that is written over several. */
export const MAX_TILE_CELLS = 250_000

const isInt = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v)

export function planTiles(spec: TilesSpec): TilePlan {
  const plan: TilePlan = { writes: [], rects: [], terrains: new Map(), cells: 0 }
  const put = (col: number, row: number, tile: TileValue, where: string) => {
    if (!isInt(col) || !isInt(row)) throw new Error(`${where}: col and row are whole numbers.`)
    if (typeof tile === 'string') {
      const list = plan.terrains.get(tile) ?? []
      list.push([col, row])
      plan.terrains.set(tile, list)
    } else if (tile === null || (isInt(tile) && tile >= 0)) plan.writes.push({ col, row, tile })
    else throw new Error(`${where}: a tile is an index (0 and up), a terrain's name, or null to erase.`)
    plan.cells++
  }
  if (spec.rows) {
    if (!spec.legend) throw new Error('rows need a legend: what each character is, e.g. {"#": 0, "g": "Grass", ".": null}.')
    for (const [ch, v] of Object.entries(spec.legend)) {
      if ([...ch].length !== 1) throw new Error(`legend keys are single characters ("${ch}" is not).`)
      if (!(v === null || typeof v === 'string' || (isInt(v) && v >= 0))) throw new Error(`legend "${ch}": a tile index, a terrain's name, or null.`)
    }
    const [c0, r0] = spec.origin ?? [0, 0]
    if (!isInt(c0) || !isInt(r0)) throw new Error('origin is [col, row] of the first row\'s first character.')
    spec.rows.forEach((line, dr) => {
      [...line].forEach((ch, dc) => {
        if (!(ch in spec.legend!)) return
        put(c0 + dc, r0 + dr, spec.legend![ch], `rows[${dr}] col ${dc}`)
      })
    })
  } else if (spec.legend || spec.origin) throw new Error('legend and origin go with rows.')
  for (const [i, cell] of (spec.cells ?? []).entries()) {
    if (!Array.isArray(cell) || cell.length !== 3) throw new Error(`cells[${i}] is [col, row, tile].`)
    put(cell[0], cell[1], cell[2], `cells[${i}]`)
  }
  for (const [i, f] of (spec.fill ?? []).entries()) {
    const r = f?.rect
    if (!Array.isArray(r) || r.length !== 4 || !r.every(isInt)) throw new Error(`fill[${i}].rect is [c0, r0, c1, r1], whole numbers (inclusive).`)
    const [c0, r0, c1, r1] = [Math.min(r[0], r[2]), Math.min(r[1], r[3]), Math.max(r[0], r[2]), Math.max(r[1], r[3])]
    const area = (c1 - c0 + 1) * (r1 - r0 + 1)
    if (typeof f.tile === 'string') {
      if (plan.cells + area > MAX_TILE_CELLS) throw new Error(`More than ${MAX_TILE_CELLS} cells in one call: split it.`)
      for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) put(c, r, f.tile, `fill[${i}]`)
    } else {
      if (!(f.tile === null || (isInt(f.tile) && f.tile >= 0))) throw new Error(`fill[${i}].tile: a tile index, a terrain's name, or null.`)
      plan.rects.push({ c0, r0, c1, r1, tile: f.tile })
      plan.cells += area
    }
  }
  if (plan.cells > MAX_TILE_CELLS) throw new Error(`More than ${MAX_TILE_CELLS} cells in one call: split it.`)
  if (!plan.cells) throw new Error('tiles writes nothing: give rows and a legend, cells, or fill.')
  return plan
}
