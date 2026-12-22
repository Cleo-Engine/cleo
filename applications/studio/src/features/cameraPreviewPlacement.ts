// Where the camera preview card goes (CameraPreviewOverlay.tsx) and how big it is: beside the selected camera on screen,
// or in the view's bottom-right corner while the camera is off screen or behind the view. Pure, so it is tested alone.

/** The least distance the card keeps from the view's left and right edges, in CSS pixels. */
export const CARD_MARGIN = 8
/**
 * The least distance it keeps from the view's top and bottom: clear of the viewport's toolbar along the top and its
 * scale bar in the bottom-right corner, which stay readable.
 */
export const CARD_EDGE = 44
/** The same from the bottom of a 2D view, whose scale bar stands above the pointer's readout. */
export const CARD_EDGE_2D = 76
/** The gap between the camera's gizmo on screen and the card beside it. */
export const CARD_GAP = 16
/** The height of the card's title bar, above the picture. */
export const CARD_HEADER = 22
/** The picture's width when the view has room for it. */
export const CARD_PICTURE_WIDTH = 288

/** The camera's position on the view: CSS pixels from its top-left, and whether it is in front of the view's camera. */
export interface CardAnchor { x: number; y: number; inFront: boolean }

/** The card's top-left in the view, and whether it sits in the corner rather than beside the camera. */
export interface CardPlace { left: number; top: number; docked: boolean }

/**
 * The picture's size for a view of `viewWidth` x `viewHeight` showing a camera at `aspect` (width over height):
 * {@link CARD_PICTURE_WIDTH} wide, narrower in a small view (at most 40% of its width, its height at most 45% of the
 * view's), whole pixels. Null when the view has no room for any.
 */
export function cardPictureSize(aspect: number, viewWidth: number, viewHeight: number): { width: number; height: number } | null {
  if (!(aspect > 0) || !Number.isFinite(aspect)) return null
  let width = Math.min(CARD_PICTURE_WIDTH, viewWidth * 0.4)
  let height = width / aspect
  const tallest = viewHeight * 0.45 - CARD_HEADER
  if (height > tallest) { height = tallest; width = height * aspect }
  width = Math.floor(width)
  height = Math.floor(height)
  return width >= 48 && height >= 32 ? { width, height } : null
}

/**
 * Where a card `width` x `height` (title bar included) goes in a view `viewWidth` x `viewHeight`: right of the camera,
 * centred on it, or left of it when the right has no room; kept {@link CARD_MARGIN} inside the view's sides and
 * {@link CARD_EDGE} inside its top and bottom. `clearance` is
 * how far from the camera its gizmo reaches (app-kit gizmoReachPixels): the card keeps {@link CARD_GAP} past it, so
 * it never covers a handle. `bottom` is what it keeps from the view's bottom instead. Docked in the bottom-right corner
 * when the camera is behind the view or off it. Null when the card does not fit the view at all.
 */
export function placeCameraCard(anchor: CardAnchor | null, width: number, height: number,
  viewWidth: number, viewHeight: number, clearance = 0, bottom = CARD_EDGE): CardPlace | null {
  const maxLeft = viewWidth - width - CARD_MARGIN, maxTop = viewHeight - height - bottom
  if (maxLeft < CARD_MARGIN || maxTop < CARD_EDGE) return null
  const onScreen = !!anchor && anchor.inFront && anchor.x >= 0 && anchor.x <= viewWidth && anchor.y >= 0 && anchor.y <= viewHeight
  if (!onScreen) return { left: Math.round(maxLeft), top: Math.round(maxTop), docked: true }
  const gap = Math.max(0, clearance) + CARD_GAP
  let left = anchor!.x + gap
  if (left > maxLeft) left = anchor!.x - gap - width
  const top = anchor!.y - height / 2
  const clamp = (v: number, lo: number, hi: number) => Math.round(Math.min(Math.max(v, lo), hi))
  return { left: clamp(left, CARD_MARGIN, maxLeft), top: clamp(top, CARD_EDGE, maxTop), docked: false }
}

/** A world point on a view `width` x `height` through `viewProj` (projection times view, GL clip space). */
export function projectToView(viewProj: ArrayLike<number>, p: ArrayLike<number>, width: number, height: number): CardAnchor {
  const m = viewProj
  const w = m[3] * p[0] + m[7] * p[1] + m[11] * p[2] + m[15]
  if (w <= 1e-6) return { x: 0, y: 0, inFront: false }
  const x = (m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12]) / w
  const y = (m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13]) / w
  return { x: (x + 1) / 2 * width, y: (1 - y) / 2 * height, inFront: true }
}

const NAMED_RATIOS: [number, string][] = [
  [16 / 9, '16:9'], [16 / 10, '16:10'], [4 / 3, '4:3'], [3 / 2, '3:2'], [21 / 9, '21:9'], [1, '1:1'],
  [9 / 16, '9:16'], [10 / 16, '10:16'], [3 / 4, '3:4'], [2 / 3, '2:3'],
]

/** `width` x `height` as an aspect ratio to read: a common one by name (within 1%), else `1.85:1`. */
export function aspectLabel(width: number, height: number): string {
  const r = width / height
  if (!(r > 0) || !Number.isFinite(r)) return ''
  for (const [ratio, name] of NAMED_RATIOS) if (Math.abs(r / ratio - 1) < 0.01) return name
  return `${r.toFixed(2)}:1`
}
