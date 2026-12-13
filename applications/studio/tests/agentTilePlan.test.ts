import { describe, expect, it } from 'vitest'
import { MAX_TILE_CELLS, planTiles } from '../src/features/agentBridge/tilePlan'

// world_edit {tiles}: a picture of rows and a legend, cells and filled rectangles, turned into tile writes; terrains
// gathered so each is painted (and autotiled) as one region.

describe('tiles as a picture', () => {
  it('reads rows down from the origin, a character per cell, and leaves unnamed characters alone', () => {
    const plan = planTiles({ rows: ['#g#', '# .'], legend: { '#': 3, g: 'Grass', '.': null }, origin: [10, 5] })
    expect(plan.writes).toEqual([
      { col: 10, row: 5, tile: 3 }, { col: 12, row: 5, tile: 3 },
      { col: 10, row: 6, tile: 3 }, { col: 12, row: 6, tile: null },
    ])
    expect([...plan.terrains]).toEqual([['Grass', [[11, 5]]]])
    expect(plan.cells).toBe(5)
  })

  it('takes cells and rectangles, a terrain rectangle as cells', () => {
    const plan = planTiles({ cells: [[0, 0, 1], [1, 0, null]], fill: [{ rect: [4, 4, 2, 2], tile: 7 }, { rect: [0, 0, 1, 1], tile: 'Water' }] })
    expect(plan.writes).toEqual([{ col: 0, row: 0, tile: 1 }, { col: 1, row: 0, tile: null }])
    expect(plan.rects).toEqual([{ c0: 2, r0: 2, c1: 4, r1: 4, tile: 7 }])
    expect(plan.terrains.get('Water')).toEqual([[0, 0], [1, 0], [0, 1], [1, 1]])
    expect(plan.cells).toBe(2 + 9 + 4)
  })

  it('refuses what it cannot read, and too much in one call', () => {
    expect(() => planTiles({ rows: ['##'] })).toThrow(/need a legend/)
    expect(() => planTiles({ rows: ['#'], legend: { '##': 1 } })).toThrow(/single characters/)
    expect(() => planTiles({ cells: [[0, 0, -2]] })).toThrow(/a tile is an index/)
    expect(() => planTiles({ fill: [{ rect: [0, 0, 1], tile: 1 }] })).toThrow(/\[c0, r0, c1, r1\]/)
    expect(() => planTiles({ fill: [{ rect: [0, 0, 999, 999], tile: 1 }] })).toThrow(new RegExp(`More than ${MAX_TILE_CELLS}`))
    expect(() => planTiles({})).toThrow(/writes nothing/)
  })
})
