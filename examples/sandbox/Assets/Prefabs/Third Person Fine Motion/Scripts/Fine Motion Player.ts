import { CharacterNode, isRequested, consumeRequest, type ControlIntent, type ModelNode, type Node } from 'cleo'
import { attribute, eventListener } from 'cleo/decorators'

/**
 * Fine Motion's player, on its Character: it shoves people out of its way when it runs into them, and on Jump it
 * vaults or climbs what is in front of it. Walking, its Character steers round people and posts by itself (Avoid
 * obstacles); running, it goes at people, and its animator's Shove layer plays a captured push while the legs keep
 * running. A vault or a climb is the animator's Vault or Climb state, told about the obstacle first. Standing, it looks
 * where the camera looks (the animator's Look layers read lookYaw, lookPitch and the weights), and turns on the spot
 * with its turn clips once the camera is far enough round.
 */
export default class FineMotionPlayerNode extends CharacterNode {
  /** Metres a second it must be going to shove someone out of the way. Slower, it walks round them. */
  @attribute shoveSpeed = 1.8
  /** Seconds from deciding to shove until the hands meet them: the Shove layer's clips up to their Shove event. */
  @attribute shoveLead = 0.5
  /** Metres between its middle and theirs when the hands meet them. */
  @attribute shoveContact = 0.8
  /** Degrees either side of the way it goes a person must be in to be shoved. */
  @attribute shoveAngle = 50
  /** Seconds before it shoves again. */
  @attribute shoveCooldown = 0.9
  /** Metres a second the shove sends a person off at, from a runner going 3 m/s: enough to stagger them. Much more and they fall. */
  @attribute shovePush = 1.2
  /** The share of its speed the runner loses to a shove. */
  @attribute shoveSlowdown = 0.15
  /** How many left-hand pushes the Shove layer has (triggers ShoveLeft1, ShoveLeft2...): one is picked at random each time. */
  @attribute shoveLeftVariants = 3
  /** How many right-hand pushes the Shove layer has (ShoveRight1...), picked the same way. */
  @attribute shoveRightVariants = 3
  /** How many two-handed pushes the Shove layer has (ShoveBoth1...), picked the same way. */
  @attribute shoveBothVariants = 2
  /** Metres ahead it looks for something to vault or climb when Jump is pressed. */
  @attribute traverseReach = 1.4
  /** Seconds ahead, at the speed it is going, it looks further: running, Jump can come sooner. */
  @attribute traverseLead = 0.5
  /** Metres: the lowest thing worth vaulting. Lower, it jumps over it. */
  @attribute traverseLowest = 0.35
  /** Metres: the highest wall it vaults. */
  @attribute vaultHeight = 1.25
  /** Metres: the highest ledge it climbs onto. */
  @attribute climbHeight = 1.15
  /** Metres between the hips and the wall as the hands meet its top. */
  @attribute contactOffset = 0.4
  /** Metres onto a ledge it climbs before it stands up on it. */
  @attribute climbOn = 0.6
  /** Seconds a Jump pressed a little early waits for the wall ahead to come within reach, instead of jumping. */
  @attribute traverseBuffer = 0.6
  /** Degrees off square to a wall it still goes over, the way it runs. More oblique, it jumps. */
  @attribute traverseMaxSlant = 55
  /** How fast the look comes and goes: the share of the way it closes in a second. */
  @attribute lookSpeed = 5
  /** Degrees the camera may look off the body while it looks round; further, the body turns and the look fades. */
  @attribute lookReach = 110
  /** Degrees the head looks up with the camera level: where it rests. */
  @attribute lookPitchRest = 12

  // Read by the animator (Linked parameters): the move input, and the look the Look layers turn the trunk and head by.
  public hasMoveInput = false
  public lookYaw = 0
  public lookPitch = 0
  public lookWeight = 0
  public lookHeadWeight = 0

  // Distinct names: a script's fields are the node's own properties, beside the engine's.
  private _fmpCool = 0
  private _fmpTarget: Node | null = null
  private _fmpTargetAge = 0
  private _fmpWay: [number, number] = [0, 1]
  private _fmpSpeed = 0
  private _fmpPending = 0
  private _fmpLastVariant: Record<string, number> = {}
  private _fmpLook = 0
  private _fmpLookCrouch = 0

  onUpdate(delta: number) {
    this.fmpLook(delta)
    this._fmpCool = Math.max(0, this._fmpCool - delta)
    if (this._fmpTarget) { this._fmpTargetAge += delta; if (this._fmpTargetAge > 1.5) this._fmpTarget = null }
    this.fmpLookForSomeone()
    const ready = this.isGrounded && !this.crouched && !this.traverseHold
    // A Jump held back for a wall still a little ahead: over it once in reach, or nothing if it is gone.
    if (this._fmpPending > 0) {
      this._fmpPending = ready && this.fmpGoOver(0) === 'go' ? 0 : Math.max(0, this._fmpPending - delta)
    }
    if (isRequested(this.intent, 'jump') && ready) {
      const speed = Math.hypot(this.velocity[0], this.velocity[2])
      if (this.fmpGoOver(speed * this.traverseBuffer) === 'later') this._fmpPending = this.traverseBuffer
    }
  }

  /**
   * The look: toward where the camera looks, at full weight standing still and faded out once it moves. Straight
   * behind, it keeps looking round the side it was (flipped across, the trunk would whip from one shoulder to the
   * other); held by its reactions, the look stays where it was. Crouched, the head alone turns (Look Head).
   */
  private fmpLook(delta: number): void {
    const it = this.intent
    this.hasMoveInput = Math.hypot(it.move[0], it.move[1]) > 0.1
    const f = this.worldForward
    const wrap = (d: number) => ((d + 180) % 360 + 360) % 360 - 180
    let off = wrap(it.aimYaw - Math.atan2(f[0], f[2]) * 180 / Math.PI)
    if (Math.abs(off) > 150 && this.lookYaw !== 0 && Math.sign(off) !== Math.sign(this.lookYaw)) off = Math.sign(this.lookYaw) * Math.abs(off)
    const hold = this.reactionHold
    if (!hold || !(hold.turn < 1)) {
      this.lookYaw = Math.max(-90, Math.min(90, off))
      this.lookPitch = Math.max(-45, Math.min(45, it.aimPitch - this.lookPitchRest))
    }
    const v = this.velocity
    const still = !this.hasMoveInput && this.isGrounded && !this.traverseHold && Math.hypot(v[0], v[2]) < 0.3 && Math.abs(off) <= this.lookReach
    if (delta > 0) {
      this._fmpLook += ((still ? 1 : 0) - this._fmpLook) * (1 - Math.exp(-this.lookSpeed * delta))
      this._fmpLookCrouch = Math.max(0, Math.min(1, this._fmpLookCrouch + (this.crouched ? delta : -delta) / 0.25))
    }
    const c = this._fmpLookCrouch * this._fmpLookCrouch * (3 - 2 * this._fmpLookCrouch)
    this.lookWeight = this._fmpLook * (1 - c)
    this.lookHeadWeight = this._fmpLook * c
  }

  /** Running at someone: the push from the side they are on (both hands, straight ahead). */
  private fmpLookForSomeone(): void {
    const v = this.velocity, speed = Math.hypot(v[0], v[2])
    if (this._fmpCool > 0 || speed < this.shoveSpeed) return
    const physics = this.scene?.physics
    const animator = this.fmpModel()?.animator
    if (!physics || !animator) return
    const own = this.collider
    const p = this.worldPosition, wx = v[0] / speed, wz = v[2] / speed
    const cos = Math.cos(this.shoveAngle * Math.PI / 180)
    // Near enough that the hands, coming up now, meet them as it gets to them.
    const reach = this.shoveContact + speed * this.shoveLead
    let best: { node: Node; side: number; dist: number } | null = null
    for (const hit of physics.overlapSphere([p[0], p[1] + 1, p[2]], reach + 0.5, { ignore: own ?? this })) {
      const person = this.fmpPersonOf(hit.node)
      if (!person) continue
      const q = person.worldPosition, ox = q[0] - p[0], oz = q[2] - p[2], dist = Math.hypot(ox, oz)
      if (dist > reach || dist < 1e-3) continue
      if ((ox * wx + oz * wz) / dist < cos) continue
      // Positive to the left: +X when going +Z.
      const side = (ox * wz - oz * wx) / dist
      if (!best || dist < best.dist) best = { node: person, side, dist }
    }
    if (!best) return
    const trigger = best.side > 0.12 ? 'ShoveLeft' : best.side < -0.12 ? 'ShoveRight' : 'ShoveBoth'
    // Which of that side's pushes: at random, never the one played last.
    const count = Math.max(1, Math.round(trigger === 'ShoveLeft' ? this.shoveLeftVariants : trigger === 'ShoveRight' ? this.shoveRightVariants : this.shoveBothVariants))
    let variant = 1 + Math.floor(Math.random() * count)
    if (count > 1 && variant === this._fmpLastVariant[trigger]) variant = variant % count + 1
    this._fmpLastVariant[trigger] = variant
    animator.setTrigger(`${trigger}${variant}`)
    this._fmpTarget = best.node
    this._fmpTargetAge = 0
    this._fmpWay = [wx, wz]
    this._fmpSpeed = speed
    this._fmpCool = this.shoveCooldown
  }

  /** The hands meet them: they are sent off sideways and on, and the runner loses a little of its speed. */
  @eventListener('animation:Shove')
  fmpShoved(): void {
    const target = this._fmpTarget
    this._fmpTarget = null
    if (!target) return
    const p = this.worldPosition, q = target.worldPosition
    // They got out of the way.
    if (Math.hypot(q[0] - p[0], q[2] - p[2]) > this.shoveContact + 0.5) return
    const [wx, wz] = this._fmpWay
    // Away from the runner's line, and along it.
    const side = (q[0] - p[0]) * wz - (q[2] - p[2]) * wx >= 0 ? 1 : -1
    const ax = wz * side, az = -wx * side
    const scale = Math.max(0.5, Math.min(1.5, this._fmpSpeed / 3)) * this.shovePush
    const push: [number, number, number] = [(ax * 0.8 + wx * 0.6) * scale, 0, (az * 0.8 + wz * 0.6) * scale]
    const reactions = this.scene?.physics?.reactionsFor(target)
    if (reactions) reactions.push(push)
    else if (target instanceof CharacterNode) target.knockback(push)
    this.knockback([-wx * this._fmpSpeed * this.shoveSlowdown, 0, -wz * this._fmpSpeed * this.shoveSlowdown])
  }

  /**
   * On Jump: what is in front, if anything is to be vaulted or climbed, and the animator told to ('go'). Looking
   * `further` than its reach, a wall that far takes the Jump and is gone over once in reach ('later').
   */
  private fmpGoOver(further: number): 'go' | 'later' | null {
    const physics = this.scene?.physics, body = this.body
    const animator = this.fmpModel()?.animator
    if (!physics || !body || !animator) return null
    const p = this.worldPosition
    // Which way: where it is being driven, else where it faces.
    const it = this.intent, m = Math.hypot(it.move[0], it.move[1])
    let dx: number, dz: number
    if (m > 0.2) {
      const b = it.basisYaw * Math.PI / 180, f = it.move[1] / m, r = it.move[0] / m
      dx = Math.sin(b) * f - Math.cos(b) * r; dz = Math.cos(b) * f + Math.sin(b) * r
    } else { const fw = this.worldForward; const l = Math.hypot(fw[0], fw[2]) || 1; dx = fw[0] / l; dz = fw[2] / l }
    const v = this.velocity, reach = this.traverseReach + Math.hypot(v[0], v[2]) * this.traverseLead
    const look = reach + further
    const ground = physics.raycast([p[0], p[1] + 1, p[2]], [p[0], p[1] - 1, p[2]], { ignore: body, groundOnly: true })
    const feet = ground ? ground.point[1] : p[1]
    // The wall: the nearest of rays at the knees, the waist and the chest.
    let wall: { d: number; x: number; z: number; nx: number; nz: number } | null = null
    for (const h of [0.35, 0.8, 1.2]) {
      const hit = physics.raycast([p[0], feet + h, p[2]], [p[0] + dx * look, feet + h, p[2] + dz * look], { ignore: body, groundOnly: true })
      if (!hit || hit.normal[1] > 0.5) continue
      if (!wall || hit.distance < wall.d) wall = { d: hit.distance, x: hit.point[0], z: hit.point[2], nx: hit.normal[0], nz: hit.normal[2] }
    }
    if (!wall) return null
    // It goes over the way it runs: how far that is off square to the wall (degrees, + with the wall's face-on way to
    // the left), and too oblique, no vault or climb.
    const nl = Math.hypot(wall.nx, wall.nz) || 1
    const ix = -wall.nx / nl, iz = -wall.nz / nl
    const slant = Math.atan2(ix * dz - iz * dx, dx * ix + dz * iz) * 180 / Math.PI
    if (Math.abs(slant) > this.traverseMaxSlant) return null
    const square = Math.max(0.5, Math.cos(slant * Math.PI / 180))
    // Probes along its way, past the face.
    const down = (ahead: number, from: number) => physics.raycast(
      [wall!.x + dx * ahead, from, wall!.z + dz * ahead], [wall!.x + dx * ahead, feet - 0.5, wall!.z + dz * ahead], { ignore: body, groundOnly: true })
    const topHit = down(0.15, feet + this.vaultHeight + this.climbHeight + 0.5)
    if (!topHit) return null
    const top = topHit.point[1], height = top - feet
    if (height < this.traverseLowest) return null
    const far = down(0.9, top + 0.5)
    const deep = !!far && Math.abs(far.point[1] - top) < 0.15
    let kind: 'Vault' | 'Climb' | null = null
    if (deep && height <= this.climbHeight) {
      // Room to stand on it.
      const clear = !physics.raycast([wall.x + dx * 0.6, top + 0.1, wall.z + dz * 0.6], [wall.x + dx * 0.6, top + 1.8, wall.z + dz * 0.6], { ignore: body })
      if (clear) kind = 'Climb'
    } else if (!deep && height <= this.vaultHeight) {
      const land = down(1.3, top + 0.5)
      if (land && Math.abs(land.point[1] - feet) < 0.4) kind = 'Vault'
    }
    if (!kind) return null
    consumeRequest(this.intent as ControlIntent, 'jump')
    if (wall.d > reach) return 'later'
    // Its hips stand off the wall by contactOffset as the hands meet the top: further along a slanted way.
    animator.setMotionTarget({
      distance: Math.max(0.15, wall.d - this.contactOffset / square), height,
      yaw: Math.atan2(dx, dz) * 180 / Math.PI, slant, depth: deep ? 1 : 0.3,
      ...(kind === 'Climb' ? { after: this.contactOffset / square + this.climbOn } : {}),
    })
    animator.setTrigger(kind)
    return 'go'
  }

  /** A Character among what a query met: the node itself, or one a Collider carries. */
  private fmpPersonOf(node: Node | null): CharacterNode | null {
    if (!node || node === this || node === this.collider) return null
    if (node instanceof CharacterNode) return node
    for (const c of node.children) if (c instanceof CharacterNode && c !== this) return c
    return null
  }

  /** The character's model: the first child with an animator. */
  private fmpModel(): ModelNode | null {
    for (const n of this.children) { const m = n as ModelNode; if (m.animator) return m }
    return null
  }
}
