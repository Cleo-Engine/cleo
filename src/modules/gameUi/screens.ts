// The screen stack (`UI.screens`): menus opened over the application and over each other, each with what it does to the
// application while it is open (pause, input maps, the cursor, clicks below it), put back as it closes. The stack
// itself and the focus inside it are core (src/core/scene/nodes/ui/uiScreens.ts, uiFocus.ts); what a push does to the
// application is here, beside the engine and input system it changes.
import { CleoEngine } from "../../core/engine";
import { Logger } from "../../core/logger";
import type { Scene } from "../../core/scene/scene";
import { UIRootNode, setUIScale } from "../../core/scene/nodes/ui/uiRoot";
import { clearUIAnimations } from "../../core/scene/nodes/ui/uiAnimate";
import { resetUILocale, setUITextScale } from "../../core/scene/nodes/ui/uiStrings";
import { clearComposites } from "../../core/scene/nodes/ui/uiComposite";
import type { UINode } from "../../core/scene/nodes/ui/uiNode";
import { sendUIEvent } from "../../core/scene/nodes/ui/uiEvents";
import { blurUINode, focusUINode, focusedUINode, stepUIFocus, type UIActionReader } from "../../core/scene/nodes/ui/uiFocus";
import {
    SCREEN_DEFAULTS, screenStack, screenStackIfAny, topScreenEntry, type UIScreenEntry, type UIScreenOptions,
} from "../../core/scene/nodes/ui/uiScreens";
import { unwrapScriptNode } from "../../core/scene/nodes/nodeScripting";
import { onScriptModulesReset } from "../../core/scripting/scriptRuntime";
import { InputSystem } from "../../input/inputSystem";
import type { CleoEvent } from "../../core/events/event";

/**
 * What the open screens have done to the application, as a whole: each is undone when no open screen asks for it any
 * more, whichever screen closes last. One set for the engine, since there is one application: `scene` is the scene it
 * was done for, so a scene loaded from inside a menu gets its application back.
 */
const applied = {
    scene: null as Scene | null,
    paused: false,
    mapsOff: null as string[] | null,
    cursorFreed: false,
    wasLocked: false,
};

/** Play starting or stopping in Studio, or a published application booting: nothing is open, nothing is owed. */
onScriptModulesReset(() => {
    applied.scene = null;
    applied.paused = false;
    applied.mapsOff = null;
    applied.cursorFreed = false;
    applied.wasLocked = false;
    InputSystem.instance.setVirtualControlsHidden(false);
    // The UI scale is the running application's setting: a new play session starts at 1, with no animations left over,
    // the text at its size, in the host's language, and the bindings as authored.
    setUIScale(1);
    clearUIAnimations();
    setUITextScale(1);
    resetUILocale();
    InputSystem.instance.resetBindings();
    // World panels drawn into the last session's frame: their pictures go.
    clearComposites(root => (root as UIRootNode)._endComposite());
});

function currentScene(): Scene | null {
    return CleoEngine.instance?.scene ?? null;
}

/** The options in force for a root: push's over the root's own. */
function optionsFor(root: UIRootNode, overrides: UIScreenOptions): Required<UIScreenOptions> {
    const own = root.screenOptions;
    const out = { ...SCREEN_DEFAULTS, ...own } as Required<UIScreenOptions>;
    for (const key of Object.keys(SCREEN_DEFAULTS) as (keyof UIScreenOptions)[])
        if (overrides[key] !== undefined) (out as any)[key] = overrides[key];
    return out;
}

/** Bring the application in line with what the open screens ask for, as a whole. */
function applyEffects(scene: Scene): void {
    const stack = screenStackIfAny(scene) ?? [];
    const want = (key: 'pausesGame' | 'blocksGameInput' | 'freesCursor' | 'blocksBelow') => stack.some(e => e.options[key]);
    const input = InputSystem.instance;
    const engine = CleoEngine.instance;
    applied.scene = stack.length > 0 ? scene : applied.scene;

    // Input maps first: enabling a map ends the cursor hold, which the cursor step below puts back if it is still wanted.
    if (want('blocksGameInput') && !applied.mapsOff) {
        applied.mapsOff = input.map.maps.map(m => m.name).filter(name => name !== 'UI' && input.isMapEnabled(name));
        for (const name of applied.mapsOff) input.disableMap(name);
    } else if (!want('blocksGameInput') && applied.mapsOff) {
        for (const name of applied.mapsOff) input.enableMap(name);
        applied.mapsOff = null;
    }

    if (want('pausesGame') && engine && !engine.isPaused) {
        engine.isPaused = true;
        applied.paused = true;
    } else if (!want('pausesGame') && applied.paused) {
        if (engine?.isPaused) engine.isPaused = false;
        applied.paused = false;
    }

    if (want('freesCursor')) {
        if (!applied.cursorFreed) { applied.wasLocked = input.isPointerLocked; applied.cursorFreed = true; }
        if (!input.isCursorHeld) input.holdCursorFree();
    } else if (applied.cursorFreed) {
        applied.cursorFreed = false;
        input.endCursorHold();
        // Captured again only if it was: an application that never captures the mouse keeps it free.
        if (applied.wasLocked) input.requestPointerLock();
    }

    input.setVirtualControlsHidden(want('blocksBelow'));
    if (stack.length === 0) applied.scene = null;
}

/** Number the stack for the DOM (the top draws over the rest) and say which roots take every click. */
function renumber(stack: readonly UIScreenEntry[]): void {
    stack.forEach((entry, i) => entry.root._setScreenState(i + 1, entry.options.blocksBelow));
}

/** Push a root (or a template, made for the push) as the top screen. Returns it, or null when it cannot. */
export function pushScreen(target: UIRootNode | string, overrides: UIScreenOptions = {}): UIRootNode | null {
    let root: UIRootNode;
    let owned = false;
    let scene: Scene | null;
    if (typeof target === 'string') {
        scene = currentScene();
        if (!scene) { Logger.warn(`UI.screens.push: no scene to open "${target}" in`, 'UI'); return null; }
        const made = scene.instantiate(target);
        if (!made) return null;
        if (!(made instanceof UIRootNode)) {
            Logger.warn(`UI.screens.push: template "${target}" is not a UI root (Canvas)`, 'UI');
            made.remove();
            return null;
        }
        root = made;
        owned = true;
    } else {
        root = unwrapScriptNode(target);
        if (!(root instanceof UIRootNode)) { Logger.warn('UI.screens.push: a screen is a UI root (Canvas)', 'UI'); return null; }
        scene = root.scene;
        if (!scene) { Logger.warn(`UI.screens.push: "${root.name}" is in no scene`, 'UI'); return null; }
    }

    const stack = screenStack(scene);
    const already = stack.findIndex(e => e.root === root);
    if (already >= 0) {
        // Open already: brought to the top, keeping what its first push changed and owes.
        if (already === stack.length - 1) return root;
        const [entry] = stack.splice(already, 1);
        stack.push(entry);
        renumber(stack);
        return root;
    }

    const focused = focusedUINode(scene);
    const entry: UIScreenEntry = {
        root, options: optionsFor(root, overrides),
        focusBefore: focused, focusBeforeVisible: focused?.focusVisible ?? false,
        shownByPush: !root.visible, processModeByPush: root.processMode === 'inherit', owned,
    };
    if (entry.shownByPush) root.visible = true;
    if (entry.processModeByPush) root.processMode = 'always';
    stack.push(entry);
    renumber(stack);
    // The key or click that opened it is not for it: whatever is held now acts again only once let go.
    InputSystem.instance.consumeHeld();
    applyEffects(scene);
    // The focus lands inside it on the next frame, once its layout is solved (uiFocus.ts).
    if (focused) blurUINode(focused);
    sendUIEvent(root, 'ScreenOpened');
    return root;
}

/** Close the screen at `index`: undo what its push did, give the focus back, and remove it if the push made it. */
function closeAt(scene: Scene, stack: UIScreenEntry[], index: number): UIRootNode {
    const wasTop = index === stack.length - 1;
    const [entry] = stack.splice(index, 1);
    const { root } = entry;
    root._setScreenState(0, false);
    renumber(stack);
    if (entry.processModeByPush && root.processMode === 'always') root.processMode = 'inherit';
    if (entry.shownByPush && !entry.owned && root.scene) root.visible = false;

    const focused = focusedUINode(scene);
    if (focused && isInside(focused, root)) blurUINode(focused);
    // The focus goes back where it was before this screen opened, if that is still there and in what is now on top.
    const back = entry.focusBefore;
    if (wasTop && back && back.scene === scene && back.spawned) {
        const top = topScreenEntry(scene);
        if (!top || isInside(back, top.root)) focusUINode(back, entry.focusBeforeVisible);
    }
    // Any later screen that remembered a focus inside this one must not hand it back.
    for (const other of stack) if (other.focusBefore && isInside(other.focusBefore, root)) other.focusBefore = null;

    InputSystem.instance.consumeHeld();
    applyEffects(scene);
    sendUIEvent(root, 'ScreenClosed');
    // Gone at once: a menu that closes does not dissolve, and its nodes leave the scene at the next update.
    if (entry.owned && root.scene) root.remove({ immediate: true });
    return root;
}

function isInside(node: UINode, ancestor: UINode): boolean {
    for (let n: any = node; n; n = n.parent) if (n === ancestor) return true;
    return false;
}

/** Close the top screen. Returns it, or null when none is open. */
export function popScreen(scene: Scene | null = currentScene()): UIRootNode | null {
    const stack = scene ? screenStackIfAny(scene) : null;
    if (!scene || !stack) return null;
    return closeAt(scene, stack, stack.length - 1);
}

/** Close `root` wherever it is in the stack. Returns whether it was open. */
export function removeScreen(target: UIRootNode): boolean {
    const root = unwrapScriptNode(target);
    const scene = root?.scene ?? currentScene();
    const stack = scene ? screenStackIfAny(scene) : null;
    const index = stack ? stack.findIndex(e => e.root === root) : -1;
    if (!scene || !stack || index < 0) return false;
    closeAt(scene, stack, index);
    return true;
}

/** Close every open screen, top first. */
export function clearScreens(scene: Scene | null = currentScene()): void {
    while (popScreen(scene)) { /* each closes in turn */ }
}

/** The open screens, bottom first (a copy). */
export function listScreens(scene: Scene | null = currentScene()): UIRootNode[] {
    return (scene ? screenStackIfAny(scene) ?? [] : []).map(e => e.root);
}

/** The application back as it was, for a scene that left with screens open (a menu that loaded another scene). */
function releaseLeftScene(scene: Scene): void {
    if (!applied.scene || applied.scene === scene) return;
    const left = applied.scene;
    const stack = screenStackIfAny(left);
    if (stack) stack.length = 0;
    applyEffects(left);
}

/**
 * The scene's per-frame step after its layout pass: close screens whose root went (removed or despawned), then move
 * the focus by the UI map. Cancel closes the top screen when it asks to, unless a listener cancelled `ui:Cancel`.
 */
export function stepScreens(scene: Scene, unscaledDelta: number, read: UIActionReader): void {
    releaseLeftScene(scene);
    const stack = screenStackIfAny(scene);
    if (stack)
        for (let i = stack.length - 1; i >= 0; i--) {
            const root = stack[i].root;
            if (root.scene !== scene || !root.spawned) closeAt(scene, stack, i);
        }
    stepUIFocus(scene, unscaledDelta, read, (at: UINode, event: CleoEvent | null) => {
        if (event?.cancelled) return;
        const top = topScreenEntry(scene);
        if (top && top.options.closeOnCancel && isInside(at, top.root)) closeAt(scene, screenStack(scene), screenStack(scene).length - 1);
    });
}
