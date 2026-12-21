import { CameraNode } from 'cleo'
import { attribute } from 'cleo/decorators'
import { ViewerEvents } from '@/Prefabs/Common Controls/Core/Scripts/Viewer Events'

type V3 = [number, number, number]

/** The group every viewpoint joins, so a bar can list them. */
export const VIEWPOINT_GROUP = 'viewpoint'

/**
 * A saved view: a camera placed where the view should be, looking where it should look. It is never looked through
 * itself (it stays inactive); a viewer camera flies to it, and then turns about the point `focusDistance` ahead of
 * it. Place it in Studio as any camera: its frustum shows what it will frame.
 */
export default class ViewpointNode extends CameraNode {
  /** The name its button shows. Empty: the node's name. */
  @attribute label = ''
  /** Its place among the viewpoints in a bar, lowest first. Equal ones keep the scene's order. */
  @attribute order = 0
  /** Seconds the flight to it takes. */
  @attribute({ min: 0, max: 10, step: 0.1 }) seconds = 1.2
  /** How far ahead of it lies the point a camera turns about once there, in metres. */
  @attribute({ min: 0.1 }) focusDistance = 6

  onStart() {
    // Never the camera the view is looked through: viewer cameras fly to it instead.
    this.active = false
    this.addToGroup(VIEWPOINT_GROUP)
  }

  /** The name its button shows. */
  get viewLabel(): string { return this.label || this.name }

  /** Where it stands. */
  eye(): V3 {
    const p = this.worldPosition
    return [p[0], p[1], p[2]]
  }

  /** The point it looks at, `focusDistance` ahead. */
  target(): V3 {
    const p = this.worldPosition
    const f = this.worldForward
    return [p[0] + f[0] * this.focusDistance, p[1] + f[1] * this.focusDistance, p[2] + f[2] * this.focusDistance]
  }

  /** Fly the live viewer camera here. */
  go(): void {
    ViewerEvents.flyTo(this.eye(), this.target(), this.seconds)
  }
}
