import { describe, expect, it } from 'vitest'
import { pinnedParentCount, scrollClearOfPins } from '../src/features/sceneInspector/sceneGraphLayout'

// The scene tree's pinned parents: a selected node's parents stay in view at the top of the list once their own rows
// have scrolled past, as sticky headers do, and the selected row is never left under them.

const H = 22

describe('the pinned parents of the selected node', () => {
  // Props at row 1, Furniture at row 2 (under Props), the selection at row 80, far down among Furniture's children.
  const chain = [1, 2]

  it('pins nothing while the parents are on screen', () => {
    expect(pinnedParentCount(chain, 0, H)).toBe(0)
    expect(pinnedParentCount(chain, H, H)).toBe(0)
  })

  it('pins a parent once its row has gone under the ones above it, outermost first', () => {
    // Furniture right under Props: it goes under the pinned Props as soon as Props pins.
    expect(pinnedParentCount(chain, H + 1, H)).toBe(2)
    expect(pinnedParentCount(chain, 60 * H, H)).toBe(2)
    // Furniture three rows lower (row 5): Props pins first, Furniture once its row reaches Props' pinned row.
    expect(pinnedParentCount([1, 5], H + 1, H)).toBe(1)
    expect(pinnedParentCount([1, 5], 4 * H, H)).toBe(1)
    expect(pinnedParentCount([1, 5], 4 * H + 1, H)).toBe(2)
  })

  it('pins only the first of a chain whose deeper parents are still on screen', () => {
    // A parent far down (row 40) under one near the top: the near one pins long before the far one.
    expect(pinnedParentCount([1, 40], 10 * H, H)).toBe(1)
    expect(pinnedParentCount([1, 40], 39 * H, H)).toBe(1)
    expect(pinnedParentCount([1, 40], 39 * H + 1, H)).toBe(2)
  })

  it('pins none past a parent with no row', () => {
    expect(pinnedParentCount([-1, 2], 50 * H, H)).toBe(0)
  })

  it('scrolls the selected row out from under the pinned parents', () => {
    // The selection (row 3) at the top of the list, under Props and Furniture: scrolled back until it shows.
    const top = scrollClearOfPins(3, chain, 3 * H, H)
    expect(3 * H).toBeGreaterThanOrEqual(top + pinnedParentCount(chain, top, H) * H)
    // Already in view below them: left where it is.
    expect(scrollClearOfPins(80, chain, 60 * H, H)).toBe(60 * H)
  })
})
