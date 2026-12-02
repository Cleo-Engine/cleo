import { Howler } from "howler";
import { Logger } from "../core/logger";
import { audioRecorder } from "./movieAudio";
import {
    busOf, chainOf, dbToGain, defaultMixerConfig, duckKey, gainToDb, levelKey, mixerShapeOf, parseMixerConfig, routeOf,
    sendKey, soloMuted, VOLUME_MAX_DB, VOLUME_MIN_DB,
} from "./mixerConfig";
import type { BusConfig, MixerConfig } from "./mixerConfig";
import { MixerGraph, DEZIPPER_TAU } from "./mixerGraph";
import type { BusId } from "./soundSettings";

/**
 * The mixer: the project's buses (mixerConfig.ts) as a live Web Audio graph (mixerGraph.ts) on howler's context, and
 * the values a game changes as it runs.
 *
 *     [sample rack] -> bus ... -> master bus -> Howler.masterGain (the output volume) -> speakers
 *
 * THREE LAYERS OF VALUES. The project's config is what was authored (Studio's Mixer panel). Scripts change the LIVE
 * values on top of it (`setVolume`, `setMuted`, `setGain`), which last until the config changes the same value again
 * or {@link resetToConfig}. Solo is an audition aid and never leaves the editor: it is not in the config, and a movie
 * does not hear it.
 *
 * `master` is a bus like the others, with its own fader and inserts. The OUTPUT volume after it (howler's own volume,
 * {@link masterVolume}) is the player's level: the project's master volume, times what the player sets in a game's
 * options.
 */

type LiveBus = { volume: number; muted: boolean; sends: Map<string, number> };

export interface MeterReading {
    /** dB, `VOLUME_MIN_DB` for silence. */
    peakDb: number;
    rmsDb: number;
    /** A sample at or over full scale. */
    clip: boolean;
}

export class Mixer {
    private _config: MixerConfig = defaultMixerConfig();
    private readonly _live = new Map<string, LiveBus>();
    private readonly _solo = new Set<string>();
    private _soloMuted = new Set<string>();
    /** Each bus's duck gain (linear), 1 when nothing ducks it. */
    private readonly _duck = new Map<string, number>();
    /** Created lazily: touching `Howler.ctx` before a user gesture is what leaves a suspended context. */
    private _graph: MixerGraph | null = null;
    private readonly _warned = new Set<string>();
    private readonly _routeListeners = new Set<() => void>();
    private _metering = false;
    private _meterBuffer: Float32Array<ArrayBuffer> | null = null;
    /** The last value each key was recorded at, so a movie's log holds changes, not frames. */
    private readonly _recorded = new Map<string, number>();

    constructor() {
        this._resetLive();
    }

    // -----------------------------------------------------------------------------------------------
    // The config
    // -----------------------------------------------------------------------------------------------

    /** The authored mixer. */
    public get config(): MixerConfig { return this._config; }

    /**
     * Take a new authored mixer (a project opened, or the Mixer panel changed it). A value the edit changed replaces
     * the live one; values it left alone keep whatever a script set, so editing one fader during Play does not undo
     * the game's own mixing on the others.
     */
    public configure(raw: MixerConfig | unknown): void {
        const next = parseMixerConfig(raw);
        const previous = this._config;
        const reshaped = mixerShapeOf(next) !== mixerShapeOf(previous);
        this._config = next;
        for (const bus of next.buses) {
            const before = busOf(previous, bus.id);
            const live = this._live.get(bus.id);
            if (!before || !live) { this._live.set(bus.id, liveOf(bus)); continue; }
            if (before.volume !== bus.volume) live.volume = bus.volume;
            if (before.muted !== bus.muted) live.muted = bus.muted;
            for (const send of bus.sends) {
                const was = before.sends.find(s => s.to === send.to);
                if (!was || was.level !== send.level || !live.sends.has(send.to)) live.sends.set(send.to, send.level);
            }
            for (const to of [...live.sends.keys()]) if (!bus.sends.some(s => s.to === to)) live.sends.delete(to);
        }
        for (const id of [...this._live.keys()]) if (!busOf(next, id)) { this._live.delete(id); this._duck.delete(id); this._solo.delete(id); }
        this._soloMuted = soloMuted(next, this._solo);
        if (this._graph) {
            this._graph.apply(next, this._graphValues());
            this._recordAll();
        }
        if (reshaped) for (const fn of this._routeListeners) fn();
    }

    /** Every live value back to the authored one, solo off: what leaving Play does. */
    public resetToConfig(): void {
        this._resetLive();
        this._solo.clear();
        this._soloMuted.clear();
        this._duck.clear();
        this._pushAll();
    }

    /** The authored mixer with the live values in place of the authored ones (no solo): what a movie starts from. */
    public liveConfig(): MixerConfig {
        const config = structuredClone(this._config);
        for (const bus of config.buses) {
            const live = this._live.get(bus.id);
            if (!live) continue;
            bus.volume = live.volume;
            bus.muted = live.muted;
            for (const send of bus.sends) send.level = live.sends.get(send.to) ?? send.level;
        }
        return config;
    }

    /** Run `fn` whenever buses are added, removed or rerouted (a sample on a missing bus may have one now). */
    public onRoutesChanged(fn: () => void): () => void {
        this._routeListeners.add(fn);
        return () => { this._routeListeners.delete(fn); };
    }

    // -----------------------------------------------------------------------------------------------
    // Live values
    // -----------------------------------------------------------------------------------------------

    /** Every bus id, master first. */
    public get busIds(): BusId[] { return this._config.buses.map(b => b.id); }
    public has(bus: string): boolean { return !!busOf(this._config, bus); }

    /** A bus's fader now, in dB. */
    public volume(bus: BusId): number { return this._live.get(bus)?.volume ?? 0; }

    /** Move a bus's fader, in dB, over `seconds` (0: at once, with only a de-click). */
    public setVolume(bus: BusId, db: number, seconds = 0): void {
        const live = this._live.get(bus);
        if (!live || !Number.isFinite(db)) return;
        live.volume = Math.min(VOLUME_MAX_DB, Math.max(VOLUME_MIN_DB, db));
        this._pushLevel(bus, tauOf(seconds));
    }

    /** A bus's fader as a linear gain (1 is 0 dB). */
    public gain(bus: BusId): number { return dbToGain(this.volume(bus)); }
    /** Set a bus's fader as a linear gain, 0 (silence) .. about 4 (+12 dB). */
    public setGain(bus: BusId, value: number, seconds = 0): void {
        this.setVolume(bus, gainToDb(Math.max(0, Number.isFinite(value) ? value : 1)), seconds);
    }

    public muted(bus: BusId): boolean { return this._live.get(bus)?.muted ?? false; }
    public setMuted(bus: BusId, muted: boolean): void {
        const live = this._live.get(bus);
        if (!live) return;
        live.muted = muted;
        this._pushLevel(bus);
    }

    /** A send's level in dB, or `VOLUME_MIN_DB` when `bus` has no send to `to`. */
    public sendLevel(bus: BusId, to: BusId): number { return this._live.get(bus)?.sends.get(to) ?? VOLUME_MIN_DB; }
    public setSendLevel(bus: BusId, to: BusId, db: number, seconds = 0): void {
        const live = this._live.get(bus);
        if (!live || !live.sends.has(to) || !Number.isFinite(db)) return;
        live.sends.set(to, Math.min(VOLUME_MAX_DB, Math.max(VOLUME_MIN_DB, db)));
        this._push(sendKey(bus, to), dbToGain(live.sends.get(to) as number), tauOf(seconds));
    }

    /** Solo: an editor audition. Every bus that neither feeds nor is fed by a soloed one goes quiet. Never recorded. */
    public soloed(bus: BusId): boolean { return this._solo.has(bus); }
    public setSolo(bus: BusId, on: boolean): void {
        if (!this.has(bus) || on === this._solo.has(bus)) return;
        if (on) this._solo.add(bus); else this._solo.delete(bus);
        const before = this._soloMuted;
        this._soloMuted = soloMuted(this._config, this._solo);
        for (const id of new Set([...before, ...this._soloMuted])) this._pushLevel(id);
    }
    /** Whether a solo elsewhere is silencing `bus`. */
    public soloMutedBy(bus: BusId): boolean { return this._soloMuted.has(bus); }

    /** A bus's duck gain now (linear; 1 when nothing ducks it). */
    public duckGain(bus: BusId): number { return this._duck.get(bus) ?? 1; }
    /** Set by the ducking pass (ducking.ts). */
    public setDuckGain(bus: BusId, gain: number, tau = DEZIPPER_TAU): void {
        if (!this.has(bus)) return;
        const value = Math.min(1, Math.max(0, gain));
        if (Math.abs((this._duck.get(bus) ?? 1) - value) < 1e-4) return;
        this._duck.set(bus, value);
        this._push(duckKey(bus), value, tau);
    }

    /** Output volume, 0..1: howler's own, after master. What a game's volume option and Options ▸ Engine set. */
    public get masterVolume(): number { return Howler.volume(); }
    public set masterVolume(value: number) {
        const volume = Math.min(1, Math.max(0, Number.isFinite(value) ? value : 1));
        audioRecorder()?.master(volume);
        Howler.volume(volume);
    }

    // -----------------------------------------------------------------------------------------------
    // Routing
    // -----------------------------------------------------------------------------------------------

    /**
     * The node a sample routed to `bus` connects its rack output to. A bus the mixer does not have (deleted, or from
     * another project) plays on `sfx`, with one warning per bus.
     *
     * Null when there is no Web Audio context — howler falls back to HTML5 audio on a device with no Web Audio, and
     * there is nothing to route through. Callers then multiply {@link fallbackGain} into the voice's volume instead.
     */
    public inputFor(bus: BusId): AudioNode | null {
        const routed = routeOf(this._config, bus);
        if (routed !== bus && !this._warned.has(bus)) {
            this._warned.add(bus);
            Logger.print('warn', [`No mixer bus "${bus}": its sounds play on SFX`], 'Audio');
        }
        return this._ensureGraph()?.input(routed) ?? null;
    }

    /** The bus a sample on `bus` really plays through (see {@link inputFor}). */
    public routeOf(bus: BusId): BusId { return routeOf(this._config, bus); }

    /** Without Web Audio: the linear gain a voice on `bus` is multiplied by, its faders and mutes down to master. */
    public fallbackGain(bus: BusId): number {
        let gain = 1;
        for (const b of chainOf(this._config, routeOf(this._config, bus))) gain *= this._level(b.id, true);
        return gain;
    }

    /** The buses whose voices pause with the game: those whose own chain to master has one marked to. */
    public pausingBuses(): Set<string> {
        const out = new Set<string>();
        for (const bus of this._config.buses) {
            if (chainOf(this._config, bus.id).some(b => b.pausesWithGame)) out.add(bus.id);
        }
        return out;
    }

    // -----------------------------------------------------------------------------------------------
    // Meters
    // -----------------------------------------------------------------------------------------------

    /** While on, every bus has an analyser on its output: the Mixer panel turns this on only while it is showing. */
    public get metering(): boolean { return this._metering; }
    public set metering(on: boolean) {
        this._metering = on;
        this._graph?.setMetering(on);
    }

    /** A bus's output level since the last read (one analyser window), or null when not metering. */
    public readMeter(bus: BusId): MeterReading | null {
        const analyser = this._graph?.bus(bus)?.analyser;
        if (!analyser) return null;
        const size = analyser.fftSize;
        if (!this._meterBuffer || this._meterBuffer.length !== size) this._meterBuffer = new Float32Array(new ArrayBuffer(size * 4));
        const data = this._meterBuffer;
        analyser.getFloatTimeDomainData(data);
        let peak = 0, sum = 0;
        for (let i = 0; i < data.length; i++) {
            const v = Math.abs(data[i]);
            if (v > peak) peak = v;
            sum += v * v;
        }
        const rms = Math.sqrt(sum / data.length);
        return { peakDb: gainToDbUnclamped(peak), rmsDb: gainToDbUnclamped(rms), clip: peak >= 1 };
    }

    /** The live graph, for the environment and the music player; null without Web Audio. */
    public get graph(): MixerGraph | null { return this._ensureGraph(); }

    // -----------------------------------------------------------------------------------------------
    // Internals
    // -----------------------------------------------------------------------------------------------

    private _resetLive(): void {
        this._live.clear();
        for (const bus of this._config.buses) this._live.set(bus.id, liveOf(bus));
    }

    /** A bus's fader and mute as a linear gain; `withSolo`: and silenced by a solo elsewhere. */
    private _level(bus: string, withSolo: boolean): number {
        const live = this._live.get(bus);
        if (!live || live.muted || (withSolo && this._soloMuted.has(bus))) return 0;
        return dbToGain(live.volume);
    }

    private _graphValues(): Record<string, number> {
        const out: Record<string, number> = {};
        for (const bus of this._config.buses) {
            out[levelKey(bus.id)] = this._level(bus.id, true);
            out[duckKey(bus.id)] = this._duck.get(bus.id) ?? 1;
            for (const send of bus.sends) out[sendKey(bus.id, send.to)] = dbToGain(this._live.get(bus.id)?.sends.get(send.to) ?? send.level);
        }
        return out;
    }

    private _ensureGraph(): MixerGraph | null {
        if (this._graph) return this._graph;
        const ctx = Howler.ctx as AudioContext | undefined;
        const master = Howler.masterGain as GainNode | undefined;
        if (!ctx || !master) return null;
        this._graph = new MixerGraph(ctx, master);
        this._graph.apply(this._config, this._graphValues());
        this._graph.setMetering(this._metering);
        return this._graph;
    }

    private _pushLevel(bus: string, tau = DEZIPPER_TAU): void {
        const graph = this._graph;
        if (graph) graph.set(levelKey(bus), this._level(bus, true), tau);
        this._record(levelKey(bus), this._level(bus, false), tau);
    }

    private _push(key: string, value: number, tau = DEZIPPER_TAU): void {
        this._graph?.set(key, value, tau);
        this._record(key, value, tau);
    }

    private _pushAll(): void {
        if (this._graph) this._graph.apply(this._config, this._graphValues());
        this._recordAll();
    }

    /** Log a value into a recording movie, when it changed. A movie never hears a solo. */
    private _record(key: string, value: number, tau: number): void {
        const recorder = audioRecorder();
        if (!recorder) return;
        if (this._recorded.get(key) === value) return;
        this._recorded.set(key, value);
        recorder.param(key, value, tau);
    }

    private _recordAll(): void {
        if (!audioRecorder()) return;
        for (const bus of this._config.buses) {
            this._record(levelKey(bus.id), this._level(bus.id, false), DEZIPPER_TAU);
            for (const send of bus.sends) this._record(sendKey(bus.id, send.to), dbToGain(this._live.get(bus.id)?.sends.get(send.to) ?? send.level), DEZIPPER_TAU);
        }
    }

    /**
     * Seed what a new recording (already installed) starts from — {@link liveConfig}, ducks open — so its log holds
     * only changes from here; a duck already closed is logged at once.
     */
    public beginRecording(): void {
        this._recorded.clear();
        const config = this.liveConfig();
        for (const bus of config.buses) {
            this._recorded.set(levelKey(bus.id), bus.muted ? 0 : dbToGain(bus.volume));
            this._recorded.set(duckKey(bus.id), 1);
            for (const send of bus.sends) this._recorded.set(sendKey(bus.id, send.to), dbToGain(send.level));
        }
        for (const [bus, gain] of this._duck) this._record(duckKey(bus), gain, 0);
    }
}

function liveOf(bus: BusConfig): LiveBus {
    return { volume: bus.volume, muted: bus.muted, sends: new Map(bus.sends.map(s => [s.to, s.level])) };
}

/** Seconds a move should take, as the time constant of an exponential approach that gets there (to 1%) in that time. */
export function tauOf(seconds: number): number {
    return seconds > 0 ? seconds / 4.6 : DEZIPPER_TAU;
}

function gainToDbUnclamped(gain: number): number {
    return gain > 0 ? Math.max(VOLUME_MIN_DB, 20 * Math.log10(gain)) : VOLUME_MIN_DB;
}
