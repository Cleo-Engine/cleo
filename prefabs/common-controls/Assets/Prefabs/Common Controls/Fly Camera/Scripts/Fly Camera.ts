import { Input, type ActionName } from 'cleo'
import { attribute } from 'cleo/decorators'
import ViewerCameraNode from '@/Prefabs/Common Controls/Core/Scripts/Viewer Camera'

/**
 * A camera that flies: drag (either button, or a finger) to look round, WASD to fly where it looks, E and Q to rise
 * and sink, the wheel to fly forward or, while dragging, to change speed. For moving through what is too big to turn
 * about: a site, a scan, a whole level. Its eye is the rig itself (no arm), so it turns where it stands.
 */
export default class FlyCameraNode extends ViewerCameraNode {
  /** Metres a second it flies. The wheel changes it while you drag. */
  @attribute('Fly', { min: 0.1, max: 500 }) flySpeed = 6
  /** The slowest and fastest the wheel takes it. */
  @attribute('Fly', { min: 0.01 }) minFlySpeed = 0.5
  @attribute('Fly', { min: 0.1 }) maxFlySpeed = 200
  /** Degrees it turns for each pixel dragged. */
  @attribute('Fly', { min: 0.01, max: 2, step: 0.01 }) lookSpeed = 0.2
  /** Degrees a second a stick turns it. */
  @attribute('Fly', { min: 10, max: 360 }) stickTurnSpeed = 120
  /** Metres one step of the wheel flies it forward, when not dragging. */
  @attribute('Fly', { min: 0, max: 50 }) wheelStep = 1

  /** Drag to look: the left button, one finger. */
  @attribute('Input') lookAction: ActionName = 'View Drag'
  /** Drag to look: the right or middle button. */
  @attribute('Input') lookAltAction: ActionName = 'View Drag Alt'
  /** Look with a stick. */
  @attribute('Input') stickAction: ActionName = 'View Look'
  /** Fly forward, back and sideways. */
  @attribute('Input') moveAction: ActionName = 'View Move'
  /** Rise and sink. */
  @attribute('Input') liftAction: ActionName = 'View Lift'
  /** The wheel. */
  @attribute('Input') zoomAction: ActionName = 'View Zoom'
  /** A pinch flies forward and back. */
  @attribute('Input') pinchAction: ActionName = 'View Pinch'

  viewerKind = 'fly'

  onStart() {
    super.onStart()
    this.pitchMin = -89
    this.pitchMax = 89
    this.landed()
    this.viewGoal = this.poseNow()
    this.viewHome = { ...this.viewGoal, pivot: [...this.viewGoal.pivot] as [number, number, number] }
  }

  protected minDistanceOf(): number { return 0 }

  /** After a flight (which ends some way back from what it looked at), stand at the eye with no arm: same view. */
  protected landed(): void {
    if (this.armLength <= 1e-4) return
    const eye = this.eyeOf(this.poseNow())
    this.applyPose({ ...this.poseNow(), pivot: eye, distance: 0 })
  }

  protected steer(delta: number, faster: number): boolean {
    const goal = this.viewGoal
    const pointer = this.viewPointer!
    const free = !pointer.busyWithUI
    let moved = false

    const a = free ? Input.vector(this.lookAction) : [0, 0]
    const b = free ? Input.vector(this.lookAltAction) : [0, 0]
    const stick = Input.vector(this.stickAction)
    const lookX = a[0] + b[0], lookY = a[1] + b[1]
    if (lookX || lookY || stick[0] || stick[1]) {
      // Dragging right turns right (yaw falls: at yaw 0 the view's right is -X); dragging down looks down.
      goal.yaw -= lookX * this.lookSpeed + stick[0] * this.stickTurnSpeed * delta
      goal.pitch += lookY * this.lookSpeed + stick[1] * this.stickTurnSpeed * delta
      moved = true
    }

    const speed = this.flySpeed * faster
    const move = Input.vector(this.moveAction)
    const lift = Input.value(this.liftAction)
    if (move[0] || move[1] || lift) {
      const f = this.forwardOf(goal.yaw, goal.pitch)
      const { right } = this.screenAxes(goal.yaw, goal.pitch)
      const s = speed * delta
      for (let i = 0; i < 3; i++) goal.pivot[i] += (f[i] * move[1] + right[i] * move[0]) * s
      goal.pivot[1] += lift * s
      moved = true
    }

    const dragging = pointer.held('left') || pointer.held('right') || pointer.held('middle')
    const wheel = Input.mouse.overUI ? 0 : Input.value(this.zoomAction)
    if (wheel) {
      if (dragging) {
        // While looking, the wheel sets the speed, as editors fly.
        this.flySpeed = Math.min(this.maxFlySpeed, Math.max(this.minFlySpeed, this.flySpeed * Math.exp(-wheel * 0.002)))
      } else {
        const f = this.forwardOf(goal.yaw, goal.pitch)
        const step = -Math.sign(wheel) * this.wheelStep * faster * Math.max(1, this.flySpeed / 6)
        for (let i = 0; i < 3; i++) goal.pivot[i] += f[i] * step
      }
      moved = true
    }
    const pinch = Input.value(this.pinchAction)
    if (pinch) {
      const f = this.forwardOf(goal.yaw, goal.pitch)
      for (let i = 0; i < 3; i++) goal.pivot[i] += f[i] * pinch * this.flySpeed
      moved = true
    }
    goal.distance = 0
    return moved
  }
}
