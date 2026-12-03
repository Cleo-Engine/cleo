import { moveParam } from './mixerGraph';

/**
 * The stages one howler voice passes through between its own gain node and its sample's effect rack:
 *
 *     howler voice (_node) -> trim -> [occlusion low-pass -> occlusion gain] -> rack.input
 *
 * Keyed by the howler voice node (see Sound._routeVoice), which howler POOLS: a replay of a recycled voice reuses the
 * node, and so reuses its chain. That is why every stage is reset on reuse rather than rebuilt.
 *
 * `trim` carries a slice's level (`SoundSlice.gain`), which may raise a voice past howler's 0..1 volume. The occlusion
 * stage is made the first time the voice is occluded and stays (open) after, so a voice that never is costs nothing.
 */
export class VoiceChain {
    readonly trim: GainNode;
    private readonly _ctx: BaseAudioContext;
    private readonly _destination: AudioNode;
    private _lowpass: BiquadFilterNode | null = null;
    private _occGain: GainNode | null = null;

    constructor(ctx: BaseAudioContext, destination: AudioNode) {
        this._ctx = ctx;
        this._destination = destination;
        this.trim = ctx.createGain();
        this.trim.connect(destination);
    }

    /** Where the voice connects. */
    get input(): AudioNode { return this.trim; }

    setTrim(gain: number): void {
        this.trim.gain.value = gain;
    }

    /** Muffle the voice: a low-pass at `cutoff` Hz and a `gain` (linear), approached with time constant `tau`. */
    setOcclusion(cutoff: number, gain: number, tau: number): void {
        if (!this._lowpass) {
            if (cutoff >= 19999 && gain >= 0.9999) return;
            this._lowpass = this._ctx.createBiquadFilter();
            this._lowpass.type = 'lowpass';
            this._lowpass.Q.value = -3.01;
            this._lowpass.frequency.value = 20000;
            this._occGain = this._ctx.createGain();
            try { this.trim.disconnect(); } catch { /* not connected */ }
            this.trim.connect(this._lowpass).connect(this._occGain).connect(this._destination);
        }
        moveParam(this._lowpass.frequency, cutoff, this._ctx, tau);
        moveParam((this._occGain as GainNode).gain, gain, this._ctx, tau);
    }

    /** A recycled voice starts clear. */
    resetOcclusion(): void {
        if (!this._lowpass || !this._occGain) return;
        this._lowpass.frequency.cancelScheduledValues(0);
        this._lowpass.frequency.value = 20000;
        this._occGain.gain.cancelScheduledValues(0);
        this._occGain.gain.value = 1;
    }
}
