import { describe, it, expect } from 'vitest'
import { mat4 } from 'gl-matrix'
import { colliderPointsFromSprite, outlineIntoNode, tileToSpriteLocal, uvPixelRect } from '../src/utils/spriteOutline'

// A Collider 2D's polygon read from a sprite's opaque pixels, in the collider's own frame.

/** A `w` x `h` image, opaque where `on(x, y)` (y down from the top). */
function image(w: number, h: number, on: (x: number, y: number) => boolean) {
  const data = new Uint8ClampedArray(w * h * 4)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (on(x, y)) data[(y * w + x) * 4 + 3] = 255
  return { width: w, height: h, data }
}

const pairs = (flat: readonly number[]) => {
  const out: [number, number][] = []
  for (let i = 0; i + 1 < flat.length; i += 2) out.push([flat[i], flat[i + 1]])
  return out
}
const bounds = (flat: readonly number[]) => {
  const p = pairs(flat)
  return [Math.min(...p.map(q => q[0])), Math.min(...p.map(q => q[1])), Math.max(...p.map(q => q[0])), Math.max(...p.map(q => q[1]))]
}
const area2 = (flat: readonly number[]) => {
  let a = 0
  const n = flat.length / 2
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n
    a += flat[i * 2] * flat[j * 2 + 1] - flat[j * 2] * flat[i * 2 + 1]
  }
  return a
}

describe('collider from sprite outline', () => {
  it('reads the pixel rect a uv rect covers', () => {
    // The second 16 px tile of a 64 x 32 atlas's top row: uv [0.25, 0.5, 0.5, 1].
    expect(uvPixelRect([0.25, 0.5, 0.5, 1], 64, 32)).toEqual([16, 0, 16, 16])
  })

  it('places a tile outline where the quad draws it: size, pivot and mirroring', () => {
    const square = [0, 0, 1, 0, 1, 1, 0, 1]
    // A 2 x 1 quad pivoted at its bottom middle: x -1..1, y 0..1.
    expect(bounds(tileToSpriteLocal(square, { size: [2, 1], pivot: [0.5, 0], flipX: false, flipY: false }))).toEqual([-1, 0, 1, 1])
    // A left-hand notch at x 0..0.25 lands on the right when mirrored.
    const notch = [0, 0, 0.25, 0, 0.25, 1, 0, 1]
    const plain = bounds(tileToSpriteLocal(notch, { size: [2, 1], pivot: [0.5, 0], flipX: false, flipY: false }))
    const flipped = bounds(tileToSpriteLocal(notch, { size: [2, 1], pivot: [0.5, 0], flipX: true, flipY: false }))
    expect(plain[0]).toBeCloseTo(-1)
    expect(flipped[2]).toBeCloseTo(1)
  })

  it('outlines the opaque part of a sprite in the collider beneath it', () => {
    // 16 x 16 tile, opaque in its bottom half: pixel rows 8..15.
    const img = image(16, 16, (_x, y) => y >= 8)
    const quad = { size: [1, 1] as const, pivot: [0.5, 0.5] as const, flipX: false, flipY: false }
    // The sprite at (10, 5); the collider is its parent at (10, 4): the sprite sits one unit above it.
    const sprite = mat4.fromTranslation(mat4.create(), [10, 5, 0])
    const collider = mat4.fromTranslation(mat4.create(), [10, 4, 0])
    const pts = colliderPointsFromSprite(img, [0, 0, 16, 16], quad, sprite, collider)!
    expect(pts).not.toBeNull()
    // The bottom half of a unit quad centred one unit up: x -0.5..0.5, y 0.5..1.
    const [x0, y0, x1, y1] = bounds(pts)
    expect([x0, y0, x1, y1].map(v => Math.round(v * 1000) / 1000)).toEqual([-0.5, 0.5, 0.5, 1])
    expect(area2(pts)).toBeGreaterThan(0)   // counter-clockwise
  })

  it('carries the outline through a turned and scaled collider', () => {
    const img = image(8, 8, () => true)
    const quad = { size: [2, 1] as const, pivot: [0.5, 0.5] as const, flipX: false, flipY: false }
    const sprite = mat4.create()
    // The collider turned 90 degrees and twice the size: the sprite's 2 x 1 box is a 0.5 x 1 box in its units.
    const collider = mat4.create()
    mat4.rotateZ(collider, collider, Math.PI / 2)
    mat4.scale(collider, collider, [2, 2, 1])
    const pts = colliderPointsFromSprite(img, [0, 0, 8, 8], quad, sprite, collider)!
    const [x0, y0, x1, y1] = bounds(pts)
    expect(x1 - x0).toBeCloseTo(0.25 * 2, 6)
    expect(y1 - y0).toBeCloseTo(0.5 * 2, 6)
    expect(area2(pts)).toBeGreaterThan(0)
  })

  it('gives nothing for an empty tile or a collider scaled to nothing', () => {
    const quad = { size: [1, 1] as const, pivot: [0.5, 0.5] as const, flipX: false, flipY: false }
    expect(colliderPointsFromSprite(image(4, 4, () => false), [0, 0, 4, 4], quad, mat4.create(), mat4.create())).toBeNull()
    const flat = mat4.fromScaling(mat4.create(), [0, 0, 1])
    expect(outlineIntoNode([0, 0, 1, 0, 1, 1], mat4.create(), flat)).toBeNull()
  })

  it('keeps a round sprite to a few corners', () => {
    const img = image(32, 32, (x, y) => (x - 15.5) ** 2 + (y - 15.5) ** 2 < 15 ** 2)
    const quad = { size: [2, 2] as const, pivot: [0.5, 0.5] as const, flipX: false, flipY: false }
    const pts = colliderPointsFromSprite(img, [0, 0, 32, 32], quad, mat4.create(), mat4.create())!
    expect(pts.length / 2).toBeLessThanOrEqual(10)
    expect(pts.length / 2).toBeGreaterThanOrEqual(6)
  })
})
