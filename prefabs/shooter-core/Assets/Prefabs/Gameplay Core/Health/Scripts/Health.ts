import { Node } from 'cleo'
import { attribute } from 'cleo/decorators'

/**
 * Hit points, on anything that can be hurt: a child named Health. Whatever deals damage finds it and calls `damage`.
 * Dispatches `Damaged` and `Died` at itself: they bubble to the character above it and on to the game.
 */
export default class HealthNode extends Node {
  /** The most it can have. */
  @attribute max = 100
  /** What it has. */
  @attribute hp = 100
  /** Seconds it ignores damage after a hit. */
  @attribute invulnerable = 0
  private dead = false
  private safeUntil = 0
  private clock = 0

  onStart() { this.hp = Math.min(this.hp, this.max) }

  onUpdate(delta: number) { this.clock += delta }

  get isDead(): boolean { return this.dead }

  damage(amount: number, from?: Node) {
    if (this.dead || amount <= 0 || this.clock < this.safeUntil) return
    this.hp = Math.max(0, this.hp - amount)
    this.safeUntil = this.clock + this.invulnerable
    this.dispatchEvent('Damaged', { hp: this.hp, max: this.max, from })
    if (this.hp === 0) { this.dead = true; this.dispatchEvent('Died', { from }) }
  }

  heal(amount: number) {
    if (this.dead || amount <= 0) return
    this.hp = Math.min(this.max, this.hp + amount)
    this.dispatchEvent('Damaged', { hp: this.hp, max: this.max })
  }

  /** Back to full, alive again (a respawn). */
  revive() {
    this.dead = false
    this.hp = this.max
    this.dispatchEvent('Damaged', { hp: this.hp, max: this.max })
  }
}
