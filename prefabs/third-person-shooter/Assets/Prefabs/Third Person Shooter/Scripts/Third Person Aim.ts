import { CameraRigNode, Input, type ActionName, type CharacterNode, type ModelNode } from 'cleo'
import { attribute } from 'cleo/decorators'

/**
 * Aiming in third person, on the player's Camera Rig: while Aim is held the camera eases in over the shoulder, the
 * Character turns to face where the camera looks and slows to a walk, and the mannequin's animator is told
 * (`aiming`), so its upper body raises the weapon. Let go and it all eases back.
 */
export default class ThirdPersonAimNode extends CameraRigNode {
  /** The input action that aims. */
  @attribute aimAction: ActionName = 'Aim'
  /** How far behind the camera sits, not aiming, in metres. */
  @attribute hipDistance = 4
  /** How far behind, aiming. */
  @attribute aimDistance = 1.8
  /** How far to the side the camera sits, not aiming, in metres. Negative is to the right. */
  @attribute hipShoulder = 0
  /** How far to the side, aiming. */
  @attribute aimShoulder = -0.55
  /** How fast the Character moves while aiming, in metres a second. */
  @attribute aimWalkSpeed = 2.2
  /** Seconds the camera takes to move between the two. */
  @attribute easeTime = 0.15

  // Distinct names: a script's fields are the node's own properties, beside the engine's.
  private _tpaAim = 0
  private _tpaAiming = false
  private _tpaWalk = 0
  private _tpaFacing: CharacterNode['facingMode'] = 'velocity'

  onStart() {
    const body = this.tpaCharacter()
    if (body) { this._tpaWalk = body.walkSpeed; this._tpaFacing = body.facingMode }
    this.armLength = this.hipDistance
  }

  onUpdate(delta: number) {
    const aiming = Input.pressed(this.aimAction)
    const k = this.easeTime > 0 ? 1 - Math.exp(-delta / (this.easeTime / 3)) : 1
    this._tpaAim += ((aiming ? 1 : 0) - this._tpaAim) * k
    const t = this._tpaAim
    this.armLength = this.hipDistance + (this.aimDistance - this.hipDistance) * t
    this.socketOffset[0] = this.hipShoulder + (this.aimShoulder - this.hipShoulder) * t

    if (aiming === this._tpaAiming) return
    this._tpaAiming = aiming
    const body = this.tpaCharacter()
    if (body) {
      // Aiming, it faces the camera's way and strafes; not aiming, it faces the way it moves again.
      body.facingMode = aiming ? 'aim' : this._tpaFacing
      body.walkSpeed = aiming ? this.aimWalkSpeed : this._tpaWalk
    }
    this.tpaModel()?.animator?.setBool('aiming', aiming)
  }

  /** The Character the rig belongs to: its parent. */
  private tpaCharacter(): CharacterNode | null {
    const p = this.parent
    return p && p.nodeType === 'character' ? (p as CharacterNode) : null
  }

  /** The character's model: the first one beside the rig with an animator. */
  private tpaModel(): ModelNode | null {
    for (const n of this.parent?.children ?? []) {
      const m = n as ModelNode
      if (m.animator) return m
    }
    return null
  }
}
