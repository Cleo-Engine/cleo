import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { Node } from '../src/core/scene/nodes/node';
import { Scene } from '../src/core/scene/scene';
import { attachScriptFactory } from '../src/core/scene/nodes/nodeScripting';
import { compileScript } from '../src/core/scripting/scriptRuntime';
import '../src/cleo';   // registers the 'cleo' module a script's `import ... from 'cleo'` resolves to
import { InputSystem } from '../src/input/inputSystem';
import { DEFAULT_INPUT_MAP, cloneInputMap } from '../src/input/actionMap';

// The on-screen controls go up only once the application reads an action one of them drives. The default map gives
// every project a stick (Move) and a Jump button, so without this an application that reads no input at all — the
// Valley, a tour that plays itself — showed a stick that moved nothing on every phone.

const input = InputSystem.instance;

beforeEach(() => { input.setMap(undefined); });
afterEach(() => { input.setMap(undefined); });

/** Attach a script to a node in a fresh scene and start it, the way Studio's Play does. */
function scripted(source: string): Node {
    const scene = new Scene();
    const node = new Node('subject');
    scene.addNode(node);
    attachScriptFactory(node, compileScript(source));
    scene.start();
    return node;
}

describe('virtualControlsInUse', () => {
    it('stays off while the game reads nothing, or only actions no control drives', () => {
        expect(input.virtualControlsInUse).toBe(false);
        input.vector('Look');
        input.started('UI/Submit');
        expect(input.virtualControlsInUse).toBe(false);
    });

    it('goes on when the game reads an action a control drives, by bare or map-qualified name', () => {
        input.vector('Move');
        expect(input.virtualControlsInUse).toBe(true);
        input.resetState();
        expect(input.virtualControlsInUse).toBe(false);
        input.pressed('Gameplay/Jump');
        expect(input.virtualControlsInUse).toBe(true);
    });

    it('starts over with each scene, keeping what is still subscribed', () => {
        input.vector('Move');
        input.resetState();
        expect(input.virtualControlsInUse).toBe(false);

        const off = input.onAction('Jump', () => {});
        expect(input.virtualControlsInUse).toBe(true);
        input.resetState();
        expect(input.virtualControlsInUse).toBe(true);
        off();
        input.resetState();
        expect(input.virtualControlsInUse).toBe(false);
    });

    it('follows the map the action lives in being on', () => {
        input.vector('Move');
        input.disableMap('Gameplay');
        expect(input.virtualControlsInUse).toBe(false);
        input.enableMap('Gameplay');
        expect(input.virtualControlsInUse).toBe(true);
    });

    it('never goes on for a map with no on-screen controls', () => {
        input.setMap({ ...cloneInputMap(DEFAULT_INPUT_MAP), virtualControls: [] });
        input.vector('Move');
        input.pressed('Jump');
        expect(input.virtualControlsInUse).toBe(false);
    });

    it('is not set by Studio\'s monitor, which reads the frame\'s states', () => {
        input.states.get('Gameplay/Move');
        expect(input.virtualControlsInUse).toBe(false);
    });

    it('lets the sampler hit only controls in use', () => {
        input.layoutVirtualControls(1600, 900);
        expect(input.virtualLayouts).toEqual([]);
        input.vector('Move');
        expect(input.virtualLayouts.map(l => l.id)).toEqual(DEFAULT_INPUT_MAP.virtualControls.map(c => c.id));
        input.resetState();
        expect(input.virtualLayouts).toEqual([]);
    });
});

describe('a script\'s reads that do not ask', () => {
    it('counts an @onAction method\'s action', () => {
        scripted(`
            import { Node } from 'cleo'
            import { onAction } from 'cleo/decorators'
            export default class A extends Node {
              @onAction('Jump') jump() {}
            }`);
        expect(input.virtualControlsInUse).toBe(true);
    });

    it('counts an @onAction method on an action no control drives as nothing', () => {
        scripted(`
            import { Node } from 'cleo'
            import { onAction } from 'cleo/decorators'
            export default class A extends Node {
              @onAction('Fire') fire() {}
            }`);
        expect(input.virtualControlsInUse).toBe(false);
    });

    it('counts a script\'s own onAction as reading every action', () => {
        scripted(`
            import { Node } from 'cleo'
            export default class A extends Node {
              onAction(action) {}
            }`);
        expect(input.virtualControlsInUse).toBe(true);
    });

    it('counts a legacy script\'s onAction, and not its absence', () => {
        scripted(`this.onUpdate = () => {}`);
        expect(input.virtualControlsInUse).toBe(false);
        scripted(`this.onAction = (self, action) => {}`);
        expect(input.virtualControlsInUse).toBe(true);
    });
});
