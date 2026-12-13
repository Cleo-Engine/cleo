import { describe, it, expect } from 'vitest'
import type { SpriteAnimationSet } from 'cleo'
import {
  isIdentityRemap, remapAnimationSet, remapIndex, remapSummary, remapTilesetMeta, sameSlicing, sliceRemap, tileRects,
  type Slicing, type TileIndexed,
} from '../src/utils/sliceRemap'

// Re-slicing a tileset renumbers its tiles; where each old tile went follows from the two slicings alone (the same
// rectangle, else the same top-left corner), and the tileset's own metadata moves with it.

const grid = (tile: number, cols: number, rows: number, extra: Partial<Slicing> = {}): Slicing => ({
  imageWidth: tile * cols, imageHeight: tile * rows, tileWidth: tile, tileHeight: tile, columns: cols, rows, ...extra,
})

describe('the rectangles a slicing cuts', () => {
  it('runs row by row from the top-left, past the margin and the spacing', () => {
    expect(tileRects(grid(8, 2, 2, { margin: 1, spacing: 2 }))).toEqual([[1, 1, 8, 8], [11, 1, 8, 8], [1, 11, 8, 8], [11, 11, 8, 8]])
  })

  it('takes regions as they are listed', () => {
    expect(tileRects(grid(16, 4, 1, { regions: [[5, 0, 10, 12], [0, 0, 4, 4]] }))).toEqual([[5, 0, 10, 12], [0, 0, 4, 4]])
  })

  it('tells two slicings that cut the same rectangles apart from two that do not', () => {
    expect(sameSlicing(grid(16, 4, 4), grid(16, 4, 4))).toBe(true)
    expect(sameSlicing(grid(16, 4, 4), grid(16, 4, 4, { regions: tileRects(grid(16, 4, 4)) }))).toBe(true)
    expect(sameSlicing(grid(16, 4, 4), grid(8, 8, 8))).toBe(false)
  })
})

describe('sliceRemap', () => {
  it('leaves every tile where it was when the cut is the same', () => {
    const remap = sliceRemap(grid(16, 4, 4), grid(16, 4, 4))
    expect(isIdentityRemap(remap, 16)).toBe(true)
    expect(remapSummary(remap)).toEqual({ kept: 16, moved: 0, dropped: 0 })
  })

  it('follows a tile to its new number when the atlas gets wider', () => {
    // 2 columns -> 4 columns over a wider image: tile 2 (row 1, col 0) is now 4.
    const remap = sliceRemap(grid(16, 2, 2), { ...grid(16, 4, 2) })
    expect(Array.from(remap)).toEqual([0, 1, 4, 5])
  })

  it('keeps a tile grown or shrunk in place by its corner, and drops one whose corner is gone', () => {
    // 16 px -> 32 px on a 64 x 64 image: tile 0 keeps its corner (0), tile 2 (32, 0) becomes 1, tile 1 (16, 0) is gone.
    const remap = sliceRemap(grid(16, 4, 4), grid(32, 2, 2, { imageWidth: 64, imageHeight: 64 }))
    expect(remap[0]).toBe(0)
    expect(remap[2]).toBe(1)
    expect(remap[1]).toBe(-1)
    expect(remap[8]).toBe(2)
    expect(remapSummary(remap)).toEqual({ kept: 1, moved: 3, dropped: 12 })
  })

  it('maps a grid onto regions cut around the same pictures', () => {
    const regions: [number, number, number, number][] = [[16, 0, 16, 16], [0, 0, 16, 16]]
    const remap = sliceRemap(grid(16, 2, 1), grid(16, 2, 1, { regions }))
    expect(Array.from(remap)).toEqual([1, 0])
  })

  it('keeps the number of a region dragged to a new place, by overlap or by its place in the list', () => {
    const before = grid(64, 1, 1, { regions: [[0, 0, 8, 8], [20, 0, 8, 8], [40, 0, 8, 8]] })
    // Region 1 nudged right, overlapping where it was: still 1, and its neighbours keep theirs.
    expect(Array.from(sliceRemap(before, grid(64, 1, 1, { regions: [[0, 0, 8, 8], [24, 2, 8, 8], [40, 0, 8, 8]] })))).toEqual([0, 1, 2])
    // Dragged clear of where it was, in a cut of as many regions: still 1.
    expect(Array.from(sliceRemap(before, grid(64, 1, 1, { regions: [[0, 0, 8, 8], [20, 40, 8, 8], [40, 0, 8, 8]] })))).toEqual([0, 1, 2])
    // A region deleted: the later ones move down, and the deleted one's number is nobody's.
    expect(Array.from(sliceRemap(before, grid(64, 1, 1, { regions: [[0, 0, 8, 8], [40, 0, 8, 8]] })))).toEqual([0, -1, 1])
  })

  it('never takes a region another tile already went to', () => {
    // Two pictures detected as one: the one sharing its corner takes it; the other overlaps only what is taken.
    const before = grid(64, 1, 1, { regions: [[0, 0, 8, 8], [10, 0, 8, 8]] })
    expect(Array.from(sliceRemap(before, grid(64, 1, 1, { regions: [[0, 0, 18, 8]] })))).toEqual([0, -1])
  })

  it('reads an index past the remap, or not a whole number, as gone', () => {
    const remap = sliceRemap(grid(16, 2, 1), grid(16, 2, 1))
    expect(remapIndex(remap, 5)).toBe(-1)
    expect(remapIndex(remap, -1)).toBe(-1)
    expect(remapIndex(remap, 0.5)).toBe(-1)
  })
})

describe('remapTilesetMeta', () => {
  const asset: TileIndexed = {
    tiles: {
      1: { solid: true },
      2: { animation: { frames: [2, 3, 1], fps: 8 } },
      3: { terrain: { id: 1, mask: 5 } },
    },
    terrains: [{ id: 1, name: 'Grass', kind: 'edge', tiles: { 5: [3], 6: [1] } }],
    variantSets: [{ id: 1, name: 'Flowers', tiles: [{ index: 1, weight: 1 }, { index: 2, weight: 2 }] }],
  }

  it('moves every record, rule, variant and frame to the tiles’ new numbers', () => {
    // 0 -> 0, 1 -> 3, 2 -> 1, 3 -> 2
    const out = remapTilesetMeta(asset, [0, 3, 1, 2])
    expect(out.tiles).toEqual({
      3: { solid: true },
      1: { animation: { frames: [1, 2, 3], fps: 8 } },
      2: { terrain: { id: 1, mask: 5 } },
    })
    expect(out.terrains[0].tiles).toEqual({ 5: [2], 6: [3] })
    expect(out.variantSets[0].tiles).toEqual([{ index: 3, weight: 1 }, { index: 1, weight: 2 }])
  })

  it('drops what belonged to a tile that is gone, and the frames that showed it', () => {
    const out = remapTilesetMeta(asset, [0, -1, 1, 2])
    expect(out.tiles[1]).toEqual({ animation: { frames: [1, 2], fps: 8 } })
    expect(Object.values(out.tiles).some(m => m.solid)).toBe(false)
    expect(out.terrains[0].tiles).toEqual({ 5: [2] })
    expect(out.variantSets[0].tiles).toEqual([{ index: 1, weight: 2 }])
  })
})

describe('remapAnimationSet', () => {
  const set = {
    clips: [{ name: 'run', fps: 10, loop: true, frames: [{ tile: 0 }, { tile: 1, duration: 2 }, { tile: 2 }] }],
  } as unknown as SpriteAnimationSet

  it('moves the frames and keeps their timing', () => {
    const out = remapAnimationSet(set, [3, 4, 5])!
    expect(out.clips[0].frames).toEqual([{ tile: 3 }, { tile: 4, duration: 2 }, { tile: 5 }])
  })

  it('keeps a frame whose tile is gone in its place, on tile 0', () => {
    const out = remapAnimationSet(set, [0, -1, 2])!
    expect(out.clips[0].frames.map(f => f.tile)).toEqual([0, 0, 2])
  })

  it('says nothing changed for a remap that keeps every frame', () => {
    expect(remapAnimationSet(set, [0, 1, 2])).toBeNull()
  })
})
