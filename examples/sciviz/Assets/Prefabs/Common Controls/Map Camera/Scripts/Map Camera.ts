import { Input, type ActionName } from 'cleo'
import { attribute } from 'cleo/decorators'
import ViewerCameraNode from '@/Prefabs/Common Controls/Core/Scripts/Viewer Camera'

type V3 = [number, number, number]

/**
 * A camera that looks down on the ground like a map: drag to slide the ground (the point grabbed stays under the
 * pointer), right-drag (or two fingers) to turn the map and tilt it, the wheel (or a pinch) to come down toward what
 * is under the pointer. Never below the horizon, never upside down. For sites, floor plans, cities and fields.
 */
export default class MapCameraNode extends ViewerCameraNode {
  /** The flattest it tilts, in degrees down from the horizon. */
  @attribute('Map', { min: 1, max: 89 }) minTilt = 20
  /** The steepest, 90 looking straight down. */
  @attribute('Map', { min: 1, max: 90 }) maxTilt = 89
  /** The tilt it starts at. */
  @attribute('Map', { min: 1, max: 90 }) startTilt = 55
  /** Degrees it turns and tilts for each pixel dragged. */
  @attribute('Map', { min: 0.01, max: 2, step: 0.01 }) turnSpeed = 0.3
  /** How fast the wheel and a pinch zoom. */
  @attribute('Map', { min: 0.1, max: 5, step: 0.1 }) zoomSpeed = 1
  /** Metres a second the move keys (WASD) slide the map, at a distance of 10 m (it scales with it). */
  @attribute('Map', { min: 0, max: 50 }) keyPanSpeed = 6

  /** Drag: slide the ground. The left button, one finger. */
  @attribute('Input') slideAction: ActionName = 'View Drag'
  /** Drag: turn and tilt. The right or middle button, two fingers. */
  @attribute('Input') turnAction: ActionName = 'View Drag Alt'
  /** Zoom: the wheel. */
  @attribute('Input') zoomAction: ActionName = 'View Zoom'
  /** Zoom: a pinch. */
  @attribute('Input') pinchAction: ActionName = 'View Pinch'
  /** Slide with keys or a stick. */
  @attribute('Input') moveAction: ActionName = 'View Move'
  /** Turn and tilt with a stick. */
  @attribute('Input') stickAction: ActionName = 'View Look'

  viewerKind = 'map'

  /** The ground the drag holds: its height, and the point grabbed on it. Null while not dragging. */
  private _mapGrab: { height: number; point: V3 } | null = null

  onStart() {
    this.pitchMin = this.minTilt
    this.pitchMax = Math.max(this.minTilt, this.maxTilt)
    if (this.startView === 'fit') this.setOrbit(this.yaw, this.startTilt)
    super.onStart()
  }

  protected steer(delta: number, faster: number): boolean {
    const goal = this.viewGoal
    const pointer = this.viewPointer!
    const free = !pointer.busyWithUI
    let moved = false

    // Slide: with the mouse, the point grabbed stays under the pointer; a finger slides by its pixels.
    // The frame the button comes up still carries the last of the drag: applied, then the grab is let go.
    const releasing = !!this._mapGrab && Input.mouse.released('left')
    if (free && (pointer.held('left') || releasing)) {
      moved = this.dragGround() || moved
      if (releasing) this._mapGrab = null
    } else {
      this._mapGrab = null
      const slide = free ? Input.vector(this.slideAction) : [0, 0]
      if (slide[0] || slide[1]) { this.slideByPixels(slide[0], slide[1]); moved = true }
    }

    const turn = free ? Input.vector(this.turnAction) : [0, 0]
    const stick = Input.vector(this.stickAction)
    if (turn[0] || turn[1] || stick[0] || stick[1]) {
      goal.yaw -= turn[0] * this.turnSpeed + stick[0] * 120 * delta
      goal.pitch += turn[1] * this.turnSpeed + stick[1] * 120 * delta
      moved = true
    }

    const keys = Input.vector(this.moveAction)
    if (keys[0] || keys[1]) {
      const yaw = (goal.yaw * Math.PI) / 180
      const step = this.keyPanSpeed * Math.max(0.1, goal.distance / 10) * delta * faster
      goal.pivot[0] += (Math.sin(yaw) * keys[1] - Math.cos(yaw) * keys[0]) * step
      goal.pivot[2] += (Math.cos(yaw) * keys[1] + Math.sin(yaw) * keys[0]) * step
      moved = true
    }

    if (!Input.mouse.overUI) {
      const wheel = Input.value(this.zoomAction)
      if (wheel) { this.zoomBy(Math.exp(wheel * 0.0015 * this.zoomSpeed * faster)); moved = true }
    }
    const pinch = Input.value(this.pinchAction)
    if (pinch) { this.zoomBy(1 / Math.max(0.2, 1 + pinch * this.zoomSpeed), false); moved = true }
    return moved
  }

  /** Keep the ground point grabbed under the pointer: the view slides by what it drifted. */
  private dragGround(): boolean {
    const ray = Input.mouse.ray()
    if (!ray) return false
    if (!this._mapGrab) {
      const height = this.pointUnderCursor()?.[1] ?? this.viewGoal.pivot[1]
      const point = this.rayPlane(ray, [0, 1, 0], [0, height, 0])
      if (point) this._mapGrab = { height, point }
      return false
    }
    const now = this.rayPlane(ray, [0, 1, 0], [0, this._mapGrab.height, 0])
    if (!now) return false
    const dx = this._mapGrab.point[0] - now[0], dz = this._mapGrab.point[2] - now[2]
    if (Math.abs(dx) < 1e-7 && Math.abs(dz) < 1e-7) return false
    // The rig and its goal both move by the drift, at once: easing it would leave the ground sliding under the pointer.
    this.viewGoal.pivot[0] += dx
    this.viewGoal.pivot[2] += dz
    const pose = this.poseNow()
    pose.pivot[0] += dx
    pose.pivot[2] += dz
    this.applyPose(pose)
    return true
  }

  /** Slide by a finger's pixels on the ground, the way the view faces. */
  private slideByPixels(dx: number, dy: number): void {
    const goal = this.viewGoal
    const m = this.metresPerPixel()
    const yaw = (goal.yaw * Math.PI) / 180
    const along = m / Math.max(0.2, Math.sin((goal.pitch * Math.PI) / 180))
    // Dragging the ground right moves the view left: the view's right at this yaw is (-cos, sin).
    goal.pivot[0] += Math.cos(yaw) * dx * m + Math.sin(yaw) * dy * along
    goal.pivot[2] += -Math.sin(yaw) * dx * m + Math.cos(yaw) * dy * along
  }
}
