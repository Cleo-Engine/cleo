import { AnimatedSpriteNode, CharacterBody2DNode, ControllerNode, Node, TriggerNode } from 'cleo'
import type { Camera2DNode, NodeName } from 'cleo'
import { child, attribute, animAction, onEnter } from 'cleo/decorators'
import type DuskPlayer from '@/Characters/Warrior/Scripts/DuskPlayer'

/**
 * Duskwell -- a Ruin Guard: the knight of the Pixel Platformer set, gone dark (the Ruin Guard template). Attach to a
 * walking Character Body 2D whose children are `Sprite` (the Ruin Guard sprite animation, its state machine playing
 * idle / run / jump / fall / land from the body), `Blade` (an Area 2D the attack frames switch on) and, last, its `Guard
 * Brain` AI Controller.
 *
 * The brain decides what the guard does (the Guard Brain asset): walk its route, chase the player it sees
 * across the 2D navigation -- jumping between platforms where the path says --, attack when close and
 * level, search where it lost the player, walk home. This script does what a goal cannot: the swing, the
 * hurt and the death, and it publishes the facts the brain reads, as fields: `attackReady`, `isAttacking`,
 * `isHurt`, `isDead`, `targetDead`, `distanceFromHome`.
 *
 * The player's script reads `contactDamage` from the Blade's owner, so the Blade hurts the player while
 * the swing has it switched on.
 */
export default class DuskGuard extends CharacterBody2DNode {
  @attribute
  public maxHealth: number = 3
  @attribute
  public health: number = 3
  @attribute
  public contactDamage: number = 1
  /** Seconds between swings. */
  @attribute
  public attackCooldown: number = 1.1
  /** A sword hit's push away, and up. */
  @attribute
  public knockback: number = 7
  @attribute
  public knockup: number = 4
  /** Seconds a hit staggers it. */
  @attribute
  public hurtSeconds: number = 0.35
  /** Diamonds it drops. */
  @attribute
  public reward: number = 2
  /** Seconds a swing lasts, and the death plays before it goes. */
  @attribute
  public swingSeconds: number = 0.75
  @attribute
  public deathSeconds: number = 1.6
  /** The camera's shake when it is hit: how far, and for how long. */
  @attribute
  public shakeStrength: number = 0.12
  @attribute
  public shakeSeconds: number = 0.15

  // --- who it meets: picked in the inspector --------------------------------------------------------------
  /** The player it fights, and the camera its hits shake. */
  @attribute('Scene')
  public player: NodeName = 'Player'
  @attribute('Scene')
  public camera: NodeName = 'Camera'
  /** The player's weapon: the Area 2D whose touch hurts it. */
  @attribute('Scene')
  public weapon: NodeName = 'Sword'

  @child('Sprite')
  private _sprite: AnimatedSpriteNode = null
  @child('Blade')
  private _blade: TriggerNode = null
  @child('Guard Brain')
  private _brain?: ControllerNode
  private _player?: DuskPlayer
  private _camera?: Camera2DNode
  private _home: [number, number] = [0, 0]
  private _attacking: boolean = false
  private _attackLeft: number = 0
  private _cooldownLeft: number = 0
  private _hurtLeft: number = 0
  private _dead: boolean = false
  private _deadLeft: number = 0

  onStart() {
    this._player = (this.findNode(this.player) ?? undefined) as DuskPlayer | undefined
    this._camera = (this.findNode(this.camera) ?? undefined) as Camera2DNode | undefined
    this._home = [this.position[0], this.position[1]]
    // Where Return walks back to: the brain's goal point, read when a state targets 'point'.
    if (this._brain) this._brain.goalPoint = [this._home[0], this._home[1], 0]
    this.health = this.maxHealth
  }

  public get attackReady(): boolean { return !this._attacking && this._cooldownLeft <= 0 && this.isGrounded && !this._dead }
  public get isAttacking(): boolean { return this._attacking }
  public get isHurt(): boolean { return this._hurtLeft > 0 }
  public get isDead(): boolean { return this._dead }
  public get targetDead(): boolean { return this._player?.isDead === true }
  public get distanceFromHome(): number {
    return Math.hypot(this.position[0] - this._home[0], this.position[1] - this._home[1])
  }

  onUpdate(delta: number) {
    this._cooldownLeft = Math.max(0, this._cooldownLeft - delta)
    this._hurtLeft = Math.max(0, this._hurtLeft - delta)
    if (this._sprite) this._sprite.opacity = this._hurtLeft > 0 && Math.floor(this._hurtLeft * 20) % 2 === 0 ? 0.4 : 1
    if (this._dead) {
      this._deadLeft -= delta
      if (this._deadLeft <= 0) this.remove()
      return
    }
    if (this._attacking) {
      this._attackLeft -= delta
      if (this._attackLeft <= 0) this._attacking = false
    }
    // The brain's Attack state is the cue; the swing is ours.
    if (this._brain?.behaviorState === 'Attack' && this.attackReady) this._swing()
  }

  private _swing() {
    const p = this._player
    if (p) this.facing = p.worldPosition[0] - this.worldPosition[0]
    this._attacking = true
    this._attackLeft = this.swingSeconds
    this._cooldownLeft = this.attackCooldown
    this._attackClip()
  }

  // ----- the sprite: commands sent down to it (animator:*), never a call on it ------------------------

  @animAction('attack', { restart: true })
  private _attackClip(): void {}

  @animAction('dead', { restart: true })
  private _deadClip(): void {}

  onAnimationFinished(clip: string) {
    if (clip === 'attack') {
      this._attacking = false
      // Back on the sprite's state machine (idle, run).
      this.dispatchDown('animator:Resume')
    }
  }

  /** A hurt or dead guard's motion is its own: the knock-back's arc, slowed along the ground. */
  onMove2D(dt: number): boolean {
    if (this._hurtLeft <= 0 && !this._dead) return false
    if (this.isGrounded) {
      const v = this.velocity2D
      const step = this.deceleration * dt
      v[0] = v[0] > 0 ? Math.max(0, v[0] - step) : Math.min(0, v[0] + step)
    }
    return true
  }

  /** The player's weapon, while a swing has it switched on. */
  @onEnter()
  private _struck(other: Node) {
    if (!this._dead && other.name === this.weapon) this.takeHit(1, other)
  }

  public takeHit(damage: number, from: Node | null) {
    if (this._dead) return
    this.health -= damage
    const away = from ? Math.sign(this.worldPosition[0] - from.worldPosition[0]) || 1 : 1
    this.velocity2D[0] = away * this.knockback
    this.velocity2D[1] = this.knockup
    this._attacking = false
    this._hurtLeft = this.hurtSeconds
    this._camera?.shake(this.shakeStrength, this.shakeSeconds)
    if (this.health > 0) return
    this._dead = true
    this._deadLeft = this.deathSeconds
    this._deadClip()
    if (this._blade) this._blade.enabled = false
    this._player?.collect('diamond', this.reward)
  }
}
