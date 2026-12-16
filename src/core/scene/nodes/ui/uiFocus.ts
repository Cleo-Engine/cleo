import { navigationScore } from "../../../math";
import type { ActionState } from "../../../../input/actionMap";
import type { Node } from "../node";
import type { Scene } from "../../scene";
import { UINode, type UIFocusDirection } from "./uiNode";
import { sendUIEvent } from "./uiEvents";
import type { CleoEvent } from "../../../events/event";
import { topScreenEntry } from "./uiScreens";

/**
 * The focus model: which element of a menu the arrow keys, pad and Tab move between, and what Submit and Cancel act
 * on. One focused element per scene, kept here rather than on the scene, so a scene that never shows a menu carries
 * nothing.
 *
 * Navigation is opt-in. A menu is navigated once it is open as a screen (`UI.screens.push`: the top one is), or once
 * something in it holds the focus (a script called `focus()`), and from then on the UI map's Navigate, Submit and
 * Cancel drive it, every frame, paused or not. An application whose menus read Submit themselves, and never open a
 * screen or focus anything, sees no change: a click on its buttons takes no focus, because no menu is being navigated.
 *
 * Runs once a frame from the scene, after the layout pass, so every rect compared is this frame's.
 */

/** How the focus model reads the UI map's actions: the input system's states in an application, a table in a test. */
export type UIActionReader = (action: string) => Readonly<ActionState> | undefined;

/** The actions read, qualified by the UI map so a gameplay action of the same name cannot drive a menu. */
export const UI_NAVIGATE_ACTION = 'UI/Navigate';
export const UI_SUBMIT_ACTION = 'UI/Submit';
export const UI_CANCEL_ACTION = 'UI/Cancel';

/** A held direction steps once, then again after this long, then every {@link REPEAT_INTERVAL}. Real seconds. */
export const REPEAT_DELAY = 0.4;
export const REPEAT_INTERVAL = 0.1;
/** How far the stick or keys must push before a direction counts. */
const NAVIGATE_THRESHOLD = 0.5;

/** Each screen direction as a step (y down). */
const STEPS: Record<'up' | 'down' | 'left' | 'right', [number, number]> = {
    up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0],
};

interface FocusState {
    focused: UINode | null;
    /** The top-level root the focus is in: the menu it moves within, and what it falls back into when its element goes. */
    scope: UINode | null;
    /** The direction held last frame ('' for none), and the real seconds until it steps again. */
    held: UIFocusDirection | '';
    repeatIn: number;
    /** The menu navigated last frame: on the first frame another one is, a key already held or pressed does nothing. */
    lastScope: UINode | null;
}

const states = new WeakMap<Scene, FocusState>();

function stateOf(scene: Scene): FocusState {
    let state = states.get(scene);
    if (!state) {
        state = { focused: null, scope: null, held: '', repeatIn: 0, lastScope: null };
        states.set(scene, state);
    }
    return state;
}

/** The element holding the focus in `scene`, or null. */
export function focusedUINode(scene: Scene | null | undefined): UINode | null {
    return scene ? states.get(scene)?.focused ?? null : null;
}

/** The top-level root `node` is drawn under (itself, if it is one): the menu its focus moves within. Null when none. */
export function focusScopeOf(node: UINode): UINode | null {
    for (let n: Node | null = node; n instanceof UINode; n = n.parent)
        if (n.isTopLevelRoot) return n;
    return null;
}

function isInside(node: Node, ancestor: Node): boolean {
    for (let n: Node | null = node; n; n = n.parent) if (n === ancestor) return true;
    return false;
}

/** Whether the focus can land on `node` now: it takes the focus, and is drawn, on screen, with a size. */
function canLand(node: UINode): boolean {
    if (!node.acceptsFocus || !node.spawned || !node.resolvedVisible || !node.onScreen) return false;
    const rect = node.screenRect;
    return rect.width > 0 && rect.height > 0;
}

/** Every element of `scope` the focus can land on, in reading order: the tree, children in paint order. */
function candidatesIn(scope: UINode, out: UINode[] = []): UINode[] {
    if (!scope.resolvedVisible) return out;
    if (canLand(scope)) out.push(scope);
    for (const child of scope.uiChildren) candidatesIn(child, out);
    return out;
}

/** The menu being navigated in `scene`: the top screen, else the one the focus is in. Null while neither is. */
function activeScope(scene: Scene, state: FocusState | undefined): UINode | null {
    const top = topScreenEntry(scene);
    if (top) return top.root;
    if (state?.focused && state.scope && state.scope.scene === scene) return state.scope;
    return null;
}

/** Move the focus to `node` (which must be able to take it), with the Blurred and Focused events. */
/**
 * Bring a newly focused element into view in every Scroll it is in, innermost first. Asked by type, not with
 * `instanceof`: the Scroll class's module imports this one.
 */
function scrollIntoView(node: UINode): void {
    for (let n = node.parent; n; n = n.parent)
        if (n.nodeType === 'uiScroll') (n as unknown as { scrollIntoView(node: UINode): void }).scrollIntoView(node);
}

function setFocus(state: FocusState, node: UINode, scope: UINode, visible: boolean): void {
    const previous = state.focused;
    state.scope = scope;
    if (previous === node) { node._setFocusState(true, visible); return; }
    state.focused = node;
    previous?._setFocusState(false, false);
    node._setFocusState(true, visible);
    scrollIntoView(node);
    if (previous) sendUIEvent(previous, 'Blurred');
    sendUIEvent(node, 'Focused');
}

function clearFocus(state: FocusState): void {
    const previous = state.focused;
    state.focused = null;
    state.scope = null;
    if (!previous) return;
    previous._setFocusState(false, false);
    sendUIEvent(previous, 'Blurred');
}

/**
 * Give `node` the focus. `visible` shows the ring (keys, pad, a script); a click focuses without it. A click
 * (`fromPointer`) takes the focus only inside the menu being navigated, so an application with no menu open is
 * untouched.
 */
export function focusUINode(node: UINode, visible: boolean, fromPointer: boolean = false): boolean {
    const scene = node.scene;
    if (!scene || !node.acceptsFocus) return false;
    const scope = focusScopeOf(node);
    if (!scope) return false;
    const state = stateOf(scene);
    // Nothing below an open screen takes the focus.
    const top = topScreenEntry(scene)?.root ?? null;
    if (top && !isInside(node, top)) return false;
    // A click focuses only in the menu being navigated.
    if (fromPointer) {
        const active = activeScope(scene, state);
        if (!active || !isInside(node, active)) return false;
    }
    setFocus(state, node, top ?? scope, visible);
    return true;
}

/** Take the focus from `node`, if it holds it: nothing is focused afterwards. */
export function blurUINode(node: UINode): void {
    const state = node.scene ? states.get(node.scene) : undefined;
    if (state && state.focused === node) { clearFocus(state); return; }
    node._setFocusState(false, false);
}

/** The element a step from `from` lands on inside `scope`, or null when there is none that way. */
export function findFocusNeighbour(from: UINode, direction: UIFocusDirection, scope: UINode): UINode | null {
    const list = candidatesIn(scope);
    const named = from.focusNeighbour(direction);
    if (named) {
        const hit = list.find(c => c.name === named);
        if (hit && hit !== from) return hit;
    }
    if (direction === 'next' || direction === 'previous') {
        // Tab goes round: past the last element is the first.
        if (list.length === 0) return null;
        const at = list.indexOf(from);
        if (at < 0) return direction === 'next' ? list[0] : list[list.length - 1];
        const to = list[(at + (direction === 'next' ? 1 : -1) + list.length) % list.length];
        return to === from ? null : to;
    }
    const [dx, dy] = STEPS[direction];
    const best = nearestThatWay(list, from, from.screenRect, dx, dy);
    if (best || !(scope as UINode & { focusWrap?: boolean }).focusWrap) return best;
    // Wrapping: as if `from` stood just beyond the far side of the menu, facing back into it.
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const c of list) {
        const r = c.screenRect;
        minX = Math.min(minX, r.x); minY = Math.min(minY, r.y);
        maxX = Math.max(maxX, r.x + r.width); maxY = Math.max(maxY, r.y + r.height);
    }
    const r = from.screenRect;
    const beyond = { x: r.x, y: r.y, width: r.width, height: r.height };
    if (dx > 0) beyond.x = minX - r.width - 1;
    else if (dx < 0) beyond.x = maxX + 1;
    else if (dy > 0) beyond.y = minY - r.height - 1;
    else beyond.y = maxY + 1;
    return nearestThatWay(list, from, beyond, dx, dy);
}

function nearestThatWay(
    list: readonly UINode[], from: UINode, rect: { x: number; y: number; width: number; height: number },
    dx: number, dy: number,
): UINode | null {
    let best: UINode | null = null;
    let bestScore = Infinity;
    for (const c of list) {
        if (c === from) continue;
        const score = navigationScore(rect, c.screenRect, dx, dy);
        if (score < bestScore) { bestScore = score; best = c; }
    }
    return best;
}

/** Move the focus one step from `from`, with the ring showing. Returns whether it moved. */
export function moveUIFocus(from: UINode, direction: UIFocusDirection): boolean {
    const scene = from.scene;
    const scope = scene ? topScreenEntry(scene)?.root ?? focusScopeOf(from) : null;
    if (!scene || !scope || !isInside(from, scope)) return false;
    const to = findFocusNeighbour(from, direction, scope);
    if (!to) return false;
    setFocus(stateOf(scene), to, scope, true);
    return true;
}

/** The dominant screen direction Navigate pushes, or '' under the threshold. Navigate's y is UP. */
function navigateDirection(state: Readonly<ActionState> | undefined): 'up' | 'down' | 'left' | 'right' | '' {
    if (!state) return '';
    const [x, y] = state.vector;
    const ax = Math.abs(x), ay = Math.abs(y);
    if (Math.max(ax, ay) < NAVIGATE_THRESHOLD) return '';
    if (ax > ay) return x > 0 ? 'right' : 'left';
    return y > 0 ? 'up' : 'down';
}

/**
 * The focused element went (hidden, disabled, despawned, removed) or left its menu: land on the element nearest it
 * still in that menu, or let the focus go when the menu itself went.
 */
function keepFocusValid(scene: Scene, state: FocusState): void {
    const top = topScreenEntry(scene);
    if (top) { keepFocusInScreen(scene, state, top.root, top.options.initialFocus); return; }
    const focused = state.focused;
    if (!focused) return;
    const scope = state.scope;
    const scopeLive = !!scope && scope.scene === scene && scope.spawned && scope.resolvedVisible;
    if (scopeLive && focused.scene === scene && canLand(focused) && isInside(focused, scope!)) return;
    if (!scopeLive) { clearFocus(state); return; }
    const r = focused.screenRect;
    const cx = r.x + r.width / 2, cy = r.y + r.height / 2;
    let best: UINode | null = null;
    let bestDistance = Infinity;
    for (const c of candidatesIn(scope!)) {
        if (c === focused) continue;
        const cr = c.screenRect;
        const d = Math.hypot(cr.x + cr.width / 2 - cx, cr.y + cr.height / 2 - cy);
        if (d < bestDistance) { bestDistance = d; best = c; }
    }
    if (best) setFocus(state, best, scope!, focused.focusVisible);
    else clearFocus(state);
}

/**
 * With a screen open, the focus belongs inside it: on an element of it that can hold the focus, else on the one it
 * names to start with, else the first one, once its layout is solved. A screen with nothing to focus holds none.
 */
function keepFocusInScreen(scene: Scene, state: FocusState, screen: UINode, initial: string): void {
    const focused = state.focused;
    if (focused && focused.scene === scene && canLand(focused) && isInside(focused, screen)) { state.scope = screen; return; }
    const list = candidatesIn(screen);
    const land = (initial && list.find(c => c.name === initial)) || list[0] || null;
    if (land) setFocus(state, land, screen, focused ? focused.focusVisible || !isInside(focused, screen) : true);
    else if (focused) clearFocus(state);
}

/** One step of the arrow keys or pad from the focused element: a slider takes it, else the focus moves. */
function step(state: FocusState, direction: 'up' | 'down' | 'left' | 'right'): void {
    const focused = state.focused;
    if (!focused) return;
    // After a click the ring is hidden: the first step shows where the focus is rather than moving it.
    if (!focused.focusVisible) { focused._setFocusState(true, true); return; }
    const [dx, dy] = STEPS[direction];
    if (focused._nudgeByFocus(dx, dy)) return;
    moveUIFocus(focused, direction);
}

/**
 * The per-frame step: keep the focus on something that can hold it, then act on the UI map's Navigate (with key
 * repeat, in real seconds), Submit and Cancel. Does nothing while no menu is navigated. `onCancel` hears where Cancel
 * was sent and the event (null when nobody listened), for the screen stack to close a screen that asks.
 */
export function stepUIFocus(
    scene: Scene, unscaledDelta: number, read: UIActionReader,
    onCancel?: (at: UINode, event: CleoEvent | null) => void,
): void {
    const state = states.get(scene) ?? (topScreenEntry(scene) ? stateOf(scene) : undefined);
    if (!state) return;
    keepFocusValid(scene, state);
    const scope = activeScope(scene, state);
    if (!scope) { state.lastScope = null; state.held = ''; return; }

    const direction = navigateDirection(read(UI_NAVIGATE_ACTION));
    if (scope !== state.lastScope) {
        // The frame a menu takes the focus: what was already held or pressed (the key that opened it) is not for it.
        state.lastScope = scope;
        state.held = direction;
        state.repeatIn = REPEAT_DELAY;
        return;
    }
    if (!direction) state.held = '';
    else if (direction !== state.held) {
        state.held = direction;
        state.repeatIn = REPEAT_DELAY;
        step(state, direction);
    } else {
        state.repeatIn -= unscaledDelta;
        if (state.repeatIn <= 0) {
            state.repeatIn = REPEAT_INTERVAL;
            step(state, direction);
        }
    }

    if (read(UI_SUBMIT_ACTION)?.started) state.focused?.activate();
    if (read(UI_CANCEL_ACTION)?.started && !state.focused?._cancelByFocus()) {
        const at = state.focused ?? scope;
        const event = sendUIEvent(at, 'Cancel');
        onCancel?.(at, event);
    }
}
