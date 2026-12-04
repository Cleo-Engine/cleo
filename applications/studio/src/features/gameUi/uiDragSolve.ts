/**
 * The arithmetic of UI mode's drag tools (UIEditorTools), kept free of React and the DOM so it can be tested.
 *
 * Everything is a delta on `offsetMin` / `offsetMax`. The solve is
 *
 *     minX = parent.x + anchorMin.x * parent.width + offsetMin.x
 *
 * and anchors, parent rect and root scale are fixed for the duration of a drag, so a change in an edge's position IS
 * the change in its offset on pinned and stretched axes alike.
 */

/** Which edges a grip moves. `null` on an axis means "leave it alone". */
export type Grip = { key: string; x: 'min' | 'max' | null; y: 'min' | 'max' | null; cursor: string };

export const GRIPS: Grip[] = [
  { key: 'nw', x: 'min', y: 'min', cursor: 'nwse-resize' },
  { key: 'n', x: null, y: 'min', cursor: 'ns-resize' },
  { key: 'ne', x: 'max', y: 'min', cursor: 'nesw-resize' },
  { key: 'w', x: 'min', y: null, cursor: 'ew-resize' },
  { key: 'e', x: 'max', y: null, cursor: 'ew-resize' },
  { key: 'sw', x: 'min', y: 'max', cursor: 'nesw-resize' },
  { key: 's', x: null, y: 'max', cursor: 'ns-resize' },
  { key: 'se', x: 'max', y: 'max', cursor: 'nwse-resize' },
]

/** Screen pixels within which a dragged edge snaps to a guide, while snapping. */
export const SNAP_PX = 6

/** What a drag knows from its start: the grip (null for the body), the offsets and rect then, and the guides. */
export interface UIDrag {
  grip: Grip | null
  startX: number
  startY: number
  offsetMin: [number, number]
  offsetMax: [number, number]
  /** Root scale: screen pixels per reference unit. */
  scale: number
  /** Guides in the same absolute reference space as the rects: the parent's edges and centre. */
  guidesX: number[]
  guidesY: number[]
  rectX: number
  rectY: number
  rectW: number
  rectH: number
}

/** Snap `value` to the nearest guide within `tolerance`, else return it unchanged. */
export function snapToGuides(value: number, guides: number[], tolerance: number): number {
  let best = value
  let bestDist = tolerance
  for (const g of guides) {
    const d = Math.abs(value - g)
    if (d < bestDist) { bestDist = d; best = g }
  }
  return best
}

/**
 * How far to shift a box whose near edge is at `lo` and far edge at `hi` so one of them sits on a guide: the edge
 * that snaps, the nearer one when both do, and 0 when neither is within `tolerance`. (Comparing raw distances
 * instead let the edge that did not snap, at distance 0, always win, so a body drag never snapped.)
 */
export function edgeSnap(lo: number, hi: number, guides: number[], tolerance: number): number {
  const dLo = snapToGuides(lo, guides, tolerance) - lo
  const dHi = snapToGuides(hi, guides, tolerance) - hi
  const loSnapped = dLo !== 0
  const hiSnapped = dHi !== 0
  if (loSnapped && (!hiSnapped || Math.abs(dLo) <= Math.abs(dHi))) return dLo
  return hiSnapped ? dHi : 0
}

/**
 * The offsets for the pointer at (`clientX`, `clientY`). Snaps edges to the guides only when `snap` is true, which
 * UI mode takes from Alt, as the 3D gizmo does: a plain drag moves freely.
 */
export function solveUIDrag(drag: UIDrag, clientX: number, clientY: number, snap: boolean): { offsetMin: [number, number]; offsetMax: [number, number] } {
  // Screen pixels to reference units. Everything below is in reference units.
  let dx = (clientX - drag.startX) / drag.scale
  let dy = (clientY - drag.startY) / drag.scale
  const tol = snap ? SNAP_PX / drag.scale : 0

  const { grip } = drag
  const min: [number, number] = [...drag.offsetMin] as [number, number]
  const max: [number, number] = [...drag.offsetMax] as [number, number]

  if (!grip) {
    // Body drag: whichever edge snapped, the nearer if both did, decides the move; both edges move by it.
    dx += edgeSnap(drag.rectX + dx, drag.rectX + drag.rectW + dx, drag.guidesX, tol)
    dy += edgeSnap(drag.rectY + dy, drag.rectY + drag.rectH + dy, drag.guidesY, tol)

    min[0] += dx; max[0] += dx
    min[1] += dy; max[1] += dy
  } else {
    if (grip.x === 'min') min[0] += snapToGuides(drag.rectX + dx, drag.guidesX, tol) - drag.rectX
    if (grip.x === 'max') max[0] += snapToGuides(drag.rectX + drag.rectW + dx, drag.guidesX, tol) - (drag.rectX + drag.rectW)
    if (grip.y === 'min') min[1] += snapToGuides(drag.rectY + dy, drag.guidesY, tol) - drag.rectY
    if (grip.y === 'max') max[1] += snapToGuides(drag.rectY + drag.rectH + dy, drag.guidesY, tol) - (drag.rectY + drag.rectH)
  }
  return { offsetMin: min, offsetMax: max }
}
