import { describe, it, expect } from 'vitest';
import * as Cleo from 'cleo';
import { Node } from 'cleo';
import { BASE_CLASS, defaultScriptClass, type ScriptBaseType } from '../src/utils/scripts';
import { HANDLER_STUBS, needsSuper, stubsFor, stubText } from '../src/utils/scriptStubs';

// The handler stubs a new script starts with (scriptStubs.ts): every handler the engine calls on the base
// class, `super` kept where the engine class implements one, and the handlers that change the engine's
// behaviour merely by existing left commented out.

const names = (base: string) => stubsFor(base).map(s => s.name);

describe('which handlers a base class gets', () => {
    it('gives every node the lifecycle, and spatial nodes the physics handlers', () => {
        const node = names('Node');
        for (const h of ['onConstruct', 'onSpawn', 'onStart', 'onUpdate', 'onCollision', 'onTrigger', 'onTriggerEnter', 'onTriggerExit', 'onAction', 'onDespawn', 'onSave', 'onRestore', 'onReload'])
            expect(node, h).toContain(h);
        for (const h of ['onThink', 'onPress', 'onMove2D', 'onValueChanged', 'onRoomEnter'])
            expect(node, h).not.toContain(h);
    });

    it('gives UI elements their own handlers and no physics', () => {
        const button = names('UIButtonNode');
        expect(button).toContain('onPress');
        expect(button).not.toContain('onCollision');
        expect(stubsFor('UISliderNode').find(s => s.name === 'onValueChanged')?.params).toBe('value: number');
        expect(stubsFor('UIToggleNode').find(s => s.name === 'onValueChanged')?.params).toBe('checked: boolean');
        expect(names('UITextInputNode')).toContain('onSubmit');
    });

    it('gives a Controller onThink and a 2D body its own handlers', () => {
        expect(names('ControllerNode')).toContain('onThink');
        const body = names('CharacterBody2DNode');
        for (const h of ['onMove2D', 'onRoomEnter', 'onRoomExit', 'onAnimationEvent', 'onAnimationFinished']) expect(body, h).toContain(h);
        expect(names('AnimatedSpriteNode')).toContain('onAnimationEvent');
    });

    it('names only handlers the engine declares', () => {
        for (const stub of HANDLER_STUBS) {
            const owner = typeof stub.receives === 'string' ? stub.receives : stub.receives[0];
            const cls = (Cleo as any)[owner];
            expect(typeof cls, owner).toBe('function');
            expect(stub.name in cls.prototype, `${owner}.${stub.name}`).toBe(true);
        }
    });
});

describe('super where the engine class does work', () => {
    it('is needed where an engine class between the base and Node implements the handler', () => {
        expect(needsSuper(Cleo.SoundNode, 'onStart')).toBe(true);
        expect(needsSuper(Cleo.CharacterNode, 'onSpawn')).toBe(true);
        expect(needsSuper(Cleo.Node, 'onStart')).toBe(false);
        // The class that DECLARES a handler (an empty method scripts override) is not behaviour to keep.
        expect(needsSuper(Cleo.UIButtonNode, 'onPress')).toBe(false);
        expect(needsSuper(Cleo.CharacterBody2DNode, 'onMove2D')).toBe(false);
    });

    it('writes the super call first in the stub, and returns it where the handler returns', () => {
        const start = stubText(stubsFor('SoundNode').find(s => s.name === 'onStart')!, 'SoundNode');
        expect(start.split('\n')[1]).toBe("    super.onStart() // SoundNode's own onStart: keep it");
        const plain = stubText(stubsFor('Node').find(s => s.name === 'onStart')!, 'Node');
        expect(plain).not.toContain('super');
    });
});

describe('commented handlers', () => {
    it('leaves onSave, onRestore, onAction and onMove2D commented out, each after its note', () => {
        const node = defaultScriptClass('Door', 'node');
        for (const h of ['onSave(): unknown', 'onRestore(data: unknown)', 'onAction(action: string, state: ActionState)'])
            expect(node, h).toContain(`  // ${h} {`);
        expect(node).not.toMatch(/^  onSave\(/m);
        expect(node).toContain('Uncommenting makes saves');
    });

    it('defines nothing whose mere presence the engine checks for', async () => {
        // The engine compares these against Node.prototype to decide whether a node saves, hears every
        // action, or pays a per-substep call (capture.ts, nodeScripting.ts, world2d.ts).
        const { compileScript, attachScriptFactory, Scene, CharacterBody2DNode } = await import('cleo');
        for (const type of ['node', 'model', 'characterBody2D'] as ScriptBaseType[]) {
            const source = defaultScriptClass('Probe', type);
            const node: any = type === 'characterBody2D' ? new CharacterBody2DNode('probe') : new Node('probe');
            new Scene().addNode(node);
            attachScriptFactory(node, compileScript(source));
            expect(node.onSave, type).toBe(Node.prototype.onSave);
            expect(node.onAction, type).toBe(Node.prototype.onAction);
            if (type === 'characterBody2D') expect(node.onMove2D).toBe(CharacterBody2DNode.prototype.onMove2D);
        }
    });
});

describe('every starter', () => {
    it('lists the stubs for its base type and stays valid for every base type', () => {
        for (const type of Object.keys(BASE_CLASS) as ScriptBaseType[]) {
            const source = defaultScriptClass('My Script', type);
            expect(source, type).toContain('  onStart() {');
            expect(source, type).toContain('    // TODO: ');
        }
    });
});
