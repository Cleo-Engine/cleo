import { describe, it, expect } from 'vitest'
import { detectIslands, emptyRects, readingOrder, sheetRows, type Pixels, type PixelRect } from '../src/utils/spriteSheets'

// Reading a sheet's pixels: the separate pictures on it (regions for a sheet not on a grid) and the empty cells of a
// grid (what Hide empty covers).

/** A transparent sheet with the given rectangles painted opaque. */
function sheet(width: number, height: number, ...rects: PixelRect[]): Pixels {
  const data = new Uint8ClampedArray(width * height * 4)
  for (const [x, y, w, h] of rects) {
    for (let py = y; py < y + h; py++) for (let px = x; px < x + w; px++) data[(py * width + px) * 4 + 3] = 255
  }
  return { width, height, data }
}

describe('detectIslands', () => {
  it('boxes each picture, in reading order', () => {
    const img = sheet(32, 32, [20, 2, 6, 5], [2, 3, 8, 8], [4, 20, 10, 4])
    expect(detectIslands(img)).toEqual([[2, 3, 8, 8], [20, 2, 6, 5], [4, 20, 10, 4]])
  })

  it('reads pixels touching at a corner as one picture', () => {
    const img = sheet(16, 16, [2, 2, 3, 3], [5, 5, 3, 3])
    expect(detectIslands(img)).toEqual([[2, 2, 6, 6]])
  })

  it('joins pictures closer than the gap: a sword apart from its hilt', () => {
    const img = sheet(32, 16, [2, 2, 4, 10], [8, 2, 4, 10])
    expect(detectIslands(img)).toHaveLength(2)
    expect(detectIslands(img, { gap: 2 })).toEqual([[2, 2, 10, 10]])
  })

  it('leaves out dust under the minimum, and faint pixels under the alpha floor', () => {
    const img = sheet(16, 16, [1, 1, 4, 4], [10, 10, 1, 1])
    expect(detectIslands(img)).toEqual([[1, 1, 4, 4]])
    const faint = sheet(8, 8, [1, 1, 4, 4])
    for (let i = 3; i < faint.data.length; i += 4) if (faint.data[i]) faint.data[i] = 5
    expect(detectIslands(faint)).toEqual([])
    expect(detectIslands(faint, { alphaMin: 0 })).toEqual([[1, 1, 4, 4]])
  })

  it('finds nothing on an empty or zero-sized sheet', () => {
    expect(detectIslands(sheet(8, 8))).toEqual([])
    expect(detectIslands({ width: 0, height: 0, data: new Uint8ClampedArray(0) })).toEqual([])
  })
})

describe('readingOrder', () => {
  it('groups boxes into rows by overlapping height, each left to right', () => {
    const rects: PixelRect[] = [[30, 0, 5, 10], [0, 4, 5, 10], [10, 30, 5, 5], [0, 30, 5, 5]]
    expect(readingOrder(rects)).toEqual([[0, 4, 5, 10], [30, 0, 5, 10], [0, 30, 5, 5], [10, 30, 5, 5]])
  })
})

describe('emptyRects', () => {
  it('names the cells with not one visible pixel', () => {
    const img = sheet(16, 8, [9, 2, 1, 1])
    const cells: PixelRect[] = [[0, 0, 8, 8], [8, 0, 8, 8]]
    expect([...emptyRects(img, cells)]).toEqual([0])
  })

  it('reads a cell hanging off the image by the part inside it', () => {
    const img = sheet(8, 8, [7, 7, 1, 1])
    expect([...emptyRects(img, [[4, 4, 8, 8], [-4, -4, 8, 8]])]).toEqual([1])
  })
})

describe('sheetRows', () => {
  it('reads a character sheet as one clip a row, each as long as its pictures run', () => {
    // A NightBorne-shaped sheet: 23 columns of 8 px cells, 5 rows holding 9, 6, 12, 5 and 23 frames.
    const counts = [9, 6, 12, 5, 23]
    const cols = 23, cell = 8
    const rects: PixelRect[] = []
    for (let r = 0; r < counts.length; r++) for (let c = 0; c < cols; c++) rects.push([c * cell, r * cell, cell, cell])
    const img = sheet(cols * cell, counts.length * cell, ...counts.flatMap((n, r) =>
      Array.from({ length: n }, (_, c): PixelRect => [c * cell + 2, r * cell + 2, 4, 4])))
    const rows = sheetRows(cols, counts.length, emptyRects(img, rects))
    expect(rows.map(r => r.tiles.length)).toEqual(counts)
    expect(rows[1].tiles[0]).toBe(23)
  })

  it('keeps a blank frame between two pictures, and makes no clip of an empty row', () => {
    const rows = sheetRows(4, 3, new Set([1, 3, 4, 5, 6, 7, 11]))
    expect(rows).toEqual([{ row: 0, tiles: [0, 1, 2] }, { row: 2, tiles: [8, 9, 10] }])
  })
})
