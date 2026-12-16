/**
 * The project's mixer as data: its buses (with their inserts, sends and routing), its ducking rules and its
 * snapshots. Pure, like soundSettings.ts: no howler, no Web Audio, so Studio, the node tests and the movie's schedule
 * all read it. The graph built from it lives in mixerGraph.ts; the runtime that drives it in buses.ts.
 *
 * `parseMixerConfig` is the only way a config should be built from untrusted data, and it is the migration story: a
 * project from before the mixer (no config at all) reads as the default, which reproduces the four fixed buses it had.
 *
 *     sample rack -> bus.input -> inserts -> duck -> level -> parent bus ... -> master -> output volume -> speakers
 *                                            |        `-> post-fader sends -> aux bus
 *                                            `-> pre-fader sends -> aux bus
 */

import { clamp, finiteOr } from '../core/math';
import { BUS_IDS, isBusId, normalizeEffects, EFFECT_ID_PATTERN, rackShapeOf } from './soundSettings';
import type { BusId, SoundEffect } from './soundSettings';

/** A bus a sample routes into (`bus`), or a return fed only by other buses' sends (`aux`). */
export type BusKind = 'bus' | 'aux';
/** A bus with a job of its own. `environment`: the aux that carries the place's reverb (reverb zones). */
export type BusRole = 'environment';

export interface BusSend {
    /** An aux bus. */
    to: BusId;
    /** dB. */
    level: number;
    /** Tapped before the bus's fader (its level still follows ducking), rather than after it. */
    pre: boolean;
}

export interface BusConfig {
    id: BusId;
    name: string;
    /** `#rrggbb`, or '' for the strip's default. */
    color: string;
    kind: BusKind;
    role?: BusRole;
    /** The bus this one feeds; '' only for `master`, which feeds the output. */
    output: BusId;
    /** Fader, dB (`VOLUME_MIN_DB` is silence). */
    volume: number;
    muted: boolean;
    /** Inserts, in order; each with an `id` (see EFFECT_ID_PATTERN). */
    effects: SoundEffect[];
    sends: BusSend[];
    /** Voices on this bus pause while the application is paused (a menu's music keeps going on a bus without it). */
    pausesWithGame: boolean;
}

/**
 * While the `trigger` bus has a voice louder than `threshold`, the `target` bus is turned down by `amount`: dialogue
 * ducks music. Driven by what the trigger bus's voices are playing, not by measuring its signal (see ducking.ts).
 */
export interface DuckRule {
    id: string;
    enabled: boolean;
    trigger: BusId;
    target: BusId;
    /** dB, at most 0. */
    amount: number;
    /** dB: a trigger voice quieter than this does not duck. */
    threshold: number;
    /** Seconds. */
    attack: number;
    hold: number;
    release: number;
}

/** A value a snapshot sets: a fader in dB, a mute, a send level in dB, or an insert's parameter. */
export type SnapshotValue = number | boolean;

/**
 * A saved mix: a sparse map from parameter paths (`bus.<id>.volume`, `bus.<id>.muted`, `bus.<id>.send.<aux>`,
 * `bus.<id>.fx.<insertId>.<param>`) to values. What a path does not name keeps the live mix's value.
 */
export interface SnapshotConfig {
    id: string;
    name: string;
    /** Seconds a crossfade into it takes, unless the caller says otherwise. */
    fade: number;
    values: Record<string, SnapshotValue>;
}

export interface MixerConfig {
    buses: BusConfig[];
    ducking: DuckRule[];
    snapshots: SnapshotConfig[];
}

/** A fader at or below this is silence (and shows as -inf). */
export const VOLUME_MIN_DB = -80;
/** The most a fader or a send may raise. */
export const VOLUME_MAX_DB = 12;
/** The id of the environment aux the default mixer has. */
export const ENVIRONMENT_BUS = 'environment';

const SNAPSHOT_PATH = /^bus\.[a-z][a-z0-9_-]{0,31}\.(volume|muted|send\.[a-z][a-z0-9_-]{0,31}|fx\.[A-Za-z0-9_-]{1,32}\.[A-Za-z]{1,32})$/;
const RULE_ID = /^[A-Za-z0-9_-]{1,32}$/;

// ---------------------------------------------------------------------------------------------------
// Units
// ---------------------------------------------------------------------------------------------------

export function dbToGain(db: number): number {
    return !Number.isFinite(db) || db <= VOLUME_MIN_DB ? 0 : Math.pow(10, db / 20);
}

export function gainToDb(gain: number): number {
    return !(gain > 0) ? VOLUME_MIN_DB : clamp(20 * Math.log10(gain), VOLUME_MIN_DB, VOLUME_MAX_DB);
}

// ---------------------------------------------------------------------------------------------------
// Defaults
// ---------------------------------------------------------------------------------------------------

const BUILTIN_NAMES: Record<string, string> = { master: 'Master', music: 'Music', sfx: 'SFX', ui: 'UI', voice: 'Voice', environment: 'Environment' };

/** A readable name for a bus id: its built-in name, else the id in words. */
export function defaultBusName(id: string): string {
    if (BUILTIN_NAMES[id]) return BUILTIN_NAMES[id];
    const words = id.split(/[-_]+/).filter(Boolean);
    return words.map(w => w[0].toUpperCase() + w.slice(1)).join(' ') || id;
}

export function defaultBus(id: BusId, over: Partial<BusConfig> = {}): BusConfig {
    return {
        id, name: defaultBusName(id), color: '', kind: 'bus', output: id === 'master' ? '' : 'master', volume: 0,
        muted: false, effects: [], sends: [], pausesWithGame: false, ...over,
    };
}

/**
 * The mixer a project without one gets. Its four built-in buses at 0 dB are the mix every project had before
 * the mixer, so an existing project sounds as it did. The rest is silent until something uses it: `voice` (what
 * dialogue plays on), the `environment` aux (the place's reverb, silent until there is one), the send from `sfx`
 * into it, and voice ducking music.
 */
export function defaultMixerConfig(): MixerConfig {
    return {
        buses: [
            defaultBus('master'),
            defaultBus('music'),
            defaultBus('sfx', { sends: [{ to: ENVIRONMENT_BUS, level: 0, pre: false }] }),
            defaultBus('ui'),
            defaultBus('voice'),
            defaultBus(ENVIRONMENT_BUS, { kind: 'aux', role: 'environment' }),
        ],
        ducking: [{ id: 'voice-music', enabled: true, trigger: 'voice', target: 'music', amount: -9, threshold: -40,
                    attack: 0.08, hold: 0.25, release: 0.6 }],
        snapshots: [],
    };
}

/** Whether a bus is built in (every project has it, and it cannot be deleted). */
export function isBuiltinBus(id: string): boolean {
    return (BUS_IDS as readonly string[]).includes(id);
}

// ---------------------------------------------------------------------------------------------------
// Parsing
// ---------------------------------------------------------------------------------------------------

/** Give every insert a unique id, keeping the ones it has: `<kind>-<n>`. */
export function withEffectIds(effects: SoundEffect[]): SoundEffect[] {
    const used = new Set<string>();
    const out = effects.map(e => ({ ...e }));
    for (const e of out) {
        if (e.id && EFFECT_ID_PATTERN.test(e.id) && !used.has(e.id)) used.add(e.id);
        else delete e.id;
    }
    for (const e of out) {
        if (e.id) continue;
        let n = 1;
        while (used.has(`${e.kind}-${n}`)) n++;
        e.id = `${e.kind}-${n}`;
        used.add(e.id);
    }
    return out;
}

const COLOR = /^#[0-9a-fA-F]{6}$/;

function readBus(raw: unknown): BusConfig | null {
    if (!raw || typeof raw !== 'object') return null;
    const r = raw as Record<string, unknown>;
    if (!isBusId(r.id)) return null;
    const id = r.id;
    const kind: BusKind = r.kind === 'aux' && id !== 'master' && !isBuiltinBus(id) ? 'aux' : 'bus';
    const sends: BusSend[] = [];
    if (Array.isArray(r.sends)) {
        for (const s of r.sends) {
            if (!s || typeof s !== 'object') continue;
            const e = s as Record<string, unknown>;
            if (!isBusId(e.to) || sends.some(x => x.to === e.to)) continue;
            sends.push({ to: e.to, level: clamp(finiteOr(e.level, 0), VOLUME_MIN_DB, VOLUME_MAX_DB), pre: e.pre === true });
        }
    }
    return {
        id,
        name: typeof r.name === 'string' && r.name.trim() ? r.name.trim().slice(0, 64) : defaultBusName(id),
        color: typeof r.color === 'string' && COLOR.test(r.color) ? r.color.toLowerCase() : '',
        kind,
        ...(kind === 'aux' && r.role === 'environment' ? { role: 'environment' as const } : {}),
        output: id === 'master' ? '' : isBusId(r.output) ? r.output : 'master',
        volume: clamp(finiteOr(r.volume, 0), VOLUME_MIN_DB, VOLUME_MAX_DB),
        muted: r.muted === true,
        effects: withEffectIds(normalizeEffects(r.effects)),
        sends,
        pausesWithGame: r.pausesWithGame === true,
    };
}

function readRule(raw: unknown, ids: Set<string>): DuckRule | null {
    if (!raw || typeof raw !== 'object') return null;
    const r = raw as Record<string, unknown>;
    if (typeof r.id !== 'string' || !RULE_ID.test(r.id)) return null;
    if (!isBusId(r.trigger) || !isBusId(r.target) || r.trigger === r.target) return null;
    if (!ids.has(r.trigger) || !ids.has(r.target)) return null;
    return {
        id: r.id,
        enabled: r.enabled !== false,
        trigger: r.trigger,
        target: r.target,
        amount: clamp(finiteOr(r.amount, -9), -60, 0),
        threshold: clamp(finiteOr(r.threshold, -40), VOLUME_MIN_DB, 0),
        attack: clamp(finiteOr(r.attack, 0.08), 0, 2),
        hold: clamp(finiteOr(r.hold, 0.25), 0, 5),
        release: clamp(finiteOr(r.release, 0.6), 0, 10),
    };
}

function readSnapshot(raw: unknown): SnapshotConfig | null {
    if (!raw || typeof raw !== 'object') return null;
    const r = raw as Record<string, unknown>;
    if (typeof r.id !== 'string' || !RULE_ID.test(r.id)) return null;
    const values: Record<string, SnapshotValue> = {};
    if (r.values && typeof r.values === 'object') {
        for (const [path, v] of Object.entries(r.values as Record<string, unknown>)) {
            if (!SNAPSHOT_PATH.test(path)) continue;
            if (path.endsWith('.muted')) { if (typeof v === 'boolean') values[path] = v; continue; }
            if (typeof v === 'number' && Number.isFinite(v)) values[path] = v;
        }
    }
    return {
        id: r.id,
        name: typeof r.name === 'string' && r.name.trim() ? r.name.trim().slice(0, 64) : r.id,
        fade: clamp(finiteOr(r.fade, 1), 0, 30),
        values,
    };
}

/**
 * Read a mixer from anything. Every built-in bus is there (added at its default if missing); ids are unique; every
 * output leads to `master` without a loop (else it is `master`); a send goes to an aux and cannot close a loop
 * (else it is dropped); at most one aux is the environment; rules name buses that exist.
 */
export function parseMixerConfig(raw: unknown): MixerConfig {
    if (!raw || typeof raw !== 'object') return defaultMixerConfig();
    const r = raw as Record<string, unknown>;
    if (!Array.isArray(r.buses)) return { ...defaultMixerConfig(), ...withRest(r) };

    const buses: BusConfig[] = [];
    const seen = new Set<string>();
    for (const entry of r.buses) {
        const bus = readBus(entry);
        if (!bus || seen.has(bus.id)) continue;
        seen.add(bus.id);
        buses.push(bus);
    }
    for (const id of BUS_IDS) if (!seen.has(id)) { buses.push(defaultBus(id)); seen.add(id); }
    // Master first: the order strips are drawn in (the panel pins master anyway), and the one bus everything ends at.
    buses.sort((a, b) => (a.id === 'master' ? -1 : b.id === 'master' ? 1 : 0));

    let environment = false;
    for (const bus of buses) {
        if (bus.role !== 'environment') continue;
        if (environment) delete bus.role; else environment = true;
    }
    sanitizeTopology(buses);
    const ids = new Set(buses.map(b => b.id));
    return { buses, ...withRest(r, ids) };
}

function withRest(r: Record<string, unknown>, ids = new Set(defaultMixerConfig().buses.map(b => b.id))): Omit<MixerConfig, 'buses'> {
    const ducking: DuckRule[] = [];
    if (Array.isArray(r.ducking)) {
        for (const entry of r.ducking) {
            const rule = readRule(entry, ids);
            if (rule && !ducking.some(x => x.id === rule.id)) ducking.push(rule);
        }
    } else if (r.ducking === undefined) ducking.push(...defaultMixerConfig().ducking.filter(d => ids.has(d.trigger) && ids.has(d.target)));
    const snapshots: SnapshotConfig[] = [];
    if (Array.isArray(r.snapshots)) {
        for (const entry of r.snapshots) {
            const snap = readSnapshot(entry);
            if (snap && !snapshots.some(x => x.id === snap.id)) snapshots.push(snap);
        }
    }
    return { ducking, snapshots };
}

/** Fix outputs and sends in place so the graph has no loops and everything reaches master. */
function sanitizeTopology(buses: BusConfig[]): void {
    const byId = new Map(buses.map(b => [b.id, b]));
    // Outputs: each chain must reach master within as many steps as there are buses.
    for (const bus of buses) {
        if (bus.id === 'master') continue;
        if (!byId.has(bus.output) || bus.output === bus.id) { bus.output = 'master'; continue; }
        let cursor: BusConfig | undefined = bus;
        let steps = 0;
        while (cursor && cursor.id !== 'master' && steps <= buses.length) { cursor = byId.get(cursor.output); steps++; }
        if (cursor?.id !== 'master') bus.output = 'master';
    }
    // Sends: only to an aux, never to itself, never closing a loop through outputs and earlier sends.
    const edges = (id: string): string[] => {
        const b = byId.get(id);
        if (!b) return [];
        return [...(b.output ? [b.output] : []), ...b.sends.map(s => s.to)];
    };
    const reaches = (from: string, target: string): boolean => {
        const stack = [from];
        const visited = new Set<string>();
        while (stack.length) {
            const id = stack.pop() as string;
            if (id === target) return true;
            if (visited.has(id)) continue;
            visited.add(id);
            stack.push(...edges(id));
        }
        return false;
    };
    for (const bus of buses) {
        const kept: BusSend[] = [];
        const all = bus.sends;
        bus.sends = kept;
        for (const send of all) {
            const target = byId.get(send.to);
            if (!target || target.kind !== 'aux' || target.id === bus.id) continue;
            if (reaches(send.to, bus.id)) continue;
            kept.push(send);
        }
    }
}

// ---------------------------------------------------------------------------------------------------
// Reading a config
// ---------------------------------------------------------------------------------------------------

export function busOf(config: MixerConfig, id: string): BusConfig | undefined {
    return config.buses.find(b => b.id === id);
}

/** The bus a sample on `id` plays through: `id` when the mixer has it and it is not an aux, else `sfx`. */
export function routeOf(config: MixerConfig, id: string): BusId {
    const bus = busOf(config, id);
    return bus && bus.kind === 'bus' ? bus.id : 'sfx';
}

/** `id` and every bus downstream of it to master, in order. */
export function chainOf(config: MixerConfig, id: string): BusConfig[] {
    const out: BusConfig[] = [];
    let cursor = busOf(config, id);
    while (cursor && !out.includes(cursor)) {
        out.push(cursor);
        cursor = cursor.output ? busOf(config, cursor.output) : undefined;
    }
    return out;
}

/** The buses `id` feeds into directly or through others, by output or by send (itself excluded). */
export function downstreamOf(config: MixerConfig, id: string): Set<string> {
    const out = new Set<string>();
    const stack = [id];
    while (stack.length) {
        const bus = busOf(config, stack.pop() as string);
        if (!bus) continue;
        for (const next of [...(bus.output ? [bus.output] : []), ...bus.sends.map(s => s.to)]) {
            if (out.has(next) || next === id) continue;
            out.add(next);
            stack.push(next);
        }
    }
    return out;
}

/**
 * The buses a solo silences: with any bus soloed, every bus that is not soloed, not downstream of a soloed one (its
 * parents and the auxes it sends to stay open, or the solo would be inaudible), and not upstream of one (soloing a
 * group keeps what feeds it). Empty with nothing soloed.
 */
export function soloMuted(config: MixerConfig, soloed: ReadonlySet<string>): Set<string> {
    const out = new Set<string>();
    if (soloed.size === 0) return out;
    const open = new Set<string>(soloed);
    for (const id of soloed) for (const d of downstreamOf(config, id)) open.add(d);
    for (const bus of config.buses) {
        if (open.has(bus.id)) continue;
        const feedsSolo = [...downstreamOf(config, bus.id)].some(d => soloed.has(d));
        if (!feedsSolo) out.add(bus.id);
    }
    return out;
}

/**
 * What decides the graph's wiring, as a string: the buses, their kinds and roles, where each outputs, and its sends'
 * targets and taps. Two configs with the same shape differ only in values (faders, mutes, send levels, insert
 * parameters), which are tuned in place under playing voices; a different shape rewires (mixerGraph.ts). Insert
 * shapes are the racks' own business (`rackShapeOf`), listed only so a caller can compare whole configs.
 */
export function mixerShapeOf(config: MixerConfig): string {
    return config.buses.map(b => `${b.id}:${b.kind}:${b.role ?? ''}>${b.output}[${b.sends.map(s => `${s.to}${s.pre ? '^' : ''}`).join(',')}]`)
        .join('|');
}

export function mixerFullShapeOf(config: MixerConfig): string {
    return `${mixerShapeOf(config)}#${config.buses.map(b => rackShapeOf(b.effects)).join('|')}`;
}

/** The parameter keys a mixer exposes to automation (movie params), with their linear values in `config`. */
export function mixerParamValues(config: MixerConfig): Record<string, number> {
    const out: Record<string, number> = {};
    for (const bus of config.buses) {
        out[levelKey(bus.id)] = bus.muted ? 0 : dbToGain(bus.volume);
        out[duckKey(bus.id)] = 1;
        for (const send of bus.sends) out[sendKey(bus.id, send.to)] = dbToGain(send.level);
    }
    return out;
}

export const levelKey = (bus: string): string => `level:${bus}`;
export const duckKey = (bus: string): string => `duck:${bus}`;
export const sendKey = (bus: string, to: string): string => `send:${bus}:${to}`;
