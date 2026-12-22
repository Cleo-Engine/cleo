import type { UINode, UIRootNode } from 'cleo'
import { elementCaptureSupported } from './uiElementCapture'
import { UI_FONT, isUI } from './uiTypes'
import { copyCanvasPictures } from '../../utils/renderTexturePictures'

// World panels drawn INTO the application's frame (UIRootNode.depthComposite), so the world in front of them hides
// them: a nameplate behind a wall. The page draws a copy of the panel's elements into a canvas of its own
// (HTML-in-Canvas, as a movie's frames are: uiElementCapture.ts) whenever they change, and hands the picture to the
// engine, which shows it as a depth-tested quad over exactly where the panel is. The panel's own elements stay on the
// page, unseen, for the pointer and the focus; the copy carries their look, the focus ring included. Only while the
// application runs, and only where the page can draw its elements: elsewhere the panel draws over the frame as it
// always did.

/** A composited panel's canvas, and the copy of its elements drawn into it. */
interface Capture {
  canvas: HTMLCanvasElement
  copy: HTMLElement | null
  /** The copy went in and is drawn once the page has painted it, the next frame. */
  pending: boolean
  /** Device pixels per panel unit the canvas is drawn at. */
  density: number
  seen: number
}

const captures = new Map<string, Capture>()
let frame = 0
let supported: boolean | null = null

/** Whether this page can draw its own elements into a canvas (checked once). */
export function compositeSupported(): boolean {
  supported ??= typeof document !== 'undefined' && elementCaptureSupported()
  return supported
}

/** For tests: pretend the page can, or cannot, draw its elements. */
export function setCompositeSupportedForTest(on: boolean | null): void { supported = on }

/** The world root a node is drawn into the frame with, when that root asks to be: else null. */
export function compositeRootOf(node: UINode): UIRootNode | null {
  for (let n: UINode | null = node; n && String(n.nodeType).startsWith('ui'); n = n.parent as UINode | null)
    if (isUI(n, 'uiRoot') && n.space === 'world') return n.wantsComposite ? n : null
  return null
}

/** Device pixels per panel unit to draw a panel at: its scale on screen, in half steps, so a moving camera re-draws rarely. */
export function compositeDensity(scaleFactor: number, dpr: number): number {
  return Math.min(4, Math.max(1, Math.ceil(Math.max(0.01, scaleFactor) * dpr * 2) / 2))
}

/**
 * The canvas a panel is drawn in: on the page, so its copy is laid out and painted, but clipped to nothing. It sits
 * outside the UI layer, so it carries the layer's text itself: what its elements inherit there, they inherit here.
 */
function makeCanvas(): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  canvas.setAttribute('layoutsubtree', '')
  canvas.setAttribute('aria-hidden', 'true')
  canvas.dataset.cleoUiComposite = ''
  canvas.style.cssText = 'position:fixed;left:0;top:0;pointer-events:none;clip-path:inset(100%);z-index:-1;'
  canvas.style.fontFamily = UI_FONT.family
  canvas.style.fontSize = `${UI_FONT.size}px`
  canvas.style.lineHeight = UI_FONT.lineHeight
  document.body.appendChild(canvas)
  return canvas
}

/** A copy of the panel's element laid out flat at its own size: no projection, no fade, nothing to focus or find. */
function copyOf(box: HTMLElement, width: number, height: number): HTMLElement {
  const copy = box.cloneNode(true) as HTMLElement
  copy.inert = true
  for (const el of [copy, ...Array.from(copy.querySelectorAll<HTMLElement>('[data-ui-id],[tabindex]'))]) {
    el.removeAttribute('data-ui-id')
    el.removeAttribute('tabindex')
  }
  const s = copy.style
  s.position = 'absolute'
  s.left = '0'
  s.top = '0'
  s.transform = 'none'
  s.opacity = '1'
  s.display = 'block'
  s.width = `${width}px`
  s.height = `${height}px`
  copyCanvasPictures(box, copy)
  return copy
}

interface ElementDrawing { drawElementImage(element: Element, x: number, y: number): unknown }

/** A world root's engine half for this, which the engine keeps out of a script's typings. */
interface CompositeHooks {
  _uploadComposite(source: TexImageSource, width: number, height: number): void
  _endComposite(): void
}
const hooks = (node: UIRootNode) => node as unknown as CompositeHooks

/**
 * Bring every composited panel's picture up to date, once per frame after the layer's writes. `roots` are the
 * world roots' elements by id; `changed` the ids of those whose elements changed this frame. A panel's picture is the
 * copy taken a frame earlier, which the page has painted since: one frame behind its elements, never blank.
 */
export function stepComposites(roots: ReadonlyMap<string, { node: UIRootNode; box: HTMLElement }>, changed: ReadonlySet<string>, interactive: boolean): void {
  frame++
  const can = interactive && compositeSupported()
  for (const [id, { node, box }] of roots) {
    if (!can || !node.wantsComposite) { hooks(node)._endComposite(); continue }
    let cap = captures.get(id)
    if (!cap) { cap = { canvas: makeCanvas(), copy: null, pending: false, density: 0, seen: frame }; captures.set(id, cap) }
    cap.seen = frame
    const ctx = cap.canvas.getContext('2d')
    if (!ctx) continue
    // Last frame's copy, painted since: into the canvas, and on to the engine.
    if (cap.pending && cap.copy) {
      try {
        ctx.clearRect(0, 0, cap.canvas.width, cap.canvas.height);
        (ctx as unknown as ElementDrawing).drawElementImage(cap.copy, 0, 0)
        hooks(node)._uploadComposite(cap.canvas, cap.canvas.width, cap.canvas.height)
        cap.pending = false
      } catch { /* not painted yet: the next frame */ }
    }
    const density = compositeDensity(node.scaleFactor, typeof devicePixelRatio === 'number' ? devicePixelRatio : 1)
    if (!changed.has(id) && cap.copy && density === cap.density) continue
    // Its elements changed (or it is new, or its size on screen did): a fresh copy, drawn next frame.
    const { width, height } = node.rect
    if (width <= 0 || height <= 0) continue
    const scale = Math.min(density, 2048 / Math.max(width, height))
    cap.density = density
    cap.canvas.width = Math.max(1, Math.round(width * scale))
    cap.canvas.height = Math.max(1, Math.round(height * scale))
    cap.canvas.style.width = `${width}px`
    cap.canvas.style.height = `${height}px`
    cap.copy = copyOf(box, width, height)
    cap.canvas.replaceChildren(cap.copy)
    cap.pending = true
  }
  // A panel no longer drawn by this layer: its canvas goes (the engine lets its picture go with its root).
  for (const [id, cap] of captures) {
    if (cap.seen === frame) continue
    cap.canvas.remove()
    captures.delete(id)
  }
}

/** Stop drawing every panel into the frame: the layer that drew them goes (Play stopping). */
export function clearCompositeCaptures(): void {
  for (const cap of captures.values()) cap.canvas.remove()
  captures.clear()
}

/** How many panels this page is drawing into the frame: for tests. */
export function compositeCaptureCount(): number { return captures.size }
