import { useSyncExternalStore } from 'react'
import { pixelsOfImage, type GridGuess, type Pixels } from '../../utils/gridGuess'

// Images brought into a 2D project, asked about one at a time (ImageImportModal) as models are: what each one is (a
// plain texture, one sprite, a sheet of tiles or frames), how it is cut, how big its pixels are, and whether it is
// pixel art. The modal answers through this store, so whatever imports (the Assets panel, a drop on the view) waits
// on one promise.

/** What an image becomes: a texture only, one sprite (a tileset of one tile), or a sheet cut into a grid. */
export type ImageImportKind = 'texture' | 'sprite' | 'sheet'

export interface ImageImportChoice {
  kind: ImageImportKind
  tileWidth: number
  tileHeight: number
  /** Art pixels per world unit: a sprite of `tileWidth` pixels is `tileWidth / pixelsPerUnit` units wide. */
  pixelsPerUnit: number
  /** Unfiltered with no mipmaps, so every pixel stays a crisp square. */
  pixelArt: boolean
  /** A sheet of a character's frames also makes a sprite animation: a clip a row, as long as its pictures run. */
  animations?: boolean
}

/** One image waiting for its choice. */
export interface ImageImportItem {
  file: File
  /** An object URL of the file, for the preview (the store revokes it). */
  url: string
  width: number
  height: number
  guess: GridGuess
}

/** The choice an image starts with: what its grid guess read it as, sized by the project's 2D settings. */
export function imageImportPlan(item: Pick<ImageImportItem, 'width' | 'height' | 'guess'>,
                                twoD: { pixelsPerUnit: number; pixelArt: boolean }): ImageImportChoice {
  const { guess } = item
  // A large picture with no transparency is a backdrop or a material's texture, not a sprite.
  const picture = guess.kind === 'single' && item.width * item.height > 1024 * 1024
  return {
    kind: picture ? 'texture' : guess.kind === 'single' ? 'sprite' : 'sheet',
    tileWidth: guess.tileWidth,
    tileHeight: guess.tileHeight,
    pixelsPerUnit: twoD.pixelsPerUnit,
    pixelArt: twoD.pixelArt,
    // Sprites floating in their cells are a character's frames, each row an animation; tiles edge to edge are not.
    ...(guess.kind === 'frames' ? { animations: true } : {}),
  }
}

/** How many whole cells of `tile` fit across `extent` (a sheet cut with no margin or spacing). */
export const cellsAcross = (extent: number, tile: number) => (tile > 0 ? Math.max(1, Math.floor(extent / tile)) : 1)

/** A short account of what a choice makes, for the modal and its tests. */
export function describeChoice(choice: ImageImportChoice, width: number, height: number): string {
  if (choice.kind === 'texture') return 'A texture only: for a material, a backdrop or a tileset made later.'
  const units = (px: number) => `${Math.round((px / choice.pixelsPerUnit) * 100) / 100}`
  if (choice.kind === 'sprite') return `One sprite, ${units(width)} × ${units(height)} units.`
  const n = cellsAcross(width, choice.tileWidth) * cellsAcross(height, choice.tileHeight)
  return `${n} cell${n === 1 ? '' : 's'} of ${choice.tileWidth} × ${choice.tileHeight} px, each ${units(choice.tileWidth)} × ${units(choice.tileHeight)} units.`
}

// --- the store the modal reads ------------------------------------------------------------------------------

interface Pending {
  items: ImageImportItem[]
  defaults: (item: ImageImportItem) => ImageImportChoice
  resolve: (choices: ImageImportChoice[] | null) => void
}

let pending: Pending | null = null
const listeners = new Set<() => void>()
const notify = () => listeners.forEach(l => l())

/**
 * Ask about `items` in the modal. Resolves with a choice per item, in order, or null when the import is cancelled.
 * A second request while one is open waits for it.
 */
export function requestImageImport(items: ImageImportItem[], defaults: Pending['defaults']): Promise<ImageImportChoice[] | null> {
  if (!items.length) return Promise.resolve([])
  const open = (): Promise<ImageImportChoice[] | null> => new Promise(resolve => {
    pending = { items, defaults, resolve: choices => { pending = null; notify(); resolve(choices) } }
    notify()
  })
  if (!pending) return open()
  // One at a time: wait for the open one to close.
  return new Promise(resolve => {
    const wait = () => { if (!pending) { listeners.delete(wait); open().then(resolve) } }
    listeners.add(wait)
  })
}

/** The open request, for the modal. */
export function usePendingImageImport(): Pending | null {
  return useSyncExternalStore(
    l => { listeners.add(l); return () => { listeners.delete(l) } },
    () => pending,
  )
}

// --- reading an image ---------------------------------------------------------------------------------------

/** The file's pixels, decoded in the browser; null when it is not an image it can read. */
export async function readImagePixels(file: File): Promise<{ url: string; pixels: Pixels } | null> {
  const url = URL.createObjectURL(file)
  try {
    const image = new Image()
    image.src = url
    await image.decode()
    const pixels = pixelsOfImage(image)
    if (!pixels) { URL.revokeObjectURL(url); return null }
    return { url, pixels }
  } catch {
    URL.revokeObjectURL(url)
    return null
  }
}
