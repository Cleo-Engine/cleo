import { describe, it, expect } from 'vitest'
import { mat4 } from 'gl-matrix'
import {
  CARD_EDGE, CARD_EDGE_2D, CARD_GAP, CARD_MARGIN, CARD_PICTURE_WIDTH, aspectLabel, cardPictureSize, placeCameraCard, projectToView,
} from '../src/features/cameraPreviewPlacement'

// The camera preview card (CameraPreviewOverlay.tsx): beside the selected camera on screen, never over it, never out
// of the view, and in the corner while the camera is off screen, so selecting a camera in the tree still shows it.

const VIEW = { w: 1200, h: 700 }

describe('where the camera preview card goes', () => {
  it('sits right of the camera, centred on it', () => {
    const at = placeCameraCard({ x: 300, y: 350, inFront: true }, 288, 184, VIEW.w, VIEW.h)!
    expect(at).toEqual({ left: 300 + CARD_GAP, top: 350 - 92, docked: false })
  })

  it('keeps clear of the camera\'s gizmo', () => {
    const at = placeCameraCard({ x: 300, y: 350, inFront: true }, 288, 184, VIEW.w, VIEW.h, 60)!
    expect(at.left).toBe(300 + 60 + CARD_GAP)
    const left = placeCameraCard({ x: 1000, y: 350, inFront: true }, 288, 184, VIEW.w, VIEW.h, 60)!
    expect(left.left + 288).toBe(1000 - 60 - CARD_GAP)
  })

  it('goes left of the camera when the right has no room, not over it', () => {
    const at = placeCameraCard({ x: 1100, y: 350, inFront: true }, 288, 184, VIEW.w, VIEW.h)!
    expect(at.left).toBe(1100 - CARD_GAP - 288)
    expect(at.left + 288).toBeLessThan(1100)
  })

  it('stays inside the view near its top and bottom edges, clear of the toolbar and the scale bar', () => {
    const top = placeCameraCard({ x: 300, y: 10, inFront: true }, 288, 184, VIEW.w, VIEW.h)!
    expect(top.top).toBe(CARD_EDGE)
    const bottom = placeCameraCard({ x: 300, y: 695, inFront: true }, 288, 184, VIEW.w, VIEW.h)!
    expect(bottom.top).toBe(VIEW.h - 184 - CARD_EDGE)
  })

  it('docks in the bottom-right corner while the camera is behind the view or off it', () => {
    const corner = { left: VIEW.w - 288 - CARD_MARGIN, top: VIEW.h - 184 - CARD_EDGE, docked: true }
    expect(placeCameraCard({ x: 300, y: 350, inFront: false }, 288, 184, VIEW.w, VIEW.h)).toEqual(corner)
    expect(placeCameraCard({ x: -40, y: 350, inFront: true }, 288, 184, VIEW.w, VIEW.h)).toEqual(corner)
    expect(placeCameraCard(null, 288, 184, VIEW.w, VIEW.h)).toEqual(corner)
  })

  it('stands higher in a 2D view, clear of its scale bar and readout', () => {
    expect(placeCameraCard(null, 288, 184, VIEW.w, VIEW.h, 0, CARD_EDGE_2D)!.top).toBe(VIEW.h - 184 - CARD_EDGE_2D)
  })

  it('is left out of a view it does not fit', () => {
    expect(placeCameraCard({ x: 50, y: 50, inFront: true }, 288, 184, 200, 700)).toBeNull()
  })

  it('places on whole pixels, so the frame and the picture the renderer draws line up', () => {
    const at = placeCameraCard({ x: 300.4, y: 350.7, inFront: true }, 288, 183, VIEW.w, VIEW.h)!
    expect(Number.isInteger(at.left) && Number.isInteger(at.top)).toBe(true)
  })
})

describe('the card picture size', () => {
  it('is the full width at the camera\'s aspect in a roomy view', () => {
    expect(cardPictureSize(16 / 9, 1600, 900)).toEqual({ width: CARD_PICTURE_WIDTH, height: 162 })
  })

  it('narrows in a small view, keeping the aspect', () => {
    const size = cardPictureSize(16 / 9, 500, 900)!
    expect(size.width).toBe(200)
    expect(size.height).toBe(112)
  })

  it('keeps a tall picture within the view\'s height', () => {
    const size = cardPictureSize(9 / 16, 1600, 600)!
    expect(size.height).toBeLessThanOrEqual(600 * 0.45)
    expect(size.width / size.height).toBeCloseTo(9 / 16, 1)
  })

  it('is none in a view too small for one', () => {
    expect(cardPictureSize(16 / 9, 100, 80)).toBeNull()
  })
})

describe('the camera on the view', () => {
  it('projects a point in front of the camera into the view, and flags one behind it', () => {
    const proj = mat4.perspective(mat4.create(), Math.PI / 3, 2, 0.1, 100)
    const view = mat4.lookAt(mat4.create(), [0, 0, 0], [0, 0, -1], [0, 1, 0])
    const viewProj = mat4.multiply(mat4.create(), proj, view)
    expect(projectToView(viewProj, [0, 0, -5], 800, 400)).toEqual({ x: 400, y: 200, inFront: true })
    expect(projectToView(viewProj, [0, 0, 5], 800, 400).inFront).toBe(false)
  })
})

describe('the aspect label', () => {
  it('names the common ratios and writes the others out', () => {
    expect(aspectLabel(288, 162)).toBe('16:9')
    expect(aspectLabel(288, 216)).toBe('4:3')
    expect(aspectLabel(185, 100)).toBe('1.85:1')
  })
})
