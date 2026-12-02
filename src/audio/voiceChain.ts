/**
 * The stages one howler voice passes through between its own gain node and its sample's effect rack:
 *
 *     howler voice (_node) -> trim -> [stages added later, e.g. occlusion] -> rack.input
 *
 * Keyed by the howler voice node (see Sound._routeVoice), which howler POOLS: a replay of a recycled voice reuses the
 * node, and so reuses its chain. That is why every stage is reset on reuse rather than rebuilt.
 *
 * `trim` carries a slice's level (`SoundSlice.gain`), which may raise a voice past howler's 0..1 volume.
 */
export class VoiceChain {
    readonly trim: GainNode;

    constructor(ctx: BaseAudioContext, destination: AudioNode) {
        this.trim = ctx.createGain();
        this.trim.connect(destination);
    }

    /** Where the voice connects. */
    get input(): AudioNode { return this.trim; }

    setTrim(gain: number): void {
        this.trim.gain.value = gain;
    }
}
