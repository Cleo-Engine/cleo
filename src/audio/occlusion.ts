/**
 * Occlusion: a sound behind a wall is muffled and quieter. Each occluding emitter (a Sound node with `occlusion` on)
 * is tested with a ray from the listener to it; what blocks the ray muffles the emitter's voices (a low-pass and a
 * level drop, eased in and out by the voices' own parameters, so a pillar passing by does not click).
 *
 * Rays are a frame budget shared by every emitter (`spatial.occlusionRaysPerFrame`): this picks which emitters are
 * tested this frame, round robin, the ones tested longest ago first, nearer before farther, never one more than ten
 * times a second, and never one that cannot be heard. Pure.
 */

export interface OcclusionCandidate {
    id: string;
    /** Metres from the listener. */
    distance: number;
    /** Whether it could be heard at all (playing, inside its maximum distance). */
    audible: boolean;
    /** Audio-clock seconds it was last tested, -Infinity for never. */
    lastTest: number;
}

/** The shortest time between two tests of one emitter, seconds. */
export const OCCLUSION_MIN_INTERVAL = 0.1;

/** The ids to test this frame, at most `budget` of them. */
export function pickOcclusionTests(candidates: readonly OcclusionCandidate[], now: number, budget: number,
                                   minInterval = OCCLUSION_MIN_INTERVAL): string[] {
    if (budget <= 0) return [];
    return candidates
        .filter(c => c.audible && now - c.lastTest >= minInterval - 1e-9)
        .sort((a, b) => (b.lastTest === a.lastTest ? a.distance - b.distance : a.lastTest - b.lastTest))
        .slice(0, Math.floor(budget))
        .map(c => c.id);
}

/** The low-pass cutoff (Hz) for an occlusion amount 0..1 towards `occludedCutoff`, in octaves. */
export function occlusionCutoff(amount: number, occludedCutoff: number): number {
    const a = Math.min(1, Math.max(0, amount));
    return Math.exp(Math.log(20000) + (Math.log(Math.max(20, occludedCutoff)) - Math.log(20000)) * a);
}

/** The gain (linear) for an occlusion amount 0..1 towards `occludedVolume` dB. */
export function occlusionGain(amount: number, occludedVolume: number): number {
    return Math.pow(10, (Math.min(0, occludedVolume) * Math.min(1, Math.max(0, amount))) / 20);
}
