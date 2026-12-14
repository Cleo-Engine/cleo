import { describe, it, expect } from 'vitest';
import {
    FRAME_UPRIGHT, frameBasis, frameBlend, frameCardUv, frameDirection, frameUv, hemiOctDecode, hemiOctEncode, parseOctahedralInfo, pickDirection,
} from '../src/terrain/octahedralImpostor';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { V3 } from '../src/terrain/octahedralImpostor';

// The octahedral impostor's conventions are shared by the baker (editor) and the shader
// (geometryFoliageImpostor.wgsl, shadowMapImpostor.wgsl). A disagreement between the two does not error — it draws the wrong
// side of the tree — so the conventions are pinned here.

const norm = (v: V3): V3 => { const l = Math.hypot(...v); return [v[0] / l, v[1] / l, v[2] / l]; };
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

describe('hemi-octahedral mapping', () => {
    it('round-trips every upper-hemisphere direction', () => {
        for (let k = 0; k < 500; k++) {
            const a = (k * 2.399963) % (Math.PI * 2), e = Math.acos(1 - (k + 0.5) / 500);
            const d = norm([Math.sin(e) * Math.cos(a), Math.cos(e), Math.sin(e) * Math.sin(a)]);
            const [u, v] = hemiOctEncode(d);
            expect(u).toBeGreaterThanOrEqual(0); expect(u).toBeLessThanOrEqual(1);
            expect(v).toBeGreaterThanOrEqual(0); expect(v).toBeLessThanOrEqual(1);
            expect(dot(hemiOctDecode(u, v), d)).toBeGreaterThan(0.99999);
        }
    });

    it('puts the zenith at the centre of the grid', () => {
        expect(hemiOctEncode([0, 1, 0])).toEqual([0.5, 0.5]);
        expect(frameDirection(1, 1, 3)[1]).toBeCloseTo(1, 6);
    });
});

describe('frame blending', () => {
    it('weights sum to one, and a frame direction picks that frame alone', () => {
        const N = 8;
        for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
            const d = frameDirection(i, j, N);
            const { cells, weights } = frameBlend(d, N);
            expect(weights[0] + weights[1] + weights[2]).toBeCloseTo(1, 9);
            const best = weights.indexOf(Math.max(...weights));
            expect(weights[best]).toBeGreaterThan(0.999);
            expect(cells[best]).toEqual([i, j]);
        }
    });

    it('blends only neighbouring frames', () => {
        const { cells } = frameBlend(norm([0.3, 0.5, -0.8]), 8);
        for (const [x, y] of cells) for (const [x2, y2] of cells) {
            expect(Math.abs(x - x2)).toBeLessThanOrEqual(1);
            expect(Math.abs(y - y2)).toBeLessThanOrEqual(1);
        }
    });
});

describe('frame basis and projection', () => {
    it('is orthonormal and right-handed for every frame, the zenith included', () => {
        for (const d of [[0, 1, 0], [1, 0, 0], [0, 0, -1], norm([0.2, 0.9, 0.1])] as V3[]) {
            const { t, b } = frameBasis(d);
            expect(dot(t, t)).toBeCloseTo(1, 9); expect(dot(b, b)).toBeCloseTo(1, 9);
            expect(dot(t, b)).toBeCloseTo(0, 9); expect(dot(t, d)).toBeCloseTo(0, 9); expect(dot(b, d)).toBeCloseTo(0, 9);
            // t x b = d
            const c: V3 = [t[1] * b[2] - t[2] * b[1], t[2] * b[0] - t[0] * b[2], t[0] * b[1] - t[1] * b[0]];
            expect(dot(c, d)).toBeCloseTo(1, 9);
        }
    });

    it('keeps world up pointing up in a level frame', () => {
        expect(frameBasis([0, 0, 1]).b[1]).toBeCloseTo(1, 9);
    });

    it('maps the centre to the middle of the frame and the sphere edge to its border', () => {
        const c: V3 = [1, 2, 3], d: V3 = [0, 0, 1];
        expect(frameUv(c, c, 2, d)).toEqual([0.5, 0.5]);
        const { t, b } = frameBasis(d);
        const [u] = frameUv([c[0] + t[0] * 2, c[1] + t[1] * 2, c[2] + t[2] * 2], c, 2, d);
        const [, v] = frameUv([c[0] + b[0] * 2, c[1] + b[1] * 2, c[2] + b[2] * 2], c, 2, d);
        expect(u).toBeCloseTo(1, 9);
        expect(v).toBeCloseTo(1, 9);
    });
});

describe('drawn as one card', () => {
    /** The card square to `view`, world-up aligned, as the shaders build it (frameRight). */
    const card = (view: V3) => { const { t, b } = frameBasis(view); return { r: t, u: b }; };

    it('shows the frame the camera looks along exactly as it was captured', () => {
        for (const d of [norm([0, 0, 1]), norm([0.4, 0.6, -0.7]), [0, 1, 0] as V3]) {
            const { r, u } = card(d);
            for (const [x, y] of [[0.3, -0.7], [-1.5, 0.2]]) {
                const q: V3 = [r[0] * x + u[0] * y, r[1] * x + u[1] * y, r[2] * x + u[2] * y];
                const a = frameCardUv(q, d, r, 2, d), b = frameUv(q, [0, 0, 0], 2, d);
                expect(a[0]).toBeCloseTo(b[0], 9);
                expect(a[1]).toBeCloseTo(b[1], 9);
            }
        }
    });

    it('gives every blended frame the one card: the same scale, only turned, never re-projected', () => {
        const view = norm([0.3, 0.5, -0.8]);
        const { r, u } = card(view);
        const { cells } = frameBlend(view, 8);
        for (const [i, j] of cells) {
            const d = frameDirection(i, j, 8);
            const at = (x: number, y: number) => frameCardUv([r[0] * x + u[0] * y, r[1] * x + u[1] * y, r[2] * x + u[2] * y], view, r, 1, d);
            const o = at(0, 0), ex = at(1, 0), ey = at(0, 1);
            expect(o).toEqual([0.5, 0.5]);
            // A rotation: both card axes land the same length apart, at right angles.
            const a = [ex[0] - o[0], ex[1] - o[1]], b = [ey[0] - o[0], ey[1] - o[1]];
            expect(Math.hypot(a[0], a[1])).toBeCloseTo(0.5, 9);
            expect(Math.hypot(b[0], b[1])).toBeCloseTo(0.5, 9);
            expect(a[0] * b[0] + a[1] * b[1]).toBeCloseTo(0, 9);
            // And it keeps its hand: the frame's image is never mirrored.
            expect(a[0] * b[1] - a[1] * b[0]).toBeGreaterThan(0);
        }
    });

    it('keeps a trunk upright in every frame it blends, so a tree seen from above or below does not split', () => {
        for (const view of [norm([0.5, 0.45, -0.6]), norm([-0.2, -0.5, 0.7]), norm([0.9, 0.15, 0.1])]) {
            const { r, u } = card(view);
            for (const [i, j] of frameBlend(view, 8).cells) {
                const d = frameDirection(i, j, 8);
                const o = frameCardUv([0, 0, 0], view, r, 1, d), up = frameCardUv(u, view, r, 1, d);
                const roll = Math.abs(Math.atan2(up[0] - o[0], up[1] - o[1]) * 180 / Math.PI);
                // Laying the frame's right axis on the card would roll it further (a frame high above turns with the
                // world, as it must; nearer the horizon the trunk stays in line).
                const { t } = frameBasis(d);
                const tr = dot(t, r), tu = dot(t, u);
                expect(roll, `frame ${i},${j}`).toBeLessThanOrEqual(Math.abs(Math.atan2(tu, tr) * 180 / Math.PI) + 1e-6);
                if (d[1] < Math.sin(40 * Math.PI / 180)) expect(roll, `frame ${i},${j}`).toBeLessThan(6);
            }
        }
    });

    it('picks frames from below the horizon as from the horizon, never the view from above', () => {
        expect(pickDirection(norm([0.6, -0.5, 0.2]))[1]).toBe(0);
        expect(pickDirection([0, -1, 0])).toEqual([0, 0, -1]);
        const below = frameBlend(norm([0.6, -0.5, 0.2]), 8), level = frameBlend(norm([0.6, 0, 0.2]), 8);
        expect(below).toEqual(level);
    });

    it('is what both impostor shaders draw: no frame re-projected onto its own plane', () => {
        const dir = join(__dirname, '..', 'src', 'graphics', 'shaders', 'wgsl');
        for (const f of ['geometryFoliageImpostor.wgsl', 'shadowMapImpostor.wgsl']) {
            const src = readFileSync(join(dir, f), 'utf-8');
            expect(src, f).not.toMatch(/frameUvOf|along = max\(dot\(view, d\)/);
            expect(src, f).toMatch(/frameCardUv\(c0, q, view, cardRight\)/);
            expect(src, f).toMatch(/hemiOctEncode\(pickDirection\(view\)\)/);
            // core/math.ts viewAxesOnCard, operation for operation, at FRAME_UPRIGHT.
            expect(src, f).toMatch(/let w = vec3<f32>\(1\.0, 4\.0, 1\.0\);\s+let a = dot\(rc \* w, t\) \+ dot\(uc \* w, fb\);\s+let b = dot\(uc \* w, t\) - dot\(rc \* w, fb\);/);
        }
        expect(FRAME_UPRIGHT).toBe(4);
    });
});

describe('parseOctahedralInfo', () => {
    it('reads a valid description and refuses broken ones', () => {
        expect(parseOctahedralInfo({ frames: 8, radius: 5, center: [0, 4, 0] })).toEqual({ frames: 8, radius: 5, center: [0, 4, 0] });
        expect(parseOctahedralInfo({ frames: 1, radius: 5, center: [0, 0, 0] })).toBeNull();
        expect(parseOctahedralInfo({ frames: 8, radius: 0, center: [0, 0, 0] })).toBeNull();
        expect(parseOctahedralInfo({ frames: 8, radius: 1, center: [0, 'x', 0] })).toBeNull();
        expect(parseOctahedralInfo(null)).toBeNull();
    });
});
