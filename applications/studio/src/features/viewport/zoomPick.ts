import type { CleoEngine, Node } from 'cleo'
import type { CursorZoomContext } from '@cleo/app-kit/engine/cursorZoom'
import { viewCursorNdc } from '@cleo/app-kit/engine/viewCursor'
import { surfaceAlong } from './snapping'

// What the Studio camera's wheel zooms to (Options ▸ Studio ▸ Viewport ▸ Zoom to the cursor): the first mesh or
// landscape under the cursor in the editing view (app-kit cursorZoom.ts falls back on the ground, then a point ahead).
// Built every frame but read only on a frame with a wheel reading, so the cursor and the raycast cost nothing
// otherwise.

const NOTHING: ReadonlySet<Node> = new Set()

/** The zoom context of `instance`'s editing view for the shared view camera. */
export function cursorZoomContext(instance: CleoEngine): CursorZoomContext {
  return {
    get cursor() { return viewCursorNdc(instance) },
    pick: (origin, direction) => (instance.scene ? surfaceAlong(instance.scene, origin, direction, NOTHING) : null),
  }
}
