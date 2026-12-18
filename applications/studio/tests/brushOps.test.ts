import { describe, it, expect } from 'vitest'
import { normalizeGrid } from 'cleo/graphics/tilemap/cellMath'
import {
  NO_TURN, blockFootprint, blockFromCells, blockTileAt, composeTurns, describeTurn, flipAcross, flipUpDown, isTurned,
  randomBlockTile, rectCells, turnBits, turnBlock, turnClockwise, turnCss, turnFromBits, turnMatrix, type CellRead,
} from '../src/features/tilemap/brushOps'
import type { TileOrient } from '../src/features/tilemap/tilemapBrushStore'
import { cellsOutline } from '../src/features/tilemap/tileOverlay'

// What the tile brush lays: the turns as the eight symmetries of a square on the H/V/D flags, a block turning with
// its tiles, the pattern a stroke repeats from where it began, and the blocks the picker and Copy take off the map.

const ALL: TileOrient[] = Array.from({ length: 8 }, (_, bits) => turnFromBits(bits))
const times = (n: number, f: (o: TileOrient) => TileOrient, o: TileOrient = NO_TURN) => {
  for (let i = 0; i < n; i++) o = f(o)
  return o
}

describe('turning a tile', () => {
  it('is a group: four quarter turns and two flips are nothing, and none is lost on the way', () => {
    for (const o of ALL) {
      expect(times(4, turnClockwise, o)).toEqual(o)
      expect(times(2, flipAcross, o)).toEqual(o)
      expect(times(2, flipUpDown, o)).toEqual(o)
      expect(composeTurns(o, NO_TURN)).toEqual(o)
      expect(composeTurns(NO_TURN, o)).toEqual(o)
      expect(turnFromBits(turnBits(o))).toEqual(o)
    }
    // The three actions reach all eight.
    const seen = new Set<number>()
    const walk = (o: TileOrient) => {
      if (seen.has(turnBits(o))) return
      seen.add(turnBits(o))
      walk(turnClockwise(o)); walk(flipAcross(o)); walk(flipUpDown(o))
    }
    walk(NO_TURN)
    expect(seen.size).toBe(8)
  })

  it('turns a quarter clockwise as Tiled does, the diagonal flip and then the mirror across', () => {
    expect(turnClockwise(NO_TURN)).toEqual({ flipX: true, flipY: false, rot90: true })
    // Mirrored both ways is a half turn.
    expect(flipUpDown(flipAcross(NO_TURN))).toEqual(times(2, turnClockwise))
    expect(isTurned(NO_TURN)).toBe(false)
    expect(isTurned(times(4, turnClockwise))).toBe(false)
  })

  it('composes a turn on a tile already turned', () => {
    const flipped = flipAcross(NO_TURN)
    expect(composeTurns(flipped, flipAcross(NO_TURN))).toEqual(NO_TURN)
    expect(composeTurns(turnClockwise(NO_TURN), turnClockwise(NO_TURN))).toEqual(times(2, turnClockwise))
    for (const o of ALL) expect(composeTurns(o, turnClockwise(NO_TURN))).toEqual(turnClockwise(o))
  })

  it('previews and names the turn', () => {
    expect(turnCss(NO_TURN)).toBe('matrix(1, 0, 0, 1, 0, 0)')
    expect(turnCss(flipAcross(NO_TURN))).toBe('matrix(-1, 0, 0, 1, 0, 0)')
    // CSS's own rotate(90deg): clockwise on the screen.
    expect(turnCss(turnClockwise(NO_TURN))).toBe('matrix(0, 1, -1, 0, 0, 0)')
    expect(turnMatrix(NO_TURN)).toEqual([1, 0, 0, 1])
    expect(describeTurn(NO_TURN)).toBe('As the tileset draws it')
    expect(describeTurn(turnClockwise(NO_TURN))).toBe('Turned 90° clockwise')
    expect(describeTurn(flipAcross(NO_TURN))).toBe('Mirrored across')
    expect(describeTurn(flipUpDown(NO_TURN))).toBe('Mirrored across, then turned 180° clockwise')
    expect(new Set(ALL.map(describeTurn)).size).toBe(8)
  })
})

describe('turning a block', () => {
  const row = { w: 2, h: 1, tiles: [7, 8] }

  it('mirrors the layout with the tiles', () => {
    const b = turnBlock(row, flipAcross(NO_TURN))
    expect([b.w, b.h, b.tiles]).toEqual([2, 1, [8, 7]])
    expect(b.turns).toEqual([flipAcross(NO_TURN), flipAcross(NO_TURN)])
  })

  it('stands a row up on a quarter turn, its left end on top', () => {
    const b = turnBlock(row, turnClockwise(NO_TURN))
    expect([b.w, b.h, b.tiles]).toEqual([1, 2, [7, 8]])
    const back = turnBlock({ w: 1, h: 2, tiles: [7, 8] }, turnClockwise(NO_TURN))
    expect([back.w, back.h, back.tiles]).toEqual([2, 1, [8, 7]])
  })

  it('keeps each tile its own turn, under the brush\'s', () => {
    const b = turnBlock({ w: 1, h: 1, tiles: [5], flags: [turnBits(flipAcross(NO_TURN))] }, flipAcross(NO_TURN))
    expect(b.turns[0]).toEqual(NO_TURN)
    const square = turnBlock({ w: 2, h: 2, tiles: [1, 2, 3, 4] }, times(4, turnClockwise))
    expect(square.tiles).toEqual([1, 2, 3, 4])
  })
})

describe('a stroke laying a block', () => {
  const block = turnBlock({ w: 2, h: 2, tiles: [0, 1, 2, -1] }, NO_TURN)

  it('repeats it from where the stroke began, each cell the same tile however often it is passed', () => {
    const at = (c: number, r: number) => blockTileAt(block, 10, 10, c, r)?.tile ?? null
    expect([at(10, 10), at(11, 10), at(12, 10), at(9, 10)]).toEqual([0, 1, 0, 1])
    expect([at(10, 11), at(10, 9), at(11, 11), at(9, 9)]).toEqual([2, 2, null, null])
    expect(blockFootprint(block, 4, 5)).toEqual([[4, 5], [5, 5], [4, 6], [5, 6]])
  })

  it('draws Random from the tiles picked, skipping the holes', () => {
    expect(randomBlockTile(block, 0)?.tile).toBe(0)
    expect(randomBlockTile(block, 0.999)?.tile).toBe(2)
    expect(randomBlockTile(turnBlock({ w: 1, h: 1, tiles: [-1] }, NO_TURN), 0.5)).toBeNull()
  })
})

describe('blocks taken off the map', () => {
  const cells: Record<string, CellRead> = {
    '3,4': { tile: 9, turn: NO_TURN },
    '5,4': { tile: 6, turn: turnClockwise(NO_TURN) },
  }
  const read = (c: number, r: number) => cells[`${c},${r}`] ?? { tile: -1, turn: NO_TURN }

  it('makes the rectangle around the cells, with their turns and holes', () => {
    const got = blockFromCells([[3, 4], [5, 4]], read)!
    expect([got.left, got.top]).toEqual([3, 4])
    expect(got.stamp).toEqual({ w: 3, h: 1, tiles: [9, -1, 6], flags: [0, 0, turnBits(turnClockwise(NO_TURN))] })
    expect(blockFromCells([[3, 4]], read)!.stamp).toEqual({ w: 1, h: 1, tiles: [9] })
    expect(blockFromCells([], read)).toBeNull()
  })

  it('lists a rectangle\'s cells from either corner', () => {
    expect(rectCells(2, 3, 1, 2)).toEqual([[1, 2], [2, 2], [1, 3], [2, 3]])
    expect(rectCells(0, 0, 0, 0)).toEqual([[0, 0]])
  })
})

describe('the outline over the cells', () => {
  const sorted = (s: number[]) => {
    const out: string[] = []
    for (let i = 0; i < s.length; i += 4) out.push(`${s[i]},${s[i + 1]}>${s[i + 2]},${s[i + 3]}`)
    return out.sort()
  }

  it('joins a rectangle\'s edges into four lines on an orthogonal grid', () => {
    const grid = normalizeGrid({ kind: 'orthogonal', cellWidth: 1, cellHeight: 1 })
    expect(sorted(cellsOutline(grid, rectCells(0, 0, 2, 1)))).toEqual(sorted([
      0, 0, 3, 0, 0, -2, 3, -2, 0, 0, 0, -2, 3, 0, 3, -2,
    ]))
    // An L of three cells: six edges.
    expect(cellsOutline(grid, [[0, 0], [0, 1], [1, 1]]).length / 4).toBe(6)
    expect(cellsOutline(grid, [])).toEqual([])
  })

  it('traces each cell on the other grids', () => {
    const hex = normalizeGrid({ kind: 'hexagonal', cellWidth: 1, cellHeight: 1 })
    expect(cellsOutline(hex, [[0, 0], [1, 0]]).length / 4).toBe(12)
    const iso = normalizeGrid({ kind: 'isometric', cellWidth: 2, cellHeight: 1 })
    expect(cellsOutline(iso, [[0, 0]]).length / 4).toBe(4)
  })
})
