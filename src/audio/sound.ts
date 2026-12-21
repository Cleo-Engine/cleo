import { Howl, Howler } from "howler";
import { Logger } from "../core/logger";
import { EffectRack } from "./effectRack";
import { Mixer } from "./buses";
import { VoiceChain } from "./voiceChain";
import { rackShapeOf, sliceNamed } from "./soundSettings";
import { audioRecorder } from "./movieAudio";
import type { SoundSettings, SoundSlice, SpatialSettings } from "./soundSettings";

/**
 * One playable sample: a `Howl` over the sample's compressed bytes, plus the effect rack every voice of
 * it runs through.
 *
 * The analogue of {@link Texture} on the graphics side, and it keeps the same two promises: it retains
 * the ORIGINAL compressed bytes so Studio can persist and publish them without re-encoding, and
 * `applySettings` retunes it in place so an inspector slider is audible on the currently-playing note
 * rather than on the next one.
 *
 * ONE RACK PER SAMPLE, SHARED BY EVERY VOICE. A rapid-fire footstep can have thirty voices alive at
 * once, and thirty convolvers would cost more than the rest of the frame put together. Sharing is also
 * what a hardware mixer does — the insert belongs to the channel, not to the note.
 *
 * VOICES ARE NOT OWNED HERE. `play` hands back howler's voice id and every per-voice call takes one, so
 * several `SoundNode`s can share a sample and still be positioned, panned and stopped independently.
 */

/** Extension howler should infer the codec from, since a blob URL carries no filename. */
function formatOf(mime: string): string | undefined {
    const type = (mime || '').toLowerCase();
    if (type.includes('mpeg') || type.includes('mp3')) return 'mp3';
    if (type.includes('wav')) return 'wav';
    if (type.includes('ogg')) return 'ogg';
    if (type.includes('opus')) return 'opus';
    if (type.includes('flac')) return 'flac';
    if (type.includes('aac')) return 'aac';
    if (type.includes('mp4') || type.includes('m4a')) return 'm4a';
    if (type.includes('webm')) return 'webm';
    return undefined;
}

/**
 * The `GainNode` a howler voice ends on — its last stage before `Howler.masterGain`, and so the point the
 * rack splices in at.
 *
 * Reaches into howler's internals, which is a deliberate and contained choice: howler exposes no public
 * handle on a voice's output node, and the alternative is losing effects and buses entirely. Kept to this
 * one function so there is a single place to fix if howler's internals move. Returns null under the
 * HTML5-audio fallback, where the voice is an `<audio>` element with no Web Audio graph at all.
 */
function voiceOutputNode(howl: Howl, voiceId: number): AudioNode | null {
    const node = howlVoice(howl, voiceId)?._node;
    // An HTML5 `<audio>` element is also stored on `_node`; only a real AudioNode can be connected.
    return node && typeof (node as AudioNode).connect === 'function' ? node as AudioNode : null;
}

/** Howler's record of one voice (internals, like `voiceOutputNode`): a recycled voice gets a NEW id, so a stale id finds none. */
interface HowlVoice { _id: number; _ended?: boolean; _node?: { bufferSource?: { buffer?: AudioBuffer | null } } & Partial<AudioNode> }
function howlVoice(howl: Howl, voiceId: number): HowlVoice | undefined {
    const sounds = (howl as unknown as { _sounds?: HowlVoice[] })._sounds;
    return Array.isArray(sounds) ? sounds.find(s => s._id === voiceId) : undefined;
}

/** Seconds per window of a sample's loudness envelope (`loudnessEnvelope`). */
export const ENVELOPE_WINDOW = 0.02;

/**
 * A decoded sample's loudness over time: the peak |sample| of every channel in each `ENVELOPE_WINDOW`, 0..1. What
 * "quietest" weighs a voice by, at its playhead: a shot's tail is quieter than its crack, whatever its volume.
 */
export function loudnessEnvelope(channels: ArrayLike<number>[], sampleRate: number): Float32Array {
    const window = Math.max(1, Math.round(sampleRate * ENVELOPE_WINDOW));
    const length = channels.reduce((n, c) => Math.max(n, c.length), 0);
    const out = new Float32Array(Math.ceil(length / window));
    for (const channel of channels) {
        for (let i = 0; i < channel.length; i++) {
            const v = Math.abs(channel[i]);
            const w = (i / window) | 0;
            if (v > out[w]) out[w] = v;
        }
    }
    return out;
}

/**
 * Seconds on the clock plays are timed by (a Sound node's retrigger guard): the movie's while one records, which
 * runs at the render's pace, else the page's.
 */
export function audioNow(): number {
    const recorder = audioRecorder();
    if (recorder) return recorder.now;
    return (typeof performance !== 'undefined' ? performance.now() : Date.now()) / 1000;
}

/** The sprite name a loop region is played under. Arbitrary, but it must not collide with a user sprite. */
const REGION_SPRITE = '__cleoLoopRegion';
/** Each slice is a sprite of its own, under this prefix and its name (see SoundSlice). */
const SLICE_SPRITE = '__cleoSlice:';
/** The shortest ramp a slice's end fades over, so a cut through a sound's tail does not click. */
const SLICE_DECLICK = 0.015;

export class Sound {
    private readonly _id: string;
    /** The compressed bytes, or null for a sample that keeps none (see the constructor's `retainSource`). */
    private readonly _bytes: Uint8Array | null;
    private readonly _mime: string;
    /** The blob: URL howler decodes from; let go once it has, when the bytes are not kept. */
    private _objectUrl: string | null;
    private readonly _howl: Howl;
    private readonly _mixer: Mixer | null;

    private _settings: SoundSettings;
    private _rack: EffectRack | null = null;
    /** The sample's loudness envelope (`loudnessEnvelope`), read off the first voice's decoded buffer; null before. */
    private _envelope: Float32Array | null = null;
    private _duration = 0;
    private _deleted = false;
    /**
     * Each voice node's chain (voiceChain.ts): the stages between the voice and the rack, a slice's level among them.
     * Keyed by howler's voice node, which a pooled voice reuses; the trim level by voice id.
     */
    private _chains = new WeakMap<AudioNode, VoiceChain>();
    private _voiceTrim = new Map<number, number>();
    /** The node the rack output is currently wired to, so a settings or mixer change knows whether to rewire. */
    private _connectedNode: AudioNode | null = null;

    /**
     * @param bytes The encoded sample: its bytes, or a Blob of them (a published application reads each sound from
     *   data.bin as a Blob, which never brings the bytes into the page).
     * @param options.retainSource Keep the bytes for {@link source} (default): Studio saves and publishes
     *   them. A published application passes false: nothing is kept but howler's decoded buffer, and the blob: URL is
     *   let go as soon as howler has read it. A Blob is never kept as a source.
     */
    constructor(id: string, bytes: Uint8Array | Blob, mime: string, settings: SoundSettings, mixer: Mixer | null = null,
                options: { retainSource?: boolean } = {}) {
        const retain = options.retainSource !== false && !(bytes instanceof Blob);
        this._id = id;
        this._bytes = retain ? bytes as Uint8Array : null;
        this._mime = mime;
        this._settings = settings;
        this._mixer = mixer;

        // Cast: a Uint8Array is a valid BlobPart at runtime, but lib.dom's type is narrower. A Blob is re-wrapped
        // for its type (howler is told the codec, but the URL should say it too); wrapping a Blob copies nothing.
        const blob = new Blob([bytes as unknown as BlobPart], { type: mime });
        const url = URL.createObjectURL(blob);
        this._objectUrl = url;
        const letGo = retain ? undefined : () => {
            if (this._objectUrl !== url) return;
            URL.revokeObjectURL(url);
            this._objectUrl = null;
        };

        this._howl = new Howl({
            src: [url],
            // A blob URL has no extension, so howler cannot sniff the codec without being told.
            format: formatOf(mime) ? [formatOf(mime) as string] : undefined,
            // Web Audio, not an <audio> element: the rack, the buses and the spatial panner all need a
            // real graph. Howler would otherwise pick HTML5 for anything it considers long.
            html5: false,
            preload: settings.preload,
            volume: settings.volume,
            rate: settings.rate,
            loop: settings.loop,
            sprite: this._spriteFor(settings),
            onload: () => { this._duration = this._howl.duration() || 0; this._ensureWholeSprite(); letGo?.(); },
            onloaderror: (_voice, err) => {
                Logger.print('warn', ['Failed to decode sound', id, err], 'Audio');
                letGo?.();
            },
        });

        // Every voice gets routed through the rack as it starts. This has to be an event rather than a
        // one-off: howler builds a fresh gain node per voice and reconnects it straight to its master.
        this._howl.on('play', (voiceId: number) => this._routeVoice(voiceId));

        this._buildRack();
    }

    public get id(): string { return this._id; }
    /** Seconds. 0 until the sample has decoded — a caller polls it or waits on `onLoad`. */
    public get duration(): number { return this._duration; }
    public get settings(): SoundSettings { return this._settings; }
    /** The blob: URL howler decodes from; null once let go (a sample that keeps no source, after it decoded). */
    public get objectUrl(): string | null { return this._objectUrl; }
    /** The compressed bytes, retained so persistence and publish never re-encode; null for one that keeps none. */
    public get source(): { bytes: Uint8Array; mime: string } | null {
        return this._deleted || !this._bytes ? null : { bytes: this._bytes, mime: this._mime };
    }
    /** The underlying Howl. For Studio's transport and for scripts that want howler directly. */
    public get howl(): Howl { return this._howl; }
    /**
     * Where audio enters this sample's effect rack, and so its bus: for a source the sample does not play itself (a
     * music stem on the sample's own buffer). Null without Web Audio.
     */
    public get inputNode(): AudioNode | null {
        if (!this._rack) this._buildRack();
        return this._rack?.input ?? null;
    }

    /** Resolves once the sample has decoded (at once if it has); rejects when it cannot be. */
    public whenDecoded(): Promise<void> {
        if (this._duration > 0 || this._howl.state() === 'loaded') return Promise.resolve();
        return new Promise((resolve, reject) => {
            this._howl.once('load', () => resolve());
            this._howl.once('loaderror', (_voice: number, error: unknown) => reject(new Error(`The sound could not be decoded: ${String(error)}`)));
        });
    }

    /** Run `fn` once the sample has decoded, or immediately if it already has. */
    public onLoad(fn: () => void): void {
        if (this._duration > 0) fn();
        else this._howl.once('load', fn);
    }

    // -----------------------------------------------------------------------------------------------
    // Playback
    // -----------------------------------------------------------------------------------------------

    /** The sample's slices (named portions played on their own), in the order they were made. */
    public get slices(): readonly SoundSlice[] { return this._settings.slices ?? []; }

    /**
     * Start a voice and return its id, or null if the sample cannot play. `slice`: play only the slice of that name
     * (a name the sample has none of plays the whole sample).
     *
     * A loop REGION plays through a sprite, because that is the only route by which howler sets the
     * buffer source's `loopStart`/`loopEnd`. Looping the whole file needs no sprite and does not use one.
     * Each slice is a sprite as well, so it starts at its own start and ends at its own end.
     */
    public play(slice?: string): number | null {
        if (this._deleted) return null;
        const cut = slice ? sliceNamed(this._settings, slice) : undefined;
        // A movie is recording (movieAudio.ts): the voice is virtual, logged and mixed afterwards.
        const recorder = audioRecorder();
        if (recorder) return recorder.play(this, cut);
        const region = this._settings.loop && this._settings.loopEnd > this._settings.loopStart;
        const voiceId = cut ? this._howl.play(SLICE_SPRITE + cut.name) : region ? this._howl.play(REGION_SPRITE) : this._howl.play();
        if (typeof voiceId !== 'number') return null;
        this._setTrim(voiceId, cut?.gain ? Math.pow(10, cut.gain / 20) : 1);

        const volume = this._settings.volume * this._fallbackGain();
        if (this._settings.fadeIn > 0) {
            this._howl.volume(0, voiceId);
            this._howl.fade(0, volume, this._settings.fadeIn * 1000, voiceId);
        } else if (volume !== this._settings.volume) this._howl.volume(volume, voiceId);
        return voiceId;
    }

    /**
     * Fade a slice's voice out just before the slice ends (over the sample's Fade out, or a short ramp when it has
     * none), so a cut through a sound's tail does not click. `rate`: the voice's playback rate, which decides when
     * that is. Called once the voice's rate is set.
     */
    public fadeSliceEnd(voiceId: number, slice: string, rate = 1): void {
        const cut = sliceNamed(this._settings, slice);
        if (!cut || this._deleted || audioRecorder()) return;
        const length = cut.end - cut.start;
        const ramp = Math.min(Math.max(this._settings.fadeOut, SLICE_DECLICK), length / 3);
        const speed = Math.min(4, Math.max(0.5, (this._settings.rate || 1) * (rate || 1)));
        const wait = Math.max(0, (length - ramp) / speed);
        setTimeout(() => {
            if (!this.voiceAlive(voiceId)) return;
            const from = this._howl.volume(voiceId) as unknown as number;
            this._howl.fade(typeof from === 'number' ? from : this._settings.volume, 0, (ramp / speed) * 1000, voiceId);
        }, wait * 1000);
    }

    /**
     * Stop a voice, or every voice when `voiceId` is omitted.
     * Honours `fadeOut`, which means the stop is deferred until the ramp completes.
     */
    public stop(voiceId?: number): void {
        if (this._deleted) return;
        const recorder = audioRecorder();
        if (recorder) { recorder.stop(this, voiceId); return; }
        const fade = this._settings.fadeOut;
        if (fade > 0 && typeof voiceId === 'number') {
            const from = this._howl.volume(voiceId) as unknown as number;
            this._howl.fade(typeof from === 'number' ? from : this._settings.volume, 0, fade * 1000, voiceId);
            // `once`, and scoped to this voice's id: an unscoped `once` is spent by whichever voice's fade ends
            // first, which would leave this one faded to silence but never stopped.
            this._howl.once('fade', () => this._howl.stop(voiceId), voiceId);
            return;
        }
        if (typeof voiceId === 'number') this._howl.stop(voiceId);
        else this._howl.stop();
    }

    /**
     * Stop one voice over `seconds`, whatever the sample's own fade-out: the short ramp a Sound node gives the voice
     * it steals for a new play, so the cut does not click.
     */
    public stopVoice(voiceId: number, seconds: number): void {
        if (this._deleted) return;
        const recorder = audioRecorder();
        if (recorder) { recorder.stop(this, voiceId, seconds); return; }
        if (!(seconds > 0)) { this._howl.stop(voiceId); return; }
        const from = this._howl.volume(voiceId) as unknown as number;
        this._howl.fade(typeof from === 'number' ? from : this._settings.volume, 0, seconds * 1000, voiceId);
        this._howl.once('fade', () => this._howl.stop(voiceId), voiceId);
    }

    /** Whether a voice is still going: playing, paused, or queued until the sample decodes. False once it ended or stopped. */
    public voiceAlive(voiceId: number): boolean {
        if (this._deleted) return false;
        const recorder = audioRecorder();
        if (recorder) return recorder.alive(voiceId);
        const voice = howlVoice(this._howl, voiceId);
        return !!voice && !voice._ended;
    }

    /**
     * How loud a voice is now, 0..1: its gain times the sample's loudness at its playhead (`loudnessEnvelope`), or its
     * gain alone before the envelope is known (and while a movie records).
     */
    public voiceLevel(voiceId: number): number {
        if (this._deleted) return 0;
        const recorder = audioRecorder();
        if (recorder) return recorder.volumeOf(voiceId);
        const raw = this._howl.volume(voiceId) as unknown;
        const volume = typeof raw === 'number' ? raw : this._settings.volume;
        const envelope = this._envelope;
        if (!envelope || envelope.length === 0) return volume;
        const at = this.seek(voiceId);
        return volume * envelope[Math.min(envelope.length - 1, Math.max(0, Math.floor(at / ENVELOPE_WINDOW)))];
    }

    public pause(voiceId?: number): void {
        if (this._deleted) return;
        const recorder = audioRecorder();
        if (recorder) { recorder.pause(this, voiceId); return; }
        if (typeof voiceId === 'number') this._howl.pause(voiceId); else this._howl.pause();
    }

    public resume(voiceId?: number): number | null {
        if (this._deleted) return null;
        const recorder = audioRecorder();
        if (recorder) return recorder.resume(this, voiceId);
        const id = typeof voiceId === 'number' ? this._howl.play(voiceId) : this._howl.play();
        return typeof id === 'number' ? id : null;
    }

    public isPlaying(voiceId?: number): boolean {
        if (this._deleted) return false;
        const recorder = audioRecorder();
        if (recorder) return recorder.isPlaying(this, voiceId);
        return typeof voiceId === 'number' ? this._howl.playing(voiceId) : this._howl.playing();
    }

    /** Playhead position in seconds, for Studio's transport. */
    public seek(voiceId?: number): number {
        if (this._deleted) return 0;
        const recorder = audioRecorder();
        if (recorder) return recorder.seek(this, voiceId);
        const at = typeof voiceId === 'number' ? this._howl.seek(voiceId) : this._howl.seek();
        return typeof at === 'number' ? at : 0;
    }

    /** Move a voice's playhead to `seconds` into the sample. */
    public seekVoice(voiceId: number, seconds: number): void {
        const recorder = audioRecorder();
        if (recorder) { if (!this._deleted) recorder.seekVoice(voiceId, seconds); return; }
        if (!this._deleted && Number.isFinite(seconds)) this._howl.seek(Math.max(0, seconds), voiceId);
    }

    /** A voice's playback rate, as a multiple of the sample's own (howler's 0.5..4 range). */
    public setVoiceRate(voiceId: number, rate: number): void {
        if (this._deleted || !Number.isFinite(rate)) return;
        const effective = Math.min(4, Math.max(0.5, rate * (this._settings.rate || 1)));
        const recorder = audioRecorder();
        if (recorder) { recorder.setRate(voiceId, effective); return; }
        this._howl.rate(effective, voiceId);
    }

    /** Loop one voice, or stop it looping, whatever the sample's own setting. */
    public setVoiceLoop(voiceId: number, loop: boolean): void {
        if (this._deleted) return;
        const recorder = audioRecorder();
        if (recorder) { recorder.setLoop(voiceId, loop); return; }
        this._howl.loop(loop, voiceId);
    }

    public fade(from: number, to: number, seconds: number, voiceId?: number): void {
        if (this._deleted) return;
        const recorder = audioRecorder();
        if (recorder) { recorder.fade(this, from, to, seconds, voiceId); return; }
        this._howl.fade(from, to, Math.max(0, seconds) * 1000, voiceId);
    }

    // -----------------------------------------------------------------------------------------------
    // Per-voice placement — driven by SoundNode, so one sample can be ambient here and spatial there
    // -----------------------------------------------------------------------------------------------

    /** Voice gain, 0..1. The node's own volume multiplied by the sample's. */
    public setVoiceVolume(voiceId: number, volume: number): void {
        const recorder = audioRecorder();
        if (recorder) { if (!this._deleted) recorder.setVolume(voiceId, Math.min(1, Math.max(0, volume))); return; }
        if (!this._deleted) this._howl.volume(Math.min(1, Math.max(0, volume * this._fallbackGain())), voiceId);
    }

    /**
     * The voices sounding now (not paused, not ended). For pausing a bus's voices with the application, and the ducking
     * pass, which weighs each by {@link voiceLevel}.
     */
    public playingVoices(): number[] {
        if (this._deleted) return [];
        const recorder = audioRecorder();
        if (recorder) return recorder.playingVoicesOf(this);
        const sounds = (this._howl as unknown as { _sounds?: { _id: number; _paused?: boolean; _ended?: boolean }[] })._sounds;
        if (!Array.isArray(sounds)) return [];
        return sounds.filter(v => !v._paused && !v._ended).map(v => v._id);
    }

    /** Stereo pan, -1..1. Ambient voices only — a spatial voice's panner owns the stereo field. */
    public setVoicePan(voiceId: number, pan: number): void {
        const recorder = audioRecorder();
        if (recorder) { if (!this._deleted) recorder.setPan(voiceId, Math.min(1, Math.max(-1, pan))); return; }
        if (!this._deleted) this._howl.stereo(Math.min(1, Math.max(-1, pan)), voiceId);
    }

    public setVoicePosition(voiceId: number, x: number, y: number, z: number): void {
        const recorder = audioRecorder();
        if (recorder) { if (!this._deleted) recorder.setPosition(voiceId, x, y, z); return; }
        if (!this._deleted) this._howl.pos(x, y, z, voiceId);
    }

    /**
     * `panningModel`: HRTF (the head-related one, which places a sound above, behind and below) or equal power (left
     * and right only, and far cheaper): the spatial budget gives HRTF to the nearest voices (AudioProjectSettings).
     */
    public setVoiceSpatial(voiceId: number, spatial: SpatialSettings, panningModel: 'HRTF' | 'equalpower' = 'HRTF'): void {
        if (this._deleted) return;
        const recorder = audioRecorder();
        if (recorder) { recorder.setSpatial(voiceId, spatial); return; }
        this._howl.pannerAttr({
            // Cast: @types/howler narrows `distanceModel` to inverse|linear, but howler assigns it
            // straight onto the PannerNode, which takes all three of the Web Audio models.
            distanceModel: spatial.distanceModel as 'inverse' | 'linear',
            refDistance: spatial.refDistance,
            maxDistance: spatial.maxDistance,
            rolloffFactor: spatial.rolloffFactor,
            // No cones: the simplified panner deliberately leaves a sound omnidirectional. These are the
            // Web Audio defaults, restated so a voice recycled from a previous configuration cannot
            // inherit a cone nobody asked for.
            coneInnerAngle: 360,
            coneOuterAngle: 360,
            coneOuterGain: 0,
            panningModel,
        }, voiceId);
    }

    /** Switch a spatial voice between HRTF and equal-power panning (see setVoiceSpatial). A movie always mixes HRTF. */
    public setVoicePanningModel(voiceId: number, panningModel: 'HRTF' | 'equalpower'): void {
        if (this._deleted || audioRecorder()) return;
        this._howl.pannerAttr({ panningModel }, voiceId);
    }

    /**
     * Muffle a voice heard through a wall: a low-pass at `cutoff` Hz and a `gain` (linear) after it, approached with
     * time constant `tau` (occlusion.ts). Without Web Audio it does nothing.
     */
    public setVoiceOcclusion(voiceId: number, cutoff: number, gain: number, tau = 0.08): void {
        if (this._deleted) return;
        const recorder = audioRecorder();
        if (recorder) { recorder.setOcclusion(voiceId, cutoff, gain, tau); return; }
        const node = voiceOutputNode(this._howl, voiceId);
        const chain = node ? this._chains.get(node) : undefined;
        chain?.setOcclusion(cutoff, gain, tau);
    }

    // -----------------------------------------------------------------------------------------------
    // Settings
    // -----------------------------------------------------------------------------------------------

    /**
     * Retune to `next` without interrupting anything that is playing.
     *
     * Only a change of rack SHAPE rebuilds the graph; a parameter edit writes straight to the AudioParams.
     * That distinction is what makes dragging a cutoff slider over a sustained note silent rather than a
     * string of clicks.
     */
    public applySettings(next: SoundSettings): void {
        if (this._deleted) return;
        const previous = this._settings;
        this._settings = next;

        if (next.volume !== previous.volume) this._howl.volume(next.volume);
        if (next.rate !== previous.rate) this._howl.rate(next.rate);
        if (next.loop !== previous.loop) this._howl.loop(next.loop);

        if (next.loopStart !== previous.loopStart || next.loopEnd !== previous.loopEnd || next.loop !== previous.loop
            || JSON.stringify(next.slices ?? []) !== JSON.stringify(previous.slices ?? [])) {
            this._applySprites(next);
        }

        if (this._rack) {
            if (rackShapeOf(next.effects) === rackShapeOf(previous.effects)) this._rack.tune(next.effects);
            else this._rack.rebuild(next.effects);
        }

        if (next.bus !== previous.bus) this._connectOutput();
    }

    /** Reconnect to the bus the mixer now routes this sample's bus to, if that changed (a bus added or removed). */
    public rewire(): void {
        if (this._deleted || !this._rack) return;
        const target = this._mixer?.inputFor(this._settings.bus) ?? (Howler.masterGain as GainNode | undefined) ?? null;
        if (target !== this._connectedNode) this._connectOutput();
    }

    /** Free the Howl, the rack and the blob URL. The Sound is unusable afterwards. */
    public delete(): void {
        if (this._deleted) return;
        this._deleted = true;
        try { this._howl.off(); } catch { /* already torn down */ }
        try { this._howl.unload(); } catch { /* already unloaded */ }
        this._rack?.dispose();
        this._rack = null;
        if (this._objectUrl) URL.revokeObjectURL(this._objectUrl);
        this._objectUrl = null;
    }

    // -----------------------------------------------------------------------------------------------
    // Internals
    // -----------------------------------------------------------------------------------------------

    /** The sprite map for a settings object: the loop region's (when it has one) and one per slice; none for neither. */
    private _spriteFor(settings: SoundSettings): Record<string, [number, number, boolean]> | undefined {
        const out: Record<string, [number, number, boolean]> = {};
        if (settings.loop && settings.loopEnd > settings.loopStart) {
            const start = settings.loopStart * 1000;
            out[REGION_SPRITE] = [start, settings.loopEnd * 1000 - start, true];
        }
        for (const s of settings.slices ?? []) out[SLICE_SPRITE + s.name] = [s.start * 1000, (s.end - s.start) * 1000, false];
        return Object.keys(out).length ? out : undefined;
    }

    /**
     * Update the loop region and the slices on a live Howl.
     *
     * Writes `_sprite` directly. Howler has no public setter, and the alternative — constructing a new
     * Howl — would re-download and re-decode the sample and cut off anything playing, which is exactly
     * what Studio's live preview must not do. Contained here, next to `_spriteFor`, which is the only
     * other place that knows the sprites' shape.
     *
     * Takes effect on the NEXT voice: a buffer source's loop points are read when it starts.
     */
    private _applySprites(settings: SoundSettings): void {
        const sprite = this._spriteFor(settings);
        const internal = this._howl as unknown as { _sprite: Record<string, [number, number, boolean]> };
        const existing = internal._sprite || {};
        const rest: Record<string, [number, number, boolean]> = {};
        for (const key of Object.keys(existing)) {
            if (key !== REGION_SPRITE && key !== '__default' && !key.startsWith(SLICE_SPRITE)) rest[key] = existing[key];
        }
        // `__default` is howler's own whole-file sprite; it rebuilds it on load, and dropping it here
        // would break a plain `play()` with no sprite name.
        if (existing.__default) rest.__default = existing.__default;
        internal._sprite = sprite ? { ...rest, ...sprite } : rest;
        this._ensureWholeSprite();
    }

    /**
     * Howler adds its whole-file sprite (`__default`, what a plain `play()` plays) only to a Howl made with NO
     * sprites; one made with a loop region or slices has none, and a plain play would throw inside howler. Put
     * once the duration is known.
     */
    private _ensureWholeSprite(): void {
        const internal = this._howl as unknown as { _sprite: Record<string, [number, number, boolean]> };
        const duration = this._howl.duration() || this._duration;
        if (!internal._sprite) internal._sprite = {};
        if (!internal._sprite.__default && duration > 0) internal._sprite.__default = [0, duration * 1000, false];
    }

    private _buildRack(): void {
        const ctx = Howler.ctx as AudioContext | undefined;
        // No Web Audio (howler fell back to HTML5 audio, or the device has none): the sample still plays,
        // it just has no rack and no bus. Better than refusing to play at all.
        if (!ctx) return;
        this._rack = new EffectRack(ctx);
        this._rack.rebuild(this._settings.effects);
        this._connectOutput();
    }

    /** Wire the rack's output to its bus's input — or straight to howler's master when the mixer has no graph. */
    private _connectOutput(): void {
        if (!this._rack) return;
        // A rack on a context Howler has since replaced cannot reach a bus on the live one: build it again there (its
        // voices' chains were on the old one too).
        const ctx = Howler.ctx as AudioContext | undefined;
        if (ctx && this._rack.context !== ctx) {
            try { this._rack.dispose(); } catch { /* its context is closed */ }
            this._rack = null;
            this._chains = new WeakMap();
            this._buildRack();
            return;
        }
        const master = Howler.masterGain as GainNode | undefined;
        const target = this._mixer?.inputFor(this._settings.bus) ?? master;
        if (!target) return;
        try { this._rack.output.disconnect(); } catch { /* not connected yet */ }
        this._rack.output.connect(target);
        this._connectedNode = target;
    }

    /** Without Web Audio (no rack, no buses): the bus's level, multiplied into each voice's volume instead. */
    private _fallbackGain(): number {
        return this._rack || !this._mixer ? 1 : this._mixer.fallbackGain(this._settings.bus);
    }

    /** Set a voice's trim (linear), now if it is routed already, else when it is (`_routeVoice`). */
    private _setTrim(voiceId: number, gain: number): void {
        if (gain === 1) this._voiceTrim.delete(voiceId); else this._voiceTrim.set(voiceId, gain);
        if (this._voiceTrim.size > 256) this._voiceTrim.delete(this._voiceTrim.keys().next().value as number);
        const node = voiceOutputNode(this._howl, voiceId);
        const chain = node ? this._chains.get(node) : undefined;
        if (chain) chain.setTrim(gain);
    }

    /** Splice a freshly started voice into the rack, through its trim. Called on every `play`, including pooled replays. */
    private _routeVoice(voiceId: number): void {
        // The rack may not exist yet if the context only became available after construction — howler
        // creates its context lazily on the first unlock, so try once more here.
        if (!this._rack) this._buildRack();
        const node = voiceOutputNode(this._howl, voiceId);
        const ctx = Howler.ctx as AudioContext | undefined;
        if (node && this._rack && ctx) {
            let chain = this._chains.get(node);
            if (!chain) {
                chain = new VoiceChain(ctx, this._rack.input);
                this._chains.set(node, chain);
            }
            chain.setTrim(this._voiceTrim.get(voiceId) ?? 1);
            chain.resetOcclusion();
            this._rack.attach(node, chain.input);
        } else this._rack?.attach(node);
        if (!this._envelope) {
            const buffer = howlVoice(this._howl, voiceId)?._node?.bufferSource?.buffer;
            if (buffer && buffer.length > 0) {
                const channels: Float32Array[] = [];
                for (let c = 0; c < buffer.numberOfChannels; c++) channels.push(buffer.getChannelData(c));
                this._envelope = loudnessEnvelope(channels, buffer.sampleRate);
            }
        }
    }
}
