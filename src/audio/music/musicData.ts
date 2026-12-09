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

/**
 * One event of an event track: fired, by its name, as the music passes its beat (every pass of a looping section that
 * holds it). A name that says a channel (`'fx:Flash'`) fires there instead of on its track's.
 */
export interface MusicTrackEvent {
    /** Song beat (from 0 at bar 1 beat 1; 4.5 is halfway between the fifth and sixth beat). */
    beat: number;
    name: string;
    /** Beats it lasts (a light held, a strobe running): passed on with it; absent: a moment. */
    length?: number;
    /** A value of the game's own passed on with it: a colour, an intensity, which enemy. */
    value?: string | number;
}

/**
 * A lane of events of the song, all sent on one event channel: a light show on `lights`, spawns on `enemies`. A game
 * listens to the channel (`@onEvent('lights:*')`) or to one event (`@onEvent('lights:Flash')`).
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
 * The tempo changing along the song: from song beat `beat` (counted from 0 at bar 1 beat 1, fractional allowed) it
 * plays at `bpm`. The song's own `tempo` is the opening one.
 */
export interface MusicTempoChange {
    beat: number;
    bpm: number;
}

/** The meter changing along the song: from bar `bar` (1-based, at least 2) a bar has `beatsPerBar` beats. */
export interface MusicMeterChange {
    bar: number;
    beatsPerBar: number;
}

/** One lane of a rhythm chart: a column notes fall in, played with one input (the Rhythm node says which). */
export interface MusicChartLane {
    id: string;
    name: string;
}

/** One note of a rhythm chart. */
export interface MusicNote {
    /** Song beat (from 0 at bar 1 beat 1; 4.5 is halfway between the fifth and sixth beat). */
    beat: number;
    /** Its lane's index. */
    lane: number;
    /** Beats a hold lasts; absent: a tap. */
    length?: number;
    /** A game's own label for it (a note kind, a colour), passed on with its events. */
    tag?: string;
}

/** A rhythm chart: the notes of one difficulty of the song, in lanes. Notes are kept in time order. */
export interface MusicChart {
    id: string;
    /** Its name: a difficulty ('Easy', 'Hard'), say. */
    name: string;
    lanes: MusicChartLane[];
    notes: MusicNote[];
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
    /** Where the tempo changes, in song order; absent: one tempo all song. */
    tempoChanges?: MusicTempoChange[];
    /** Where the meter changes, in bar order; absent: one meter all song. */
    meterChanges?: MusicMeterChange[];
    /** Rhythm charts of the song (a Rhythm node plays one); absent: none. */
    charts?: MusicChart[];
    /** Event tracks: what the song fires, each track on its channel; absent: none. */
    eventTracks?: MusicEventTrack[];
}

/** At most this many lanes in a chart, notes in a chart and charts in a song. */
export const MAX_CHART_LANES = 16;
export const MAX_CHART_NOTES = 50_000;
export const MAX_CHARTS = 32;
/** At most this many event tracks in a song, and events in a track. */
export const MAX_EVENT_TRACKS = 32;
export const MAX_TRACK_EVENTS = 10_000;

/** A chart's lanes when it says none: four, named by number. */
export function defaultChartLanes(count = 4): MusicChartLane[] {
    return Array.from({ length: Math.max(1, Math.min(MAX_CHART_LANES, count)) }, (_, i) => ({ id: `lane-${i + 1}`, name: `Lane ${i + 1}` }));
}

/** Beats are kept to a millionth: what a grid places lands exactly, and a file never shows 0.30000000000000004. */
const beatOf = (v: number): number => Math.round(v * 1e6) / 1e6;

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
        transitions: [], stingers: [],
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
    const charts = list(r.charts).filter(c => c && typeof c === 'object').slice(0, MAX_CHARTS).map(c => parseChart(c, id));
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
        // Written only when there are some: a song without them keeps exactly the file it had.
        ...(tempoChanges.length ? { tempoChanges } : {}),
        ...(meterChanges.length ? { meterChanges } : {}),
        ...(charts.length ? { charts } : {}),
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

/** A chart from anything: at least one lane, its notes in time order with each lane in range, one note per beat and lane. */
function parseChart(c: Record<string, any>, id: (v: unknown, prefix: string) => string): MusicChart {
    const lanes: MusicChartLane[] = list(c.lanes).filter(l => l && typeof l === 'object').slice(0, MAX_CHART_LANES)
        .map((l, i) => ({ id: id(l.id, 'lane'), name: str(l.name, `Lane ${i + 1}`) || `Lane ${i + 1}` }));
    if (!lanes.length) for (const l of defaultChartLanes()) lanes.push({ id: id(l.id, 'lane'), name: l.name });
    const notes: MusicNote[] = [];
    for (const n of list(c.notes)) {
        if (notes.length >= MAX_CHART_NOTES) break;
        if (!n || typeof n !== 'object') continue;
        const beat = Number(n.beat);
        if (!Number.isFinite(beat) || beat < 0) continue;
        const lane = Math.round(clamp(finiteOr(n.lane, 0), 0, lanes.length - 1));
        const length = Number(n.length);
        const note: MusicNote = { beat: beatOf(beat), lane };
        if (Number.isFinite(length) && length > 0) note.length = beatOf(Math.min(length, 100_000));
        if (typeof n.tag === 'string' && n.tag) note.tag = n.tag;
        notes.push(note);
    }
    notes.sort((a, b) => a.beat - b.beat || a.lane - b.lane);
    const unique = notes.filter((n, i) => i === 0 || n.beat !== notes[i - 1].beat || n.lane !== notes[i - 1].lane);
    return { id: id(c.id, 'chart'), name: str(c.name, 'Chart') || 'Chart', lanes, notes: unique };
}

/** Every sample a song plays: its stems and stingers. */
export function musicSampleIds(data: Pick<MusicData, 'stems' | 'stingers'>): string[] {
    const out = new Set<string>();
    for (const s of data.stems) out.add(s.sampleId);
    for (const s of data.stingers) out.add(s.sampleId);
    return [...out];
}
