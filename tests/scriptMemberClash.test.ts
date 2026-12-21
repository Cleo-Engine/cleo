import { describe, it, expect, afterEach, vi } from 'vitest';
import { Node } from '../src/core/scene/nodes/node';
import { FaceNode } from '../src/core/scene/nodes/faceNode';
import { Scene } from '../src/core/scene/scene';
import { attachScriptFactory } from '../src/core/scene/nodes/nodeScripting';
import { compileScript, resetScriptModules } from '../src/core/scripting/scriptRuntime';
import { hotReloadScripts } from '../src/core/scripting/hotReload';
import { Logger } from '../src/core/logger';
import '../src/cleo';

// A class script whose member is named like an engine ACCESSOR. `Node.face` is a getter with no setter, so copying
// a script's `face()` onto the node by assignment threw in strict mode, and the copy stopped there: the script kept
// what came before it (onUpdate, its getters) and lost every method after it, so each frame threw "is not a
// function". The member is now defined on the node, shadowing the getter there as a subclass method would, and the
// author is told once.

const WALKER = `import { Node } from 'cleo'
export default class Walker extends Node {
  heading = 0
  steps = 0
  get atGoal() { return this.arrived() }
  onUpdate() { this.keepGoing() }
  face(yaw) { this.heading = yaw }
  arrived() { return this.steps >= 2 }
  keepGoing() { this.steps++; this.face(this.steps * 10) }
}`;

const WALKER_2 = `import { Node } from 'cleo'
export default class Walker extends Node {
  heading = 0
  steps = 0
  face(yaw) { this.heading = -yaw }
  arrived() { return true }
}`;

afterEach(() => { resetScriptModules(); vi.restoreAllMocks(); });

function attached(source: string, name = 'Walker') {
    const node = new Node(name) as any;
    attachScriptFactory(node, compileScript(source));
    return node;
}

describe('a script member named like an engine accessor', () => {
    it('puts every member on the node, the script\'s own winning there, and says so once', () => {
        const warn = vi.spyOn(Logger, 'warn').mockImplementation(() => {});
        const error = vi.spyOn(Logger, 'error').mockImplementation(() => {});
        const node = attached(WALKER);
        expect(typeof node.face).toBe('function');
        expect(typeof node.arrived).toBe('function');
        expect(typeof node.keepGoing).toBe('function');
        node.onUpdate(1 / 60);
        node.onUpdate(1 / 60);
        expect(node.heading).toBe(20);
        expect(node.atGoal).toBe(true);
        expect(error).not.toHaveBeenCalled();
        const notes = warn.mock.calls.map(c => String(c[0])).filter(m => m.includes("'face'"));
        expect(notes).toHaveLength(1);
        expect(notes[0]).toContain('Walker');
        expect(notes[0]).toContain('Node.face');

        // Another node of the same class: no second warning. A node without the script keeps the engine's getter.
        attached(WALKER, 'Walker 2');
        expect(warn.mock.calls.filter(c => String(c[0]).includes("'face'"))).toHaveLength(1);
        expect(new Node('Plain').face).toBeNull();
    });

    it('takes a new version on a hot reload, the old members gone', () => {
        vi.spyOn(Logger, 'warn').mockImplementation(() => {});
        vi.spyOn(Logger, 'info').mockImplementation(() => {});
        const scene = new Scene();
        const node = attached(WALKER);
        scene.addNode(node);
        scene.start();
        try {
            expect(hotReloadScripts(scene, [{ source: WALKER_2, nodes: n => n === node }]).nodes).toBe(1);
            node.face(30);
            expect(node.heading).toBe(-30);
            expect(node.arrived()).toBe(true);
            expect(node.keepGoing).toBeUndefined();
        } finally { scene.dispose(); }
    });

    it('leaves the engine its own way to the face: a Dialogue speaker\'s face is found past the script\'s member', () => {
        vi.spyOn(Logger, 'warn').mockImplementation(() => {});
        const character = attached(WALKER, 'Character');
        const face = new FaceNode('Face');
        character.addChild(face);
        expect(typeof character.face).toBe('function');
        expect(Node.faceControllerOf(character)).toBe(face.controller);
        expect(Node.faceControllerOf(face)).toBe(face.controller);
    });
});
