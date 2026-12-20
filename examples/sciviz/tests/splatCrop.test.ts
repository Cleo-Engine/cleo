// The Gaussian Splats panel crops a capture to where its splats are dense, so the view frames the subject and not the
// sky and floaters hundreds of metres round it. The box comes from the capture's tree alone (its leaves' boxes and
// counts), so it is tested on a tree made here.

import { describe, it, expect } from 'vitest'
import type { SplatsHeader } from 'cleo'
import { denseCore } from '@/Gaussian Splats/Scripts/Splat Panel'

/** A header whose leaves are boxes of `size` round each centre, holding `count` splats each. */
function capture(leaves: { at: [number, number, number]; count: number; size?: number }[]): SplatsHeader {
  const bounds: number[] = [], parent: number[] = [-1], cell: number[] = [0.5], partCounts: number[] = [0]
  bounds.push(-300, -300, -300, 300, 300, 300)
  for (const { at, count, size = 0.2 } of leaves) {
    parent.push(0)
    cell.push(0)
    partCounts.push(count)
    bounds.push(at[0] - size, at[1] - size, at[2] - size, at[0] + size, at[1] + size, at[2] + size)
  }
  return { nodes: { parent, cell, bounds }, partCounts } as unknown as SplatsHeader
}

describe('a capture cropped to its dense middle', () => {
  it('holds where most splats are, not the floaters far round it', () => {
    const leaves = [
      ...Array.from({ length: 40 }, (_, i) => ({ at: [12 + (i % 5) * 0.5, -1 + Math.floor(i / 5) * 0.1, -2 + (i % 3) * 0.4] as [number, number, number], count: 20_000 })),
      { at: [-280, 200, 240] as [number, number, number], count: 3_000 },
      { at: [250, -230, -200] as [number, number, number], count: 3_000 },
    ]
    const box = denseCore(capture(leaves))!
    expect(box.min[0]).toBeGreaterThan(10)
    expect(box.max[0]).toBeLessThan(16)
    expect(box.max[1] - box.min[1]).toBeLessThan(3)
    expect(box.max[2] - box.min[2]).toBeLessThan(3)
  })

  it('has none for a capture with no splats in its leaves', () => {
    expect(denseCore(capture([{ at: [0, 0, 0], count: 0 }]))).toBeNull()
  })
})
