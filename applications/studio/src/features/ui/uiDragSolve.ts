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

import { GRIPS, SNAP_PX, edgeSnap, snapToGuides, type Grip } from '@cleo/app-kit/gizmo/rectGizmoMath'

// The grips and the guide snapping are app-kit's (gizmo/rectGizmoMath), shared with the 2D view's rect handles.
export { GRIPS, SNAP_PX, edgeSnap, snapToGuides, type Grip }

/**
 * Whether an element's grips can resize it. One that fits its content (`sizing: 'content'`, a hugging Text, Column or
 * Grid) takes its size from what it holds: its offsets would change and its size would not, so it shows no grips and is
 * only moved.
 */
export function resizable(node: { sizing: string }): boolean {
  return node.sizing !== 'content'
}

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
