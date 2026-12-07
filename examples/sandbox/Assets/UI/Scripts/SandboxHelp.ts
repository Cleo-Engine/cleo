import { UIRootNode } from 'cleo'
import type { UINode } from 'cleo'
import { attribute, child, onAction } from 'cleo/decorators'

/**
 * The Sandbox's help: the scene HUD's Controls panel (which light setup is on, and every key), opened and closed by
 * the Help action (H; Select on a pad). Attach to the scene's **HUD** Canvas.
 *
 *   HUD           THIS script
 *   ├─ Controls   the panel, authored hidden: it fades in on Help, and out on Help again
 *   └─ Help Hint  what opens it ("H  Help", a key cap), shown while it is closed
 */
export default class SandboxHelpNode extends UIRootNode {
    /** Seconds the panel takes to fade in, and out. */
    @attribute
    public fadeSeconds: number = 0.15

    @child('Controls')
    private _controls?: UINode
    @child('Help Hint')
    private _hint?: UINode

    /** Whether the help is open. */
    public isOpen: boolean = false

    /** Help (H, or Select on a pad): open it, or close it. */
    @onAction('Help')
    public toggle() {
        this.isOpen = !this.isOpen
        const panel = this._controls
        if (this._hint) this._hint.visible = !this.isOpen
        if (!panel) return
        if (this.isOpen && !panel.visible) {
            panel.opacity = 0
            panel.visible = true
        }
        panel.animate({ opacity: this.isOpen ? 1 : 0 }, this.fadeSeconds, this.isOpen ? 'easeOut' : 'easeIn')
    }

    /** Hidden once it has faded out: nothing of it is laid out or drawn while it is closed. */
    onUpdate() {
        const panel = this._controls
        if (panel && !this.isOpen && panel.visible && panel.opacity <= 0) panel.visible = false
    }
}
