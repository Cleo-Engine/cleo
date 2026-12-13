import { useEffect, useState } from 'react'
import { guessGrid, pixelsOfImage, type GridGuess } from '../../utils/gridGuess'
import { awaitTextureImage, textureImage } from '../../utils/textureReady'
import { tileSizeFromGuess } from '../../utils/tilesets'

// An atlas's grid read from its pixels (utils/gridGuess.ts) wherever a tileset is cut: "+ Tileset from image", a
// fresh atlas in the tileset tab, and its Guess button.

/** The grid read from a registered texture's pixels; null when its image is not decoded (or not readable). */
export function guessGridOfTexture(textureId: string): GridGuess | null {
  const image = textureImage(textureId)
  const pixels = image && pixelsOfImage(image)
  return pixels ? guessGrid(pixels) : null
}

/** The tile size a tileset cut from `textureId` starts at (see `tileSizeFromGuess`). */
export function atlasTileSize(textureId: string, width: number, height: number): { tileWidth: number; tileHeight: number } {
  return tileSizeFromGuess(guessGridOfTexture(textureId), width, height)
}

/** `atlasTileSize` for a component, read once the texture's image has decoded. */
export function useAtlasTileSize(textureId: string, width: number, height: number): { tileWidth: number; tileHeight: number } {
  const [size, setSize] = useState(() => tileSizeFromGuess(null, width, height))
  useEffect(() => {
    let live = true
    setSize(tileSizeFromGuess(null, width, height))
    if (!textureId) return
    void awaitTextureImage(textureId).then(() => { if (live) setSize(atlasTileSize(textureId, width, height)) })
    return () => { live = false }
  }, [textureId, width, height])
  return size
}
