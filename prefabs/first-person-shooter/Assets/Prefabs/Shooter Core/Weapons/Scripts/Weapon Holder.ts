import { CameraRigNode, Input, MathUtils, Node, type ActionName, type Vec3 } from 'cleo'
import { attribute } from 'cleo/decorators'
import type WeaponNode from '@/Prefabs/Shooter Core/Weapons/Scripts/Weapon'

/**
 * The player's side of the weapons: carries them (its children), switches between them, and reads Fire, Aim, Reload
 * and Switch Weapon. It aims through the camera rig of the player it belongs to: a shot goes where the crosshair is.
 * In first person (`moveToAim` on) it is a child of the camera rig and brings the weapon from the hip to the middle of
 * the view while aiming; on a third-person character it sits on the hand and stays there.
 */
export default class WeaponHolderNode extends Node {
  @attribute fireAction: ActionName = 'Fire'
  @attribute aimAction: ActionName = 'Aim'
  @attribute reloadAction: ActionName = 'Reload'
  @attribute switchAction: ActionName = 'Switch Weapon'
  /** The field of view while aiming, in degrees. */
  @attribute aimFov = 55
  /** Seconds the aim takes to come up. */
  @attribute aimTime = 0.12
  /** First person: the weapons move between the hip and the middle of the view. */
  @attribute moveToAim = true
  /** Where the weapon sits at the hip, in metres from the eye (right, up, forward). */
  @attribute hip: Vec3 = [0.22, -0.2, 0.42]
  /** Where it sits while aiming. */
  @attribute aimed: Vec3 = [0, -0.12, 0.32]
  /** How fast a kick of the view settles, a second. */
  @attribute recoilReturn = 8

  /** Whether the player aims now. */
  aiming = false
  private _holdIndex = 0
  private _holdAim = 0
  private _holdBaseFov = 0
  private _holdKick = 0
  private readonly _holdDir = [0, 0, 1]
  private _holdAnnounced = false

  /** The weapons it carries: its children with a trigger to pull. */
  get weapons(): WeaponNode[] {
    return this.children.filter(c => typeof (c as unknown as WeaponNode).pullTrigger === 'function') as unknown as WeaponNode[]
  }

  /** The weapon in hand. */
  get current(): WeaponNode | null { return this.weapons[this._holdIndex] ?? null }

  onStart() {
    this.show(0)
  }

  onUpdate(delta: number) {
    const weapons = this.weapons
    if (!weapons.length) return
    // The first frame, once every weapon has started: the HUD learns the rounds in hand.
    if (!this._holdAnnounced) { this._holdAnnounced = true; this.current?.announce() }
    if (Input.started(this.switchAction)) this.show((this._holdIndex + 1) % weapons.length)
    const weapon = this.current
    const rig = this.rig()
    const player = this.player()

    // The aim: it eases up while held, and narrows the view.
    this.aiming = Input.pressed(this.aimAction) && !weapon?.reloading
    const k = this.aimTime > 0 ? Math.min(1, delta / this.aimTime) : 1
    this._holdAim += ((this.aiming ? 1 : 0) - this._holdAim) * k
    if (this.moveToAim) {
      const t = this._holdAim
      this.setPosition([this.hip[0] + (this.aimed[0] - this.hip[0]) * t, this.hip[1] + (this.aimed[1] - this.hip[1]) * t, this.hip[2] + (this.aimed[2] - this.hip[2]) * t])
    }
    if (rig?.fovEnabled) {
      if (!this._holdBaseFov) this._holdBaseFov = rig.fov
      rig.fov = this._holdBaseFov + (this.aimFov - this._holdBaseFov) * this._holdAim
    }

    // The kick settles back down.
    if (rig && this._holdKick > 0) {
      const back = Math.min(this._holdKick, this._holdKick * this.recoilReturn * delta)
      this._holdKick -= back
      rig.setOrbit(rig.yaw, rig.pitch + back)
    }

    if (!weapon) return
    if (Input.started(this.reloadAction)) weapon.reload()
    if (!rig) return
    const eye = (rig.children[0] ?? rig).worldPosition
    MathUtils.directionFromAim(this._holdDir, rig.yaw, rig.pitch)
    const fired = weapon.pullTrigger(Input.pressed(this.fireAction), { eye, dir: this._holdDir }, this.aiming, player)
    if (fired && weapon.recoil > 0) {
      rig.setOrbit(rig.yaw, rig.pitch - weapon.recoil)
      this._holdKick += weapon.recoil
    }
  }

  /** Take weapon `index` in hand; the others are put away. */
  show(index: number): void {
    const weapons = this.weapons
    this._holdIndex = Math.max(0, Math.min(index, weapons.length - 1))
    weapons.forEach((w, i) => { (w as unknown as Node).visible = i === this._holdIndex })
    this.current?.announce()
  }

  /** The player it belongs to: the node under the scene's root that holds it. */
  private player(): Node {
    const root = this.scene?.root
    let n: Node = this
    while (n.parent && n.parent !== root) n = n.parent
    return n
  }

  /** The camera rig it aims through: its own parent in first person, else the first one in the player. */
  private rig(): CameraRigNode | null {
    for (let n: Node | null = this.parent; n; n = n.parent) if (n instanceof CameraRigNode) return n
    const walk = (n: Node): CameraRigNode | null => {
      if (n instanceof CameraRigNode) return n
      for (const c of n.children) { const r = walk(c); if (r) return r }
      return null
    }
    return walk(this.player())
  }
}
