import { describe, it, expect } from 'vitest';
import { EFFECT_PARAMS, biquadCoefficients, biquadGainDb, effectResponseDb, compressorOutputDb } from '../src/audio/effectParams';
import { EFFECT_KINDS, defaultEffect, normalizeEffect } from '../src/audio/soundSettings';

// The curves a UI plots for an insert must be the ones the insert plays: a filter's response as Web Audio's
// BiquadFilterNode computes it, a compressor's static curve.

describe('effect parameters', () => {
    it('name a parameter every kind has, inside the range its reader keeps', () => {
        for (const kind of EFFECT_KINDS) {
            const effect = defaultEffect(kind) as Record<string, unknown>;
            for (const spec of EFFECT_PARAMS[kind]) {
                expect(spec.key in effect, `${kind}.${spec.key}`).toBe(true);
                if (spec.kind !== 'float') continue;
                // The UI's range is inside what the reader keeps: both ends read back unchanged.
                for (const end of [spec.min!, spec.max!]) {
                    const read = normalizeEffect({ ...effect, [spec.key]: end }) as Record<string, number>;
                    expect(read[spec.key], `${kind}.${spec.key} = ${end}`).toBeCloseTo(end, 9);
                }
            }
        }
    });
});

describe('responses', () => {
    it('passes a low-pass below its cutoff and cuts above it', () => {
        // A low-pass's Q is in dB in Web Audio: -3.01 dB is the Butterworth 0.707, 3 dB down at the cutoff.
        const c = biquadCoefficients('lowpass', 1000, -3.0103, 0);
        expect(biquadGainDb(c, 50)).toBeCloseTo(0, 1);
        expect(biquadGainDb(c, 1000)).toBeCloseTo(-3.01, 1);
        expect(biquadGainDb(biquadCoefficients('lowpass', 1000, 6, 0), 1000)).toBeCloseTo(6, 3);
        expect(biquadGainDb(c, 10000)).toBeLessThan(-30);
    });

    it('lifts a peak by its gain at its frequency, and leaves a flat EQ flat', () => {
        const c = biquadCoefficients('peaking', 2000, 1, 6);
        expect(biquadGainDb(c, 2000)).toBeCloseTo(6, 3);
        expect(biquadGainDb(c, 50)).toBeCloseTo(0, 1);
        const flat = defaultEffect('eq');
        for (const f of [30, 300, 3000, 15000]) expect(effectResponseDb(flat, f)).toBeCloseTo(0, 6);
        const shelf = { ...flat, low: -12 };
        expect(effectResponseDb(shelf, 30)!).toBeLessThan(-10);
        expect(effectResponseDb(shelf, 10000)!).toBeCloseTo(0, 0);
        expect(effectResponseDb(defaultEffect('delay'), 1000)).toBeNull();
    });

    it('compresses above the threshold by the ratio, through a soft knee', () => {
        expect(compressorOutputDb(-30, -20, 0, 4)).toBe(-30);
        expect(compressorOutputDb(-12, -20, 0, 4)).toBe(-18);
        const knee = [-26, -24, -22, -20, -18, -16, -14].map(x => compressorOutputDb(x, -20, 10, 4));
        for (let i = 1; i < knee.length; i++) expect(knee[i]).toBeGreaterThan(knee[i - 1]);
        expect(compressorOutputDb(-25, -20, 10, 4)).toBeCloseTo(-25, 9);
        expect(compressorOutputDb(-15, -20, 10, 4)).toBeCloseTo(-18.75, 9);
    });
});
