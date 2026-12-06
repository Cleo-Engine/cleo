import { describe, expect, it } from 'vitest'
import { mat4 } from 'gl-matrix'
import { quadLocalHit, quadTexel } from '../src/utils/spriteAlphaPick'

// A click on a sprite picks it only where its image is drawn: where the ray meets the quad, and which image pixel
// shows there (the tile's rect, mirrored as the sprite is).

const inverse = (m: mat4) => mat4.invert(mat4.create(), m)!

describe('quadLocalHit', () => {
  it("finds the point on a quad moved, sized and turned, in the quad's own units", () => {
    // A 2 x 4 quad at (10, 5, -3), turned a quarter about Z.
    const quad = mat4.create()
    mat4.translate(quad, quad, [10, 5, -3])
    mat4.rotateZ(quad, quad, Math.PI / 2)
    mat4.scale(quad, quad, [2, 4, 1])
    // Straight down -Z at the world point (10 - 1, 5 + 0.5): local x = 0.5 / 2, local y = 1 / 4.
    const hit = quadLocalHit(inverse(quad), [9, 5.5, 20], [0, 0, -1])!
    expect(hit[0]).toBeCloseTo(0.25, 6)
    expect(hit[1]).toBeCloseTo(0.25, 6)
  })

  it('misses off the quad, and along it', () => {
    const quad = mat4.fromScaling(mat4.create(), [1, 1, 1])
    expect(quadLocalHit(inverse(quad), [0.6, 0, 5], [0, 0, -1])).toBeNull()
    expect(quadLocalHit(inverse(quad), [0, 0, 5], [1, 0, 0])).toBeNull()
  })
})

describe('quadTexel', () => {
  // Tile 1 of a 2 x 1 atlas of 16 px tiles (32 x 16 image): x 16..32, the whole height; V runs up.
  const uv = [0.5, 0, 1, 1]

  it("maps the quad's corners onto the tile's pixels, top row first", () => {
    expect(quadTexel(uv, [-0.5, 0.5], false, false, 32, 16)).toEqual([16, 0])
    expect(quadTexel(uv, [0.49, -0.49], false, false, 32, 16)).toEqual([31, 15])
    expect(quadTexel(uv, [0, 0], false, false, 32, 16)).toEqual([24, 8])
  })

  it('mirrors with the sprite', () => {
    expect(quadTexel(uv, [-0.49, 0.49], true, false, 32, 16)).toEqual([31, 0])
    expect(quadTexel(uv, [-0.49, 0.49], false, true, 32, 16)).toEqual([16, 15])
  })

  it('stays inside the image at the far edges', () => {
    expect(quadTexel([0, 0, 1, 1], [0.5, -0.5], false, false, 8, 8)).toEqual([7, 7])
  })
})
