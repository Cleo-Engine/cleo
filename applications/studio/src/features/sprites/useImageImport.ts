import { useCallback } from 'react'
import { Logger } from 'cleo'
import { useCleoEngine } from '../EngineContext'
import { useAssetLibrary } from '../AssetLibraryContext'
import { twoDOf } from '../options/projectSettings'
import { importAtlasImage } from '../tileset/importAtlas'
import { renderTilesetThumbnail } from '../tileset/tilesetThumbnail'
import { buildTilesetAsset, type TilesetAsset } from '../../utils/tilesets'
import { tileRects } from '../../utils/sliceRemap'
import { emptyRects, sheetRows, type Pixels } from '../../utils/spriteSheets'
import { spriteAnimFromSheet } from '../../utils/spriteAnimAssets'
import { guessGrid } from '../../utils/gridGuess'
import { imageImportPlan, readImagePixels, requestImageImport, type ImageImportItem, type ImageImportKind } from './imageImport'

// Images into a 2D project, through the review (ImageImportModal): each becomes a texture, and a sprite or a sheet
// becomes a tileset around it too, sized by the pixels per unit chosen there. Used by the Assets panel's import and by
// images dropped on the 2D view, which then places what came of them.

export interface ImportedImage {
  kind: ImageImportKind
  textureId: string
  /** The tileset a sprite or a sheet made; none for a texture. */
  tileset: TilesetAsset | null
}

/** Import `files` (images) through the review; what each became, in order. Empty when the review is cancelled. */
export function useImageImport(): (files: File[]) => Promise<ImportedImage[]> {
  const { eventEmitter, projectSettings } = useCleoEngine()
  const { addTileset, addSpriteAnimAsset } = useAssetLibrary()
  return useCallback(async (files: File[]) => {
    const items: ImageImportItem[] = []
    const pixels: Pixels[] = []
    for (const file of files) {
      const read = await readImagePixels(file)
      if (!read) { Logger.error(`"${file.name}" is not an image the browser can read`, 'Studio'); continue }
      items.push({ file, url: read.url, width: read.pixels.width, height: read.pixels.height, guess: guessGrid(read.pixels) })
      pixels.push(read.pixels as Pixels)
    }
    const twoD = twoDOf(projectSettings)
    const choices = await requestImageImport(items, item => imageImportPlan(item, twoD))
    if (!choices) return []
    const out: ImportedImage[] = []
    for (let i = 0; i < items.length; i++) {
      const { file } = items[i], choice = choices[i]
      const imported = await importAtlasImage(file, event => eventEmitter.emit(event as any), { pixelArt: choice.pixelArt })
      if (!imported) continue
      if (choice.kind === 'texture') { out.push({ kind: 'texture', textureId: imported.textureId, tileset: null }); continue }
      const name = imported.textureId.replace(/\.[^./\\]+$/, '') || imported.textureId
      const whole = choice.kind === 'sprite'
      const asset = buildTilesetAsset(name, imported.textureId, imported.width, imported.height, {
        tileWidth: whole ? imported.width : choice.tileWidth,
        tileHeight: whole ? imported.height : choice.tileHeight,
        pixelsPerUnit: choice.pixelsPerUnit,
      })
      asset.thumbnail = renderTilesetThumbnail(asset) ?? undefined
      addTileset(asset)
      out.push({ kind: choice.kind, textureId: imported.textureId, tileset: asset })
      // A character sheet: its rows as the clips of a sprite animation on the new tileset.
      if (choice.kind === 'sheet' && choice.animations) {
        const anim = spriteAnimFromSheet(name, asset.id, sheetRows(asset.columns, asset.rows, emptyRects(pixels[i], tileRects(asset))))
        if (anim) {
          addSpriteAnimAsset(anim)
          Logger.info(`Sprite animation "${anim.name}" made from ${file.name}: ${anim.set.clips.length} clip${anim.set.clips.length === 1 ? '' : 's'}, one a row`, 'Studio')
        }
      }
    }
    const made = out.filter(o => o.tileset).length
    if (made) Logger.info(`${made} tileset${made === 1 ? '' : 's'} made from ${made === 1 ? 'an image' : 'images'}: in Assets, ready to drop into the view`, 'Studio')
    return out
  }, [eventEmitter, projectSettings, addTileset, addSpriteAnimAsset])
}
