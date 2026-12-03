/**
 * A PLACE's reverb: how long it rings, how soon the first reflections come back, how dark the tail is, and how much
 * of it reaches the ear. What reverb zones and the project's default environment set, and what the environment aux
 * (environment.ts) plays. Distinct from a sample's own reverb insert, which belongs to the sound, not the place.
 *
 * Pure: presets, a tolerant reader, and blending over zone weights.
 */

import { clamp, finiteOr } from '../core/math';

export interface EnvironmentParams {
    /** Seconds the tail rings. */
    decay: number;
    /** Seconds before the tail starts: a bigger room comes back later. */
    preDelay: number;
    /** Hz: the tail's highs are cut above this (a soft furnished room, a cave's damp stone). */
    damping: number;
    /** dB: how much of the reverb is heard. At `ENVIRONMENT_SILENT` there is none. */
    wet: number;
}

/** A wet level at or below this is no reverb at all (the environment stage can come out of the graph). */
export const ENVIRONMENT_SILENT = -60;

export const ENVIRONMENT_NONE: EnvironmentParams = { decay: 0.5, preDelay: 0, damping: 8000, wet: -80 };

export interface ReverbPreset { id: string; label: string; params: EnvironmentParams }

/** The places a zone or the project's default can be, by id. `none` is no reverb. */
export const REVERB_PRESETS: readonly ReverbPreset[] = [
    { id: 'none', label: 'None', params: ENVIRONMENT_NONE },
    { id: 'room', label: 'Room', params: { decay: 0.6, preDelay: 0.008, damping: 6000, wet: -14 } },
    { id: 'hall', label: 'Hall', params: { decay: 2.2, preDelay: 0.025, damping: 7000, wet: -12 } },
    { id: 'corridor', label: 'Corridor', params: { decay: 1.2, preDelay: 0.012, damping: 5000, wet: -11 } },
    { id: 'cave', label: 'Cave', params: { decay: 3.5, preDelay: 0.04, damping: 3500, wet: -9 } },
    { id: 'cathedral', label: 'Cathedral', params: { decay: 6, preDelay: 0.06, damping: 6000, wet: -10 } },
    { id: 'forest', label: 'Forest', params: { decay: 0.9, preDelay: 0.02, damping: 4000, wet: -20 } },
    { id: 'underwater', label: 'Underwater', params: { decay: 1.6, preDelay: 0.005, damping: 700, wet: -6 } },
];

export function reverbPreset(id: string): ReverbPreset | undefined {
    return REVERB_PRESETS.find(p => p.id === id);
}

/** Read params from anything, each inside its range; what is missing comes from `fallback`. */
export function parseEnvironmentParams(raw: unknown, fallback: EnvironmentParams = ENVIRONMENT_NONE): EnvironmentParams {
    const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<EnvironmentParams>;
    return {
        decay: clamp(finiteOr(r.decay, fallback.decay), 0.1, 12),
        preDelay: clamp(finiteOr(r.preDelay, fallback.preDelay), 0, 0.3),
        damping: clamp(finiteOr(r.damping, fallback.damping), 200, 20000),
        wet: clamp(finiteOr(r.wet, fallback.wet), -80, 6),
    };
}

/**
 * A place's reverb as a project or a zone stores it: a preset by id, or `custom` with params of its own. Absent or
 * unreadable: `none`.
 */
export type EnvironmentSetting = { preset: string; params?: EnvironmentParams };

export function parseEnvironmentSetting(raw: unknown): EnvironmentSetting {
    const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
    const preset = typeof r.preset === 'string' && (r.preset === 'custom' || reverbPreset(r.preset)) ? r.preset : 'none';
    return preset === 'custom' ? { preset, params: parseEnvironmentParams(r.params, reverbPreset('room')!.params) } : { preset };
}

/** The params a setting plays. */
export function environmentOf(setting: EnvironmentSetting): EnvironmentParams {
    if (setting.preset === 'custom' && setting.params) return setting.params;
    return reverbPreset(setting.preset)?.params ?? ENVIRONMENT_NONE;
}

/**
 * Blend `layers` over `base` in order, each by its weight (0..1): the decay and the damping in log space (an octave
 * is an octave), the pre-delay linearly, and the wet level in dB, except that blending towards silence fades the gain
 * rather than the decibels, so a zone's edge sounds like walking out of it rather than like a cliff.
 */
export function blendEnvironments(base: EnvironmentParams, layers: readonly { params: EnvironmentParams; weight: number }[]): EnvironmentParams {
    let out = { ...base };
    for (const { params, weight } of layers) {
        const w = clamp(weight, 0, 1);
        if (w <= 0) continue;
        const log = (a: number, b: number) => Math.exp(Math.log(a) + (Math.log(b) - Math.log(a)) * w);
        const gain = (db: number) => (db <= -80 ? 0 : Math.pow(10, db / 20));
        const wetGain = gain(out.wet) + (gain(params.wet) - gain(out.wet)) * w;
        out = {
            decay: log(out.decay, params.decay),
            preDelay: out.preDelay + (params.preDelay - out.preDelay) * w,
            damping: log(out.damping, params.damping),
            wet: wetGain > 0 ? Math.max(-80, 20 * Math.log10(wetGain)) : -80,
        };
    }
    return out;
}

/** How many decay steps the environment's impulses are cut into, from 0.1 s to 12 s, evenly in log space. */
export const DECAY_STEPS = 24;
const DECAY_MIN = 0.1, DECAY_MAX = 12;

/** The step (0..DECAY_STEPS-1) a decay falls in. */
export function decayStep(decay: number): number {
    const t = Math.log(clamp(decay, DECAY_MIN, DECAY_MAX) / DECAY_MIN) / Math.log(DECAY_MAX / DECAY_MIN);
    return Math.round(t * (DECAY_STEPS - 1));
}

/** The decay a step plays. */
export function stepDecay(step: number): number {
    return DECAY_MIN * Math.pow(DECAY_MAX / DECAY_MIN, clamp(step, 0, DECAY_STEPS - 1) / (DECAY_STEPS - 1));
}

/**
 * The step to play for `decay` given the one playing: it only moves once the decay is past the middle of the next
 * step by a margin, so a zone's edge does not flip between two impulses every frame.
 */
export function decayStepWithHysteresis(decay: number, current: number | null): number {
    const want = decayStep(decay);
    if (current === null || want === current) return want;
    const stepWidth = Math.log(DECAY_MAX / DECAY_MIN) / (DECAY_STEPS - 1);
    const distance = Math.abs(Math.log(clamp(decay, DECAY_MIN, DECAY_MAX)) - Math.log(stepDecay(current)));
    return distance > stepWidth * 0.75 ? want : current;
}
