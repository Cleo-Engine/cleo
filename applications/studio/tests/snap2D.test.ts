import { describe, expect, it } from 'vitest'
import { cellLanding, landingFor, movesGridMap, nudge2D, onGrid1, rectSnapGrid, resolveSnap2D, snapPoint2D, type LandingLook } from '../src/features/viewport/snap2D'
import type { GridSpacing2D } from '../src/utils/grid2D'
import { cellSnapFor, mapCellAt, mapCellCentre } from '../src/utils/gridCells2D'

// What a move in the 2D view snaps to: the grid on screen (a tilemap's cells from its origin), else the world's unit
// grid; whole art pixels with pixel snap. A node lands IN a cell (what it shows fills its cells, or it sits on a cell's
// middle), a rect's edge on a line. And the arrow keys' nudge from cell to cell.

const rect = (x0: number, y0: number, x1: number, y1: number) => ({ min: [x0, y0] as [number, number], max: [x1, y1] as [number, number] })

const spacing = (cell: [number, number], origin: [number, number], kind: GridSpacing2D['kind'] = 'orthogonal'): GridSpacing2D =>
  ({ cell, origin, fine: [1 / 16, 1 / 16], coarse: [cell[0] * 10, cell[1] * 10], kind })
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

  it("moves the map itself on the world's grid of its cells, on the lines: its own lines travel with it", () => {
    const s = resolveSnap2D(spacing([2, 2], [0.5, 0.5]), 16, prefs, true, { rect: rect(0, 0, 3, 3), at: [1.5, 1.5] })
    expect(s.cell).toEqual([2, 2])
    expect(s.origin).toEqual([0, 0])
    expect(s.landing).toEqual([0, 0])
  })

  it('lands anything else in the cells: on their middles, or with what it shows filling them', () => {
    expect(resolveSnap2D(spacing([2, 1], [0, 0]), 16, prefs).landing).toEqual([1, 0.5])
    expect(resolveSnap2D(spacing([1, 1], [0, 0]), 16, prefs, false, { rect: rect(3.5, 2, 4.5, 3), at: [4, 2] }).landing).toEqual([0.5, 0])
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
    const [, y] = nudge2D([0.5, 0.5], [0, -1], snap, true)
    expect(y).toBeCloseTo(-0.5, 12)
  })

  it('lands a node off the step\'s points on the next one in the direction of travel first', () => {
    const [x] = nudge2D([0.3, 0], [1, 0], snap, true)
    expect(x).toBeCloseTo(0.5, 12)
    const [x2] = nudge2D([0.3, 0], [-1, 0], snap, true)
    expect(x2).toBeCloseTo(-0.5, 12)
    const [x3] = nudge2D([5.03 * px, 0], [1, 0], snap, false)
    expect(x3 / px).toBeCloseTo(6, 9)
  })

  it('takes float noise on a point as being on it', () => {
    const [x] = nudge2D([3.5 + 1e-9, 0], [1, 0], snap, true)
    expect(x).toBeCloseTo(4.5, 12)
  })

  it('leaves the other axis where it was', () => {
    const [x, y] = nudge2D([0.31, 0.77], [0, 1], snap, false)
    expect(x).toBe(0.31)
    expect(y / px).toBeCloseTo(Math.floor(0.77 / px) + 1, 9)
  })

  it("keeps to a map's cells from its origin, landing in them", () => {
    const map = resolveSnap2D(spacing([2, 2], [0.5, 0.5]), 16, prefs)
    expect(nudge2D([1.5, 1.5], [1, 1], map, true)).toEqual([3.5, 3.5])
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
  it("lands on a cell's middle with grid snap on, or with Alt", () => {
    const on = resolveSnap2D(spacing([2, 2], [0.5, 0.5]), 16, { gridSnap2D: true, pixelSnap2D: true })
    expect(snapPoint2D(at, on)).toEqual([1.5, 1.5])
    const alt = resolveSnap2D(null, 16, { gridSnap2D: false, pixelSnap2D: false })
    expect(snapPoint2D([1.6, -0.4], alt, true)).toEqual([1.5, -0.5])
  })
  it('lands on whole art pixels from the lines, not the cells\' middles, with only pixel snap on', () => {
    const s = resolveSnap2D(spacing([1, 1], [0, 0]), 10, { gridSnap2D: false, pixelSnap2D: true })
    const [x] = snapPoint2D([0.33, 0], s)
    expect(x).toBeCloseTo(0.3, 12)
  })
  it('leaves the point alone with both off', () => {
    const off = resolveSnap2D(null, 16, { gridSnap2D: false, pixelSnap2D: false })
    expect(snapPoint2D(at, off)).toEqual(at)
  })
})

describe('cellLanding', () => {
  const unit: [number, number] = [1, 1]
  it("puts a node with nothing to show on a cell's middle", () => {
    expect(cellLanding([2, 1], null)).toEqual([1, 0.5])
    expect(cellLanding(unit, { rect: null, at: [0.3, 0.3] })).toEqual([0.5, 0.5])
  })
  it('fills the cells with a rect a whole number of cells across, whatever the pivot', () => {
    // A one-tile sprite pivoting at its feet: its feet on the cell's floor, in the middle across.
    expect(cellLanding(unit, { rect: rect(3.5, 2, 4.5, 3), at: [4, 2] })).toEqual([0.5, 0])
    // Two cells wide, centred: on a line across, so its edges are on the lines.
    expect(cellLanding(unit, { rect: rect(1, 0.5, 3, 1.5), at: [2, 1] })).toEqual([0, 0.5])
    // A 16 px tile on 16 px cells, its pivot off-centre.
    const [x, y] = cellLanding([2, 2], { rect: rect(0.2, 0.4, 2.2, 2.4), at: [1.1, 0.9] })
    expect(x).toBeCloseTo(0.9, 12)
    expect(y).toBeCloseTo(0.5, 12)
  })
  it('centres any other rect in its cell', () => {
    const [x, y] = cellLanding(unit, { rect: rect(0.7, 3, 1.3, 4.4), at: [1, 3] })
    expect(x).toBeCloseTo(0.5, 12)
    expect(y).toBeCloseTo(0.8, 12)
  })
  it('lands a snapped node with its rect in the cells', () => {
    const s = resolveSnap2D(spacing([1, 1], [0, 0]), 16, { gridSnap2D: true, pixelSnap2D: false }, false,
      { rect: rect(3.5, 2, 4.5, 3), at: [4, 2] })
    // Dropped near (6.8, 4.3): the torch fills the cell from x 6 to 7, y 4 to 5.
    expect(snapPoint2D([6.8, 4.3], s)).toEqual([6.5, 4])
  })
  it("leaves a rect's dragged edges on the lines", () => {
    const s = resolveSnap2D(spacing([1, 1], [0.25, 0]), 16, { gridSnap2D: true, pixelSnap2D: false })
    expect(rectSnapGrid(s)).toEqual({ step: [1, 1], origin: [0.25, 0] })
  })
})

describe('landingFor', () => {
  interface T { kind: string; at: [number, number]; rect?: ReturnType<typeof rect>; children: T[] }
  const look: LandingLook<T> = {
    rect: n => n.rect ?? null,
    onLines: n => n.kind === 'tilemap' || n.kind === 'parallaxLayer' || n.kind === 'camera2D',
    children: n => n.children,
    at: n => n.at,
  }
  const torch = (x: number): T => ({ kind: 'sprite', at: [x, 2], rect: rect(x - 0.5, 2, x + 0.5, 4), children: [] })

  it('lands a group by the rect round what its nodes show, so they keep their places in their cells', () => {
    const group: T = { kind: 'node', at: [0, 0], children: [torch(3.5), torch(11.5)] }
    const moving = landingFor(group, look)
    expect(moving).toEqual({ rect: rect(3, 2, 12, 4), at: [0, 0] })
    // Nine cells across, from a line: the group's origin lands on a line, every torch still fills its cell.
    const s = resolveSnap2D(spacing([1, 1], [0, 0]), 16, { gridSnap2D: true, pixelSnap2D: false }, false, moving)
    expect(snapPoint2D([0.3, 0.2], s)).toEqual([0, 0])
  })

  it('keeps anything placed by its origin on the lines: a tilemap, a parallax layer, a camera, or a group holding one', () => {
    for (const kind of ['tilemap', 'parallaxLayer', 'camera2D']) expect(landingFor({ kind, at: [0, 0], children: [] }, look)).toBe('lines')
    const backdrop: T = { kind: 'node', at: [0, 0], children: [{ kind: 'parallaxLayer', at: [18, 9.7], rect: rect(5, -2, 31, 22), children: [] }] }
    expect(landingFor(backdrop, look)).toBe('lines')
    const s = resolveSnap2D(spacing([1, 1], [0, 0]), 16, { gridSnap2D: true, pixelSnap2D: false }, false, 'lines')
    expect(s.landing).toEqual([0, 0])
    expect(snapPoint2D([2.6, 3.3], s)).toEqual([3, 3])
  })

  it('lands a node with a rect of its own by it, whatever hangs off it', () => {
    const body: T = { kind: 'characterBody2D', at: [5, 1], rect: rect(4.5, 1, 5.5, 3), children: [torch(9.5)] }
    expect(landingFor(body, look)).toEqual({ rect: rect(4.5, 1, 5.5, 3), at: [5, 1] })
  })

  it("puts an empty node, or a group of nodes that show nothing, on a cell's middle", () => {
    expect(landingFor({ kind: 'node', at: [1, 1], children: [{ kind: 'light', at: [1, 1], children: [] }] }, look)).toBeNull()
  })
})

describe('an isometric or hexagonal map', () => {
  const iso = { worldPosition: [2, 3, 0], tilemap: { grid: { kind: 'isometric' as const, cellWidth: 2, cellHeight: 1 } } }
  const hex = { worldPosition: [0, 0, 0], tilemap: { grid: { kind: 'hexagonal' as const, cellWidth: 1, cellHeight: 1.1547, hexOrientation: 'pointy' as const } } }
  const on = { gridSnap2D: true, pixelSnap2D: true }

  it('lands a move on the centre of the cell under it', () => {
    const s = resolveSnap2D(spacing([2, 1], [2, 3], 'isometric'), 16, on, false, null, cellSnapFor(iso))
    // Cell (0, 0)'s diamond hangs from the map's origin: its centre half a cell below it.
    expect(snapPoint2D([2.2, 2.4], s)).toEqual([2, 2.5])
    expect(snapPoint2D([3.1, 1.9], s)).toEqual([3, 2])
    const h = resolveSnap2D(spacing([1, 1.1547], [0, 0], 'hexagonal'), 16, on, false, null, cellSnapFor(hex))
    const [x, y] = snapPoint2D([0.45, -0.6], h)
    expect(x).toBeCloseTo(0.5, 6)
    expect(y).toBeCloseTo(-0.57735, 4)
  })

  it('steps Shift + an arrow to the next cell over, from a cell centre', () => {
    const h = resolveSnap2D(spacing([1, 1.1547], [0, 0], 'hexagonal'), 16, on, false, null, cellSnapFor(hex))
    const [x0, y0] = [0.5, -0.57735]
    const [x1, y1] = nudge2D([x0, y0], [1, 0], h, true)
    expect(x1).toBeCloseTo(1.5, 5)
    expect(y1).toBeCloseTo(y0, 4)
    // Off a centre, it lands on its own cell's first.
    const [x2] = nudge2D([0.4, -0.5], [1, 0], h, true)
    expect(x2).toBeCloseTo(0.5, 5)
    // An art pixel at a time without Shift, as anywhere.
    const [x3] = nudge2D([0, 0], [1, 0], h, false)
    expect(x3).toBeCloseTo(1 / 16, 9)
  })

  it('keeps a rect grip on the art pixel: the cells have no lines an edge could keep to', () => {
    const s = resolveSnap2D(spacing([2, 1], [2, 3], 'isometric'), 16, on, false, null, cellSnapFor(iso))
    expect(rectSnapGrid(s)).toEqual({ step: [1 / 16, 1 / 16], origin: [2, 3] })
  })

  it('moves the map itself on the world lattice of its cell size, not onto its own cells', () => {
    const s = resolveSnap2D(spacing([2, 1], [2, 3], 'isometric'), 16, on, true, null, cellSnapFor(iso))
    expect(s.toCell).toBeUndefined()
    expect(snapPoint2D([2.9, 1.2], s)).toEqual([2, 1])
  })
})

describe('mapCellAt', () => {
  it("reads the cell of any grid kind under a point, from the map node's own position", () => {
    const iso = { worldPosition: [2, 3, 0], tilemap: { grid: { kind: 'isometric' as const, cellWidth: 2, cellHeight: 1 } } }
    const hex = { worldPosition: [-4, 1, 0], tilemap: { grid: { kind: 'hexagonal' as const, cellWidth: 1, cellHeight: 1.1547 } } }
    for (const map of [iso, hex]) for (const [c, r] of [[0, 0], [3, -2], [-5, 4]] as [number, number][]) {
      const [x, y] = mapCellCentre(map, c, r)
      expect(mapCellAt(map, x, y)).toEqual([c, r])
    }
  })
})
