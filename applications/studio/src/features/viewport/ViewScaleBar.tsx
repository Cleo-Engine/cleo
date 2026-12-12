import { useMemo, type RefObject } from 'react'
import type { CleoEngine, Node } from 'cleo'
import { ScaleBar } from '@cleo/app-kit/engine/ScaleBar'
import { scaleReading } from '@cleo/app-kit/engine/scaleBarMath'
import { viewRectOf } from '@cleo/app-kit/engine/viewRect'
import { editorCameraOf } from './cameraBookmarks'
import { surfaceAlong } from './snapping'

// The scale bar of the scene and template views: metres at the depth of what the middle of the view shows (the first
// mesh or landscape there, else the ground), in the bottom-right corner of the editing pane. In a 2D view it sits above
// the zoom readout.

const NOTHING: ReadonlySet<Node> = new Set()

export default function ViewScaleBar({ instance, viewportRef, raised }: {
  instance: CleoEngine | null
  viewportRef: RefObject<HTMLDivElement>
  /** Lifted clear of the 2D zoom readout below it. */
  raised: boolean
}) {
  const read = useMemo(() => scaleReading((origin, direction) =>
    (instance?.scene ? surfaceAlong(instance.scene, origin, direction, NOTHING) : null)), [instance])
  return (
    <ScaleBar
      metresPerPixel={() => {
        const rect = viewRectOf(instance, viewportRef.current)
        return rect ? read(editorCameraOf(instance), rect.height) : null
      }}
      anchor={() => {
        const viewport = viewportRef.current
        if (!viewport) return null
        const host = viewport.getBoundingClientRect()
        const rect = viewRectOf(instance, viewport) ?? host
        return { right: host.right - rect.right + 8, bottom: host.bottom - rect.bottom + (raised ? 40 : 8) }
      }}
    />
  )
}
