/**
 * A piece of adaptive music (`.music` in Studio): stems on one clock (all aligned to bar 1, played together), sections
 * of bars that loop or lead on, the rules for moving between them on the beat or the bar, event tracks whose events
 * fire on a channel each as the music passes them, and stingers laid over the top. Pure data and a tolerant parse;
 * musicTime.ts does the arithmetic, musicPlayer.ts plays it.
 */

import { clamp, finiteOr } from '../../core/math';
import { tempoMap } from './tempoMap';

/** When a change lands: at once, on the next beat, the next bar, or the end of the section playing. */
export type MusicQuantize = 'now' | 'beat' | 'bar' | 'end';
export const MUSIC_QUANTIZE: readonly MusicQuantize[] = ['now', 'beat', 'bar', 'end'];

/** One stem: a sample playing along the whole piece, from bar 1 at the music's offset into it. */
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
    /** Plays again from its start at its end, until something moves on (from `loopFrom` to `loopTo`, when they say). */
    loop: boolean;
    /**
     * Looping, the bars that go round, counted from 1 at the section's first bar: from bar `loopFrom` to the end of bar
     * `loopTo`. The bars before `loopFrom` play once on the way in (an intro); those after `loopTo` are not played while
     * it loops. Absent: from its first bar, and to its last.
     */
    loopFrom?: number;
    loopTo?: number;
    /** Not looping: the section that follows at its end (an id); null: the music ends there. */
    next: string | null;
}

/**
 * One event of an event track: fired, by its name, as the music passes its beat (every pass of a looping section that
 * holds it). A name that says a channel (`'fx:Flash'`) fires there instead of on its track's.
 */
export interface MusicTrackEvent {
    /** Music beat (from 0 at bar 1 beat 1; 4.5 is halfway between the fifth and sixth beat). */
    beat: number;
    name: string;
    /** Beats it lasts (a light held, a strobe running): passed on with it; absent: a moment. */
    length?: number;
    /** A value of the application's own passed on with it: a colour, an intensity, which enemy. */
    value?: string | number;
}

/**
 * A lane of events of the music, all sent on one event channel: a light show on `lights`, spawns on `enemies`. An
 * application listens to the channel (`@onEvent('lights:*')`) or to one event (`@onEvent('lights:Flash')`).
 */
export interface MusicEventTrack {
    id: string;
    name: string;
    /** The event channel its events fire on; '' (or one that can't name a channel): the Music node's. */
    channel: string;
    /** In time order, one per beat and name. */
    events: MusicTrackEvent[];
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

/**
 * The tempo changing along the music: from music beat `beat` (counted from 0 at bar 1 beat 1, fractional allowed) it
 * plays at `bpm`. The music's own `tempo` is the opening one.
 */
export interface MusicTempoChange {
    beat: number;
    bpm: number;
}

/** The meter changing along the music: from bar `bar` (1-based, at least 2) a bar has `beatsPerBar` beats. */
export interface MusicMeterChange {
    bar: number;
    beatsPerBar: number;
}

export interface MusicData {
    /** Beats per minute (at the start, when the tempo changes). */
    tempo: number;
    beatsPerBar: number;
    /** Seconds into every stem bar 1 beat 1 is at. */
    offset: number;
    /** The section it starts with (an id); null: the first. */
    start: string | null;
    stems: MusicStem[];
    sections: MusicSection[];
    transitions: MusicTransition[];
    stingers: MusicStinger[];
    /** Where the tempo changes, in order; absent: one tempo throughout. */
    tempoChanges?: MusicTempoChange[];
    /** Where the meter changes, in bar order; absent: one meter throughout. */
    meterChanges?: MusicMeterChange[];
    /** Event tracks: what the music fires, each track on its channel; absent: none. */
    eventTracks?: MusicEventTrack[];
}

/** At most this many event tracks in a piece of music, and events in a track. */
export const MAX_EVENT_TRACKS = 32;
export const MAX_TRACK_EVENTS = 10_000;

/** Beats are kept to a millionth: what a grid places lands exactly, and a file never shows 0.30000000000000004. */
const beatOf = (v: number): number => Math.round(v * 1e6) / 1e6;

let counter = 0;
/** A short id for a new part of a piece of music. */
export function musicPartId(prefix: string): string {
    counter = (counter + 1) % 1e6;
    return `${prefix}-${Date.now().toString(36)}${counter.toString(36)}`;
}

/** A piece of music with nothing in it but one 8-bar looping section. */
export function defaultMusic(): MusicData {
    return {
        tempo: 120, beatsPerBar: 4, offset: 0, start: 'main',
        stems: [],
        sections: [{ id: 'main', name: 'Main', startBar: 1, bars: 8, loop: true, next: null }],
        transitions: [], stingers: [],
    };
}

const str = (v: unknown, fallback = ''): string => (typeof v === 'string' ? v : fallback);
const list = (v: unknown): any[] => (Array.isArray(v) ? v : []);
const quantize = (v: unknown, fallback: MusicQuantize): MusicQuantize =>
    (MUSIC_QUANTIZE as readonly string[]).includes(v as string) ? v as MusicQuantize : fallback;

/** Read a piece of music from anything: a missing or partial one reads as the parts it has, every number clamped. */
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
    const sections: MusicSection[] = list(r.sections).filter(s => s && typeof s === 'object').map(s => {
        const bars = Math.max(1, Math.round(finiteOr(s.bars, 4)));
        // Kept inside the section, from before to; written only when they narrow the loop (a loop to the last bar keeps
        // reaching it as the section grows).
        const loopFrom = clamp(Math.round(finiteOr(s.loopFrom, 1)), 1, bars);
        const loopTo = clamp(Math.round(finiteOr(s.loopTo, bars)), loopFrom, bars);
        return {
            id: id(s.id, 'section'), name: str(s.name, 'Section') || 'Section',
            startBar: Math.max(1, Math.round(finiteOr(s.startBar, 1))),
            bars,
            loop: s.loop !== false,
            ...(loopFrom > 1 ? { loopFrom } : {}),
            ...(loopTo < bars ? { loopTo } : {}),
            next: typeof s.next === 'string' && s.next ? s.next : null,
        };
    });
    const sectionIds = new Set(sections.map(s => s.id));
    for (const s of sections) if (s.next && !sectionIds.has(s.next)) s.next = null;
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
    const tempoChanges = parseTempoChanges(r.tempoChanges);
    const meterChanges = parseMeterChanges(r.meterChanges);
    const tempo = clamp(finiteOr(r.tempo, 120), 20, 400);
    const beatsPerBar = Math.round(clamp(finiteOr(r.beatsPerBar, 4), 1, 16));
    const eventTracks = list(r.eventTracks).filter(t => t && typeof t === 'object').slice(0, MAX_EVENT_TRACKS).map(t => parseEventTrack(t, id));
    // Markers (a name at a bar and beat) were what came before event tracks: they become one, on the node's channel.
    const markers = list(r.markers).filter(m => m && typeof m === 'object');
    if (markers.length && eventTracks.length < MAX_EVENT_TRACKS) {
        const map = tempoMap({ tempo, beatsPerBar, tempoChanges, meterChanges });
        eventTracks.push(parseEventTrack({
            id: 'markers', name: 'Markers', channel: '',
            events: markers.map(m => ({
                name: str(m.name, 'Marker') || 'Marker',
                beat: map.beatAtBar(Math.max(1, Math.round(finiteOr(m.bar, 1)))) + Math.max(1, Math.round(finiteOr(m.beat, 1))) - 1,
            })),
        }, id));
    }
    return {
        tempo, beatsPerBar,
        offset: clamp(finiteOr(r.offset, 0), 0, 600),
        start, stems, sections, transitions, stingers,
        // Written only when there are some: a piece of music without them keeps exactly the file it had.
        ...(tempoChanges.length ? { tempoChanges } : {}),
        ...(meterChanges.length ? { meterChanges } : {}),
        ...(eventTracks.length ? { eventTracks } : {}),
    };
}

/** An event track from anything: its events in time order (then by name), one per beat and name (the last given wins). */
function parseEventTrack(t: Record<string, any>, id: (v: unknown, prefix: string) => string): MusicEventTrack {
    const events: MusicTrackEvent[] = [];
    for (const e of list(t.events)) {
        if (!e || typeof e !== 'object') continue;
        const beat = Number(e.beat);
        if (!Number.isFinite(beat) || beat < 0) continue;
        const ev: MusicTrackEvent = { beat: beatOf(beat), name: str(e.name).trim() || 'Event' };
        const length = Number(e.length);
        if (Number.isFinite(length) && length > 0) ev.length = beatOf(Math.min(length, 100_000));
        if (typeof e.value === 'number' && Number.isFinite(e.value)) ev.value = e.value;
        else if (typeof e.value === 'string' && e.value) ev.value = e.value;
        events.push(ev);
    }
    // The last given wins: a stable sort keeps the given order within a (beat, name), so keep each group's last.
    events.sort((a, b) => a.beat - b.beat || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    const unique = events.filter((e, i) => i === events.length - 1 || events[i + 1].beat !== e.beat || events[i + 1].name !== e.name);
    return {
        id: id(t.id, 'track'), name: str(t.name, 'Events') || 'Events', channel: str(t.channel).trim(),
        events: unique.slice(0, MAX_TRACK_EVENTS),
    };
}

/** Tempo changes after beat 0, in order, one per beat (the last given wins), every tempo clamped. */
function parseTempoChanges(raw: unknown): MusicTempoChange[] {
    const out: MusicTempoChange[] = [];
    for (const c of list(raw)) {
        if (!c || typeof c !== 'object') continue;
        const beat = Number(c.beat), bpm = Number(c.bpm);
        if (!Number.isFinite(beat) || !(beat > 0) || !Number.isFinite(bpm)) continue;
        out.push({ beat: beatOf(beat), bpm: clamp(bpm, 20, 400) });
    }
    out.sort((a, b) => a.beat - b.beat);
    return out.filter((c, i) => i === out.length - 1 || out[i + 1].beat !== c.beat);
}

/** Meter changes from bar 2 on, in order, one per bar (the last given wins). */
function parseMeterChanges(raw: unknown): MusicMeterChange[] {
    const out: MusicMeterChange[] = [];
    for (const c of list(raw)) {
        if (!c || typeof c !== 'object') continue;
        const bar = Math.round(Number(c.bar)), per = Number(c.beatsPerBar);
        if (!Number.isFinite(bar) || bar < 2 || !Number.isFinite(per)) continue;
        out.push({ bar, beatsPerBar: Math.round(clamp(per, 1, 16)) });
    }
    out.sort((a, b) => a.bar - b.bar);
    return out.filter((c, i) => i === out.length - 1 || out[i + 1].bar !== c.bar);
}

/** Every sample a piece of music plays: its stems and stingers. */
export function musicSampleIds(data: Pick<MusicData, 'stems' | 'stingers'>): string[] {
    const out = new Set<string>();
    for (const s of data.stems) out.add(s.sampleId);
    for (const s of data.stingers) out.add(s.sampleId);
    return [...out];
}
