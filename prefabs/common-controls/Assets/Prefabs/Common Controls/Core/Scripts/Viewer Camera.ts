import { CameraRigNode, Events, Input, MathUtils, type ActionName, type Node } from 'cleo'
import { attribute, onEvent } from 'cleo/decorators'
import { PointerGesture } from '@/Prefabs/Common Controls/Core/Scripts/Pointer Gesture'
import { drawnBounds, drawsSomething, fitDistance, sphereOf } from '@/Prefabs/Common Controls/Core/Scripts/Framing'
import { copyPose, eyeOf, forwardOf, rayPlane, screenAxes, type V3, type ViewPose } from '@/Prefabs/Common Controls/Core/Scripts/View Space'
import { VIEWER, VIEWER_CAMERA_GROUP, setViewDragging } from '@/Prefabs/Common Controls/Core/Scripts/Viewer Events'

export type { ViewPose }

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))

/** Seconds between looks at what the scene draws, while a starting fit may still be outgrown. */
const REFIT_EVERY = 0.5
/** How much bigger what is drawn must grow (in radius) before the starting fit is done again. */
const REFIT_GROWTH = 1.25

/**
 * What every viewer camera shares, on a Camera Rig with its Camera under it: the rig turns about a point (its pivot),
 * looking at it from an angle and a distance, and each kind of camera (orbit, fly, map) moves those three its own way
 * from the pointer, the keys and touch. This base keeps the pose it eases toward, and does what all of them do:
 *
 * - **Fit** (View Fit, F): everything drawn fills the view. **Home** (View Home): back to where it started.
 * - **Focus** (a double click, a double tap): the view turns to the point under the pointer, which it then turns about.
 * - The viewer tools' requests on the `viewer` channel (Viewer Events): fly to a viewpoint, fit a node, switch
 *   camera, perspective or orthographic.
 * - Only the camera the view is looked through reads input, and nothing pressed over UI moves it.
 * - What it looks at stays inside its Camera's clip range: a fit from 2 km out widens the far plane, a close look at
 *   something small brings the near plane in.
 * - A camera that starts by fitting fits again while what the scene draws keeps arriving (a point cloud streaming
 *   in, a model still loading), until input moves it.
 *
 * A camera of another kind extends this class and overrides `steer`, which reads its input and moves `viewGoal`.
 */
export default class ViewerCameraNode extends CameraRigNode {
  /** Where it starts: `fit` turns to fit everything drawn in the view, `placed` keeps the pose it was placed with. */
  @attribute('View') startView: 'fit' | 'placed' = 'fit'
  /** Look through this camera when the scene starts. With several viewer cameras, leave it on for one. */
  @attribute('View') liveOnStart = true
  /** The name its button shows in a viewpoints bar. Empty: the node's name. */
  @attribute('View') label = ''

  /** The closest it comes to the point it turns about, in metres. */
  @attribute('Limits', { min: 0 }) minDistance = 0.3
  /** The farthest it goes from it, in metres. */
  @attribute('Limits', { min: 0 }) maxDistance = 2000

  /** Seconds the view takes to settle after a move: a little glides on, 0 stops dead. */
  @attribute('Feel', { min: 0, max: 1, step: 0.01 }) smoothing = 0.12
  /** Seconds a flight takes: home, a fit, a viewpoint. */
  @attribute('Feel', { min: 0, max: 5, step: 0.05 }) flightSeconds = 0.8
  /** Room a fit leaves round what it fits: 1 touches the edges of the view. */
  @attribute('Feel', { min: 1, max: 3, step: 0.05 }) fitPadding = 1.15
  /** How many times faster it moves while View Faster (Shift) is held. */
  @attribute('Feel', { min: 1, max: 20 }) fasterMultiplier = 4
  /** Zoom toward what is under the pointer, rather than toward the middle of the view. */
  @attribute('Feel') zoomToCursor = true
  /**
   * A drag in the view takes the mouse while it lasts: the cursor hides, the drag goes on past the window's edge, and
   * the cursor comes back where it was. Off, the cursor moves with the drag and stops at the edge.
   */
  @attribute('Feel') captureDrag = true

  /** Fits everything drawn in the view. */
  @attribute('Input') fitAction: ActionName = 'View Fit'
  /** Flies back to where it started. */
  @attribute('Input') homeAction: ActionName = 'View Home'
  /** Turns to the point under the finger (a double tap; a double click does it with the mouse). */
  @attribute('Input') focusAction: ActionName = 'View Focus'
  /** Held: everything moves `fasterMultiplier` times faster. */
  @attribute('Input') fasterAction: ActionName = 'View Faster'

  /** Its kind, for the button a viewpoints bar gives it: orbit, fly, map. */
  viewerKind = 'orbit'

  // Distinct names: a script's fields are the node's own properties, beside the rig's.
  /** The pose it eases toward; `steer` moves it. */
  protected viewGoal: ViewPose = { pivot: [0, 0, 0], yaw: 0, pitch: 0, distance: 4 }
  /** The pose Home flies back to. */
  protected viewHome: ViewPose | null = null
  /** The mouse, read as clicks and drags. */
  protected viewPointer: PointerGesture | null = null
  /** Seconds since its input last moved it: what an idle turn waits for. */
  protected viewIdle = 0
  private _viewWasLive = false
  private _viewOrthographic = false
  private _viewWasFlying = false
  /** The radius of what it last fitted (or of everything drawn at the start): how much its clip range must hold. */
  private _viewRadius = 0
  /** Input moved it, or a tool asked for a view: a late load no longer fits again. */
  private _viewTouched = false
  /** It holds the mouse for a drag in the view now. */
  private _viewCaptured = false
  private _viewRefitIn = REFIT_EVERY

  /** The name its button shows. */
  get viewerLabel(): string { return this.label || this.name }

  /** Whether the view is looked through this camera now. */
  get isLive(): boolean {
    const cam = this.camera
    return !!cam && this.scene?.activeCamera?.id === cam.id
  }

  /** Whether it shows the world orthographically (no perspective: sizes do not shrink with distance). */
  get isOrthographic(): boolean { return this._viewOrthographic }

  onStart() {
    this.addToGroup(VIEWER_CAMERA_GROUP)
    this.aimMode = 'orbit'
    this.collisionEnabled = false
    this.viewPointer = new PointerGesture()
    this.viewGoal = this.poseNow()
    if (this.startView === 'fit') {
      const fit = this.fitPose(null, this.viewGoal)
      if (fit) { this.viewGoal = fit; this.applyPose(fit) }
    } else {
      const bounds = this.scene ? drawnBounds([this.scene.root]) : null
      if (bounds) this._viewRadius = sphereOf(bounds).radius
    }
    this.viewHome = copyPose(this.viewGoal)
    if (this.liveOnStart) this.use()
  }

  onUpdate(delta: number) {
    const live = this.isLive
    if (live !== this._viewWasLive) {
      this._viewWasLive = live
      this.viewPointer?.reset()
      if (live) Events.emit(VIEWER.CameraChanged, this)
    }
    if (!live) { this.holdForDrag(false); return }
    const pointer = this.viewPointer!
    pointer.update()
    // A drag in the view holds the mouse while it lasts. Otherwise a viewer keeps it free: a click selects or turns, it
    // never captures the pointer. Every frame, since the host may arm capture-on-click again (a menu closing, the scene
    // starting).
    this.holdForDrag(this.captureDrag && (pointer.dragging('left') || pointer.dragging('right') || pointer.dragging('middle')))
    if (!this._viewCaptured) Input.releaseMouse()

    // A flight moves the rig itself: the pose it lands on is where input carries on from.
    if (this.flying) { this._viewWasFlying = true; this.viewGoal = this.poseNow(); return }
    if (this._viewWasFlying) { this._viewWasFlying = false; this.landed(); this.viewGoal = this.poseNow() }

    const faster = Input.pressed(this.fasterAction) ? this.fasterMultiplier : 1
    const moved = this.steer(delta, faster)
    if (moved) this._viewTouched = true

    if (Input.started(this.fitAction)) { this._viewTouched = true; this.fitView() }
    else if (Input.started(this.homeAction)) { this._viewTouched = true; this.goHome() }
    else if (pointer.doubleClicked === 'left' || Input.started(this.focusAction)) {
      const point = this.pointUnderCursor()
      if (point) { this._viewTouched = true; this.focusAt(point) }
    }

    this.viewIdle = moved ? 0 : this.viewIdle + delta
    this.easeToGoal(delta)
    this.refitAsItArrives(delta)
    this.keepInClipRange()
  }

  /** Take the mouse for a drag in the view (pointer lock), or give it back once the drag is over. */
  private holdForDrag(on: boolean): void {
    if (on === this._viewCaptured) return
    this._viewCaptured = on
    setViewDragging(on)
    if (on) Input.captureMouse()
    else Input.releaseMouse()
  }

  /**
   * While nothing has moved it since a starting fit, look again at what the scene draws now and then, and fit again
   * once it has grown or shrunk: a point cloud or a model still streaming in when the scene started is then seen whole,
   * and a capture cropped to its middle as it arrives is framed as cropped.
   */
  private refitAsItArrives(delta: number): void {
    if (this.startView !== 'fit' || this._viewTouched || this.flying) return
    this._viewRefitIn -= delta
    if (this._viewRefitIn > 0) return
    this._viewRefitIn = REFIT_EVERY
    const bounds = this.scene ? drawnBounds([this.scene.root]) : null
    if (!bounds) return
    const radius = sphereOf(bounds).radius
    const was = Math.max(this._viewRadius, 1e-6)
    if (radius > was * REFIT_GROWTH || radius < was / REFIT_GROWTH) {
      this.fitView()
      this.viewHome = this.fitPose(null, this.viewGoal) ?? this.viewHome
    }
  }

  /**
   * Keep what it looks at inside its Camera's clip range: the far plane beyond everything it fitted, seen from where it
   * stands, and the near plane closer than the point it turns about. It only ever widens what the Camera was given.
   */
  private keepInClipRange(): void {
    const cam = this.camera?.camera
    if (!cam) return
    const distance = Math.max(0, this.armLength)
    const reach = distance + 2 * Math.max(this._viewRadius, 1)
    if (cam.far < reach) cam.far = reach
    const close = distance * 0.05
    if (close > 0 && cam.near > close) cam.near = Math.max(0.001, close)
  }

  /**
   * Read this frame's input and move `viewGoal`; true when it moved. Each kind of camera overrides it. `faster` is
   * the speed-up while View Faster is held (1 otherwise).
   */
  protected steer(_delta: number, _faster: number): boolean { return false }

  /** Called once a flight has landed, before input takes over again: a fly camera puts its eye back on the rig. */
  protected landed(): void {}

  // --- What the tools ask of it --------------------------------------------------------------------------------

  /** Look through this camera. */
  use(): void {
    const cam = this.camera
    if (!cam || !this.scene) return
    cam.active = true
    this.scene.setActiveCamera(cam)
  }

  /** Fit `nodes` (everything drawn, with none) in the view, flying there. */
  fitView(nodes: readonly Node[] | null = null, seconds = this.flightSeconds): void {
    const pose = this.fitPose(nodes, this.viewGoal)
    if (pose) this.flyToPose(pose, seconds)
  }

  /** Fly back to where it started. */
  goHome(seconds = this.flightSeconds): void {
    if (this.viewHome) this.flyToPose(this.viewHome, seconds)
  }

  /** Turn to `point` from where it stands, and turn about it from then on. */
  focusAt(point: readonly number[], seconds = this.flightSeconds): void {
    const eye = this.eyeOf(this.viewGoal)
    if (Math.hypot(point[0] - eye[0], point[1] - eye[1], point[2] - eye[2]) < 1e-4) return
    void this.flyTo(eye, point, seconds)
  }

  /** Make it orthographic or perspective; the view keeps its size at the point it turns about. */
  setProjection(orthographic: boolean): void {
    const cam = this.camera
    if (!cam || orthographic === this._viewOrthographic) return
    this._viewOrthographic = orthographic
    cam.camera.type = orthographic ? 'orthographic' : 'perspective'
    this.syncOrthographicSize()
    Events.emit(VIEWER.ProjectionChanged, orthographic ? 'orthographic' : 'perspective')
  }

  @onEvent('viewer:Home') private _viewOnHome() { if (this.isLive) { this._viewTouched = true; this.goHome() } }
  @onEvent('viewer:Fit') private _viewOnFit(nodes?: readonly Node[] | null, seconds?: number) {
    if (this.isLive) { this._viewTouched = true; this.fitView(nodes ?? null, seconds ?? this.flightSeconds) }
  }
  @onEvent('viewer:Focus') private _viewOnFocus(point: readonly number[], seconds?: number) {
    if (this.isLive && point) { this._viewTouched = true; this.focusAt(point, seconds ?? this.flightSeconds) }
  }
  @onEvent('viewer:FlyTo') private _viewOnFlyTo(eye: readonly number[], target: readonly number[], seconds?: number) {
    if (this.isLive && eye && target) { this._viewTouched = true; void this.flyTo(eye, target, seconds ?? this.flightSeconds) }
  }
  @onEvent('viewer:Use') private _viewOnUse(camera: Node | null) {
    if (camera && camera.id === this.id) this.use()
  }
  @onEvent('viewer:Projection') private _viewOnProjection(mode: string) {
    if (!this.isLive) return
    this.setProjection(mode === 'toggle' ? !this._viewOrthographic : mode === 'orthographic')
  }

  // --- Poses ----------------------------------------------------------------------------------------------------

  /** Where the rig stands now. */
  protected poseNow(): ViewPose {
    const p = this.worldPosition
    return { pivot: [p[0], p[1], p[2]], yaw: this.yaw, pitch: this.pitch, distance: this.armLength }
  }

  /** Put the rig on `pose` now. */
  protected applyPose(pose: ViewPose): void {
    this.setOrbit(pose.yaw, pose.pitch)
    this.armLength = Math.max(0, pose.distance)
    this.setWorldPosition(pose.pivot)
    // Its world position is read again this frame (poseNow): bring it up to date now, not at the next transform pass.
    this.updateTransforms(this.parent ? this.parent.worldTransform : null)
    this.syncOrthographicSize()
  }

  /** Ease the rig toward `viewGoal` by `smoothing`. */
  protected easeToGoal(delta: number): void {
    const goal = this.viewGoal
    goal.pitch = clamp(goal.pitch, this.pitchMin, this.pitchMax)
    goal.distance = clamp(goal.distance, this.minDistanceOf(), this.maxDistance)
    const k = this.smoothing > 0 ? 1 - Math.exp(-delta / this.smoothing) : 1
    const now = this.poseNow()
    const yawStep = MathUtils.shortestAngle(goal.yaw - now.yaw)
    this.applyPose({
      pivot: [now.pivot[0] + (goal.pivot[0] - now.pivot[0]) * k, now.pivot[1] + (goal.pivot[1] - now.pivot[1]) * k,
        now.pivot[2] + (goal.pivot[2] - now.pivot[2]) * k],
      yaw: now.yaw + yawStep * k,
      pitch: now.pitch + (goal.pitch - now.pitch) * k,
      distance: now.distance + (goal.distance - now.distance) * k,
    })
  }

  /** The nearest a pose may come: a fly camera, whose eye is the pivot, overrides it with 0. */
  protected minDistanceOf(): number { return this.minDistance }

  /** Fly to `pose` through the rig's flight. */
  protected flyToPose(pose: ViewPose, seconds: number): void {
    void this.flyTo(this.eyeOf(pose), pose.pivot, seconds)
  }

  /** The pose that fits `nodes` (everything drawn, with none) from the angles of `from`; null when nothing draws. */
  protected fitPose(nodes: readonly Node[] | null, from: ViewPose): ViewPose | null {
    const scene = this.scene
    if (!scene) return null
    const bounds = drawnBounds(nodes && nodes.length ? nodes : [scene.root])
    if (!bounds) return null
    const { center, radius } = sphereOf(bounds)
    if (!nodes || !nodes.length) this._viewRadius = radius
    const cam = this.camera?.camera
    const distance = fitDistance(radius, cam?.fov ?? 60, cam?.ratio ?? 1, this.fitPadding)
    return { pivot: center, yaw: from.yaw, pitch: from.pitch, distance: clamp(distance, this.minDistanceOf(), this.maxDistance) }
  }

  // --- Space ----------------------------------------------------------------------------------------------------

  /** Where the camera's eye is for `pose` (View Space). */
  protected eyeOf(pose: ViewPose): V3 { return eyeOf(pose) }
  /** The way a view at these angles looks (View Space). */
  protected forwardOf(yaw: number, pitch: number): V3 { return forwardOf(yaw, pitch) }
  /** The view's right and up for these angles (View Space). */
  protected screenAxes(yaw: number, pitch: number): { right: V3; up: V3 } { return screenAxes(yaw, pitch) }
  /** Where a ray crosses a plane (View Space). */
  protected rayPlane(ray: { origin: ArrayLike<number>; direction: ArrayLike<number> }, normal: readonly number[], through: readonly number[]): V3 | null {
    return rayPlane(ray, normal, through)
  }

  /** Metres a pixel spans at the pivot's distance, for a pan by pixels (a finger's, a drag's). */
  protected metresPerPixel(): number {
    const cam = this.camera?.camera
    const height = Math.max(1, Input.mouse.viewSize[1])
    if (!cam) return this.viewGoal.distance / height
    if (this._viewOrthographic) return (cam.top - cam.bottom) / height
    return (2 * Math.max(this.viewGoal.distance, 0.01) * Math.tan((cam.fov * Math.PI) / 360)) / height
  }

  /** Slide the pivot across the view by a drag of `dx`, `dy` pixels (screen down is +y): what is under it follows. */
  protected panByPixels(dx: number, dy: number, faster = 1): void {
    if (!dx && !dy) return
    const m = this.metresPerPixel() * faster
    const { right, up } = this.screenAxes(this.viewGoal.yaw, this.viewGoal.pitch)
    const p = this.viewGoal.pivot
    for (let i = 0; i < 3; i++) p[i] += -right[i] * dx * m + up[i] * dy * m
  }

  /**
   * Bring the camera `factor` times as far (below 1 closer), toward what is under the pointer when `zoomToCursor`
   * is on: that point stays under it, as the whole view scales about it.
   */
  protected zoomBy(factor: number, towardCursor = this.zoomToCursor): void {
    const goal = this.viewGoal
    const from = goal.distance
    const to = clamp(from * factor, this.minDistanceOf(), this.maxDistance)
    if (!(from > 1e-6) || to === from) return
    const s = to / from
    const anchor = towardCursor ? this.cursorAnchor() : null
    // The view as it is now and the pose it eases to both scale about the anchor, at once: scaling only the goal
    // would keep the anchor under the pointer in a view the camera has not reached yet, and it would drift.
    const now = this.poseNow()
    if (anchor) for (let i = 0; i < 3; i++) {
      goal.pivot[i] = anchor[i] + (goal.pivot[i] - anchor[i]) * s
      now.pivot[i] = anchor[i] + (now.pivot[i] - anchor[i]) * s
    }
    goal.distance = to
    now.distance = clamp(now.distance * s, this.minDistanceOf(), this.maxDistance)
    this.applyPose(now)
  }

  /** The point a zoom closes in on: what is under the pointer, else where the pointer meets the pivot's plane. */
  protected cursorAnchor(): V3 | null {
    const mouse = Input.mouse
    const [w, h] = mouse.viewSize
    if (!(mouse.x >= 0 && mouse.y >= 0 && mouse.x <= w && mouse.y <= h)) return null
    const hit = this.pointUnderCursor()
    if (hit) return hit
    const ray = Input.mouse.ray()
    if (!ray) return null
    const f = this.forwardOf(this.viewGoal.yaw, this.viewGoal.pitch)
    return this.rayPlane(ray, f, this.viewGoal.pivot)
  }

  /** The nearest drawn surface under the pointer (a model, a sprite, terrain), or null. */
  pointUnderCursor(): V3 | null {
    const mouse = Input.mouse
    const drawn = mouse.pick({ filter: (n: Node) => drawsSomething(n) && !this.ownsNode(n) })
    const solid = mouse.pickPhysics()
    const best = drawn && (!solid || drawn.distance <= solid.distance) ? drawn.point : solid?.point
    return best ? [best[0], best[1], best[2]] : null
  }

  /** Whether `node` is this camera or under it. */
  protected ownsNode(node: Node): boolean {
    for (let n: Node | null = node; n; n = n.parent) if (n.id === this.id) return true
    return false
  }

  /** Keep an orthographic view as wide at the pivot as the perspective one was. */
  protected syncOrthographicSize(): void {
    const cam = this.camera?.camera
    if (!cam || !this._viewOrthographic) return
    const half = Math.max(0.01, this.armLength) * Math.tan((cam.fov * Math.PI) / 360)
    cam.left = -half
    cam.right = half
    cam.bottom = -half
    cam.top = half
  }
}
