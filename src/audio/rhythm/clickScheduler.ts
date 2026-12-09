/**
 * Clicks on the audio clock: a metronome tick, an assist tick on a rhythm note, a calibration beat. Each is a buffer
 * source started at an exact context time (`start(when)`), so it lands on the music sample-accurately, never a frame
 * late as a sound played "now" from a script would.
 *
 * Scheduled by key, so asking again for the same click each frame is free, and a click whose reason went away (a move
 * replaced the notes it ticked) can be taken back before it sounds. The click itself is synthesized (a short decaying
 * tone) unless a sample is given.
 */

/** What clicks play through. */
export interface ClickHost {
    ctx(): BaseAudioContext | null;
    /** Where a synthesized click goes in (the SFX bus); null: the context's destination. */
    output(): AudioNode | null;
    /** A sample's decoded audio and its input, for a click that plays a sample instead. */
    buffer?(sampleId: string): AudioBuffer | null;
    input?(sampleId: string): AudioNode | null;
}

export interface ClickOptions {
    /** A higher, brighter tick: the first beat of a bar. */
    accent?: boolean;
    /** 0..1. */
    volume?: number;
    /** A sample to play instead of the synthesized tick ('' or absent: the tick). */
    sampleId?: string | null;
}

const clickBuffers = new WeakMap<BaseAudioContext, { plain: AudioBuffer; accent: AudioBuffer }>();

/** A 40 ms tick: a tone (1.5 kHz, 2.2 kHz accented) with a sharp attack and an exponential decay. */
export function clickBuffer(ctx: BaseAudioContext, accent = false): AudioBuffer {
    let pair = clickBuffers.get(ctx);
    if (!pair) {
        const make = (freq: number): AudioBuffer => {
            const rate = ctx.sampleRate || 48000;
            const length = Math.max(1, Math.round(rate * 0.04));
            const buffer = ctx.createBuffer(1, length, rate);
            const data = buffer.getChannelData(0);
            for (let i = 0; i < length; i++) {
                const t = i / rate;
                const attack = Math.min(1, t / 0.0008);
                data[i] = Math.sin(2 * Math.PI * freq * t) * attack * Math.exp(-t / 0.008) * 0.8;
            }
            return buffer;
        };
        pair = { plain: make(1500), accent: make(2200) };
        clickBuffers.set(ctx, pair);
    }
    return accent ? pair.accent : pair.plain;
}

interface Scheduled { src: AudioBufferSourceNode; gain: GainNode; when: number }

export class ClickScheduler {
    private readonly _scheduled = new Map<string, Scheduled>();

    constructor(private readonly _host: ClickHost) {}

    /** Whether a click is scheduled under `key`. */
    public has(key: string): boolean { return this._scheduled.has(key); }

    /** Schedule a click at context time `when` under `key` (once: asking again does nothing). Whether it is. */
    public schedule(key: string, when: number, options: ClickOptions = {}): boolean {
        if (this._scheduled.has(key)) return true;
        const ctx = this._host.ctx();
        if (!ctx || !(when >= ctx.currentTime)) return false;
        let buffer: AudioBuffer | null = null, into: AudioNode | null = null;
        if (options.sampleId && this._host.buffer && this._host.input) {
            buffer = this._host.buffer(options.sampleId);
            into = this._host.input(options.sampleId);
        }
        if (!buffer || !into) { buffer = clickBuffer(ctx, options.accent); into = this._host.output() ?? ctx.destination; }
        const src = ctx.createBufferSource();
        src.buffer = buffer;
        const gain = ctx.createGain();
        gain.gain.value = Math.min(1, Math.max(0, options.volume ?? 1));
        src.connect(gain).connect(into);
        src.start(when);
        this._scheduled.set(key, { src, gain, when });
        return true;
    }

    /** Take back a click that has not sounded yet. */
    public cancel(key: string): void {
        const s = this._scheduled.get(key);
        if (!s) return;
        this._scheduled.delete(key);
        try { s.src.stop(); } catch { /* already done */ }
        try { s.gain.disconnect(); } catch { /* */ }
    }

    /**
     * Once a frame: take back every click still to come whose key is not in `keep`, and forget the ones that have
     * sounded (before context time `now`).
     */
    public update(now: number, keep?: ReadonlySet<string>): void {
        for (const [key, s] of this._scheduled) {
            if (s.when < now - 0.5) { this._scheduled.delete(key); continue; }
            if (keep && s.when > now && !keep.has(key)) this.cancel(key);
        }
    }

    /** Take back every click still to come. */
    public stopAll(): void {
        for (const key of [...this._scheduled.keys()]) this.cancel(key);
    }

    public get size(): number { return this._scheduled.size; }
}
