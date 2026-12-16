import { describe, it, expect } from 'vitest'
import {
  FIT_VIEW, FRAME_MARGIN, MAX_FRAME_ZOOM, UI_FRAME_PRESETS, fitScale, framePreset, hasSafeArea, panelToFrame, placeFrame,
  safeRect, zoomViewAt,
} from '../src/features/gameUi/uiFrame'
import { DEFAULT_EDITOR_PREFS, parseEditorPrefs } from '../src/features/options/editorPrefs'

// UI mode's device frame: an application's UI authored for a chosen screen, fitted in the viewport panel, zoomed about
// the cursor and panned; the arithmetic is pure, so it is pinned here.

const hd = framePreset('1080p')!

describe('the device frame', () => {
  it('knows its presets by id, and none for the viewport or an unknown id', () => {
    expect(hd.width).toBe(1920)
    expect(framePreset('viewport')).toBeNull()
    expect(framePreset('nope')).toBeNull()
    expect(new Set(UI_FRAME_PRESETS.map(p => p.id)).size).toBe(UI_FRAME_PRESETS.length)
  })

  it('fits the frame in the panel with a margin, centred', () => {
    const p = placeFrame(1000 + FRAME_MARGIN * 2, 1000, hd, FIT_VIEW)
    expect(p.scale).toBeCloseTo(1000 / 1920)
    expect(p.left).toBeCloseTo(FRAME_MARGIN)
    expect(p.top).toBeCloseTo((1000 - 1080 * p.scale) / 2)
    expect(fitScale(0, 0, hd)).toBeGreaterThan(0)
  })

  it('zooms about the cursor: the UI pixel under it stays under it', () => {
    const before = placeFrame(800, 600, hd, FIT_VIEW)
    const at = panelToFrame(before, 300, 200)
    const view = zoomViewAt(800, 600, hd, FIT_VIEW, 2, 300, 200)
    expect(view.zoom).toBe(2)
    const after = placeFrame(800, 600, hd, view)
    const still = panelToFrame(after, 300, 200)
    expect(still.x).toBeCloseTo(at.x)
    expect(still.y).toBeCloseTo(at.y)
  })

  it('clamps the zoom, and keeps the cursor fixed at the clamp', () => {
    const view = zoomViewAt(800, 600, hd, { zoom: MAX_FRAME_ZOOM, panX: 0, panY: 0 }, 10, 100, 100)
    expect(view.zoom).toBe(MAX_FRAME_ZOOM)
    expect(view.panX).toBeCloseTo(0)
  })

  it('draws the safe area only where a screen has one', () => {
    const phone = framePreset('phone')!
    expect(hasSafeArea(phone)).toBe(true)
    expect(hasSafeArea(hd)).toBe(false)
    expect(safeRect(phone)).toEqual({ x: 0, y: 47, width: 390, height: 844 - 47 - 34 })
  })

  it('is kept as an editor preference, the viewport by default, the safe area shown', () => {
    expect(DEFAULT_EDITOR_PREFS.uiFrame).toBe('viewport')
    expect(parseEditorPrefs({ uiFrame: 'phone' }).uiFrame).toBe('phone')
    expect(parseEditorPrefs({ uiFrame: '../x' }).uiFrame).toBe('viewport')
    expect(parseEditorPrefs({ uiSafeArea: false }).uiSafeArea).toBe(false)
    expect(parseEditorPrefs({}).uiSafeArea).toBe(true)
  })
})
