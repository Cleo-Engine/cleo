/**
 * What each insert's parameters are, for a UI to draw without knowing the kinds: label, range, scale and unit, in
 * the order they are shown. And the curves a UI plots for an insert: a filter's or an EQ's frequency response (as Web
 * Audio's BiquadFilterNode computes it) and a compressor's static curve.
 *
 * A leaf like soundSettings.ts: no howler, no Web Audio, so Studio and the node tests read it.
 */

import { EQ_GAIN_LIMIT } from './soundSettings';
import type { EffectKind, FilterKind, SoundEffect } from './soundSettings';

export interface EffectParamSpec {
    key: string;
    label: string;
    kind: 'float' | 'enum';
    min?: number;
    max?: number;
    step?: number;
    /** `log`: each octave the same travel (a frequency). */
    scale?: 'linear' | 'log';
    /** How the value reads and is typed: dB, Hz, seconds, a percentage, a ratio. */
    format?: 'db' | 'hz' | 's' | '%' | 'ratio';
    options?: { value: string; label: string }[];
}

export const EFFECT_LABELS: Record<EffectKind, string> = {
    filter: 'Filter', eq: 'EQ', distortion: 'Distortion', delay: 'Delay', reverb: 'Reverb', compressor: 'Compressor',
};

const hz = (key: string, label: string, min = 20, max = 20000): EffectParamSpec =>
    ({ key, label, kind: 'float', min, max, step: 1, scale: 'log', format: 'hz' });
const db = (key: string, label: string, min: number, max: number, step = 0.5): EffectParamSpec =>
    ({ key, label, kind: 'float', min, max, step, format: 'db' });
const mix = (key = 'mix', label = 'Mix'): EffectParamSpec => ({ key, label, kind: 'float', min: 0, max: 1, step: 0.01, format: '%' });

/** Each kind's parameters, in the order a UI shows them. The ranges are `normalizeEffect`'s. */
export const EFFECT_PARAMS: Record<EffectKind, EffectParamSpec[]> = {
    filter: [
        { key: 'type', label: 'Type', kind: 'enum', options: [
            { value: 'lowpass', label: 'Low-pass' }, { value: 'highpass', label: 'High-pass' }, { value: 'bandpass', label: 'Band-pass' },
        ] },
        hz('frequency', 'Cutoff'),
        { key: 'q', label: 'Q', kind: 'float', min: 0.1, max: 20, step: 0.1 },
    ],
    eq: [
        db('low', 'Low', -EQ_GAIN_LIMIT, EQ_GAIN_LIMIT), hz('lowFrequency', 'Low freq', 20, 1000),
        db('mid', 'Mid', -EQ_GAIN_LIMIT, EQ_GAIN_LIMIT), hz('midFrequency', 'Mid freq', 100, 10000),
        { key: 'midQ', label: 'Mid Q', kind: 'float', min: 0.1, max: 18, step: 0.1 },
        db('high', 'High', -EQ_GAIN_LIMIT, EQ_GAIN_LIMIT), hz('highFrequency', 'High freq', 1000, 20000),
    ],
    distortion: [
        { key: 'drive', label: 'Drive', kind: 'float', min: 0, max: 1, step: 0.01, format: '%' },
        { key: 'oversample', label: 'Oversample', kind: 'enum', options: [
            { value: 'none', label: 'None' }, { value: '2x', label: '2x' }, { value: '4x', label: '4x' },
        ] },
    ],
    delay: [
        { key: 'time', label: 'Time', kind: 'float', min: 0, max: 5, step: 0.005, format: 's' },
        { key: 'feedback', label: 'Feedback', kind: 'float', min: 0, max: 0.95, step: 0.01, format: '%' },
        mix(),
    ],
    reverb: [
        { key: 'decay', label: 'Decay', kind: 'float', min: 0.05, max: 10, step: 0.05, format: 's' },
        { key: 'preDelay', label: 'Pre-delay', kind: 'float', min: 0, max: 0.5, step: 0.005, format: 's' },
        mix(),
    ],
    compressor: [
        db('threshold', 'Threshold', -100, 0, 1),
        { key: 'ratio', label: 'Ratio', kind: 'float', min: 1, max: 20, step: 0.5, format: 'ratio' },
        db('knee', 'Knee', 0, 40, 1),
        { key: 'attack', label: 'Attack', kind: 'float', min: 0, max: 1, step: 0.001, format: 's' },
        { key: 'release', label: 'Release', kind: 'float', min: 0, max: 1, step: 0.005, format: 's' },
    ],
};

// ---------------------------------------------------------------------------------------------------
// Responses
// ---------------------------------------------------------------------------------------------------

type Biquad = { b0: number; b1: number; b2: number; a0: number; a1: number; a2: number };
export type BiquadType = FilterKind | 'lowshelf' | 'highshelf' | 'peaking';

/**
 * A biquad's coefficients as the Web Audio spec defines them (the RBJ cookbook, with a low- or high-pass's Q in dB and
 * shelves at slope 1), for a filter at `frequency` Hz, `q`, `gainDb`, at `sampleRate`.
 */
export function biquadCoefficients(type: BiquadType, frequency: number, q: number, gainDb: number, sampleRate = 48000): Biquad {
    const w0 = 2 * Math.PI * Math.min(frequency, sampleRate / 2 - 1) / sampleRate;
    const cos = Math.cos(w0), sin = Math.sin(w0);
    const A = Math.pow(10, gainDb / 40);
    switch (type) {
        case 'lowpass': {
            const alpha = sin / (2 * Math.pow(10, q / 20));
            return { b0: (1 - cos) / 2, b1: 1 - cos, b2: (1 - cos) / 2, a0: 1 + alpha, a1: -2 * cos, a2: 1 - alpha };
        }
        case 'highpass': {
            const alpha = sin / (2 * Math.pow(10, q / 20));
            return { b0: (1 + cos) / 2, b1: -(1 + cos), b2: (1 + cos) / 2, a0: 1 + alpha, a1: -2 * cos, a2: 1 - alpha };
        }
        case 'bandpass': {
            const alpha = sin / (2 * Math.max(1e-4, q));
            return { b0: alpha, b1: 0, b2: -alpha, a0: 1 + alpha, a1: -2 * cos, a2: 1 - alpha };
        }
        case 'peaking': {
            const alpha = sin / (2 * Math.max(1e-4, q));
            return { b0: 1 + alpha * A, b1: -2 * cos, b2: 1 - alpha * A, a0: 1 + alpha / A, a1: -2 * cos, a2: 1 - alpha / A };
        }
        case 'lowshelf': {
            const alpha = (sin / 2) * Math.SQRT2;
            const s = 2 * Math.sqrt(A) * alpha;
            return {
                b0: A * ((A + 1) - (A - 1) * cos + s), b1: 2 * A * ((A - 1) - (A + 1) * cos), b2: A * ((A + 1) - (A - 1) * cos - s),
                a0: (A + 1) + (A - 1) * cos + s, a1: -2 * ((A - 1) + (A + 1) * cos), a2: (A + 1) + (A - 1) * cos - s,
            };
        }
        case 'highshelf': {
            const alpha = (sin / 2) * Math.SQRT2;
            const s = 2 * Math.sqrt(A) * alpha;
            return {
                b0: A * ((A + 1) + (A - 1) * cos + s), b1: -2 * A * ((A - 1) + (A + 1) * cos), b2: A * ((A + 1) + (A - 1) * cos - s),
                a0: (A + 1) - (A - 1) * cos + s, a1: 2 * ((A - 1) - (A + 1) * cos), a2: (A + 1) - (A - 1) * cos - s,
            };
        }
    }
}

/** A biquad's gain at `frequency` Hz, in dB. */
export function biquadGainDb(c: Biquad, frequency: number, sampleRate = 48000): number {
    const w = 2 * Math.PI * frequency / sampleRate;
    const cos1 = Math.cos(w), sin1 = Math.sin(w), cos2 = Math.cos(2 * w), sin2 = Math.sin(2 * w);
    const nr = c.b0 + c.b1 * cos1 + c.b2 * cos2, ni = -(c.b1 * sin1 + c.b2 * sin2);
    const dr = c.a0 + c.a1 * cos1 + c.a2 * cos2, di = -(c.a1 * sin1 + c.a2 * sin2);
    const mag = Math.sqrt((nr * nr + ni * ni) / Math.max(1e-30, dr * dr + di * di));
    return 20 * Math.log10(Math.max(1e-12, mag));
}

/**
 * The frequency response of a filter or an EQ insert at `frequency` Hz, in dB; null for a kind that has none worth
 * plotting.
 */
export function effectResponseDb(effect: SoundEffect, frequency: number, sampleRate = 48000): number | null {
    if (effect.kind === 'filter') return biquadGainDb(biquadCoefficients(effect.type, effect.frequency, effect.q, 0, sampleRate), frequency, sampleRate);
    if (effect.kind === 'eq') {
        return biquadGainDb(biquadCoefficients('lowshelf', effect.lowFrequency, 0, effect.low, sampleRate), frequency, sampleRate)
            + biquadGainDb(biquadCoefficients('peaking', effect.midFrequency, effect.midQ, effect.mid, sampleRate), frequency, sampleRate)
            + biquadGainDb(biquadCoefficients('highshelf', effect.highFrequency, 0, effect.high, sampleRate), frequency, sampleRate);
    }
    return null;
}

/** A compressor's static curve: the output level for an input level, both dB (soft knee as the spec's). */
export function compressorOutputDb(inputDb: number, threshold: number, knee: number, ratio: number): number {
    const r = Math.max(1, ratio);
    const half = Math.max(0, knee) / 2;
    if (inputDb <= threshold - half) return inputDb;
    if (half > 0 && inputDb < threshold + half) {
        const over = inputDb - threshold + half;
        return inputDb + (1 / r - 1) * over * over / (2 * knee);
    }
    return threshold + (inputDb - threshold) / r;
}
