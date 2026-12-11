import { Events, MathUtils, Node, type TemplateName } from 'cleo'
import { attribute } from 'cleo/decorators'

/** Where a shot starts and which way it goes: the holder's view, through the crosshair. */
export interface AimRay {
  readonly eye: ArrayLike<number>
  readonly dir: ArrayLike<number>
}

/** What a shot hit, for a subclass's `onHit`. */
export interface ShotHit {
  readonly point: number[]
  readonly normal: number[]
  readonly node: Node | null
}

/**
 * A gun: fire rate, damage, spread, a magazine and a reload. Its shots are rays from the holder's view (a Weapon
 * Holder hands it the aim every frame), each pellet its own way inside the spread. A Health on what a shot hits, or on
 * a parent of it, takes the damage; a body that moves is pushed. Extend it for a gun that does something else and
 * override `shoot`. Dispatches `Fired` at itself after each shot, and announces its rounds on the game channel
 * (`shooter:Ammo`) for a HUD.
 */
export default class WeaponNode extends Node {
  /** Hit points a shot takes from a Health it hits (each pellet its share). */
  @attribute damage = 20
  /** Shots a second. */
  @attribute fireRate = 8
  /** Fire while the trigger is held; off: one shot a press. */
  @attribute automatic = true
  /** Rays a shot fires (a shotgun fires several). */
  @attribute pellets = 1
  /** How far a shot may stray from the aim, in degrees. */
  @attribute spread = 1.5
  /** The same, while aiming. */
  @attribute aimSpread = 0.25
  /** Rounds a magazine holds. */
  @attribute magazine = 30
  /** Rounds carried to reload from. */
  @attribute reserve = 120
  /** Seconds a reload takes. */
  @attribute reloadTime = 1.5
  /** The farthest a shot reaches, in metres. */
  @attribute range = 150
  /** How hard a shot pushes a body it hits. */
  @attribute impulse = 3
  /** How far the view kicks up a shot, in degrees. */
  @attribute recoil = 1.2
  /** Made at the muzzle on each shot. */
  @attribute muzzleFlash: TemplateName = 'Muzzle Flash'
  /** Made where a shot hits. */
  @attribute impact: TemplateName = 'Bullet Impact'

  /** Rounds loaded. */
  rounds = 0
  /** Rounds carried. */
  carried = 0
  private _wpnCool = 0
  private _wpnReload = 0
  private _wpnWasDown = false
  private readonly _wpnDir = [0, 0, 1]

  onStart() {
    this.rounds = this.magazine
    this.carried = this.reserve
  }

  /** Whether it is reloading. */
  get reloading(): boolean { return this._wpnReload > 0 }

  onUpdate(delta: number) {
    if (this._wpnCool > 0) this._wpnCool -= delta
    if (this._wpnReload > 0) {
      this._wpnReload -= delta
      if (this._wpnReload <= 0) {
        const taken = Math.min(this.magazine - this.rounds, this.carried)
        this.rounds += taken
        this.carried -= taken
        this.announce()
      }
    }
  }

  /**
   * The trigger, every frame, from the holder: `down` while held, the aim to shoot along, whether the holder aims
   * down the sights, and who is shooting (never hit). Returns whether it fired.
   */
  pullTrigger(down: boolean, aim: AimRay, aiming: boolean, shooter: Node): boolean {
    const pressed = down && !this._wpnWasDown
    this._wpnWasDown = down
    if (!down || this.reloading || this._wpnCool > 0) return false
    if (!this.automatic && !pressed) return false
    if (this.rounds <= 0) { if (pressed) this.reload(); return false }
    this.rounds--
    this._wpnCool = 1 / Math.max(0.1, this.fireRate)
    this.shoot(aim, aiming ? this.aimSpread : this.spread, shooter)
    this.dispatchEvent('Fired', { recoil: this.recoil, rounds: this.rounds })
    this.announce()
    return true
  }

  /** Start a reload, when it has rounds to take and room for them. */
  reload(): void {
    if (this.reloading || this.rounds >= this.magazine || this.carried <= 0) return
    this._wpnReload = this.reloadTime
    this.dispatchEvent('Reloading', { seconds: this.reloadTime })
  }

  /** Say how many rounds it has, on the game channel. */
  announce(): void { Events.emit('shooter:Ammo', this.rounds, this.carried, this.name) }

  /** One shot: its pellets' rays, the damage and pushes, and the effects. */
  protected shoot(aim: AimRay, spread: number, shooter: Node): void {
    const scene = this.scene
    if (!scene) return
    const muzzle = this.find('Muzzle') ?? this
    const m = muzzle.worldPosition
    if (this.muzzleFlash) scene.instantiate(this.muzzleFlash, { position: [m[0], m[1], m[2]] })
    const pellets = Math.max(1, Math.round(this.pellets))
    for (let k = 0; k < pellets; k++) {
      MathUtils.randomInCone(this._wpnDir, aim.dir, spread)
      const e = aim.eye, d = this._wpnDir
      const to = [e[0] + d[0] * this.range, e[1] + d[1] * this.range, e[2] + d[2] * this.range]
      const hit = scene.physics.raycast([e[0], e[1], e[2]], to, { reject: owner => !!owner && (owner === shooter || owner.isDescendantOf(shooter)) })
      if (!hit) continue
      const point = [hit.point[0], hit.point[1], hit.point[2]], normal = [hit.normal[0], hit.normal[1], hit.normal[2]]
      this.onHit({ point, normal, node: hit.node }, this.damage / pellets, shooter)
      const body = hit.body as { isDynamic?: boolean; impulse?(v: number[], at: number[]): void; wakeUp?(): void; owner?: Node } | null
      if (body?.isDynamic && this.impulse > 0) {
        const o = body.owner?.worldPosition ?? point
        const push = this.impulse / pellets
        body.wakeUp?.()
        body.impulse?.([d[0] * push, d[1] * push, d[2] * push], [point[0] - o[0], point[1] - o[1], point[2] - o[2]])
      }
      if (this.impact) {
        const facing = MathUtils.aimFromDirection(normal as any)
        scene.instantiate(this.impact, { position: point, rotation: [facing.pitch, facing.yaw, 0] })
      }
    }
  }

  /** What a hit does: damage to the Health of what it hit, or of a parent of it. */
  protected onHit(hit: ShotHit, damage: number, shooter: Node): void {
    for (let n: Node | null = hit.node; n; n = n.parent) {
      const health = n.find('Health') as (Node & { damage?(amount: number, from?: Node): void }) | undefined
      if (health && typeof health.damage === 'function') { health.damage(damage, shooter); return }
    }
  }
}
