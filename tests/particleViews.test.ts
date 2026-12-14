import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
    hasViews, hemiOctDecode, hemiOctEncode, pickDirection, viewBasisOf, viewCardUv, viewCount, viewDirection, viewWeights,
    type ParticleViews,
} from '../src/particles/particleViews';
import { parseEmitter, parseViews } from '../src/particles/particleSystemAsset';
import { billboardAspect } from '../src/particles/particleModules';
import { packEmitter } from '../src/particles/particlePack';
import { defaultEmitter } from '../src/particles/particleSystemAsset';

// A flipbook baked from every angle: the bake (Cleo Creator) and the particle shader read the same description of which
// view is which, and draw it on ONE card facing the camera. These pin the conventions the WGSL twin in
// chunks/particleDraw.wgsl follows.

const oct = (n: number): ParticleViews => ({ octahedral: n, randomYaw: 0 });
const close = (a: readonly number[], b: readonly number[]) => a.forEach((x, i) => expect(x).toBeCloseTo(b[i], 6));
const cross = (a: readonly number[], b: readonly number[]) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (v: number[]) => { const l = Math.hypot(...v); return v.map(x => x / l); };
/** The direction toward the camera of a view at yaw / pitch (degrees): minus its `dir`. */
const eyeOf = (yaw: number, pitch: number) => viewBasisOf(yaw, pitch).dir.map(x => -x);
const total = (w: { weight: number }[]) => w.reduce((s, x) => s + x.weight, 0);
/** The card the shader builds for `toEye`: square to it, world-up aligned (+Z at the zenith). */
const cardOf = (toEye: number[]) => {
    const up = Math.abs(toEye[1]) > 0.999 ? [0, 0, 1] : [0, 1, 0];
    const r = norm(cross(up, toEye));
    return { r, u: cross(toEye, r) };
};

describe('view bases', () => {
    it('are the Creator\'s eye-level bake cameras at pitch 0', () => {
        for (const yaw of [0, 90, 30, -135]) {
            const a = (yaw * Math.PI) / 180;
            const b = viewBasisOf(yaw, 0);
            close(b.dir, [Math.sin(a), 0, Math.cos(a)]);
            close(b.right, [-Math.cos(a), 0, Math.sin(a)]);
            close(b.up, [0, 1, 0]);
        }
    });

    it('stay a real camera\'s frame looking down (right x up = -dir)', () => {
        for (const pitch of [45, 90]) {
            const b = viewBasisOf(30, pitch);
            close(cross(b.right, b.up), b.dir.map(x => -x));
        }
        const top = viewBasisOf(0, 90);
        close(top.dir, [0, -1, 0]);
        close(top.right, [-1, 0, 0]);
        close(top.up, [0, 0, 1]);
    });
});

describe('the view set (every angle)', () => {
    it('holds N x N views over the upper hemisphere, its border on the horizon and its middle looking down', () => {
        expect(viewCount(oct(4))).toBe(16);
        expect(viewCount(oct(8))).toBe(64);
        expect(hasViews(oct(4))).toBe(true);
        expect(hasViews(null)).toBe(false);
        for (const k of [0, 1, 2, 3, 4, 7, 8, 11, 12, 15]) expect(viewDirection(oct(4), k).pitch).toBeCloseTo(0, 6);
        expect(viewDirection(oct(4), 5).pitch).toBeGreaterThan(30);
        expect(viewDirection({ octahedral: 5 }, 12)).toEqual({ yaw: 0, pitch: 90 });
        // Each view is a camera whose direction encodes back to its own cell.
        for (let k = 0; k < 36; k++) {
            const d = viewDirection(oct(6), k);
            const [u, v] = hemiOctEncode(eyeOf(d.yaw, d.pitch));
            expect(Math.round(u * 5) + Math.round(v * 5) * 6).toBe(k);
        }
    });

    it('draws a baked direction from that view alone, and anywhere else blends the three round it', () => {
        const v = oct(6);
        for (let k = 0; k < viewCount(v); k++) {
            const d = viewDirection(v, k);
            const w = viewWeights(v, eyeOf(d.yaw, d.pitch));
            const best = w.reduce((a, b) => (b.weight > a.weight ? b : a));
            expect(best.index).toBe(k);
            // The far edge of the map is held a hair inside it, as the shader's is.
            expect(best.weight).toBeCloseTo(1, 3);
        }
        for (let pitch = -60; pitch <= 90; pitch += 6.5)
            for (let yaw = -180; yaw < 180; yaw += 11) {
                const w = viewWeights(v, eyeOf(yaw, Math.max(pitch, -89)));
                expect(w.length).toBeLessThanOrEqual(3);
                expect(total(w)).toBeCloseTo(1, 6);
            }
    });

    it('turns smoothly: a small turn of the camera moves the weights a little, at every yaw and elevation', () => {
        const v = oct(6);
        const at = (yaw: number, pitch: number) => {
            const w = viewWeights(v, eyeOf(yaw, pitch));
            return Array.from({ length: viewCount(v) }, (_, k) => w.find(x => x.index === k)?.weight ?? 0);
        };
        for (let pitch = 0; pitch < 89; pitch += 9)
            for (let yaw = -180; yaw < 180; yaw += 17) {
                const a = at(yaw, pitch), b = at(yaw + 0.05, pitch + 0.05);
                a.forEach((x, i) => expect(Math.abs(x - b[i])).toBeLessThan(0.02));
            }
    });

    it('from below the horizon shows the views from the horizon, never the ones from above', () => {
        const v = oct(6);
        expect(pickDirection(norm([0.6, -0.5, 0.2]))[1]).toBe(0);
        expect(pickDirection([0, -1, 0])).toEqual([0, 0, -1]);
        expect(viewWeights(v, eyeOf(40, -35))).toEqual(viewWeights(v, eyeOf(40, 0)));
        for (const { index } of viewWeights(v, eyeOf(40, -70))) expect(viewDirection(v, index).pitch).toBeCloseTo(0, 6);
    });

    it('decodes and encodes the hemisphere as each other\'s inverse', () => {
        for (const [u, v] of [[0.5, 0.5], [0, 0], [1, 0.25], [0.3, 0.7]]) {
            const d = hemiOctDecode(u, v);
            expect(Math.hypot(...d)).toBeCloseTo(1, 6);
            expect(d[1]).toBeGreaterThanOrEqual(0);
            const back = hemiOctEncode(d);
            expect(back[0]).toBeCloseTo(u, 6);
            expect(back[1]).toBeCloseTo(v, 6);
        }
    });
});

describe('one card for every view', () => {
    it('shows the view the camera looks along exactly as it was baked', () => {
        const v = oct(6);
        for (const k of [0, 7, 14, 20]) {
            const d = viewDirection(v, k);
            const toEye = eyeOf(d.yaw, d.pitch);
            const { r, u } = cardOf(toEye);
            const b = viewBasisOf(d.yaw, d.pitch);
            for (const [x, y] of [[0.4, -0.2], [-1, 0.7]]) {
                const q = [r[0] * x + u[0] * y, r[1] * x + u[1] * y, r[2] * x + u[2] * y];
                const uv = viewCardUv(v, k, q, toEye, r, 2);
                const dot = (a: number[], c: number[]) => a[0] * c[0] + a[1] * c[1] + a[2] * c[2];
                close(uv, [dot(q, b.right) / 4 + 0.5, dot(q, b.up) / 4 + 0.5]);
            }
        }
    });

    it('lays every blended view on the same card: one scale, only turned, never re-projected or mirrored', () => {
        const v = oct(6);
        for (const [yaw, pitch] of [[25, 10], [-130, 55], [70, 85], [10, -40]]) {
            const toEye = eyeOf(yaw, pitch);
            const { r, u } = cardOf(toEye);
            for (const { index } of viewWeights(v, toEye)) {
                const at = (x: number, y: number) => viewCardUv(v, index, [r[0] * x + u[0] * y, r[1] * x + u[1] * y, r[2] * x + u[2] * y], toEye, r, 1);
                const o = at(0, 0), ex = at(1, 0), ey = at(0, 1);
                close(o, [0.5, 0.5]);
                const a = [ex[0] - o[0], ex[1] - o[1]], b = [ey[0] - o[0], ey[1] - o[1]];
                expect(Math.hypot(a[0], a[1])).toBeCloseTo(0.5, 6);
                expect(Math.hypot(b[0], b[1])).toBeCloseTo(0.5, 6);
                expect(a[0] * b[0] + a[1] * b[1]).toBeCloseTo(0, 6);
                expect(a[0] * b[1] - a[1] * b[0]).toBeGreaterThan(0);
            }
        }
    });

    it('is what the particle shader draws: no view re-projected onto its own plane', () => {
        const wgsl = join(__dirname, '..', 'src', 'graphics', 'shaders', 'wgsl');
        const draw = readFileSync(join(wgsl, 'chunks', 'particleDraw.wgsl'), 'utf-8');
        const billboard = readFileSync(join(wgsl, 'particleBillboard.wgsl'), 'utf-8');
        expect(draw).not.toMatch(/particleViewUv\(|particleViewTier|along = max\(dot\(toEye, -dir\)/);
        expect(draw).toMatch(/particleHemiOctEncode\(particlePickDirection\(toEye\)\)/);
        expect(billboard).toMatch(/particleViewCardUv\(pick\.ids\.x, q, toEye, qr, half\)/);
    });
});

describe('a particle emitter\'s views', () => {
    it('parse only a set a bake makes; an older bake\'s rings read as one view; they reach the shader on a camera-facing billboard', () => {
        expect(parseViews({ octahedral: 6, randomYaw: 400 })).toEqual({ octahedral: 6, randomYaw: 180 });
        expect(parseViews({ octahedral: 5 })).toBeNull();
        expect(parseViews({ ring: 8, ring45: true, top: true, yaw: 90 })).toBeNull();
        expect(parseViews(undefined)).toBeNull();
        const e = defaultEmitter();
        e.render.views = { octahedral: 8, randomYaw: 30 };
        close(packEmitter(e).draw.u_views, [8, 0, 0, Math.PI / 6]);
        e.render.alignment = 'velocity';
        expect(packEmitter(e).draw.u_views).toEqual([0, 0, 0, 0]);
    });
});

describe("a billboard's aspect", () => {
    it('is kept only when it is not square, clamped, and reaches the shader only on a single-view billboard', () => {
        expect(billboardAspect({})).toBe(1);
        expect(billboardAspect({ aspect: 0.5 })).toBe(0.5);
        expect(billboardAspect({ aspect: 900 })).toBe(20);
        expect(billboardAspect({ aspect: -2 })).toBe(1);
        expect(parseEmitter({ render: { aspect: 0.5 } }).render.aspect).toBe(0.5);
        expect('aspect' in parseEmitter({ render: { aspect: 1 } }).render).toBe(false);
        expect('aspect' in parseEmitter({ render: {} }).render).toBe(false);
        const e = defaultEmitter();
        expect(packEmitter(e).draw.aspect).toEqual([1]);
        e.render.aspect = 0.5;
        expect(packEmitter(e).draw.aspect).toEqual([0.5]);
        // Several views are baked square: the quad stays square.
        e.render.views = { octahedral: 4, randomYaw: 0 };
        expect(packEmitter(e).draw.aspect).toEqual([1]);
        e.render.views = undefined;
        e.render.mode = 'mesh';
        expect(packEmitter(e).draw.aspect).toEqual([1]);
    });
});

describe("a billboard's pivot", () => {
    it('turns a single-view card about the tile point it names, and leaves a multi-view one about its middle', () => {
        expect('pivot' in parseEmitter({ render: { pivot: [0.5, 0.5] } }).render).toBe(false);
        expect(parseEmitter({ render: { pivot: [0.5, -2] } }).render.pivot).toEqual([0.5, 0]);
        const e = defaultEmitter();
        expect(packEmitter(e).draw.u_pivot).toEqual([0, 0, 0, 0]);
        e.render.pivot = [0.5, 0];
        expect(packEmitter(e).draw.u_pivot).toEqual([0, 1, 0, 0]);
        e.render.views = { octahedral: 4, randomYaw: 0 };
        expect(packEmitter(e).draw.u_pivot).toEqual([0, 0, 0, 0]);
    });
});
