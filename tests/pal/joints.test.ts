import { describe, it, expect, beforeAll, afterEach } from 'vitest';
import { acquirePhysicsBackend, createPhysicsWorld, createWorldMirror, createWorldReplica } from '../../src/physics/pal/createWorld';
import type { BodyDesc, BodyHandle, JointAxis, JointDescV2, JointFrame, PhysicsBackendKind, ShapeDesc } from '../../src/physics/pal/types';
import type { PhysicsWorld } from '../../src/physics/pal/world';
import { JOINT_BROKEN, JOINT_ENABLED, JOINT_STATE_SIZE, JS_FLAGS, JS_FORCE, JS_POSITION, JS_VELOCITY } from '../../src/physics/pal/joint/jointState';

// The general joints (JointDescV2) on every backend: what each kind holds, its limits, springs, motors, friction and
// breaking, a joint to the world, and the readback — the same behaviour, written against the layer's interface only.

const BACKENDS: PhysicsBackendKind[] = ['cannon', 'rapier', 'jolt'];
const H = 1 / 60;
const G = -9.82;
const IDENTITY = [0, 0, 0, 1] as const;
/** The rotation turning +X onto +Y (a frame whose main axis is vertical). */
const X_TO_Y = [0, 0, Math.SQRT1_2, Math.SQRT1_2] as const;
/** The rotation turning +X onto −Y (a rail pointing down). */
const X_TO_DOWN = [0, 0, -Math.SQRT1_2, Math.SQRT1_2] as const;

const L: JointAxis = { mode: 'locked' };
const F: JointAxis = { mode: 'free' };
const frame = (position: [number, number, number], rotation: readonly [number, number, number, number] = IDENTITY): JointFrame => ({ position, rotation });

function body(world: PhysicsWorld, shape: ShapeDesc, position: [number, number, number], extra: Partial<BodyDesc> = {}): BodyHandle {
    return world.createBody({ position, rotation: IDENTITY, mass: 1, colliders: [{ shape }], ...extra });
}
function pose(world: PhysicsWorld, h: BodyHandle): number[] { const out = new Array(7).fill(0); world.getTransform(h, out); return out; }
function velocity(world: PhysicsWorld, h: BodyHandle): number[] { const out = new Array(6).fill(0); world.getVelocity(h, out); return out; }
function read(world: PhysicsWorld, j: ReturnType<PhysicsWorld['createJoint']>): number[] { const out = new Array(JOINT_STATE_SIZE).fill(0); world.readJoint(j, out); return out; }
function run(world: PhysicsWorld, steps: number, each?: (i: number) => void): void { for (let i = 0; i < steps; i++) { each?.(i); world.step(H); } }

/** A six-axis joint to the world at `at`, A's frame at its origin offset by `onA`. */
function sixDof(a: BodyHandle, axes: JointAxis[], at: [number, number, number], onA: [number, number, number], rotation: readonly [number, number, number, number] = IDENTITY, extra: Partial<JointDescV2> = {}): JointDescV2 {
    return { kind: 'sixDof', a, b: null, frameA: frame(onA, rotation), frameB: frame(at, rotation), axes, ...extra } as JointDescV2;
}

describe.each(BACKENDS)('general joints on %s', kind => {
    const made: PhysicsWorld[] = [];
    const make = (gravity = G) => { const w = createPhysicsWorld(kind, [0, gravity, 0]); made.push(w); return w; };
    afterEach(() => { for (const w of made.splice(0)) w.dispose(); });
    beforeAll(async () => { await acquirePhysicsBackend(kind); });

    it('says it makes them', () => {
        const caps = make().capabilities;
        expect(caps.jointKinds).toContain('sixDof');
        expect(caps.jointKinds).toContain('distance');
        expect(['native', 'estimated']).toContain(caps.jointForces);
    });

    describe('a hinge (only its twist free)', () => {
        it('swings a pendulum about its axis and reads its angle', () => {
            const w = make();
            const bob = body(w, { kind: 'sphere', radius: 0.1 }, [0, -1, 0]);
            w.setLinearVelocity(bob, 0, 0, 2);
            const j = w.createJoint(sixDof(bob, [L, L, L, F, L, L], [0, 0, 0], [0, 1, 0]));
            let widest = 0;
            run(w, 90, () => { widest = Math.max(widest, Math.abs(read(w, j)[JS_POSITION + 3])); });
            const p = pose(w, bob);
            // On its circle, in the plane across its axis (X) (cannon's solver lets a bob on a long lever stretch it a
            // few percent, as its own hinge does).
            expect(Math.abs(p[0])).toBeLessThan(0.01);
            expect(Math.abs(Math.hypot(p[1], p[2]) - 1)).toBeLessThan(0.04);
            // The angle read is the bob's turn about X (right-handed: +X turns −Y toward −Z).
            const state = read(w, j);
            expect(state[JS_POSITION + 3]).toBeCloseTo(Math.atan2(-p[2], -p[1]), 1);
            expect(state[JS_FLAGS] & JOINT_ENABLED).toBeTruthy();
            expect(widest).toBeGreaterThan(0.3);
        });

        it('holds its limits against a motor pushing past them', () => {
            const w = make(0);
            const door = body(w, { kind: 'box', halfExtents: [0.05, 1, 0.5] }, [0, 0, 0.5], { mass: 10 });
            const j = w.createJoint(sixDof(door, [L, L, L, { mode: 'limited', min: -0.3, max: 0.4 }, L, L], [0, 0, 0], [0, 0, -0.5], X_TO_Y));
            w.setJointMotor(j, 3, { mode: 'velocity', target: 3, maxForce: 200 });
            let most = -Infinity;
            run(w, 120, () => { most = Math.max(most, read(w, j)[JS_POSITION + 3]); });
            expect(most).toBeLessThan(0.45);
            expect(read(w, j)[JS_POSITION + 3]).toBeCloseTo(0.4, 1);
            w.setJointMotor(j, 3, { mode: 'velocity', target: -3, maxForce: 200 });
            run(w, 120);
            expect(read(w, j)[JS_POSITION + 3]).toBeCloseTo(-0.3, 1);
        });

        it('turns at a velocity motor\'s speed', () => {
            const w = make();
            const wheel = body(w, { kind: 'cylinder', radiusTop: 0.4, radiusBottom: 0.4, height: 0.2 }, [0, 2, 0], { mass: 5 });
            const j = w.createJoint(sixDof(wheel, [L, L, L, F, L, L], [0, 2, 0], [0, 0, 0], X_TO_Y));
            w.setJointMotor(j, 3, { mode: 'velocity', target: 3, maxForce: 100 });
            run(w, 120);
            expect(read(w, j)[JS_VELOCITY + 3]).toBeCloseTo(3, 1);
            expect(velocity(w, wheel)[4]).toBeCloseTo(3, 1);
        });

        it('turns to a position motor\'s angle', () => {
            const w = make();
            const arm = body(w, { kind: 'box', halfExtents: [0.5, 0.05, 0.05] }, [0.5, 1, 0], { mass: 2 });
            const j = w.createJoint(sixDof(arm, [L, L, L, F, L, L], [0, 1, 0], [-0.5, 0, 0], X_TO_Y));
            w.setJointMotor(j, 3, { mode: 'position', target: 1, frequency: 2, damping: 1, maxForce: 1000 });
            run(w, 180);
            expect(read(w, j)[JS_POSITION + 3]).toBeCloseTo(1, 1);
        });

        it('holds still on friction below it, turns past it', () => {
            const spinUnder = (friction: number) => {
                const w = make(0);
                const wheel = body(w, { kind: 'sphere', radius: 0.3 }, [0, 0, 0], { mass: 2 });
                const j = w.createJoint(sixDof(wheel, [L, L, L, { mode: 'free', friction }, L, L], [0, 0, 0], [0, 0, 0]));
                run(w, 60, () => w.applyTorque(wheel, [2, 0, 0]));
                return Math.abs(read(w, j)[JS_VELOCITY + 3]);
            };
            expect(spinUnder(5)).toBeLessThan(0.05);
            expect(spinUnder(0.5)).toBeGreaterThan(1);
        });
    });

    describe('a ball (turning free, or within a cone)', () => {
        it('keeps a swing within its cone and its twist within its range', () => {
            const w = make();
            const bob = body(w, { kind: 'box', halfExtents: [0.1, 0.3, 0.1] }, [0, -1, 0]);
            w.setLinearVelocity(bob, 5, 0, 3);
            w.setAngularVelocity(bob, 0, 8, 0);
            const cone: JointAxis = { mode: 'limited', min: -0.4, max: 0.4 };
            const j = w.createJoint(sixDof(bob, [L, L, L, { mode: 'limited', min: -0.3, max: 0.3 }, cone, cone], [0, 0, 0], [0, 1, 0], X_TO_DOWN));
            let widest = 0, twist = 0;
            run(w, 120, () => {
                const s = read(w, j);
                widest = Math.max(widest, Math.hypot(s[JS_POSITION + 4], s[JS_POSITION + 5]));
                twist = Math.max(twist, Math.abs(s[JS_POSITION + 3]));
            });
            // Rapier bounds each turning axis on its own coordinate (a box of swing, and a twist that is its rotation's X
            // part: capabilities.coneLimit 'approximate'), so a swing at its corner leaves the twist looser there.
            const native = w.capabilities.coneLimit === 'native';
            expect(widest).toBeLessThan(native ? 0.5 : 0.7);
            expect(twist).toBeLessThan(native ? 0.4 : 0.75);
        });

        it('joins two moving bodies, fixed', () => {
            const w = make();
            const a = body(w, { kind: 'box', halfExtents: [0.2, 0.2, 0.2] }, [0, 3, 0]);
            const b = body(w, { kind: 'box', halfExtents: [0.2, 0.2, 0.2] }, [0.6, 3, 0], { mass: 3 });
            w.setAngularVelocity(b, 0, 0, 2);
            const j = w.createJoint({ kind: 'sixDof', a, b, frameA: frame([0.3, 0, 0]), frameB: frame([-0.3, 0, 0]), axes: [L, L, L, L, L, L] });
            run(w, 60);
            const s = read(w, j);
            for (let i = 0; i < 6; i++) expect(Math.abs(s[JS_POSITION + i]), `axis ${i}`).toBeLessThan(0.02);
            // Falling together.
            expect(pose(w, a)[1]).toBeLessThan(2);
        });
    });

    describe('a slider (only its X free)', () => {
        it('slides down its rail to its limit', () => {
            const w = make();
            const car = body(w, { kind: 'box', halfExtents: [0.2, 0.2, 0.2] }, [0, 2, 0]);
            w.setAngularVelocity(car, 0, 0, 0);
            const j = w.createJoint(sixDof(car, [{ mode: 'limited', min: -0.2, max: 1 }, L, L, L, L, L], [0, 2, 0], [0, 0, 0], X_TO_DOWN));
            run(w, 90);
            const p = pose(w, car);
            expect(p[1]).toBeCloseTo(1, 1);
            expect(Math.abs(p[0]) + Math.abs(p[2])).toBeLessThan(0.01);
            expect(read(w, j)[JS_POSITION]).toBeCloseTo(1, 1);
        });

        it('rests past a soft limit by its spring', () => {
            const w = make();
            const car = body(w, { kind: 'sphere', radius: 0.1 }, [0, 2, 0]);
            const j = w.createJoint(sixDof(car, [{ mode: 'limited', min: 0, max: 0.5, spring: { frequency: 2, damping: 1 } }, L, L, L, L, L], [0, 2, 0], [0, 0, 0], X_TO_DOWN));
            run(w, 240);
            // Past the bound by g / ω².
            const sag = 9.82 / (2 * Math.PI * 2) ** 2;
            expect(read(w, j)[JS_POSITION]).toBeCloseTo(0.5 + sag, 1);
        });

        it('oscillates on a position motor\'s spring at its frequency', () => {
            const w = make(0);
            const car = body(w, { kind: 'sphere', radius: 0.1 }, [0, 0, 0]);
            const j = w.createJoint(sixDof(car, [F, L, L, L, L, L], [0, 0, 0], [0, 0, 0]));
            w.setJointMotor(j, 0, { mode: 'position', target: 0, frequency: 1, damping: 0, mass: 1, maxForce: 1e6 });
            w.setTransform(car, [0.2, 0, 0], null);
            const crossings: number[] = [];
            let was = read(w, j)[JS_POSITION];
            run(w, 200, i => {
                const x = read(w, j)[JS_POSITION];
                if (was > 0 && x <= 0) crossings.push(i * H);
                was = x;
            });
            expect(crossings.length).toBeGreaterThanOrEqual(3);
            const period = (crossings[crossings.length - 1] - crossings[0]) / (crossings.length - 1);
            expect(period).toBeGreaterThan(0.93);
            expect(period).toBeLessThan(1.07);
        });
    });

    describe('a distance joint', () => {
        it('keeps a rope taut, never longer', () => {
            const w = make();
            const bob = body(w, { kind: 'sphere', radius: 0.1 }, [0.5, 3, 0]);
            const j = w.createJoint({ kind: 'distance', a: bob, b: null, anchorA: [0, 0, 0], anchorB: [0, 3, 0], min: 0, max: 1 });
            let longest = 0;
            run(w, 120, () => { longest = Math.max(longest, read(w, j)[JS_POSITION]); });
            expect(longest).toBeLessThan(1.03);
            expect(read(w, j)[JS_POSITION]).toBeCloseTo(1, 1);
        });

        it('holds a rod at its length', () => {
            const w = make();
            const bob = body(w, { kind: 'sphere', radius: 0.1 }, [0, 3.5, 0]);
            const j = w.createJoint({ kind: 'distance', a: bob, b: null, anchorA: [0, 0, 0], anchorB: [0, 3, 0], min: 0.5, max: 0.5 });
            w.setLinearVelocity(bob, 2, 0, 0);
            run(w, 120);
            expect(read(w, j)[JS_POSITION]).toBeCloseTo(0.5, 1);
        });
    });

    describe('a wheel (twist free, steered swing, sprung slide)', () => {
        it('steers to its held offset and spins freely', () => {
            const w = make(0);
            const wheel = body(w, { kind: 'sphere', radius: 0.3 }, [0, 1, 0]);
            const j = w.createJoint(sixDof(wheel, [L, L, L, F, { mode: 'locked', offset: 0 }, L], [0, 1, 0], [0, 0, 0]));
            w.setJointMotor(j, 3, { mode: 'velocity', target: 5, maxForce: 50 });
            run(w, 30);
            w.setJointOffset(j, 4, 0.4);
            run(w, 60);
            const s = read(w, j);
            expect(s[JS_POSITION + 4]).toBeCloseTo(0.4, 1);
            expect(s[JS_VELOCITY + 3]).toBeCloseTo(5, 0);
        });
    });

    describe('breaking', () => {
        it('lets go once its load passes the threshold, once', () => {
            const w = make();
            const bob = body(w, { kind: 'sphere', radius: 0.1 }, [0, 2, 0], { mass: 2 });
            const j = w.createJoint(sixDof(bob, [L, L, L, F, F, F], [0, 3, 0], [0, 1, 0], IDENTITY, { breakForce: 40 }));
            run(w, 60);
            expect(read(w, j)[JS_FLAGS] & JOINT_BROKEN).toBe(0);
            // Its weight, ~19.6 N, read as its load.
            expect(read(w, j)[JS_FORCE]).toBeGreaterThan(15);
            expect(read(w, j)[JS_FORCE]).toBeLessThan(25);
            run(w, 30, () => w.applyForce(bob, [0, -60, 0]));
            expect(read(w, j)[JS_FLAGS] & JOINT_BROKEN).toBeTruthy();
            run(w, 30);
            expect(pose(w, bob)[1]).toBeLessThan(1.5);
        });
    });

    describe('to the world, and its life', () => {
        it('holds a body where it was put, off and on', () => {
            const w = make();
            const box = body(w, { kind: 'box', halfExtents: [0.3, 0.3, 0.3] }, [0, 5, 0]);
            const j = w.createJoint(sixDof(box, [L, L, L, L, L, L], [0, 5, 0], [0, 0, 0]));
            run(w, 60);
            expect(pose(w, box)[1]).toBeCloseTo(5, 2);
            w.setJointEnabled(j, false);
            run(w, 30);
            expect(pose(w, box)[1]).toBeLessThan(4.5);
            expect(read(w, j)[JS_FLAGS] & JOINT_ENABLED).toBe(0);
        });

        it('goes with either of its bodies, and with clear', () => {
            const w = make();
            const a = body(w, { kind: 'sphere', radius: 0.1 }, [0, 1, 0]), b = body(w, { kind: 'sphere', radius: 0.1 }, [0, 2, 0], { mass: 0 });
            const j = w.createJoint({ kind: 'sixDof', a, b, frameA: frame([0, 0.5, 0]), frameB: frame([0, -0.5, 0]), axes: [L, L, L, F, F, F] });
            run(w, 10);
            w.destroyBody(a);
            expect(() => w.readJoint(j, new Array(JOINT_STATE_SIZE))).toThrow();
            const c = body(w, { kind: 'sphere', radius: 0.1 }, [0, 1, 0]);
            const k = w.createJoint({ kind: 'distance', a: c, b: null, anchorA: [0, 0, 0], anchorB: [0, 2, 0], min: 0, max: 1 });
            w.clear();
            expect(() => w.readJoint(k, new Array(JOINT_STATE_SIZE))).toThrow();
        });

        it('keeps the original joints as they were (v1 alongside)', () => {
            const w = make();
            const anchor = body(w, { kind: 'sphere', radius: 0.05 }, [0, 5, 0], { mass: 0 });
            const bob = body(w, { kind: 'sphere', radius: 0.1 }, [0, 4, 0]);
            w.createJoint({ kind: 'ball', a: anchor, b: bob, anchorA: [0, -0.5, 0], anchorB: [0, 0.5, 0] });
            const other = body(w, { kind: 'sphere', radius: 0.1 }, [2, 4, 0]);
            w.createJoint({ kind: 'distance', a: other, b: null, anchorA: [0, 0, 0], anchorB: [2, 5, 0], min: 0, max: 1 });
            run(w, 60);
            expect(Math.hypot(...pose(w, bob).slice(0, 3).map((x, i) => x - [0, 4.5, 0][i]))).toBeCloseTo(0.5, 2);
        });
    });

    describe('a copy for the physics worker', () => {
        function scene(w: PhysicsWorld) {
            const ground = body(w, { kind: 'box', halfExtents: [20, 0.5, 20] }, [0, -0.5, 0], { mass: 0 });
            const pendulum = body(w, { kind: 'sphere', radius: 0.1 }, [0, 2, 0]);
            const hinge = w.createJoint(sixDof(pendulum, [L, L, L, { mode: 'limited', min: -0.8, max: 0.8 }, L, L], [0, 3, 0], [0, 1, 0]));
            const slider = body(w, { kind: 'box', halfExtents: [0.2, 0.2, 0.2] }, [3, 3, 0]);
            const rail = w.createJoint(sixDof(slider, [{ mode: 'limited', min: 0, max: 1.5, spring: { frequency: 3, damping: 0.5 } }, L, L, L, L, L], [3, 3, 0], [0, 0, 0], X_TO_DOWN));
            const wheel = body(w, { kind: 'sphere', radius: 0.3 }, [-3, 2, 0], { mass: 4 });
            const axle = w.createJoint(sixDof(wheel, [L, L, L, F, { mode: 'locked', offset: 0 }, L], [-3, 2, 0], [0, 0, 0], IDENTITY, { report: true }));
            const rope = body(w, { kind: 'sphere', radius: 0.1 }, [6, 2, 0]);
            w.createJoint({ kind: 'distance', a: rope, b: pendulum, anchorA: [0, 0, 0], anchorB: [0, 0, 0], min: 0, max: 6.5 });
            const weak = body(w, { kind: 'sphere', radius: 0.1 }, [-6, 3, 0], { mass: 3 });
            const breaker = w.createJoint(sixDof(weak, [L, L, L, F, F, F], [-6, 4, 0], [0, 1, 0], IDENTITY, { breakForce: 45 }));
            return { ground, pendulum, slider, wheel, rope, weak, hinge, rail, axle, breaker };
        }

        it('steps as the world itself would, breaks and all', () => {
            if (!make().capabilities.threadable) return;
            const inline = make(), original = make();
            const a = scene(inline), b = scene(original);
            const mirror = createWorldMirror(original), replica = createWorldReplica(kind);
            made.push(replica.world);
            for (let frame = 0; frame < 150; frame++) {
                for (const [w, s] of [[inline, a], [original, b]] as const) {
                    if (frame === 10) w.setLinearVelocity(s.pendulum, 0, 0, 4);
                    if (frame === 20) w.setJointMotor(s.axle, 3, { mode: 'velocity', target: 6, maxForce: 40 });
                    if (frame === 50) w.setJointOffset(s.axle, 4, -0.3);
                    if (frame === 60) w.setJointEnabled(s.rail, false);
                    if (frame === 90) w.setJointEnabled(s.rail, true);
                    if (frame >= 70 && frame < 100) w.applyForce(s.weak, [0, -60, 0]);
                }
                inline.step(H);
                const diff = mirror.diff();
                replica.receive(structuredClone(diff.changes));
                replica.world.gravity = original.gravity;
                replica.world.time = original.time;
                replica.world.step(H);
                const rows = replica.report(bytes => new ArrayBuffer(bytes));
                mirror.apply(structuredClone({ ...rows, events: new Int32Array(0), time: replica.world.time, joints: replica.reportJoints?.() }), () => {});
            }
            const dp = inline.capabilities.precision === 32 ? 4 : 9;
            for (const key of ['pendulum', 'slider', 'wheel', 'rope', 'weak'] as const) {
                const p = pose(original, b[key]), q = pose(inline, a[key]);
                for (let i = 0; i < 7; i++) expect(p[i], `${key} pose[${i}]`).toBeCloseTo(q[i], dp);
            }
            // The break came back from the copy, as inline found it.
            expect(read(inline, a.breaker)[JS_FLAGS] & JOINT_BROKEN).toBeTruthy();
            expect(read(original, b.breaker)[JS_FLAGS] & JOINT_BROKEN).toBeTruthy();
            // A measured joint's load came back too.
            expect(read(original, b.axle)[JS_FORCE]).toBeCloseTo(read(inline, a.axle)[JS_FORCE], 1);
            expect(read(original, b.axle)[JS_POSITION + 4]).toBeCloseTo(-0.3, 1);
        });
    });
});

describe('general joints feel the same on every backend', () => {
    beforeAll(async () => { for (const k of BACKENDS) await acquirePhysicsBackend(k); });

    it('a motorised door, a sprung slider and a limited pendulum agree', () => {
        const results = BACKENDS.map(kind => {
            const w = createPhysicsWorld(kind, [0, G, 0]);
            try {
                const door = body(w, { kind: 'box', halfExtents: [0.05, 1, 0.5] }, [0, 1, 0.5], { mass: 20 });
                const hinge = w.createJoint(sixDof(door, [L, L, L, { mode: 'limited', min: -1.5, max: 1.5 }, L, L], [0, 1, 0], [0, 0, -0.5], X_TO_Y));
                w.setJointMotor(hinge, 3, { mode: 'position', target: 1, frequency: 1, damping: 0.7, maxForce: 500 });
                const car = body(w, { kind: 'sphere', radius: 0.1 }, [3, 2, 0], { mass: 2 });
                const rail = w.createJoint(sixDof(car, [{ mode: 'limited', min: 0, max: 0.3, spring: { frequency: 2, damping: 0.5 } }, L, L, L, L, L], [3, 2, 0], [0, 0, 0], X_TO_DOWN));
                const bob = body(w, { kind: 'sphere', radius: 0.1 }, [-3, 1, 0]);
                w.setLinearVelocity(bob, 0, 0, 2);
                const swing = w.createJoint(sixDof(bob, [L, L, L, { mode: 'limited', min: -1, max: 1 }, L, L], [-3, 2, 0], [0, 1, 0]));
                // The pendulum's swing: acos(1 − v²/2gL), 0.65 rad, inside its limits.
                let amplitude = 0;
                run(w, 120, () => { amplitude = Math.max(amplitude, Math.abs(read(w, swing)[JS_POSITION + 3])); });
                return [read(w, hinge)[JS_POSITION + 3], read(w, rail)[JS_POSITION], amplitude];
            } finally { w.dispose(); }
        });
        for (let k = 1; k < results.length; k++) {
            expect(Math.abs(results[k][0] - results[0][0]), `door ${BACKENDS[k]}`).toBeLessThan(0.06);
            expect(Math.abs(results[k][1] - results[0][1]), `slider ${BACKENDS[k]}`).toBeLessThan(0.03);
            expect(Math.abs(results[k][2] - results[0][2]), `pendulum ${BACKENDS[k]}`).toBeLessThan(0.06);
        }
    });
});
