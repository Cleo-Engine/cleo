import { Node, TriggerNode } from 'cleo'
import type { NodeName } from 'cleo'
import { attribute, onEnter } from 'cleo/decorators'
import type DuskPlayer from '@/Characters/Warrior/Scripts/DuskPlayer'

/**
 * Duskwell -- something lying in the world for the player to take. Attach to an Area 2D that sees the
 * player's layer; its children are the visuals (the Diamond template's Gem, whose sprite animation turns it and
 * bobs it).
 *
 *   kind = 'diamond'     +`amount` diamonds
 *   kind = 'heart'       heals `amount`
 *   kind = 'dash' | 'doubleJump' | 'wallJump'   a movement ability, for good
 *
 * The player decides what a kind does (DuskPlayer.collect); this only hands it over and goes.
 */
export default class DuskPickup extends TriggerNode {
  @attribute
  public kind: string = 'diamond'
  @attribute
  public amount: number = 1
  /** Who takes it: picked in the inspector. */
  @attribute
  public player: NodeName = 'Player'

  private _player?: DuskPlayer
  private _taken: boolean = false

  onStart() {
    this._player = (this.findNode(this.player) ?? undefined) as DuskPlayer | undefined
  }

  /** The player walks in. Its weapon (under it) walks in too: only the body takes it. */
  @onEnter()
  private _touched(other: Node) {
    if (this._taken || !this._player || other !== this._player) return
    this._taken = true
    this._player.collect(this.kind, this.amount)
    this.enabled = false
    this.remove()
  }
}
