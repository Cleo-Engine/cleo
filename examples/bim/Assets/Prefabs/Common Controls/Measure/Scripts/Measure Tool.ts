import { Events, Input, Node, UIButtonNode, UIRootNode, UITextNode, type ActionName, type UINode } from 'cleo'
import { attribute, child, eventListener, onEvent } from 'cleo/decorators'
import { PointerGesture } from '@/Prefabs/Common Controls/Core/Scripts/Pointer Gesture'
import { drawsSomething } from '@/Prefabs/Common Controls/Core/Scripts/Framing'
import { ViewerEvents, keepMouseFree } from '@/Prefabs/Common Controls/Core/Scripts/Viewer Events'
import { MeasureOverlay, type DrawnLine, type LineLook } from '@/Prefabs/Common Controls/Measure/Scripts/Measure Overlay'

type V3 = [number, number, number]
type V2 = [number, number]

/** What it measures: a distance, a height, an angle at a point, or an area. */
export type MeasureMode = 'distance' | 'height' | 'angle' | 'area'
export const MEASURE_MODES: readonly MeasureMode[] = ['distance', 'height', 'angle', 'area']

/** The group it joins, so a viewpoints bar shows its button. */
export const MEASURE_GROUP = 'measure tool'
/**
 * Sent when a measurement is made: its value (metres for a distance or a height, degrees for an angle, square metres
 * for an area), the mode, and the points clicked.
 */
export const MEASURE_DONE = 'measure:Done'

/** The most points an area takes (its last closes it). */
export const MAX_POINTS = 16

const UNITS: Record<string, { per: number; suffix: string }> = {
  m: { per: 1, suffix: ' m' }, cm: { per: 100, suffix: ' cm' }, mm: { per: 1000, suffix: ' mm' }, ft: { per: 3.28084, suffix: ' ft' },
}
/** The mode buttons, by name. */
const MODE_BUTTONS: Record<string, MeasureMode> = { 'Distance': 'distance', 'Height': 'height', 'Angle': 'angle', 'Area': 'area' }
const CHOSEN: [number, number, number, number] = [0.98, 0.62, 0.12, 1]
const NOT_CHOSEN: [number, number, number, number] = [0.07, 0.08, 0.1, 0.9]

/** How fast the end following the pointer catches it up: a 1/e lag of a thirtieth of a second. */
const FOLLOW_RATE = 30
/** How long a point placed, and a reading made, take to settle (seconds). */
const SETTLE = 0.22
/** An angle's arc, out from its vertex (pixels). */
const ARC_RADIUS = 34

/**
 * Measure in the view: turn it on (M, or the bar's Measure button), pick what to measure from the buttons above the
 * bar (or N for the next), and click on surfaces.
 *
 * - **Distance**: two points, and the line between them with its length.
 * - **Height**: two points, and how far one is above the other, drawn as a vertical leg.
 * - **Angle**: three points, and the angle at the second, between the lines to the other two.
 * - **Area**: points round an area (up to 16); a double click, Enter or a click on its first point closes it. The area
 *   is measured on the plane the points lie closest to, with its perimeter.
 *
 * What is being placed follows the pointer. A click after a finished measurement starts a new one; Escape clears it,
 * and a second Escape turns the tool off. While it is on, clicks measure rather than select.
 *
 * A distance and a height carry a ruler: marks along the line in the tool's unit, numbered where there is room. Their
 * step follows the line on the screen: tenths of a metre on a short one, metres as it grows, tens of metres on a long
 * one.
 *
 * The lines, marks, points and reading are drawn over the view (the `Overlay` canvas), at their size on the screen,
 * so a measurement reads the same on a model, inside a see-through volume scan or across a point cloud. Their looks
 * are the parts under `Overlay/Styles`.
 */
export default class MeasureToolNode extends Node {
  /** The unit lengths are shown in (areas in its square). */
  @attribute unit: 'm' | 'cm' | 'mm' | 'ft' = 'm'
  /** Decimal places shown. */
  @attribute({ min: 0, max: 4 }) decimals = 2
  /** The lines' width on screen, in pixels. */
  @attribute({ min: 1, max: 12, step: 0.5 }) lineWidth = 3
  /** Ruler marks along a distance or a height, numbered where they fit. */
  @attribute showScale = true
  /** The least gap between ruler marks on the screen, in pixels. */
  @attribute({ min: 4, max: 40 }) scaleGap = 8
  /** What it measures when it is first turned on. */
  @attribute mode: MeasureMode = 'distance'
  /** Show the mode buttons while it is on. */
  @attribute showModes = true

  @attribute('Words') distanceHint = 'Click two points'
  @attribute('Words') heightHint = 'Click two points: how far one is above the other'
  @attribute('Words') angleHint = 'Click three points: the angle at the second'
  @attribute('Words') areaHint = 'Click round an area. Double-click or Enter closes it'

  /** Turns the tool on and off. */
  @attribute('Input') toggleAction: ActionName = 'View Measure'
  /** The next mode. */
  @attribute('Input') modeAction: ActionName = 'View Measure Mode'
  /** A tap places a point. */
  @attribute('Input') tapAction: ActionName = 'View Select'
  /** Closes an area. */
  @attribute('Input') finishAction: ActionName = 'Submit'
  /** Clears the measurement, then turns the tool off. */
  @attribute('Input') cancelAction: ActionName = 'Cancel'

  @child('Overlay') private overlayRoot: Node | null = null
  @child('Reading') private readingBox: Node | null = null
  @child('Length', UITextNode) private lengthText: UITextNode | null = null
  @child('Modes') private modesRoot: Node | null = null
  @child('Mode Hint', UITextNode) private hintText: UITextNode | null = null

  private _measureOn = false
  private _measureMode: MeasureMode = 'distance'
  private _measurePoints: V3[] = []
  private _measureDone = false
  private _measureValue = 0
  private _measurePointer: PointerGesture | null = null
  private _overlay: MeasureOverlay | null = null
  private _offLate: (() => void) | null = null
  private _clock = 0
  private _placedAt: number[] = []
  private _doneAt = -1
  private _follow: V3 | null = null
  private _drawn = true

  onStart() {
    this.addToGroup(MEASURE_GROUP)
    this._measurePointer = new PointerGesture()
    this._measureMode = MEASURE_MODES.includes(this.mode) ? this.mode : 'distance'
    if (this.overlayRoot) this._overlay = new MeasureOverlay(this.overlayRoot, () => this.lineWidth)
    this.showModeStrip()
    this.drawLate()
    this.draw()
  }

  onSpawn() { if (this.hasStarted) this.drawLate() }
  onDespawn() { this._offLate?.(); this._offLate = null }

  /** Draw after everything has moved in a frame, from the camera it is drawn with, so the drawing never trails. */
  private drawLate(): void {
    if (this._offLate || !this.scene) return
    this._offLate = this.scene.addLateUpdate((_delta, unscaled) => {
      if (!this.spawned) return
      this._clock += unscaled
      // Nothing to draw, and nothing drawn: nothing to do.
      if (!this._measureOn && !this._measurePoints.length && !this._drawn) return
      this.draw(unscaled)
    })
  }

  @onEvent('viewer:Tool') private _measureOnTool(name: string) {
    this._measureOn = name === 'measure'
    if (!this._measureOn) this.clear()
    this.showModeStrip()
  }

  @eventListener('ui:Pressed') private _measureModePressed(button: Node) {
    const mode = button.parent?.name === 'Mode Strip' ? MODE_BUTTONS[button.name] : undefined
    if (mode) this.setMode(mode)
  }

  onUpdate() {
    if (Input.started(this.toggleAction)) ViewerEvents.tool(this._measureOn ? '' : 'measure')
    if (!this._measureOn) return
    // Clicks measure: the mouse stays free, a click never captures it.
    keepMouseFree()
    const pointer = this._measurePointer!
    pointer.update()

    if (Input.started(this.modeAction)) this.setMode(MEASURE_MODES[(MEASURE_MODES.indexOf(this._measureMode) + 1) % MEASURE_MODES.length])
    if (Input.started(this.cancelAction)) {
      if (this._measurePoints.length) this.clear()
      else ViewerEvents.tool('')
      return
    }

    const closing = this._measureMode === 'area' && !this._measureDone && (pointer.doubleClicked === 'left' || Input.started(this.finishAction))
    if (closing && this._measurePoints.length >= 3) {
      // A double click's second click would place a point where its first did: it closes the area instead.
      this.finish()
    } else if ((pointer.clicked === 'left' || Input.started(this.tapAction)) && !Input.mouse.overUI && !closing) {
      const point = this.surfaceUnderCursor()
      if (point) this.place(point)
    }
  }

  /** What it measures now. */
  get measuring(): MeasureMode { return this._measureMode }
  /** The last measurement made, in its mode's unit (metres, degrees or square metres), or 0. */
  get value(): number { return this._measureDone ? this._measureValue : 0 }
  /** The last distance or height measured, in metres, or 0. */
  get length(): number { return this._measureDone && (this._measureMode === 'distance' || this._measureMode === 'height') ? this._measureValue : 0 }
  /** The points placed. */
  get points(): V3[] { return this._measurePoints.map(p => [...p] as V3) }

  /** Measure `mode` from now on (what was being measured is cleared). */
  setMode(mode: MeasureMode): void {
    if (!MEASURE_MODES.includes(mode)) return
    this._measureMode = mode
    this.clear()
    this.showModeStrip()
  }

  /** Place a point, as a click on a surface does. */
  place(point: ArrayLike<number>): void {
    if (this._measureDone) { this._measurePoints = []; this._measureDone = false }
    const p: V3 = [point[0], point[1], point[2]]
    const pts = this._measurePoints
    // An area closes on its first point clicked again.
    if (this._measureMode === 'area' && pts.length >= 3 && this.nearOnScreen(p, pts[0])) { this.finish(); return }
    pts.push(p)
    this._placedAt[pts.length - 1] = this._clock
    const needed = this._measureMode === 'angle' ? 3 : this._measureMode === 'area' ? MAX_POINTS : 2
    if (pts.length >= needed) this.finish()
  }

  /** Close what is being measured now (an area, once it has three points). */
  finish(): void {
    const pts = this._measurePoints
    if (pts.length < (this._measureMode === 'angle' || this._measureMode === 'area' ? 3 : 2)) return
    this._measureDone = true
    this._doneAt = this._clock
    this._measureValue = readingOf(this._measureMode, pts).value
    Events.emit(MEASURE_DONE, this._measureValue, this._measureMode, this.points)
    this.draw()
  }

  /** Clear the measurement. */
  clear(): void {
    this._measurePoints = []
    this._measureDone = false
    this._measureValue = 0
    this._follow = null
    this.draw()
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

  /** Whether two points are within a few pixels of each other on the screen, seen from the camera. */
  private nearOnScreen(a: V3, b: V3): boolean {
    const eye = this.scene?.activeCamera?.worldPosition
    if (!eye) return false
    const d = Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])
    return d < this.metresPerPixel(Math.hypot(b[0] - eye[0], b[1] - eye[1], b[2] - eye[2])) * 12
  }

  // --- Drawing -----------------------------------------------------------------------------------------------

  /**
   * The points, lines, ruler and reading of the measurement; what is being placed follows the pointer, catching it up
   * over `delta` seconds.
   */
  private draw(delta = 0): void {
    const pts = [...this._measurePoints]
    const live = !this._measureDone && this._measureOn && pts.length ? this.following(delta) : (this._follow = null)
    if (live) pts.push(live)
    const mode = this._measureMode
    const reading = pts.length >= 2 ? readingOf(mode, pts) : null
    if (reading) this.showText(this.format(mode, reading.value, reading.perimeter))
    const overlay = this._overlay
    const root = this.overlayRoot instanceof UIRootNode ? this.overlayRoot : null
    this._drawn = pts.length > 0
    if (!overlay || !overlay.begin(this.scene ?? null, root?.scaleFactor ?? 1)) { setShown(this.readingBox, false); overlay?.end(); return }

    const ruler = this.showScale ? { per: (UNITS[this.unit] ?? UNITS.m).per, gap: this.scaleGap } : null
    const segments = reading?.segments ?? []
    // Where the reading goes, and the way it stands off from there.
    let at: V2 | null = null, away: V2 | null = null
    const beside = (line: DrawnLine | null, mid: V3) => {
      if (!line) return
      const m = overlay.project(mid)
      at = m && overlay.onScreen(m) ? m : [(line.from[0] + line.to[0]) / 2, (line.from[1] + line.to[1]) / 2]
      away = [-line.side[0], -line.side[1]]
    }
    if (mode === 'distance' && segments.length) {
      beside(overlay.line(segments[0][0], segments[0][1], live ? 'live' : 'line', ruler), reading!.at)
    } else if (mode === 'height' && segments.length) {
      // The rise carries the ruler; the step across to the other point is a guide.
      beside(overlay.line(segments[0][0], segments[0][1], live ? 'live' : 'line', ruler), reading!.at)
      overlay.line(segments[1][0], segments[1][1], 'guide')
    } else if (mode === 'angle') {
      segments.forEach((seg, i) => overlay.line(seg[0], seg[1], live && i === segments.length - 1 ? 'live' : 'line'))
      const arc = pts.length >= 3 ? overlay.arc(pts[1], pts[0], pts[2], ARC_RADIUS) : null
      if (arc) { at = arc.at; away = arc.out }
    } else if (mode === 'area') {
      const closed = pts.length >= 3
      segments.forEach((seg, i) => {
        const closing = closed && i === segments.length - 1
        const look: LineLook = closing && !this._measureDone ? 'guide' : live && i >= segments.length - (closed ? 2 : 1) ? 'live' : 'line'
        overlay.line(seg[0], seg[1], look)
      })
      if (reading && closed) at = overlay.project(reading.at)
    }
    pts.forEach((p, i) => overlay.point(p, !!live && i === pts.length - 1, live && i === pts.length - 1 ? 1 : this.settling(this._placedAt[i], 0.7)))
    this.placeReading(reading ? at : null, away)
    overlay.end()
  }

  /** The surface under the pointer, eased towards over `delta` seconds so the end placed next glides rather than jumps. */
  private following(delta: number): V3 | null {
    const target = this.surfaceUnderCursor()
    if (!target) return (this._follow = null)
    const f = this._follow
    if (!f || delta <= 0) return (this._follow = f ?? target)
    const k = 1 - Math.exp(-delta * FOLLOW_RATE)
    this._follow = [f[0] + (target[0] - f[0]) * k, f[1] + (target[1] - f[1]) * k, f[2] + (target[2] - f[2]) * k]
    return this._follow
  }

  /** How much larger than its size a part placed at `since` is drawn now: `by` more at first, settling to none. */
  private settling(since: number | undefined, by: number): number {
    if (since === undefined) return 1
    const t = (this._clock - since) / SETTLE
    return t >= 1 || t < 0 ? 1 : 1 + by * (1 - t) ** 3
  }

  private showText(text: string): void {
    if (this.lengthText && this.lengthText.text !== text) this.lengthText.text = text
  }

  /** The reading's box at `at`, stood off from it along `away`, as wide as its text. Hidden without `at`. */
  private placeReading(at: V2 | null, away: V2 | null): void {
    const box = this.readingBox as UINode | null
    setShown(box, !!at)
    if (!box || !at) return
    const text = this.lengthText?.text ?? ''
    const w = Math.round(Math.min(460, Math.max(64, text.length * 8.2 + 30))), h = 30
    let x = at[0], y = at[1]
    if (away) {
      const reach = 14 + Math.abs(away[0]) * w / 2 + Math.abs(away[1]) * h / 2
      x += away[0] * reach
      y += away[1] * reach
    }
    const pop = this._measureDone ? this.settling(this._doneAt, 0.18) : 1
    const a = box.offsetMin, b = box.offsetMax
    if (Math.abs(a[0] - (x - w / 2)) > 0.01 || Math.abs(a[1] - (y - h / 2)) > 0.01 || Math.abs(b[0] - (x + w / 2)) > 0.01 || Math.abs(b[1] - (y + h / 2)) > 0.01) {
      box.offsetMin = [x - w / 2, y - h / 2]
      box.offsetMax = [x + w / 2, y + h / 2]
    }
    if (Math.abs(box.scale2d[0] - pop) > 1e-3) box.scale2d = [pop, pop]
  }

  /** A reading as the label shows it, in the tool's unit. */
  format(mode: MeasureMode, value: number, perimeter = 0): string {
    const u = UNITS[this.unit] ?? UNITS.m
    if (mode === 'angle') return `${value.toFixed(1)}°`
    if (mode === 'area') return `${(value * u.per * u.per).toFixed(this.decimals)}${u.suffix}²  ·  ${(perimeter * u.per).toFixed(this.decimals)}${u.suffix} round`
    const length = `${(value * u.per).toFixed(this.decimals)}${u.suffix}`
    return mode === 'height' ? `${length} high` : length
  }

  private showModeStrip(): void {
    setShown(this.modesRoot, this._measureOn && this.showModes)
    for (const button of this.find('Mode Strip')?.children ?? []) {
      if (!(button instanceof UIButtonNode)) continue
      const want = MODE_BUTTONS[button.name] === this._measureMode ? CHOSEN : NOT_CHOSEN
      if (Array.from(button.tint).some((v, i) => Math.abs(v - want[i]) > 1e-4)) button.tint = want
    }
    const hint = { distance: this.distanceHint, height: this.heightHint, angle: this.angleHint, area: this.areaHint }[this._measureMode]
    if (this.hintText && this.hintText.text !== hint) this.hintText.text = hint
  }

  /** Metres a pixel spans on the screen at `distance` from the camera. */
  private metresPerPixel(distance: number): number {
    const lens = this.scene?.activeCamera?.camera
    if (!lens) return 0
    const height = Math.max(1, Input.mouse.viewSize[1])
    return lens.type === 'orthographic'
      ? (lens.top - lens.bottom) / height
      : (2 * Math.max(distance, 1e-3) * Math.tan((lens.fov * Math.PI) / 360)) / height
  }
}

/** A measurement of `pts` in `mode`: its value, where its reading goes, the lines it draws and an area's perimeter. */
export function readingOf(mode: MeasureMode, pts: readonly V3[]): { value: number; at: V3; segments: [V3, V3][]; perimeter: number } {
  const dist = (a: V3, b: V3) => Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2])
  const mid = (a: V3, b: V3): V3 => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2]
  const [a, b] = pts
  if (mode === 'height') {
    // Up from the lower point to the higher one's height, then across to it.
    const [low, high] = a[1] <= b[1] ? [a, b] : [b, a]
    const corner: V3 = [low[0], high[1], low[2]]
    return { value: high[1] - low[1], at: mid(low, corner), segments: [[low, corner], [corner, high]], perimeter: 0 }
  }
  if (mode === 'angle') {
    if (pts.length < 3) return { value: 0, at: b, segments: [[a, b]], perimeter: 0 }
    const c = pts[2]
    const u: V3 = [a[0] - b[0], a[1] - b[1], a[2] - b[2]], v: V3 = [c[0] - b[0], c[1] - b[1], c[2] - b[2]]
    const cos = (u[0] * v[0] + u[1] * v[1] + u[2] * v[2]) / Math.max(1e-12, Math.hypot(...u) * Math.hypot(...v))
    return { value: (Math.acos(Math.max(-1, Math.min(1, cos))) * 180) / Math.PI, at: b, segments: [[b, a], [b, c]], perimeter: 0 }
  }
  if (mode === 'area') {
    const segments: [V3, V3][] = []
    for (let i = 0; i + 1 < pts.length; i++) segments.push([pts[i], pts[i + 1]])
    if (pts.length < 3) return { value: 0, at: mid(a, b), segments, perimeter: dist(a, b) }
    segments.push([pts[pts.length - 1], pts[0]])
    // Newell's normal: its length is twice the polygon's area, on the plane the points lie closest to.
    let nx = 0, ny = 0, nz = 0, perimeter = 0
    const centre: V3 = [0, 0, 0]
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i], q = pts[(i + 1) % pts.length]
      nx += (p[1] - q[1]) * (p[2] + q[2])
      ny += (p[2] - q[2]) * (p[0] + q[0])
      nz += (p[0] - q[0]) * (p[1] + q[1])
      perimeter += dist(p, q)
      for (let k = 0; k < 3; k++) centre[k] += p[k] / pts.length
    }
    return { value: Math.hypot(nx, ny, nz) / 2, at: centre, segments, perimeter }
  }
  return { value: dist(a, b), at: mid(a, b), segments: [[a, b]], perimeter: 0 }
}

function setShown(node: Node | null, on: boolean): void {
  if (node && node.visible !== on) node.visible = on
}
