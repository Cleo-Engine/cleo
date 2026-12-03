/**
 * A piece of adaptive music (`.music` in Studio): stems on one clock (all aligned to bar 1, played together), sections
 * of bars that loop or lead on, the rules for moving between them on the beat or the bar, markers that fire events, and
 * stingers laid over the top. Pure data and a tolerant parse; musicTime.ts does the arithmetic, musicPlayer.ts plays it.
 */

import { clamp, finiteOr } from '../../core/math';

/** When a change lands: at once, on the next beat, the next bar, or the end of the section playing. */
export type MusicQuantize = 'now' | 'beat' | 'bar' | 'end';
export const MUSIC_QUANTIZE: readonly MusicQuantize[] = ['now', 'beat', 'bar', 'end'];

/** One stem: a sample playing along the whole song, from bar 1 at the song's offset into it. */
export interface MusicStem {
    id: string;
    name: string;
    sampleId: string;
    /** dB. */
    volume: number;
    /** Heard only while the node's intensity is within [lo, hi] (0..1); absent: always. */
    intensity?: [number, number];
}

export interface MusicSection {
    id: string;
    name: string;
    /** 1-based. */
    startBar: number;
    bars: number;
    /** Plays again from its start at its end, until something moves on. */
    loop: boolean;
    /** Not looping: the section that follows at its end (an id); null: the music ends there. */
    next: string | null;
}

export interface MusicMarker {
    id: string;
    name: string;
    /** 1-based bar and beat of the song. */
    bar: number;
    beat: number;
}

/** How a move from one section to another goes. `'*'` stands for any. */
export interface MusicTransition {
    id: string;
    from: string;
    to: string;
    at: MusicQuantize;
    /** Seconds the old section fades out and the new one in over; 0 cuts. */
    fade: number;
}

/** A short piece laid over the music on the beat or the bar: a hit, a sting, a flourish. */
export interface MusicStinger {
    id: string;
    name: string;
    sampleId: string;
    /** '' the whole sample, a slice's name. */
    slice: string;
    at: Exclude<MusicQuantize, 'end'>;
    /** dB. */
    volume: number;
}

export interface MusicData {
    /** Beats per minute. */
    tempo: number;
    beatsPerBar: number;
    /** Seconds into every stem bar 1 beat 1 is at. */
    offset: number;
    /** The section it starts with (an id); null: the first. */
    start: string | null;
    stems: MusicStem[];
    sections: MusicSection[];
    markers: MusicMarker[];
    transitions: MusicTransition[];
    stingers: MusicStinger[];
}

let counter = 0;
/** A short id for a new part of a song. */
export function musicPartId(prefix: string): string {
    counter = (counter + 1) % 1e6;
    return `${prefix}-${Date.now().toString(36)}${counter.toString(36)}`;
}

/** A song with nothing in it but one 8-bar looping section. */
export function defaultMusic(): MusicData {
    return {
        tempo: 120, beatsPerBar: 4, offset: 0, start: 'main',
        stems: [],
        sections: [{ id: 'main', name: 'Main', startBar: 1, bars: 8, loop: true, next: null }],
        markers: [], transitions: [], stingers: [],
    };
}

const str = (v: unknown, fallback = ''): string => (typeof v === 'string' ? v : fallback);
const list = (v: unknown): any[] => (Array.isArray(v) ? v : []);
const quantize = (v: unknown, fallback: MusicQuantize): MusicQuantize =>
    (MUSIC_QUANTIZE as readonly string[]).includes(v as string) ? v as MusicQuantize : fallback;

/** Read a song from anything: a missing or partial one reads as the parts it has, every number clamped. */
export function parseMusic(raw: unknown): MusicData {
    const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
    const seen = new Set<string>();
    const id = (v: unknown, prefix: string): string => {
        let s = str(v);
        if (!s || seen.has(s)) s = musicPartId(prefix);
        seen.add(s);
        return s;
    };
    const stems: MusicStem[] = list(r.stems).filter(s => s && typeof s.sampleId === 'string' && s.sampleId).map(s => {
        const range = Array.isArray(s.intensity) && s.intensity.length === 2
            ? [clamp(finiteOr(s.intensity[0], 0), 0, 1), clamp(finiteOr(s.intensity[1], 1), 0, 1)] as [number, number] : undefined;
        return {
            id: id(s.id, 'stem'), name: str(s.name, 'Stem') || 'Stem', sampleId: s.sampleId,
            volume: clamp(finiteOr(s.volume, 0), -60, 12),
            ...(range ? { intensity: [Math.min(range[0], range[1]), Math.max(range[0], range[1])] as [number, number] } : {}),
        };
    });
    const sections: MusicSection[] = list(r.sections).filter(s => s && typeof s === 'object').map(s => ({
        id: id(s.id, 'section'), name: str(s.name, 'Section') || 'Section',
        startBar: Math.max(1, Math.round(finiteOr(s.startBar, 1))),
        bars: Math.max(1, Math.round(finiteOr(s.bars, 4))),
        loop: s.loop !== false,
        next: typeof s.next === 'string' && s.next ? s.next : null,
    }));
    const sectionIds = new Set(sections.map(s => s.id));
    for (const s of sections) if (s.next && !sectionIds.has(s.next)) s.next = null;
    const markers: MusicMarker[] = list(r.markers).filter(m => m && typeof m === 'object').map(m => ({
        id: id(m.id, 'marker'), name: str(m.name, 'Marker') || 'Marker',
        bar: Math.max(1, Math.round(finiteOr(m.bar, 1))), beat: Math.max(1, Math.round(finiteOr(m.beat, 1))),
    }));
    const transitions: MusicTransition[] = list(r.transitions).filter(t => t && typeof t === 'object').map(t => ({
        id: id(t.id, 'transition'), from: str(t.from, '*') || '*', to: str(t.to, '*') || '*',
        at: quantize(t.at, 'bar'), fade: clamp(finiteOr(t.fade, 0), 0, 30),
    }));
    const stingers: MusicStinger[] = list(r.stingers).filter(s => s && typeof s.sampleId === 'string' && s.sampleId).map(s => ({
        id: id(s.id, 'stinger'), name: str(s.name, 'Stinger') || 'Stinger', sampleId: s.sampleId, slice: str(s.slice),
        at: quantize(s.at, 'beat') === 'end' ? 'bar' : quantize(s.at, 'beat') as Exclude<MusicQuantize, 'end'>,
        volume: clamp(finiteOr(s.volume, 0), -60, 12),
    }));
    const start = typeof r.start === 'string' && sectionIds.has(r.start) ? r.start : (sections[0]?.id ?? null);
    return {
        tempo: clamp(finiteOr(r.tempo, 120), 20, 400),
        beatsPerBar: Math.round(clamp(finiteOr(r.beatsPerBar, 4), 1, 16)),
        offset: clamp(finiteOr(r.offset, 0), 0, 600),
        start, stems, sections, markers, transitions, stingers,
    };
}

/** Every sample a song plays: its stems and stingers. */
export function musicSampleIds(data: Pick<MusicData, 'stems' | 'stingers'>): string[] {
    const out = new Set<string>();
    for (const s of data.stems) out.add(s.sampleId);
    for (const s of data.stingers) out.add(s.sampleId);
    return [...out];
}
