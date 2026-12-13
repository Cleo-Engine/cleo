/**
 * A Web Audio stand-in for node tests: enough of BaseAudioContext for the effect rack, the mixer graph and the voice
 * chains to build, connect and automate, with every connection and every parameter event recorded so a test can
 * ask where signal goes and what a parameter is doing.
 *
 * It renders nothing. `reaches(a, b)` answers "does signal from a get to b" by walking the recorded connections;
 * `valueAt(param, t)` answers "what is this parameter at time t" from its recorded events.
 */

type ParamEvent =
    | { type: 'set'; v: number; t: number }
    | { type: 'ramp'; v: number; t: number }
    | { type: 'target'; v: number; t: number; tau: number };

export class FakeParam {
    events: ParamEvent[] = [];
    private _value: number;
    constructor(public readonly name: string, value: number, private readonly _ctx: FakeAudioContext) { this._value = value; }
    /** The value now (at the context's current time), with what is scheduled applied. */
    get value(): number { return this.valueAt(this._ctx.currentTime); }
    set value(v: number) { this._value = v; this.events = []; }
    get base(): number { return this._value; }
    setValueAtTime(v: number, t: number): this { this.events.push({ type: 'set', v, t }); this._sort(); return this; }
    linearRampToValueAtTime(v: number, t: number): this { this.events.push({ type: 'ramp', v, t }); this._sort(); return this; }
    setTargetAtTime(v: number, t: number, tau: number): this { this.events.push({ type: 'target', v, t, tau }); this._sort(); return this; }
    cancelScheduledValues(t: number): this { this.events = this.events.filter(e => e.t < t); return this; }
    private _sort(): void { this.events.sort((a, b) => a.t - b.t); }

    /** The value at `t`, as Web Audio would compute it from the events. */
    valueAt(t: number): number {
        let v = this._value;
        let from = { t: -Infinity, v };
        for (let i = 0; i < this.events.length; i++) {
            const e = this.events[i];
            if (e.t > t) {
                if (e.type === 'ramp' && from.t < e.t) return from.v + (e.v - from.v) * ((t - from.t) / (e.t - from.t));
                return v;
            }
            if (e.type === 'set') v = e.v;
            else if (e.type === 'ramp') v = e.v;
            else {
                const next = this.events[i + 1];
                const end = next && next.t <= t ? next.t : t;
                v = e.v + (v - e.v) * Math.exp(-(end - e.t) / e.tau);
            }
            from = { t: e.t, v };
        }
        return v;
    }
}

export class FakeNode {
    readonly outputs = new Set<FakeNode | FakeParam>();
    readonly params: Record<string, FakeParam> = {};
    [key: string]: unknown;
    constructor(public readonly kind: string, readonly context: FakeAudioContext, params: Record<string, number> = {}) {
        for (const [name, v] of Object.entries(params)) {
            const p = new FakeParam(name, v, context);
            this.params[name] = p;
            this[name] = p;
        }
        context.nodes.push(this);
    }
    connect<T extends FakeNode | FakeParam>(dest: T): T { this.outputs.add(dest); return dest; }
    disconnect(dest?: FakeNode | FakeParam): void {
        if (dest) this.outputs.delete(dest); else this.outputs.clear();
    }
}

export class FakeBuffer {
    private readonly _data: Float32Array[];
    constructor(readonly numberOfChannels: number, readonly length: number, readonly sampleRate: number) {
        this._data = Array.from({ length: numberOfChannels }, () => new Float32Array(length));
    }
    get duration(): number { return this.length / this.sampleRate; }
    getChannelData(c: number): Float32Array { return this._data[c]; }
}

export class FakeAudioContext {
    readonly nodes: FakeNode[] = [];
    currentTime = 0;
    sampleRate = 48000;
    readonly destination: FakeNode;
    readonly listener = {};
    /** Running unless a test says otherwise (`suspend()`/`resume()` set it). */
    state: 'running' | 'suspended' | 'closed' = 'running';
    /** Seconds of output delay a test gives the context (audioClock.ts reads them). */
    outputLatency = 0;
    baseLatency = 0;
    /**
     * What `getOutputTimestamp()` answers; absent: the context time `currentTime - outputLatency - baseLatency`
     * heard at `performance.now()`. A test may set `outputTimestamp` to any reading, a bad one included.
     */
    outputTimestamp: { contextTime: number; performanceTime: number } | null = null;

    constructor() { this.destination = new FakeNode('destination', this); }

    getOutputTimestamp(): { contextTime: number; performanceTime: number } {
        return this.outputTimestamp ?? {
            contextTime: Math.max(0, this.currentTime - this.outputLatency - this.baseLatency),
            performanceTime: performance.now(),
        };
    }
    suspend(): Promise<void> { this.state = 'suspended'; return Promise.resolve(); }
    resume(): Promise<void> { this.state = 'running'; return Promise.resolve(); }

    createGain(): FakeNode { return new FakeNode('gain', this, { gain: 1 }); }
    createBiquadFilter(): FakeNode {
        const n = new FakeNode('biquad', this, { frequency: 350, Q: 1, gain: 0, detune: 0 });
        n.type = 'lowpass';
        return n;
    }
    createWaveShaper(): FakeNode { const n = new FakeNode('waveshaper', this); n.curve = null; n.oversample = 'none'; return n; }
    createDelay(): FakeNode { return new FakeNode('delay', this, { delayTime: 0 }); }
    createConvolver(): FakeNode { const n = new FakeNode('convolver', this); n.buffer = null; return n; }
    createDynamicsCompressor(): FakeNode {
        return new FakeNode('compressor', this, { threshold: -24, knee: 30, ratio: 12, attack: 0.003, release: 0.25 });
    }
    createStereoPanner(): FakeNode { return new FakeNode('stereo', this, { pan: 0 }); }
    createAnalyser(): FakeNode {
        const n = new FakeNode('analyser', this);
        n.fftSize = 2048;
        n.smoothingTimeConstant = 0.8;
        n.getFloatTimeDomainData = (out: Float32Array) => out.fill((n.level as number | undefined) ?? 0);
        return n;
    }
    /** A buffer source: what `start` and `stop` were called with is kept (`starts`, `stops`). */
    createBufferSource(): FakeNode {
        const n = new FakeNode('source', this, { playbackRate: 1, detune: 0 });
        n.buffer = null; n.loop = false; n.loopStart = 0; n.loopEnd = 0;
        const starts: { when: number; offset: number; duration?: number }[] = [];
        const stops: number[] = [];
        n.starts = starts; n.stops = stops;
        n.start = (when = 0, offset = 0, duration?: number) => { starts.push({ when, offset, ...(duration !== undefined ? { duration } : {}) }); };
        n.stop = (when = 0) => { stops.push(when); };
        return n;
    }
    createBuffer(channels: number, length: number, sampleRate: number): FakeBuffer {
        return new FakeBuffer(channels, length, sampleRate);
    }

    /** Whether signal leaving `from` reaches `to` through the recorded connections. */
    reaches(from: FakeNode, to: FakeNode): boolean {
        const seen = new Set<FakeNode>();
        const stack: FakeNode[] = [from];
        while (stack.length) {
            const node = stack.pop() as FakeNode;
            if (node === to) return true;
            if (seen.has(node)) continue;
            seen.add(node);
            for (const out of node.outputs) if (out instanceof FakeNode) stack.push(out);
        }
        return false;
    }

    /** This context as the type the code under test takes. */
    get asContext(): BaseAudioContext { return this as unknown as BaseAudioContext; }
}

/** A fake node as the AudioNode type the code under test returns. */
export function fake(node: AudioNode | AudioParam | null | undefined): FakeNode {
    if (!node) throw new Error('no node');
    return node as unknown as FakeNode;
}
