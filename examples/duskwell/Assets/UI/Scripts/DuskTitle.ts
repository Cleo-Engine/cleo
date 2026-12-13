import { Logger, SaveGame, UI, UIRootNode } from 'cleo'
import type { UINode } from 'cleo'
import { attribute, child, eventListener, onAction } from 'cleo/decorators'

/**
 * Duskwell -- the title screen. Attach to the `Title` screen-space UI Root, authored hidden:
 *
 *   Backdrop
 *     Card
 *       Items         a Column
 *         Heading     "Duskwell"
 *         Continue    loads the last checkpoint's save
 *         New Game    starts again from the beginning
 *         Hint        the shortcuts, as key caps: the keys, a pad's buttons, or the on-screen buttons on a
 *                     touch screen, whichever the player plays with
 *
 * It shows only when there is a save to go back to and this session did not come from one: a first game
 * goes straight in, and so does one the title already let through (the `started` global, kept in every
 * save). It opens as a screen (UI.screens) that pauses the game and frees the cursor, and keeps the game's
 * input and the on-screen controls on: Jump picks Continue and Dash picks New Game, or click or tap, or the
 * arrows and Enter. Its words are the project's strings and its look the theme's styles.
 */
export default class DuskTitle extends UIRootNode {
  /** The slot Continue loads: the one the checkpoints save to. */
  @attribute
  public slot: string = 'auto'
  /** Seconds the card takes to come in. */
  @attribute
  public openSeconds: number = 0.35

  @child('Backdrop/Card')
  private _card?: UINode

  /** Whether it is open: on the screen stack. */
  public get isOpen(): boolean { return UI.screens.has(this) }

  async onStart() {
    // Loaded (Continue, or the editor's Play from save), already past this screen, or nowhere to save to.
    if (!SaveGame.available || SaveGame.loadedFrom || SaveGame.has('started')) return
    let saved = false
    try { saved = await SaveGame.exists(this.slot) } catch { saved = false }
    if (!saved) { SaveGame.set('started', true); return }
    this.open()
  }

  public open(): void {
    // Jump and Dash are the Gameplay map's, and the on-screen buttons that press them sit under the title:
    // both stay on. A screen's script runs while the game is paused, so the shortcuts below are heard.
    UI.screens.push(this, { pausesGame: true, freesCursor: true, blocksGameInput: false, blocksBelow: false })
    // The card rises into place as it fades in.
    const card = this._card
    if (card) {
      card.stopAnimations(true)
      const min: [number, number] = [card.offsetMin[0], card.offsetMin[1]]
      const max: [number, number] = [card.offsetMax[0], card.offsetMax[1]]
      card.offsetMin = [min[0], min[1] + 24]
      card.offsetMax = [max[0], max[1] + 24]
      card.opacity = 0
      card.animate({ opacity: 1, offsetMin: min, offsetMax: max }, this.openSeconds, 'easeOutCubic')
    }
  }

  public close(): void {
    UI.screens.remove(this)
  }

  @eventListener('ui:Pressed', { where: { name: 'Continue' } })
  @onAction('Jump')
  private _continue(): void {
    if (!this.isOpen) return
    this.close()
    SaveGame.load(this.slot, { loadingScreen: { title: 'Duskwell' } })
      .catch(e => Logger.warn(`Continue: ${e?.message ?? e}`, 'Script'))
  }

  @eventListener('ui:Pressed', { where: { name: 'New Game' } })
  @onAction('Dash')
  private _newGame(): void {
    if (!this.isOpen) return
    // The lamps, pickups and moves of the last game stay in its save (slot `auto`) until a lamp saves over it.
    SaveGame.newGame()
    SaveGame.set('started', true)
    this.close()
  }
}
