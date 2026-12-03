/**
 * Everything a user decides about a sound, plus the pure math the rest of the audio stack reads.
 *
 * Must stay a leaf: no howler, no Web Audio, no DOM. Studio imports it to type its asset record, the
 * node tests import it under `environment: 'node'`, and `attenuationAt` is drawn by the viewport gizmo as
 * well as being what the panner reproduces. A single `AudioContext` reference in here would take all three
 * away, so the file that owns the graph (effectRack.ts) is deliberately a separate module.
 *
 * The tolerant readers below — `normalizeEffects`, `clampSettings`, `parseSoundSettings` — ARE the
 * migration story, mirroring how `fromTextureConfig` reads a texture config: a field that has gained a
 * meaning, lost one, or arrived as garbage from an older project resolves to the default rather than
 * throwing. Nothing else in the audio stack validates, because everything else comes through here.
 */

import { clamp, finiteOr } from '../core/math';

/**
 * The built-in mixer buses, which every project has and none can delete. A project adds buses of its own in its
 * mixer (mixerConfig.ts); a sample only names the one it routes into.
 */
export const BUS_IDS = ['master', 'music', 'sfx', 'ui'] as const;
export type BuiltinBusId = typeof BUS_IDS[number];
/**
 * A bus id: a built-in, or a slug of the project's own (`BUS_ID_PATTERN`). An id never changes once made; renaming a bus
 * changes only its display name, so every sample routed to it stays routed.
 */
export type BusId = BuiltinBusId | (string & {});
/** What a bus id may be: lower case, starting with a letter, at most 32 characters. */
export const BUS_ID_PATTERN = /^[a-z][a-z0-9_-]{0,31}$/;
export function isBusId(v: unknown): v is BusId {
    return typeof v === 'string' && BUS_ID_PATTERN.test(v);
}

export type FilterKind = 'lowpass' | 'highpass' | 'bandpass';
export type Oversample = 'none' | '2x' | '4x';

/**
 * One insert in the rack. A discriminated union rather than a flat bag of optional fields, so a filter's
 * `frequency` and a delay's `time` can never be confused for each other by the settings panel.
 */
export type SoundEffect =
    | { kind: 'filter'; id?: string; enabled: boolean; type: FilterKind; frequency: number; q: number }
    | { kind: 'distortion'; id?: string; enabled: boolean; drive: number; oversample: Oversample }
    | { kind: 'delay'; id?: string; enabled: boolean; time: number; feedback: number; mix: number }
    | { kind: 'reverb'; id?: string; enabled: boolean; decay: number; preDelay: number; mix: number }
    | { kind: 'compressor'; id?: string; enabled: boolean; threshold: number; knee: number; ratio: number; attack: number; release: number }
    /** Three bands: a low shelf, a peak and a high shelf. Gains in dB, frequencies in Hz. */
    | { kind: 'eq'; id?: string; enabled: boolean; low: number; lowFrequency: number; mid: number; midFrequency: number;
        midQ: number; high: number; highFrequency: number };

export type EffectKind = SoundEffect['kind'];

export const EFFECT_KINDS: readonly EffectKind[] = ['filter', 'eq', 'distortion', 'delay', 'reverb', 'compressor'];

/** The most an EQ band may raise or lower, in dB. */
export const EQ_GAIN_LIMIT = 24;
/**
 * What an insert's `id` may be. Optional on a sample's rack; a bus's inserts always carry one (mixerConfig.ts), which
 * is what a snapshot names an insert's parameter by, so reordering the rack never points it at another insert.
 */
export const EFFECT_ID_PATTERN = /^[A-Za-z0-9_-]{1,32}$/;

/**
 * A named portion of a sample, played on its own as if it were a sound of its own: one recording holding every
 * variation of a footstep, a sheet of UI blips. In SECONDS into the file; `end > start`.
 */
export type SoundSlice = {
    name: string;
    start: number;
    end: number;
    /**
     * dB, -24..24: the slice's own level on top of the sample's, so the variations of one take play evenly (a quiet
     * step raised to its neighbours'). Absent for 0. Applied past howler's 0..1 volume, so it can raise.
     */
    gain?: number;
};

/** The most a slice's level may raise or lower it, in dB. */
export const SLICE_GAIN_LIMIT = 24;

/**
 * Every field is required (but `slices`), unlike a partial options bag: an optional field here would be one the
 * settings panel has no value to show. `slices` is absent rather than empty when a sample has none, so a sample
 * saved before slices existed reads back and writes out unchanged. `parseSoundSettings` is what turns a partial or stale record into one of
 * these, and it is the only way a `SoundSettings` should ever be built from untrusted data.
 */
export type SoundSettings = {
    /** 0..1. Multiplied by the node's own volume and then by the bus gain. */
    volume: number;
    /** Playback rate, 0.5..4. Changes pitch with it — there is no time-stretch. */
    rate: number;
    /**
     * Stereo pan, -1..1. Ignored by a SPATIAL SoundNode, where the panner owns the stereo field and a
     * second pan stage would fight it. Kept authored either way, so flipping a node to ambient and back
     * does not lose the value.
     */
    pan: number;
    loop: boolean;
    /** Loop region in SECONDS. `loopEnd === 0` means "to the end of the file". */
    loopStart: number;
    loopEnd: number;
    /** Fade ramps in seconds, applied on play and on stop. 0 disables. */
    fadeIn: number;
    fadeOut: number;
    bus: BusId;
    /** Decode at load rather than on first play. Worth it for a sound that must not be late. */
    preload: boolean;
    /** ORDERED — this array IS the rack. Position matters: a filter before a reverb is not the same patch. */
    effects: SoundEffect[];
    /** The sample's slices, in the order they were made (see SoundSlice). Absent when it has none. */
    slices?: SoundSlice[];
    /**
     * A sound caption ("[door creaks]"), posted when a Sound node's voice of it starts within `range` metres of the
     * listener (an ambient one wherever it plays). Absent when it has none.
     */
    caption?: SoundCaption;
};

// ---------------------------------------------------------------------------------------------------
// Defaults and clamping
// ---------------------------------------------------------------------------------------------------

export const DEFAULT_SOUND_SETTINGS: SoundSettings = {
    volume: 1,
    rate: 1,
    pan: 0,
    loop: false,
    loopStart: 0,
    loopEnd: 0,
    fadeIn: 0,
    fadeOut: 0,
    bus: 'sfx',
    preload: true,
    effects: [],
};

/** A fresh insert of `kind`, with the parameters a user would expect to hear as "barely doing anything". */
export function defaultEffect(kind: EffectKind): SoundEffect {
    switch (kind) {
        case 'filter': return { kind: 'filter', enabled: true, type: 'lowpass', frequency: 20000, q: 0.7 };
        case 'distortion': return { kind: 'distortion', enabled: true, drive: 0.2, oversample: '2x' };
        case 'delay': return { kind: 'delay', enabled: true, time: 0.25, feedback: 0.3, mix: 0.3 };
        case 'reverb': return { kind: 'reverb', enabled: true, decay: 1.8, preDelay: 0.01, mix: 0.3 };
        case 'compressor':
            return { kind: 'compressor', enabled: true, threshold: -18, knee: 30, ratio: 4, attack: 0.003, release: 0.25 };
        case 'eq':
            return { kind: 'eq', enabled: true, low: 0, lowFrequency: 200, mid: 0, midFrequency: 1000, midQ: 0.7, high: 0,
                     highFrequency: 5000 };
    }
}

function oneOf<T extends string>(v: unknown, allowed: readonly T[], fallback: T): T {
    return typeof v === 'string' && (allowed as readonly string[]).includes(v) ? v as T : fallback;
}

/**
 * Read one insert out of untrusted JSON. Returns null for a `kind` this build does not know, which is how
 * a project authored against a newer version degrades: the unknown insert is dropped rather than crashing
 * the rack, and every insert around it keeps its place.
 */
export function normalizeEffect(raw: unknown): SoundEffect | null {
    if (!raw || typeof raw !== 'object') return null;
    const e = raw as Record<string, unknown>;
    const kind = e.kind;
    if (typeof kind !== 'string' || !(EFFECT_KINDS as readonly string[]).includes(kind)) return null;

    // `enabled` defaults TRUE: an insert someone bothered to author is on unless it says otherwise.
    const enabled = e.enabled !== false;
    const d = defaultEffect(kind as EffectKind);
    const effect = readEffect(kind as EffectKind, e, enabled, d);
    if (effect && typeof e.id === 'string' && EFFECT_ID_PATTERN.test(e.id)) effect.id = e.id;
    return effect;
}

function readEffect(kind: EffectKind, e: Record<string, unknown>, enabled: boolean, d: SoundEffect): SoundEffect | null {
    switch (kind) {
        case 'filter': {
            const base = d as Extract<SoundEffect, { kind: 'filter' }>;
            return {
                kind: 'filter', enabled,
                type: oneOf<FilterKind>(e.type, ['lowpass', 'highpass', 'bandpass'], base.type),
                // 20 Hz .. 20 kHz: outside audible range a filter is either a no-op or a mute, and both
                // read to the user as "the slider is broken".
                frequency: clamp(finiteOr(e.frequency, base.frequency), 20, 20000),
                q: clamp(finiteOr(e.q, base.q), 0.0001, 30),
            };
        }
        case 'distortion': {
            const base = d as Extract<SoundEffect, { kind: 'distortion' }>;
            return {
                kind: 'distortion', enabled,
                drive: clamp(finiteOr(e.drive, base.drive), 0, 1),
                oversample: oneOf<Oversample>(e.oversample, ['none', '2x', '4x'], base.oversample),
            };
        }
        case 'delay': {
            const base = d as Extract<SoundEffect, { kind: 'delay' }>;
            return {
                kind: 'delay', enabled,
                // 5 s is the DelayNode maxDelayTime the rack allocates; asking for more would throw there.
                time: clamp(finiteOr(e.time, base.time), 0, 5),
                // Strictly below 1, or the feedback loop grows without bound and pins the output.
                feedback: clamp(finiteOr(e.feedback, base.feedback), 0, 0.95),
                mix: clamp(finiteOr(e.mix, base.mix), 0, 1),
            };
        }
        case 'reverb': {
            const base = d as Extract<SoundEffect, { kind: 'reverb' }>;
            return {
                kind: 'reverb', enabled,
                // The impulse is generated, and its cost is linear in decay — 10 s is already a cathedral.
                decay: clamp(finiteOr(e.decay, base.decay), 0.05, 10),
                preDelay: clamp(finiteOr(e.preDelay, base.preDelay), 0, 0.5),
                mix: clamp(finiteOr(e.mix, base.mix), 0, 1),
            };
        }
        case 'compressor': {
            const base = d as Extract<SoundEffect, { kind: 'compressor' }>;
            // Ranges are the DynamicsCompressorNode's own documented limits: outside them the setter throws.
            return {
                kind: 'compressor', enabled,
                threshold: clamp(finiteOr(e.threshold, base.threshold), -100, 0),
                knee: clamp(finiteOr(e.knee, base.knee), 0, 40),
                ratio: clamp(finiteOr(e.ratio, base.ratio), 1, 20),
                attack: clamp(finiteOr(e.attack, base.attack), 0, 1),
                release: clamp(finiteOr(e.release, base.release), 0, 1),
            };
        }
        case 'eq': {
            const base = d as Extract<SoundEffect, { kind: 'eq' }>;
            const gain = (v: unknown, fallback: number) => clamp(finiteOr(v, fallback), -EQ_GAIN_LIMIT, EQ_GAIN_LIMIT);
            const hz = (v: unknown, fallback: number) => clamp(finiteOr(v, fallback), 20, 20000);
            return {
                kind: 'eq', enabled,
                low: gain(e.low, base.low), lowFrequency: hz(e.lowFrequency, base.lowFrequency),
                mid: gain(e.mid, base.mid), midFrequency: hz(e.midFrequency, base.midFrequency),
                midQ: clamp(finiteOr(e.midQ, base.midQ), 0.1, 18),
                high: gain(e.high, base.high), highFrequency: hz(e.highFrequency, base.highFrequency),
            };
        }
    }
    return null;
}

/**
 * Read a whole rack. Order is preserved — it is the one property of the array that carries meaning — and
 * unreadable entries are dropped rather than replaced with a default, so a corrupt row does not silently
 * become an audible effect nobody asked for.
 */
export function normalizeEffects(raw: unknown): SoundEffect[] {
    if (!Array.isArray(raw)) return [];
    const out: SoundEffect[] = [];
    for (const entry of raw) {
        const effect = normalizeEffect(entry);
        if (effect) out.push(effect);
    }
    return out;
}

/**
 * Read a sample's slices out of untrusted JSON: each needs a name (trimmed; a repeat of an earlier one dropped) and a
 * span of at least a millisecond from a start at or after 0. Order is kept.
 */
export function normalizeSlices(raw: unknown): SoundSlice[] {
    if (!Array.isArray(raw)) return [];
    const out: SoundSlice[] = [];
    const names = new Set<string>();
    for (const entry of raw) {
        if (!entry || typeof entry !== 'object') continue;
        const e = entry as Record<string, unknown>;
        const name = typeof e.name === 'string' ? e.name.trim() : '';
        if (!name || names.has(name)) continue;
        const start = Math.max(0, finiteOr(e.start, 0));
        const end = finiteOr(e.end, 0);
        if (!(end - start >= 0.001)) continue;
        names.add(name);
        const gain = clamp(finiteOr(e.gain, 0), -SLICE_GAIN_LIMIT, SLICE_GAIN_LIMIT);
        out.push({ name, start, end, ...(Math.abs(gain) > 1e-6 ? { gain: Math.round(gain * 100) / 100 } : {}) });
    }
    return out;
}

/** The slice of `settings` named `name`, or undefined. */
export function sliceNamed(settings: SoundSettings, name: string): SoundSlice | undefined {
    return settings.slices?.find(s => s.name === name);
}

/** Bring every field of an already-typed settings object back inside its legal range. */
export function clampSettings(s: SoundSettings): SoundSettings {
    const loopStart = Math.max(0, finiteOr(s.loopStart, 0));
    const loopEnd = Math.max(0, finiteOr(s.loopEnd, 0));
    return {
        volume: clamp(finiteOr(s.volume, 1), 0, 1),
        rate: clamp(finiteOr(s.rate, 1), 0.5, 4),
        pan: clamp(finiteOr(s.pan, 0), -1, 1),
        loop: !!s.loop,
        loopStart,
        // A region that ends before it starts is not a region. Zeroing `loopEnd` reads as "to the end of
        // the file", which is the one interpretation that always produces audio.
        loopEnd: loopEnd > loopStart ? loopEnd : 0,
        fadeIn: clamp(finiteOr(s.fadeIn, 0), 0, 60),
        fadeOut: clamp(finiteOr(s.fadeOut, 0), 0, 60),
        // Any well-formed id is kept, even one this project's mixer has no bus for: the mixer routes that to `sfx`
        // (with a warning) and the sample is back on its own bus the moment the bus exists again.
        bus: isBusId(s.bus) ? s.bus : 'sfx',
        preload: s.preload !== false,
        effects: normalizeEffects(s.effects),
        ...withSlices(normalizeSlices(s.slices)),
        ...withCaption(parseSoundCaption(s.caption)),
    };
}

const withSlices = (slices: SoundSlice[]): { slices?: SoundSlice[] } => (slices.length ? { slices } : {});

/** What a sample's sound caption says, and how near it must be heard. */
export interface SoundCaption {
    text: string;
    /** Metres from the listener it is captioned within. */
    range: number;
}

/** A sound caption from anything; undefined without text. */
export function parseSoundCaption(raw: unknown): SoundCaption | undefined {
    if (!raw || typeof raw !== 'object') return undefined;
    const r = raw as Partial<SoundCaption>;
    const text = typeof r.text === 'string' ? r.text.trim() : '';
    if (!text) return undefined;
    return { text, range: Math.min(500, Math.max(0, finiteOr(r.range, 20))) };
}

const withCaption = (caption: SoundCaption | undefined): { caption?: SoundCaption } => (caption ? { caption } : {});

/** Build a full `SoundSettings` from anything — a partial, a stale record, `undefined`, or junk. */
export function parseSoundSettings(raw: unknown): SoundSettings {
    if (!raw || typeof raw !== 'object') return { ...DEFAULT_SOUND_SETTINGS, effects: [] };
    const r = raw as Partial<SoundSettings>;
    return clampSettings({
        volume: finiteOr(r.volume, DEFAULT_SOUND_SETTINGS.volume),
        rate: finiteOr(r.rate, DEFAULT_SOUND_SETTINGS.rate),
        pan: finiteOr(r.pan, DEFAULT_SOUND_SETTINGS.pan),
        loop: r.loop === true,
        loopStart: finiteOr(r.loopStart, 0),
        loopEnd: finiteOr(r.loopEnd, 0),
        fadeIn: finiteOr(r.fadeIn, 0),
        fadeOut: finiteOr(r.fadeOut, 0),
        bus: isBusId(r.bus) ? r.bus : DEFAULT_SOUND_SETTINGS.bus,
        preload: r.preload !== false,
        effects: normalizeEffects(r.effects),
        slices: normalizeSlices(r.slices),
        caption: parseSoundCaption(r.caption),
    });
}

/**
 * Whether two racks need the graph rebuilt, as opposed to merely retuned.
 *
 * This is the whole reason `EffectRack` splits `rebuild` from `tune`: dragging a cutoff slider must not
 * disconnect and reconnect nodes under a playing voice, which is audible as a click. Only the SHAPE —
 * how many inserts, in what order, which of them are on — can require surgery.
 */
export function rackShapeOf(effects: SoundEffect[]): string {
    return effects.map(e => `${e.kind}:${e.enabled ? 1 : 0}`).join('|');
}

// ---------------------------------------------------------------------------------------------------
// Distance attenuation
// ---------------------------------------------------------------------------------------------------

export type DistanceModel = 'inverse' | 'linear' | 'exponential';

export const DISTANCE_MODELS: readonly DistanceModel[] = ['inverse', 'linear', 'exponential'];

/** The spatial half of a SoundNode. Authored per placement, not per sample — see soundNode.ts. */
export type SpatialSettings = {
    distanceModel: DistanceModel;
    /** Distance at which the sound is at full volume. Louder than this it does not get. */
    refDistance: number;
    /** `linear` silences at this distance; the other two only use it as a clamp. */
    maxDistance: number;
    /** How fast it falls off. 0 is no attenuation at all. */
    rolloffFactor: number;
};

export const DEFAULT_SPATIAL_SETTINGS: SpatialSettings = {
    distanceModel: 'inverse',
    refDistance: 1,
    maxDistance: 100,
    rolloffFactor: 1,
};

export function parseSpatialSettings(raw: unknown): SpatialSettings {
    const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<SpatialSettings>;
    const refDistance = Math.max(0.0001, finiteOr(r.refDistance, DEFAULT_SPATIAL_SETTINGS.refDistance));
    return {
        distanceModel: oneOf<DistanceModel>(r.distanceModel, DISTANCE_MODELS, DEFAULT_SPATIAL_SETTINGS.distanceModel),
        refDistance,
        // Never below refDistance: `linear` divides by (max - ref) and would produce a negative gain.
        maxDistance: Math.max(refDistance + 0.0001, finiteOr(r.maxDistance, DEFAULT_SPATIAL_SETTINGS.maxDistance)),
        rolloffFactor: clamp(finiteOr(r.rolloffFactor, DEFAULT_SPATIAL_SETTINGS.rolloffFactor), 0, 10),
    };
}

/**
 * The gain a listener `distance` away hears, 0..1.
 *
 * These are the three formulae from the Web Audio `PannerNode` spec, reimplemented rather than measured
 * off a live node, because Studio has to draw the falloff curve for a node that is not playing — and
 * because they are the only part of the spatial path that can be tested without an `AudioContext`.
 * Keeping them here means the gizmo and the panner can never disagree about where a sound goes quiet.
 */
export function attenuationAt(
    distance: number, model: DistanceModel, refDistance: number, maxDistance: number, rolloffFactor: number,
): number {
    const ref = Math.max(0.0001, refDistance);
    const max = Math.max(ref + 0.0001, maxDistance);
    const rolloff = Math.max(0, rolloffFactor);
    // Inside the reference radius everything is at full volume; that is what "reference" means.
    const d = Math.max(ref, Number.isFinite(distance) ? distance : ref);

    switch (model) {
        case 'linear': {
            // The one model that reaches exactly zero, and it does so AT maxDistance rather than beyond it.
            const clamped = Math.min(d, max);
            return clamp(1 - rolloff * (clamped - ref) / (max - ref), 0, 1);
        }
        case 'exponential':
            return clamp(Math.pow(d / ref, -rolloff), 0, 1);
        case 'inverse':
        default:
            return clamp(ref / (ref + rolloff * (d - ref)), 0, 1);
    }
}
