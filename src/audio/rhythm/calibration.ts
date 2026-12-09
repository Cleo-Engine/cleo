/**
 * The player's timing calibration, without its screen: a click track on the audio clock, taps against it for the
 * audio offset, and a flash against it for the visual one. Pure arithmetic on audio-clock times, so it is tested
 * without a context, a DOM or a frame; the screen (modules/gameUi/rhythmCalibration.ts) drives it.
 *
 *   * AUDIO. The player taps along to the clicks. Each tap is turned into the audio-clock time they heard as they
 *     tapped (AudioClock.ctxAtPerf of its timeStamp), and its distance to the nearest click is how late they were.
 *     The first few taps are warm-up; of the rest, those far from the others are dropped and the median of what is
 *     left is the audio offset: the delay between hearing and pressing that the clock cannot see.
 *   * VISUAL. A flash is drawn while the time being SEEN (heard + the visual offset) is within the first 80 ms after
 *     a click; the player moves the offset until the flash and the click land together. Notes use the same sum.
 */

import { mad, median } from '../../core/math';

/** What a tap test found: the offset (s), how spread the taps were (s, median absolute deviation), and the counts. */
export interface TapFit {
    offset: number;
    spread: number;
    used: number;
    rejected: number;
}

/** The last index in sorted `list` whose value is <= `t`, or -1. */
function lastAtOrBefore(list: readonly number[], t: number): number {
    let lo = 0, hi = list.length - 1, found = -1;
    while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        if (list[mid] <= t) { found = mid; lo = mid + 1; } else hi = mid - 1;
    }
    return found;
}

/**
 * The offset of `taps` against `clicks` (both audio-clock seconds, the clicks in order): each tap against its nearest
 * click, the first `warmup` taps left out, taps further than `reach` from any click and those more than three median
 * absolute deviations (at least `floor`) from the median dropped. Null with fewer than `minTaps` left.
 */
export function tapOffset(clicks: readonly number[], taps: readonly number[], options: {
    warmup?: number; reach?: number; floor?: number; minTaps?: number;
} = {}): TapFit | null {
    const warmup = options.warmup ?? 4, reach = options.reach ?? 0.3, floor = options.floor ?? 0.02, minTaps = options.minTaps ?? 4;
    if (!clicks.length) return null;
    const deltas: number[] = [];
    let rejected = 0;
    for (const tap of [...taps].sort((a, b) => a - b).slice(warmup)) {
        const i = lastAtOrBefore(clicks, tap);
        const before = i >= 0 ? tap - clicks[i] : Infinity;
        const after = i + 1 < clicks.length ? clicks[i + 1] - tap : Infinity;
        const d = before <= after ? before : -after;
        if (Math.abs(d) > reach) { rejected++; continue; }
        deltas.push(d);
    }
    if (deltas.length < minTaps) return null;
    const mid = median(deltas);
    const spread = mad(deltas);
    const keep = deltas.filter(d => Math.abs(d - mid) <= Math.max(3 * spread, floor));
    rejected += deltas.length - keep.length;
    if (keep.length < minTaps) return null;
    return { offset: median(keep), spread: mad(keep), used: keep.length, rejected };
}

export type CalibrationStep = 'audio' | 'visual' | 'done';

export interface CalibrationOptions {
    /** The steps to take, in order (default both). */
    steps?: readonly ('audio' | 'visual')[];
    /** Taps the audio step collects, warm-up included (default 16). */
    taps?: number;
    /** Taps at the start left out (default 4). */
    warmup?: number;
    /** The click track's tempo (default 100). */
    bpm?: number;
    /** Where the visual step's slider starts, in ms (default the player's current visual offset). */
    visualOffset?: number;
    /** Where the audio offset starts, ms, kept when the audio step is skipped. */
    audioOffset?: number;
}

/** Seconds a flash stays lit after its click. */
export const FLASH_SECONDS = 0.08;
/** Taps further apart than this (s, median absolute deviation) are too unsteady to trust: the step starts over. */
export const MAX_TAP_SPREAD = 0.04;

/** One calibration, stepped by its screen: the click track, the taps, the flash, the result. */
export class CalibrationSession {
    public readonly steps: readonly ('audio' | 'visual')[];
    public readonly bpm: number;
    public readonly interval: number;
    public readonly tapsWanted: number;
    public readonly warmup: number;
    /** Audio-clock time of the first click. */
    public readonly start: number;
    private _stepIndex = 0;
    private _taps: number[] = [];
    private _fit: TapFit | null = null;
    /** The audio step was taken again (the taps were too unsteady). */
    public retries = 0;
    /** Milliseconds. */
    public audioOffset: number;
    public visualOffset: number;

    constructor(start: number, options: CalibrationOptions = {}) {
        const steps = (options.steps ?? ['audio', 'visual']).filter((s, i, all) => (s === 'audio' || s === 'visual') && all.indexOf(s) === i);
        this.steps = steps.length ? steps : ['audio', 'visual'];
        this.bpm = Math.min(240, Math.max(40, options.bpm ?? 100));
        this.interval = 60 / this.bpm;
        this.warmup = Math.max(0, Math.round(options.warmup ?? 4));
        this.tapsWanted = Math.max(this.warmup + 4, Math.round(options.taps ?? 16));
        this.start = start;
        this.audioOffset = options.audioOffset ?? 0;
        this.visualOffset = options.visualOffset ?? 0;
    }

    public get step(): CalibrationStep { return this.steps[this._stepIndex] ?? 'done'; }
    /** Taps so far in the audio step, warm-up included. */
    public get tapCount(): number { return this._taps.length; }
    /** What the last complete tap test found. */
    public get fit(): TapFit | null { return this._fit; }

    /** Audio-clock time of click `k` (from 0), and whether it is the first beat of a bar of four. */
    public clickAt(k: number): number { return this.start + k * this.interval; }
    public accented(k: number): boolean { return k % 4 === 0; }

    /** The clicks to have scheduled by audio time `until` (from the first not yet past `from`). */
    public clicksBetween(from: number, until: number): number[] {
        const out: number[] = [];
        let k = Math.max(0, Math.ceil((from - this.start) / this.interval - 1e-9));
        for (; this.clickAt(k) <= until; k++) out.push(k);
        return out;
    }

    /**
     * A tap, at the audio-clock time the player heard as they tapped. In the audio step: counted, and once there are
     * enough, fitted; a steady fit moves on to the next step, an unsteady one starts the taps over. Returns whether it
     * finished the audio step.
     */
    public tap(heardAt: number): boolean {
        if (this.step !== 'audio' || heardAt < this.start - this.interval / 2) return false;
        this._taps.push(heardAt);
        if (this._taps.length < this.tapsWanted) return false;
        const clicks: number[] = [];
        const last = Math.max(...this._taps) + this.interval;
        for (let k = 0; this.clickAt(k) <= last; k++) clicks.push(this.clickAt(k));
        const fit = tapOffset(clicks, this._taps, { warmup: this.warmup, reach: this.interval / 2 });
        this._taps = [];
        if (!fit || fit.spread > MAX_TAP_SPREAD) { this.retries++; return false; }
        this._fit = fit;
        this.audioOffset = Math.round(fit.offset * 1000);
        this._stepIndex++;
        return true;
    }

    /** Whether the flash shows for the time being seen now (the heard time plus the visual offset). */
    public flashOn(heard: number): boolean {
        const seen = heard + this.visualOffset / 1000;
        if (seen < this.start) return false;
        const k = Math.floor((seen - this.start) / this.interval + 1e-9);
        return seen - this.clickAt(k) < FLASH_SECONDS;
    }

    /** End the visual step (the player is satisfied), or skip whatever step is on. */
    public next(): void { if (this._stepIndex < this.steps.length) this._stepIndex++; }

    /** The offsets found, in ms: what is saved. */
    public get result(): { audioOffset: number; visualOffset: number } {
        return { audioOffset: Math.round(this.audioOffset), visualOffset: Math.round(this.visualOffset) };
    }
}
