/**
 * A chart's notes on the audio clock: each chart note in each pass of the song that plays it.
 *
 * A chart is written in song beats (from bar 1 beat 1). The music player's timeline says which stretch of the song
 * plays when (a loop going round plays its bars again; a move jumps elsewhere in the song), so a note at song time T
 * is heard in every span that covers T, at `span.ctxStart + (T - span.songStart)`. Charts therefore follow adaptive
 * music: a looping section replays its notes each pass, and a move to another section brings that section's notes.
 *
 * Pure: the tempo map turns beats into seconds, the spans come from `MusicPlayer.timeline`.
 */

import type { MusicChart } from '../music/musicData';
import type { MusicSpan } from '../music/musicPlayer';
import type { TempoMap } from '../music/tempoMap';
import type { NoteInstance } from './judge';

/** A chart's notes in song seconds: start and end (a hold's tail; the start for a tap), in chart order. */
export interface ChartTimes {
    start: Float64Array;
    end: Float64Array;
    /** The longest hold, in seconds: how far back a hold that is still sounding can have started. */
    longest: number;
}

const timesCache = new WeakMap<MusicChart, { map: TempoMap; times: ChartTimes }>();

/** The song-seconds times of a chart's notes, cached per chart object and tempo map. */
export function chartTimes(chart: MusicChart, map: TempoMap): ChartTimes {
    const hit = timesCache.get(chart);
    if (hit && hit.map === map) return hit.times;
    const n = chart.notes.length;
    const start = new Float64Array(n), end = new Float64Array(n);
    let longest = 0;
    for (let i = 0; i < n; i++) {
        const note = chart.notes[i];
        start[i] = map.secondsAtBeat(note.beat);
        end[i] = note.length && note.length > 0 ? map.secondsAtBeat(note.beat + note.length) : start[i];
        longest = Math.max(longest, end[i] - start[i]);
    }
    const times = { start, end, longest };
    timesCache.set(chart, { map, times });
    return times;
}

/** The first index whose start is >= `t` (the notes are in time order). */
function firstAtOrAfter(start: Float64Array, t: number): number {
    let lo = 0, hi = start.length;
    while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (start[mid] < t) lo = mid + 1; else hi = mid;
    }
    return lo;
}

/**
 * Every instance of the chart's notes heard between audio times `from` and `to` (and holds that started earlier and
 * still sound at `from`), in time order.
 */
export function noteInstances(chart: MusicChart, map: TempoMap, spans: readonly MusicSpan[], from: number, to: number): NoteInstance[] {
    const out: NoteInstance[] = [];
    if (chart.notes.length === 0) return out;
    const times = chartTimes(chart, map);
    for (const span of spans) {
        const songEnd = span.songStart + (span.ctxEnd - span.ctxStart);
        // The song stretch of this span that can hold a note heard in [from - longest hold, to].
        const lo = Math.max(span.songStart, span.songStart + (from - span.ctxStart) - times.longest - 1e-9);
        const hi = Math.min(songEnd, span.songStart + (to - span.ctxStart));
        if (!(hi >= lo)) continue;
        for (let i = firstAtOrAfter(times.start, lo); i < chart.notes.length && times.start[i] <= hi; i++) {
            if (times.start[i] >= songEnd) break;
            const note = chart.notes[i];
            const at = span.ctxStart + (times.start[i] - span.songStart);
            const hold = times.end[i] > times.start[i];
            // A hold crossing the span's end (a loop seam, a move) is cut there.
            const end = hold ? Math.min(span.ctxEnd, span.ctxStart + (times.end[i] - span.songStart)) : at;
            if (at > to || end < from) continue;
            out.push({
                key: `${span.serial}.${span.pass}.${i}`, index: i, lane: note.lane, beat: note.beat,
                at, end, hold, scheduled: span.scheduled, ...(note.tag ? { tag: note.tag } : {}),
            });
        }
    }
    out.sort((a, b) => a.at - b.at || a.lane - b.lane);
    return out;
}
