import { describe, it, expect, beforeAll, afterEach } from 'vitest';
import { Node } from '../src/core/scene/nodes/node';
import { parseNodeJson } from '../src/core/scene/nodes/parseNodeJson';
import { VehicleNode } from '../src/core/scene/nodes/vehicleNode';
import { PhysicsSystem } from '../src/physics/physicsSystem';
import { installFeatures } from '../src/core/features/registry';
import vehicles from '../src/modules/vehicles/index';
import { TEST_PHYSICS } from './helpers/testPhysics';
import { LoopbackPort } from '../src/physics/worker/ports';

// Vehicles on PHYSICAL wheels (VehicleNode.wheelMode 'physical'): each wheel a body on a joint to the chassis, driven
// by the same engine, gearbox, brakes and steering as the virtual wheels, on every backend (this suite runs again on
// Rapier and Jolt, vitest.config.ts PHYSICS_SUITES), inline and in the physics worker.

const IDENT = { rotation: [0, 0, 0], scale: [1, 1, 1] };
const box = (w: number, h: number, d: number) => ({ type: 'box', width: w, height: h, depth: d, offset: [0, 0, 0], rotation: [0, 0, 0] });

/** Ground, flat or (degrees about X) tilted so +Z climbs. */
const floor = (slope = 0, friction = 1) => ({
    type: 'collider', name: 'Floor', id: 'floor', position: [0, -0.5, 0], rotation: [-slope, 0, 0], scale: [1, 1, 1], children: [],
    collider: { mass: 0, friction, shapes: [box(400, 1, 2000)] },
});

const wheel = (name: string, x: number, z: number, front: boolean) => ({
    type: 'wheel', name, id: name, position: [x, -0.5, z], ...IDENT,
    radius: 0.35, width: 0.25, suspensionLength: 0.5, suspensionTravel: 0.3, mass: 20,
    steerAngle: front ? 30 : 0, driven: !front, handBrakeTorque: front ? 0 : 4000,
    children: [],
});

const car = (y = 1.2, rotation = [0, 0, 0]) => ({
    type: 'collider', name: 'Car', id: 'car', position: [0, y, 0], rotation, scale: [1, 1, 1],
    collider: { mass: 1200, linearDamping: 0, angularDamping: 0, shapes: [box(1.8, 0.6, 4)] },
    children: [{
        type: 'vehicle', name: 'Vehicle', id: 'vehicle', position: [0, 0, 0], ...IDENT, maxTorque: 500, drivetrain: 'engine', wheelMode: 'physical',
        children: [wheel('FL', 0.8, 1.3, true), wheel('FR', -0.8, 1.3, true), wheel('RL', 0.8, -1.3, false), wheel('RR', -0.8, -1.3, false)],
    }],
});

function world(root: Node, worker = false): { p: PhysicsSystem; frame: (seconds: number) => void } {
    const p = new PhysicsSystem({ gravity: [0, -9.81, 0], backend: TEST_PHYSICS });
    p.initialize();
    if (worker) p.setWorkerMode('on', () => new LoopbackPort());
    const nodes: Node[] = [];
    const walk = (n: Node) => { nodes.push(n); n.children.forEach(walk); };
    root.children.forEach(walk);
    const scene: any = { nodes, landscapes: [], tilemaps: [], activeCamera: null, physics: p };
    (p as any)._scene = scene;
    for (const n of nodes) { (n as any)._hasStarted = true; (n as any)._scene = scene; }
    const frame = (seconds: number) => {
        for (let t = 0; t < seconds - 1e-9; t += 1 / 60) {
            p.update(1 / 60);
            root.updateTransforms();
            for (const n of nodes) if (n instanceof VehicleNode) n.update(1 / 60, 0);
            root.updateTransforms();
            p.endFrame(1 / 60);
        }
    };
    return { p, frame };
}

describe(`a Vehicle on physical wheels (${TEST_PHYSICS})`, () => {
    const made: PhysicsSystem[] = [];
    beforeAll(async () => {
        installFeatures([vehicles]);
        await new PhysicsSystem({ backend: TEST_PHYSICS }).load();
    });
    afterEach(() => { for (const p of made.splice(0)) p.dispose(); });

    function build(options: { worker?: boolean; slope?: number; carY?: number; carRotation?: number[] } = {}) {
        const root = new Node('root');
        parseNodeJson(root, floor(options.slope ?? 0));
        parseNodeJson(root, car(options.carY, options.carRotation));
        const chassis = root.getChildByName('Car')[0];
        const vehicle = chassis.getChildByName('Vehicle')[0] as VehicleNode;
        const w = world(root, options.worker);
        made.push(w.p);
        return { root, vehicle, chassis, ...w };
    }

    it('reads its wheel mode and saves it', async () => {
        const { vehicle } = build();
        expect(vehicle.wheelMode).toBe('physical');
        expect(((await vehicle.serialize()) as any).wheelMode).toBe('physical');
        expect(vehicle.wheels[0].mass).toBe(20);
    });

    it('makes a body and a joint per wheel, owned by its Wheel node, that never touch the chassis', () => {
        const { vehicle, p, frame } = build();
        frame(0.5);
        const v = vehicle.vehicle!;
        expect(v.active).toBe(true);
        expect(v.wheelBodies).toHaveLength(4);
        expect(v.wheelJoints.every(j => j.active)).toBe(true);
        expect(v.wheelBodies.map(b => b.owner)).toEqual(vehicle.wheels);
        expect(p.joints.size).toBe(4);
    });

    it('settles on its springs near the height its virtual wheels hold it at', () => {
        const physical = build();
        physical.frame(3);
        const v = physical.vehicle.vehicle!;
        for (let i = 0; i < 4; i++) expect(v.wheel(i).grounded, `wheel ${i}`).toBe(true);
        // Its centre: the floor, a wheel's radius, the wheel below the chassis, its spring's sag (g / ω²), the travel.
        const y = physical.chassis.worldPosition[1];
        const sag = 9.81 / (2 * Math.PI * 1.5) ** 2;
        expect(y).toBeGreaterThan(0.35 + 0.5 - 0.3 + 0.0);
        expect(y).toBeLessThan(0.35 + 0.5 + sag + 0.1);
        // At rest: no bounce left.
        const before = y;
        physical.frame(0.5);
        expect(Math.abs(physical.chassis.worldPosition[1] - before)).toBeLessThan(0.01);
    });

    it('drives, shifts up, and turns right when steered right', () => {
        const { vehicle, chassis, frame } = build();
        frame(1.5);
        const z0 = chassis.worldPosition[2];
        vehicle.throttle = 1;
        frame(5);
        expect(vehicle.speed).toBeGreaterThan(8);
        expect(vehicle.gear).toBeGreaterThan(1);
        expect(chassis.worldPosition[2] - z0).toBeGreaterThan(15);
        // The wheel nodes spin and steer with their bodies.
        expect(Math.abs(vehicle.vehicle!.wheel(2).angularVelocity)).toBeGreaterThan(10);
        const x0 = chassis.worldPosition[0];
        vehicle.throttle = 0.4;
        vehicle.steer = 1;
        frame(1.5);
        expect(vehicle.vehicle!.wheel(0).steerAngle).toBeLessThan(-0.3);
        // Its right is -X.
        expect(chassis.worldPosition[0]).toBeLessThan(x0 - 0.5);
    });

    it('brakes to a stop, then reverses', () => {
        const { vehicle, frame } = build();
        frame(1.5);
        vehicle.throttle = 1;
        frame(3);
        const fast = vehicle.speed;
        expect(fast).toBeGreaterThan(5);
        vehicle.throttle = 0;
        vehicle.brake = 1;
        frame(3);
        expect(Math.abs(vehicle.speed)).toBeLessThan(0.5);
        vehicle.brake = 0;
        vehicle.throttle = -1;
        frame(3);
        expect(vehicle.speed).toBeLessThan(-1);
        expect(vehicle.reversing).toBe(true);
    });

    it('stays steady on its wheels at speed', () => {
        const { vehicle, chassis, frame } = build();
        vehicle.maxTorque = 700;
        vehicle.rebuild();
        frame(1.5);
        vehicle.throttle = 1;
        let lowest = Infinity, highest = -Infinity;
        for (let i = 0; i < 7 * 60; i++) {
            frame(1 / 60);
            if (i > 60) { const y = chassis.worldPosition[1]; lowest = Math.min(lowest, y); highest = Math.max(highest, y); }
        }
        expect(vehicle.speed).toBeGreaterThan(20);
        expect(Number.isFinite(chassis.worldPosition[2])).toBe(true);
        // No bounce or hop at speed: the chassis rides within a few centimetres.
        expect(highest - lowest).toBeLessThan(0.08);
        const v = vehicle.vehicle!;
        for (let i = 0; i < 4; i++) expect(v.wheel(i).grounded, `wheel ${i}`).toBe(true);
        // Still straight, on its line.
        expect(Math.abs(chassis.worldPosition[0])).toBeLessThan(1);
    });

    it('holds on a slope on its hand brake', () => {
        const { vehicle, chassis, frame } = build({ slope: 10, carY: 1.2 });
        vehicle.handBrake = 1;
        frame(2);
        const z0 = chassis.worldPosition[2];
        frame(2);
        expect(Math.abs(chassis.worldPosition[2] - z0)).toBeLessThan(0.15);
    });

    it('drives the same with the physics worker stepping it', () => {
        const inline = build(), worker = build({ worker: true });
        for (const s of [inline, worker]) { s.frame(1.5); s.vehicle.throttle = 0.6; s.frame(3); }
        expect(worker.p.executor).toBe('worker');
        expect(worker.vehicle.speed).toBeGreaterThan(4);
        expect(Math.abs(worker.vehicle.speed - inline.vehicle.speed)).toBeLessThan(1);
        expect(worker.vehicle.vehicle!.wheel(2).grounded).toBe(true);
    });

    it('takes its wheel bodies with it when it goes, and makes them again after a world clear', () => {
        const { vehicle, p, frame, chassis } = build();
        frame(0.5);
        const wheels = vehicle.vehicle!.wheelBodies.slice();
        vehicle.onDespawn();
        expect(p.vehicles.size).toBe(0);
        expect(p.joints.size).toBe(0);
        expect(wheels.every(b => !p.hasBody(b))).toBe(true);
        p.clear();
        (chassis as any).wantsPhysicsBuild = true;
        frame(0.5);
        expect(vehicle.vehicle?.active).toBe(true);
        expect(vehicle.vehicle!.wheelBodies.every(b => p.hasBody(b))).toBe(true);
    });
});
