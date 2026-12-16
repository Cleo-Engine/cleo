import { Events, Input, Node, UITextNode, type ActionName } from 'cleo'
import { attribute, child, onEvent } from 'cleo/decorators'
import { PointerGesture } from '@/Prefabs/Viewer Core/Input/Scripts/Pointer Gesture'
import { drawsSomething } from '@/Prefabs/Viewer Core/Cameras/Scripts/Framing'
import { ViewerEvents } from '@/Prefabs/Viewer Core/Core/Scripts/Viewer Events'

type V3 = [number, number, number]

/** The group it joins, so a viewpoints bar shows its button. */
export const MEASURE_GROUP = 'measure tool'
/** Sent when a measurement is made: the distance in metres, and both ends. */
export const MEASURE_DONE = 'measure:Done'

const UNITS: Record<string, { per: number; suffix: string }> = {
  m: { per: 1, suffix: ' m' }, cm: { per: 100, suffix: ' cm' }, mm: { per: 1000, suffix: ' mm' }, ft: { per: 3.28084, suffix: ' ft' },
}

/**
 * Measure a distance in the view: turn it on (M, or the bar's Measure button), click a surface, then another, and a
 * line joins them with its length. The line follows the pointer between the clicks. A third click starts a new
 * measurement; Escape clears it, and a second Escape turns the tool off. While it is on, clicks measure rather than
 * select.
 */
export default class MeasureToolNode extends Node {
  /** The unit the length is shown in. */
  @attribute unit: 'm' | 'cm' | 'mm' | 'ft' = 'm'
  /** Decimal places shown. */
  @attribute({ min: 0, max: 4 }) decimals = 2
  /** The ends' and the line's size on screen, as a share of the distance to the camera. */
  @attribute({ min: 0.001, max: 0.05, step: 0.001 }) screenSize = 0.008

  /** Turns the tool on and off. */
  @attribute('Input') toggleAction: ActionName = 'View Measure'
  /** A tap places an end. */
  @attribute('Input') tapAction: ActionName = 'View Select'
  /** Clears the measurement, then turns the tool off. */
  @attribute('Input') cancelAction: ActionName = 'Cancel'

  @child('Start') private startMarker: Node | null = null
  @child('End') private endMarker: Node | null = null
  @child('Line') private lineNode: Node | null = null
  @child('Label') private labelRoot: Node | null = null
  @child('Length', UITextNode) private lengthText: UITextNode | null = null

  private _measureOn = false
  private _measureFrom: V3 | null = null
  private _measureTo: V3 | null = null
  private _measurePointer: PointerGesture | null = null

  onStart() {
    this.addToGroup(MEASURE_GROUP)
    this._measurePointer = new PointerGesture()
    this.draw()
  }

  @onEvent('viewer:Tool') private _measureOnTool(name: string) {
    this._measureOn = name === 'measure'
    if (!this._measureOn) this.clear()
  }

  onUpdate() {
    if (Input.started(this.toggleAction)) ViewerEvents.tool(this._measureOn ? '' : 'measure')
    if (!this._measureOn) return
    // Clicks measure: the mouse stays free, a click never captures it.
    Input.releaseMouse()
    const pointer = this._measurePointer!
    pointer.update()

    if (Input.started(this.cancelAction)) {
      if (this._measureFrom) this.clear()
      else ViewerEvents.tool('')
      return
    }

    const clicked = (pointer.clicked === 'left' || Input.started(this.tapAction)) && !Input.mouse.overUI
    if (clicked) {
      const point = this.surfaceUnderCursor()
      if (point) {
        if (!this._measureFrom || this._measureTo) { this._measureFrom = point; this._measureTo = null }
        else {
          this._measureTo = point
          Events.emit(MEASURE_DONE, this.distance(), this._measureFrom, this._measureTo)
        }
      }
    }
    this.draw()
  }

  /** The last measurement, in metres, or 0. */
  get length(): number { return this._measureTo ? this.distance() : 0 }

  /** Clear the measurement. */
  clear(): void {
    this._measureFrom = null
    this._measureTo = null
    this.draw()
  }

  private distance(): number {
    const a = this._measureFrom, b = this._measureTo
    return a && b ? Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) : 0
  }

  /** The nearest surface under the pointer: a drawn one, or a collider (terrain too). Never the tool's own parts. */
  private surfaceUnderCursor(): V3 | null {
    const mouse = Input.mouse
    const drawn = mouse.pick({ filter: (n: Node) => drawsSomething(n) && !this.owns(n) })
    const solid = mouse.pickPhysics()
    const best = drawn && (!solid || drawn.distance <= solid.distance) ? drawn.point : solid?.point
    return best ? [best[0], best[1], best[2]] : null
  }

  private owns(node: Node): boolean {
    for (let n: Node | null = node; n; n = n.parent) if (n.id === this.id) return true
    return false
  }

  /** Put the ends, the line and the label where the measurement is; the far end follows the pointer while placing. */
  private draw(): void {
    const from = this._measureFrom
    const to = this._measureTo ?? (from && this._measureOn ? this.surfaceUnderCursor() : null)
    const show = (n: Node | null, on: boolean) => {
      if (!n || n.visible === on) return
      n.visible = on
      // Showing a model turns its shadow back on: the marks never cast one.
      for (const material of (n as Node & { model?: { materials?: { config: { castShadow?: boolean } }[] } }).model?.materials ?? []) material.config.castShadow = false
    }
    show(this.startMarker, !!from)
    show(this.endMarker, !!(from && to))
    show(this.lineNode, !!(from && to))
    show(this.labelRoot, !!(from && to))
    if (!from) return
    const eye = this.scene?.activeCamera?.worldPosition
    const sizeAt = (p: V3) => eye ? Math.max(1e-3, Math.hypot(p[0] - eye[0], p[1] - eye[1], p[2] - eye[2]) * this.screenSize) : 0.05
    this.place(this.startMarker, from, sizeAt(from))
    if (!to) return
    this.place(this.endMarker, to, sizeAt(to))
    const mid: V3 = [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2, (from[2] + to[2]) / 2]
    const length = Math.hypot(to[0] - from[0], to[1] - from[1], to[2] - from[2])
    const line = this.lineNode
    if (line) {
      // A unit cylinder along Y, turned onto the line and stretched to its length.
      line.setWorldPosition(mid)
      line.setWorldQuaternion(rotationFromUp([(to[0] - from[0]) / (length || 1), (to[1] - from[1]) / (length || 1), (to[2] - from[2]) / (length || 1)]))
      const w = sizeAt(mid) * 0.5
      line.setScale([w, Math.max(length, 1e-4), w])
    }
    if (this.labelRoot) this.labelRoot.setWorldPosition(mid)
    if (this.lengthText) {
      const u = UNITS[this.unit] ?? UNITS.m
      const text = `${(length * u.per).toFixed(this.decimals)}${u.suffix}`
      if (this.lengthText.text !== text) this.lengthText.text = text
    }
  }

  private place(marker: Node | null, at: V3, size: number): void {
    if (!marker) return
    marker.setWorldPosition(at)
    marker.setScale([size, size, size])
  }
}

/** The rotation that turns +Y onto the unit vector `d`. */
function rotationFromUp(d: V3): [number, number, number, number] {
  const dot = d[1]
  if (dot > 0.999999) return [0, 0, 0, 1]
  if (dot < -0.999999) return [1, 0, 0, 0]
  // axis = up x d = (d.z, 0, -d.x); q = (axis * sin(a/2), cos(a/2)), built without trigonometry.
  const x = d[2], z = -d[0], w = 1 + dot
  const len = Math.hypot(x, z, w)
  return [x / len, 0, z / len, w / len]
}
