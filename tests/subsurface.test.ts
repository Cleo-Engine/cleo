import { describe, expect, it } from 'vitest';
import { extraSpec } from '../src/graphics/materialExtras';
import {
    SSS_FAR_SIGMA, SSS_GH_WEIGHTS, SSS_KERNEL_EXTENT, SSS_METRES_PER_RADIUS, SSS_SAMPLES_DEFAULT, clampSubsurfaceSamples, kernel, penumbra,
    scatterWidths, sssSpread, transmittance, wrapDiffuse, wrapSigma, type Rgb,
} from '../src/graphics/subsurface';

// The Subsurface extra's scattering model (graphics/subsurface.ts): the screen-space blur's kernel, the in-shader
// fallback's smoothed N.L and penumbra, and the light through thin parts. tests/subsurfaceShaders.test.ts holds the
// shaders to the same numbers.

const SKIN = extraSpec('subsurface').presets.find(p => p.id === 'skin')!.options as
    { sssColor: number[]; sssRadius: number; sssThickness: number };
const SKIN_COLOR = SKIN.sssColor as unknown as Rgb;

/** A channel's spread across the kernel: its weighted mean squared offset. */
function spreadOf(taps: ReturnType<typeof kernel>, c: number): number {
    return taps.reduce((sum, t) => sum + t.weight[c] * t.offset * t.offset, 0);
}

/** The light a whole sphere lit by one distant light receives, as the fallback shades it (the cosine's is 1/2). */
function sphereLight(sigma: number): number {
    const steps = 4000;
    let sum = 0;
    for (let i = 0; i < steps; i++) {
        const theta = (i + 0.5) / steps * Math.PI;
        sum += wrapDiffuse(Math.cos(theta), sigma) * Math.sin(theta) * Math.PI / steps;
    }
    return sum;
}

describe('the Subsurface screen-space kernel', () => {
    it('normalises each channel and spreads skin\'s red furthest', () => {
        const taps = kernel(SKIN_COLOR, SKIN.sssRadius, 9);
        expect(taps).toHaveLength(19);
        for (let c = 0; c < 3; c++) expect(taps.reduce((s, t) => s + t.weight[c], 0)).toBeCloseTo(1, 6);
        expect(spreadOf(taps, 0)).toBeGreaterThan(spreadOf(taps, 1));
        expect(spreadOf(taps, 1)).toBeGreaterThan(spreadOf(taps, 2));
        // Symmetric about the centre, and densest there: a tap's weight over the stretch it stands for falls outward.
        expect(taps[0].offset).toBeCloseTo(-taps[18].offset, 12);
        for (let c = 0; c < 3; c++)
            for (let i = 1; i < 9; i++)
                expect(taps[9 + i + 1].weight[c] / (2 * (i + 1))).toBeLessThan(taps[9 + i].weight[c] / (2 * i));
    });

    it('reaches three far-lobe widths of the widest channel, its taps gathered near the centre', () => {
        const taps = kernel(SKIN_COLOR, SKIN.sssRadius, 8);
        const widest = Math.max(...scatterWidths(SKIN_COLOR, SKIN.sssRadius));
        expect(widest).toBeCloseTo(SKIN.sssRadius * SSS_METRES_PER_RADIUS, 12);
        expect(SSS_KERNEL_EXTENT).toBeCloseTo(3 * SSS_FAR_SIGMA, 12);
        expect(taps[taps.length - 1].offset).toBeCloseTo(widest * SSS_KERNEL_EXTENT, 12);
        // Quadratic: the first tap out is 1/n^2 of the reach, the middle one a quarter.
        expect(taps[9].offset).toBeCloseTo(widest * SSS_KERNEL_EXTENT / 64, 12);
        expect(taps[12].offset).toBeCloseTo(widest * SSS_KERNEL_EXTENT / 4, 12);
    });

    it('stays normalised wherever in their stretches the taps land', () => {
        for (const jitter of [0, 0.25, 0.99]) {
            const taps = kernel(SKIN_COLOR, SKIN.sssRadius, 6, jitter);
            for (let c = 0; c < 3; c++) expect(taps.reduce((s, t) => s + t.weight[c], 0)).toBeCloseTo(1, 6);
            expect(taps[6].offset).toBe(0);
        }
        // A tap moves within its own stretch: the first one out, between a quarter and two and a quarter of the reach / n^2.
        const reach = Math.max(...scatterWidths(SKIN_COLOR, SKIN.sssRadius)) * SSS_KERNEL_EXTENT;
        expect(kernel(SKIN_COLOR, SKIN.sssRadius, 6, 0)[7].offset).toBeCloseTo(reach * 0.25 / 36, 12);
        expect(kernel(SKIN_COLOR, SKIN.sssRadius, 6, 1)[7].offset).toBeCloseTo(reach * 2.25 / 36, 12);
    });

    it('is the centre alone at Radius 0', () => {
        expect(kernel(SKIN_COLOR, 0, 9)).toEqual([{ offset: 0, weight: [1, 1, 1] }]);
    });

    it('takes each channel\'s share of the scatter from the scatter colour', () => {
        const s = sssSpread(SKIN_COLOR);
        expect(s[0]).toBe(1);
        expect(s[1]).toBeCloseTo(SKIN_COLOR[1] / SKIN_COLOR[0], 12);
        // A black colour still has a width: no channel divides by zero.
        expect(sssSpread([0, 0, 0]).every(v => v > 0)).toBe(true);
    });

    it('clamps its taps per side', () => {
        expect(clampSubsurfaceSamples(0)).toBe(2);
        expect(clampSubsurfaceSamples(100)).toBe(16);
        expect(clampSubsurfaceSamples(7.6)).toBe(8);
        expect(clampSubsurfaceSamples('x')).toBe(SSS_SAMPLES_DEFAULT);
    });
});

describe('the Subsurface fallback', () => {
    it('is plain N.L with no scatter', () => {
        for (const n of [-1, -0.3, 0, 0.4, 1]) expect(wrapDiffuse(n, 0)).toBeCloseTo(Math.max(n, 0), 6);
        expect(SSS_GH_WEIGHTS[0] + 2 * SSS_GH_WEIGHTS[1] + 2 * SSS_GH_WEIGHTS[2]).toBeCloseTo(1, 6);
    });

    it('keeps a lit face lit and carries red past the shadow line', () => {
        const sigma = wrapSigma(SKIN_COLOR, SKIN.sssRadius);
        // The old (1 + w)^2 wrap kept 66% of the red facing the light and 90% of the blue: skin went grey-cyan.
        for (let c = 0; c < 3; c++) expect(wrapDiffuse(1, sigma[c])).toBeGreaterThan(0.9);
        expect(wrapDiffuse(0, sigma[0])).toBeGreaterThan(2 * wrapDiffuse(0, sigma[2]));
        expect(wrapDiffuse(-0.2, sigma[0])).toBeGreaterThan(0.05);
        expect(wrapDiffuse(-0.2, sigma[0])).toBeGreaterThan(wrapDiffuse(-0.2, sigma[2]));
        // Monotonic toward the light.
        let last = -1;
        for (let n = -1; n <= 1.0001; n += 0.05) {
            const v = wrapDiffuse(n, sigma[0]);
            expect(v).toBeGreaterThanOrEqual(last - 1e-9);
            last = v;
        }
    });

    it('adds little light overall', () => {
        // Spreading N.L over the angle is not exactly energy-conserving on a sphere: within a tenth for skin, and
        // never more than a quarter at the widest the fallback goes.
        expect(sphereLight(wrapSigma(SKIN_COLOR, SKIN.sssRadius)[0]) / 0.5).toBeLessThan(1.1);
        expect(sphereLight(1) / 0.5).toBeLessThan(1.25);
        expect(wrapSigma([1, 1, 1], 4)).toEqual([1, 1, 1]);
    });

    it('softens a shadow edge more in the channels that scatter further', () => {
        const s = sssSpread(SKIN_COLOR);
        expect(penumbra(0.5, SKIN.sssRadius, s[0])).toBeGreaterThan(penumbra(0.5, SKIN.sssRadius, s[1]));
        expect(penumbra(0.5, SKIN.sssRadius, s[1])).toBeGreaterThan(penumbra(0.5, SKIN.sssRadius, s[2]));
        expect(penumbra(0.5, 0, 1)).toBe(0.5);
        for (const v of [0, 1]) expect(penumbra(v, SKIN.sssRadius, 1)).toBe(v);
    });
});

describe('Subsurface transmission', () => {
    it('passes skin\'s red and absorbs the rest as it thickens', () => {
        const t = transmittance(SKIN.sssThickness, SKIN_COLOR);
        expect(t[0]).toBeGreaterThan(t[1]);
        expect(t[1]).toBeGreaterThan(t[2]);
        // Redder than the colour itself: blue and green go first.
        expect(t[0] / t[2]).toBeGreaterThan(SKIN_COLOR[0] / SKIN_COLOR[2]);
    });

    it('is the scatter colour where thin and nothing at full thickness', () => {
        expect(transmittance(0, SKIN_COLOR)).toEqual(SKIN_COLOR.map(v => v));
        expect(transmittance(1, SKIN_COLOR)).toEqual([0, 0, 0]);
    });
});
