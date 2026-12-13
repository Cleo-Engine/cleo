import { Sprite, SpriteNode } from 'cleo'
import { buildTilesetAsset, tileCount, toRuntimeTileset, type TilesetAsset } from '../../utils/tilesets'

// Sprites made by a drop on the view, as a model's drop makes a model: a tileset dropped shows its first tile, a
// texture dropped in 2D shows the whole image (through a tileset of one tile cut around it), and image files dropped
// in 2D come in through the image review first (sprites/useImageImport.ts).

/**
 * A sprite showing `tile` of `asset`. In 2D it lies flat in the plane and turns with its node ('free'); in 3D it
 * faces the camera, as one added from the Add menu does.
 */
export function spriteOfTileset(asset: TilesetAsset, tile: number, dimension: '2D' | '3D'): SpriteNode {
  const node = new SpriteNode(asset.name, new Sprite(), dimension === '2D' ? 'free' : 'spherical')
  node.tileset = toRuntimeTileset(asset)
  node.tileIndex = Math.max(0, Math.min(tile, tileCount(asset) - 1))
  return node
}

/** The library's tileset that cuts `textureId` as one whole-image tile, if there is one. */
export function wholeImageTilesetOf(tilesets: readonly TilesetAsset[], textureId: string): TilesetAsset | undefined {
  return tilesets.find(t => t.textureId === textureId && t.columns * t.rows === 1 && !t.regions?.length
    && t.tileWidth === t.imageWidth && t.tileHeight === t.imageHeight && !t.margin && !t.spacing)
}

/** A new tileset of one tile, the whole of `textureId`, sized by `pixelsPerUnit`. */
export function buildWholeImageTileset(textureId: string, width: number, height: number, pixelsPerUnit: number): TilesetAsset {
  const name = textureId.replace(/\.[^./]+$/, '') || textureId
  return buildTilesetAsset(name, textureId, width, height, { tileWidth: width, tileHeight: height, pixelsPerUnit })
}

/**
 * Where each of several sprites dropped at once goes along X, so they stand side by side from the drop point
 * rather than on top of one another: the first at 0, each next one a `gap` past the one before. Widths in units.
 */
export function rowOffsets(widths: readonly number[], gap = 0): number[] {
  const out: number[] = []
  let x = 0
  widths.forEach((w, i) => {
    if (i > 0) x += widths[i - 1] / 2 + gap + w / 2
    out.push(x)
  })
  return out
}

/** The texture a drag from Assets carries (its `text/cleo-asset` payload), or null for anything else. */
export function textureIdOfAssetDrag(payload: string): string | null {
  if (!payload) return null
  try {
    const parsed = JSON.parse(payload)
    return parsed?.type === 'texture' && typeof parsed.id === 'string' && parsed.id ? parsed.id : null
  } catch {
    return null
  }
}

/** A tile's drawn width in units: its pixels over the tileset's pixels per unit, or 1 with none (size by scale). */
export function tileWidthUnits(asset: TilesetAsset): number {
  return asset.pixelsPerUnit && asset.pixelsPerUnit > 0 ? asset.tileWidth / asset.pixelsPerUnit : 1
}
