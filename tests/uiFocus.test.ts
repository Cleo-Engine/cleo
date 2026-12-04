import { describe, it, expect, afterEach } from 'vitest';
import './helpers/features';
import { Scene } from '../src/core/scene/scene';
import { navigationScore } from '../src/core/math';
import { UINode } from '../src/core/scene/nodes/ui/uiNode';
import { UIRootNode } from '../src/core/scene/nodes/ui/uiRoot';
import { UIPanelNode } from '../src/core/scene/nodes/ui/uiContainers';
import { UITextNode } from '../src/core/scene/nodes/ui/uiContent';
import { UIButtonNode, UISliderNode, UIToggleNode, UITextInputNode } from '../src/core/scene/nodes/ui/uiWidgets';
import { focusedUINode, stepUIFocus, REPEAT_DELAY, REPEAT_INTERVAL, type UIActionReader } from '../src/core/scene/nodes/ui/uiFocus';
import { parseNodeJson } from '../src/core/scene/nodes/parseNodeJson';
import { InputSystem } from '../src/input/inputSystem';
import { resetScriptChannels } from '../src/core/events';
import type { ActionState } from '../src/input/actionMap';

// The focus model: a menu is navigated once something in it holds the focus, by the UI map's Navigate, Submit and
// Cancel, each frame after the layout pass. A scene that never focuses anything is untouched.

const scenes: Scene[] = [];
afterEach(() => { for (const s of scenes.splice(0)) s.dispose(); resetScriptChannels(); });

function button(name: string, x: number, y: number, w = 200, h = 50): UIButtonNode {
    const b = new UIButtonNode(name);
    b.setRect(x, y, w, h);
    return b;
}

/**
 * A 1920x1080 menu at scale 1: a column A, B, C at x 100, and D to the right of B. Solved, not started, so the scene's
 * own per-frame step stays out of the way and each test steps the focus by hand.
 */
function menu() {
    const scene = new Scene();
    scenes.push(scene);
    scene.setUIViewport(1920, 1080, 1);
    const root = new UIRootNode('Menu');
    const a = button('A', 100, 100), b = button('B', 100, 200), c = button('C', 100, 300), d = button('D', 400, 200);
    for (const n of [a, b, c, d]) root.addChild(n);
    scene.addNode(root);
    const solve = () => scene.update(1 / 60, 0, false);
    solve();
    return { scene, root, a, b, c, d, solve };
}

/** A reader over a table of action states, one frame at a time: `set` what is held, `step` to run a frame. */
function input(scene: Scene) {
    let table: Record<string, Partial<ActionState>> = {};
    const read: UIActionReader = action => table[action] as ActionState | undefined;
    return {
        set(next: Record<string, Partial<ActionState>>) { table = next; },
        step(dt = 1 / 60) { stepUIFocus(scene, dt, read); },
    };
}
const nav = (x: number, y: number) => ({ 'UI/Navigate': { vector: [x, y] as [number, number] } });
const DOWN = nav(0, -1), RIGHT = nav(1, 0), UP = nav(0, 1), LEFT = nav(-1, 0);
const press = (action: string) => ({ [action]: { started: true, pressed: true } });

describe('navigationScore', () => {
    const at = (x: number, y: number, w = 100, h = 40) => ({ x, y, width: w, height: h });

    it('is Infinity for anything not that way', () => {
        expect(navigationScore(at(0, 100), at(0, 0), 0, 1)).toBe(Infinity);
        expect(navigationScore(at(0, 0), at(0, 0), 0, 1)).toBe(Infinity);
        expect(navigationScore(at(0, 0), at(0, 100), 0, 0)).toBe(Infinity);
    });

    it('prefers the element straight ahead to a nearer one off to the side', () => {
        const from = at(0, 0);
        const ahead = navigationScore(from, at(0, 200), 0, 1);
        const aside = navigationScore(from, at(300, 60), 0, 1);
        expect(ahead).toBeLessThan(aside);
    });

    it('among a row below, picks the one under the middle', () => {
        const from = at(100, 0, 300, 40);
        const scores = [at(0, 100), at(200, 100), at(400, 100)].map(r => navigationScore(from, r, 0, 1));
        expect(scores[1]).toBeLessThan(scores[0]);
        expect(scores[1]).toBeLessThan(scores[2]);
    });
});

describe('focus()', () => {
    it('focuses a widget with its ring, and moving it sends Blurred then Focused', () => {
        const { scene, root, a, b } = menu();
        const heard: string[] = [];
        root.addEventListener('ui:Focused', (n: UINode) => heard.push(`focused ${n.name}`));
        root.addEventListener('ui:Blurred', (n: UINode) => heard.push(`blurred ${n.name}`));
        expect(a.focus()).toBe(true);
        expect(a.focused).toBe(true);
        expect(a.focusVisible).toBe(true);
        expect(focusedUINode(scene)).toBe(a);
        b.focus();
        expect(a.focused).toBe(false);
        expect(heard).toEqual(['focused A', 'blurred A', 'focused B']);
        b.blur();
        expect(focusedUINode(scene)).toBeNull();
        expect(heard.at(-1)).toBe('blurred B');
    });

    it('is refused by what cannot take it: plain text, a disabled button, a node outside any scene', () => {
        const { root, a } = menu();
        const label = new UITextNode('Title');
        root.addChild(label);
        expect(label.focus()).toBe(false);
        label.focusMode = 'always';
        expect(label.focus()).toBe(true);
        a.disabled = true;
        expect(a.focus()).toBe(false);
        expect(new UIButtonNode('Loose').focus()).toBe(false);
    });

    it('moves the focusing revision, so the DOM redraws the ring', () => {
        const { a } = menu();
        const before = a.revision;
        a.focus();
        expect(a.revision).toBeGreaterThan(before);
    });
});

describe('navigation', () => {
    it('does nothing while nothing holds the focus', () => {
        const { scene, a, b, c, d } = menu();
        const keys = input(scene);
        keys.set(DOWN); keys.step(); keys.step();
        expect([a, b, c, d].some(n => n.focused)).toBe(false);
    });

    it('ignores what was held the frame the menu took the focus, then moves on a fresh push', () => {
        const { scene, a, b } = menu();
        const keys = input(scene);
        a.focus();
        keys.set({ ...DOWN, ...press('UI/Submit') });
        let pressed = 0;
        a.addEventListener('ui:Pressed', () => pressed++);
        keys.step();
        expect(a.focused).toBe(true);
        expect(pressed).toBe(0);
        keys.set({}); keys.step();
        keys.set(DOWN); keys.step();
        expect(b.focused).toBe(true);
    });

    it('moves to the nearest element on screen each way, and stops at the edge', () => {
        const { scene, a, b, c, d } = menu();
        const keys = input(scene);
        b.focus(); keys.step();
        const go = (dir: Record<string, Partial<ActionState>>) => { keys.set(dir); keys.step(); keys.set({}); keys.step(); };
        go(RIGHT); expect(d.focused).toBe(true);
        go(LEFT); expect(b.focused).toBe(true);
        go(DOWN); expect(c.focused).toBe(true);
        go(DOWN); expect(c.focused).toBe(true);
        go(UP); go(UP); expect(a.focused).toBe(true);
    });

    it('repeats a held direction after the delay, then at the interval, in real seconds', () => {
        const { scene, root, a, b } = menu();
        const more = [button('E', 100, 400), button('F', 100, 500), button('G', 100, 600)];
        for (const n of more) root.addChild(n);
        const keys = input(scene);
        a.focus(); keys.step();
        scene.update(1 / 60, 0, false);
        keys.set(DOWN);
        keys.step(0.01);
        expect(b.focused).toBe(true);
        keys.step(REPEAT_DELAY - 0.05);
        expect(b.focused).toBe(true);
        keys.step(0.06);
        expect(focusedUINode(scene)?.name).toBe('C');
        keys.step(REPEAT_INTERVAL + 0.001);
        expect(focusedUINode(scene)?.name).toBe('E');
    });

    it('follows a neighbour named on the element over the one on screen', () => {
        const { scene, a, c } = menu();
        a.focusDown = 'C';
        const keys = input(scene);
        a.focus(); keys.step();
        keys.set(DOWN); keys.step();
        expect(c.focused).toBe(true);
        c.focusUp = 'Nobody';   // a name that is not there falls back to the screen
        keys.set({}); keys.step(); keys.set(UP); keys.step();
        expect(focusedUINode(scene)?.name).toBe('B');
    });

    it('wraps round at the edge only when the root asks', () => {
        const { scene, root, a, c } = menu();
        const keys = input(scene);
        c.focus(); keys.step();
        keys.set(DOWN); keys.step();
        expect(c.focused).toBe(true);
        root.focusWrap = true;
        keys.set({}); keys.step(); keys.set(DOWN); keys.step();
        expect(a.focused).toBe(true);
    });

    it('Tab order goes along the tree and round', () => {
        const { a, b, c, d } = menu();
        a.focus();
        expect(a.moveFocus('next')).toBe(true); expect(b.focused).toBe(true);
        b.moveFocus('next'); c.moveFocus('next');
        expect(d.focused).toBe(true);
        d.moveFocus('next'); expect(a.focused).toBe(true);
        a.moveFocus('previous'); expect(d.focused).toBe(true);
    });
});

describe('Submit, Cancel and the widgets', () => {
    it('Submit presses a button, flips a toggle, and gives a text field the keyboard', () => {
        const { scene, root, a } = menu();
        const toggle = new UIToggleNode('Subtitles'); toggle.setRect(100, 700, 160, 24);
        const field = new UITextInputNode('Name'); field.setRect(100, 800, 200, 28);
        root.addChild(toggle); root.addChild(field);
        scene.update(1 / 60, 0, false);
        const pressed: string[] = [];
        root.addEventListener('ui:Pressed', (n: UINode) => pressed.push(n.name));
        const keys = input(scene);
        a.focus(); keys.step();
        keys.set(press('UI/Submit')); keys.step();
        expect(pressed).toEqual(['A']);
        toggle.focus(); keys.set({}); keys.step(); keys.set(press('UI/Submit')); keys.step();
        expect(toggle.checked).toBe(true);
        field.focus(); keys.set({}); keys.step(); keys.set(press('UI/Submit')); keys.step();
        expect(field.editing).toBe(true);
        a.focus();
        expect(field.editing).toBe(false);
    });

    it('left and right move a focused slider\'s value, and the focus stays', () => {
        const { scene, root } = menu();
        const volume = new UISliderNode('Volume'); volume.setRect(100, 700, 200, 24);
        root.addChild(volume);
        scene.update(1 / 60, 0, false);
        const changes: number[] = [];
        root.addEventListener('ui:ValueChanged', (_n: UINode, v: number) => changes.push(v));
        const keys = input(scene);
        volume.focus(); keys.step();
        keys.set(RIGHT); keys.step();
        expect(volume.focused).toBe(true);
        expect(volume.value).toBeCloseTo(0.55);
        expect(changes).toHaveLength(1);
        keys.set({}); keys.step(); keys.set(UP); keys.step();
        expect(volume.focused).toBe(false);
    });

    it('Cancel while a text field holds the keyboard gives it back, and goes no further', () => {
        const { scene, root } = menu();
        const field = new UITextInputNode('Name'); field.setRect(100, 800, 200, 28);
        root.addChild(field);
        scene.update(1 / 60, 0, false);
        let cancels = 0;
        root.addEventListener('ui:Cancel', () => cancels++);
        const keys = input(scene);
        field.focus(); keys.step();
        field.activate();
        keys.set(press('UI/Cancel')); keys.step();
        expect(field.editing).toBe(false);
        expect(field.focused).toBe(true);
        expect(cancels).toBe(0);
        keys.set({}); keys.step(); keys.set(press('UI/Cancel')); keys.step();
        expect(cancels).toBe(1);
    });

    it('Cancel is sent at the focused element and bubbles to the menu', () => {
        const { scene, root, b } = menu();
        const heard: string[] = [];
        root.addEventListener('ui:Cancel', (n: UINode) => heard.push(n.name));
        const keys = input(scene);
        b.focus(); keys.step();
        keys.set(press('UI/Cancel')); keys.step();
        expect(heard).toEqual(['B']);
    });
});

describe('the pointer', () => {
    it('a press takes the focus only inside the menu being navigated, and without the ring', () => {
        const { scene, a, b } = menu();
        b.setPointerState(true, true);
        expect(b.focused).toBe(false);
        b.setPointerState(true, false);
        a.focus();
        b.setPointerState(true, true);
        expect(b.focused).toBe(true);
        expect(b.focusVisible).toBe(false);
        // The first step after a click shows the ring where the focus is, rather than moving it.
        const keys = input(scene);
        keys.step();
        keys.set(DOWN); keys.step();
        expect(b.focused).toBe(true);
        expect(b.focusVisible).toBe(true);
    });

    it('a press in another root, not the one navigated, leaves the focus alone', () => {
        const { scene, a } = menu();
        const hud = new UIRootNode('HUD');
        const other = button('Map', 1500, 100);
        hud.addChild(other);
        scene.addNode(hud);
        scene.update(1 / 60, 0, false);
        a.focus();
        other.setPointerState(true, true);
        expect(a.focused).toBe(true);
        expect(other.focused).toBe(false);
    });
});

describe('keeping the focus valid', () => {
    it('hands the focus to the nearest element when the focused one is disabled, hidden or removed', () => {
        const { scene, root, a, b, c, solve } = menu();
        const keys = input(scene);
        b.focus(); keys.step();
        b.disabled = true; solve(); keys.step();
        expect(focusedUINode(scene) === a || focusedUINode(scene) === c).toBe(true);
        const now = focusedUINode(scene)!;
        now.visible = false; solve(); keys.step();
        expect(focusedUINode(scene)).not.toBe(now);
        const next = focusedUINode(scene)!;
        root.removeChild(next); solve(); keys.step();
        expect(focusedUINode(scene)).not.toBe(next);
        expect(focusedUINode(scene)).not.toBeNull();
    });

    it('lets go when the menu itself is hidden', () => {
        const { scene, root, a, solve } = menu();
        const blurred: string[] = [];
        root.addEventListener('ui:Blurred', (n: UINode) => blurred.push(n.name));
        const keys = input(scene);
        a.focus(); keys.step();
        root.visible = false; solve(); keys.step();
        expect(focusedUINode(scene)).toBeNull();
        expect(a.focused).toBe(false);
        expect(blurred).toEqual(['A']);
    });
});

describe('saving', () => {
    it('writes the focus block only when something differs, and reads it back', async () => {
        const plain = new UIButtonNode('Plain');
        expect((await plain.serialize()).ui.focus).toBeUndefined();
        const routed = new UIPanelNode('Slot');
        routed.focusMode = 'always';
        routed.focusDown = 'Slot 2';
        routed.focusNext = 'Slot 2';
        const json = JSON.parse(JSON.stringify(await routed.serialize()));
        expect(json.ui.focus).toEqual({ mode: 'always', down: 'Slot 2', next: 'Slot 2' });
        const holder = new UIRootNode('Holder');
        parseNodeJson(holder, json);
        const back = holder.children[0] as UINode;
        expect(back.focusMode).toBe('always');
        expect(back.focusDown).toBe('Slot 2');
        expect(back.focusUp).toBe('');
    });

    it('a root writes focusWrap only when it is on', async () => {
        const root = new UIRootNode('Menu');
        expect('focusWrap' in (await root.serialize()).ui).toBe(false);
        root.focusWrap = true;
        const json = JSON.parse(JSON.stringify(await root.serialize()));
        expect(json.ui.focusWrap).toBe(true);
        const holder = new UIPanelNode('Holder');
        parseNodeJson(holder, json);
        expect((holder.children[0] as UIRootNode).focusWrap).toBe(true);
    });
});

describe('in a running scene', () => {
    it('the scene steps the focus after its layout pass, from the input system\'s UI map', () => {
        const { scene, a } = menu();
        scene.start();
        const input = InputSystem.instance as any;
        const saved = input._states;
        try {
            let pressed = 0;
            a.addEventListener('ui:Pressed', () => pressed++);
            a.focus();
            input._states = new Map([['UI/Submit', { ...InputSystem.idle('button'), started: true, pressed: true }]]);
            scene.update(1 / 60, 0, true);   // paused: menus still navigate
            expect(pressed).toBe(0);          // the frame the menu took the focus
            scene.update(1 / 60, 0, true);
            expect(pressed).toBe(1);
        } finally {
            input._states = saved;
        }
    });
});
