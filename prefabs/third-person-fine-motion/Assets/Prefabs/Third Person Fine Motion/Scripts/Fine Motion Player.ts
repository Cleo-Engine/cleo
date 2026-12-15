import { CharacterNode, isRequested, consumeRequest, type ControlIntent, type ModelNode } from 'cleo'
import { attribute } from 'cleo/decorators'

/**
 * Fine Motion's player, on its Character. Its Character steers round posts, walls and people by itself (Avoid
 * obstacles), and the captures it plays lean and sidestep along the bent path. A low obstacle it walks or runs into
 * is gone over by itself; a taller one on Jump. Which way over is chosen from what is there: a ledge deep enough to
 * stand on is climbed, a wall is vaulted onto the ground beyond (lower too, down to a drop it can take), and a wall
 * over a bigger drop is climbed onto and stood on if it is wide enough, else jumped. The animator's Vault or Climb
 * state does it, told about the obstacle first. Standing, it looks where the camera looks (the animator's Look layers
 * read lookYaw, lookPitch and the weights), and turns on the spot with its turn clips once the camera is far round.
 */
export default class FineMotionPlayerNode extends CharacterNode {
  /** Metres ahead it looks for something to vault or climb. */
  @attribute traverseReach = 1.4
  /** Seconds ahead, at the speed it is going, it looks further: running, it goes over from further back. */
  @attribute traverseLead = 0.5
  /** Metres: the lowest thing worth going over. Lower, it steps or jumps over it. */
  @attribute traverseLowest = 0.35
  /** Metres: lower than this, it goes over what it moves into by itself, with no Jump. */
  @attribute autoTraverseBelow = 0.5
  /** Metres a second it must be going, the stick held, to go over a low obstacle by itself. */
  @attribute autoTraverseSpeed = 0.5
  /** Seconds between its looks ahead for a low obstacle to go over by itself. */
  @attribute autoTraverseCheck = 0.1
  /** Metres: the highest wall it vaults. */
  @attribute vaultHeight = 1.25
  /** Metres: the highest ledge it climbs onto. */
  @attribute climbHeight = 1.15
  /** Metres deep a top must be to stand on it: deeper, it climbs onto it; thinner, it vaults it. */
  @attribute standDepth = 0.6
  /** Metres the ground beyond a wall may be lower than here for a vault to drop down to it. Further down, no vault. */
  @attribute dropLimit = 1.5
  /** Metres between the hips and the wall as the hands meet its top. */
  @attribute contactOffset = 0.4
  /** Metres onto a ledge it climbs before it stands up on it. */
  @attribute climbOn = 0.6
  /** Metres it stops short of the far edge of a top it climbs onto over a drop. */
  @attribute edgeMargin = 0.25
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
  private _fmpPending = 0
  private _fmpAutoIn = 0
  private _fmpLook = 0
  private _fmpLookCrouch = 0

  onUpdate(delta: number) {
    this.fmpLook(delta)
    const ready = this.isGrounded && !this.crouched && !this.traverseHold
    // A Jump held back for a wall still a little ahead: over it once in reach, or nothing if it is gone.
    if (this._fmpPending > 0) {
      this._fmpPending = ready && this.fmpGoOver(0, false) === 'go' ? 0 : Math.max(0, this._fmpPending - delta)
    }
    const v = this.velocity, speed = Math.hypot(v[0], v[2])
    if (isRequested(this.intent, 'jump') && ready) {
      if (this.fmpGoOver(speed * this.traverseBuffer, false) === 'later') this._fmpPending = this.traverseBuffer
    }
    // Moving into something low: over it by itself, a look ahead every so often.
    this._fmpAutoIn -= delta
    if (ready && this._fmpAutoIn <= 0 && this.hasMoveInput && speed >= this.autoTraverseSpeed) {
      this._fmpAutoIn = this.autoTraverseCheck
      this.fmpGoOver(0, true)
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

  /**
   * What is in front, if anything is to be gone over, and the animator told to ('go'): measured for its height, how
   * deep its top is and where the ground beyond is. On Jump (`auto` false) anything up to the highest it vaults or
   * climbs; looking `further` than its reach, a wall that far takes the Jump and is gone over once in reach
   * ('later'). By itself (`auto`), only what is lower than autoTraverseBelow, once in reach.
   */
  private fmpGoOver(further: number, auto: boolean): 'go' | 'later' | null {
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
    } else if (auto) return null
    else { const fw = this.worldForward; const l = Math.hypot(fw[0], fw[2]) || 1; dx = fw[0] / l; dz = fw[2] / l }
    const v = this.velocity, reach = this.traverseReach + Math.hypot(v[0], v[2]) * this.traverseLead
    const look = reach + further
    const ground = physics.raycast([p[0], p[1] + 1, p[2]], [p[0], p[1] - 1, p[2]], { ignore: body, groundOnly: true })
    const feet = ground ? ground.point[1] : p[1]
    // The wall: the nearest of rays at the knees, the waist and the chest (only the knees for a low one).
    let wall: { d: number; x: number; z: number; nx: number; nz: number } | null = null
    for (const h of auto ? [this.traverseLowest] : [this.traverseLowest, 0.8, 1.2]) {
      const hit = physics.raycast([p[0], feet + h, p[2]], [p[0] + dx * look, feet + h, p[2] + dz * look], { ignore: body, groundOnly: true })
      if (!hit || hit.normal[1] > 0.5) continue
      if (!wall || hit.distance < wall.d) wall = { d: hit.distance, x: hit.point[0], z: hit.point[2], nx: hit.normal[0], nz: hit.normal[2] }
    }
    if (!wall) return null
    if (auto && wall.d > reach) return null
    // It goes over the way it runs: how far that is off square to the wall (degrees, + with the wall's face-on way to
    // the left), and too oblique, no vault or climb.
    const nl = Math.hypot(wall.nx, wall.nz) || 1
    const ix = -wall.nx / nl, iz = -wall.nz / nl
    const slant = Math.atan2(ix * dz - iz * dx, dx * ix + dz * iz) * 180 / Math.PI
    if (Math.abs(slant) > this.traverseMaxSlant) return null
    const square = Math.max(0.5, Math.cos(slant * Math.PI / 180))
    // Probes down along its way, from the face on: down to a drop it could take, and a little more.
    const lowest = feet - this.dropLimit - 0.5
    const down = (ahead: number, from: number) => physics.raycast(
      [wall!.x + dx * ahead, from, wall!.z + dz * ahead], [wall!.x + dx * ahead, lowest, wall!.z + dz * ahead], { ignore: body, groundOnly: true })
    // The floor just before the face rises (stairs, a slope): that is the way it walks up, not something to go over.
    const before = down(-0.15, feet + 0.6)
    if (before && before.point[1] - feet > 0.1) return null
    const topHit = down(0.15, feet + this.vaultHeight + this.climbHeight + 0.5)
    if (!topHit) return null
    const top = topHit.point[1], height = top - feet
    if (height < this.traverseLowest || (auto && height >= this.autoTraverseBelow)) return null
    // How deep the top is: on along it until the ground is no longer at its height. Past 2 m, a ledge.
    let depth = 2
    for (let ahead = 0.3; ahead <= 2 + 1e-6; ahead += 0.15) {
      const h = down(ahead, top + 0.5)
      if (!h || Math.abs(h.point[1] - top) > 0.15) { depth = ahead - 0.15; break }
    }
    // The ground beyond: just past the far edge. None found: further down than it could drop.
    const beyond = depth < 2 ? down(depth + 0.4, top + 0.5) : null
    const land = beyond ? beyond.point[1] - feet : -Infinity
    let kind: 'Vault' | 'Climb' | null = null
    let after: number | undefined
    const headroom = (ahead: number) => !physics.raycast([wall!.x + dx * ahead, top + 0.1, wall!.z + dz * ahead], [wall!.x + dx * ahead, top + 1.8, wall!.z + dz * ahead], { ignore: body })
    if (depth >= this.standDepth && height <= this.climbHeight) {
      // A ledge: up onto it, on as far as climbOn (short of its far edge, when it has one that near).
      if (headroom(Math.min(0.6, depth - 0.1))) {
        kind = 'Climb'
        after = this.contactOffset / square + Math.min(this.climbOn, Math.max(0.2, depth - this.edgeMargin))
      }
    } else if (depth < this.standDepth && height <= this.vaultHeight && land >= -this.dropLimit && land <= 0.4) {
      // A wall with ground beyond, level or lower down: over it, landing there.
      kind = 'Vault'
    } else if (depth >= this.standDepth / 2 && height <= this.climbHeight && headroom(depth / 2)) {
      // A wall over a bigger drop, wide enough to stand on: up onto it, stopping short of the far edge.
      kind = 'Climb'
      after = this.contactOffset / square + Math.max(0.1, depth - this.edgeMargin)
    }
    if (!kind) return null
    if (!auto) consumeRequest(this.intent as ControlIntent, 'jump')
    if (wall.d > reach) return 'later'
    // Its hips stand off the wall by contactOffset as the hands meet the top: further along a slanted way.
    animator.setMotionTarget({
      distance: Math.max(0.15, wall.d - this.contactOffset / square), height,
      yaw: Math.atan2(dx, dz) * 180 / Math.PI, slant, depth,
      ...(kind === 'Vault' ? { land: Math.max(-this.dropLimit, Math.min(0, land)) } : {}),
      ...(after !== undefined ? { after } : {}),
    })
    animator.setTrigger(kind)
    return 'go'
  }

  /** The character's model: the first child with an animator. */
  private fmpModel(): ModelNode | null {
    for (const n of this.children) { const m = n as ModelNode; if (m.animator) return m }
    return null
  }
}
