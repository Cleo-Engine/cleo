import { describe, it, expect } from 'vitest'
import { findGridMap, gridSpacingFor2D, isGridMap, sameGridSpacing, type GridNodeLike } from '../src/utils/grid2D'
import { cameraPixelsPerUnit, scenePixelsPerUnit } from '../src/utils/pixelsPerUnit'
import { DEFAULT_TWO_D_SETTINGS } from '../src/features/options/projectSettings'

// Studio's 2D grid: on a tilemap's cells from its origin, in their shape (squares, isometric diamonds, hexagons), an
// art pixel as the fine step, and the map it follows.

const map = (id: string, w: number, h: number, pos: [number, number, number] = [0, 0, 0], extra: Partial<GridNodeLike> = {}, kind = 'orthogonal', hex: Record<string, unknown> = {}): GridNodeLike =>
  ({ id, nodeType: 'tilemap', name: id, worldPosition: pos, tilemap: { grid: { kind, cellWidth: w, cellHeight: h, ...hex } }, ...extra })

describe('gridSpacingFor2D', () => {
  it('spaces the grid on the map\'s cells, from its origin', () => {
    const s = gridSpacingFor2D(map('a', 2, 1.5, [3, -4, 0]), 16)
    expect(s.cell).toEqual([2, 1.5])
    expect(s.origin).toEqual([3, -4])
    expect(s.fine).toEqual([1 / 16, 1 / 16])
    expect(s.coarse).toEqual([20, 15])
  })

  it('falls back on 1 unit cells from the world origin', () => {
    const s = gridSpacingFor2D(null, 32)
    expect(s.cell).toEqual([1, 1])
    expect(s.origin).toEqual([0, 0])
    expect(s.fine).toEqual([1 / 32, 1 / 32])
    expect(s.coarse).toEqual([10, 10])
  })

  it('keeps a tenth of a cell as the fine step without an art pixel, or when a cell is no larger than one', () => {
    expect(gridSpacingFor2D(null, 0).fine).toEqual([0.1, 0.1])
    expect(gridSpacingFor2D(map('a', 0.05, 0.05), 16).fine[0]).toBeCloseTo(0.005)
  })

  it('is square on a square-celled map', () => {
    const s = gridSpacingFor2D(map('a', 1, 1), 16)
    expect(s.kind).toBe('orthogonal')
    expect(s.hexOrientation).toBeUndefined()
  })

  it('follows an isometric map in diamonds, from its origin', () => {
    const iso = map('iso', 2, 1, [3, 4, 0], {}, 'isometric')
    expect(isGridMap(iso)).toBe(true)
    const s = gridSpacingFor2D(iso, 16)
    expect(s.kind).toBe('isometric')
    expect(s.cell).toEqual([2, 1])
    expect(s.origin).toEqual([3, 4])
  })

  it('follows a hex map in hexagons laid as the engine lays them: an offset of its family, the side half the cell', () => {
    const s = gridSpacingFor2D(map('hex', 1, 1.2, [5, 5, 0], {}, 'hexagonal'), 16)
    expect(s).toMatchObject({ kind: 'hexagonal', origin: [5, 5], hexOrientation: 'pointy', hexOffset: 'odd-r', hexSide: 0.6 })
    const flat = gridSpacingFor2D(map('hex', 1.2, 1, [0, 0, 0], {}, 'hexagonal', { hexOrientation: 'flat', hexOffset: 'even-r', hexSideLength: 0.5 }), 16)
    // A row offset on a flat-top map snaps to the column family, as cellMath.normalizeGrid does.
    expect(flat).toMatchObject({ hexOrientation: 'flat', hexOffset: 'odd-q', hexSide: 0.5 })
  })
})

describe('findGridMap', () => {
  const a = map('a', 1, 1), b = map('b', 2, 2)
  const hidden = map('hidden', 3, 3, [0, 0, 0], { visible: false })
  const editor = map('__editor__grid', 4, 4, [0, 0, 0], { name: '__editor__grid' })
  const sprite: GridNodeLike = { id: 's', nodeType: 'sprite' }

  it('prefers the map being painted, then the selection', () => {
    expect(findGridMap([b, a], [a, b])).toBe(b)
    expect(findGridMap([null, a], [b])).toBe(a)
  })

  it('skips a preferred node that is no map', () => {
    expect(findGridMap([sprite, null], [a])).toBe(a)
  })

  it('else takes the first visible map that is not Studio\'s own', () => {
    expect(findGridMap([], [sprite, hidden, editor, b, a])).toBe(b)
    expect(findGridMap([], [sprite])).toBeNull()
  })
})

describe('sameGridSpacing', () => {
  it('compares every step', () => {
    const s = gridSpacingFor2D(map('a', 1, 1), 16)
    expect(sameGridSpacing(s, gridSpacingFor2D(map('b', 1, 1), 16))).toBe(true)
    expect(sameGridSpacing(s, gridSpacingFor2D(map('a', 1, 1, [1, 0, 0]), 16))).toBe(false)
    expect(sameGridSpacing(s, gridSpacingFor2D(map('a', 1, 1, [0, 0, 0], {}, 'isometric'), 16))).toBe(false)
    expect(sameGridSpacing(gridSpacingFor2D(map('h', 1, 1, [0, 0, 0], {}, 'hexagonal'), 16),
      gridSpacingFor2D(map('h', 1, 1, [0, 0, 0], {}, 'hexagonal', { hexOffset: 'even-r' }), 16))).toBe(false)
    expect(sameGridSpacing(s, null)).toBe(false)
    expect(sameGridSpacing(null, null)).toBe(true)
  })
})

describe('scenePixelsPerUnit', () => {
  it('reads the scene\'s Camera 2D first, else the project\'s', () => {
    const cam = { nodeType: 'camera2D', pixelsPerUnit: 32 }
    const editorCam = { nodeType: 'camera2D', pixelsPerUnit: 8, isEditorOwned: true }
    expect(cameraPixelsPerUnit([editorCam, cam])).toBe(32)
    expect(scenePixelsPerUnit([cam], DEFAULT_TWO_D_SETTINGS)).toBe(32)
    expect(scenePixelsPerUnit([{ nodeType: 'camera2D', pixelsPerUnit: 0 }], DEFAULT_TWO_D_SETTINGS)).toBe(16)
    expect(scenePixelsPerUnit(null, { ...DEFAULT_TWO_D_SETTINGS, pixelsPerUnit: 24 })).toBe(24)
  })
})
