import { describe, expect, it } from 'vitest'
import { meanLinear } from '../src/features/gi/bakePalette'

// A lighting bake colours what its rays meet by each material's MEAN colour: its texture's texels decoded from sRGB
// and averaged (features/gi/bakePalette.ts).
describe('the bake palette', () => {
  it('averages a texture in linear light, not in its sRGB bytes', () => {
    // Half black, half white: linear mean 0.5, not the 0.21 of averaging the bytes first (128 decoded).
    const data = new Uint8Array([0, 0, 0, 255, 255, 255, 255, 255])
    expect(meanLinear(data)).toEqual([0.5, 0.5, 0.5])
    const grey = meanLinear(new Uint8Array([128, 64, 255, 255]))!
    expect(grey[0]).toBeCloseTo(Math.pow(128 / 255, 2.2), 6)
    expect(grey[2]).toBe(1)
    expect(meanLinear(new Uint8Array(0))).toBeNull()
  })
})
