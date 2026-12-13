// Reading an image's grid from its pixels, for an import: a tileset's cells, a sprite sheet's frames, or one sprite.
//
// Two kinds of sheet, read two ways. A tileset's tiles fill their cells, so the edges between drawn and transparent
// pixels fall on the cell lines far more often than chance: the cell whose lines carry the most of them is the tile. A sprite
// sheet's frames float in their cells with a margin of transparency, so no drawn pixel touches one across a cell
// line: of the grids whose lines run only through transparency, the one with a frame in every cell (and the most
// frames) is the sheet. An image that is neither is one sprite. A heuristic: the import shows the grid it read over
// the image, and the user corrects it there.

/** RGBA pixels, row-major from the top-left, as ImageData holds them. */
export interface Pixels {
  width: number
  height: number
  data: ArrayLike<number>
}

export interface GridGuess {
  /** 'tiles': cells filled edge to edge; 'frames': sprites floating in their cells; 'single': the image is one. */
  kind: 'tiles' | 'frames' | 'single'
  tileWidth: number
  tileHeight: number
  columns: number
  rows: number
}

/** A pixel at or below this alpha (0-255) is transparent. */
const ALPHA_CUTOFF = 8
/** The smallest cell a guess may read. */
const MIN_CELL = 8
/** The tile sizes a tileset is read at, largest first. */
const TILE_CANDIDATES = [128, 96, 64, 48, 32, 24, 16, 12, 8]
/** How many times more often than chance a tile grid's lines must carry the drawn/transparent edges. */
const MIN_TILE_LIFT = 6
/** The least share of those edges a tile grid's lines must carry at all. */
const MIN_TILE_SHARE = 0.3
/** Grids within this fraction of the best do as well. */
const TILE_LIFT_TIE = 0.92
/** The share of a frame grid's line pixels that may have drawn pixels touching across it (a stray sword tip). */
const CROSSING_TOLERANCE = 0.01

function opaqueMask(p: Pixels): Uint8Array {
  const n = p.width * p.height
  const mask = new Uint8Array(n)
  for (let i = 0; i < n; i++) mask[i] = p.data[i * 4 + 3] > ALPHA_CUTOFF ? 1 : 0
  return mask
}

function divisors(n: number, min: number): number[] {
  const out: number[] = []
  for (let d = min; d <= n; d++) if (n % d === 0) out.push(d)
  return out
}

/**
 * Tiles: the cell whose lines carry the drawn/transparent edges far more often than chance would (a line every `s`
 * pixels gets 1/s of edges strewn at random). Detail inside the tiles (a window, a tuft of grass) only waters that
 * down; a finer grid that also takes the tiles' lines gains no more than its own fineness. Of grids that do equally
 * well, the coarser is a multiple of the true one by chance, so the finest wins.
 */
function tileGuess(mask: Uint8Array, w: number, h: number): GridGuess | null {
  const xEdges = new Float64Array(w), yEdges = new Float64Array(h)
  let total = 0
  for (let y = 0; y < h; y++) {
    const row = y * w
    for (let x = 1; x < w; x++) if (mask[row + x] !== mask[row + x - 1]) { xEdges[x]++; total++ }
  }
  for (let y = 1; y < h; y++) {
    const row = y * w, prev = (y - 1) * w
    for (let x = 0; x < w; x++) if (mask[row + x] !== mask[prev + x]) { yEdges[y]++; total++ }
  }
  if (total === 0) return null
  const aligned = (edges: Float64Array, s: number) => {
    let on = 0
    for (let i = s; i < edges.length; i += s) on += edges[i]
    return on
  }
  let best = 0, bestLift = 0
  const lifts: [number, number][] = []
  for (const s of TILE_CANDIDATES) {
    if (w % s || h % s || (w / s) * (h / s) < 2) continue
    const share = (aligned(xEdges, s) + aligned(yEdges, s)) / total
    const lift = s * share
    lifts.push([s, lift])
    if (share >= MIN_TILE_SHARE && lift > bestLift) { bestLift = lift; best = s }
  }
  if (!best || bestLift < MIN_TILE_LIFT) return null
  // The finest grid doing (nearly) as well as the best.
  const s = Math.min(...lifts.filter(([, lift]) => lift >= bestLift * TILE_LIFT_TIE).map(([size]) => size))
  return { kind: 'tiles', tileWidth: s, tileHeight: s, columns: w / s, rows: h / s }
}

/** Frames: of the grids whose lines run through transparency, the one with a frame in every cell and the most frames. */
function frameGuess(mask: Uint8Array, w: number, h: number): GridGuess | null {
  // Drawn pixels touching across each vertical line x | x-1, and each horizontal line y | y-1.
  const crossX = new Int32Array(w + 1), crossY = new Int32Array(h + 1)
  for (let y = 0; y < h; y++) {
    const row = y * w
    for (let x = 1; x < w; x++) if (mask[row + x] && mask[row + x - 1]) crossX[x]++
  }
  for (let y = 1; y < h; y++) {
    const row = y * w, prev = (y - 1) * w
    for (let x = 0; x < w; x++) if (mask[row + x] && mask[prev + x]) crossY[y]++
  }
  // A summed-area table of the mask: whether a cell holds anything, in O(1).
  const sat = new Int32Array((w + 1) * (h + 1))
  for (let y = 0; y < h; y++) {
    let run = 0
    for (let x = 0; x < w; x++) {
      run += mask[y * w + x]
      sat[(y + 1) * (w + 1) + x + 1] = sat[y * (w + 1) + x + 1] + run
    }
  }
  const filled = (x0: number, y0: number, x1: number, y1: number) =>
    sat[y1 * (w + 1) + x1] - sat[y0 * (w + 1) + x1] - sat[y1 * (w + 1) + x0] + sat[y0 * (w + 1) + x0] > 0

  const columnsOk = new Map<number, boolean>()
  const linesClear = (cross: Int32Array, step: number, extent: number, length: number) => {
    let touching = 0, lines = 0
    for (let i = step; i < extent; i += step) { touching += cross[i]; lines++ }
    return lines === 0 || touching <= CROSSING_TOLERANCE * lines * length
  }
  let best: GridGuess | null = null
  let bestScore = -Infinity
  for (const cw of divisors(w, Math.min(MIN_CELL, w))) {
    let ok = columnsOk.get(cw)
    if (ok === undefined) { ok = linesClear(crossX, cw, w, h); columnsOk.set(cw, ok) }
    if (!ok) continue
    for (const ch of divisors(h, Math.min(MIN_CELL, h))) {
      const columns = w / cw, rows = h / ch
      if (columns * rows < 2 || !linesClear(crossY, ch, h, w)) continue
      let occupied = 0
      for (let r = 0; r < rows; r++) for (let c = 0; c < columns; c++)
        if (filled(c * cw, r * ch, (c + 1) * cw, (r + 1) * ch)) occupied++
      if (occupied < 2) continue
      // Every empty cell counts against a grid: finer grids that split frames apart or leave gaps lose to the one
      // with a frame per cell; between equals, more frames win (a strip read as one frame per cell, not two).
      const score = occupied - 2 * (columns * rows - occupied)
      if (score > bestScore) { bestScore = score; best = { kind: 'frames', tileWidth: cw, tileHeight: ch, columns, rows } }
    }
  }
  return best
}

/** A decoded image's pixels, through a canvas; null when it cannot be read (empty, or a cross-origin image). */
export function pixelsOfImage(image: HTMLImageElement): Pixels | null {
  const w = image.naturalWidth, h = image.naturalHeight
  if (!w || !h) return null
  try {
    const canvas = document.createElement('canvas')
    canvas.width = w; canvas.height = h
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    if (!ctx) return null
    ctx.drawImage(image, 0, 0)
    return ctx.getImageData(0, 0, w, h)
  } catch {
    return null
  }
}

/** The grid an imported image is most likely cut into (see the header). */
export function guessGrid(p: Pixels): GridGuess {
  const { width: w, height: h } = p
  const single: GridGuess = { kind: 'single', tileWidth: w, tileHeight: h, columns: 1, rows: 1 }
  if (w <= 0 || h <= 0) return single
  const mask = opaqueMask(p)
  return tileGuess(mask, w, h) ?? frameGuess(mask, w, h) ?? single
}
