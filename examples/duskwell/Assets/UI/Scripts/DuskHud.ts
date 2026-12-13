import { Input, UIRootNode } from 'cleo'
import type { UIListNode, UINode, UITextNode } from 'cleo'
import { attribute, child, eventListener, onEvent } from 'cleo/decorators'
import type DuskPause from '@/UI/Scripts/DuskPause'

/**
 * Duskwell -- the HUD. Attach to the `HUD` screen-space UI Root (laid out inside the safe area, clear of a phone's
 * notch). Everything the player reads on screen is this script's: it hears the game's events and writes its widgets,
 * and no other script touches them.
 *
 *   Status            a Column, top left
 *     Health          a List: one Health Pip (a template) per point the player can have, lit or spent
 *     Diamonds        a Row: the diamond's Icon and its Count, "3 diamonds"
 *   Notice            a one-line message that fades in and out
 *   Pause             on a touch screen, which has no Escape: opens the Pause Menu
 *
 * Its words are the project's strings (Options > Project > Text), in the player's language: the Count is the key
 * `hud.diamonds` with the count as its parameter, a message is a key such as `notice.dash`. A message that names a
 * button names it with a key cap (`<action=Dash>`), which shows what the player plays with: a key, a pad's button, or
 * the on-screen button on a touch screen. Its colours and sizes are the theme's styles (Options > Project > UI theme).
 *
 * It hears `dusk:PlayerReady`, `dusk:HealthChanged`, `dusk:DiamondsChanged` and `dusk:Collected` (DuskPlayer), and
 * `dusk:CheckpointLit` (DuskCheckpoint).
 */
export default class DuskHud extends UIRootNode {
  /** Seconds a message stays on screen; the next one replaces it sooner. */
  @attribute
  public noticeSeconds: number = 3
  /** Seconds a message takes to fade in, and out. */
  @attribute
  public noticeFadeSeconds: number = 0.25
  /** The menu the Pause button opens. */
  @attribute
  public pauseMenu: DuskPause | null = null

  @child('Status/Health')
  private _health?: UIListNode
  @child('Status/Diamonds/Count')
  private _count?: UITextNode
  @child('Status/Diamonds')
  private _diamonds?: UINode
  @child('Notice')
  private _notice?: UITextNode
  @child('Pause')
  private _pause?: UINode
  private _maxHealth: number = 0
  /** Takes the message down, or null while none is up. */
  private _hideNotice: (() => void) | null = null

  onStart() {
    // A computer has Escape and a pad has Start; a touch screen has only this.
    if (this._pause) this._pause.visible = Input.hasTouchScreen
  }

  /** The player as the game starts. */
  @onEvent('dusk:PlayerReady')
  private _playerReady(player: { health: number, maxHealth: number, diamonds: number }) {
    this._maxHealth = player.maxHealth
    this._showHealth(player.health)
    this._showDiamonds(player.diamonds, false)
  }

  /** A pip per point the player can have: lit up to the health left (the Pip style blends each change in). */
  @onEvent('dusk:HealthChanged')
  private _showHealth(health: number) {
    const left = Math.max(0, Math.ceil(health))
    const pips = Array.from({ length: this._maxHealth }, (_, i) => i < left)
    this._health?.setItems(pips, (pip, lit) => { pip.style = lit ? 'Pip' : 'Pip Empty' })
  }

  @onEvent('dusk:DiamondsChanged')
  private _showDiamonds(count: number, pop: boolean = true) {
    if (this._count) this._count.textParams = { count }
    // A diamond more: the count jumps a little.
    const row = this._diamonds
    if (pop && row) {
      row.scale2d = [1.2, 1.2]
      row.animate({ scale2d: [1, 1] }, 0.25, 'easeOutBack')
    }
  }

  /** A pickup: a word on what it gave, but for a diamond, which the count already shows. */
  @onEvent('dusk:Collected')
  private _collected(item: { kind: string }) {
    if (item.kind === 'heart') this.say('notice.healed')
    else if (item.kind === 'dash') this.say('notice.dash')
    else if (item.kind === 'doubleJump') this.say('notice.doubleJump')
    else if (item.kind === 'wallJump') this.say('notice.wallJump')
  }

  @onEvent('dusk:CheckpointLit')
  private _checkpointLit() { this.say('notice.checkpoint') }

  /** Show the text of the strings' `key` for `noticeSeconds`, fading in and out. */
  public say(key: string) {
    const notice = this._notice
    if (!notice) return
    notice.textKey = key
    notice.opacity = 0
    notice.animate({ opacity: 1 }, this.noticeFadeSeconds, 'easeOut')
    this._hideNotice?.()
    this._hideNotice = this.after(this.noticeSeconds, () => {
      this._hideNotice = null
      notice.animate({ opacity: 0 }, this.noticeFadeSeconds, 'easeIn')
    })
  }

  @eventListener('ui:Pressed', { where: { name: 'Pause' } })
  private _pausePressed() { this.pauseMenu?.open() }
}
