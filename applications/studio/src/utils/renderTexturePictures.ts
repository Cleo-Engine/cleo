import { TextureManager } from 'cleo'

// A Render Texture's picture on the page: a UI Image showing one, its Texture tab, a slot's tile. The GPU holds it, so
// it is read back (TextureManager.readRenderTexture) into one canvas per texture that all of them draw from, a few
// times a second: enough for a picture-in-picture, and a camera that draws only while it is seen then draws no more
// often than that.

/** Milliseconds between two readings of one texture. */
export const PICTURE_READ_MS = 66

export interface RenderTexturePicture {
  readonly canvas: HTMLCanvasElement
  /** Moves with every new picture; 0 before the first. */
  readonly version: number
}

interface Feed { canvas: HTMLCanvasElement; version: number; reading: boolean; readAt: number }
const feeds = new Map<string, Feed>()

/** Whether `id` is a texture a camera draws, whose picture has to be read back to be shown on the page. */
export const isLiveTexture = (id: string | null | undefined): id is string => !!id && !!TextureManager.Instance.renderTexture(id)

/**
 * The latest picture of Render Texture `id`, asking for the next one when it is due. Call it every frame the picture
 * shows; nothing is read while nobody does. Null when `id` is not one.
 */
export function renderTexturePicture(id: string, now = performance.now()): RenderTexturePicture | null {
  if (!isLiveTexture(id)) { feeds.delete(id); return null }
  let feed = feeds.get(id)
  if (!feed) feeds.set(id, feed = { canvas: document.createElement('canvas'), version: 0, reading: false, readAt: -Infinity })
  if (!feed.reading && now - feed.readAt >= PICTURE_READ_MS) {
    const f = feed
    f.reading = true
    f.readAt = now
    void TextureManager.Instance.readRenderTexture(id).then(picture => {
      f.reading = false
      if (!picture) return
      if (f.canvas.width !== picture.width || f.canvas.height !== picture.height) { f.canvas.width = picture.width; f.canvas.height = picture.height }
      f.canvas.getContext('2d')?.putImageData(picture, 0, 0)
      f.version++
    })
  }
  return feed
}

/** Copy what the canvases under `from` show onto the same canvases under `to`, its clone: cloning leaves them blank. */
export function copyCanvasPictures(from: Element, to: Element): void {
  const sources = from.querySelectorAll('canvas'), copies = to.querySelectorAll('canvas')
  sources.forEach((source, i) => { if (source.width && source.height) copies[i]?.getContext('2d')?.drawImage(source, 0, 0) })
}
