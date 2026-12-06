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
 *
 * Every word on screen is a field, written in the inspector: `{health}`, `{max}`, `{count}` and `{button}` are
 * filled in.
 */
export default class DuskHud extends UIRootNode {
  /** Seconds a message stays on screen; the next one replaces it sooner. */
  @attribute
  public noticeSeconds: number = 3

  // --- the words --------------------------------------------------------------------------------------------
  @attribute('Text')
  public healthText: string = 'HP {health} / {max}'
  @attribute('Text')
  public diamondsText: string = 'Diamonds {count}'
  @attribute('Text')
  public healedText: string = 'Health restored'
  @attribute('Text')
  public dashText: string = 'Dash: {button}'
  /** What `{button}` says for the dash: on the keyboard, on a pad, on the on-screen controls. */
  @attribute('Text')
  public dashKeys: string = 'Shift or L'
  @attribute('Text')
  public dashPad: string = 'RB or B'
  @attribute('Text')
  public dashTouch: string = 'the Dash button'
  @attribute('Text')
  public doubleJumpText: string = 'Double jump: jump again in the air'
  @attribute('Text')
  public wallJumpText: string = 'Wall jump: hold toward a wall, then jump'
  @attribute('Text')
  public checkpointText: string = 'Checkpoint'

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
    if (this._health) this._health.text = this.healthText
      .replace('{health}', String(Math.max(0, Math.ceil(health)))).replace('{max}', String(this._maxHealth))
  }

  @onEvent('dusk:DiamondsChanged')
  private _showDiamonds(diamonds: number) {
    if (this._diamonds) this._diamonds.text = this.diamondsText.replace('{count}', String(diamonds))
  }

  /** A pickup: a word on what it gave, but for a diamond, which the count already shows. */
  @onEvent('dusk:Collected')
  private _collected(item: { kind: string }) {
    if (item.kind === 'heart') this.say(this.healedText)
    else if (item.kind === 'dash') this.say(this.dashText.replace('{button}', this._buttonFor(this.dashKeys, this.dashPad, this.dashTouch)))
    else if (item.kind === 'doubleJump') this.say(this.doubleJumpText)
    else if (item.kind === 'wallJump') this.say(this.wallJumpText)
  }

  @onEvent('dusk:CheckpointLit')
  private _checkpointLit() { this.say(this.checkpointText) }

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
