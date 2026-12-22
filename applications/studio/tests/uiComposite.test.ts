import { describe, it, expect, afterEach, vi } from 'vitest'
import { UIRootNode, UIPanelNode } from 'cleo'
import {
  compositeCaptureCount, compositeDensity, compositeRootOf, clearCompositeCaptures, setCompositeSupportedForTest,
  stepComposites,
} from '../src/features/ui/uiComposite'
import { UI_FONT } from '../src/features/ui/uiTypes'
import { isUserTexture } from '../src/features/assets/VfsContext'

// Round 9 in the UI layer: a world panel's elements copied into a canvas of their own, drawn there a frame later
// (HTML-in-Canvas), and handed to the engine as the picture it shows in the frame. The page here is a fake: the test
// environment has no DOM.

afterEach(() => {
  clearCompositeCaptures()
  setCompositeSupportedForTest(null)
  vi.unstubAllGlobals()
})

/** A page whose canvases record what is drawn into them. */
function fakePage() {
  const drawn: unknown[] = []
  const canvases: any[] = []
  const ctx = { clearRect() {}, drawElementImage(el: unknown) { drawn.push(el) } }
  vi.stubGlobal('document', {
    createElement: () => {
      const c: any = { width: 0, height: 0, style: {}, dataset: {}, children: [] as unknown[], removed: false,
        setAttribute() {}, getContext: () => ctx, replaceChildren(...k: unknown[]) { c.children = k }, remove() { c.removed = true } }
      canvases.push(c)
      return c
    },
    body: { appendChild() {} },
  })
  vi.stubGlobal('devicePixelRatio', 1)
  setCompositeSupportedForTest(true)
  return { drawn, canvases }
}

/** A panel's element: its copies are plain records of their style. */
function fakeBox() {
  return { querySelectorAll: () => [], cloneNode: () => ({ style: {} as Record<string, string>, inert: false, querySelectorAll: () => [], removeAttribute() {} }) } as unknown as HTMLElement
}

function worldRoot() {
  const root = new UIRootNode('Plate', 'world')
  root.depthComposite = true
  const uploads: number[][] = []
  const ended: number[] = []
  ;(root as any)._uploadComposite = (_src: unknown, w: number, h: number) => uploads.push([w, h])
  ;(root as any)._endComposite = () => ended.push(1)
  // Its rect is its reference resolution once solved.
  root.solveRoot(1280, 720, 1, null, false, 10)
  return { root, uploads, ended }
}

describe('a world panel drawn into the frame', () => {
  it('belongs to the world root above it, when that root asks', () => {
    const { root } = worldRoot()
    const panel = new UIPanelNode('p')
    root.addChild(panel)
    expect(compositeRootOf(panel)).toBe(root)
    root.depthComposite = false
    expect(compositeRootOf(panel)).toBeNull()
  })

  it('is drawn at its size on screen, in half steps, within bounds', () => {
    expect(compositeDensity(1, 1)).toBe(1)
    expect(compositeDensity(1.1, 2)).toBe(2.5)
    expect(compositeDensity(0.2, 1)).toBe(1)
    expect(compositeDensity(9, 2)).toBe(4)
  })

  it('copies its elements, draws the copy the next frame, and hands the picture to the engine', () => {
    const page = fakePage()
    const { root, uploads } = worldRoot()
    const roots = new Map([[root.id, { node: root, box: fakeBox() }]])
    stepComposites(roots, new Set([root.id]), true)
    expect(compositeCaptureCount()).toBe(1)
    expect(page.drawn.length).toBe(0)
    expect(page.canvases[0].width).toBe(200)
    // Outside the UI layer, it carries the layer's text: a world panel reads as the HUD does.
    expect(page.canvases[0].style.fontFamily).toBe(UI_FONT.family)
    // The next frame: last frame's copy, painted since, is drawn and sent.
    stepComposites(roots, new Set(), true)
    expect(page.drawn.length).toBe(1)
    expect(uploads).toEqual([[200, 60]])
    // Nothing changed: nothing is drawn again.
    stepComposites(roots, new Set(), true)
    expect(page.drawn.length).toBe(1)
    // Changing every frame, it is still drawn every frame, a frame behind.
    stepComposites(roots, new Set([root.id]), true)
    stepComposites(roots, new Set([root.id]), true)
    expect(page.drawn.length).toBe(2)
  })

  it('never files its picture among the textures of the project', () => {
    // A running application makes one per world panel; the asset library mirrors the TextureManager's textures.
    expect(isUserTexture('__uiComposite:3f2a:7')).toBe(false)
    expect(isUserTexture('Crate.png')).toBe(true)
  })

  it('goes back over the frame where the page cannot draw it, or the game stops', () => {
    fakePage()
    const { root, ended } = worldRoot()
    const roots = new Map([[root.id, { node: root, box: fakeBox() }]])
    stepComposites(roots, new Set([root.id]), true)
    stepComposites(roots, new Set(), false)
    expect(ended.length).toBe(1)
    expect(compositeCaptureCount()).toBe(0)
    setCompositeSupportedForTest(false)
    stepComposites(roots, new Set([root.id]), true)
    expect(ended.length).toBe(2)
    expect(compositeCaptureCount()).toBe(0)
  })
})
