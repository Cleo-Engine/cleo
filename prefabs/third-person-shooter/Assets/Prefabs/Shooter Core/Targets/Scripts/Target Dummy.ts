import { Events, Node } from 'cleo'
import { attribute, eventListener } from 'cleo/decorators'

/**
 * Something to shoot: a target on a post with a Health child. It flinches at each hit, falls back when its Health runs
 * out (announcing `shooter:Down` on the game channel), and stands up again with its Health full.
 */
export default class TargetDummyNode extends Node {
  /** Seconds it lies down before it stands up again. 0: it stays down. */
  @attribute standUpAfter = 4
  /** How far it falls back, in degrees. */
  @attribute fallAngle = 80

  private _dummyTilt = 0
  private _dummyWant = 0
  private _dummyFlinch = 0

  @eventListener('Damaged')
  hit() { this._dummyFlinch = 1 }

  @eventListener('Died')
  down() {
    this._dummyWant = this.fallAngle
    Events.emit('shooter:Down', this.name)
    if (this.standUpAfter > 0) this.after(this.standUpAfter, () => {
      this._dummyWant = 0
      const health = this.find('Health') as (Node & { revive?(): void }) | undefined
      health?.revive?.()
    })
  }

  onUpdate(delta: number) {
    this._dummyTilt += (this._dummyWant - this._dummyTilt) * Math.min(1, delta * 10)
    this._dummyFlinch = Math.max(0, this._dummyFlinch - delta * 6)
    const target = this.find('Target')
    if (target) target.setRotation([this._dummyTilt + this._dummyFlinch * 8, 0, 0])
  }
}
