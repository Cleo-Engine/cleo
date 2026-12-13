import { describe, it, expect } from 'vitest';
import { bakeWrinkleMask, flatNormalPixels, generateWrinkleCreases, wrinkleRegionMorphs, type WrinkleBakeMesh } from '../src/animation/face/wrinkleBake';
import type { FaceDef } from '../src/animation/face/faceDef';
import type { MorphTargets } from '../src/animation/morphTargets';

// Wrinkle maps made from a head's face shapes: the region mask follows where each region's morphs move the skin;
// the creases fold the normal map only where those morphs squeeze it, across the squeeze.

const N = 21;   // vertices per side of a flat square "face", UV = its position (v up)

/** A square in XY, 0..1, triangulated, with the morphs given as per-vertex deltas. */
function square(morphs: Record<string, (x: number, y: number) => [number, number, number]>): WrinkleBakeMesh {
    const positions = new Float32Array(N * N * 3), uvs = new Float32Array(N * N * 2);
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
        const v = j * N + i, x = i / (N - 1), y = j / (N - 1);
        positions.set([x, y, 0], v * 3);
        uvs.set([x, y], v * 2);
    }
    const tris: number[] = [];
    for (let j = 0; j < N - 1; j++) for (let i = 0; i < N - 1; i++) {
        const a = j * N + i, b = a + 1, c = a + N, d = c + 1;
        tris.push(a, b, d, a, d, c);
    }
    const names = Object.keys(morphs);
    const offsets = [0], vertices: number[] = [], deltas: number[] = [];
    for (const name of names) {
        for (let v = 0; v < N * N; v++) {
            const d = morphs[name](positions[v * 3], positions[v * 3 + 1]);
            if (!d[0] && !d[1] && !d[2]) continue;
            vertices.push(v); deltas.push(...d);
        }
        offsets.push(vertices.length);
    }
    const m: MorphTargets = { names, offsets: new Uint32Array(offsets), vertices: new Uint32Array(vertices), deltas: new Float32Array(deltas), normalDeltas: null };
    return { positions, uvs, indices: new Uint32Array(tris), morphs: m };
}

// "Brow up" squeezes the top half vertically (toward y = 0.5); "smile" pushes the lower left sideways.
const mesh = square({
    browUp: (_x, y) => (y > 0.5 ? [0, -(y - 0.5) * 0.4, 0] : [0, 0, 0]),
    smileL: (x, y) => (x < 0.4 && y < 0.4 ? [0.05, 0, 0] : [0, 0, 0]),
});

const face: Pick<FaceDef, 'controls'> = {
    controls: {
        browInnerUp: { morphs: [['browUp', 1]] },
        mouthSmileLeft: { morphs: [['smileL', 1]] },
        noseSneerLeft: { controls: [['mouthSmileLeft', 0.5]] },
    },
};
const regions = wrinkleRegionMorphs(face, [['browInnerUp'], [], [], ['noseSneerLeft']]);

const W = 64, H = 64;
/** The pixel for UV (u, v): v up, rows top-down. */
const px = (u: number, v: number) => Math.min(H - 1, Math.floor((1 - v) * H)) * W + Math.min(W - 1, Math.floor(u * W));

describe('wrinkle bake', () => {
    it('follows each region\'s controls to their morphs, through the controls they drive', () => {
        expect([...regions[0]]).toEqual([['browUp', 1]]);
        expect(regions[1].size).toBe(0);
        expect([...regions[3]]).toEqual([['smileL', 0.5]]);
    });

    it('marks each region where its morphs move the skin, in the UV layout (v up)', () => {
        const mask = bakeWrinkleMask([mesh], regions, { width: W, height: H });
        expect(mask.length).toBe(W * H * 4);
        // Red (brow): the top of the face (high v: the top rows of the image), none at the bottom.
        expect(mask[px(0.5, 0.9) * 4]).toBeGreaterThan(200);
        expect(mask[px(0.5, 0.15) * 4]).toBeLessThan(10);
        // Green and blue: no morphs, nothing.
        expect(Math.max(...[0.1, 0.5, 0.9].map(v => mask[px(0.5, v) * 4 + 1]))).toBe(0);
        // Alpha (sneer, through the smile it drives): the lower left only.
        expect(mask[px(0.15, 0.15) * 4 + 3]).toBeGreaterThan(200);
        expect(mask[px(0.8, 0.8) * 4 + 3]).toBeLessThan(10);
    });

    it('folds the normal map across the squeeze, and leaves the rest as it was', () => {
        const flat = flatNormalPixels(W, H);
        const creased = generateWrinkleCreases([mesh], regions, { width: W, height: H, base: flat, lines: 4 });
        // In the squeezed top half the folds run along u: the normals tilt in v (green), barely in u (red).
        const greens: number[] = [], reds: number[] = [];
        for (let v = 0.72; v < 0.95; v += 0.01) { const p = px(0.5, v) * 4; greens.push(creased[p + 1]); reds.push(creased[p]); }
        expect(Math.max(...greens) - Math.min(...greens)).toBeGreaterThan(30);
        expect(Math.max(...reds) - Math.min(...reds)).toBeLessThan(8);
        // The smile slides the skin without squeezing it along most edges... but where nothing moves, the base stays.
        const still = px(0.8, 0.2) * 4;
        expect([...creased.subarray(still, still + 4)]).toEqual([128, 128, 255, 255]);
    });

    it('writes the folds over the head\'s own normal map', () => {
        const base = flatNormalPixels(W, H);
        // A base that leans in u everywhere.
        for (let p = 0; p < W * H; p++) { base[p * 4] = 170; base[p * 4 + 2] = 235; }
        const creased = generateWrinkleCreases([mesh], regions, { width: W, height: H, base, lines: 4 });
        const still = px(0.8, 0.2) * 4;
        expect(Math.abs(creased[still] - 170)).toBeLessThanOrEqual(2);
        expect(Math.abs(creased[still + 1] - 128)).toBeLessThanOrEqual(1);
    });

    it('without a base, folds over a flat map; outside the UV islands it is flat', () => {
        const creased = generateWrinkleCreases([mesh], regions, { width: W, height: H });
        const still = px(0.8, 0.2) * 4;
        expect([...creased.subarray(still, still + 3)]).toEqual([128, 128, 255]);
    });
});
