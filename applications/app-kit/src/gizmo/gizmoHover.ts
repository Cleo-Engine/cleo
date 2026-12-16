// Whether the pointer is on a transform gizmo handle (TransformGizmo's hover, the one that thickens the handle), for
// what else would react to the pointer resting there: Studio's viewport hover card opens on nothing a gizmo handle
// covers.

let hovered = false

/** TransformGizmo's: whether its hover found a handle under the pointer. */
export function setGizmoHandleHovered(on: boolean): void {
  hovered = on
}

/** Whether the pointer was on a transform gizmo handle at its last move over the view. */
export function gizmoHandleHovered(): boolean {
  return hovered
}
