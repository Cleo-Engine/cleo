/**
 * Synthetic impulse responses for the convolution reverbs: a sample's reverb insert, and (later) the environment.
 *
 * White noise under an exponential-looking decay envelope, generated rather than loaded so the engine ships no IR
 * files and a project needs no reverb asset. Not a convolution of a real room, but for a real-time mixer "how long
 * does it ring" is the control that matters, and that is exactly what `decay` is.
 *
 * SEEDED, not `Math.random`: the same decay at the same sample rate builds the same buffer every time, so a movie's
 * offline mix rings exactly as the live application did, and a test can compare two impulses.
 */

/** A small, fast, seedable PRNG (mulberry32): [0, 1). */
export function seededRandom(seed: number): () => number {
    let a = seed >>> 0;
    return () => {
        a = (a + 0x6D2B79F5) >>> 0;
        let t = a;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

/** The seed an impulse of `decay` seconds is built from: the same decay, the same noise. */
export function impulseSeed(decay: number, channel: number): number {
    return (Math.round(decay * 1000) * 2654435761 + channel * 40503 + 1) >>> 0;
}

/**
 * Fill `channels` (one array per channel, `head + tail` long) with the impulse: `head` samples of silence, then `tail`
 * samples of noise falling as (1 - t)^3, steeper than linear, which is what reads as a room rather than a gated
 * noise burst. `damping` (0..1) darkens the tail as it decays, by a one-pole low-pass whose cutoff closes over time.
 */
export function fillImpulse(channels: Float32Array[], head: number, tail: number, decay: number, damping = 0): void {
    for (let c = 0; c < channels.length; c++) {
        const data = channels[c];
        const random = seededRandom(impulseSeed(decay, c));
        let smoothed = 0;
        for (let i = 0; i < tail; i++) {
            const t = i / tail;
            const noise = random() * 2 - 1;
            // A low-pass whose coefficient tends to 1 (fully smoothed) as the tail goes on: high frequencies die first.
            const k = damping > 0 ? Math.min(0.98, damping * t) : 0;
            smoothed = k > 0 ? smoothed * k + noise * (1 - k) : noise;
            data[head + i] = smoothed * Math.pow(1 - t, 3);
        }
    }
}

/** A stereo impulse buffer on `ctx`, `preDelay` seconds of silence then `decay` seconds of tail. */
export function buildImpulse(ctx: BaseAudioContext, decay: number, preDelay = 0, damping = 0): AudioBuffer {
    const rate = ctx.sampleRate;
    const head = Math.floor(Math.max(0, preDelay) * rate);
    const tail = Math.max(1, Math.floor(Math.max(0.05, decay) * rate));
    const buffer = ctx.createBuffer(2, head + tail, rate);
    fillImpulse([buffer.getChannelData(0), buffer.getChannelData(1)], head, tail, decay, damping);
    return buffer;
}
