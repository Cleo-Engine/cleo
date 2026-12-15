import { describe, it, expect } from 'vitest';
import { clearOfCircle, isWallAhead, steerClear, STEER_CLEAR_DEFAULTS } from '../src/core/control/avoidance';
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

describe('a steered path prediction', () => {
    const sense: LocomotionSense = { dt: 1 / 60, bodyYaw: 0, velocity: [0, 0, 0], grounded: true, groundNormal: [0, 1, 0], up: [0, 1, 0] };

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
