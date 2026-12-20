import { Events, Node, UITextNode } from 'cleo'
import { attribute, child, eventListener } from 'cleo/decorators'
import type ViewpointNode from '@/Prefabs/Common Controls/Viewpoints/Scripts/Viewpoint'

type V3 = [number, number, number]

/** The group every hotspot joins, so a Hotspot Card can step through them. */
export const HOTSPOT_GROUP = 'hotspot'
/** Sent when a hotspot is opened, with the hotspot. A Hotspot Card shows it. */
export const HOTSPOT_OPEN = 'hotspot:Open'

/**
 * A numbered pin on a point of the model: a feature of a product, a room of a building, a part of a machine. Its pin
 * floats over the point and hides behind what is in front of it; a click opens its card (a Hotspot Card shows the
 * title and the text) and flies the view to look at it. Give it a Viewpoint (`view`) to choose that view; without one
 * the view turns to it from where it is, coming within `viewDistance`.
 */
export default class HotspotNode extends Node {
  /** Its title on the card. */
  @attribute title = 'Hotspot'
  /** What the card says about it. */
  @attribute({ multiline: true }) text = ''
  /** Its place in the tour, lowest first; it is also the number on its pin. 0: numbered by the scene's order. */
  @attribute order = 0
  /** The view it opens with: a Viewpoint in the scene. None: the view turns to it from where it is. */
  @attribute view?: ViewpointNode = null
  /** How close the view comes when it has no Viewpoint of its own, in metres. */
  @attribute({ min: 0.2 }) viewDistance = 4
  /** Seconds the flight to it takes. */
  @attribute({ min: 0, max: 10, step: 0.1 }) seconds = 1

  @child('Number', UITextNode) private numberText: UITextNode | null = null

  onStart() {
    this.addToGroup(HOTSPOT_GROUP)
  }

  /** Put `n` on its pin. */
  setNumber(n: number): void {
    if (this.numberText && this.numberText.text !== String(n)) this.numberText.text = String(n)
  }

  /** Open it: its card shows, the view flies to it. */
  open(): void {
    Events.emit(HOTSPOT_OPEN, this)
  }

  /** Where the view looks from and at, to show it: its Viewpoint's, else from the camera's side within `viewDistance`. */
  viewOf(cameraEye: readonly number[]): { eye: V3; target: V3 } {
    const view = this.view
    if (view && typeof view.eye === 'function') return { eye: view.eye(), target: view.target() }
    const p = this.worldPosition
    const target: V3 = [p[0], p[1], p[2]]
    let d: V3 = [cameraEye[0] - p[0], cameraEye[1] - p[1], cameraEye[2] - p[2]]
    const len = Math.hypot(d[0], d[1], d[2])
    d = len > 1e-4 ? [d[0] / len, d[1] / len, d[2] / len] : [0, 0.5, -1]
    return { eye: [p[0] + d[0] * this.viewDistance, p[1] + d[1] * this.viewDistance, p[2] + d[2] * this.viewDistance], target }
  }

  @eventListener('ui:Pressed', { where: { name: 'Pin' } }) private _hotspotPressed() { this.open() }
}
