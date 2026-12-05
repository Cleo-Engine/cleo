import type { TileOrient, TileStamp } from './tilemapBrushStore'

// What the tile brush lays, as pure functions: how a tile is turned, how a block of tiles turns with it, which tile of
// a block a cell gets during a stroke, and the blocks the picker and the selection make.
//
// A placed tile's turn is three flags, as Tiled's: a DIAGONAL flip (the engine's `rot90`, which swaps the picture's
// axes) applied first, then the mirrors across (`flipX`) and up and down (`flipY`) (tileMesh.ts orientUVFlags). The
// eight combinations are the eight ways to turn and mirror a square, and every action here is one of them composed
// with what is there: Flip X, Flip Y and a true quarter turn clockwise.

/** A 2x2 integer matrix [a, b, c, d]: (x, y) -> (a x + b y, c x + d y), about the tile's centre, y up. */
type Mat = readonly [number, number, number, number]

const DIAG: Mat = [0, 1, 1, 0]
const ACROSS: Mat = [-1, 0, 0, 1]
const UPDOWN: Mat = [1, 0, 0, -1]
const ONE: Mat = [1, 0, 0, 1]
const mul = (p: Mat, q: Mat): Mat => [p[0] * q[0] + p[1] * q[2], p[0] * q[1] + p[1] * q[3], p[2] * q[0] + p[3] * q[2], p[2] * q[1] + p[3] * q[3]]
const same = (p: Mat, q: Mat) => p[0] === q[0] && p[1] === q[1] && p[2] === q[2] && p[3] === q[3]

export const NO_TURN: TileOrient = { flipX: false, flipY: false, rot90: false }

const ALL_TURNS: TileOrient[] = []
for (let bits = 0; bits < 8; bits++) ALL_TURNS.push({ flipX: !!(bits & 1), flipY: !!(bits & 2), rot90: !!(bits & 4) })

/**
 * Where a placed tile's corner reads its picture from: the map from the cell's square to the picture's, as the engine
 * draws it (the diagonal first, then the mirrors).
 */
export function turnMatrix(o: TileOrient): Mat {
  let m = o.rot90 ? DIAG : ONE
  if (o.flipX) m = mul(ACROSS, m)
  if (o.flipY) m = mul(UPDOWN, m)
  return m
}

function turnOf(m: Mat): TileOrient {
  const hit = ALL_TURNS.find(o => same(turnMatrix(o), m))
  if (!hit) throw new Error('not a turn of a square')
  return { ...hit }
}

/** Whether `o` leaves a tile as it is. */
export function isTurned(o: TileOrient): boolean { return o.flipX || o.flipY || o.rot90 }

/** `o`, then mirrored across (left to right). */
export function flipAcross(o: TileOrient): TileOrient { return turnOf(mul(turnMatrix(o), ACROSS)) }

/** `o`, then mirrored up and down. */
export function flipUpDown(o: TileOrient): TileOrient { return turnOf(mul(turnMatrix(o), UPDOWN)) }

/** `o`, then turned a quarter clockwise. */
export function turnClockwise(o: TileOrient): TileOrient {
  // Turning the picture clockwise reads it through the anticlockwise map: the diagonal, then the mirror across.
  return turnOf(mul(turnMatrix(o), mul(ACROSS, DIAG)))
}

/** A tile already turned `tile`, then turned `then` as well (the brush's turn applied to a picked tile). */
export function composeTurns(tile: TileOrient, then: TileOrient): TileOrient {
  return turnOf(mul(turnMatrix(tile), turnMatrix(then)))
}

/** The turn as three bits (1 across, 2 up and down, 4 diagonal), as a stamp stores it per tile. */
export function turnBits(o: TileOrient): number { return (o.flipX ? 1 : 0) | (o.flipY ? 2 : 0) | (o.rot90 ? 4 : 0) }
export function turnFromBits(bits: number): TileOrient { return { ...ALL_TURNS[bits & 7] } }

/**
 * A CSS `transform` that shows a picture the way a tile turned `o` shows it (CSS is y down): for the turn preview.
 */
export function turnCss(o: TileOrient): string {
  const [a, b, c, d] = turnMatrix(o)
  // The picture's map is the inverse of the cell's (its transpose), and y flips between the two spaces.
  return `matrix(${a}, ${-b}, ${-c}, ${d}, 0, 0)`
}

// --- blocks ---------------------------------------------------------------------------------------

/** A block as the brush lays it: each cell's tile (-1 leaves the cell) and its turn. */
export interface LaidBlock { w: number; h: number; tiles: number[]; turns: TileOrient[] }

/**
 * The palette selection (or a copied block) turned with `o`: the layout turns with the tiles, so a block mirrored
 * across has its columns reversed as well as each tile mirrored, and one turned a quarter is h wide and w tall.
 */
export function turnBlock(stamp: TileStamp, o: TileOrient): LaidBlock {
  const m = turnMatrix(o)
  const swap = m[1] !== 0
  const w = swap ? stamp.h : stamp.w
  const h = swap ? stamp.w : stamp.h
  const tiles = new Array<number>(w * h).fill(-1)
  const turns = new Array<TileOrient>(w * h).fill(NO_TURN)
  for (let r = 0; r < stamp.h; r++) {
    for (let c = 0; c < stamp.w; c++) {
      // The cell's centre, about the block's middle, y up; moved by the picture's map (the transpose of the cell's).
      const x = c - (stamp.w - 1) / 2
      const y = (stamp.h - 1) / 2 - r
      const nx = m[0] * x + m[2] * y
      const ny = m[1] * x + m[3] * y
      const nc = Math.round(nx + (w - 1) / 2)
      const nr = Math.round((h - 1) / 2 - ny)
      const i = r * stamp.w + c
      tiles[nr * w + nc] = stamp.tiles[i] ?? -1
      turns[nr * w + nc] = composeTurns(turnFromBits(stamp.flags?.[i] ?? 0), o)
    }
  }
  return { w, h, tiles, turns }
}

const mod = (a: number, n: number) => ((a % n) + n) % n

/**
 * The tile a stroke gives cell (col, row): the block repeated from where the stroke began, so dragging a block lays
 * it edge to edge, and every cell gets the same tile however often the stroke passes over it. Null where the block
 * leaves the cell alone.
 */
export function blockTileAt(block: LaidBlock, anchorCol: number, anchorRow: number, col: number, row: number):
  { tile: number; turn: TileOrient } | null {
  const i = mod(row - anchorRow, block.h) * block.w + mod(col - anchorCol, block.w)
  const tile = block.tiles[i]
  return tile >= 0 ? { tile, turn: block.turns[i] } : null
}

/** The cells a block covers with its top-left on (col, row). */
export function blockFootprint(block: { w: number; h: number }, col: number, row: number): [number, number][] {
  const out: [number, number][] = []
  for (let r = 0; r < block.h; r++) for (let c = 0; c < block.w; c++) out.push([col + c, row + r])
  return out
}

/** One of the block's tiles, at random (`roll` in [0, 1)): what Random paints when no variant set is chosen. */
export function randomBlockTile(block: LaidBlock, roll: number): { tile: number; turn: TileOrient } | null {
  const filled: number[] = []
  block.tiles.forEach((t, i) => { if (t >= 0) filled.push(i) })
  if (!filled.length) return null
  const i = filled[Math.min(filled.length - 1, Math.floor(roll * filled.length))]
  return { tile: block.tiles[i], turn: block.turns[i] }
}

/** A cell read off the map: its tile (-1 empty) and turn. */
export interface CellRead { tile: number; turn: TileOrient }

/**
 * A block from cells of the map: the rectangle around `cells`, each cell as `read` gives it, -1 where a cell is not
 * among them. What the picker's drag and the selection's Copy put on the brush. Null for no cells.
 */
export function blockFromCells(cells: readonly (readonly [number, number])[], read: (col: number, row: number) => CellRead):
  { stamp: TileStamp; left: number; top: number } | null {
  if (!cells.length) return null
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity
  for (const [c, r] of cells) { left = Math.min(left, c); right = Math.max(right, c); top = Math.min(top, r); bottom = Math.max(bottom, r) }
  const w = right - left + 1, h = bottom - top + 1
  const tiles = new Array<number>(w * h).fill(-1)
  const flags = new Array<number>(w * h).fill(0)
  for (const [c, r] of cells) {
    const cell = read(c, r)
    const i = (r - top) * w + (c - left)
    tiles[i] = cell.tile
    flags[i] = cell.tile >= 0 ? turnBits(cell.turn) : 0
  }
  return { stamp: flags.some(f => f !== 0) ? { w, h, tiles, flags } : { w, h, tiles }, left, top }
}

/** The cells of the rectangle between two corners, inclusive. */
export function rectCells(c0: number, r0: number, c1: number, r1: number): [number, number][] {
  const out: [number, number][] = []
  for (let r = Math.min(r0, r1); r <= Math.max(r0, r1); r++) for (let c = Math.min(c0, c1); c <= Math.max(c0, c1); c++) out.push([c, r])
  return out
}

/** A cell's key in a stroke's visited set. */
export const cellKey = (col: number, row: number) => `${col},${row}`

/** `o` in words, for the turn preview's tooltip: mirrored or not, then turned some quarters clockwise. */
export function describeTurn(o: TileOrient): string {
  for (const mirrored of [false, true]) {
    let t = mirrored ? flipAcross(NO_TURN) : NO_TURN
    for (let k = 0; k < 4; k++) {
      if (turnBits(t) === turnBits(o)) {
        const turned = k ? `turned ${k * 90}° clockwise` : ''
        if (!mirrored) return k ? turned[0].toUpperCase() + turned.slice(1) : 'As the tileset draws it'
        return k ? `Mirrored across, then ${turned}` : 'Mirrored across'
      }
      t = turnClockwise(t)
    }
  }
  return 'As the tileset draws it'
}
