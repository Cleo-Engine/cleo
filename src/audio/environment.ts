import { buildImpulse } from './impulse';
import { decayStepWithHysteresis, stepDecay } from './reverbPresets';
import type { EnvironmentParams } from './reverbPresets';
import { moveParam } from './mixerGraph';
import { dbToGain } from './mixerConfig';

/**
 * The place's reverb, as Web Audio: the stage the environment aux (mixerConfig.ts `role: 'environment'`) runs before
 * its own inserts. Live on howler's context; in a movie's mixdown on the offline one, from the same params, so a
 * render rings as the application did.
 *
 *     input -> pre-delay -> convolver A -> gain A --+-> damping (low-pass) -> wet -> output
 *                       `-> convolver B -> gain B --'
 *
 * TWO CONVOLVERS, because an impulse cannot change under a sounding tail without a click: the decay is cut into
 * steps (reverbPresets.ts DECAY_STEPS), and a new step loads into the idle convolver and crossfades over 0.4 s. A step
 * only changes with a margin past its edge, and not again until the crossfade is over, so walking along a zone's edge
 * does not flip impulses every frame. Impulses are seeded (impulse.ts) and the last few kept per context.
 */

/** Seconds a crossfade between two impulses takes. */
export const ENVIRONMENT_CROSSFADE = 0.4;
const CACHE_SIZE = 8;
const caches = new WeakMap<BaseAudioContext, Map<number, AudioBuffer>>();

function impulseFor(ctx: BaseAudioContext, step: number): AudioBuffer {
    let cache = caches.get(ctx);
    if (!cache) { cache = new Map(); caches.set(ctx, cache); }
    const hit = cache.get(step);
    if (hit) {
        cache.delete(step);
        cache.set(step, hit);
        return hit;
    }
    const buffer = buildImpulse(ctx, stepDecay(step), 0);
    cache.set(step, buffer);
    while (cache.size > CACHE_SIZE) cache.delete(cache.keys().next().value as number);
    return buffer;
}

export class Environment {
    readonly input: GainNode;
    readonly output: GainNode;
    private readonly _ctx: BaseAudioContext;
    private readonly _preDelay: DelayNode;
    private readonly _conv: [ConvolverNode, ConvolverNode];
    private readonly _gain: [GainNode, GainNode];
    private readonly _damping: BiquadFilterNode;
    private readonly _wet: GainNode;
    private _active = 0;
    private _step: number | null = null;
    private _fadeUntil = -Infinity;
    private _params: EnvironmentParams | null = null;

    constructor(ctx: BaseAudioContext) {
        this._ctx = ctx;
        this.input = ctx.createGain();
        this._preDelay = ctx.createDelay(0.5);
        this._conv = [ctx.createConvolver(), ctx.createConvolver()];
        this._gain = [ctx.createGain(), ctx.createGain()];
        this._damping = ctx.createBiquadFilter();
        this._damping.type = 'lowpass';
        this._damping.Q.value = -3.01;
        this._wet = ctx.createGain();
        this.output = ctx.createGain();
        this.input.connect(this._preDelay);
        for (let i = 0; i < 2; i++) {
            this._preDelay.connect(this._conv[i]);
            this._conv[i].connect(this._gain[i]);
            this._gain[i].connect(this._damping);
        }
        this._gain[1].gain.value = 0;
        this._damping.connect(this._wet);
        this._wet.connect(this.output);
    }

    /** The params last set. */
    public get params(): EnvironmentParams | null { return this._params; }
    /** The decay step the active convolver plays. */
    public get step(): number | null { return this._step; }

    /** The stage, for MixerGraph.setEnvironmentStage. */
    public get stage(): { input: AudioNode; output: AudioNode } { return { input: this.input, output: this.output }; }

    /**
     * Move to `p`: the pre-delay, damping and wet level glide (time constant `tau`; 0 sets them outright), and a decay
     * past its step's margin crossfades to a new impulse (outright when `tau` is 0).
     */
    public setParams(p: EnvironmentParams, tau = 0.05): void {
        const ctx = this._ctx;
        const now = ctx.currentTime;
        const step = decayStepWithHysteresis(p.decay, this._step);
        if (this._step === null || tau <= 0) {
            if (step !== this._step) {
                this._conv[this._active].buffer = impulseFor(ctx, step);
                this._step = step;
            }
        } else if (step !== this._step && now >= this._fadeUntil) {
            const idle = 1 - this._active;
            this._conv[idle].buffer = impulseFor(ctx, step);
            const fadeIn = this._gain[idle].gain, fadeOut = this._gain[this._active].gain;
            fadeIn.cancelScheduledValues(now);
            fadeOut.cancelScheduledValues(now);
            fadeIn.setValueAtTime(fadeIn.value, now);
            fadeOut.setValueAtTime(fadeOut.value, now);
            fadeIn.linearRampToValueAtTime(1, now + ENVIRONMENT_CROSSFADE);
            fadeOut.linearRampToValueAtTime(0, now + ENVIRONMENT_CROSSFADE);
            this._active = idle;
            this._step = step;
            this._fadeUntil = now + ENVIRONMENT_CROSSFADE;
        }
        const set = (param: AudioParam, value: number) => {
            if (tau <= 0) { param.cancelScheduledValues(0); param.value = value; }
            else if (Math.abs(param.value - value) > 1e-5) moveParam(param, value, ctx, tau);
        };
        set(this._preDelay.delayTime, p.preDelay);
        set(this._damping.frequency, p.damping);
        set(this._wet.gain, dbToGain(p.wet));
        this._params = { ...p };
    }

    public dispose(): void {
        for (const n of [this.input, this._preDelay, ...this._conv, ...this._gain, this._damping, this._wet, this.output]) {
            try { n.disconnect(); } catch { /* detached */ }
        }
    }
}
