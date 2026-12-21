import { describe, expect, it } from 'vitest';
import './helpers/features';
import { Scene } from '../src/core/scene/scene';
import { Node } from '../src/core/scene/nodes/node';
import { LightNode } from '../src/core/scene/nodes/lightNode';
import { ParticleSystemNode } from '../src/core/scene/nodes/particleSystemNode';
import { CameraNode } from '../src/core/scene/nodes/cameraNode';
import { DecalNode } from '../src/core/scene/nodes/decalNode';
import { PointLight } from '../src/graphics/lighting';

// The scene's typed lists are built in one pass from a per-class bitmask (scene.ts `kindsOf`) instead of a ladder of
// `instanceof` tests per node. A subclass must still land in its parent's list, and every list must keep tree order.

class Torch extends LightNode {}

describe('Scene typed lists', () => {
    it('sorts nodes into their lists in tree order, subclasses included', () => {
        const scene = new Scene();
        const group = new Node('group');
        const a = new LightNode('a', new PointLight({ diffuse: [1, 1, 1] }));
        const b = new Torch('b', new PointLight({ diffuse: [1, 1, 1] }));
        const smoke = new ParticleSystemNode('smoke');
        const cam = new CameraNode('cam');
        const decal = new DecalNode('decal');
        group.addChild(a);
        group.addChild(smoke);
        scene.root.addChild(group);
        scene.root.addChild(b);
        scene.root.addChild(cam);
        scene.root.addChild(decal);

        expect(new Set(scene.lights)).toEqual(new Set([a, b]));
        expect([...scene.particleSystems]).toEqual([smoke]);
        expect(scene.activeCamera).toBe(cam);
        expect([...scene.decals]).toEqual([decal]);
        expect(scene.models.size).toBe(0);
        // Breadth first: the root's own children before the group's.
        expect([...scene.lights][0]).toBe(b);
    });

    it('matches a fresh breadth-first walk across deterministic tree edits', () => {
        const scene = new Scene();
        let seed = 20261217;
        const next = (limit: number) => {
            seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
            return Math.floor(seed / 0x100000000 * limit);
        };
        const parents = [scene.root, new Node('left'), new Node('right')];
        scene.addNode(parents[1]);
        scene.addNode(parents[2]);
        const nodes = Array.from({ length: 18 }, (_, i) => i % 2
            ? new Torch('shared', new PointLight({ diffuse: [1, 1, 1] }))
            : new Node('shared'));
        for (const n of nodes) parents[next(3)].addChild(n);
        const ids = (list: Iterable<Node>) => [...list].map(n => n.id);
        try {
            for (let i = 0; i < 160; i++) {
                const n = nodes[next(nodes.length)];
                switch (next(5)) {
                    case 0: n.name = n.name === 'shared' ? 'other' : 'shared'; break;
                    case 1: n.spawned ? n.despawn() : n.spawn(); break;
                    case 2: n.addToGroup('party'); break;
                    case 3: n.removeFromGroup('party'); break;
                    case 4: parents[next(3)].addChild(n); break;
                }
                const walk = [scene.root];
                for (const entry of walk) walk.push(...entry.children);
                const named = walk.filter(entry => entry.name === 'shared');
                const party = walk.filter(entry => entry.spawned && entry.isInGroup('party'));
                expect(ids(scene.getNodesByName('shared'))).toEqual(ids(named));
                expect(scene.findNode('shared')?.id).toBe(named[0]?.id);
                expect(scene.getNodeById(n.id) === n).toBe(true);
                expect(ids(scene.nodesInGroup(' party '))).toEqual(ids(party));
                expect(scene.firstInGroup('party')?.id).toBe(party[0]?.id);
                expect(ids(scene.lights)).toEqual(ids(walk.filter(entry => entry.spawned && entry instanceof LightNode)));
                // Callers can mutate either result without changing the next lookup.
                scene.nodesInGroup('party').length = 0;
                scene.getNodesByName('shared').length = 0;
            }
        } finally { scene.dispose(); }
    });

    it('follows a structural change', () => {
        const scene = new Scene();
        const smoke = new ParticleSystemNode('smoke');
        scene.root.addChild(smoke);
        expect(scene.particleSystems.size).toBe(1);
        smoke.remove({ immediate: true });
        expect(scene.particleSystems.size).toBe(0);
    });
});
