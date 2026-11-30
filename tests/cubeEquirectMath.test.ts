import { describe, it, expect } from 'vitest';
import {
    CUBE_FACES, cubeFaceTexelDirection, directionToCubeFaceTexel, directionToEquirect, equirectToDirection,
    gammaEncode, rgbeScale, softClip,
} from '../src/core/math';

// The cube-map and panorama helpers the HDRI sky conversion is built on (editor utils/hdri/equirectToCube.ts).
// The conventions are the ones the engine already samples with: the GL / WebGPU cube face table, which the
// Skybox's shader looks up by its cube's local position, and panoramaCube.wgsl's lat/long layout.

const norm = (v: ArrayLike<number>) => { const l = Math.hypot(v[0], v[1], v[2]); return [v[0] / l, v[1] / l, v[2] / l]; };

describe('cube face texels', () => {
    it('look along their own axis at the middle of each face', () => {
        const axes = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
        CUBE_FACES.forEach((_, face) => {
            const d = norm(cubeFaceTexelDirection(face, 0.5, 0.5));
            expect(d[0]).toBeCloseTo(axes[face][0]);
            expect(d[1]).toBeCloseTo(axes[face][1]);
            expect(d[2]).toBeCloseTo(axes[face][2]);
        });
    });

    it('put the top row of a side face above the horizon, and come back to the same texel', () => {
        for (const face of [0, 1, 4, 5]) expect(cubeFaceTexelDirection(face, 0.5, 0.05)[1]).toBeGreaterThan(0);
        for (let face = 0; face < 6; face++) {
            for (const [s, t] of [[0.1, 0.2], [0.7, 0.9], [0.5, 0.33]]) {
                const d = cubeFaceTexelDirection(face, s, t);
                const back = directionToCubeFaceTexel(d[0], d[1], d[2]);
                expect(back.face).toBe(face);
                expect(back.s).toBeCloseTo(s);
                expect(back.t).toBeCloseTo(t);
            }
        }
    });

    it('meet at the seams: the right edge of -Z is the left edge of -X', () => {
        const a = norm(cubeFaceTexelDirection(5, 1, 0.5));
        const b = norm(cubeFaceTexelDirection(1, 0, 0.5));
        a.forEach((v, i) => expect(v).toBeCloseTo(b[i]));
    });
});

describe('equirectangular panoramas', () => {
    it('look down -Z at the centre, +X to the right, straight up at the top row', () => {
        expect(directionToEquirect(0, 0, -1)).toEqual([0.5, 0.5]);
        const [u] = directionToEquirect(1, 0, 0);
        expect(u).toBeCloseTo(0.75);
        expect(directionToEquirect(0, 1, 0)[1]).toBeCloseTo(0);
        expect(directionToEquirect(0, -1, 0)[1]).toBeCloseTo(1);
    });

    it('round-trip a direction', () => {
        for (const d of [[0.3, 0.2, -0.9], [-0.7, -0.4, 0.2], [0.1, 0.95, 0.1]]) {
            const n = norm(d);
            const [u, v] = directionToEquirect(n[0], n[1], n[2]);
            const back = equirectToDirection(u, v);
            n.forEach((x, i) => expect(back[i]).toBeCloseTo(x));
        }
    });

    it('stay in [0, 1) across the seam behind the viewer', () => {
        const [u] = directionToEquirect(-1e-9, 0, 1);
        expect(u).toBeGreaterThanOrEqual(0);
        expect(u).toBeLessThan(1);
    });
});

describe('the HDR to 8-bit encoding', () => {
    it('reads an RGBE exponent byte, 0 being black', () => {
        expect(rgbeScale(0)).toBe(0);
        // (128 + 0.5) · 2^(129 - 136) is about 1: mantissa 128 with exponent 129 encodes one.
        expect((128 + 0.5) * rgbeScale(129)).toBeCloseTo(1, 2);
    });

    it('eases under 1 without a kink, and leaves the darks alone', () => {
        expect(softClip(0.5)).toBe(0.5);
        expect(softClip(-1)).toBe(0);
        expect(softClip(2)).toBeLessThan(1);
        expect(softClip(2)).toBeGreaterThan(0.99);
        expect(softClip(100)).toBeLessThanOrEqual(1);
        const k = 0.8, e = 1e-5;
        expect((softClip(k + e) - softClip(k)) / e).toBeCloseTo(1, 3);
    });

    it('gamma-encodes as the shaders decode (pow 2.2)', () => {
        expect(Math.pow(gammaEncode(0.25), 2.2)).toBeCloseTo(0.25);
        expect(gammaEncode(0)).toBe(0);
    });
});
