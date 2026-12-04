import { describe, expect, it } from 'vitest'
import { buildTilesetAsset, tileSizeFromGuess } from '../src/utils/tilesets'
import {
  buildWholeImageTileset, rowOffsets, spriteOfTileset, textureIdOfAssetDrag, tileWidthUnits, wholeImageTilesetOf,
} from '../src/features/sprites/spriteDrops'

// Sprites made by drops on the view, and the tile size a tileset cut from an image starts at.

describe('sprite drops', () => {
  it('makes a sprite of a tileset tile, flat in 2D and facing the camera in 3D', () => {
    const sheet = buildTilesetAsset('hero', 'hero.png', 64, 32, { tileWidth: 16, tileHeight: 16, pixelsPerUnit: 16 })
    const flat = spriteOfTileset(sheet, 0, '2D')
    expect(flat.constraints).toBe('free')
    expect(flat.tileset?.id).toBe(sheet.id)
    expect(spriteOfTileset(sheet, 0, '3D').constraints).toBe('spherical')
    // An index past the sheet's last tile lands on the last one.
    expect(spriteOfTileset(sheet, 99, '2D').tileIndex).toBe(7)
  })

  it('reuses the tileset that cuts a texture whole, and makes one at the given pixels per unit otherwise', () => {
    const sheet = buildTilesetAsset('tiles', 'tiles.png', 64, 64, { tileWidth: 16, tileHeight: 16 })
    const whole = buildWholeImageTileset('crate.png', 20, 24, 16)
    expect(whole).toMatchObject({ name: 'crate', textureId: 'crate.png', tileWidth: 20, tileHeight: 24, columns: 1, rows: 1, pixelsPerUnit: 16 })
    expect(wholeImageTilesetOf([sheet, whole], 'crate.png')).toBe(whole)
    // A tileset cutting the image into tiles is not the whole image.
    expect(wholeImageTilesetOf([sheet], 'tiles.png')).toBeUndefined()
  })

  it('stands several sprites side by side from the drop point', () => {
    expect(rowOffsets([2, 1, 4])).toEqual([0, 1.5, 4])
    expect(rowOffsets([1, 1], 0.5)).toEqual([0, 1.5])
    expect(rowOffsets([])).toEqual([])
  })

  it('reads a tile width in units by its pixels per unit, one unit with none', () => {
    expect(tileWidthUnits(buildTilesetAsset('a', 'a.png', 32, 32, { tileWidth: 32, tileHeight: 32, pixelsPerUnit: 16 }))).toBe(2)
    expect(tileWidthUnits(buildTilesetAsset('b', 'b.png', 32, 32, { tileWidth: 32, tileHeight: 32 }))).toBe(1)
  })

  it('takes a texture from an Assets drag and nothing else', () => {
    expect(textureIdOfAssetDrag(JSON.stringify({ type: 'texture', id: 'grass.png' }))).toBe('grass.png')
    expect(textureIdOfAssetDrag(JSON.stringify({ type: 'material', id: 'm' }))).toBeNull()
    expect(textureIdOfAssetDrag('not json')).toBeNull()
    expect(textureIdOfAssetDrag('')).toBeNull()
  })
})

describe('tileSizeFromGuess', () => {
  it('takes the grid read from the pixels, non-square included', () => {
    expect(tileSizeFromGuess({ kind: 'frames', tileWidth: 135, tileHeight: 135, columns: 10, rows: 1 }, 1350, 135))
      .toEqual({ tileWidth: 135, tileHeight: 135 })
    expect(tileSizeFromGuess({ kind: 'frames', tileWidth: 48, tileHeight: 64, columns: 4, rows: 2 }, 192, 128))
      .toEqual({ tileWidth: 48, tileHeight: 64 })
  })

  it('falls back to the common tile size for one picture or an unread image', () => {
    expect(tileSizeFromGuess({ kind: 'single', tileWidth: 256, tileHeight: 256, columns: 1, rows: 1 }, 256, 256))
      .toEqual({ tileWidth: 64, tileHeight: 64 })
    expect(tileSizeFromGuess(null, 128, 128)).toEqual({ tileWidth: 32, tileHeight: 32 })
  })
})
