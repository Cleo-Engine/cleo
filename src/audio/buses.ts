import { Howler } from "howler";
import { Logger } from "../core/logger";
import { audioRecorder } from "./movieAudio";
import {
    busOf, chainOf, dbToGain, defaultMixerConfig, duckKey, gainToDb, levelKey, mixerShapeOf, parseMixerConfig, routeOf,
    sendKey, soloMuted, VOLUME_MAX_DB, VOLUME_MIN_DB,
} from "./mixerConfig";
import type { BusConfig, MixerConfig, SnapshotConfig, SnapshotValue } from "./mixerConfig";
import { MixerGraph, DEZIPPER_TAU } from "./mixerGraph";
import type { BusId, SoundEffect } from "./soundSettings";
import { Ducker } from "./ducking";
import { SnapshotMixer } from "./snapshots";

/**
 * The mixer: the project's buses (mixerConfig.ts) as a live Web Audio graph (mixerGraph.ts) on howler's context, and
 * the values an application changes as it runs.
 *
 *     [sample rack] -> bus ... -> master bus -> Howler.masterGain (the output volume) -> speakers
 *
 * THREE LAYERS OF VALUES. The project's config is what was authored (Studio's Mixer panel). Scripts change the LIVE
 * values on top of it (`setVolume`, `setMuted`, `setGain`), which last until the config changes the same value again
 * or {@link resetToConfig}. Solo is an audition aid and never leaves the editor: it is not in the config, and a movie
 * does not hear it.
 *
 * `master` is a bus like the others, with its own fader and inserts. The OUTPUT volume after it (howler's own volume,
 * {@link masterVolume}) is the player's level: the project's master volume, times what the player sets in an
 * application's options.
 *
 * Over the live values, once a frame ({@link frame}): SNAPSHOTS (a base one crossfaded, overlays stacked by intensity,
 * snapshots.ts) and DUCKING (a trigger bus's voices turning a target bus down, ducking.ts).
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
    private _meterRequests = 0;
    private _meterBuffer: Float32Array<ArrayBuffer> | null = null;
    /** The last value each key was recorded at, so a movie's log holds changes, not frames. */
    private readonly _recorded = new Map<string, number>();
    private readonly _ducker = new Ducker();
    private readonly _snapshots = new SnapshotMixer();
    /** What the snapshots set now, by path (empty with none applied). */
    private _snapValues = new Map<string, SnapshotValue>();
    /** Levels reported this frame by sources that are not samples' voices (music stems, dialogue), linear. */
    private readonly _reports = new Map<string, number>();
    /** The last insert settings logged per bus into a recording movie (as JSON), so only changes are logged. */
    private readonly _recordedFx = new Map<string, string>();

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
     * the application's own mixing on the others.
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

    /** Every live value back to the authored one, solo, snapshots and ducks off: what leaving Play does. */
    public resetToConfig(): void {
        this._resetLive();
        this._solo.clear();
        this._soloMuted.clear();
        this._duck.clear();
        this._ducker.reset();
        this._snapshots.reset();
        const hadFx = [...this._snapValues.keys()].some(p => p.includes('.fx.'));
        this._snapValues = new Map();
        this._pushAll();
        if (hadFx) for (const bus of this._config.buses) this._tuneFx(bus.id);
    }

    /**
     * The authored mixer with the values it plays at now in place of the authored ones (a script's, a snapshot's; no
     * solo): what a movie starts from.
     */
    public liveConfig(): MixerConfig {
        const config = structuredClone(this._config);
        for (const bus of config.buses) {
            bus.volume = this.effectiveVolume(bus.id);
            bus.muted = this.effectiveMuted(bus.id);
            for (const send of bus.sends) send.level = this.effectiveSend(bus.id, send.to);
            bus.effects = this._effectiveEffects(bus.id);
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
        this._push(sendKey(bus, to), dbToGain(this.effectiveSend(bus, to)), tauOf(seconds));
    }

    /** The fader a bus plays at now: a snapshot's, else the live one. */
    public effectiveVolume(bus: BusId): number {
        const v = this._snapValues.get(`bus.${bus}.volume`);
        return typeof v === 'number' ? v : this.volume(bus);
    }
    public effectiveMuted(bus: BusId): boolean {
        const v = this._snapValues.get(`bus.${bus}.muted`);
        return typeof v === 'boolean' ? v : this.muted(bus);
    }
    public effectiveSend(bus: BusId, to: BusId): number {
        const v = this._snapValues.get(`bus.${bus}.send.${to}`);
        return typeof v === 'number' ? v : this.sendLevel(bus, to);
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
        // Open (1) exactly once it is within a hair of it, so a released duck is not left a rounding error down.
        const value = gain >= 0.9999 ? 1 : Math.min(1, Math.max(0, gain));
        const current = this._duck.get(bus) ?? 1;
        if (value === current || (value !== 1 && Math.abs(current - value) < 1e-4)) return;
        if (value === 1) this._duck.delete(bus); else this._duck.set(bus, value);
        this._push(duckKey(bus), value, tau);
    }

    // -----------------------------------------------------------------------------------------------
    // Snapshots and ducking
    // -----------------------------------------------------------------------------------------------

    /**
     * Crossfade to the snapshot named `name` (its id or its name; null: back to the live mix) over `seconds` (absent:
     * the snapshot's own fade). Unknown names are ignored, with a warning.
     */
    public snapshot(name: string | null, seconds?: number): void {
        if (name === null) {
            const current = this._snapshotOf(this._snapshots.base ?? '');
            this._snapshots.setBase(null, seconds ?? current?.fade ?? 1);
            return;
        }
        const snap = this._snapshotOf(name);
        if (!snap) { this._warnSnapshot(name); return; }
        this._snapshots.setBase(snap.id, seconds ?? snap.fade);
    }

    /** The base snapshot applied (or fading in) now, by id, or null for the live mix. */
    public get activeSnapshot(): string | null { return this._snapshots.base; }

    /**
     * Lay snapshot `name` over the mix at `intensity` (0..1), reached over `seconds`: an overlay an application moves
     * continuously (how deep under water, how low the health). Overlays stack by their order in the project's list.
     */
    public overlay(name: string, intensity = 1, seconds = 0): void {
        const snap = this._snapshotOf(name);
        if (!snap) { this._warnSnapshot(name); return; }
        this._snapshots.setOverlay(snap.id, intensity, seconds);
    }

    /** Take overlay `name` off, over `seconds`. */
    public clearOverlay(name: string, seconds = 0): void {
        const snap = this._snapshotOf(name);
        if (snap) this._snapshots.setOverlay(snap.id, 0, seconds);
    }

    /** The overlays on now, and how strongly. */
    public overlays(): { id: string; intensity: number }[] { return this._snapshots.overlays(); }

    /** The live mix as snapshot values: every bus's fader, mute and sends. What Studio's Capture saves. */
    public captureValues(): Record<string, SnapshotValue> {
        const out: Record<string, SnapshotValue> = {};
        for (const bus of this._config.buses) {
            out[`bus.${bus.id}.volume`] = Math.round(this.effectiveVolume(bus.id) * 10) / 10;
            out[`bus.${bus.id}.muted`] = this.effectiveMuted(bus.id);
            for (const send of bus.sends) out[`bus.${bus.id}.send.${send.to}`] = Math.round(this.effectiveSend(bus.id, send.to) * 10) / 10;
        }
        return out;
    }

    /**
     * A source that is not a sample's voice (a music stem, a dialogue line) says how loud it is on `bus` this frame,
     * linear, for ducking.
     */
    public reportLevel(bus: BusId, level: number): void {
        if (!(level > 0)) return;
        this._reports.set(bus, Math.max(this._reports.get(bus) ?? 0, level));
    }

    /**
     * Once a frame (AudioManager.frame): advance the snapshots' fades and the ducks. `voiceLevels`: each bus's loudest
     * sample voice now (linear, by the bus the sample names), for the ducking rules' triggers.
     */
    public frame(now: number, dt: number, voiceLevels?: ReadonlyMap<string, number>): void {
        const rules = this._config.ducking.filter(r => r.enabled);
        if (rules.length || this._duck.size) {
            const levels = new Map<string, number>();
            const feed = (bus: string, level: number) => {
                const db = level > 0 ? 20 * Math.log10(level) : VOLUME_MIN_DB;
                for (const b of chainOf(this._config, routeOf(this._config, bus))) levels.set(b.id, Math.max(levels.get(b.id) ?? VOLUME_MIN_DB, db));
            };
            if (voiceLevels) for (const [bus, level] of voiceLevels) feed(bus, level);
            for (const [bus, level] of this._reports) feed(bus, level);
            const gains = this._ducker.update(rules, levels, now, dt);
            for (const [bus, gain] of gains) this.setDuckGain(bus, gain, 0.02);
            for (const bus of [...this._duck.keys()]) if (!gains.has(bus)) this.setDuckGain(bus, 1, 0.02);
        }
        this._reports.clear();

        if (!this._snapshots.active && this._snapValues.size === 0) return;
        this._snapshots.advance(dt);
        const previous = this._snapValues;
        const next = this._snapshots.active
            ? this._snapshots.values(this._config.snapshots, this._liveValues(this._config.snapshots))
            : new Map<string, SnapshotValue>();
        this._snapValues = next;
        const levelBuses = new Set<string>(), fxBuses = new Set<string>();
        for (const path of new Set([...previous.keys(), ...next.keys()])) {
            if (previous.get(path) === next.get(path)) continue;
            const [, bus, field, to] = path.split('.');
            if (field === 'volume' || field === 'muted') levelBuses.add(bus);
            else if (field === 'send') this._push(sendKey(bus, to), dbToGain(this.effectiveSend(bus, to)), SNAPSHOT_TAU);
            else if (field === 'fx') fxBuses.add(bus);
        }
        for (const bus of levelBuses) this._pushLevel(bus, SNAPSHOT_TAU);
        for (const bus of fxBuses) this._tuneFx(bus);
    }

    /** The live values of every path `snapshots` name, for blending from. */
    private _liveValues(snapshots: readonly SnapshotConfig[]): Map<string, SnapshotValue> {
        const out = new Map<string, SnapshotValue>();
        for (const snap of snapshots) {
            for (const path of Object.keys(snap.values)) {
                if (out.has(path)) continue;
                const [, bus, field, a, b] = path.split('.');
                if (field === 'volume') out.set(path, this.volume(bus));
                else if (field === 'muted') out.set(path, this.muted(bus));
                else if (field === 'send') out.set(path, this.sendLevel(bus, a));
                else if (field === 'fx') {
                    const effect = busOf(this._config, bus)?.effects.find(e => e.id === a) as Record<string, unknown> | undefined;
                    const v = effect?.[b];
                    if (typeof v === 'number') out.set(path, v);
                }
            }
        }
        return out;
    }

    /** A bus's inserts with the snapshots' parameters in place of the authored ones. */
    private _effectiveEffects(bus: string): SoundEffect[] {
        const effects = busOf(this._config, bus)?.effects ?? [];
        const prefix = `bus.${bus}.fx.`;
        if (![...this._snapValues.keys()].some(p => p.startsWith(prefix))) return effects;
        return effects.map(effect => {
            const out = { ...effect } as Record<string, unknown>;
            for (const [path, value] of this._snapValues) {
                if (!path.startsWith(`${prefix}${effect.id}.`) || typeof value !== 'number') continue;
                const param = path.slice(prefix.length + (effect.id?.length ?? 0) + 1);
                if (typeof out[param] === 'number') out[param] = value;
            }
            return out as SoundEffect;
        });
    }

    /** Retune a bus's inserts to their effective settings, and log them into a recording movie. */
    private _tuneFx(bus: string): void {
        const effects = this._effectiveEffects(bus);
        this._graph?.bus(bus)?.rack.apply(effects);
        const recorder = audioRecorder();
        if (!recorder) return;
        const json = JSON.stringify(effects);
        if (this._recordedFx.get(bus) === json) return;
        this._recordedFx.set(bus, json);
        recorder.fx(bus, effects);
    }

    private _snapshotOf(name: string): SnapshotConfig | undefined {
        return this._config.snapshots.find(s => s.id === name) ?? this._config.snapshots.find(s => s.name === name);
    }

    private _warnSnapshot(name: string): void {
        const key = `snapshot:${name}`;
        if (this._warned.has(key)) return;
        this._warned.add(key);
        Logger.print('warn', [`No mixer snapshot "${name}"`], 'Audio');
    }

    /** Output volume, 0..1: howler's own, after master. What an application's volume option and Options ▸ Engine set. */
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

    /** The buses whose voices pause with the application: those whose own chain to master has one marked to. */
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

    /** While on, every bus has an analyser on its output. On while anything holds a {@link requestMetering}. */
    public get metering(): boolean { return this._metering; }

    /**
     * Ask for the meters; call what it returns to let go. Counted, so a panel remounted (its old copy letting go after
     * the new one asked) leaves them on.
     */
    public requestMetering(): () => void {
        this._meterRequests++;
        this._setMetering(true);
        let released = false;
        return () => {
            if (released) return;
            released = true;
            this._meterRequests = Math.max(0, this._meterRequests - 1);
            if (this._meterRequests === 0) this._setMetering(false);
        };
    }

    private _setMetering(on: boolean): void {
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

    /** A bus's fader and mute as a linear gain (snapshots applied); `withSolo`: and silenced by a solo elsewhere. */
    private _level(bus: string, withSolo: boolean): number {
        if (!this._live.has(bus) || this.effectiveMuted(bus) || (withSolo && this._soloMuted.has(bus))) return 0;
        return dbToGain(this.effectiveVolume(bus));
    }

    private _graphValues(): Record<string, number> {
        const out: Record<string, number> = {};
        for (const bus of this._config.buses) {
            out[levelKey(bus.id)] = this._level(bus.id, true);
            out[duckKey(bus.id)] = this._duck.get(bus.id) ?? 1;
            for (const send of bus.sends) out[sendKey(bus.id, send.to)] = dbToGain(this.effectiveSend(bus.id, send.to));
        }
        return out;
    }

    private _ensureGraph(): MixerGraph | null {
        const ctx = Howler.ctx as AudioContext | undefined;
        const master = Howler.masterGain as GainNode | undefined;
        // A context Howler has since replaced (Howler.unload makes a new one): the graph on the old one is dead, and a
        // sample's rack on the new one cannot connect to it. Build it again on the live one and have every sample
        // reconnect (AudioManager rewires them on a route change).
        let replaced = false;
        if (this._graph && ctx && this._graph.context !== ctx) {
            try { this._graph.dispose(); } catch { /* its context is closed */ }
            this._graph = null;
            replaced = true;
        }
        if (this._graph) return this._graph;
        if (!ctx || !master) return null;
        this._graph = new MixerGraph(ctx, master);
        this._graph.apply(this._config, this._graphValues());
        this._graph.setMetering(this._metering);
        if (replaced) for (const fn of this._routeListeners) fn();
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
            for (const send of bus.sends) this._record(sendKey(bus.id, send.to), dbToGain(this.effectiveSend(bus.id, send.to)), DEZIPPER_TAU);
        }
    }

    /**
     * Seed what a new recording (already installed) starts from — {@link liveConfig}, ducks open — so its log holds
     * only changes from here; a duck already closed is logged at once.
     */
    public beginRecording(): void {
        this._recorded.clear();
        this._recordedFx.clear();
        for (const bus of this._config.buses) this._recordedFx.set(bus.id, JSON.stringify(this._effectiveEffects(bus.id)));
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

/** The smoothing between two frames of a snapshot's fade: the fade itself moves the values frame by frame. */
const SNAPSHOT_TAU = 0.03;

/** Seconds a move should take, as the time constant of an exponential approach that gets there (to 1%) in that time. */
export function tauOf(seconds: number): number {
    return seconds > 0 ? seconds / 4.6 : DEZIPPER_TAU;
}

function gainToDbUnclamped(gain: number): number {
    return gain > 0 ? Math.max(VOLUME_MIN_DB, 20 * Math.log10(gain)) : VOLUME_MIN_DB;
}
