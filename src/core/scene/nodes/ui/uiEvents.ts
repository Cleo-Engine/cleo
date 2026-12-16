import { getChannel, UI_CHANNEL } from "../../../events/hub";
import type { CleoEvent } from "../../../events/event";
import type { UINode } from "./uiNode";

/**
 * The events UI sends, on the `ui` channel. Each is dispatched AT the widget (or screen) it is about, with that
 * node as the first argument, and bubbles up through its ancestors: one controller script on a menu's root hears
 * every widget under it.
 *
 *   @eventListener('ui:Pressed', { where: { name: 'Resume' } }) resume() { this.close() }
 *   @eventListener('ui:ValueChanged') changed(widget: UINode, value: unknown) { … }
 *
 * Sent whether or not the application is paused, as a menu needs.
 */
export const UIEvents = {
    /** A button was pressed: by a click, by Submit while it holds the focus, or by a script calling `press()`. (button) */
    Pressed: 'ui:Pressed',
    /** A slider, toggle or text field was changed by the player, or as if by them. (widget, value) */
    ValueChanged: 'ui:ValueChanged',
    /** A text field was committed with Enter, or by `submit()`. (field, value) */
    Submitted: 'ui:Submitted',
    /** An element took the focus: by the arrow keys, pad or Tab, by a click in the menu being navigated, or by `focus()`. (element) */
    Focused: 'ui:Focused',
    /** An element lost the focus: it moved on, `blur()` let it go, or the element was hidden, disabled or removed. (element) */
    Blurred: 'ui:Blurred',
    /** The UI map's Cancel (Escape, pad B) while a menu holds the focus, sent at the focused element. (element) */
    Cancel: 'ui:Cancel',
    /** A UI root was opened as a screen (`UI.screens.push`), sent at the root. (root) */
    ScreenOpened: 'ui:ScreenOpened',
    /** A screen closed (`UI.screens.pop` or `remove`, Cancel, or its root went), sent at the root. (root) */
    ScreenClosed: 'ui:ScreenClosed',
    /** A List's selected item changed: the focus moved onto one, or a script chose it. (list, index, item) */
    Selected: 'ui:Selected',
    /** A Key Capture bound the key or button the player pressed to its action. (keyCapture, action, source) */
    Rebound: 'ui:Rebound',
} as const;

/** One of the {@link UIEvents} names. */
export type UIEventName = typeof UIEvents[keyof typeof UIEvents];

/**
 * Dispatch `name` (plain, without its `ui:`) at `node`, with the node first and then `args`. Returns the event, or
 * null when nobody listens to it anywhere: a press nobody hears costs a lookup.
 */
export function sendUIEvent(node: UINode, name: string, ...args: unknown[]): CleoEvent | null {
    const channel = getChannel(UI_CHANNEL);
    if (!channel.hasListeners(name)) return null;
    return channel.dispatchAt(node, name, [node, ...args]);
}
