import { describe, it, expect, beforeAll, afterEach } from 'vitest';
import { Node } from '../src/core/scene/nodes/node';
import { parseNodeJson } from '../src/core/scene/nodes/parseNodeJson';
import { JointNode } from '../src/core/scene/nodes/jointNode';
import { PhysicsSystem } from '../src/physics/physicsSystem';
import { installFeatures } from '../src/core/features/registry';
import joints from '../src/modules/joints/index';
import { TEST_PHYSICS } from './helpers/testPhysics';
import { LoopbackPort } from '../src/physics/worker/ports';
import { listenOwned, removeChannelListenersOwnedBy } from '../src/core/events/hub';
import { regenerateNodeIds } from '../src/core/scene/nodeJson';

// Joints as nodes: a Joint under a Collider joins that Collider's body to another's (connectedId) or to the world,
// on every backend (this suite runs again on Rapier and Jolt, vitest.config.ts PHYSICS_SUITES), inline and in the
// physics worker.

const IDENT = { rotation: [0, 0, 0], scale: [1, 1, 1] };
const box = (w: number, h: number, d: number) => ({ type: 'box', width: w, height: h, depth: d, offset: [0, 0, 0], rotation: [0, 0, 0] });

const collider = (name: string, position: number[], mass: number, children: unknown[] = [], extra: Record<string, unknown> = {}) => ({
    type: 'collider', name, id: name, position, ...IDENT, children,
    collider: { mass, linearDamping: 0, angularDamping: 0, shapes: [box(0.4, 0.4, 0.4)], ...extra },
});

const joint = (name: string, position: number[], settings: Record<string, unknown>, rotation = [0, 0, 0]) => ({
    type: 'joint', name, id: name, position, rotation, scale: [1, 1, 1], children: [], ...settings,
});

/** Started nodes in a running scene's physics (as vehicleNodes.test.ts builds them). */
function world(root: Node, worker = false): { p: PhysicsSystem; frame: (seconds: number) => void; nodes: Node[] } {
    const p = new PhysicsSystem({ gravity: [0, -9.81, 0], backend: TEST_PHYSICS });
    p.initialize();
    if (worker) p.setWorkerMode('on', () => new LoopbackPort());
    const nodes: Node[] = [];
    const walk = (n: Node) => { nodes.push(n); n.children.forEach(walk); };
    root.children.forEach(walk);
    const scene: any = { nodes, landscapes: [], tilemaps: [], activeCamera: null, physics: p, getNodeById: (id: string) => nodes.find(n => n.id === id) ?? null };
    (p as any)._scene = scene;
    for (const n of nodes) { (n as any)._hasStarted = true; (n as any)._scene = scene; }
    const frame = (seconds: number) => {
        for (let t = 0; t < seconds - 1e-9; t += 1 / 60) {
            p.update(1 / 60);
            root.updateTransforms();
            for (const n of nodes) if (n instanceof JointNode) n.update(1 / 60, 0);
            root.updateTransforms();
            p.endFrame(1 / 60);
        }
    };
    return { p, frame, nodes };
}

const find = (root: Node, name: string): Node => {
    let found: Node | null = null;
    const walk = (n: Node) => { if (n.name === name) found = n; n.children.forEach(walk); };
    walk(root);
    if (!found) throw new Error(`no ${name}`);
    return found;
};

describe(`a Joint node (${TEST_PHYSICS})`, () => {
    const made: PhysicsSystem[] = [];
    beforeAll(async () => {
        installFeatures([joints]);
        await new PhysicsSystem({ backend: TEST_PHYSICS }).load();
    });
    afterEach(() => { for (const p of made.splice(0)) p.dispose(); });

    function build(children: unknown[], worker = false) {
        const root = new Node('root');
        for (const c of children) parseNodeJson(root, c);
        const w = world(root, worker);
        made.push(w.p);
        return { root, ...w };
    }

    it('parses with its settings, and round-trips them', async () => {
        const root = new Node('root');
        parseNodeJson(root, collider('Door', [0, 1, 0], 10, [joint('Hinge', [0, 0, -0.2], {
            jointType: 'hinge', limited: true, minAngle: -10, maxAngle: 95, motorMode: 'position', motorTarget: 90, motorMaxForce: 300,
            breakForce: 5000, channel: 'doors', connectedId: 'Frame',
        })]));
        const j = find(root, 'Hinge') as JointNode;
        expect(j).toBeInstanceOf(JointNode);
        expect([j.jointType, j.limited, j.minAngle, j.maxAngle, j.motorMode, j.motorTarget, j.breakForce, j.channel, j.connectedId])
            .toEqual(['hinge', true, -10, 95, 'position', 90, 5000, 'doors', 'Frame']);
        const json = await j.serialize() as any;
        expect(json).toMatchObject({ type: 'joint', jointType: 'hinge', minAngle: -10, maxAngle: 95, motorTarget: 90, connectedId: 'Frame', channel: 'doors' });
        expect(j.eventChannel).toBe('doors');
    });

    it('keeps its connection pointing at the copy when a subtree is copied', () => {
        const json = { type: 'node', name: 'Rig', id: 'rig', position: [0, 0, 0], ...IDENT, children: [
            collider('A', [0, 1, 0], 1, [joint('J', [0, 0, 0], { connectedId: 'B' })]),
            collider('B', [0, 2, 0], 0),
        ] };
        const copy = structuredClone(json);
        regenerateNodeIds(copy, new Map());
        const a = copy.children[0], b = copy.children[1];
        expect(a.children[0].connectedId).toBe(b.id);
        expect(b.id).not.toBe('B');
    });

    it('holds a door on a hinge to the world and swings it with its motor', () => {
        const { root, frame } = build([collider('Door', [0, 1, 0.5], 10, [joint('Hinge', [0, 0, -0.5], {
            jointType: 'hinge', motorMode: 'position', motorTarget: 60, motorMaxForce: 500, motorFrequency: 2, motorDamping: 1,
        }, [0, 0, 90])])]);
        const door = find(root, 'Door'), hinge = find(root, 'Hinge') as JointNode;
        frame(2);
        expect(hinge.joint?.active).toBe(true);
        // Turned 60° about its vertical axis, held at its height.
        expect(hinge.angle).toBeCloseTo(60, -0.5);
        expect(door.worldPosition[1]).toBeCloseTo(1, 1);
        hinge.setMotorTarget(-30);
        frame(2);
        expect(hinge.angle).toBeCloseTo(-30, -0.5);
    });

    it('joins two bodies with a slider, held within its range', () => {
        const { root, frame } = build([
            collider('Base', [0, 3, 0], 0),
            collider('Car', [0, 2.5, 0], 2, [joint('Rail', [0, 0, 0], { jointType: 'slider', connectedId: 'Base', limited: true, minPosition: 0, maxPosition: 1 }, [0, 0, -90])]),
        ]);
        const car = find(root, 'Car'), rail = find(root, 'Rail') as JointNode;
        frame(2);
        // Down its rail (X points down) to the end of its range.
        expect(rail.displacement).toBeCloseTo(1, 1);
        expect(car.worldPosition[1]).toBeCloseTo(1.5, 1);
        expect(Math.abs(car.worldPosition[0])).toBeLessThan(0.02);
    });

    it('builds nothing in a scene that authors (spawn rules off)', () => {
        const { root, p, frame, nodes } = build([collider('Box', [0, 2, 0], 1, [joint('J', [0, 0, 0], { jointType: 'fixed' })])]);
        const scene = (nodes[0] as any)._scene;
        scene.spawnRulesEnabled = false;
        frame(0.5);
        expect((find(root, 'J') as JointNode).joint).toBeNull();
        expect(p.joints.size).toBe(0);
    });

    it('breaks once its load passes its threshold, and fires Break on its channel', () => {
        const heard: unknown[] = [];
        const owner = {};
        listenOwned(owner, 'ropes:Break', (e: any) => heard.push(e.args?.[0] ?? e));
        try {
            // Hung taut: its near end at the weight, its far end a metre above.
            const { root, frame } = build([collider('Weight', [0, 2, 0], 3, [joint('Rope', [0, 0, 0], { jointType: 'distance', minLength: 0, maxLength: 1, otherEnd: [0, 1, 0], breakForce: 60, channel: 'ropes' })])]);
            const weight = find(root, 'Weight'), rope = find(root, 'Rope') as JointNode;
            frame(1);
            expect(rope.broken).toBe(false);
            expect(rope.force).toBeGreaterThan(20);
            for (let i = 0; i < 30 && !rope.broken; i++) { (weight as any).ownBody.applyForce([0, -100, 0]); frame(1 / 60); }
            expect(rope.broken).toBe(true);
            expect(heard.length).toBe(1);
            frame(0.5);
            expect(weight.worldPosition[1]).toBeLessThan(1);
        } finally {
            removeChannelListenersOwnedBy(owner);
        }
    });

    it('is built again with the same frames after a world clear, and goes with its Collider', () => {
        const { root, p, frame } = build([collider('Box', [0, 2, 0], 1, [joint('J', [0, 0, 0], { jointType: 'fixed' })])]);
        const box = find(root, 'Box'), j = find(root, 'J') as JointNode;
        frame(0.5);
        expect(box.worldPosition[1]).toBeCloseTo(2, 2);
        p.clear();
        expect(p.joints.size).toBe(0);
        // The Collider builds its body again (a scene reset), and the joint holds it where it was first made.
        (box as any).wantsPhysicsBuild = true;
        frame(0.5);
        expect(j.joint?.active).toBe(true);
        expect(box.worldPosition[1]).toBeCloseTo(2, 1);
        j.onDespawn();
        expect(p.joints.size).toBe(0);
    });

    it('turns off and on, live', () => {
        const { root, frame } = build([collider('Box', [0, 2, 0], 1, [joint('J', [0, 0, 0], { jointType: 'fixed' })])]);
        const box = find(root, 'Box'), j = find(root, 'J') as JointNode;
        frame(0.5);
        j.enabled = false;
        frame(0.5);
        expect(box.worldPosition[1]).toBeLessThan(1.5);
    });

    it('steps the same in the physics worker', () => {
        const scene = () => [collider('Door', [0, 1, 0.5], 10, [joint('Hinge', [0, 0, -0.5], {
            jointType: 'hinge', motorMode: 'speed', motorTarget: 45, motorMaxForce: 200,
        }, [0, 0, 90])])];
        const inline = build(scene()), worker = build(scene(), true);
        inline.frame(1.5);
        worker.frame(1.5);
        const a = find(inline.root, 'Hinge') as JointNode, b = find(worker.root, 'Hinge') as JointNode;
        expect(b.joint?.active).toBe(true);
        expect(b.speed).toBeCloseTo(45, 0);
        expect(Math.abs(b.angle - a.angle)).toBeLessThan(5);
    });
});
