import { describe, it, expect } from 'vitest';
import {
    colliderObstacle, spawnClearance, templateFootprint, type SpawnHeightfield, type SpawnObstacle, type SpawnWorld,
} from '../src/physics/spawnClearance';
import { Scene } from '../src/core/scene/scene';
import { parseNodeJson } from '../src/core/scene/nodes/parseNodeJson';
import { spawnWorldOf } from '../src/core/scene/spawnWorld';
import '../src/cleo';

// Whether a template fits where a Player Spawn stands, from node data (an edited scene has no bodies). Standing on
// a floor must read as clear; anything the template would start inside, as blocked, naming it.

const T = { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] };
const IDENTITY = [0, 0, 0, 1];

/** A player template: a Collider holding a 0.3 m by 1.8 m capsule standing on its origin. */
const capsuleTemplate = (extra: any = {}): any => ({
    id: 'p', name: 'Player', type: 'collider', ...T,
    collider: { mass: 1, layer: 1, mask: -1, shapes: [{ type: 'capsule', radius: 0.3, height: 1.8, offset: [0, 0.9, 0], rotation: [0, 0, 0] }] },
    children: [], ...extra,
});

const box = (name: string, center: number[], size: number[], opts: { rotation?: number[]; layer?: number; mask?: number } = {}): SpawnObstacle =>
    colliderObstacle(name, name, opts.layer ?? 1, opts.mask ?? -1,
        [{ type: 'box', width: size[0], height: size[1], depth: size[2], offset: [0, 0, 0], rotation: opts.rotation ?? [0, 0, 0] }],
        center, IDENTITY, [1, 1, 1])!;

const world = (obstacles: SpawnObstacle[], heightfields: SpawnHeightfield[] = []): SpawnWorld => ({ obstacles, heightfields });
const at = (x: number, y: number, z: number, yawDeg = 0) => ({ position: [x, y, z], yawDeg });

/** A floor slab whose top is y = 0. */
const floor = () => box('Floor', [0, -0.25, 0], [20, 0.5, 20]);

describe("a template's footprint", () => {
    it('reads its colliders from JSON, sized as the physics sizes them', () => {
        const fp = templateFootprint(capsuleTemplate())!;
        expect(fp.parts).toHaveLength(1);
        const s = fp.parts[0].shape;
        expect(s.kind).toBe('capsule');
        if (s.kind !== 'capsule') return;
        // Tip to tip 1.8 m: the core runs 0.3 m to 1.5 m.
        expect(s.a[1]).toBeCloseTo(0.3); expect(s.b[1]).toBeCloseTo(1.5);
        expect(fp.radius).toBeCloseTo(0.3); expect(fp.bottom).toBeCloseTo(0); expect(fp.top).toBeCloseTo(1.8);
    });

    it("keeps the root's scale but not its pose, and composes child transforms", () => {
        const fp = templateFootprint({
            id: 'r', name: 'Root', type: 'node', position: [9, 9, 9], rotation: [0, 90, 0], scale: [2, 2, 2], children: [
                { id: 'c', name: 'Body', type: 'collider', position: [1, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1], children: [],
                  collider: { shapes: [{ type: 'sphere', radius: 0.5, offset: [0, 0, 0], rotation: [0, 0, 0] }] } }],
        })!;
        const s = fp.parts[0].shape;
        if (s.kind !== 'capsule') throw new Error('a sphere is a capsule with one end');
        expect(s.a).toEqual(s.b);
        expect(s.a[0]).toBeCloseTo(2); expect(s.a[1]).toBeCloseTo(0);
        expect(s.radius).toBeCloseTo(1);
    });

    it('leaves out triggers, ghosts and what starts dormant', () => {
        const fp = templateFootprint(capsuleTemplate({ children: [
            { id: 't', name: 'Hurtbox', type: 'trigger', ...T, children: [], sensor: { shapes: [{ type: 'box', width: 5, height: 5, depth: 5, offset: [0, 0, 0], rotation: [0, 0, 0] }] } },
            { id: 'g', name: 'Ghost', type: 'collider', ...T, children: [], collider: { simulatePhysics: false, shapes: [{ type: 'box', width: 5, height: 5, depth: 5, offset: [0, 0, 0], rotation: [0, 0, 0] }] } },
            { id: 'd', name: 'Later', type: 'collider', ...T, children: [], spawnOnStart: false, collider: { shapes: [{ type: 'box', width: 5, height: 5, depth: 5, offset: [0, 0, 0], rotation: [0, 0, 0] }] } },
        ] }))!;
        expect(fp.parts).toHaveLength(1);
        expect(templateFootprint({ id: 'x', name: 'Empty', type: 'node', children: [] })).toBeNull();
    });
});

describe('will it fit', () => {
    const fp = templateFootprint(capsuleTemplate())!;

    it('stands on a floor', () => {
        expect(spawnClearance(fp, at(0, 0, 0), world([floor()])).clear).toBe(true);
    });

    it('does not start half in the floor', () => {
        expect(spawnClearance(fp, at(0, -0.5, 0), world([floor()]))).toMatchObject({ clear: false, blockedBy: 'Floor', blockedById: 'Floor' });
    });

    it('is blocked by a wall it would stand in, and clear beside it', () => {
        const wall = box('Wall', [0, 1, 0.5], [4, 2, 0.2]);
        expect(spawnClearance(fp, at(0, 0, 0.5), world([floor(), wall]))).toMatchObject({ clear: false, blockedBy: 'Wall' });
        expect(spawnClearance(fp, at(0, 0, 0.3), world([floor(), wall])).clear).toBe(false);   // 0.1 m from the wall face, radius 0.27
        expect(spawnClearance(fp, at(0, 0, 0), world([floor(), wall])).clear).toBe(true);      // 0.4 m off
    });

    it('ignores what its layers do not collide with', () => {
        const glass = box('Glass', [0, 1, 0], [2, 2, 2], { layer: 1 << 5, mask: 1 << 5 });
        expect(spawnClearance(fp, at(0, 0, 0), world([floor(), glass])).clear).toBe(true);
    });

    it('turns with the spawn', () => {
        const longBox = {
            id: 'v', name: 'Van', type: 'collider', ...T, children: [],
            collider: { shapes: [{ type: 'box', width: 1, height: 1, depth: 4, offset: [0, 0.5, 0], rotation: [0, 0, 0] }] },
        };
        const fpVan = templateFootprint(longBox)!;
        const post = box('Post', [0, 0.5, 1.5], [0.2, 1, 0.2]);
        expect(spawnClearance(fpVan, at(0, 0, 0), world([floor(), post])).clear).toBe(false);
        expect(spawnClearance(fpVan, at(0, 0, 0, 90), world([floor(), post])).clear).toBe(true);
    });

    it('stands on a plane and not under one', () => {
        const ground = colliderObstacle('g', 'Ground', 1, -1, [{ type: 'plane', offset: [0, 0, 0], rotation: [0, 0, 0] }], [0, 0, 0], IDENTITY, [1, 1, 1])!;
        expect(spawnClearance(fp, at(3, 0, 3), world([ground])).clear).toBe(true);
        expect(spawnClearance(fp, at(3, -1, 3), world([ground]))).toMatchObject({ clear: false, blockedBy: 'Ground' });
    });

    it('stands on a cylinder pad, and is blocked inside a pillar', () => {
        const cyl = (name: string, center: number[], radius: number, height: number) =>
            colliderObstacle(name, name, 1, -1, [{ type: 'cylinder', radius, height, offset: [0, 0, 0], rotation: [0, 0, 0] }], center, IDENTITY, [1, 1, 1])!;
        expect(spawnClearance(fp, at(0, 0.2, 0), world([cyl('Pad', [0, 0.1, 0], 1, 0.2)])).clear).toBe(true);
        expect(spawnClearance(fp, at(0, 0, 0), world([floor(), cyl('Pillar', [0.4, 1, 0], 0.3, 2)])).clear).toBe(false);
        // Near the pillar's corner region but outside its round: a box test alone would call it blocked.
        expect(spawnClearance(fp, at(0.75, 0, 0.75), world([floor(), cyl('Pillar', [0, 1, 0], 0.5, 2)])).clear).toBe(true);
    });

    it('stands beside a convex ramp, and is blocked inside it', () => {
        // A wedge rising along +x, 2 m long, 1 m high at x = 1, 1 m wide.
        const v = [[-1, 0, -0.5], [1, 0, -0.5], [1, 1, -0.5], [-1, 0, 0.5], [1, 0, 0.5], [1, 1, 0.5]];
        const f = [[0, 1, 2], [3, 5, 4], [0, 3, 4, 1], [1, 4, 5, 2], [0, 2, 5, 3]];
        const ramp = colliderObstacle('r', 'Ramp', 1, -1, [{ type: 'convex', vertices: v, faces: f, offset: [0, 0, 0], rotation: [0, 0, 0] }], [0, 0, 0], IDENTITY, [1, 1, 1])!;
        expect(ramp.shapes[0].kind).toBe('convex');
        expect(spawnClearance(fp, at(0, 0, 2), world([floor(), ramp])).clear).toBe(true);
        expect(spawnClearance(fp, at(0.6, 0, 0), world([floor(), ramp]))).toMatchObject({ clear: false, blockedBy: 'Ramp' });
    });

    it('stands on flat or sloped ground and not inside a hill', () => {
        const ground = (h: (x: number, z: number) => number): SpawnHeightfield =>
            ({ name: 'Landscape', contains: (x, z) => Math.abs(x) < 50 && Math.abs(z) < 50, heightAt: h });
        expect(spawnClearance(fp, at(0, 0, 0), world([], [ground(() => 0)])).clear).toBe(true);
        // A 30 degree slope, the spawn on it: its foot ring dips 0.9 r tan 30 below the centre on the downhill side.
        const slope = Math.tan(Math.PI / 6);
        expect(spawnClearance(fp, at(0, 0, 0), world([], [ground((x) => x * slope)])).clear).toBe(true);
        // A hill rising through the capsule.
        expect(spawnClearance(fp, at(0, 0, 0), world([], [ground((x, z) => 0.6 - (x * x + z * z))]))).toMatchObject({ clear: false, blockedBy: 'Landscape', blockedById: null });
        // Outside the landscape: nothing there.
        expect(spawnClearance(fp, at(80, -5, 0), world([], [ground(() => 0)])).clear).toBe(true);
    });
});

describe("a scene's solids", () => {
    it("come from its Collider nodes, leaving out the spawn's own subtree, ghosts, triggers and editor nodes", () => {
        const scene = new Scene();
        scene.spawnRulesEnabled = false;
        const collider = (name: string, extra: any = {}) => ({ id: name, name, type: 'collider', ...T, children: [],
            collider: { shapes: [{ type: 'box', width: 1, height: 1, depth: 1, offset: [0, 0, 0], rotation: [0, 0, 0] }] }, ...extra });
        for (const json of [
            collider('Crate', { position: [2, 0, 0] }),
            collider('Ghost', { collider: { simulatePhysics: false, shapes: [{ type: 'box', width: 1, height: 1, depth: 1, offset: [0, 0, 0], rotation: [0, 0, 0] }] } }),
            collider('Dormant', { spawnOnStart: false }),
            collider('__debug__body_x'),
            { id: 'trig', name: 'Zone', type: 'trigger', ...T, children: [], sensor: { shapes: [{ type: 'box', width: 9, height: 9, depth: 9, offset: [0, 0, 0], rotation: [0, 0, 0] }] } },
            { id: 'spawn', name: 'Spawn', type: 'playerSpawn', ...T, children: [collider('Own')], playerSpawn: { templateId: null } },
        ]) parseNodeJson(scene.root, json);
        const spawn = scene.findNode('Spawn')!;
        const w = spawnWorldOf(scene, (n) => n === spawn);
        expect(w.obstacles.map(o => o.name)).toEqual(['Crate']);
        expect(w.obstacles[0].center[0]).toBeCloseTo(2);
    });
});
