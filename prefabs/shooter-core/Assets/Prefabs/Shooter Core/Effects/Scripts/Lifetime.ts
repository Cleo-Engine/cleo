import { Node } from 'cleo'
import { attribute } from 'cleo/decorators'

/** Takes itself away after a while: a muzzle flash, a spark, a hole in a wall. */
export default class LifetimeNode extends Node {
  /** Seconds it lasts. */
  @attribute seconds = 0.1

  onStart() { this.after(this.seconds, () => this.despawn()) }
}
