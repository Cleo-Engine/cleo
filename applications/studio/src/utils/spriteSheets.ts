// Reading a sprite sheet's pixels: where the separate pictures on a transparent sheet are (its regions, for a sheet
// whose pieces are not on a grid), and which cells of a grid are empty (for the atlas and the palette to hide).
// Pure functions of ImageData-shaped pixels, so they run in tests without a canvas.

/** The pixels: RGBA, row-major from the top-left, as a canvas's ImageData. */
export interface Pixels { width: number; height: number; data: Uint8ClampedArray | Uint8Array }

/** A rectangle in image pixels from the top-left: [x, y, width, height]. */
export type PixelRect = [number, number, number, number]

export interface IslandOptions {
  /** A pixel at or under this alpha is empty. */
  alphaMin?: number
  /** Pictures whose boxes come within this many pixels of each other are one picture (a sword apart from its hilt); 0: only boxes that touch. */
  gap?: number
  /** Pictures with fewer opaque pixels than this are dust, and left out. */
  minPixels?: number
}

/**
 * The separate pictures on a sheet, as boxes around each group of touching opaque pixels (diagonals touch), joined
 * when their boxes come within `gap` pixels, in reading order: rows of boxes from the top, each row left to right.
 */
export function detectIslands(img: Pixels, opts: IslandOptions = {}): PixelRect[] {
  const { width: W, height: H, data } = img
  const alphaMin = opts.alphaMin ?? 8
  const gap = Math.max(0, opts.gap ?? 0)
  const minPixels = Math.max(1, opts.minPixels ?? 4)
  if (W <= 0 || H <= 0) return []
  const seen = new Uint8Array(W * H)
  const opaque = (i: number) => data[i * 4 + 3] > alphaMin
  const boxes: { x0: number; y0: number; x1: number; y1: number; n: number }[] = []
  const stack: number[] = []
  for (let start = 0; start < W * H; start++) {
    if (seen[start] || !opaque(start)) continue
    seen[start] = 1
    stack.push(start)
    let x0 = W, y0 = H, x1 = -1, y1 = -1, n = 0
    while (stack.length) {
      const i = stack.pop()!
      const x = i % W, y = (i - x) / W
      n++
      if (x < x0) x0 = x
      if (x > x1) x1 = x
      if (y < y0) y0 = y
      if (y > y1) y1 = y
      for (let dy = -1; dy <= 1; dy++) {
        const ny = y + dy
        if (ny < 0 || ny >= H) continue
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx
          if (nx < 0 || nx >= W || (!dx && !dy)) continue
          const j = ny * W + nx
          if (seen[j] || !opaque(j)) continue
          seen[j] = 1
          stack.push(j)
        }
      }
    }
    boxes.push({ x0, y0, x1, y1, n })
  }
  // Join boxes that come within `gap` of each other, until none do.
  const near = (a: typeof boxes[number], b: typeof boxes[number]) =>
    a.x0 - gap <= b.x1 + 1 && b.x0 - gap <= a.x1 + 1 && a.y0 - gap <= b.y1 + 1 && b.y0 - gap <= a.y1 + 1
  let merged = true
  while (merged) {
    merged = false
    for (let i = 0; i < boxes.length && !merged; i++) {
      for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i], b = boxes[j]
        if (!near(a, b)) continue
        boxes[i] = { x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1), n: a.n + b.n }
        boxes.splice(j, 1)
        merged = true
        break
      }
    }
  }
  const rects: PixelRect[] = boxes.filter(b => b.n >= minPixels).map(b => [b.x0, b.y0, b.x1 - b.x0 + 1, b.y1 - b.y0 + 1])
  return readingOrder(rects)
}

/** Rectangles in reading order: grouped into rows by overlapping height, rows from the top, each left to right. */
export function readingOrder(rects: readonly PixelRect[]): PixelRect[] {
  const sorted = [...rects].sort((a, b) => a[1] - b[1] || a[0] - b[0])
  const rows: { top: number; bottom: number; items: PixelRect[] }[] = []
  for (const r of sorted) {
    const row = rows.find(rw => r[1] < rw.bottom && r[1] + r[3] > rw.top)
    if (row) { row.items.push(r); row.top = Math.min(row.top, r[1]); row.bottom = Math.max(row.bottom, r[1] + r[3]) }
    else rows.push({ top: r[1], bottom: r[1] + r[3], items: [r] })
  }
  rows.sort((a, b) => a.top - b.top)
  return rows.flatMap(rw => rw.items.sort((a, b) => a[0] - b[0]))
}

/** Which of the given rectangles hold no pixel above `alphaMin`: the empty cells of a sheet. */
export function emptyRects(img: Pixels, rects: readonly PixelRect[], alphaMin = 0): Set<number> {
  const out = new Set<number>()
  rects.forEach(([x, y, w, h], i) => {
    const x0 = Math.max(0, x), y0 = Math.max(0, y)
    const x1 = Math.min(img.width, x + w), y1 = Math.min(img.height, y + h)
    for (let py = y0; py < y1; py++) {
      for (let px = x0; px < x1; px++) if (img.data[(py * img.width + px) * 4 + 3] > alphaMin) return
    }
    out.add(i)
  })
  return out
}

/** One row of a character sheet read as a clip: the row, and the tile indices of its frames. */
export interface SheetRow { row: number; tiles: number[] }

/**
 * A character sheet's animations: each row of its grid one clip, running from the row's first cell to its last cell
 * with a picture (a row of 6 frames on an 8-wide sheet stops at 6; an empty cell between two pictures stays, a held
 * pause). A row with no picture makes no clip. `empty` is the grid's empty cells (emptyRects over its tile rects).
 */
export function sheetRows(columns: number, rows: number, empty: ReadonlySet<number>): SheetRow[] {
  const out: SheetRow[] = []
  for (let r = 0; r < rows; r++) {
    let last = -1
    for (let c = columns - 1; c >= 0; c--) if (!empty.has(r * columns + c)) { last = c; break }
    if (last < 0) continue
    out.push({ row: r, tiles: Array.from({ length: last + 1 }, (_, c) => r * columns + c) })
  }
  return out
}
