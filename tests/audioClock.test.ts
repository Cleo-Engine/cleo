import { describe, expect, it } from 'vitest';
import { AudioClock, type AudioClockContext } from '../src/audio/audioClock';

// The heard clock: which context time is leaving the speakers, mapped onto performance.now(). Every reading the
// browser gives is checked before it is believed, and the clock it hands out is smooth and never runs backwards.

interface TestCtx extends AudioClockContext {
    currentTime: number;
    state: string;
    outputLatency: number;
    baseLatency: number;
    stamp: { contextTime: number; performanceTime: number } | null;
}

function setup(start = 10_000) {
    let perf = start;
    const ctx: TestCtx = {
        currentTime: 5, state: 'running', outputLatency: 0.02, baseLatency: 0.01, stamp: null,
        getOutputTimestamp() { return this.stamp ?? { contextTime: 0, performanceTime: 0 }; },
    };
    let current: AudioClockContext | null = ctx;
    const clock = new AudioClock(() => current, () => perf);
    /** Advance both clocks by `ms`, the context's output timestamp following with `delay` s of output delay. */
    const advance = (ms: number, delay = 0.03) => {
        perf += ms;
        ctx.currentTime += ms / 1000;
        ctx.stamp = { contextTime: ctx.currentTime - delay, performanceTime: perf };
    };
    return {
        ctx, clock, advance,
        perf: () => perf,
        setPerf: (ms: number) => { perf = ms; },
        swap: (next: AudioClockContext | null) => { current = next; },
    };
}

describe('AudioClock', () => {
    it('maps performance time onto the heard context time by the output timestamp', () => {
        const { clock, advance, perf, ctx } = setup();
        advance(10);
        const heard = clock.heardNow();
        expect(heard).toBeCloseTo(ctx.currentTime - 0.03, 9);
        expect(clock.source).toBe('timestamp');
        // A press 25 ms ago was hearing 25 ms less of the music.
        expect(clock.ctxAtPerf(perf() - 25)).toBeCloseTo(heard - 0.025, 9);
        expect(clock.perfAtCtx(clock.ctxAtPerf(perf() - 25))).toBeCloseTo(perf() - 25, 6);
        expect(clock.outputDelay).toBeCloseTo(0.03, 6);
    });

    it('smooths a small change in the offset, at most half a millisecond per sync', () => {
        const { clock, advance } = setup();
        advance(10);
        const before = clock.ctxAtPerf(0);
        advance(10, 0.04);                              // 10 ms more delay: under the snap
        const after = clock.ctxAtPerf(0);
        expect(before - after).toBeGreaterThan(0);
        expect(before - after).toBeLessThanOrEqual(0.0005 + 1e-12);
    });

    it('snaps to a large change (a resume, a new output device)', () => {
        const { clock, advance } = setup();
        advance(10);
        const before = clock.ctxAtPerf(0);
        advance(10, 0.2);                               // Bluetooth: 170 ms more
        expect(before - clock.ctxAtPerf(0)).toBeCloseTo(0.17, 6);
    });

    it('never hands out an earlier heard time than before', () => {
        const { clock, advance } = setup();
        advance(10);
        const a = clock.heardNow();
        advance(5, 0.2);                                // the snap moves the clock back 165 ms
        expect(clock.heardNow()).toBeGreaterThanOrEqual(a);
    });

    it('rejects implausible timestamps and falls back to the rendered time less the latency', () => {
        const { clock, ctx, setPerf, perf } = setup();
        // A context that has run a while still answering zeros: after five such answers, only the fallback is used.
        ctx.currentTime = 2;
        for (let i = 0; i < 6; i++) { setPerf(perf() + 10); ctx.currentTime += 0.01; ctx.stamp = { contextTime: 0, performanceTime: 0 }; clock.sync(); }
        expect(clock.source).toBe('fallback');
        // Then even a good timestamp is not used again.
        setPerf(perf() + 10);
        ctx.currentTime += 0.01;
        ctx.stamp = { contextTime: ctx.currentTime - 0.003, performanceTime: perf() };
        expect(clock.heardNow()).toBeCloseTo(ctx.currentTime - 0.03, 2);
        expect(clock.source).toBe('fallback');
    });

    it('does not believe a timestamp scaled wrong, far in time, or ahead of what is rendered', () => {
        const { clock, ctx, perf } = setup();
        ctx.stamp = { contextTime: ctx.currentTime / 10_000, performanceTime: perf() };   // Safari's scaled times
        clock.sync();
        expect(clock.source).toBe('fallback');
        const b = setup();
        b.ctx.stamp = { contextTime: b.ctx.currentTime, performanceTime: b.perf() - 2000 };
        b.clock.sync();
        expect(b.clock.source).toBe('fallback');
        const c = setup();
        c.ctx.stamp = { contextTime: c.ctx.currentTime + 1, performanceTime: c.perf() };
        c.clock.sync();
        expect(c.clock.source).toBe('fallback');
    });

    it('holds still while the context is suspended, and picks up after', () => {
        const { clock, ctx, advance, setPerf, perf } = setup();
        advance(10);
        const held = clock.heardNow();
        ctx.state = 'suspended';
        setPerf(perf() + 1000);                         // performance time goes on; the context's does not
        expect(clock.heardNow()).toBe(held);
        expect(clock.running).toBe(false);
        ctx.state = 'running';
        advance(10);
        expect(clock.heardNow()).toBeCloseTo(ctx.currentTime - 0.03, 9);
    });

    it('starts over on a new context, and reads 0 with none', () => {
        const { clock, swap, advance } = setup();
        advance(10);
        expect(clock.heardNow()).toBeGreaterThan(0);
        swap(null);
        expect(clock.heardNow()).toBe(0);
        expect(clock.running).toBe(false);
    });
});
