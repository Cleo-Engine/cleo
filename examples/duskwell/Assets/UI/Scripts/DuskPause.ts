import { Input, UI, UIRootNode } from 'cleo'
import type { UIButtonNode, UIListNode, UINode, UISliderNode, UIToggleNode } from 'cleo'
import { attribute, child, eventListener, onAction } from 'cleo/decorators'

/**
 * Duskwell -- the pause menu. Attach to the `Pause Menu` screen Canvas, authored hidden; it was made from Studio's
 * Menu Screen preset, so as a screen it pauses the game, frees the cursor, focuses Resume and closes on Cancel (its
 * Screen stack settings). The keys and a pad play it as well as the mouse.
 *
 *   Card/Items      a Column
 *     Title, Resume
 *     Languages     a List: a Language Option (a template) per language of the project's strings, the one on
 *                   now styled Chosen
 *     Text Size     the size of every word of the game's UI (UI.textScale)
 *     Reduce Motion every UI animation lands at once (UI.reducedMotion)
 *     Jump, Attack, Dash   a label and a Key Capture: press it, then the new key
 *     Reset Controls       back to the keys the game came with
 *
 * The UI map's Pause (Escape, a pad's Start) opens it over the running game; the HUD's Pause button does on a touch
 * screen. Its words are the project's strings, so a language picked here changes every word of the game at once.
 */
export default class DuskPause extends UIRootNode {
  /** Seconds the card takes to come in. */
  @attribute
  public openSeconds: number = 0.18

  @child('Card')
  private _card?: UINode
  @child('Card/Items/Languages')
  private _languages?: UIListNode
  @child('Card/Items/Text Size/Slider')
  private _textSize?: UISliderNode
  @child('Card/Items/Reduce Motion/Toggle')
  private _reduceMotion?: UIToggleNode

  /** Whether it is open: on the screen stack. */
  public get isOpen(): boolean { return UI.screens.has(this) }

  /** Escape or a pad's Start, over the running game: not over another screen (the title). */
  @onAction('Pause')
  private _pausePressed() {
    if (!UI.screens.top) this.open()
  }

  public open(): void {
    if (this.isOpen) return
    this._showLanguages()
    if (this._textSize) this._textSize.value = UI.textScale
    if (this._reduceMotion) this._reduceMotion.checked = UI.reducedMotion
    UI.screens.push(this)
    // The card grows into place from its middle as it fades in.
    const card = this._card
    if (card) {
      card.stopAnimations(true)
      card.opacity = 0
      card.scale2d = [0.96, 0.96]
      card.animate({ opacity: 1, scale2d: [1, 1] }, this.openSeconds, 'easeOutCubic')
    }
  }

  public close(): void {
    UI.screens.remove(this)
  }

  /** A Language Option per language, each named in its own language; the one on now is Chosen. */
  private _showLanguages() {
    this._languages?.setItems(UI.locales, (option, locale) => {
      (option as UIButtonNode).label = `language.${locale}`
      option.style = locale === UI.locale ? 'Chosen' : 'Small Button'
    })
  }

  @eventListener('ui:Pressed', { where: { name: 'Resume' } })
  private _resume() { this.close() }

  @eventListener('ui:Pressed', { where: { name: 'Reset Controls' } })
  private _resetControls() { Input.resetBindings() }

  /** A Language Option: the language at its place in the List. */
  @eventListener('ui:Pressed', { where: { name: 'Language Option' } })
  private _language(option: UIButtonNode) {
    const i = this._languages?.entries.indexOf(option) ?? -1
    if (i < 0) return
    UI.locale = UI.locales[i]
    this._showLanguages()
  }

  @eventListener('ui:ValueChanged', { where: { name: 'Slider' } })
  private _textSizeChanged(_slider: UISliderNode, value: number) { UI.textScale = value }

  @eventListener('ui:ValueChanged', { where: { name: 'Toggle' } })
  private _reduceMotionChanged(_toggle: UIToggleNode, on: boolean) { UI.reducedMotion = on }
}
