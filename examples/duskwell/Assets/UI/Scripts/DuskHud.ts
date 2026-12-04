import { Input, UIRootNode } from 'cleo'
import type { ActionState, UITextNode } from 'cleo'
import { attribute, child, onAction, onEvent } from 'cleo/decorators'

/**
 * Duskwell -- the HUD. Attach to the `HUD` screen-space UI Root. Everything the player reads on screen is
 * this script's: it hears the game's events and writes its widgets, and no other script touches them.
 *
 *   Health     uiText   "HP 4 / 5"             dusk:PlayerReady, dusk:HealthChanged (DuskPlayer)
 *   Diamonds   uiText   "Diamonds 3"           dusk:PlayerReady, dusk:DiamondsChanged (DuskPlayer)
 *   Notice     uiText   a one-line message     dusk:Collected (DuskPlayer), dusk:CheckpointLit (DuskCheckpoint)
 *
 * A message that names a button names it for what the player plays with: the keys, the pad, or the
 * on-screen controls, judged by the last of the game's buttons they pressed (before any, by whether the
 * screen is a touch screen).
 */
export default class DuskHud extends UIRootNode {
  /** Seconds a message stays on screen; the next one replaces it sooner. */
  @attribute
  public noticeSeconds: number = 3

  @child('Health')
  private _health?: UITextNode
  @child('Diamonds')
  private _diamonds?: UITextNode
  @child('Notice')
  private _notice?: UITextNode
  private _maxHealth: number = 0
  /** The device the player last pressed one of the game's buttons with, '' before any. */
  private _device: string = ''
  /** Takes the message down, or null while none is up. */
  private _clearNotice: (() => void) | null = null

  /** The player as the game starts. */
  @onEvent('dusk:PlayerReady')
  private _playerReady(player: { health: number, maxHealth: number, diamonds: number }) {
    this._maxHealth = player.maxHealth
    this._showHealth(player.health)
    this._showDiamonds(player.diamonds)
  }

  @onEvent('dusk:HealthChanged')
  private _showHealth(health: number) {
    if (this._health) this._health.text = `HP ${Math.max(0, Math.ceil(health))} / ${this._maxHealth}`
  }

  @onEvent('dusk:DiamondsChanged')
  private _showDiamonds(diamonds: number) {
    if (this._diamonds) this._diamonds.text = `Diamonds ${diamonds}`
  }

  /** A pickup: a word on what it gave, but for a diamond, which the count already shows. */
  @onEvent('dusk:Collected')
  private _collected(item: { kind: string }) {
    if (item.kind === 'heart') this.say('Health restored')
    else if (item.kind === 'dash') this.say(`Dash: ${this._buttonFor('Shift or L', 'RB or B', 'the Dash button')}`)
    else if (item.kind === 'doubleJump') this.say('Double jump: jump again in the air')
    else if (item.kind === 'wallJump') this.say('Wall jump: hold toward a wall, then jump')
  }

  @onEvent('dusk:CheckpointLit')
  private _checkpointLit() { this.say('Checkpoint') }

  /** Show `text` for `noticeSeconds`. */
  public say(text: string) {
    if (!this._notice) return
    this._notice.text = text
    this._clearNotice?.()
    this._clearNotice = this.after(this.noticeSeconds, () => {
      this._clearNotice = null
      if (this._notice) this._notice.text = ''
    })
  }

  /** The game's buttons: what the player presses them with picks the prompts. */
  @onAction('Jump')
  @onAction('Attack')
  @onAction('Dash')
  private _pressed(state: ActionState) {
    if (state.device) this._device = state.device
  }

  private _buttonFor(keys: string, pad: string, touch: string): string {
    const device = this._device || (Input.hasTouchScreen ? 'virtual' : 'key')
    if (device === 'virtual' || device === 'touch') return touch
    if (device === 'gamepad' || device === 'gamepadAxis') return pad
    return keys
  }
}
