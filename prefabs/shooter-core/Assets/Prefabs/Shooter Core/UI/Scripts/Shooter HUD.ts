import { Events, Node, type UIProgressBarNode, type UITextNode } from 'cleo'
import { attribute, onEvent } from 'cleo/decorators'

/** The shooter's HUD: the rounds of the weapon in hand, the player's health, and what it has knocked down. */
export default class ShooterHudNode extends Node {
  /** Shows the rounds: loaded / carried. */
  @attribute ammo: UITextNode = null
  /** Shows the player's health. */
  @attribute healthBar: UIProgressBarNode = null
  /** The player's Health, whose changes the bar shows. */
  @attribute health: Node = null
  /** Shows the count of what was knocked down. */
  @attribute score: UITextNode = null
  /** What the score line says before the count. */
  @attribute scoreLabel = 'Down'

  @onEvent('shooter:Ammo')
  showAmmo(rounds: number, carried: number) {
    if (this.ammo) this.ammo.text = `${rounds} / ${carried}`
  }

  @onEvent('Damaged')
  showHealth(info: { hp: number; max: number }) {
    if (!this.healthBar || !this.health || Events.current?.target !== this.health) return
    this.healthBar.max = info.max
    this.healthBar.value = info.hp
  }

  @onEvent('shooter:Score')
  showScore(count: number) {
    if (this.score) this.score.text = `${this.scoreLabel}: ${count}`
  }
}
