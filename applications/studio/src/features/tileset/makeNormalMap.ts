import { Logger, TextureManager, generateNormalMap, type NormalMapOptions } from 'cleo'
import type { TilesetAsset } from '../../utils/tilesets'
import { tileRects } from '../../utils/sliceRemap'
import { awaitTextureImage } from '../../utils/textureReady'
import { atlasPixels } from './emptyTiles'
import { uniqueTextureId } from './importAtlas'

// "Generate" on a tileset's Normal slot: a normal map made from the atlas itself (engine normalMapGen.ts), tile by
// tile, registered as a texture of its own with the atlas's sampling (a pixel-art atlas's map stays nearest-filtered
// and cut in the same cells), so a lit tilemap layer or a lit sprite has relief without a painted map.

/**
 * Make `asset`'s normal map and register it as a texture; returns its id, or null (said in the log) when the atlas
 * cannot be read. The caller links it (`normalTextureId`) and emits TEXTURES_CHANGED.
 */
export async function makeTilesetNormalMap(asset: TilesetAsset, options?: Partial<NormalMapOptions>): Promise<string | null> {
  const image = await awaitTextureImage(asset.textureId)
  const pixels = image && atlasPixels(image)
  if (!pixels) {
    Logger.warn(`"${asset.name}": its atlas is not loaded, so no normal map could be made from it`, 'Studio')
    return null
  }
  const map = generateNormalMap(pixels, tileRects(asset), options)
  const canvas = document.createElement('canvas')
  canvas.width = pixels.width
  canvas.height = pixels.height
  const ctx = canvas.getContext('2d')
  if (!ctx) return null
  const out = ctx.createImageData(pixels.width, pixels.height)
  out.data.set(map)
  ctx.putImageData(out, 0, 0)
  const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/png'))
  if (!blob) return null
  const bytes = new Uint8Array(await blob.arrayBuffer())
  const atlas = TextureManager.Instance.getTexture(asset.textureId)
  const id = uniqueTextureId(`${asset.name} normal.png`)
  return TextureManager.Instance.addTextureFromBytes(bytes, 'image/png', atlas ? { ...atlas.config } : { wrapping: 'repeat' }, id) ?? null
}
