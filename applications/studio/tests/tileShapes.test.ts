import { describe, it, expect } from 'vitest'
import * as MathUtils from 'cleo/core/math'
import {
  ALPHA_OUTLINE_MAX_POINTS, TILE_SHAPE_PRESETS, alphaHull, insertShapePoint, orientTileShape, removeShapePoint,
  snapTileShape, tileShapeFromAlpha, tileShapeHull, tileShapeIssue,
} from '../src/utils/tileShapes'
import type { Pixels, PixelRect } from '../src/utils/spriteSheets'

// A tile's collider outline: the presets, the checks the editor shows, the outline read from the tile's pixels, and
// the outline as a turned tile shows it.

const TURNS = [false, true].flatMap(rot90 => [false, true].flatMap(flipX => [false, true].map(flipY => ({ rot90, flipX, flipY }))))

/** Signed area of a flat polygon: positive when counter-clockwise. */
function area(points: readonly number[]): number {
  let a = 0
  for (let i = 0; i < points.length; i += 2) {
    const j = (i + 2) % points.length
    a += points[i] * points[j + 1] - points[j] * points[i + 1]
  }
  return a / 2
}

function sheet(width: number, height: number, paint: (x: number, y: number) => boolean): Pixels {
  const data = new Uint8ClampedArray(width * height * 4)
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if (paint(x, y)) data[(y * width + x) * 4 + 3] = 255
  return { width, height, data }
}

describe('the shape presets', () => {
  it('are convex, inside the tile and counter-clockwise', () => {
    for (const p of TILE_SHAPE_PRESETS) {
      expect(tileShapeIssue(p.points), p.id).toBeNull()
      expect(area(p.points), p.id).toBeGreaterThan(0)
    }
  })

  it('stay convex and inside the tile in every one of a cell’s eight turns', () => {
    for (const p of TILE_SHAPE_PRESETS) {
      for (const turn of TURNS) {
        const turned = orientTileShape(p.points, turn)
        expect(MathUtils.isConvexPolygon(turned), `${p.id} ${JSON.stringify(turn)}`).toBe(true)
        expect(turned.every(v => v >= 0 && v <= 1)).toBe(true)
        expect(Math.abs(area(turned))).toBeCloseTo(Math.abs(area(p.points)))
      }
    }
  })

  it('have distinct ids', () => {
    expect(new Set(TILE_SHAPE_PRESETS.map(p => p.id)).size).toBe(TILE_SHAPE_PRESETS.length)
  })
})

describe('tileShapeIssue', () => {
  it('asks for three corners, the tile’s square, and no fold', () => {
    expect(tileShapeIssue([0, 0, 1, 0])).toMatch(/three corners/)
    expect(tileShapeIssue([0, 0, 1.5, 0, 1, 1])).toMatch(/outside/)
    // An arrowhead: its notch folds inward.
    expect(tileShapeIssue([0, 0, 0.5, 0.3, 1, 0, 0.5, 1])).toMatch(/folds inward/)
  })

  it('has its hull as the outline bodies meet', () => {
    expect(area(tileShapeHull([0, 0, 0.5, 0.3, 1, 0, 0.5, 1]))).toBeCloseTo(0.5)
  })
})

describe('editing the outline', () => {
  it('puts points on the tile’s pixels and inside it', () => {
    expect(snapTileShape([0.26, 1.2, -0.1, 0.49], 4, 2)).toEqual([0.25, 1, 0, 0.5])
  })

  it('adds a corner halfway along an edge, the closing edge included', () => {
    const box = [0, 0, 1, 0, 1, 1, 0, 1]
    expect(insertShapePoint(box, 0)).toEqual([0, 0, 0.5, 0, 1, 0, 1, 1, 0, 1])
    expect(insertShapePoint(box, 3)).toEqual([0, 0, 1, 0, 1, 1, 0, 1, 0, 0.5])
  })

  it('takes a corner away, but never below three', () => {
    expect(removeShapePoint([0, 0, 1, 0, 1, 1, 0, 1], 1)).toEqual([0, 0, 1, 1, 0, 1])
    expect(removeShapePoint([0, 0, 1, 0, 1, 1], 1)).toEqual([0, 0, 1, 0, 1, 1])
  })
})

describe('an outline from the tile’s pixels', () => {
  it('hugs an opaque rectangle inside the tile', () => {
    // A 16 x 16 tile with a block from (4, 8) to (12, 16): the bottom half's middle.
    const img = sheet(16, 16, (x, y) => x >= 4 && x < 12 && y >= 8)
    const rect: PixelRect = [0, 0, 16, 16]
    expect(area(alphaHull(img, rect))).toBe(64)
    const shape = tileShapeFromAlpha(img, rect)!
    expect(tileShapeIssue(shape)).toBeNull()
    expect(area(shape)).toBeCloseTo(0.25)
    const xs = shape.filter((_, i) => i % 2 === 0), ys = shape.filter((_, i) => i % 2 === 1)
    expect([Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]).toEqual([0.25, 0.75, 0, 0.5])
  })

  it('reads the tile at its place on the atlas', () => {
    const img = sheet(32, 16, (x) => x >= 16)
    expect(area(tileShapeFromAlpha(img, [16, 0, 16, 16])!)).toBeCloseTo(1)
    expect(tileShapeFromAlpha(img, [0, 0, 16, 16])).toBeNull()
  })

  it('cuts a round picture down to a few corners and stays convex', () => {
    const img = sheet(32, 32, (x, y) => (x - 15.5) ** 2 + (y - 15.5) ** 2 < 14 ** 2)
    const shape = tileShapeFromAlpha(img, [0, 0, 32, 32])!
    expect(shape.length / 2).toBeLessThanOrEqual(ALPHA_OUTLINE_MAX_POINTS)
    expect(shape.length / 2).toBeGreaterThanOrEqual(4)
    expect(MathUtils.isConvexPolygon(shape)).toBe(true)
    expect(area(shape)).toBeGreaterThan(0.45)
  })
})
