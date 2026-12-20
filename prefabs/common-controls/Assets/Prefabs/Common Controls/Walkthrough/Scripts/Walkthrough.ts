import { ControllerNode, Input, type ActionName, type Node } from 'cleo'
import { attribute, onEvent } from 'cleo/decorators'
import { PointerGesture } from '@/Prefabs/Common Controls/Core/Scripts/Pointer Gesture'
import type WalkViewNode from '@/Prefabs/Common Controls/Walkthrough/Scripts/Walk View'

type V3 = [number, number, number]

/**
 * The visitor's controller: the player walks with the project's Move and Look (drag to look), and a click on the floor
 * walks there by itself, round what is in the way when the scene has a navigation mesh. Any move key, or a drag, takes
 * the walk back. While the view is looked through another camera, the visitor stands still. Home (View Home) puts it
 * back where it started.
 */
export default class WalkthroughNode extends ControllerNode {
  /** A click (or a tap) on the floor walks there. */
  @attribute('Walk') walkOnClick = true
  /** How steep a surface may be and still be floor to walk to, in degrees from flat. */
  @attribute('Walk', { min: 0, max: 89 }) floorSlope = 40
  /** How close to the point a walk ends, in metres. */
  @attribute('Walk', { min: 0.05, max: 3 }) arriveWithin = 0.35
  /** Back where it started. */
  @attribute('Input') homeAction: ActionName = 'View Home'
  /** A tap on the floor walks there. */
  @attribute('Input') tapAction: ActionName = 'View Select'

  private _walkPointer: PointerGesture | null = null
  private _walkTo: V3 | null = null
  private _walkStart: { position: V3; yaw: number } | null = null

  onStart() {
    this._walkPointer = new PointerGesture()
    const body = this.controlled as Node | null
    if (body) {
      const p = body.worldPosition
      const f = body.worldForward
      this._walkStart = { position: [p[0], p[1], p[2]], yaw: (Math.atan2(f[0], f[2]) * 180) / Math.PI }
    }
  }

  onUpdate() {
    const view = this.walkView()
    if (!view?.isLive) {
      this.controlSource = 'none'
      this._walkTo = null
      return
    }
    const pointer = this._walkPointer!
    pointer.update()

    if (Input.started(this.homeAction)) this.goHome()

    if (this._walkTo) {
      const move = Input.vector(this.moveAction)
      const look = Input.vector(this.lookAction)
      if (move[0] || move[1] || look[0] || look[1] || this.arrived()) this.stopWalking()
    } else if (this.controlSource !== 'player') {
      this.controlSource = 'player'
    }

    if (this.walkOnClick && (pointer.clicked === 'left' || Input.started(this.tapAction))) {
      const point = this.floorUnderCursor()
      if (point) this.walkTo(point)
    }
  }

  /** Walk to `point` by itself, until there or until the player moves. */
  walkTo(point: readonly number[]): void {
    this._walkTo = [point[0], point[1], point[2]]
    this.autoAcquire = false
    // The goal's target is a place, not a node: the controller then walks to goalPoint.
    this.targetKey = 'point'
    this.goalPoint = [point[0], point[1], point[2]]
    this.goal = 'path'
    this.controlSource = 'ai'
  }

  /** Stop a walk where it is; the player has the keys again. */
  stopWalking(): void {
    this._walkTo = null
    this.goal = 'idle'
    this.controlSource = 'player'
  }

  /** Back where it started. */
  goHome(): void {
    const body = this.controlled as (Node & { teleport?(p: ArrayLike<number>, yaw?: number): unknown }) | null
    if (!body || !this._walkStart) return
    this.stopWalking()
    body.teleport?.(this._walkStart.position, this._walkStart.yaw)
  }

  @onEvent('viewer:Home') private _walkOnHome() {
    if (this.walkView()?.isLive) this.goHome()
  }

  /** Whether the walk has reached its point (on the ground: height is the floor's business). */
  private arrived(): boolean {
    const to = this._walkTo
    const body = this.controlled as Node | null
    if (!to || !body) return true
    const p = body.worldPosition
    return Math.hypot(to[0] - p[0], to[2] - p[2]) <= this.arriveWithin
  }

  /** The floor under the pointer: a surface facing up, not part of the visitor. Null for a wall, a ceiling, nothing. */
  private floorUnderCursor(): V3 | null {
    // Not the visitor itself (its Character, or the Collider round it): the eye is inside its own capsule.
    const body = this.controlled as Node | null
    const own = new Set([body?.id, body?.parent?.id, this.id])
    const isOwn = (owner: Node | null) => { for (let n = owner; n; n = n.parent) if (own.has(n.id)) return true; return false }
    const hit = Input.mouse.pickPhysics({ reject: owner => isOwn(owner) })
    if (!hit) return null
    const flat = Math.cos((this.floorSlope * Math.PI) / 180)
    if (hit.normal[1] < flat) return null
    return [hit.point[0], hit.point[1], hit.point[2]]
  }

  /** The visitor's eyes: the Walk View rig under the character it controls. */
  private walkView(): WalkViewNode | null {
    const body = this.controlled as Node | null
    const find = (n: Node): WalkViewNode | null => {
      for (const child of n.children) {
        if ((child as unknown as WalkViewNode).viewerKind === 'walk') return child as unknown as WalkViewNode
        const deeper = find(child)
        if (deeper) return deeper
      }
      return null
    }
    return body ? find(body) : null
  }
}
