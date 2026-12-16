import type { Scene } from "../../scene";
import type { Node } from "../node";
import type { UINode } from "./uiNode";
import type { UIRootNode } from "./uiRoot";

/**
 * The screen stack's data: which UI roots are open as screens in a scene, bottom first. Kept here, beside the focus
 * model that reads it (the focus moves inside the top screen), and free of what a push does to the application (pause,
 * input maps, the cursor), which the UI feature's `UI.screens` applies (src/modules/gameUi/screens.ts).
 */

/** How a screen behaves while it is open. Each is authored on its root (the Screen stack card), and push can override it. */
export interface UIScreenOptions {
    /** Pause the application while it is open. Default false. */
    pausesGame?: boolean;
    /** Turn the application's own input maps off while it is open, all but `UI`. Default true. */
    blocksGameInput?: boolean;
    /** Free the mouse while it is open, and capture it again after if it was. Default true. */
    freesCursor?: boolean;
    /** Take every click, so nothing under it (the HUD, the application) is clicked, and hide the touch controls. Default true. */
    blocksBelow?: boolean;
    /** Close on the UI map's Cancel (Escape, pad B), unless a listener cancels the `ui:Cancel` event. Default false. */
    closeOnCancel?: boolean;
    /** The element, by name, that takes the focus when it opens. Empty: the first one that can. */
    initialFocus?: string;
}

export const SCREEN_DEFAULTS: Readonly<Required<UIScreenOptions>> = Object.freeze({
    pausesGame: false, blocksGameInput: true, freesCursor: true, blocksBelow: true, closeOnCancel: false, initialFocus: '',
});

export interface UIScreenEntry {
    root: UIRootNode;
    /** The options in force: the root's own, under push's. */
    options: Required<UIScreenOptions>;
    /** The element focused when it was pushed, given the focus back when it closes. */
    focusBefore: UINode | null;
    focusBeforeVisible: boolean;
    /** What the push changed on the root, put back when it closes. */
    shownByPush: boolean;
    processModeByPush: boolean;
    /** Made from a template by the push: removed from the scene when it closes. */
    owned: boolean;
}

const stacks = new WeakMap<Scene, UIScreenEntry[]>();

/** The scene's open screens, bottom first. The live array: only the screen stack's functions change it. */
export function screenStack(scene: Scene): UIScreenEntry[] {
    let stack = stacks.get(scene);
    if (!stack) { stack = []; stacks.set(scene, stack); }
    return stack;
}

/** The open screens, or null when the scene has never had one: the per-frame check that costs nothing. */
export function screenStackIfAny(scene: Scene): UIScreenEntry[] | null {
    const stack = stacks.get(scene);
    return stack && stack.length > 0 ? stack : null;
}

/** The scene's top screen's entry, or null. */
export function topScreenEntry(scene: Scene | null | undefined): UIScreenEntry | null {
    const stack = scene ? stacks.get(scene) : undefined;
    return stack && stack.length > 0 ? stack[stack.length - 1] : null;
}

/** The scene's top screen, or null. */
export function topScreen(scene: Scene | null | undefined): UIRootNode | null {
    return topScreenEntry(scene)?.root ?? null;
}

function isInside(node: Node, ancestor: Node): boolean {
    for (let n: Node | null = node; n; n = n.parent) if (n === ancestor) return true;
    return false;
}

function contains(rect: { x: number; y: number; width: number; height: number }, x: number, y: number): boolean {
    return x >= rect.x && y >= rect.y && x <= rect.x + rect.width && y <= rect.y + rect.height;
}

/** Whether an element under (x, y) takes the pointer: interactive, drawn, on screen, and not cut off by a clip. */
function hitsInteractive(node: UINode, x: number, y: number): boolean {
    if (!node.spawned || !node.resolvedVisible || !node.onScreen) return false;
    if (node.interactive && contains(node.screenRect, x, y)) return true;
    for (const child of node.uiChildren) if (hitsInteractive(child, x, y)) return true;
    return false;
}

/**
 * Whether the pointer at (x, y), in the UI viewport's CSS pixels, is over UI that takes it: an interactive
 * element, or anywhere on an open screen that blocks what is below. What `Input.mouse.overUI` reads, so a
 * click-to-move application does not also walk the player when a button is pressed.
 */
export function hitTestUI(scene: Scene, x: number, y: number): boolean {
    const stack = screenStackIfAny(scene);
    if (stack)
        for (const entry of stack)
            if (entry.options.blocksBelow && entry.root.resolvedVisible && contains(entry.root.screenRect, x, y)) return true;
    for (const root of scene.uiRoots) {
        if (!root.isTopLevelRoot) continue;
        if (hitsInteractive(root, x, y)) return true;
    }
    return false;
}

/** Whether `node` is inside the scene's top screen (true when no screen is open). */
export function insideTopScreen(scene: Scene, node: Node): boolean {
    const top = topScreen(scene);
    return !top || isInside(node, top);
}
