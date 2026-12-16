// UI mode's device frame: the screen an application's UI is laid out for while it is authored. With a frame chosen, the
// UI is solved at that screen's size (not the viewport panel's), drawn in a box of that size scaled to fit the panel,
// and zoomed and panned like a 2D canvas; the safe area a phone's notch or a TV's overscan leaves is drawn over it. The
// frame is an editor preference; zoom and pan are the session's (uiFrameStore.ts). Pure: tested without a DOM.

export interface UIFramePreset {
  id: string
  label: string
  /** The screen in CSS pixels, as the application's UI viewport sees it. */
  width: number
  height: number
  /** Device pixels per CSS pixel: what a Canvas with Constant Physical scaling reads. */
  dpr: number
  /** The safe area's insets, left, top, right, bottom, in CSS pixels: what a notch, a home bar or overscan covers. */
  safe: [number, number, number, number]
}

/** No frame: the UI is laid out for the viewport panel, as the application would be in a window of that size. */
export const VIEWPORT_FRAME = 'viewport'

const NONE: [number, number, number, number] = [0, 0, 0, 0]

export const UI_FRAME_PRESETS: readonly UIFramePreset[] = [
  { id: '1080p', label: '1920 × 1080 · Full HD', width: 1920, height: 1080, dpr: 1, safe: NONE },
  { id: '720p', label: '1280 × 720 · HD', width: 1280, height: 720, dpr: 1, safe: NONE },
  { id: '1440p', label: '2560 × 1440 · QHD', width: 2560, height: 1440, dpr: 1, safe: NONE },
  { id: '4k', label: '3840 × 2160 · 4K', width: 3840, height: 2160, dpr: 1, safe: NONE },
  { id: 'ultrawide', label: '3440 × 1440 · Ultrawide', width: 3440, height: 1440, dpr: 1, safe: NONE },
  { id: 'laptop', label: '1366 × 768 · Laptop', width: 1366, height: 768, dpr: 1, safe: NONE },
  { id: 'deck', label: '1280 × 800 · Handheld', width: 1280, height: 800, dpr: 1, safe: NONE },
  // A TV's title-safe area: 5% in from each edge, where overscan may cut.
  { id: 'tv', label: '1920 × 1080 · TV (title safe)', width: 1920, height: 1080, dpr: 1, safe: [96, 54, 96, 54] },
  // A notched phone held upright and on its side: the status bar and the home bar are out of bounds.
  { id: 'phone', label: '390 × 844 · Phone', width: 390, height: 844, dpr: 3, safe: [0, 47, 0, 34] },
  { id: 'phoneLandscape', label: '844 × 390 · Phone, landscape', width: 844, height: 390, dpr: 3, safe: [47, 0, 47, 21] },
  { id: 'tablet', label: '1024 × 1366 · Tablet', width: 1024, height: 1366, dpr: 2, safe: [0, 24, 0, 20] },
  { id: 'tabletLandscape', label: '1366 × 1024 · Tablet, landscape', width: 1366, height: 1024, dpr: 2, safe: [0, 24, 0, 20] },
]

/** The preset for an id, or null for the viewport (and for an id this Studio does not know). */
export function framePreset(id: string): UIFramePreset | null {
  return UI_FRAME_PRESETS.find(p => p.id === id) ?? null
}

/** How far the frame zooms: from a whole 4K screen in a small panel to a phone's pixels up close. */
export const MIN_FRAME_ZOOM = 0.1
export const MAX_FRAME_ZOOM = 8
/** Room left around a fitted frame, in panel pixels. */
export const FRAME_MARGIN = 24

export function clampFrameZoom(zoom: number): number {
  return Math.min(MAX_FRAME_ZOOM, Math.max(MIN_FRAME_ZOOM, Number.isFinite(zoom) ? zoom : 1))
}

/** The session's view of the frame: zoom 1 is "fit to the panel", pan is in panel pixels from the centred place. */
export interface FrameView {
  zoom: number
  panX: number
  panY: number
}

export const FIT_VIEW: FrameView = { zoom: 1, panX: 0, panY: 0 }

/** Where the frame sits in the panel: its top-left corner and how many panel pixels one UI pixel takes. */
export interface FramePlacement {
  left: number
  top: number
  scale: number
}

/** The scale that fits `frame` in a panel, margin included (never 0). */
export function fitScale(panelW: number, panelH: number, frame: { width: number; height: number }): number {
  const w = Math.max(1, panelW - FRAME_MARGIN * 2)
  const h = Math.max(1, panelH - FRAME_MARGIN * 2)
  return Math.max(1e-3, Math.min(w / frame.width, h / frame.height))
}

/** The frame's placement for a view: fitted, zoomed about the panel's centre, then panned. */
export function placeFrame(panelW: number, panelH: number, frame: { width: number; height: number }, view: FrameView): FramePlacement {
  const scale = fitScale(panelW, panelH, frame) * clampFrameZoom(view.zoom)
  return {
    left: (panelW - frame.width * scale) / 2 + view.panX,
    top: (panelH - frame.height * scale) / 2 + view.panY,
    scale,
  }
}

/**
 * The view after zooming by `factor` about a point of the panel (the cursor), so what is under it stays under it.
 * The zoom is clamped, and the pan follows the zoom that was actually applied.
 */
export function zoomViewAt(panelW: number, panelH: number, frame: { width: number; height: number }, view: FrameView,
  factor: number, px: number, py: number): FrameView {
  const before = placeFrame(panelW, panelH, frame, view)
  const zoom = clampFrameZoom(view.zoom * factor)
  // The UI point under the cursor, then where the new scale would put it without a pan change.
  const ux = (px - before.left) / before.scale
  const uy = (py - before.top) / before.scale
  const after = placeFrame(panelW, panelH, frame, { zoom, panX: view.panX, panY: view.panY })
  return { zoom, panX: view.panX + (px - (after.left + ux * after.scale)), panY: view.panY + (py - (after.top + uy * after.scale)) }
}

/** A point of the panel in the frame's UI pixels (for a drop at the cursor, and for hit tests). */
export function panelToFrame(p: FramePlacement, px: number, py: number): { x: number; y: number } {
  return { x: (px - p.left) / p.scale, y: (py - p.top) / p.scale }
}

/** The safe area as a rect in the frame's UI pixels. */
export function safeRect(preset: UIFramePreset): { x: number; y: number; width: number; height: number } {
  const [l, t, r, b] = preset.safe
  return { x: l, y: t, width: Math.max(0, preset.width - l - r), height: Math.max(0, preset.height - t - b) }
}

/** Whether a preset leaves anything out of its safe area. */
export function hasSafeArea(preset: UIFramePreset): boolean {
  return preset.safe.some(v => v > 0)
}
