import { Input, UI, UIRootNode } from 'cleo'
import type { UIButtonNode, UIListNode, UINode, UISliderNode, UIToggleNode } from 'cleo'
import { attribute, child, eventListener, onAction } from 'cleo/decorators'

/**
 * The Sandbox's pause menu. Attach to the **Pause Menu** screen Canvas, authored hidden; it was made from Studio's Menu
 * Screen preset, so as a screen it pauses the game, frees the mouse, focuses Resume and closes on Cancel (its Screen
 * stack settings), and the keys and a pad play it as well as the mouse.
 *
 *   Card/Items      a Column
 *     Title, Resume
 *     Languages     a List: a Language Option (a template) per language of the project's strings, the one on
 *                   now styled Chosen
 *     UI Size       how big every screen Canvas is drawn (UI.scale): the HUD, the weapon wheel, this menu
 *     Reduce Motion every UI animation lands at once (UI.reducedMotion)
 *     Bindings      a Scroll: a row per action, its Key Capture taking the next key pressed; the focus moving
 *                   down the rows scrolls them into view
 *     Reset Controls       back to the keys the game came with
 *
 * The UI map's Pause (Escape, a pad's Start) opens it over the running game. Its words are the project's strings, so
 * a language picked here changes every word of the game at once, the HUD's key caps included.
 */
export default class SandboxPauseNode extends UIRootNode {
    /** Seconds the card takes to come in. */
    @attribute
    public openSeconds: number = 0.18

    @child('Card')
    private _card?: UINode
    @child('Card/Items/Languages')
    private _languages?: UIListNode
    @child('Card/Items/UI Size/Slider')
    private _uiSize?: UISliderNode
    @child('Card/Items/Reduce Motion/Toggle')
    private _reduceMotion?: UIToggleNode

    /** Whether it is open: on the screen stack. */
    public get isOpen(): boolean { return UI.screens.has(this) }

    /** Escape or a pad's Start, over the running game. */
    @onAction('Pause')
    private _pausePressed() {
        if (!UI.screens.top) this.open()
    }

    public open(): void {
        if (this.isOpen) return
        this._showLanguages()
        if (this._uiSize) this._uiSize.value = UI.scale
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
    private _uiSizeChanged(_slider: UISliderNode, value: number) { UI.scale = value }

    @eventListener('ui:ValueChanged', { where: { name: 'Toggle' } })
    private _reduceMotionChanged(_toggle: UIToggleNode, on: boolean) { UI.reducedMotion = on }
}
