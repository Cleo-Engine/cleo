/**
 * A piece of music's tempo map: where every beat and bar falls in seconds when the tempo or the meter changes along the way.
 *
 * Beats are counted from 0 at bar 1 beat 1 (a "music beat"), and may be fractional: 4.5 is halfway between the fifth
 * and sixth beat. Seconds are music seconds, from bar 1 beat 1 too. A tempo change takes effect AT its beat (the beat
 * before it is still the old length); a meter change at the start of its bar. With neither, every function below is
 * the constant-tempo arithmetic the music clock always used, to the last bit that matters.
 *
 * Pure, and cached per music object (a piece of music is replaced, never edited in place, on every Studio edit).
 */

import type { MusicData } from './musicData';

/** What a tempo map is read from. */
export type TempoSource = Pick<MusicData, 'tempo' | 'beatsPerBar'> & Partial<Pick<MusicData, 'tempoChanges' | 'meterChanges'>>;

export interface TempoMap {
    /** Whether the tempo and meter never change: one beat length, one bar length throughout. */
    readonly constant: boolean;
    /** Music seconds at music beat `beat` (beats past the last change run on at its tempo; before 0, at the first). */
    secondsAtBeat(beat: number): number;
    /** Music beat (fractional) at music seconds `t`. */
    beatAtSeconds(t: number): number;
    /** Music beat bar `bar` (1-based; fractional bars run on in that bar's meter) starts at. */
    beatAtBar(bar: number): number;
    /** The bar (1-based) a music beat falls in, how far into it (beats, from 0) and that bar's beats. */
    barAt(beat: number): { bar: number; beatInBar: number; beatsPerBar: number };
    /** Beats per minute at a music beat. */
    bpmAt(beat: number): number;
}

interface TempoSeg { beat: number; bpm: number; sec: number }
interface MeterSeg { bar: number; beat: number; per: number }

/** The last index in `list` whose `key` is <= `value` (0 when none: the first segment runs back before it). */
function lastAtOrBefore<T>(list: readonly T[], key: (item: T) => number, value: number): number {
    let lo = 0, hi = list.length - 1, found = 0;
    while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        if (key(list[mid]) <= value) { found = mid; lo = mid + 1; } else hi = mid - 1;
    }
    return found;
}

function build(d: TempoSource): TempoMap {
    const tempo = Math.max(1e-3, d.tempo);
    const per0 = Math.max(1, d.beatsPerBar);
    const tempos: TempoSeg[] = [{ beat: 0, bpm: tempo, sec: 0 }];
    for (const c of d.tempoChanges ?? []) {
        if (!(c.beat > 0) || !(c.bpm > 0)) continue;
        const prev = tempos[tempos.length - 1];
        if (c.beat <= prev.beat) { prev.bpm = c.bpm; continue; }
        tempos.push({ beat: c.beat, bpm: c.bpm, sec: prev.sec + (c.beat - prev.beat) * 60 / prev.bpm });
    }
    const meters: MeterSeg[] = [{ bar: 1, beat: 0, per: per0 }];
    for (const c of d.meterChanges ?? []) {
        if (!(c.bar > 1) || !(c.beatsPerBar >= 1)) continue;
        const prev = meters[meters.length - 1];
        if (c.bar <= prev.bar) { prev.per = c.beatsPerBar; continue; }
        meters.push({ bar: c.bar, beat: prev.beat + (c.bar - prev.bar) * prev.per, per: c.beatsPerBar });
    }
    const constant = tempos.length === 1 && meters.length === 1;
    // One tempo: the arithmetic the music clock always did (a beat's length, times the beat), bit for bit.
    const spb = 60 / tempo;

    const secondsAtBeat = (beat: number): number => {
        if (tempos.length === 1) return beat * spb;
        const s = tempos[lastAtOrBefore(tempos, x => x.beat, beat)];
        return s.sec + (beat - s.beat) * 60 / s.bpm;
    };
    const beatAtSeconds = (t: number): number => {
        if (tempos.length === 1) return t / spb;
        const s = tempos[lastAtOrBefore(tempos, x => x.sec, t)];
        return s.beat + (t - s.sec) * s.bpm / 60;
    };
    const beatAtBar = (bar: number): number => {
        if (meters.length === 1) return (bar - 1) * per0;
        const m = meters[lastAtOrBefore(meters, x => x.bar, bar)];
        return m.beat + (bar - m.bar) * m.per;
    };
    const barAt = (beat: number): { bar: number; beatInBar: number; beatsPerBar: number } => {
        const m = meters.length === 1 ? meters[0] : meters[lastAtOrBefore(meters, x => x.beat, beat)];
        const into = beat - m.beat;
        const bars = Math.floor(into / m.per + 1e-9);
        return { bar: m.bar + bars, beatInBar: Math.max(0, into - bars * m.per), beatsPerBar: m.per };
    };
    const bpmAt = (beat: number): number => tempos[lastAtOrBefore(tempos, x => x.beat, beat)].bpm;
    return { constant, secondsAtBeat, beatAtSeconds, beatAtBar, barAt, bpmAt };
}

interface Cached { map: TempoMap; tempo: number; per: number; tempos: unknown; meters: unknown }
const cache = new WeakMap<object, Cached>();

/** The tempo map of a piece of music, built once per music object (and again if its tempo fields are replaced). */
export function tempoMap(d: TempoSource): TempoMap {
    const hit = cache.get(d);
    if (hit && hit.tempo === d.tempo && hit.per === d.beatsPerBar && hit.tempos === d.tempoChanges && hit.meters === d.meterChanges)
        return hit.map;
    const map = build(d);
    cache.set(d, { map, tempo: d.tempo, per: d.beatsPerBar, tempos: d.tempoChanges, meters: d.meterChanges });
    return map;
}
