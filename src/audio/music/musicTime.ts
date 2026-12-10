/**
 * The arithmetic of a piece of music's clock, pure: beats and bars in seconds, where a section lies, which rule a move between
 * sections follows, how long until the next beat or bar, and the beats, bars and event-track events a stretch of
 * playback passes.
 * Positions are SECTION-RELATIVE seconds (0 at the section's first beat) unless they say otherwise.
 *
 * Every beat and bar goes through the music's tempo map (tempoMap.ts), so a piece of music whose tempo or meter changes keeps
 * its beats where they are heard; one that never changes is the constant arithmetic it always was.
 */

import { lowerBound } from '../../core/math';
import type { MusicData, MusicEventTrack, MusicQuantize, MusicSection, MusicTransition } from './musicData';
import { tempoMap, type TempoMap } from './tempoMap';

/** Seconds a beat and a bar last at the music's OPENING tempo and meter (throughout when they never change). */
export const beatSeconds = (d: Pick<MusicData, 'tempo'>): number => 60 / Math.max(1e-3, d.tempo);
export const barSeconds = (d: Pick<MusicData, 'tempo' | 'beatsPerBar'>): number => beatSeconds(d) * Math.max(1, d.beatsPerBar);

/** Music seconds (from bar 1) a section starts at, and its length. */
export function sectionStart(d: MusicData, s: MusicSection): number {
    const map = tempoMap(d);
    return map.constant ? (s.startBar - 1) * barSeconds(d) : map.secondsAtBeat(map.beatAtBar(s.startBar));
}
export function sectionLength(d: MusicData, s: MusicSection): number {
    const map = tempoMap(d);
    if (map.constant) return s.bars * barSeconds(d);
    return map.secondsAtBeat(map.beatAtBar(s.startBar + s.bars)) - map.secondsAtBeat(map.beatAtBar(s.startBar));
}

/** Section-relative seconds the section's bar `bar` (1 its first) starts at. */
function sectionBarAt(d: MusicData, s: MusicSection, bar: number): number {
    const map = tempoMap(d);
    if (map.constant) return (bar - 1) * barSeconds(d);
    return map.secondsAtBeat(map.beatAtBar(s.startBar + bar - 1)) - map.secondsAtBeat(map.beatAtBar(s.startBar));
}

/**
 * The part of a section that goes round when it loops, in section-relative seconds `[start, end)`: from the start of
 * its bar `loopFrom` to the end of its bar `loopTo`, the whole section when they are absent.
 */
export function loopRange(d: MusicData, s: MusicSection): { start: number; end: number } {
    const from = Math.min(Math.max(1, s.loopFrom ?? 1), s.bars);
    const to = Math.min(Math.max(from, s.loopTo ?? s.bars), s.bars);
    return {
        start: from > 1 ? sectionBarAt(d, s, from) : 0,
        end: to < s.bars ? sectionBarAt(d, s, to + 1) : sectionLength(d, s),
    };
}

/**
 * How a looping section plays on from section position `startPos`, in "played" seconds counted from position 0 (the
 * start position plus the time played since): straight on to `firstEnd` (the loop's end, or the section's when it
 * starts past the loop), then round `[loopStart, loopStart + loopLength)` for as long as it plays. Pass 0 is the way
 * in to `firstEnd`; pass k > 0 the k-th time round.
 */
export interface LoopPlan {
    firstEnd: number;
    loopStart: number;
    loopLength: number;
}

export function loopPlan(d: MusicData, s: MusicSection, startPos: number): LoopPlan {
    const r = loopRange(d, s);
    return { firstEnd: startPos < r.end - 1e-9 ? r.end : sectionLength(d, s), loopStart: r.start, loopLength: r.end - r.start };
}

/** The pass `played` seconds fall in (see {@link LoopPlan}). */
export function loopPass(p: LoopPlan, played: number): number {
    if (played < p.firstEnd || !(p.loopLength > 0)) return 0;
    return 1 + Math.floor((played - p.firstEnd) / p.loopLength);
}

/** Where pass `k` starts, in played seconds (pass 0 from position 0, so a played time and a position agree there). */
export const passStart = (p: LoopPlan, k: number): number => (k === 0 ? 0 : p.firstEnd + (k - 1) * p.loopLength);
/** Where pass `k` ends, in played seconds. */
export const passEnd = (p: LoopPlan, k: number): number => p.firstEnd + k * p.loopLength;
/** The section position of pass `k`'s start (a pass after the first starts at the loop's start). */
export const passPosition = (p: LoopPlan, k: number): number => (k === 0 ? 0 : p.loopStart);

/** The section position `played` seconds come to. */
export function loopPosition(p: LoopPlan, played: number): number {
    const k = loopPass(p, played);
    return passPosition(p, k) + (played - passStart(p, k));
}

/** The section with this id or name. */
export function sectionNamed(d: MusicData, idOrName: string | null | undefined): MusicSection | null {
    if (!idOrName) return null;
    return d.sections.find(s => s.id === idOrName) ?? d.sections.find(s => s.name === idOrName) ?? null;
}

/** The section the music starts with. */
export const firstSection = (d: MusicData): MusicSection | null => sectionNamed(d, d.start) ?? d.sections[0] ?? null;

/** 1-based bar and beat of the MUSIC at music seconds `t` (from bar 1). */
export function barBeatAt(d: MusicData, t: number): { bar: number; beat: number } {
    const map = tempoMap(d);
    const beat = Math.floor(map.beatAtSeconds(Math.max(0, t)) + 1e-6);
    const at = map.barAt(beat);
    return { bar: at.bar, beat: Math.round(at.beatInBar) + 1 };
}

/** The default move: on the next bar, cut. */
export const DEFAULT_TRANSITION: Omit<MusicTransition, 'id' | 'from' | 'to'> = { at: 'bar', fade: 0 };

/** The rule a move `from` → `to` follows: an exact one, then from that section to any, then any to that one, then the default. */
export function transitionFor(d: MusicData, from: string | null, to: string): Omit<MusicTransition, 'id' | 'from' | 'to'> {
    const t = (from && d.transitions.find(r => r.from === from && r.to === to))
        ?? (from && d.transitions.find(r => r.from === from && r.to === '*'))
        ?? d.transitions.find(r => r.from === '*' && r.to === to)
        ?? d.transitions.find(r => r.from === '*' && r.to === '*');
    return t ? { at: t.at, fade: t.fade } : DEFAULT_TRANSITION;
}

/**
 * Seconds from section position `pos` to the next boundary `at` asks for: 0 for `now`, the next beat or bar (a position
 * already ON one waits for the following, unless within `epsilon`), or the end of the section. A looping section ends
 * where it goes round: the end of its loop bars.
 */
export function untilBoundary(d: MusicData, section: MusicSection, pos: number, at: MusicQuantize, epsilon = 1e-4): number {
    if (at === 'now') return 0;
    let length = sectionLength(d, section);
    if (section.loop) { const loopEnd = loopRange(d, section).end; if (pos < loopEnd - 1e-9) length = loopEnd; }
    if (at === 'end') return Math.max(0, length - pos);
    const map = tempoMap(d);
    if (map.constant) {
        const step = at === 'beat' ? beatSeconds(d) : barSeconds(d);
        const next = Math.ceil((pos - epsilon) / step) * step;
        return Math.max(0, Math.min(next, length) - pos);
    }
    const start = sectionStart(d, section);
    const here = start + pos;
    const b = map.beatAtSeconds(here - epsilon);
    let nextBeat: number;
    if (at === 'beat') nextBeat = Math.ceil(b - 1e-9);
    else {
        const where = map.barAt(b);
        nextBeat = map.beatAtBar(where.beatInBar > 1e-6 ? where.bar + 1 : where.bar);
    }
    return Math.max(0, Math.min(map.secondsAtBeat(nextBeat) - start, length) - pos);
}

/** A beat or bar passed. */
export interface MusicCrossing {
    kind: 'Beat' | 'Bar';
    /** Section-relative seconds it falls at. */
    at: number;
    /** 1-based, within the section. */
    bar: number;
    beat: number;
}

/**
 * The beats and bars a stretch of one section's playback passes: those at positions in `(from, to]`, and at `from`
 * itself with `inclusive` (the section's first beat as it starts), never one at `until` or past it (where the stretch
 * goes round or on: the section's end by default). In order.
 */
export function crossings(d: MusicData, section: MusicSection, from: number, to: number, inclusive = false, until?: number): MusicCrossing[] {
    const out: MusicCrossing[] = [];
    if (!(to >= from)) return out;
    const map = tempoMap(d);
    if (map.constant) return constantCrossings(d, section, from, to, inclusive, out, until);
    const start = sectionStart(d, section), length = until ?? sectionLength(d, section);
    const at = (musicBeat: number) => map.secondsAtBeat(musicBeat) - start;
    let i = Math.ceil(map.beatAtSeconds(start + from) - 1e-6);
    if (!inclusive && Math.abs(at(i) - from) < 1e-6) i++;
    for (; at(i) <= to + 1e-9 && at(i) < length - 1e-9; i++) {
        const where = map.barAt(i);
        const bar = where.bar - section.startBar + 1, beat = Math.round(where.beatInBar) + 1;
        const t = at(i);
        if (beat === 1) out.push({ kind: 'Bar', at: t, bar, beat });
        out.push({ kind: 'Beat', at: t, bar, beat });
    }
    return out;
}

/** {@link crossings} at one tempo and meter: the arithmetic it always was. */
function constantCrossings(d: MusicData, section: MusicSection, from: number, to: number, inclusive: boolean, out: MusicCrossing[],
                           until?: number): MusicCrossing[] {
    const spb = beatSeconds(d), per = Math.max(1, d.beatsPerBar);
    const length = until ?? sectionLength(d, section);
    let i = Math.ceil(from / spb - 1e-6);
    if (!inclusive && Math.abs(i * spb - from) < 1e-6) i++;
    for (; i * spb <= to + 1e-9 && i * spb < length - 1e-9; i++) {
        const at = i * spb;
        const bar = Math.floor(i / per) + 1, beat = (i % per) + 1;
        if (beat === 1) out.push({ kind: 'Bar', at, bar, beat });
        out.push({ kind: 'Beat', at, bar, beat });
    }
    return out;
}

/** An event track's events in music seconds: when each starts, in track order (which is time order). */
export interface TrackTimes {
    track: MusicEventTrack;
    secs: Float64Array;
}

const trackTimesCache = new WeakMap<readonly MusicEventTrack[], { map: TempoMap; times: TrackTimes[] }>();

/** The music-seconds times of every event track's events, cached per track list and tempo map. */
export function eventTrackTimes(d: MusicData): TrackTimes[] {
    const tracks = d.eventTracks;
    if (!tracks?.length) return NO_TRACKS;
    const map = tempoMap(d);
    const hit = trackTimesCache.get(tracks);
    if (hit && hit.map === map) return hit.times;
    const times = tracks.map(track => {
        const secs = new Float64Array(track.events.length);
        for (let i = 0; i < secs.length; i++) secs[i] = map.secondsAtBeat(track.events[i].beat);
        return { track, secs };
    });
    trackTimesCache.set(tracks, { map, times });
    return times;
}
const NO_TRACKS: TrackTimes[] = [];

/** An event of an event track passed: section-relative seconds it falls at, and which event. */
export interface TrackCrossing {
    at: number;
    track: number;
    index: number;
}

/**
 * The event-track events a stretch of one section's playback passes, by the same rule as {@link crossings}: those at
 * positions in `(from, to]`, and at `from` itself with `inclusive`; never one at `until` (the section's end by default:
 * it is the next pass's start). Each track's in time order, track after track.
 */
export function trackCrossings(d: MusicData, section: MusicSection, from: number, to: number, inclusive = false, until?: number): TrackCrossing[] {
    const tracks = eventTrackTimes(d);
    if (tracks.length === 0 || !(to >= from)) return NO_CROSSINGS;
    const start = sectionStart(d, section), end = start + (until ?? sectionLength(d, section));
    const lo = start + from, hi = Math.min(start + to + 1e-9, end - 1e-9);
    let out: TrackCrossing[] | null = null;
    for (let t = 0; t < tracks.length; t++) {
        const secs = tracks[t].secs;
        let i = lowerBound(secs, lo - 1e-6);
        if (!inclusive) while (i < secs.length && Math.abs(secs[i] - lo) < 1e-6) i++;
        for (; i < secs.length && secs[i] <= hi; i++) (out ??= []).push({ at: secs[i] - start, track: t, index: i });
    }
    return out ?? NO_CROSSINGS;
}
const NO_CROSSINGS: TrackCrossing[] = [];
