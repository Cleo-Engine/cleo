/**
 * The arithmetic of a song's clock, pure: beats and bars in seconds, where a section lies, which rule a move between
 * sections follows, how long until the next beat or bar, and the beats, bars and markers a stretch of playback passes.
 * Positions are SECTION-RELATIVE seconds (0 at the section's first beat) unless they say otherwise.
 */

import type { MusicData, MusicQuantize, MusicSection, MusicTransition } from './musicData';

export const beatSeconds = (d: Pick<MusicData, 'tempo'>): number => 60 / Math.max(1e-3, d.tempo);
export const barSeconds = (d: Pick<MusicData, 'tempo' | 'beatsPerBar'>): number => beatSeconds(d) * Math.max(1, d.beatsPerBar);

/** Song seconds (from bar 1) a section starts at, and its length. */
export const sectionStart = (d: MusicData, s: MusicSection): number => (s.startBar - 1) * barSeconds(d);
export const sectionLength = (d: MusicData, s: MusicSection): number => s.bars * barSeconds(d);

/** The section with this id or name. */
export function sectionNamed(d: MusicData, idOrName: string | null | undefined): MusicSection | null {
    if (!idOrName) return null;
    return d.sections.find(s => s.id === idOrName) ?? d.sections.find(s => s.name === idOrName) ?? null;
}

/** The section the song starts with. */
export const firstSection = (d: MusicData): MusicSection | null => sectionNamed(d, d.start) ?? d.sections[0] ?? null;

/** 1-based bar and beat of the SONG at song seconds `t` (from bar 1). */
export function barBeatAt(d: MusicData, t: number): { bar: number; beat: number } {
    const beat = Math.floor(Math.max(0, t) / beatSeconds(d) + 1e-6);
    const per = Math.max(1, d.beatsPerBar);
    return { bar: Math.floor(beat / per) + 1, beat: (beat % per) + 1 };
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
 * already ON one waits for the following, unless within `epsilon`), or the end of the section.
 */
export function untilBoundary(d: MusicData, section: MusicSection, pos: number, at: MusicQuantize, epsilon = 1e-4): number {
    if (at === 'now') return 0;
    const length = sectionLength(d, section);
    if (at === 'end') return Math.max(0, length - pos);
    const step = at === 'beat' ? beatSeconds(d) : barSeconds(d);
    const next = Math.ceil((pos - epsilon) / step) * step;
    return Math.max(0, Math.min(next, length) - pos);
}

/** A beat, bar or marker passed. */
export interface MusicCrossing {
    kind: 'Beat' | 'Bar' | 'Marker';
    /** Section-relative seconds it falls at. */
    at: number;
    /** 1-based, within the section. */
    bar: number;
    beat: number;
    /** A marker's name. */
    name?: string;
}

/**
 * The beats, bars and markers a stretch of one section's playback passes: those at positions in `(from, to]`, and at
 * `from` itself with `inclusive` (the section's first beat as it starts). In order.
 */
export function crossings(d: MusicData, section: MusicSection, from: number, to: number, inclusive = false): MusicCrossing[] {
    const out: MusicCrossing[] = [];
    if (!(to >= from)) return out;
    const spb = beatSeconds(d), per = Math.max(1, d.beatsPerBar), start = sectionStart(d, section);
    const length = sectionLength(d, section);
    let i = Math.ceil(from / spb - 1e-6);
    if (!inclusive && Math.abs(i * spb - from) < 1e-6) i++;
    for (; i * spb <= to + 1e-9 && i * spb < length - 1e-9; i++) {
        const at = i * spb;
        const bar = Math.floor(i / per) + 1, beat = (i % per) + 1;
        if (beat === 1) out.push({ kind: 'Bar', at, bar, beat });
        out.push({ kind: 'Beat', at, bar, beat });
        // A marker on this beat of the song.
        const songBeat = Math.round((start + at) / spb);
        for (const m of d.markers) {
            if ((m.bar - 1) * per + (m.beat - 1) === songBeat) out.push({ kind: 'Marker', at, bar, beat, name: m.name });
        }
    }
    return out;
}
