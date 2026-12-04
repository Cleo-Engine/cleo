import { describe, it, expect } from 'vitest'
import { findGridMap, gridCellAt, gridSpacingFor2D, isGridMap, sameGridSpacing, type GridNodeLike } from '../src/utils/grid2D'
import { cameraPixelsPerUnit, scenePixelsPerUnit } from '../src/utils/pixelsPerUnit'
import { DEFAULT_TWO_D_SETTINGS } from '../src/features/options/projectSettings'

// Studio's 2D grid: on a tilemap's cells from its origin, an art pixel as the fine step, and the map it follows.

const map = (id: string, w: number, h: number, pos: [number, number, number] = [0, 0, 0], extra: Partial<GridNodeLike> = {}, kind = 'orthogonal'): GridNodeLike =>
  ({ id, nodeType: 'tilemap', name: id, worldPosition: pos, tilemap: { grid: { kind, cellWidth: w, cellHeight: h } }, ...extra })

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

  it('does not follow an isometric or hex map', () => {
    expect(isGridMap(map('iso', 1, 0.5, [0, 0, 0], {}, 'isometric'))).toBe(false)
    expect(gridSpacingFor2D(map('hex', 1, 1, [5, 5, 0], {}, 'hexagonal'), 16).origin).toEqual([0, 0])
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

  it('skips a preferred node that is no square-celled map', () => {
    expect(findGridMap([sprite, null], [a])).toBe(a)
  })

  it('else takes the first visible map that is not Studio\'s own', () => {
    expect(findGridMap([], [sprite, hidden, editor, b, a])).toBe(b)
    expect(findGridMap([], [sprite])).toBeNull()
  })
})

describe('gridCellAt', () => {
  it('counts columns right and rows down from the map\'s origin', () => {
    const m = map('a', 2, 1, [10, 5, 0])
    expect(gridCellAt(m, 10.1, 4.9)).toEqual([0, 0])
    expect(gridCellAt(m, 13.9, 3.5)).toEqual([1, 1])
    expect(gridCellAt(m, 9.9, 5.1)).toEqual([-1, -1])
  })
})

describe('sameGridSpacing', () => {
  it('compares every step', () => {
    const s = gridSpacingFor2D(map('a', 1, 1), 16)
    expect(sameGridSpacing(s, gridSpacingFor2D(map('b', 1, 1), 16))).toBe(true)
    expect(sameGridSpacing(s, gridSpacingFor2D(map('a', 1, 1, [1, 0, 0]), 16))).toBe(false)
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
