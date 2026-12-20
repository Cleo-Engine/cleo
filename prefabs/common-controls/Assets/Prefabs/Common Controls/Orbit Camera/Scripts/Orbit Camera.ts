import { Input, type ActionName } from 'cleo'
import { attribute } from 'cleo/decorators'
import ViewerCameraNode from '@/Prefabs/Common Controls/Core/Scripts/Viewer Camera'

/**
 * A camera that turns about a point: drag to turn round it, right-drag (or two fingers) to slide it, the wheel (or a
 * pinch) to come closer, toward what is under the pointer. A double click turns about the point clicked. Left alone,
 * it can turn slowly by itself. What a product, a building or a part is shown with.
 */
export default class OrbitCameraNode extends ViewerCameraNode {
  /** Degrees it turns for each pixel dragged. */
  @attribute('Orbit', { min: 0.01, max: 2, step: 0.01 }) turnSpeed = 0.3
  /** How fast the wheel and a pinch zoom. */
  @attribute('Orbit', { min: 0.1, max: 5, step: 0.1 }) zoomSpeed = 1
  /** How fast a drag slides it, 1 keeping what is dragged under the pointer. */
  @attribute('Orbit', { min: 0.1, max: 5, step: 0.1 }) panSpeed = 1
  /** Whether it can slide at all: off keeps it turning about one point (a product on a turntable). */
  @attribute('Orbit') canPan = true
  /** Degrees a second a stick turns it. */
  @attribute('Orbit', { min: 10, max: 360 }) stickTurnSpeed = 120
  /** Metres a second the move keys (WASD) slide it along the ground, at a distance of 10 m (it scales with it). */
  @attribute('Orbit', { min: 0, max: 50 }) keyPanSpeed = 6

  /** Degrees a second it turns by itself once left alone. 0: never. Negative turns the other way. */
  @attribute('Idle turn', { min: -90, max: 90 }) idleTurnSpeed = 0
  /** Seconds without input before it starts turning by itself. */
  @attribute('Idle turn', { min: 0, max: 60 }) idleTurnAfter = 4

  /** Drag: turn. The left button, one finger. */
  @attribute('Input') turnAction: ActionName = 'View Drag'
  /** Drag: slide. The right or middle button, two fingers. */
  @attribute('Input') panAction: ActionName = 'View Drag Alt'
  /** Zoom: the wheel. */
  @attribute('Input') zoomAction: ActionName = 'View Zoom'
  /** Zoom: a pinch. */
  @attribute('Input') pinchAction: ActionName = 'View Pinch'
  /** Turn with a stick. */
  @attribute('Input') stickAction: ActionName = 'View Look'
  /** Slide along the ground with keys or a stick. */
  @attribute('Input') moveAction: ActionName = 'View Move'

  viewerKind = 'orbit'

  protected steer(delta: number, faster: number): boolean {
    const goal = this.viewGoal
    const pointer = this.viewPointer!
    let moved = false
    const free = !pointer.busyWithUI

    const turn = free ? Input.vector(this.turnAction) : [0, 0]
    const stick = Input.vector(this.stickAction)
    if (turn[0] || turn[1] || stick[0] || stick[1]) {
      // Dragging right brings the left side into view: the camera goes round to its left (yaw falls).
      goal.yaw -= turn[0] * this.turnSpeed + stick[0] * this.stickTurnSpeed * delta
      goal.pitch += turn[1] * this.turnSpeed + stick[1] * this.stickTurnSpeed * delta
      moved = true
    }

    if (this.canPan && free) {
      const pan = Input.vector(this.panAction)
      if (pan[0] || pan[1]) { this.panByPixels(pan[0] * this.panSpeed, pan[1] * this.panSpeed, faster); moved = true }
      const keys = Input.vector(this.moveAction)
      if (keys[0] || keys[1]) { this.slideOnGround(keys[0], keys[1], delta * faster); moved = true }
    }

    if (!Input.mouse.overUI) {
      const wheel = Input.value(this.zoomAction)
      if (wheel) { this.zoomBy(Math.exp(wheel * 0.0015 * this.zoomSpeed * faster)); moved = true }
    }
    const pinch = Input.value(this.pinchAction)
    if (pinch) { this.zoomBy(1 / Math.max(0.2, 1 + pinch * this.zoomSpeed), false); moved = true }

    if (!moved && this.idleTurnSpeed !== 0 && this.viewIdle >= this.idleTurnAfter) goal.yaw += this.idleTurnSpeed * delta
    return moved
  }

  /** Slide the pivot along the ground: forward and sideways as the view faces, as fast as it is far. */
  private slideOnGround(x: number, y: number, seconds: number): void {
    const goal = this.viewGoal
    const yaw = (goal.yaw * Math.PI) / 180
    const forward = [Math.sin(yaw), Math.cos(yaw)]
    const right = [-Math.cos(yaw), Math.sin(yaw)]
    const step = this.keyPanSpeed * Math.max(0.1, goal.distance / 10) * seconds
    goal.pivot[0] += (forward[0] * y + right[0] * x) * step
    goal.pivot[2] += (forward[1] * y + right[1] * x) * step
  }
}
