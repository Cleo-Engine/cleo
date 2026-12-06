import { AnimatedSpriteNode, CharacterBody2DNode, ControllerNode, Node, TriggerNode } from 'cleo'
import type { Camera2DNode, NodeName } from 'cleo'
import { child, attribute, animAction, eventListener, onEnter } from 'cleo/decorators'
import type DuskPlayer from '@/Characters/Warrior/Scripts/DuskPlayer'

/**
 * Duskwell -- a bat. Attach to a flying Character Body 2D (Movement Fly, One-way platforms off, Flip sprites off: the
 * Bat template's own settings) whose children are `Sprite` (the Bat sprite animation: sleep, wakeup, fly -- which bobs
 * on its wingbeat --, attack, hurt, die), `Bite` (an Area 2D that sees the player's layer: the player's script asks
 * this node's `contactDamage`) and, last, its `Bat Brain` AI Controller.
 *
 * The brain decides (the Bat Brain asset): asleep until it sees the player, it wakes, flies at the player
 * on the air grid -- round the pillar, not through it --, swoops when close, and flies home to roost when
 * it forgets the player. This script does what a goal cannot: waking, the swoop (a dash it owns in
 * onMove2D), the hurt and the death, and it publishes what the brain reads: `isAwake`, `swoopReady`,
 * `isSwooping`, `isHurt`, `isDead`, `distanceFromHome`.
 */
export default class DuskBat extends CharacterBody2DNode {
  @attribute
  public health: number = 3
  @attribute
  public contactDamage: number = 1
  @attribute
  public swoopSpeed: number = 7.5
  /** Seconds between swoops. */
  @attribute
  public swoopCooldown: number = 1.2
  @attribute
  public knockback: number = 8
  /** The bat's art faces left: its sprite is mirrored to face right. */
  @attribute
  public artFacesLeft: boolean = false
  /** Diamonds it drops. */
  @attribute
  public reward: number = 1

  // --- the swoop: a wind-up back, then a lunge at the player ---------------------------------------------
  /** Seconds the whole swoop lasts, and of them the wind-up, backing off at `windUpSpeed`. */
  @attribute('Swoop')
  public swoopSeconds: number = 0.55
  @attribute('Swoop')
  public windUpSeconds: number = 0.15
  @attribute('Swoop')
  public windUpSpeed: number = 2
  /** How far above the player's feet it aims. */
  @attribute('Swoop')
  public aimHeight: number = 1.2

  // --- a hit, and the death -----------------------------------------------------------------------------
  /** A hit's lift; seconds it staggers; the share of its speed it keeps after a second of the stagger. */
  @attribute('Hit')
  public knockup: number = 3
  @attribute('Hit')
  public hurtSeconds: number = 0.35
  @attribute('Hit')
  public hurtDrag: number = 0.02
  /** Seconds the death plays before it goes; its fall: gravity, top speed, and the sideways speed it keeps a second. */
  @attribute('Hit')
  public deathSeconds: number = 1.4
  @attribute('Hit')
  public deathGravity: number = 30
  @attribute('Hit')
  public deathMaxFall: number = 14
  @attribute('Hit')
  public deathDrag: number = 0.4
  /** The camera's shake when it is hit: how far, and for how long. */
  @attribute('Hit')
  public shakeStrength: number = 0.12
  @attribute('Hit')
  public shakeSeconds: number = 0.15

  // --- who it meets: picked in the inspector --------------------------------------------------------------
  /** The player it swoops at, and the camera its hits shake. */
  @attribute('Scene')
  public player: NodeName = 'Player'
  @attribute('Scene')
  public camera: NodeName = 'Camera'
  /** The player's weapon: the Area 2D whose touch hurts it. */
  @attribute('Scene')
  public weapon: NodeName = 'Sword'

  @child('Sprite')
  private _sprite: AnimatedSpriteNode = null
  @child('Bite')
  private _bite: TriggerNode = null
  @child('Bat Brain')
  private _brain?: ControllerNode
  private _player?: DuskPlayer
  private _camera?: Camera2DNode
  private _home: [number, number] = [0, 0]
  private _awake: boolean = false
  private _waking: boolean = false
  private _swoopLeft: number = 0
  private _swoopDir: [number, number] = [1, 0]
  private _cooldownLeft: number = 0
  private _hurtLeft: number = 0
  private _dead: boolean = false
  private _deadLeft: number = 0

  onStart() {
    this._player = (this.findNode(this.player) ?? undefined) as DuskPlayer | undefined
    this._camera = (this.findNode(this.camera) ?? undefined) as Camera2DNode | undefined
    const p = this.position
    // A flier steers by the middle of its box: home, for Roost's 'point', is there too.
    this._home = [p[0], p[1] + this.size[1] * 0.5]
    if (this._brain) this._brain.goalPoint = [this._home[0], this._home[1], 0]
    this._clip('sleep')
  }

  /** Play `name` on the sprite from its start: `animator:PlayAction`, sent down to it. */
  @animAction()
  private _clip(name: string) {
    return { clip: name, restart: true }
  }

  /** Awake once the wake-up has played out (the sprite says so with `animation:ClipFinished`): off it flies. */
  @eventListener('animation:ClipFinished', { where: { clip: 'wakeup' } })
  private _wokeUp() {
    if (!this._waking || this._awake || this._dead) return
    this._awake = true
    this._clip('fly')
  }

  public get isDead(): boolean { return this._dead }
  public get isHurt(): boolean { return this._hurtLeft > 0 }
  public get isAwake(): boolean { return this._awake }
  public get isSwooping(): boolean { return this._swoopLeft > 0 }
  public get swoopReady(): boolean { return this._awake && this._swoopLeft <= 0 && this._cooldownLeft <= 0 && !this._dead }
  public get distanceFromHome(): number {
    return Math.hypot(this.position[0] - this._home[0], this.position[1] + this.size[1] * 0.5 - this._home[1])
  }

  onUpdate(delta: number) {
    this._cooldownLeft = Math.max(0, this._cooldownLeft - delta)
    this._hurtLeft = Math.max(0, this._hurtLeft - delta)
    if (this._dead) {
      this._deadLeft -= delta
      if (this._deadLeft <= 0) this.remove()
      return
    }
    const state = this._brain?.behaviorState ?? ''
    const s = this._sprite
    if (state === 'Sleep') {
      this._awake = false
      this._waking = false
      if (s && s.clip !== 'sleep') this._clip('sleep')
    } else if (state === 'Wake') {
      // The wake-up plays once; `_wokeUp` hears it finish.
      if (!this._waking) { this._waking = true; this._clip('wakeup') }
    } else if (state === 'Swoop') {
      if (this.swoopReady) this._startSwoop()
    } else if ((state === 'Chase' || state === 'Roost') && s && s.clip !== 'fly' && this._swoopLeft <= 0 && this._hurtLeft <= 0) {
      this._clip('fly')
    }
    // Face the way it flies, else the player. Winding up a swoop, lunging and reeling from a hit it keeps its eyes on
    // the player: it backs off rather than turning tail. (The bob is the fly clip's: its frames' pivots.)
    const vx = this.velocity2D[0]
    const p = this._player
    const toPlayer = p ? p.worldPosition[0] - this.worldPosition[0] : 0
    const watching = !!p && (this._swoopLeft > 0 || this._hurtLeft > 0)
    const facingLeft = (watching ? toPlayer : Math.abs(vx) > 0.1 ? vx : toPlayer || 1) < 0
    if (s) s.flipX = this.artFacesLeft ? !facingLeft : facingLeft
  }

  private _startSwoop() {
    const p = this._player
    if (!p) return
    const dx = p.worldPosition[0] - this.worldPosition[0]
    const dy = p.worldPosition[1] + this.aimHeight - (this.worldPosition[1] + this.size[1] * 0.5)
    const d = Math.hypot(dx, dy) || 1
    this._swoopDir = [dx / d, dy / d]
    this._swoopLeft = this.swoopSeconds
    this._cooldownLeft = this.swoopCooldown
    this._clip('attack')
  }

  /**
   * The swoop, the hurt and the death are the bat's own motion, every physics substep: a wind-up back, a
   * lunge at the player; a knock-back easing off; a fall out of the air.
   */
  onMove2D(dt: number): boolean {
    const v = this.velocity2D
    if (this._dead) {
      v[0] *= Math.pow(this.deathDrag, dt)
      v[1] = Math.max(-this.deathMaxFall, v[1] - this.deathGravity * dt)
      return true
    }
    if (this._hurtLeft > 0) {
      const k = Math.pow(this.hurtDrag, dt)
      v[0] *= k; v[1] *= k
      return true
    }
    if (this._swoopLeft > 0) {
      const t = this.swoopSeconds - this._swoopLeft
      this._swoopLeft = Math.max(0, this._swoopLeft - dt)
      const speed = t < this.windUpSeconds ? -this.windUpSpeed : this.swoopSpeed
      v[0] = this._swoopDir[0] * speed
      v[1] = this._swoopDir[1] * speed
      return true
    }
    return false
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
    this._swoopLeft = 0
    this._awake = true
    this._camera?.shake(this.shakeStrength, this.shakeSeconds)
    if (this.health <= 0) {
      this._dead = true
      if (this._bite) this._bite.enabled = false
      this._deadLeft = this.deathSeconds
      this._clip('die')
      this._player?.collect('diamond', this.reward)
      return
    }
    this._hurtLeft = this.hurtSeconds
    this._clip('hurt')
  }
}
