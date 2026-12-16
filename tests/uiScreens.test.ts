import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import './helpers/features';
import { CleoEngine } from '../src/core/engine';
import { Scene } from '../src/core/scene/scene';
import { UINode } from '../src/core/scene/nodes/ui/uiNode';
import { UIRootNode } from '../src/core/scene/nodes/ui/uiRoot';
import { UIButtonNode } from '../src/core/scene/nodes/ui/uiWidgets';
import { focusedUINode, type UIActionReader } from '../src/core/scene/nodes/ui/uiFocus';
import { hitTestUI, topScreen } from '../src/core/scene/nodes/ui/uiScreens';
import { UI } from '../src/modules/gameUi/api';
import { stepScreens } from '../src/modules/gameUi/screens';
import { parseNodeJson } from '../src/core/scene/nodes/parseNodeJson';
import { registerTemplates, clearTemplates } from '../src/core/scene/templates';
import { createDeviceSnapshot, createResolveState, resolveFrame } from '../src/input/resolveActions';
import { DEFAULT_INPUT_MAP } from '../src/input/actionMap';
import { sourceKey } from '../src/input/inputSources';
import { InputSystem } from '../src/input/inputSystem';
import { Events } from '../src/core/events';
import { resetScriptModules } from '../src/core/scripting/scriptRuntime';
import type { ActionState } from '../src/input/actionMap';

// The screen stack: a menu pushed over the application (and over other menus) takes the focus, the application's input,
// the cursor and its clicks for as long as it is open, and gives each back when it closes, whichever closes last.

const scenes: Scene[] = [];
let engine: { scene: Scene | null; isPaused: boolean };

beforeEach(() => {
    engine = { scene: null, isPaused: false };
    vi.spyOn(CleoEngine, 'instance', 'get').mockReturnValue(engine as unknown as CleoEngine);
    InputSystem.instance.setMap(DEFAULT_INPUT_MAP);
});
afterEach(() => {
    // What Play stopping does: the event channels and every reset hook, the screens' bookkeeping among them.
    resetScriptModules();
    for (const s of scenes.splice(0)) s.dispose();
    clearTemplates();
    vi.restoreAllMocks();
    InputSystem.instance.endCursorHold();
});

function button(name: string, x: number, y: number): UIButtonNode {
    const b = new UIButtonNode(name);
    b.setRect(x, y, 200, 50);
    return b;
}

/** A HUD with a Map button, and a hidden Pause menu with Resume and Quit. Solved at 1920x1080, scale 1. */
function game() {
    const scene = new Scene();
    scenes.push(scene);
    engine.scene = scene;
    scene.setUIViewport(1920, 1080, 1);
    const hud = new UIRootNode('HUD');
    const map = button('Map', 1600, 50);
    hud.addChild(map);
    const pause = new UIRootNode('Pause');
    const resume = button('Resume', 860, 400), quit = button('Quit', 860, 500);
    pause.addChild(resume); pause.addChild(quit);
    pause.visible = false;
    scene.addNode(hud); scene.addNode(pause);
    const solve = () => scene.update(1 / 60, 0, false);
    solve();
    let table: Record<string, Partial<ActionState>> = {};
    const read: UIActionReader = action => table[action] as ActionState | undefined;
    /** One frame: layout, then the screens' and focus step, with `held` as the UI map's state. */
    const frame = (held: Record<string, Partial<ActionState>> = {}) => { table = held; solve(); stepScreens(scene, 1 / 60, read); };
    return { scene, hud, map, pause, resume, quit, solve, frame };
}

describe('push and pop', () => {
    it('opens a hidden menu over the game, and puts back what it changed when it closes', () => {
        const { scene, pause } = game();
        const heard: string[] = [];
        pause.addEventListener('ui:ScreenOpened', (n: UINode) => heard.push(`opened ${n.name}`));
        pause.addEventListener('ui:ScreenClosed', (n: UINode) => heard.push(`closed ${n.name}`));
        expect(UI.screens.push(pause)).toBe(pause);
        expect(pause.visible).toBe(true);
        expect(pause.processMode).toBe('always');
        expect(pause.screenOrder).toBe(1);
        expect(UI.screens.top).toBe(pause);
        expect(topScreen(scene)).toBe(pause);
        expect(UI.screens.pop()).toBe(pause);
        expect(pause.visible).toBe(false);
        expect(pause.processMode).toBe('inherit');
        expect(pause.screenOrder).toBe(0);
        expect(UI.screens.top).toBeNull();
        expect(heard).toEqual(['opened Pause', 'closed Pause']);
    });

    it('stacks, numbers and removes screens from anywhere in the stack', () => {
        const { scene, pause } = game();
        const options = new UIRootNode('Options');
        options.addChild(button('Back', 100, 100));
        scene.addNode(options);
        UI.screens.push(pause);
        UI.screens.push(options);
        expect(UI.screens.list).toEqual([pause, options]);
        expect([pause.screenOrder, options.screenOrder]).toEqual([1, 2]);
        expect(UI.screens.has(pause)).toBe(true);
        expect(UI.screens.remove(pause)).toBe(true);
        expect(options.screenOrder).toBe(1);
        expect(UI.screens.remove(pause)).toBe(false);
        UI.screens.clear();
        expect(UI.screens.list).toEqual([]);
    });

    it('pushing an open screen brings it to the top', () => {
        const { scene, pause } = game();
        const options = new UIRootNode('Options');
        scene.addNode(options);
        UI.screens.push(pause); UI.screens.push(options); UI.screens.push(pause);
        expect(UI.screens.list).toEqual([options, pause]);
    });

    it('makes a screen from a template, and removes it from the scene when it closes', () => {
        const { scene } = game();
        const json = { name: 'Settings', type: 'uiRoot', id: 'tpl-root', ui: {}, children: [] };
        registerTemplates([{ id: 'settings', name: 'Settings', node: json }]);
        const made = UI.screens.push('Settings');
        expect(made).toBeInstanceOf(UIRootNode);
        expect(made!.scene).toBe(scene);
        UI.screens.pop();
        // Despawned at once; the node itself leaves the scene at its next update.
        expect(made!.spawned).toBe(false);
        expect(UI.screens.list).toEqual([]);
    });

    it('closes a screen whose root went, and gives the game back', () => {
        const { pause, frame } = game();
        UI.screens.push(pause);
        expect(InputSystem.instance.isMapEnabled('Gameplay')).toBe(false);
        pause.remove();
        frame();
        expect(UI.screens.top).toBeNull();
        expect(InputSystem.instance.isMapEnabled('Gameplay')).toBe(true);
    });
});

describe('what an open screen does to the game', () => {
    it('turns the game\'s input maps off, all but UI, and back on', () => {
        const { pause } = game();
        const input = InputSystem.instance;
        UI.screens.push(pause);
        expect(input.isMapEnabled('Gameplay')).toBe(false);
        expect(input.isMapEnabled('UI')).toBe(true);
        UI.screens.pop();
        expect(input.isMapEnabled('Gameplay')).toBe(true);
    });

    it('frees the cursor while open', () => {
        const { pause } = game();
        UI.screens.push(pause);
        expect(InputSystem.instance.isCursorHeld).toBe(true);
        UI.screens.pop();
        expect(InputSystem.instance.isCursorHeld).toBe(false);
    });

    it('pauses the game when it asks, and resumes when the last one that asked closes', () => {
        const { scene, pause } = game();
        pause.pausesGame = true;
        const confirm = new UIRootNode('Confirm');
        scene.addNode(confirm);
        UI.screens.push(pause);
        expect(engine.isPaused).toBe(true);
        UI.screens.push(confirm, { pausesGame: true });
        UI.screens.remove(pause);
        expect(engine.isPaused).toBe(true);
        UI.screens.pop();
        expect(engine.isPaused).toBe(false);
    });

    it('leaves a game that was paused already paused', () => {
        const { pause } = game();
        engine.isPaused = true;
        UI.screens.push(pause, { pausesGame: true });
        UI.screens.pop();
        expect(engine.isPaused).toBe(true);
    });

    it('can leave the game alone: a screen that blocks nothing', () => {
        const { pause } = game();
        UI.screens.push(pause, { blocksGameInput: false, freesCursor: false, blocksBelow: false });
        expect(InputSystem.instance.isMapEnabled('Gameplay')).toBe(true);
        expect(InputSystem.instance.isCursorHeld).toBe(false);
        expect(pause.blocksPointer).toBe(false);
    });

    it('a blocking screen takes every click over it, and hides the touch controls', () => {
        const { scene, pause, solve } = game();
        expect(hitTestUI(scene, 10, 1000)).toBe(false);
        expect(hitTestUI(scene, 1650, 60)).toBe(true);   // the HUD's Map button
        UI.screens.push(pause);
        solve();
        expect(pause.blocksPointer).toBe(true);
        expect(hitTestUI(scene, 10, 1000)).toBe(true);
        expect((InputSystem.instance as any)._virtualHidden).toBe(true);
        UI.screens.pop();
        solve();
        expect(hitTestUI(scene, 10, 1000)).toBe(false);
        expect((InputSystem.instance as any)._virtualHidden).toBe(false);
    });
});

describe('the focus in a screen', () => {
    it('lands on the first element once the screen is laid out, or the one it names', () => {
        const { scene, pause, quit, resume, frame } = game();
        UI.screens.push(pause);
        frame();
        expect(focusedUINode(scene)).toBe(resume);
        expect(resume.focusVisible).toBe(true);
        UI.screens.pop();
        pause.initialFocus = 'Quit';
        UI.screens.push(pause);
        frame();
        expect(focusedUINode(scene)).toBe(quit);
    });

    it('stays inside the top screen: the HUD below is not navigated, and a click on it takes no focus', () => {
        const { scene, map, pause, frame } = game();
        map.focus();
        UI.screens.push(pause);
        frame();
        expect(focusedUINode(scene)?.parent).toBe(pause);
        map.setPointerState(true, true);
        expect(map.focused).toBe(false);
    });

    it('gives the focus back to where it was when the screen closes', () => {
        const { scene, map, pause, frame } = game();
        map.focus();
        UI.screens.push(pause);
        frame();
        UI.screens.pop();
        expect(focusedUINode(scene)).toBe(map);
    });

    it('Submit presses the focused button of the top screen, not on the frame it opened', () => {
        const { pause, resume, frame } = game();
        let pressed = 0;
        resume.addEventListener('ui:Pressed', () => pressed++);
        UI.screens.push(pause);
        frame({ 'UI/Submit': { started: true, pressed: true } });
        expect(pressed).toBe(0);
        frame();
        frame({ 'UI/Submit': { started: true, pressed: true } });
        expect(pressed).toBe(1);
    });

    it('Cancel closes a screen that asks to, unless a listener cancels the event', () => {
        const { pause, frame } = game();
        pause.closeOnCancel = true;
        UI.screens.push(pause);
        frame(); frame();
        let keep = true;
        pause.addEventListener('ui:Cancel', () => { if (keep) Events.current!.cancel(); });
        frame({ 'UI/Cancel': { started: true, pressed: true } });
        expect(UI.screens.top).toBe(pause);
        keep = false;
        frame();
        frame({ 'UI/Cancel': { started: true, pressed: true } });
        expect(UI.screens.top).toBeNull();
    });

    it('Cancel leaves a screen that does not ask to close', () => {
        const { pause, frame } = game();
        UI.screens.push(pause);
        frame(); frame();
        frame({ 'UI/Cancel': { started: true, pressed: true } });
        expect(UI.screens.top).toBe(pause);
    });
});

describe('saving', () => {
    it('writes the screen block only when something differs from the defaults, and reads it back', async () => {
        const root = new UIRootNode('Pause');
        expect((await root.serialize()).ui.screen).toBeUndefined();
        root.pausesGame = true;
        root.closeOnCancel = true;
        root.initialFocus = 'Resume';
        const json = JSON.parse(JSON.stringify(await root.serialize()));
        expect(json.ui.screen).toEqual({ pausesGame: true, closeOnCancel: true, initialFocus: 'Resume' });
        const holder = new UIRootNode('Holder');
        parseNodeJson(holder, json);
        const back = holder.children[0] as UIRootNode;
        expect(back.screenOptions).toEqual({
            pausesGame: true, blocksGameInput: true, freesCursor: true, blocksBelow: true, closeOnCancel: true, initialFocus: 'Resume',
        });
    });
});

describe('held buttons', () => {
    const SUBMIT = sourceKey({ device: 'key', code: 'Enter' });
    const maps = DEFAULT_INPUT_MAP.maps;

    it('a consumed source reads as up while held, so the key that opened a menu does not act in it', () => {
        const held = { ...createDeviceSnapshot(), keys: new Set(['Enter']) };
        const free = resolveFrame(maps, new Set(['UI']), held, createResolveState(), 1 / 60);
        expect(free.states.get('UI/Submit')?.pressed).toBe(true);
        const consumed = resolveFrame(maps, new Set(['UI']), held, createResolveState(), 1 / 60, new Set([SUBMIT]));
        expect(consumed.states.get('UI/Submit')?.pressed).toBe(false);
    });

    it('consumeHeld records what is down, and lets it go once released', () => {
        const input = InputSystem.instance as any;
        input._lastSnapshot = { ...createDeviceSnapshot(), keys: new Set(['Enter']), mouseButtons: new Set(['left']) };
        input.consumeHeld();
        expect(input._consumed.has(SUBMIT)).toBe(true);
        expect(input._consumed.has(sourceKey({ device: 'mouse', button: 'left' }))).toBe(true);
        input.resetState();
        expect(input._consumed.size).toBe(0);
    });
});
