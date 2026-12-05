import { describe, it, expect } from 'vitest'
import { rectOverlapArea } from '../src/core/math'

describe('rectOverlapArea', () => {
  it('is the shared part of two rectangles', () => {
    expect(rectOverlapArea(0, 0, 10, 10, 5, 5, 10, 10)).toBe(25)
    expect(rectOverlapArea(0, 0, 10, 10, 2, 3, 4, 4)).toBe(16)
  })

  it('is zero for rectangles that only touch or are apart', () => {
    expect(rectOverlapArea(0, 0, 10, 10, 10, 0, 5, 5)).toBe(0)
    expect(rectOverlapArea(0, 0, 10, 10, 20, 20, 5, 5)).toBe(0)
  })
})
