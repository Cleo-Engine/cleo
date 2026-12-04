import { describe, expect, it } from 'vitest'
import { movesGridMap, nudge2D, onGrid1, resolveSnap2D, snapPoint2D } from '../src/features/viewport/snap2D'
import type { GridSpacing2D } from '../src/utils/grid2D'

// What a move in the 2D view snaps to: the grid on screen (a tilemap's cells from its origin), else the world's unit
// grid; whole art pixels with pixel snap. And the arrow keys' nudge onto the same lines.

const spacing = (cell: [number, number], origin: [number, number]): GridSpacing2D => ({ cell, origin, fine: [1 / 16, 1 / 16], coarse: [cell[0] * 10, cell[1] * 10] })
const prefs = { gridSnap2D: false, pixelSnap2D: true }

describe('resolveSnap2D', () => {
  it("keeps to the map's cells from the map's origin, an art pixel as the fine step", () => {
    const s = resolveSnap2D(spacing([2, 1.5], [3.25, -1]), 16, prefs)
    expect(s.cell).toEqual([2, 1.5])
    expect(s.origin).toEqual([3.25, -1])
    expect(s.pixel).toBeCloseTo(1 / 16, 12)
    expect(s.gridAlways).toBe(false)
    expect(s.pixelAlways).toBe(true)
  })

  it("falls back on the world's unit grid with no map", () => {
    const s = resolveSnap2D(null, 32, { gridSnap2D: true, pixelSnap2D: false })
    expect(s.cell).toEqual([1, 1])
    expect(s.origin).toEqual([0, 0])
    expect(s.pixel).toBeCloseTo(1 / 32, 12)
    expect(s.gridAlways).toBe(true)
    expect(s.pixelAlways).toBe(false)
  })

  it("moves the map itself on the world's grid of its cells: its own lines travel with it", () => {
    const s = resolveSnap2D(spacing([2, 2], [0.5, 0.5]), 16, prefs, true)
    expect(s.cell).toEqual([2, 2])
    expect(s.origin).toEqual([0, 0])
  })

  it('has no pixel step without pixels per unit', () => {
    expect(resolveSnap2D(null, 0, prefs).pixel).toBe(0)
  })
})

describe('movesGridMap', () => {
  const root = { parent: null }
  const group = { parent: root }
  const map = { parent: group }
  const sibling = { parent: group }
  it('is true for the map and for anything the map is under', () => {
    expect(movesGridMap(map, [map])).toBe(true)
    expect(movesGridMap(map, [group])).toBe(true)
    expect(movesGridMap(map, [sibling, root])).toBe(true)
  })
  it('is false for anything else, and with no map', () => {
    expect(movesGridMap(map, [sibling])).toBe(false)
    expect(movesGridMap(null, [map])).toBe(false)
  })
})

describe('nudge2D', () => {
  const snap = resolveSnap2D(spacing([1, 1], [0, 0]), 16, prefs)
  const px = 1 / 16

  it('moves one art pixel a press, one cell with Shift', () => {
    const [x] = nudge2D([0, 0], [1, 0], snap, false)
    expect(x).toBeCloseTo(px, 12)
    const [, y] = nudge2D([0, 0], [0, -1], snap, true)
    expect(y).toBeCloseTo(-1, 12)
  })

  it('lands a node between lines on the next one in the direction of travel first', () => {
    const [x] = nudge2D([0.3, 0], [1, 0], snap, true)
    expect(x).toBeCloseTo(1, 12)
    const [x2] = nudge2D([0.3, 0], [-1, 0], snap, true)
    expect(x2).toBeCloseTo(0, 12)
    const [x3] = nudge2D([5.03 * px, 0], [1, 0], snap, false)
    expect(x3 / px).toBeCloseTo(6, 9)
  })

  it('takes float noise on a line as being on it', () => {
    const [x] = nudge2D([3 + 1e-9, 0], [1, 0], snap, true)
    expect(x).toBeCloseTo(4, 12)
  })

  it('leaves the other axis where it was', () => {
    const [x, y] = nudge2D([0.31, 0.77], [0, 1], snap, false)
    expect(x).toBe(0.31)
    expect(y / px).toBeCloseTo(Math.floor(0.77 / px) + 1, 9)
  })

  it("keeps to a map's cells from its origin", () => {
    const map = resolveSnap2D(spacing([2, 2], [0.5, 0.5]), 16, prefs)
    expect(nudge2D([0.5, 0.5], [1, 1], map, true)).toEqual([2.5, 2.5])
  })
})

describe('onGrid1', () => {
  it('rounds onto the lines through the origin, and leaves a value alone with no step', () => {
    expect(onGrid1(2.4, 1, 0.5)).toBeCloseTo(2.5, 12)
    expect(onGrid1(2.4, 0, 0.5)).toBe(2.4)
  })
})

describe('snapPoint2D', () => {
  const at: [number, number] = [1.03, 0.51]
  it('lands on whole art pixels with pixel snap on', () => {
    const s = resolveSnap2D(null, 16, { gridSnap2D: false, pixelSnap2D: true })
    const [x, y] = snapPoint2D(at, s)
    expect(x * 16).toBeCloseTo(16, 9)
    expect(y * 16).toBeCloseTo(8, 9)
  })
  it('lands on cells with grid snap on, or with Alt', () => {
    const on = resolveSnap2D(spacing([2, 2], [0.5, 0.5]), 16, { gridSnap2D: true, pixelSnap2D: true })
    expect(snapPoint2D(at, on)).toEqual([0.5, 0.5])
    const alt = resolveSnap2D(null, 16, { gridSnap2D: false, pixelSnap2D: false })
    expect(snapPoint2D([1.6, -0.4], alt, true)).toEqual([2, 0])
  })
  it('leaves the point alone with both off', () => {
    const off = resolveSnap2D(null, 16, { gridSnap2D: false, pixelSnap2D: false })
    expect(snapPoint2D(at, off)).toEqual(at)
  })
})
