import { CameraRigNode, type Node } from 'cleo'
import { attribute } from 'cleo/decorators'

/**
 * The first-person head: its eye height eases down while the Character crouches, the view bobs as it walks, and it
 * dips when it lands from a fall. On the Head camera rig, a child of the player's Character.
 */
export default class FirstPersonViewNode extends CameraRigNode {
  /** How high the eyes are, standing, in metres. */
  @attribute eyeHeight = 1.65
  /** How high, crouched. */
  @attribute crouchEyeHeight = 1.05
  /** Seconds the eye takes to move between the two. */
  @attribute crouchEase = 0.15
  /** How far the view bobs as the player walks, in metres. 0: none. */
  @attribute bob = 0.03
  /** Bobs a metre walked. */
  @attribute bobRate = 0.75
  /** How far the view dips on landing from a fall, in metres. */
  @attribute landingDip = 0.08

  // Distinct names: a script's fields are the node's own properties, beside the engine's.
  private _eyeNow = 1.65
  private _bobPhase = 0
  private _bobWeight = 0
  private _dipNow = 0
  private _fallTime = 0

  onStart() {
    this._eyeNow = this.eyeHeight
    this.setPosition([0, this._eyeNow, 0])
  }

  onUpdate(delta: number) {
    const character = this.parent as (Node & { crouched?: boolean }) | null
    if (!character) return
    const crouched = !!character.crouched
    const grounded = character.isGrounded
    const speed = character.planarSpeed

    // The eye: toward its height for a crouch or a stand, a critically damped ease.
    const want = crouched ? this.crouchEyeHeight : this.eyeHeight
    const k = this.crouchEase > 0 ? 1 - Math.exp(-delta / (this.crouchEase / 3)) : 1
    this._eyeNow += (want - this._eyeNow) * k

    // The bob: only walking on the ground, fading in and out.
    const walking = grounded && speed > 0.5
    this._bobWeight += ((walking ? 1 : 0) - this._bobWeight) * (1 - Math.exp(-delta * 8))
    if (walking) this._bobPhase += speed * delta * this.bobRate * Math.PI * 2
    const bobY = Math.sin(this._bobPhase) * this.bob * this._bobWeight

    // The dip: a landing after a fall drops the view, which springs back.
    if (!grounded) this._fallTime += delta
    else {
      if (this._fallTime > 0.25) this._dipNow = this.landingDip * Math.min(1, this._fallTime)
      this._fallTime = 0
    }
    this._dipNow *= Math.exp(-delta * 7)

    // The rig follows nothing: its own place under the Character is where the eyes are.
    this.setPosition([0, this._eyeNow + bobY - this._dipNow, 0])
  }
}
