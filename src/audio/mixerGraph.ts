import { EffectRack } from './effectRack';
import { dbToGain, mixerShapeOf, duckKey, levelKey, sendKey } from './mixerConfig';
import type { BusConfig, MixerConfig } from './mixerConfig';

/**
 * The mixer's Web Audio graph, built from a {@link MixerConfig}. ONE builder for the live application (buses.ts, on
 * howler's context) and for a movie's offline mix (movieAudio.ts, on an OfflineAudioContext), so a render hears exactly
 * the routing, inserts and levels the application does.
 *
 * Per bus:
 *
 *     input -> [environment] -> rack -> duck -> level -> parent.input   (master: -> destination)
 *                                         |        `-> post-fader sends -> aux.input
 *                                         `-> pre-fader sends -> aux.input
 *                                                  (+ an analyser on level, only while metering)
 *
 * `input` and `level` (the bus's output) are made once per bus id and NEVER replaced, so a sample rack connected to a
 * bus's input stays connected across every edit but the bus's deletion. A change of SHAPE (`mixerShapeOf`: which
 * buses, where each outputs, its sends) rewires; anything else is tuned in place with short `setTargetAtTime` moves,
 * which is what keeps a fader drag under a sustained note free of clicks.
 */

/** One bus's nodes. */
export class BusNodes {
    readonly input: GainNode;
    readonly rack: EffectRack;
    readonly duck: GainNode;
    /** The fader (with the mute folded in), and the bus's output: what the parent, the post sends and the meter read. */
    readonly level: GainNode;
    /** The environment's stage, between input and rack: silent until there is an environment (reverb zones). */
    environment: { input: AudioNode; output: AudioNode } | null = null;
    readonly sends = new Map<string, { gain: GainNode; pre: boolean }>();
    analyser: AnalyserNode | null = null;

    constructor(ctx: BaseAudioContext) {
        this.input = ctx.createGain();
        this.rack = new EffectRack(ctx);
        this.duck = ctx.createGain();
        this.level = ctx.createGain();
        this.input.connect(this.rack.input);
        this.rack.output.connect(this.duck);
        this.duck.connect(this.level);
    }

    get output(): AudioNode { return this.level; }
}

/** How fast a value set without a time of its own reaches its target: short enough to feel immediate, long enough not to click. */
export const DEZIPPER_TAU = 0.012;

/**
 * Move `param` to `value`: from `when` (default: now), approaching with time constant `tau` (0: a step). The one way
 * the mixer moves a parameter, so a fader, a duck and a snapshot crossfade never write `.value` under a sounding note.
 */
export function moveParam(param: AudioParam, value: number, ctx: BaseAudioContext, tau = DEZIPPER_TAU, when?: number): void {
    const at = when ?? ctx.currentTime;
    try {
        param.cancelScheduledValues(at);
        if (tau > 0) {
            // Anchor the approach at the value it is leaving, or the curve restarts from the last scheduled event.
            param.setValueAtTime(param.value, at);
            param.setTargetAtTime(value, at, tau);
        } else param.setValueAtTime(value, at);
    } catch {
        param.value = value;
    }
}

export class MixerGraph {
    private readonly _ctx: BaseAudioContext;
    private readonly _destination: AudioNode;
    private readonly _buses = new Map<string, BusNodes>();
    private _shape: string | null = null;
    private _config: MixerConfig | null = null;
    private _metering = false;

    /** `destination`: where master ends (howler's master gain live; the output-volume gain in a movie). */
    constructor(ctx: BaseAudioContext, destination: AudioNode) {
        this._ctx = ctx;
        this._destination = destination;
    }

    public get context(): BaseAudioContext { return this._ctx; }
    public get config(): MixerConfig | null { return this._config; }

    /** A bus's nodes, or undefined for a bus the config has none of. */
    public bus(id: string): BusNodes | undefined { return this._buses.get(id); }

    /** The node a sample routed to `id` connects its rack to; null when there is no such bus. */
    public input(id: string): AudioNode | null { return this._buses.get(id)?.input ?? null; }

    /**
     * Build or update the graph for `config`, with every value at `values` (linear, keyed as `mixerParamValues`):
     * the first build sets them outright, later ones move to them. Returns the ids of buses it removed, whose inputs
     * anything still connected to must reconnect.
     */
    public apply(config: MixerConfig, values: Record<string, number>, tau = DEZIPPER_TAU): string[] {
        const first = this._config === null;
        const removed: string[] = [];
        const shape = mixerShapeOf(config);
        if (shape !== this._shape) {
            const ids = new Set(config.buses.map(b => b.id));
            for (const [id, nodes] of this._buses) {
                if (ids.has(id)) continue;
                this._dispose(nodes);
                this._buses.delete(id);
                removed.push(id);
            }
            for (const bus of config.buses) {
                if (!this._buses.has(bus.id)) this._buses.set(bus.id, new BusNodes(this._ctx));
            }
            for (const bus of config.buses) this._wire(bus);
            this._shape = shape;
        }
        for (const bus of config.buses) {
            const nodes = this._buses.get(bus.id);
            if (!nodes) continue;
            nodes.rack.apply(bus.effects);
            this._set(nodes.level.gain, values[levelKey(bus.id)] ?? (bus.muted ? 0 : dbToGain(bus.volume)), first ? 0 : tau);
            this._set(nodes.duck.gain, values[duckKey(bus.id)] ?? 1, first ? 0 : tau);
            for (const send of bus.sends) {
                const s = nodes.sends.get(send.to);
                if (s) this._set(s.gain.gain, values[sendKey(bus.id, send.to)] ?? dbToGain(send.level), first ? 0 : tau);
            }
        }
        this._config = config;
        return removed;
    }

    /** The AudioParam behind a parameter key (`level:<bus>`, `duck:<bus>`, `send:<bus>:<aux>`), for automation. */
    public param(key: string): AudioParam | null {
        const [kind, bus, to] = key.split(':');
        const nodes = this._buses.get(bus);
        if (!nodes) return null;
        if (kind === 'level') return nodes.level.gain;
        if (kind === 'duck') return nodes.duck.gain;
        if (kind === 'send') return nodes.sends.get(to)?.gain.gain ?? null;
        return null;
    }

    /** Move a parameter (see {@link param}); `tau` 0 steps it. */
    public set(key: string, value: number, tau = DEZIPPER_TAU, when?: number): void {
        const param = this.param(key);
        if (param) moveParam(param, value, this._ctx, tau, when);
    }

    /** Put an analyser on every bus's output (or take them off): what the meters read. Off costs nothing. */
    public setMetering(on: boolean): void {
        if (on === this._metering) return;
        this._metering = on;
        for (const nodes of this._buses.values()) this._meter(nodes);
    }

    public get metering(): boolean { return this._metering; }

    /**
     * Put `stage` (or with null, take it out) between an environment bus's input and its rack: the place's reverb
     * (reverb zones). Without one, the environment bus is silent.
     */
    public setEnvironmentStage(busId: string, stage: { input: AudioNode; output: AudioNode } | null): void {
        const nodes = this._buses.get(busId);
        if (!nodes) return;
        const bus = this._config?.buses.find(b => b.id === busId);
        try { nodes.input.disconnect(); } catch { /* not connected */ }
        if (nodes.environment) { try { nodes.environment.output.disconnect(); } catch { /* detached */ } }
        nodes.environment = stage;
        this._connectHead(nodes, bus);
    }

    public dispose(): void {
        for (const nodes of this._buses.values()) this._dispose(nodes);
        this._buses.clear();
        this._shape = null;
        this._config = null;
    }

    // -----------------------------------------------------------------------------------------------

    private _set(param: AudioParam, value: number, tau: number): void {
        if (tau <= 0) {
            try { param.cancelScheduledValues(0); } catch { /* nothing scheduled */ }
            param.value = value;
            return;
        }
        if (Math.abs(param.value - value) < 1e-6) return;
        moveParam(param, value, this._ctx, tau);
    }

    /** The head of a bus: input straight into the rack, or through the environment stage for the environment aux. */
    private _connectHead(nodes: BusNodes, bus: BusConfig | undefined): void {
        if (bus?.role === 'environment') {
            if (nodes.environment) {
                nodes.input.connect(nodes.environment.input);
                nodes.environment.output.connect(nodes.rack.input);
            }
            // No stage: nothing reaches the rack, and the environment is silent.
            return;
        }
        nodes.input.connect(nodes.rack.input);
    }

    /** (Re)connect a bus's head, output and sends. Its rack's inner chain and its duck -> level stay as they are. */
    private _wire(bus: BusConfig): void {
        const nodes = this._buses.get(bus.id) as BusNodes;
        try { nodes.input.disconnect(); } catch { /* not connected */ }
        if (nodes.environment) {
            try { nodes.environment.output.disconnect(); } catch { /* detached */ }
            if (bus.role !== 'environment') nodes.environment = null;
        }
        this._connectHead(nodes, bus);
        try { nodes.level.disconnect(); } catch { /* not connected */ }
        for (const s of nodes.sends.values()) { try { s.gain.disconnect(); } catch { /* detached */ } }
        try { nodes.duck.disconnect(); } catch { /* not connected */ }
        nodes.duck.connect(nodes.level);

        const parent = bus.output ? this._buses.get(bus.output) : undefined;
        nodes.level.connect(parent ? parent.input : this._destination);

        const keep = new Map<string, { gain: GainNode; pre: boolean }>();
        for (const send of bus.sends) {
            const target = this._buses.get(send.to);
            if (!target) continue;
            const gain = nodes.sends.get(send.to)?.gain ?? this._ctx.createGain();
            if (!nodes.sends.has(send.to)) gain.gain.value = dbToGain(send.level);
            (send.pre ? nodes.duck : nodes.level).connect(gain);
            gain.connect(target.input);
            keep.set(send.to, { gain, pre: send.pre });
        }
        nodes.sends.clear();
        for (const [k, v] of keep) nodes.sends.set(k, v);
        if (nodes.analyser) { nodes.analyser = null; }
        this._meter(nodes);
    }

    private _meter(nodes: BusNodes): void {
        if (this._metering && !nodes.analyser) {
            const analyser = (this._ctx as BaseAudioContext & { createAnalyser?: () => AnalyserNode }).createAnalyser?.();
            if (!analyser) return;
            analyser.fftSize = 2048;
            analyser.smoothingTimeConstant = 0;
            nodes.level.connect(analyser);
            nodes.analyser = analyser;
        } else if (!this._metering && nodes.analyser) {
            try { nodes.level.disconnect(nodes.analyser); } catch { /* detached */ }
            nodes.analyser = null;
        }
    }

    private _dispose(nodes: BusNodes): void {
        for (const n of [nodes.input, nodes.duck, nodes.level, ...[...nodes.sends.values()].map(s => s.gain)]) {
            try { n.disconnect(); } catch { /* detached */ }
        }
        if (nodes.environment) { try { nodes.environment.output.disconnect(); } catch { /* detached */ } }
        nodes.rack.dispose();
    }
}
