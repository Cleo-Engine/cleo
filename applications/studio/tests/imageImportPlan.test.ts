import { describe, expect, it } from 'vitest'
import { cellsAcross, describeChoice, imageImportPlan } from '../src/features/sprites/imageImport'

// The choice an image starts with in the import review: what its pixels read as, sized by the project's 2D settings.

const twoD = { pixelsPerUnit: 16, pixelArt: true }

describe('imageImportPlan', () => {
  it('makes a lone sprite a sprite, a strip or a tileset a sheet cut by the grid read', () => {
    expect(imageImportPlan({ width: 37, height: 53, guess: { kind: 'single', tileWidth: 37, tileHeight: 53, columns: 1, rows: 1 } }, twoD))
      .toEqual({ kind: 'sprite', tileWidth: 37, tileHeight: 53, pixelsPerUnit: 16, pixelArt: true })
    expect(imageImportPlan({ width: 1350, height: 135, guess: { kind: 'frames', tileWidth: 135, tileHeight: 135, columns: 10, rows: 1 } }, twoD))
      .toMatchObject({ kind: 'sheet', tileWidth: 135, tileHeight: 135, animations: true })
    expect(imageImportPlan({ width: 256, height: 128, guess: { kind: 'tiles', tileWidth: 16, tileHeight: 16, columns: 16, rows: 8 } }, { pixelsPerUnit: 32, pixelArt: false }))
      .toEqual({ kind: 'sheet', tileWidth: 16, tileHeight: 16, pixelsPerUnit: 32, pixelArt: false })
  })

  it('makes a large picture with nothing transparent a texture', () => {
    expect(imageImportPlan({ width: 2048, height: 1024, guess: { kind: 'single', tileWidth: 2048, tileHeight: 1024, columns: 1, rows: 1 } }, twoD).kind)
      .toBe('texture')
  })
})

describe('describeChoice', () => {
  it('says what a choice makes, in cells and world units', () => {
    expect(describeChoice({ kind: 'sprite', tileWidth: 32, tileHeight: 48, pixelsPerUnit: 16, pixelArt: true }, 32, 48)).toBe('One sprite, 2 × 3 units.')
    expect(describeChoice({ kind: 'sheet', tileWidth: 16, tileHeight: 16, pixelsPerUnit: 16, pixelArt: true }, 256, 128))
      .toBe('128 cells of 16 × 16 px, each 1 × 1 units.')
    expect(describeChoice({ kind: 'texture', tileWidth: 1, tileHeight: 1, pixelsPerUnit: 16, pixelArt: true }, 1, 1)).toMatch(/^A texture only/)
  })
  it('counts only whole cells', () => {
    expect(cellsAcross(100, 30)).toBe(3)
    expect(cellsAcross(10, 30)).toBe(1)
    expect(cellsAcross(10, 0)).toBe(1)
  })
})
