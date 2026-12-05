import { AnimatedSpriteNode, Logger, Node, SaveGame, TriggerNode } from 'cleo'
import type { Color, NodeName } from 'cleo'
import { save, child, attribute, eventDispatch, onEnter } from 'cleo/decorators'
import type DuskPlayer from '@/Characters/Warrior/Scripts/DuskPlayer'

/**
 * Duskwell -- a checkpoint: a lamp the player lights by walking past it. Attach to an Area 2D that sees the
 * player's layer; its `Lamp` child is the sprite (the Lamp tileset's tile animation), dim until lit. Lighting it heals the player and makes it
 * where the player comes back after a death.
 *
 * Every lamp the player reaches saves the game to the `auto` slot (SaveGame): the diamonds and moves the
 * player carries, the lamps lit, the pickups taken. The title screen's Continue loads it. A lamp lit for the
 * first time says so with `dusk:CheckpointLit`, which the HUD hears.
 */
export default class DuskCheckpoint extends TriggerNode {
  @attribute
  public litTint: Color = [1, 1, 1]
  @attribute
  public unlitTint: Color = [0.35, 0.35, 0.45]
  @attribute
  public healTo: number = 99
  /** Who lights it: picked in the inspector. */
  @attribute
  public player: NodeName = 'Player'

  /** Whether the lamp is lit: a loaded game keeps it lit. */

  @save
  private _lit: boolean = false
  @child('Lamp')
  private _lamp: AnimatedSpriteNode = null
  private _player?: DuskPlayer

  onStart() {
    this._player = (this.findNode(this.player) ?? undefined) as DuskPlayer | undefined
    // A lamp lit before a save comes back lit (the field is @save).
    if (this._lamp) this._lamp.tint = (this._lit ? this.litTint : this.unlitTint) as [number, number, number]
  }

  /** The player walks past. Its weapon (under it) walks past too: only the body counts. */
  @onEnter()
  private _reached(other: Node) {
    const p = this._player
    if (!p || other !== p) return
    const here = this.worldPosition
    p.setRespawn(here[0], here[1] - this.size[1] / 2 + 0.01)
    p.heal(this.healTo)
    if (!this._lit) this._light()
    this._save()
  }

  @eventDispatch('dusk:CheckpointLit')
  private _light() {
    this._lit = true
    if (this._lamp) this._lamp.tint = this.litTint as [number, number, number]
    return this
  }

  /** The checkpoint save. Only where the game can save (it cannot in a test with no store, say). */
  private _save() {
    if (!SaveGame.available) return
    SaveGame.save('auto', { label: this.name })
      .catch(e => Logger.warn(`The checkpoint could not save: ${e?.message ?? e}`, 'Script'))
  }
}
