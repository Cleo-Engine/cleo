// The UI in a captured frame (a movie's, an agent's screenshot), drawn by the page itself: a copy of the live UI
// layer is laid out inside a `<canvas layoutsubtree>` and drawn into it with `drawElementImage` (HTML-in-Canvas), so a
// capture shows exactly what the page shows, every style included, with no second painter to keep in step. Chromium
// exposes it behind `--enable-blink-features=CanvasDrawElement`, which Studio's desktop app turns on; elsewhere a capture
// has no UI, and says so.
//
// What the probe found (Electron 45, 2026-12-07): the element must be a DIRECT child of the canvas drawing it; the
// canvas must be rendered on the page (off-screen, `opacity: 0` or `visibility: hidden` draw nothing) but may be clipped
// to nothing (`clip-path: inset(100%)`); a new child can be drawn one animation frame later (before that the draw throws
// "No cached paint record"); the canvas's CSS size maps onto its bitmap, so a layer laid out at the application's size
// draws scaled to the frame's pixels; a draw costs well under a millisecond after the first.

import { copyCanvasPictures } from '../../utils/renderTexturePictures'

/** The UI layer's root element: what a capture copies. */
export const UI_LAYER_SELECTOR = '[data-cleo-ui-layer]'

interface ElementDrawing { drawElementImage(element: Element, x: number, y: number, w?: number, h?: number): unknown }

/** Whether this page can draw its own elements into a canvas. */
export function elementCaptureSupported(): boolean {
  return typeof CanvasRenderingContext2D !== 'undefined' && 'drawElementImage' in CanvasRenderingContext2D.prototype
}

let host: HTMLCanvasElement | null = null

/** The capture canvas: on the page, so its children are laid out and snapshotted, but clipped to nothing. */
function captureCanvas(): HTMLCanvasElement {
  if (host && host.isConnected) return host
  host = document.createElement('canvas')
  host.setAttribute('layoutsubtree', '')
  host.setAttribute('aria-hidden', 'true')
  host.dataset.cleoUiCapture = ''
  host.style.cssText = 'position:fixed;left:0;top:0;pointer-events:none;clip-path:inset(100%);z-index:-1;'
  document.body.appendChild(host)
  return host
}

const nextFrame = () => new Promise<void>(resolve => {
  // A hidden window may not run animation frames: a timer stands in.
  const timer = setTimeout(resolve, 50)
  requestAnimationFrame(() => { clearTimeout(timer); resolve() })
})

/**
 * Draw the UI layer `layer` (laid out `layoutWidth` x `layoutHeight` CSS pixels) over the frame already in `target`,
 * scaled to cover it. Resolves false, drawing nothing, when the page cannot draw elements or there is nothing to draw.
 */
export async function drawUILayerOver(
  target: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  layer: Element | null,
  layoutWidth: number,
  layoutHeight: number,
): Promise<boolean> {
  if (!layer || !elementCaptureSupported() || layoutWidth <= 0 || layoutHeight <= 0) return false
  const width = target.canvas.width, height = target.canvas.height
  const canvas = captureCanvas()
  if (canvas.width !== width) canvas.width = width
  if (canvas.height !== height) canvas.height = height
  canvas.style.width = `${layoutWidth}px`
  canvas.style.height = `${layoutHeight}px`

  // A copy of the layer as it is now: the sync pass writes every style inline, so the copy looks the same.
  const copy = layer.cloneNode(true) as HTMLElement
  copyCanvasPictures(layer, copy)
  copy.style.position = 'absolute'
  copy.style.left = '0'
  copy.style.top = '0'
  copy.style.width = `${layoutWidth}px`
  copy.style.height = `${layoutHeight}px`
  canvas.replaceChildren(copy)
  await Promise.all(Array.from(copy.querySelectorAll('img'), img => img.decode().catch(() => undefined)))

  const ctx = canvas.getContext('2d')
  if (!ctx) { canvas.replaceChildren(); return false }
  // Drawn once the page has painted the copy: a frame or two after it went in.
  let drawn = false
  for (let attempt = 0; attempt < 4 && !drawn; attempt++) {
    await nextFrame()
    ctx.clearRect(0, 0, width, height)
    ctx.drawImage(target.canvas as CanvasImageSource, 0, 0)
    try {
      (ctx as unknown as ElementDrawing).drawElementImage(copy, 0, 0)
      drawn = true
    } catch { /* no paint record yet */ }
  }
  canvas.replaceChildren()
  if (!drawn) return false
  target.drawImage(canvas, 0, 0)
  return true
}
