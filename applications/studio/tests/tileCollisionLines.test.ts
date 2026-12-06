import { describe, it, expect } from 'vitest'
import { TILE_NONE, TILE_ONE_WAY, TILE_SHAPE, TILE_SLOPE, TILE_SOLID } from 'cleo'
import { tileCollisionLines, type LineSet } from '../src/features/tilemap/tileCollisionLines'

// The eye menu's Tile collision overlay: a map's collision as the 2D physics reads it. Solid regions as joined
// outlines, one-way platforms as their tops, slopes as their floor lines; rows grow downward, as in the physics.

type Kinds = Record<string, number | [number, number]>
const sampler = (cells: Kinds) => (col: number, row: number, slope: [number, number]) => {
  const v = cells[`${col},${row}`]
  if (Array.isArray(v)) { slope[0] = v[0]; slope[1] = v[1]; return TILE_SLOPE }
  return v ?? TILE_NONE
}
const segments = (set: LineSet) => {
  const out: string[] = []
  for (let i = 0; i < set.indices.length; i += 2) {
    const [a, b] = [set.positions[set.indices[i]], set.positions[set.indices[i + 1]]]
    out.push(`${a[0]},${a[1]}>${b[0]},${b[1]}`)
  }
  return out.sort()
}

describe('tile collision lines', () => {
  it('outlines a solid block as four joined edges', () => {
    const cells: Kinds = {}
    for (let c = 0; c < 3; c++) for (let r = 0; r < 2; r++) cells[`${c},${r}`] = TILE_SOLID
    const lines = tileCollisionLines(sampler(cells), { minCol: 0, minRow: 0, maxCol: 2, maxRow: 1 }, 1, 1)
    // x 0..3, y 0 (top of row 0) down to -2 (bottom of row 1).
    expect(segments(lines.solid)).toEqual(['0,-2>3,-2', '0,0>0,-2', '0,0>3,0', '3,0>3,-2'].sort())
    expect(lines.oneWay.indices).toEqual([])
    expect(lines.slope.indices).toEqual([])
  })

  it('draws a one-way platform by its top, and a slope by its floor line, in cell units', () => {
    const cells: Kinds = { '0,0': TILE_ONE_WAY, '1,0': TILE_ONE_WAY, '3,1': [0, 0.5] }
    const lines = tileCollisionLines(sampler(cells), { minCol: 0, minRow: 0, maxCol: 3, maxRow: 1 }, 2, 0.5)
    expect(segments(lines.oneWay)).toEqual(['0,0>4,0'])
    // Cell (3, 1): x 6..8, bottom at y = -1; the floor rises from 0 to half the cell.
    expect(segments(lines.slope)).toEqual(['6,-1>8,-0.75'])
    expect(lines.solid.indices).toEqual([])
  })

  it('leaves the edge between two solid cells out, and keeps the edge a slope meets', () => {
    const cells: Kinds = { '0,0': TILE_SOLID, '1,0': [0, 1] }
    const lines = tileCollisionLines(sampler(cells), { minCol: 0, minRow: 0, maxCol: 1, maxRow: 0 }, 1, 1)
    expect(segments(lines.solid)).toEqual(['0,-1>1,-1', '0,0>0,-1', '0,0>1,0', '1,0>1,-1'].sort())
  })

  it('draws nothing for an empty map, a degenerate grid or one past the cell cap', () => {
    const solid = () => TILE_SOLID
    expect(tileCollisionLines(solid, null, 1, 1).solid.indices).toEqual([])
    expect(tileCollisionLines(solid, { minCol: 0, minRow: 0, maxCol: 1, maxRow: 1 }, 0, 1).solid.indices).toEqual([])
    expect(tileCollisionLines(solid, { minCol: 0, minRow: 0, maxCol: 99, maxRow: 99 }, 1, 1, 1000).solid.indices).toEqual([])
  })

  it("draws a shaped tile's outline round its cell, solid or one-way, and as its hull", () => {
    const cells: Kinds = { '0,0': TILE_SHAPE, '2,0': TILE_SHAPE }
    const shapes: Record<string, { points: number[]; oneWay: boolean }> = {
      // A ramp up to the right, with a corner pushed inward that the hull leaves out.
      '0,0': { points: [0, 0, 1, 0, 0.6, 0.3, 1, 1], oneWay: false },
      '2,0': { points: [0, 0.5, 1, 0.5, 1, 1, 0, 1], oneWay: true },
    }
    const lines = tileCollisionLines(sampler(cells), { minCol: 0, minRow: 0, maxCol: 2, maxRow: 0 }, 1, 1, undefined,
      (c, r) => shapes[`${c},${r}`] ?? null)
    // Row 0 spans y -1..0.
    expect(segments(lines.solid)).toEqual(['0,-1>1,-1', '1,-1>1,0', '1,0>0,-1'].sort())
    expect(segments(lines.oneWay)).toHaveLength(4)
  })

  it('follows a map whose painted cells start away from the origin', () => {
    const lines = tileCollisionLines(sampler({ '-2,4': TILE_SOLID }), { minCol: -2, minRow: 4, maxCol: -2, maxRow: 4 }, 1, 1)
    expect(segments(lines.solid)).toEqual(['-2,-4>-1,-4', '-2,-4>-2,-5', '-1,-4>-1,-5', '-2,-5>-1,-5'].sort())
  })
})
