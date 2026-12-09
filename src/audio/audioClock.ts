/**
 * The audio clock as the player HEARS it, mapped onto the `performance.now()` clock that input events, frames and
 * scripts run on.
 *
 * `AudioContext.currentTime` is not what is heard. It is how far the audio thread has rendered, which is ahead of
 * the speakers by the output latency (a few ms on a wired output, 100-250 ms on Bluetooth), and it moves in chunks
 * (one render callback at a time), so read once a frame it stands still for a frame and then jumps. A rhythm game
 * judging a press against it is wrong by the latency and jittery by the chunk.
 *
 * `getOutputTimestamp()` answers the real question: which context time is leaving the speakers, and at what
 * `performance.now()` moment. Their difference is one OFFSET between the two clocks, and with it any moment on one
 * clock is a moment on the other: a key press's `event.timeStamp` becomes the song time the player heard when they
 * pressed, and a frame's time becomes the song time to draw. The offset is measured every sync, checked (browsers
 * have shipped zeroed, stale and wrongly scaled timestamps), smoothed so a noisy reading cannot shake notes on
 * screen, and snapped only when it moves a lot (the context resumed, the tab came back).
 *
 * Where the timestamp is missing or keeps failing its checks, the fallback is `currentTime` (dated by when it last
 * changed) less `outputLatency + baseLatency`: coarser, still on the heard side.
 *
 * Pure of Howler and the engine: give it a context getter and (for tests) a clock.
 */

/** What the clock reads off an `AudioContext`: a fake one in tests provides the same. */
export interface AudioClockContext {
    readonly currentTime: number;
    readonly state?: string;
    readonly outputLatency?: number;
    readonly baseLatency?: number;
    getOutputTimestamp?(): { contextTime?: number; performanceTime?: number };
}

/** Milliseconds between two syncs: reading the timestamp is cheap, but not free. */
const SYNC_EVERY_MS = 4;
/** A measured offset this far (s) from the held one is a new clock (a resume, a device change): snapped to. */
const SNAP_SECONDS = 0.05;
/** Smoothing of the held offset toward each reading, and the most it moves in one sync (s). */
const ALPHA = 0.1;
const MAX_SLEW = 0.0005;
/** A gap between syncs this long (ms) means the page slept (a hidden tab): the next reading is snapped to. */
const SLEEP_MS = 500;
/** Consecutive rejected timestamps, on a context that has run a while, before only the fallback is used. */
const MAX_REJECTS = 5;

export class AudioClock {
    /** Context seconds minus performance seconds: heard context time at perf `ms` is `ms / 1000 + offset`. */
    private _offset = NaN;
    private _lastSync = -Infinity;
    private _snapNext = true;
    private _rejects = 0;
    private _fallbackOnly = false;
    /** A reference reading for the rate check: a timestamp whose two clocks must advance together. */
    private _ref: { ctx: number; perf: number } | null = null;
    /** The context's `currentTime` at the last sync, and the perf ms it was first seen at. */
    private _lastCurrent = NaN;
    private _lastCurrentAt = NaN;
    private _context: AudioClockContext | null = null;
    private _running = false;
    /** The last heard time handed out, so it never goes back. */
    private _lastHeard = -Infinity;
    private _source: 'timestamp' | 'fallback' | 'none' = 'none';

    constructor(
        private readonly _ctx: () => AudioClockContext | null,
        private readonly _perfNow: () => number = () => (typeof performance !== 'undefined' ? performance.now() : Date.now()),
    ) {}

    /** Whether the context is there and running (its clock advancing). */
    public get running(): boolean { this.sync(); return this._running; }

    /** Where the offset came from at the last sync: the output timestamp, the latency fallback, or nothing yet. */
    public get source(): 'timestamp' | 'fallback' | 'none' { return this._source; }

    /** Seconds between what is rendered (`currentTime`) and what is heard now: the output delay. */
    public get outputDelay(): number {
        const ctx = this._ctx();
        if (!ctx) return 0;
        return Math.max(0, ctx.currentTime - this.heardNow());
    }

    /** Measure the two clocks again (at most every few ms). Everything below calls it; a frame may too. */
    public sync(): void {
        const ctx = this._ctx();
        if (ctx !== this._context) this._reset(ctx);
        if (!ctx) { this._running = false; return; }
        const now = this._perfNow();
        if (now - this._lastSync < SYNC_EVERY_MS) return;
        if (now - this._lastSync > SLEEP_MS) this._snapNext = true;
        this._lastSync = now;

        const running = ctx.state === undefined || ctx.state === 'running';
        if (running !== this._running) { this._running = running; this._snapNext = true; }
        if (!running) return;

        if (ctx.currentTime !== this._lastCurrent) { this._lastCurrent = ctx.currentTime; this._lastCurrentAt = now; }
        const measured = this._measure(ctx, now);
        if (!Number.isFinite(measured)) return;
        if (!Number.isFinite(this._offset) || this._snapNext || Math.abs(measured - this._offset) > SNAP_SECONDS) {
            this._offset = measured;
            this._snapNext = false;
            return;
        }
        const step = (measured - this._offset) * ALPHA;
        this._offset += Math.max(-MAX_SLEW, Math.min(MAX_SLEW, step));
    }

    /**
     * The context time being heard right now. Never goes back; holds still while the context is suspended. Before
     * the context exists: 0.
     */
    public heardNow(): number {
        this.sync();
        const ctx = this._context;
        if (!ctx) return 0;
        let t: number;
        if (!this._running || !Number.isFinite(this._offset)) {
            // A stopped clock (or none measured yet) is what was last heard, or the rendered time less the latency.
            t = Number.isFinite(this._lastHeard) ? this._lastHeard : Math.max(0, ctx.currentTime - AudioClock._latency(ctx));
        } else {
            t = this._perfNow() / 1000 + this._offset;
        }
        if (t < this._lastHeard) t = this._lastHeard;
        this._lastHeard = t;
        return t;
    }

    /** The context time heard at performance time `ms` (an input event's `timeStamp`, a frame's time). */
    public ctxAtPerf(ms: number): number {
        this.sync();
        if (!Number.isFinite(this._offset)) {
            const ctx = this._context;
            return ctx ? ctx.currentTime - AudioClock._latency(ctx) + (ms - this._perfNow()) / 1000 : ms / 1000;
        }
        return ms / 1000 + this._offset;
    }

    /** The performance time (ms) context time `t` is heard at. */
    public perfAtCtx(t: number): number {
        this.sync();
        if (!Number.isFinite(this._offset)) {
            const ctx = this._context;
            return ctx ? this._perfNow() + (t - ctx.currentTime + AudioClock._latency(ctx)) * 1000 : t * 1000;
        }
        return (t - this._offset) * 1000;
    }

    /** Forget what was measured: the next sync starts over (the context changed). */
    private _reset(ctx: AudioClockContext | null): void {
        this._context = ctx;
        this._offset = NaN;
        this._lastSync = -Infinity;
        this._snapNext = true;
        this._rejects = 0;
        this._fallbackOnly = false;
        this._ref = null;
        this._lastCurrent = NaN;
        this._lastCurrentAt = NaN;
        this._running = false;
        this._lastHeard = -Infinity;
        this._source = 'none';
    }

    private static _latency(ctx: AudioClockContext): number {
        const out = Number.isFinite(ctx.outputLatency) ? ctx.outputLatency! : 0;
        const base = Number.isFinite(ctx.baseLatency) ? ctx.baseLatency! : 0;
        return Math.max(0, out) + Math.max(0, base);
    }

    /** One reading of the offset: the output timestamp when it passes every check, else the fallback. */
    private _measure(ctx: AudioClockContext, now: number): number {
        if (!this._fallbackOnly && typeof ctx.getOutputTimestamp === 'function') {
            let ts: { contextTime?: number; performanceTime?: number } | null = null;
            try { ts = ctx.getOutputTimestamp(); } catch { ts = null; }
            const c = ts?.contextTime, p = ts?.performanceTime;
            if (typeof c === 'number' && typeof p === 'number' && this._plausible(ctx, c, p, now)) {
                this._rejects = 0;
                this._source = 'timestamp';
                return c - p / 1000;
            }
            // A context that has only just started reports zeros for a while: that is not a broken timestamp.
            if (ctx.currentTime > 0.5 && ++this._rejects >= MAX_REJECTS) this._fallbackOnly = true;
        }
        if (!Number.isFinite(this._lastCurrentAt)) return NaN;
        this._source = 'fallback';
        return this._lastCurrent - AudioClock._latency(ctx) - this._lastCurrentAt / 1000;
    }

    private _plausible(ctx: AudioClockContext, c: number, p: number, now: number): boolean {
        if (!(c > 0) || !(p > 0)) return false;
        if (Math.abs(p - now) > 500) return false;
        // What is heard is behind what is rendered, by no more than a long Bluetooth delay.
        if (c < ctx.currentTime - 0.5 || c > ctx.currentTime + 0.05) return false;
        // Both clocks advance at one rate. (Safari once returned context times scaled down ~10,000x.)
        const ref = this._ref;
        if (!ref || p - ref.perf > 10_000) { this._ref = { ctx: c, perf: p }; return true; }
        const dp = (p - ref.perf) / 1000;
        if (dp >= 0.2) {
            const rate = (c - ref.ctx) / dp;
            if (rate < 0.9 || rate > 1.1) { this._ref = null; return false; }
        }
        return true;
    }
}
