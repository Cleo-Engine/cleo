import { describe, it, expect, vi } from 'vitest';
import { Node, PROCESS_MODES } from '../src/core/scene/nodes/node';
import { Scene } from '../src/core/scene/scene';
import { parseNodeJson } from '../src/core/scene/nodes/parseNodeJson';
import { Logger } from '../src/core/logger';
import '../src/cleo';

// Groups (names nodes share, so a script finds or calls all of them at once) and process modes (whether a node runs
// while the game plays and while it is paused), as Godot has them.

/** A node that counts its updates. */
function counter(name: string): Node & { ticks: number } {
    const node = new Node(name) as Node & { ticks: number };
    node.ticks = 0;
    node.onUpdate = () => { node.ticks++; };
    return node;
}

describe('groups', () => {
    it('a node joins, leaves and reports its groups; names are trimmed and kept once', () => {
        const node = new Node('Guard');
        node.addToGroup(' guards ');
        node.addToGroup('guards');
        node.addToGroup('npcs');
        expect(node.groups).toEqual(['guards', 'npcs']);
        expect(node.isInGroup('guards')).toBe(true);
        node.removeFromGroup('guards');
        expect(node.groups).toEqual(['npcs']);
        node.setGroups(['a', ' ', 'b', 'a']);
        expect(node.groups).toEqual(['a', 'b']);
    });

    it('are saved with the node and read back', async () => {
        const node = new Node('Guard');
        node.setGroups(['guards', 'npcs']);
        const json = await node.serialize();
        expect(json.groups).toEqual(['guards', 'npcs']);
        expect((await new Node('Plain').serialize()).groups).toBeUndefined();
        const parent = new Node('parent');
        parseNodeJson(parent, { ...json, groups: ['guards', 7, '', 'guards'] });
        expect(parent.children[0].groups).toEqual(['guards']);
    });

    it('the scene lists a group\'s spawned nodes in tree order, and follows joins, leaves and despawns', () => {
        const scene = new Scene();
        try {
            const a = new Node('A'), b = new Node('B'), c = new Node('C');
            a.addToGroup('enemies');
            c.addToGroup('enemies');
            scene.addNode(a);
            a.addChild(b);
            scene.addNode(c);
            expect(scene.nodesInGroup('enemies')).toEqual([a, c]);
            b.addToGroup('enemies');
            expect(scene.nodesInGroup('enemies')).toEqual([a, c, b]);
            a.removeFromGroup('enemies');
            expect(scene.nodesInGroup('enemies')).toEqual([c, b]);
            expect(scene.firstInGroup('enemies')).toBe(c);
            scene.start();
            c.despawn();
            expect(scene.nodesInGroup('enemies')).toEqual([b]);
            expect(scene.nodesInGroup('nobody')).toEqual([]);
        } finally { scene.dispose(); }
    });

    it('callGroup calls the method on each node that has it, and one that throws does not stop the rest', () => {
        const scene = new Scene();
        const error = vi.spyOn(Logger, 'error').mockImplementation(() => {});
        try {
            const heard: string[] = [];
            const make = (name: string, alert?: (where: string) => void) => {
                const n = new Node(name) as any;
                if (alert) n.alert = alert;
                n.addToGroup('guards');
                scene.addNode(n);
            };
            make('One', where => heard.push(`One ${where}`));
            make('Two', () => { throw new Error('boom'); });
            make('Three');
            make('Four', where => heard.push(`Four ${where}`));
            expect(scene.callGroup('guards', 'alert', 'gate')).toBe(3);
            expect(heard).toEqual(['One gate', 'Four gate']);
            expect(error).toHaveBeenCalledTimes(1);
        } finally { scene.dispose(); error.mockRestore(); }
    });
});

describe('process modes', () => {
    function run(paused: boolean, ...nodes: Node[]) {
        const scene = new Scene();
        for (const n of nodes) scene.addNode(n);
        scene.start();
        scene.update(1 / 60, 0, paused);
        return scene;
    }

    it('each mode runs when it says, and inherit takes the parent\'s', () => {
        expect(PROCESS_MODES).toEqual(['inherit', 'pausable', 'whenPaused', 'always', 'disabled']);
        for (const paused of [false, true]) {
            const pausable = counter('pausable'), whenPaused = counter('whenPaused'), always = counter('always'), disabled = counter('disabled');
            whenPaused.processMode = 'whenPaused';
            always.processMode = 'always';
            disabled.processMode = 'disabled';
            const child = counter('child of always');
            always.addChild(child);
            const scene = run(paused, pausable, whenPaused, always, disabled);
            try {
                expect([pausable.ticks, whenPaused.ticks, always.ticks, child.ticks, disabled.ticks])
                    .toEqual(paused ? [0, 1, 1, 1, 0] : [1, 0, 1, 1, 0]);
                expect(child.effectiveProcessMode).toBe('always');
                expect(pausable.effectiveProcessMode).toBe('pausable');
            } finally { scene.dispose(); }
        }
    });

    it('a timer waits while its node does not run, and counts down while it does', () => {
        const menu = new Node('Menu'), world = new Node('World');
        menu.processMode = 'always';
        const fired: string[] = [];
        const scene = new Scene();
        try {
            scene.addNode(menu);
            scene.addNode(world);
            scene.start();
            menu.after(0.01, () => fired.push('menu'));
            world.after(0.01, () => fired.push('world'));
            scene.update(1 / 60, 0, true);
            expect(fired).toEqual(['menu']);
            scene.update(1 / 60, 0, false);
            expect(fired).toEqual(['menu', 'world']);
        } finally { scene.dispose(); }
    });

    it('is saved with the node, only when it is not inherit', async () => {
        const node = new Node('Menu');
        expect((await node.serialize()).processMode).toBeUndefined();
        node.processMode = 'whenPaused';
        const json = await node.serialize();
        expect(json.processMode).toBe('whenPaused');
        const parent = new Node('parent');
        parseNodeJson(parent, json);
        expect(parent.children[0].processMode).toBe('whenPaused');
        expect(() => { node.processMode = 'sometimes' as any; }).toThrow(/processMode/);
    });

    it('with no node holding a mode, a paused frame runs nothing, as before', () => {
        const node = counter('n');
        const scene = run(true, node);
        try { expect(node.ticks).toBe(0); } finally { scene.dispose(); }
    });
});
