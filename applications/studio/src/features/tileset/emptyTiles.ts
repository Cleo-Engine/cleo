import { useMemo, useSyncExternalStore } from 'react'
import type { TilesetAsset } from '../../utils/tilesets'
import { tileRects } from '../../utils/sliceRemap'
import { emptyRects } from '../../utils/spriteSheets'
import { useAtlasImage } from './TileThumb'

// "Hide empty" on the atlas and the palette: the tiles with not one visible pixel are covered over and left out of
// selections, so a sparse sheet reads as the tiles it has. One choice for both views, kept per browser.

const KEY = 'cleo_tileset_hide_empty_v1'
const listeners = new Set<() => void>()
let hideEmpty = (() => { try { return localStorage.getItem(KEY) === '1' } catch { return false } })()

export function setHideEmpty(on: boolean): void {
  if (on === hideEmpty) return
  hideEmpty = on
  try { localStorage.setItem(KEY, on ? '1' : '0') } catch { /* private mode: kept for the session */ }
  for (const l of listeners) l()
}

export function useHideEmpty(): boolean {
  return useSyncExternalStore(fn => { listeners.add(fn); return () => listeners.delete(fn) }, () => hideEmpty)
}

/** The atlas's pixels, read once per decoded image (null when the image cannot be read back). */
const pixelsOf = new WeakMap<HTMLImageElement, ImageData | null>()
export function atlasPixels(image: HTMLImageElement): ImageData | null {
  if (pixelsOf.has(image)) return pixelsOf.get(image)!
  let data: ImageData | null = null
  try {
    const canvas = document.createElement('canvas')
    canvas.width = image.naturalWidth
    canvas.height = image.naturalHeight
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    if (ctx && canvas.width > 0 && canvas.height > 0) {
      ctx.drawImage(image, 0, 0)
      data = ctx.getImageData(0, 0, canvas.width, canvas.height)
    }
  } catch { data = null }
  pixelsOf.set(image, data)
  return data
}

/** The tileset's empty tiles, while `on`; null otherwise, or before the atlas has decoded. */
export function useEmptyTiles(asset: TilesetAsset | null, on: boolean): ReadonlySet<number> | null {
  const image = useAtlasImage(asset?.textureId ?? '')
  const slicing = asset ? JSON.stringify([asset.tileWidth, asset.tileHeight, asset.margin, asset.spacing, asset.columns, asset.rows, asset.regions ?? null]) : ''
  return useMemo(() => {
    if (!on || !image || !asset) return null
    const pixels = atlasPixels(image)
    return pixels ? emptyRects(pixels, tileRects(asset)) : null
  }, [on, image, slicing]) // eslint-disable-line react-hooks/exhaustive-deps -- the slicing key stands for the asset
}
