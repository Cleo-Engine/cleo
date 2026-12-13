import { describe, expect, it } from 'vitest'
import { guessGrid, type Pixels } from '../src/utils/gridGuess'

// An imported image's grid read from its pixels: a tileset's tiles, a sprite sheet's frames, or one sprite.

function image(width: number, height: number, drawn: (x: number, y: number) => boolean): Pixels {
  const data = new Uint8ClampedArray(width * height * 4)
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = (y * width + x) * 4
    data[i] = 200; data[i + 1] = 120; data[i + 2] = 60
    data[i + 3] = drawn(x, y) ? 255 : 0
  }
  return { width, height, data }
}

/** A deterministic scatter: whether cell (c, r) of a sparse atlas holds a tile. */
const holds = (c: number, r: number) => ((c * 7 + r * 13 + c * r) % 5) < 2

describe('guessGrid', () => {
  it('reads a sparse 16 px tileset as 16 px tiles, tiles touching their neighbours included', () => {
    const g = guessGrid(image(256, 128, (x, y) => holds(Math.floor(x / 16), Math.floor(y / 16))))
    expect(g).toMatchObject({ kind: 'tiles', tileWidth: 16, tileHeight: 16, columns: 16, rows: 8 })
  })

  it('reads tiles with a hole in them (a window, a ring) by their outer edges', () => {
    const g = guessGrid(image(128, 64, (x, y) => {
      const c = Math.floor(x / 32), r = Math.floor(y / 32), lx = x % 32, ly = y % 32
      if (!holds(c, r + 1)) return false
      return !(lx >= 8 && lx < 24 && ly >= 8 && ly < 24 && c % 2 === 0)
    }))
    expect(g).toMatchObject({ kind: 'tiles', tileWidth: 32, tileHeight: 32 })
  })

  it('reads a 1350 x 135 strip of characters as ten 135 px frames', () => {
    // Each frame's figure stands in the middle of its cell, a different pose (width) in each.
    const g = guessGrid(image(1350, 135, (x, y) => {
      const f = Math.floor(x / 135), lx = x % 135
      const half = 18 + (f * 5) % 22
      return lx >= 67 - half && lx < 67 + half && y >= 30 && y < 128
    }))
    expect(g).toMatchObject({ kind: 'frames', tileWidth: 135, tileHeight: 135, columns: 10, rows: 1 })
  })

  it('reads a grid of frames, a sword tip touching a cell line included', () => {
    const g = guessGrid(image(192, 96, (x, y) => {
      const lx = x % 48, ly = y % 48
      const body = lx >= 14 && lx < 34 && ly >= 6 && ly < 46
      const tip = Math.floor(x / 48) === 1 && Math.floor(y / 48) === 0 && ly === 20 && lx >= 34
      return body || tip
    }))
    expect(g).toMatchObject({ kind: 'frames', tileWidth: 48, tileHeight: 48, columns: 4, rows: 2 })
  })

  it('reads a lone 37 x 53 sprite as one sprite', () => {
    const g = guessGrid(image(37, 53, (x, y) => (x - 18) ** 2 / 300 + (y - 26) ** 2 / 600 < 1))
    expect(g).toEqual({ kind: 'single', tileWidth: 37, tileHeight: 53, columns: 1, rows: 1 })
  })

  it('reads a 64 x 64 character with no gaps as one sprite, not a grid of its parts', () => {
    const g = guessGrid(image(64, 64, (x, y) => (x - 32) ** 2 + (y - 32) ** 2 < 26 ** 2))
    expect(g.kind).toBe('single')
  })

  it('reads an image with no transparency as one picture', () => {
    expect(guessGrid(image(300, 200, () => true)).kind).toBe('single')
  })
})
