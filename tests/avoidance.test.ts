import { describe, it, expect } from 'vitest';
import { avoidanceReach, clearOfCircle, clearOfMovingCircle, isWallAhead, steerClear, STEER_CLEAR_DEFAULTS } from '../src/core/control/avoidance';
import { predictLocomotionPath } from '../src/animation/motion/trajectory';
import { createLocomotionState, locomotionTuning } from '../src/core/control/locomotion';
import { setMoveWorld, createIntent } from '../src/core/control/intent';
import type { LocomotionSense } from '../src/core/control/locomotion';

// Steering clear: the wanted way when it is clear, else the nearest clear way either side, slowing only when nothing
// within the turn limit is. The probes here are plain geometry (a wall along a line, a post as a circle).

const deg = (x: number, z: number) => Math.atan2(x, z) * 180 / Math.PI;

/** A wall along z = `at` (facing -Z): how far a ray from the origin gets before it. */
const wallAhead = (at: number) => (dx: number, dz: number) => (dz > 1e-9 ? at / dz : Infinity);

describe('steerClear', () => {
    it('keeps a clear way as it is', () => {
        const out = steerClear(0, 1, () => Infinity);
        expect(out).toEqual({ x: 0, z: 1, scale: 1, side: 0 });
    });

    it('passes a post on the side it leans to, and keeps to that side', () => {
        // A post a little to the right of straight ahead (x -0.2, 1 m on): the left is the open side.
        const post = (dx: number, dz: number) => clearOfCircle(0, 0, dx, dz, 0.3, -0.2, 1, 0.15);
        const out = steerClear(0, 1, post);
        expect(out.side).toBe(1);
        expect(deg(out.x, out.z)).toBeGreaterThan(0);
        expect(out.scale).toBeGreaterThan(0.85);
        // Dead ahead, the side it took last is tried first.
        const centred = (dx: number, dz: number) => clearOfCircle(0, 0, dx, dz, 0.3, 0, 1, 0.15);
        expect(steerClear(0, 1, centred, STEER_CLEAR_DEFAULTS, -1).side).toBe(-1);
        expect(steerClear(0, 1, centred, STEER_CLEAR_DEFAULTS, 1).side).toBe(1);
    });

    it('walks along a wall met at a slant', () => {
        // Going 30 degrees left of a wall 0.8 m ahead: the clear way is along it.
        const a = 30 * Math.PI / 180;
        const out = steerClear(Math.sin(a), Math.cos(a), wallAhead(0.8));
        expect(out.side).toBe(1);
        expect(deg(out.x, out.z)).toBeGreaterThanOrEqual(45);
        // At the speed of its part along the wanted way.
        expect(out.scale).toBeCloseTo(Math.cos((deg(out.x, out.z) - 30) * Math.PI / 180), 6);
    });

    it('slows to a stop before a wall met head on, never turning past its limit', () => {
        const out = steerClear(0, 1, wallAhead(0.3));
        expect(Math.abs(deg(out.x, out.z))).toBeLessThanOrEqual(STEER_CLEAR_DEFAULTS.turnLimit + 1e-6);
        expect(out.scale).toBeLessThan(0.5);
        expect(steerClear(0, 1, wallAhead(0.1)).scale).toBeLessThan(0.05);
    });
});

describe('clearOfCircle', () => {
    it('measures to the touch, and is clear past the side', () => {
        expect(clearOfCircle(0, 0, 0, 1, 0.3, 0, 2, 0.2)).toBeCloseTo(1.5, 6);
        expect(clearOfCircle(0, 0, 0, 1, 0.3, 0.6, 2, 0.2)).toBe(Infinity);
        expect(clearOfCircle(0, 0, 0, 1, 0.3, 0, -2, 0.2)).toBe(Infinity);
    });
});

describe('looking ahead', () => {
    it('wants more clear way the faster it goes, so a run starts round a post metres out', () => {
        expect(avoidanceReach(1.2, 1.2, 0.8)).toBe(1.2);
        expect(avoidanceReach(4.5, 1.2, 0.8)).toBeCloseTo(3.6, 6);
        // No look-ahead: the reach alone, at any speed.
        expect(avoidanceReach(6, 1.2, 0)).toBe(1.2);
    });

    it('meets a moving person where they will be, not where they stand', () => {
        // Someone 3 m ahead and a metre to the right, walking across at 1.2 m/s: standing there they are no obstacle to a
        // run straight on (4 m/s), but walking on they step into its way as it gets there.
        const p = { x: -1, z: 3, r: 0.45, vx: 1.2, vz: 0 };
        expect(clearOfCircle(0, 0, 0, 1, 0.3, p.x, p.z, p.r)).toBe(Infinity);
        const met = clearOfMovingCircle(0, 0, 0, 1, 4, 0.3, p);
        expect(met).toBeGreaterThan(1.5);
        expect(met).toBeLessThan(3);
        // Already past the way by the time it gets there: clear.
        expect(clearOfMovingCircle(0, 0, 0, 1, 4, 0.3, { ...p, x: 0.2 })).toBe(Infinity);
        // Half a second along the path, they have walked on half a second more.
        expect(clearOfMovingCircle(0, 0, 0, 1, 4, 0.3, p, 0.5)).not.toBe(met);
    });

    it('is blocked by someone crossing close in front, not by one walking off ahead, and meets one coming sooner', () => {
        // A metre in front, crossing: still in the way when it gets there at a walk.
        const ahead = { x: 0, z: 1, r: 0.45, vx: 1.5, vz: 0 };
        expect(clearOfMovingCircle(0, 0, 0, 1, 1.35, 0.3, ahead)).toBeLessThan(1);
        // Walking away ahead faster than it goes: never caught up with.
        expect(clearOfMovingCircle(0, 0, 0, 1, 1.35, 0.3, { x: 0, z: 2, r: 0.45, vx: 0, vz: 2 })).toBe(Infinity);
        // Coming straight at it: met sooner than where they stand.
        expect(clearOfMovingCircle(0, 0, 0, 1, 1.35, 0.3, { x: 0, z: 4, r: 0.45, vx: 0, vz: -1.35 })).toBeCloseTo((4 - 0.75) / 2, 6);
        // Standing still, as to where they are now.
        expect(clearOfMovingCircle(0, 0, 0, 1, 0, 0.3, { x: 0, z: 2, r: 0.45, vx: 0, vz: 0 })).toBeCloseTo(1.25, 6);
    });

    it('passes a thin post that three rays a body wide would miss', () => {
        // A post 0.12 m wide straight ahead, between rays at 0 and a whole radius: five rays (half a radius apart) meet it.
        const radius = 0.3, post = { x: 0.15, z: 2, r: 0.06 };
        const ray = (side: number) => Math.abs(side * radius - post.x) <= post.r;
        expect([0, 1, -1].some(ray)).toBe(false);
        expect([0, 0.5, -0.5, 1, -1].some(ray)).toBe(true);
    });
});

describe('a steered path prediction', () => {
    const sense: LocomotionSense = { dt: 1 / 60, bodyYaw: 0, velocity: [0, 0, 0], grounded: true, groundNormal: [0, 1, 0], up: [0, 1, 0] };

    it('tells the steer how far along the path each point is', () => {
        const intent = setMoveWorld(createIntent(), 0, 1);
        const tuning = locomotionTuning({ walkSpeed: 1.5, facingMode: 'aim' });
        const asked: number[] = [];
        predictLocomotionPath(intent, sense, tuning, createLocomotionState(), [1], 1 / 60, (_x, _z, held, t) => { asked.push(t); return held; });
        expect(asked[0]).toBe(0);
        expect(asked[1]).toBeCloseTo(0.2, 2);
        expect(asked.at(-1)!).toBeGreaterThan(0.75);
    });

    it('bends where the steer turns it', () => {
        const intent = setMoveWorld(createIntent(), 0, 1);
        const tuning = locomotionTuning({ walkSpeed: 1.5, facingMode: 'aim' });
        const straight = predictLocomotionPath(intent, sense, tuning, createLocomotionState(), [1]);
        // Past half a metre the way ahead is blocked: the walk turns left (+X).
        const steered = predictLocomotionPath(intent, sense, tuning, createLocomotionState(), [1], 1 / 60,
            (x, z, held) => (z > 0.5 ? setMoveWorld({ ...held, move: [0, 0], requests: { ...held.requests } }, 1, 0) : held));
        expect(straight.positions[0]).toBeCloseTo(0, 6);
        expect(steered.positions[0]).toBeGreaterThan(0.3);
        expect(steered.positions[1]).toBeLessThan(straight.positions[1]);
    });
});

describe('isWallAhead', () => {
    it('tells a wall from the stairs it can walk up', () => {
        // Stairs rising 0.2 in 0.3: the hips' ray (0.6 higher) meets a riser 0.9 further on than the low one.
        expect(isWallAhead(0.6, 1.5, 0.6, 45)).toBe(false);
        // A wall stands as near at both heights; steeper stairs than it climbs count as one too.
        expect(isWallAhead(0.6, 1.2, 1.2, 45)).toBe(true);
        expect(isWallAhead(0.6, 1.2, 0.9, 45)).toBe(true);
        // Something at the hips over open ground.
        expect(isWallAhead(0.6, 1.2, null, 45)).toBe(true);
    });
});
