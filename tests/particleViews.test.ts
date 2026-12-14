import { describe, expect, it } from 'vitest';
import { hasViews, hemiOctDecode, hemiOctEncode, viewBasisOf, viewCount, viewDirection, viewTiers, viewWeights, type ParticleViews } from '../src/particles/particleViews';
import { parseEmitter, parseViews } from '../src/particles/particleSystemAsset';
import { billboardAspect } from '../src/particles/particleModules';
import { packEmitter } from '../src/particles/particlePack';
import { defaultEmitter } from '../src/particles/particleSystemAsset';

// A flipbook baked from several directions: the bake (Cleo Creator) and the particle shader read the same
// description of which view is which. These pin the conventions the WGSL twin in chunks/particleDraw.wgsl follows.

const views = (over: Partial<ParticleViews> = {}): ParticleViews => ({ ring: 4, ring45: false, top: true, yaw: 0, randomYaw: 0, ...over });
const close = (a: readonly number[], b: readonly number[]) => a.forEach((x, i) => expect(x).toBeCloseTo(b[i], 6));
const cross = (a: readonly number[], b: readonly number[]) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
/** The direction toward the camera of a view at yaw / pitch (degrees): minus its `dir`. */
const eyeOf = (yaw: number, pitch: number) => viewBasisOf(yaw, pitch).dir.map(x => -x);
const total = (w: { weight: number }[]) => w.reduce((s, x) => s + x.weight, 0);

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

    it('stay a real camera\'s frame looking down (right x up = -dir), the top continuing view 0\'s', () => {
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

describe('the view set', () => {
    it('counts and orders its views: the eye-level ring, the 45° ring, the top', () => {
        const v = views({ ring: 4, ring45: true, top: true, yaw: 10 });
        expect(viewCount(v)).toBe(9);
        expect(viewTiers(v)).toEqual([0, 45, 90]);
        expect(viewDirection(v, 0)).toEqual({ yaw: 10, pitch: 0 });
        expect(viewDirection(v, 1)).toEqual({ yaw: 100, pitch: 0 });
        expect(viewDirection(v, 5)).toEqual({ yaw: 100, pitch: 45 });
        expect(viewDirection(v, 8)).toEqual({ yaw: 10, pitch: 90 });
        expect(hasViews(views({ ring: 1, top: false }))).toBe(false);
        expect(hasViews(views({ ring: 1, top: true }))).toBe(true);
    });

    it('draws a baked direction from that view alone', () => {
        const v = views({ ring: 8, ring45: true, top: true, yaw: 20 });
        for (let k = 0; k < viewCount(v); k++) {
            const d = viewDirection(v, k);
            const w = viewWeights(v, eyeOf(d.yaw, d.pitch));
            const best = w.reduce((a, b) => (b.weight > a.weight ? b : a));
            expect(best.index).toBe(k);
            expect(best.weight).toBeCloseTo(1, 6);
        }
    });

    it('weighs at most four views to 1, everywhere above and below the horizon', () => {
        const v = views({ ring: 4, ring45: true, top: true, yaw: 15 });
        for (let pitch = -30; pitch <= 90; pitch += 7.5)
            for (let yaw = -180; yaw < 180; yaw += 13) {
                const w = viewWeights(v, eyeOf(yaw, Math.max(pitch, -89)));
                expect(w.length).toBeLessThanOrEqual(4);
                expect(total(w)).toBeCloseTo(1, 6);
            }
    });

    it('changes smoothly across the yaw seam and between tiers', () => {
        const v = views({ ring: 4, ring45: false, top: true, yaw: 0 });
        const at = (yaw: number, pitch: number) => {
            const w = viewWeights(v, eyeOf(yaw, pitch));
            return Array.from({ length: viewCount(v) }, (_, k) => w.find(x => x.index === k)?.weight ?? 0);
        };
        const a = at(179.999, 20), b = at(-179.999, 20);
        a.forEach((x, i) => expect(x).toBeCloseTo(b[i], 3));
        const below = at(40, 89.99), top = at(40, 90);
        below.forEach((x, i) => expect(x).toBeCloseTo(top[i], 3));
        // Half way up, half the top view.
        expect(at(0, 45)[4]).toBeCloseTo(0.5, 6);
    });

    it('treats a camera below the horizon as level: nothing is baked from underneath', () => {
        const v = views();
        expect(viewWeights(v, eyeOf(0, -40))).toEqual(viewWeights(v, eyeOf(0, 0)));
    });
});

describe('a particle emitter\'s views', () => {
    it('parse only when they are more than one view, and reach the shader only on a camera-facing billboard', () => {
        expect(parseViews({ ring: 4, top: true, yaw: 30, randomYaw: 400 })).toEqual({ ring: 4, ring45: false, top: true, yaw: 30, randomYaw: 180 });
        expect(parseViews({ ring: 3 })).toBeNull();
        expect(parseViews(undefined)).toBeNull();
        const e = defaultEmitter();
        e.render.views = { ring: 8, ring45: true, top: true, yaw: 90, randomYaw: 45 };
        const packed = packEmitter(e);
        close(packed.draw.u_views, [8, 3, Math.PI / 2, Math.PI / 4]);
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
        e.render.views = { ring: 4, ring45: false, top: true, yaw: 0, randomYaw: 0 };
        expect(packEmitter(e).draw.aspect).toEqual([1]);
        e.render.views = undefined;
        e.render.mode = 'mesh';
        expect(packEmitter(e).draw.aspect).toEqual([1]);
    });
});

describe('views from every angle (an octahedral set)', () => {
    const oct = (n: number) => views({ ring: 1, top: false, octahedral: n });

    it('holds N x N views over the upper hemisphere, its border on the horizon and its middle looking down', () => {
        expect(viewCount(oct(4))).toBe(16);
        expect(viewCount(oct(8))).toBe(64);
        expect(hasViews(oct(4))).toBe(true);
        // The corners and edges of the map lie on the horizon; the middle of an odd map straight above.
        for (const k of [0, 1, 2, 3, 4, 7, 8, 11, 12, 15]) expect(viewDirection(oct(4), k).pitch).toBeCloseTo(0, 6);
        expect(viewDirection(oct(4), 5).pitch).toBeGreaterThan(30);
        expect(viewDirection(views({ ring: 1, top: false, octahedral: 5 }), 12)).toEqual({ yaw: 0, pitch: 90 });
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
        for (let pitch = -20; pitch <= 90; pitch += 6.5)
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

    it('parses only the sides a bake makes, and reaches the shader as its side and bit 4', () => {
        expect(parseViews({ octahedral: 6, randomYaw: 10 })).toEqual({ ring: 1, ring45: false, top: false, yaw: 0, randomYaw: 10, octahedral: 6 });
        expect(parseViews({ octahedral: 5 })).toBeNull();
        const e = defaultEmitter();
        e.render.views = { ring: 1, ring45: false, top: false, yaw: 0, randomYaw: 30, octahedral: 8 };
        close(packEmitter(e).draw.u_views, [8, 4, 0, Math.PI / 6]);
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
        e.render.views = { ring: 4, ring45: false, top: true, yaw: 0, randomYaw: 0 };
        expect(packEmitter(e).draw.u_pivot).toEqual([0, 0, 0, 0]);
    });
});
