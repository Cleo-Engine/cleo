import { occlusionCutoff, occlusionGain } from "../../../audio/occlusion";
import { mat4, vec3 } from "gl-matrix";
import { boxBlendFractions, boxInverseMatrix, boxWeight, boxWorldBounds } from "./boxVolume";
import { captionDirection, captionStore } from "../../../audio/captions";
import { v4 as uuidv4 } from 'uuid';
import { Node } from "./node";
import { AudioManager, mimeOfName } from "../../../audio/audioManager";
import { fetchBytes } from "../../assets/httpRanges";
import {
    BoundAssetCancelled, isAssetAddress, throwIfCancelled,
    type BoundAssetAccess, type BoundAssetRequest, type BoundAssetState, type BoundAssetTarget, type BoundSoundOptions,
} from "../boundAsset";
import { audioNow } from "../../../audio/sound";
import type { Sound } from "../../../audio/sound";
import { DEFAULT_SPATIAL_SETTINGS, attenuationAt, parseSpatialSettings } from "../../../audio/soundSettings";
import type { DistanceModel, SpatialSettings } from "../../../audio/soundSettings";
import { clamp, clamp01, finiteOr } from "../../math";

/**
 * A sound emitter in the scene graph.
 *
 * One node type with the mode in its payload, exactly like {@link LightNode} carries directional / point
 * / spotlight in `lightType`: an ambient sound and a spatial one differ in how they are heard, not in
 * what they are, and splitting them into two classes would duplicate the whole play/stop surface to
 * express that.
 *
 *  - `ambient`  — heard at a constant level, unplaced. Over the whole scene (music, UI), or within its AREA: a box
 *                 under the node's transform, eased in over `areaBlendDistance` at its faces as the listener walks
 *                 in (a forest's birdsong, a room's tone, a waterfall's roar heard across a clearing).
 *  - `spatial`  — placed in the world and attenuated by distance from the listener. Everything diegetic.
 *
 * WHAT THIS NODE DOES NOT OWN: the sample. Volume, rate, loop points, the effect rack and the bus all
 * belong to the `SoundSampleAsset` this node references by `sampleId`, and are shared with every other
 * node using the same sample — which is the point of the split. The node owns only its PLACEMENT: where
 * it is, how loud it is relative to the sample, whether it starts on its own, and how it falls off.
 *
 * OVERLAP is the node's too: how many of its plays may sound at once (`voices`; 1, the default, restarts
 * the sound), which voice a play takes over when they are all busy (`whenFull`), whether a spatial voice
 * stays where it started (`voicesStayPut`), a random pitch and volume per play, and a minimum time between
 * plays (`retrigger`). A rapid-fire gun is one node with many voices, not a pool of copies of it.
 */

export type SoundMode = 'ambient' | 'spatial';

/** Whether a node overrides the sample's own loop setting. */
export type LoopMode = 'inherit' | 'on' | 'off';

/** What a play does when every voice is busy: stop the oldest, the quietest or the farthest one for it, or not play. */
export type WhenFull = 'oldest' | 'quietest' | 'farthest' | 'skip';

const WHEN_FULL: readonly WhenFull[] = ['oldest', 'quietest', 'farthest', 'skip'];

/** The most voices one node may have sounding. */
export const MAX_VOICES = 32;

/** A stolen voice's ramp to silence: long enough not to click, too short to be heard as a fade. */
const STEAL_RAMP = 0.03;

/** A Sound node's `slice` that plays a different slice of its sample each time, never the one before. */
export const RANDOM_SLICE = '*';

/** No side of an ambient sound's area goes below this, so the box never inverts. */
export const MIN_SOUND_AREA_SIZE = 0.01;

/** An ambient sound's area until it is given one. */
const DEFAULT_AREA_SIZE: [number, number, number] = [10, 4, 10];
const DEFAULT_AREA_BLEND = 2;

/** Seconds an area's weight takes to follow the listener (1/e): a hard face does not click. */
const AREA_TAU = 0.06;

/** Where an ambient sound is heard: a box (full extents, under the node's transform), or the whole scene. */
export interface SoundAreaOptions {
    size?: [number, number, number];
    /** Metres inside the faces over which it fades in. */
    blendDistance?: number;
    /** Heard everywhere, the box ignored. */
    wholeScene?: boolean;
}

export interface SoundPlayOptions {
    /** Seconds into the sample to start at (into the slice, for a slice). */
    offset?: number;
    /**
     * This play's slice of the sample, instead of the node's own `slice`: a name, `'*'` for a random one, `''` the
     * whole sample.
     */
    slice?: string;
    /** 0..1, this play's own volume on top of the node's (a footstep as loud as the gait). The other voices keep theirs. */
    volume?: number;
    /** Stop every voice first, and ignore the retrigger guard: this play is the only one (a timeline's sound). */
    restart?: boolean;
    /** False: this play takes no random pitch or volume. */
    vary?: boolean;
}

export interface SoundNodeOptions {
    mode?: SoundMode;
    /** The `SoundSampleAsset` / `AudioManager` id this node plays. */
    sampleId?: string | null;
    /** 0..1, multiplied by the sample's own volume. */
    volume?: number;
    /**
     * Looping is a property of the SAMPLE, so the default is `inherit`. The override exists because one
     * sample can legitimately be a one-shot in one place and a bed in another, and it is expressed as
     * three states rather than a boolean so "off" and "the sample decides" stay distinguishable.
     */
    loopMode?: LoopMode;
    playOnStart?: boolean;
    // Spatial only. Ignored — but preserved — while `mode` is 'ambient'.
    distanceModel?: DistanceModel;
    refDistance?: number;
    maxDistance?: number;
    rolloffFactor?: number;
    /** How many plays may sound at once, 1..32. 1: a play restarts the sound. */
    voices?: number;
    whenFull?: WhenFull;
    /** Spatial: each voice stays where it started instead of following the node. */
    voicesStayPut?: boolean;
    /** Semitones, 0..12: each play's pitch is moved by up to this much, either way. */
    pitchVariation?: number;
    /** 0..1: each play's volume is lowered by up to this share. */
    volumeVariation?: number;
    /** Seconds, 0..5: a play this soon after the last one is ignored. */
    retrigger?: number;
    /**
     * Which slice of the sample it plays (the sample's named portions, see SoundSlice): `''` the whole sample, a slice's
     * name, or `'*'` a different one each play, never the one before.
     */
    slice?: string;
    /** Spatial: muffled and quieter while something solid stands between it and the listener (occlusion.ts). */
    occlusion?: boolean;
    /** The collision layers that block it (a mask); every layer by default. */
    occlusionLayers?: number;
    /** Hz the sound is muffled down to when fully occluded. */
    occludedCutoff?: number;
    /** dB it drops by when fully occluded. */
    occludedVolume?: number;
    /**
     * Ambient: where it is heard. Absent, the whole scene (as every ambient sound was before areas); Studio's Ambient
     * Sound starts with a box.
     */
    area?: SoundAreaOptions;
}

/** One sounding play: howler's voice id and what this play was given. */
interface Voice {
    id: number;
    /** The random volume multiplier and rate this play drew (1 when none). */
    gain: number;
    rate: number;
    /** Where a stay-put voice sounds; null while it follows the node. */
    position: [number, number, number] | null;
    /** An editor's audition (see SoundNode.audition): heard from up close, never placed. */
    audition?: boolean;
    /** Panned with HRTF (else equal power): the spatial budget's choice for it. */
    hrtf?: boolean;
}

export class SoundNode extends Node implements BoundAssetTarget {
    private _mode: SoundMode;
    private _sampleId: string | null;
    /** A play is waiting for its sample to be loaded (see _playOnceLoaded). */
    private _awaitingSample = false;
    private _volume: number;
    private _loopMode: LoopMode;
    private _playOnStart: boolean;
    private _spatial: SpatialSettings;
    private _maxVoices: number;
    private _whenFull: WhenFull;
    private _stayPut: boolean;
    private _pitchVariation: number;
    private _volumeVariation: number;
    private _retrigger: number;
    private _slice: string;
    /** The slice the last random play took, so the next is another. */
    private _lastSlice: string | null = null;

    /** The voices this node has sounding, oldest first. Ended ones are dropped as they are found. */
    private _live: Voice[] = [];
    /** Set for the length of an {@link audition}'s play. */
    private _auditioning = false;
    private _occlusion = false;
    private _occlusionLayers = 0xffffffff;
    private _occludedCutoff = 900;
    private _occludedVolume = -10;
    /** How occluded it is now, 0 (clear) or 1 (blocked), as the last test found; and when it was tested. */
    private _occluded = 0;
    private _occlusionTestedAt = -Infinity;
    /** Ambient: its area (a box under the node's transform), or heard everywhere. */
    private _wholeScene = true;
    private _areaSize: [number, number, number] = [...DEFAULT_AREA_SIZE];
    private _areaBlend = DEFAULT_AREA_BLEND;
    /** How much of it the listener hears now, eased toward where the listener is; and when it last moved. */
    private _areaWeight = 1;
    private _areaAt = -Infinity;
    private _areaInv: mat4 = mat4.create();
    /** When the last play started (audio clock seconds), for the retrigger guard. */
    private _lastPlay = -Infinity;
    /** @experimental */
    public readonly boundAssetKind = 'sound' as const;
    /**
     * Runtime only, never saved: the sample a Data Binding put in place of {@link sampleId}, whether this node read it
     * from an address (and so lets go of it), and where the latest request is.
     */
    private _boundSample: { id: string; owned: boolean } | null = null;
    private _boundState: BoundAssetState | null = null;
    private _boundRequest = 0;
    /** Runtime only, never saved: a multiplier on `volume`, and the voices' rate (a sequence's fades and speed). */
    private _gain = 1;
    private _rate = 1;

    constructor(name: string, options: SoundNodeOptions = {}, id: string = uuidv4()) {
        super(name, 'sound', id);
        this._mode = options.mode === 'ambient' ? 'ambient' : 'spatial';
        this._sampleId = options.sampleId ?? null;
        this._volume = clamp01(finiteOr(options.volume, 1));
        this._loopMode = readLoopMode(options.loopMode);
        this._playOnStart = options.playOnStart !== false;
        this._spatial = parseSpatialSettings({
            distanceModel: options.distanceModel ?? DEFAULT_SPATIAL_SETTINGS.distanceModel,
            refDistance: options.refDistance ?? DEFAULT_SPATIAL_SETTINGS.refDistance,
            maxDistance: options.maxDistance ?? DEFAULT_SPATIAL_SETTINGS.maxDistance,
            rolloffFactor: options.rolloffFactor ?? DEFAULT_SPATIAL_SETTINGS.rolloffFactor,
        });
        this._maxVoices = readVoices(options.voices);
        this._whenFull = readWhenFull(options.whenFull);
        this._stayPut = options.voicesStayPut === true;
        this._pitchVariation = readPitchVariation(options.pitchVariation);
        this._volumeVariation = clamp01(finiteOr(options.volumeVariation, 0));
        this._retrigger = readRetrigger(options.retrigger);
        this._slice = typeof options.slice === 'string' ? options.slice : '';
        this._occlusion = options.occlusion === true;
        this._occlusionLayers = Number.isFinite(options.occlusionLayers) ? (options.occlusionLayers as number) >>> 0 : 0xffffffff;
        this._occludedCutoff = Math.min(20000, Math.max(100, finiteOr(options.occludedCutoff, 900)));
        this._occludedVolume = Math.min(0, Math.max(-60, finiteOr(options.occludedVolume, -10)));
        const area = options.area;
        if (area && typeof area === 'object') {
            this._wholeScene = area.wholeScene === true;
            if (Array.isArray(area.size)) this.areaSize = area.size;
            this._areaBlend = Math.max(0, finiteOr(area.blendDistance, DEFAULT_AREA_BLEND));
        }
    }

    // -----------------------------------------------------------------------------------------------
    // Lifecycle
    // -----------------------------------------------------------------------------------------------

    public onStart(): void {
        if (this._playOnStart) this.play();
    }

    public onDespawn(): void {
        this.stop();
    }

    // -----------------------------------------------------------------------------------------------
    // Playback
    // -----------------------------------------------------------------------------------------------

    /**
     * Start this emitter. With one voice (the default) it restarts if it is already sounding; with more, the
     * play rings over the ones still sounding, and when they are all busy `whenFull` decides.
     *
     * Silently does nothing when the scene has audio disabled, which is how Studio keeps a level's
     * sounds quiet while you author it: the viewport scene runs started and unpaused so the camera can
     * fly, so without that gate every emitter in the level would fire the moment a project opened.
     */
    public play(options: SoundPlayOptions = {}): void {
        if (this._scene?.soundsEnabled === false && !this._auditioning) return;
        const sound = this._sample();
        if (!sound) { this._playOnceLoaded(options); return; }
        const now = audioNow();
        if (!options.restart && this._retrigger > 0 && now - this._lastPlay < this._retrigger) return;

        this._prune(sound);
        if (options.restart || this._maxVoices === 1) this.stop();
        // Nothing was sounding, so nothing eases: the first voice starts at what the listener hears from where it is.
        if (this._live.length === 0) this._areaWeight = this._areaTarget();
        else {
            if (this._whenFull === 'skip' && this._live.length >= this._maxVoices) return;
            // More than one when `voices` was lowered while they sounded.
            while (this._live.length >= this._maxVoices) {
                const victim = this._victim(sound);
                this._live.splice(this._live.indexOf(victim), 1);
                sound.stopVoice(victim.id, STEAL_RAMP);
            }
        }

        const slice = this._pickSlice(sound, options.slice ?? this._slice);
        const id = sound.play(slice ?? undefined);
        if (id === null) return;
        this._lastPlay = now;
        const vary = options.vary !== false;
        const p = this.worldPosition;
        const own = typeof options.volume === 'number' && Number.isFinite(options.volume) ? clamp01(options.volume) : 1;
        const voice: Voice = {
            id,
            gain: own * (vary && this._volumeVariation > 0 ? 1 - Math.random() * this._volumeVariation : 1),
            rate: vary && this._pitchVariation > 0 ? Math.pow(2, (Math.random() * 2 - 1) * this._pitchVariation / 12) : 1,
            position: this._mode === 'spatial' && this._stayPut ? [p[0], p[1], p[2]] : null,
            ...(this._auditioning ? { audition: true } : {}),
        };
        this._live.push(voice);

        if (this._loopMode !== 'inherit') sound.setVoiceLoop(id, this._loopMode === 'on');
        sound.setVoiceVolume(id, this._voiceVolume(sound, voice));
        if (this._rate * voice.rate !== 1) sound.setVoiceRate(id, this._rate * voice.rate);
        const cut = slice ? sound.slices.find(c => c.name === slice) : undefined;
        // Part-way in: a cinematic's sound joined at the moment its timeline is at.
        if (typeof options.offset === 'number' && options.offset > 0) sound.seekVoice(id, (cut?.start ?? 0) + options.offset);
        // A slice ends where the recording goes on: faded out just before, so the cut does not click.
        if (cut && this._loopMode !== 'on') sound.fadeSliceEnd(id, cut.name, this._rate * voice.rate);

        this._postCaption(sound, voice);
        if (this._mode === 'spatial' && !voice.audition) {
            voice.hrtf = true;
            sound.setVoiceSpatial(id, this._spatial);
            this._pushPosition(sound, voice);
            if (this._occlusion && this._occluded > 0) this._pushOcclusion(sound, voice, 0);
        } else {
            // Ambient voices take the sample's authored stereo pan. A spatial voice must NOT: its panner
            // owns the stereo field, and a second pan stage in front of it would fight the placement.
            sound.setVoicePan(id, sound.settings.pan);
        }
    }

    /**
     * Play this emitter in an editor, whatever the scene's sound setting (Studio's authoring scene has its sounds off),
     * as heard from up close: unplaced, at the node's own volume, with no falloff. Its voices are this node's like
     * any other: {@link stop} stops them and {@link level} reads them.
     */
    public audition(options: SoundPlayOptions = {}): void {
        this._auditioning = true;
        try { this.play(options); } finally { this._auditioning = false; }
    }

    /** Stop every voice (each honouring the sample's fade-out). */
    public stop(): void {
        if (this._live.length === 0) return;
        const sound = this._sample();
        if (sound) for (const v of this._live) sound.stop(v.id);
        this._live = [];
    }

    public pause(): void {
        const sound = this._sample();
        if (sound) for (const v of this._live) sound.pause(v.id);
    }

    public resume(): void {
        const sound = this._sample();
        if (sound) for (const v of this._live) sound.resume(v.id);
    }

    /** Ramp this emitter's volume over `seconds`. Also updates `volume`, so it survives a re-sync. */
    public fadeTo(volume: number, seconds: number): void {
        const sound = this._sample();
        const target = clamp01(finiteOr(volume, 1));
        if (sound) {
            for (const v of this._live) {
                const area = v.audition || !this.bounded ? 1 : this._areaWeight;
                const from = sound.settings.volume * this._volume * this._gain * v.gain * area;
                sound.fade(from, sound.settings.volume * target * this._gain * v.gain * area, seconds, v.id);
            }
        }
        this._volume = target;
    }

    /** Seconds into the sample the newest voice is at (0 when silent). */
    public get playhead(): number {
        const newest = this._newest();
        return newest ? (this._sample()?.seek(newest.id) ?? 0) : 0;
    }

    /** The sample's length in seconds (0 until it has decoded, or with no sample). */
    public get duration(): number { return this._sample()?.duration ?? 0; }

    /** Move the newest voice's playhead to `seconds` into the sample. */
    public seek(seconds: number): void {
        const newest = this._newest();
        if (newest) this._sample()?.seekVoice(newest.id, seconds);
    }

    /**
     * Runtime only, never saved: a 0..1 multiplier on {@link volume}, applied to the voices at once — what a
     * sequence's audio track fades with, leaving the authored volume alone.
     */
    public get gain(): number { return this._gain; }
    public set gain(value: number) {
        const g = clamp01(finiteOr(value, 1));
        if (g === this._gain) return;
        this._gain = g;
        this._pushVolumes();
    }

    /** Runtime only, never saved: the voices' rate as a multiple of the sample's own (0.5..4). */
    public get playbackRate(): number { return this._rate; }
    public set playbackRate(value: number) {
        const r = Math.min(4, Math.max(0.5, finiteOr(value, 1)));
        if (r === this._rate) return;
        this._rate = r;
        const sound = this._sample();
        if (sound) for (const v of this._live) sound.setVoiceRate(v.id, r * v.rate);
    }

    /** Whether any of this emitter's voices is sounding (a paused one is not). */
    public get isPlaying(): boolean {
        if (this._live.length === 0) return false;
        const sound = this._sample();
        return !!sound && this._live.some(v => sound.isPlaying(v.id));
    }

    /**
     * How loud this emitter is where the listener is, now: the loudest of its voices (each its volume times the
     * sample's loudness at its playhead, times its falloff over its distance), linear 0..1. What a meter shows.
     */
    public get level(): number {
        const sound = this._sample();
        if (!sound || this._live.length === 0) return 0;
        let loudest = 0;
        for (const v of this._live) loudest = Math.max(loudest, sound.voiceLevel(v.id) * this._attenuation(v));
        return loudest;
    }

    /** The listener's distance from this emitter (where it last placed the listener), metres. */
    public get listenerDistance(): number {
        return vec3.distance(this.worldPosition, AudioManager.Instance.listenerPosition as vec3);
    }

    /** How many voices this emitter has going (playing or paused). */
    public get activeVoices(): number {
        const sound = this._sample();
        if (!sound) return 0;
        this._prune(sound);
        return this._live.length;
    }

    /**
     * Push this frame's world position at the panner, for the voices that follow the node.
     *
     * Called by the scene's late audio pass rather than from `update`, because camera rigs run AFTER the
     * per-node update loop: a listener refreshed mid-loop would trail a rig-driven camera by a frame, and
     * emitter and listener have to be sampled at the same instant or a fast pan smears the stereo image.
     */
    public syncSpatial(): void {
        if (this._mode !== 'spatial' || this._live.length === 0) return;
        const sound = this._sample();
        if (!sound) return;
        // A voice may have ended on its own (a one-shot finishing); drop it rather than keep writing
        // positions at a dead id.
        this._prune(sound);
        for (const v of this._live) if (!v.position && !v.audition) this._pushPosition(sound, v);
    }

    /**
     * Ambient, within an area: ease its voices toward how far inside the box the listener is. Called by the scene's
     * audio pass with the listener placed, like {@link syncSpatial}.
     */
    public syncArea(): void {
        if (this._live.length === 0) return;
        const target = this._areaTarget();
        const now = audioNow();
        const dt = Math.max(0, now - this._areaAt);
        this._areaAt = now;
        if (target === this._areaWeight) return;
        // Eased (a face with no blend distance is a step), and snapped once it is close.
        const next = this._areaWeight + (target - this._areaWeight) * (1 - Math.exp(-Math.min(dt, 0.25) / AREA_TAU));
        this._areaWeight = Math.abs(next - target) < 1e-3 ? target : next;
        this._pushVolumes();
    }

    // -----------------------------------------------------------------------------------------------
    // Area (ambient)
    // -----------------------------------------------------------------------------------------------

    /** Ambient: heard everywhere, the area ignored. A spatial sound keeps the setting but has no area. */
    public get wholeScene(): boolean { return this._wholeScene; }
    public set wholeScene(value: boolean) {
        if (!!value === this._wholeScene) return;
        this._wholeScene = !!value;
        this._areaWeight = this._areaTarget();
        this._pushVolumes();
        this._notifyChange('component', 'soundArea');
    }

    /** Ambient: the area's full extents, under the node's transform. */
    public get areaSize(): [number, number, number] { return this._areaSize; }
    public set areaSize(v: [number, number, number]) {
        const s = (x: number) => Math.max(MIN_SOUND_AREA_SIZE, Number.isFinite(+x) ? +x : 0);
        this._areaSize = [s(v[0]), s(v[1]), s(v[2])];
        this._notifyChange('component', 'soundArea');
    }

    /** Ambient: metres inside the area's faces over which it fades in. */
    public get areaBlendDistance(): number { return this._areaBlend; }
    public set areaBlendDistance(v: number) {
        this._areaBlend = Math.max(0, finiteOr(v, 0));
        this._notifyChange('component', 'soundArea');
    }

    /** Ambient within an area (not the whole scene): what the area settings mean for it. */
    public get bounded(): boolean { return this._mode === 'ambient' && !this._wholeScene; }

    /** world -> area unit cube (inside = |xyz| <= 0.5). */
    public get invAreaMatrix(): mat4 { return boxInverseMatrix(this._areaInv, this.worldTransform, this._areaSize); }

    /** How much of it is heard at a world point: 1 inside its area (or everywhere), easing to 0 at the faces. */
    public areaWeightAt(p: vec3): number {
        if (!this.bounded) return 1;
        return boxWeight(p, this.invAreaMatrix, boxBlendFractions(this._areaSize, this.worldScale, this._areaBlend));
    }

    /** How much of it the listener hears now, 0..1 (1 for a spatial one or the whole scene). */
    public get areaWeight(): number { return this.bounded ? this._areaWeight : 1; }

    // -----------------------------------------------------------------------------------------------
    // Properties
    // -----------------------------------------------------------------------------------------------

    public get mode(): SoundMode { return this._mode; }
    public set mode(value: SoundMode) {
        if (value === this._mode) return;
        this._mode = value;
        // A live voice cannot swap between a stereo panner and a spatial one — howler builds one or the
        // other when the voice starts — so restart it. Silent nodes just take the new mode.
        this._areaWeight = this._areaTarget();
        if (this.isPlaying) this.play({ restart: true });
        this._notifyChange('component', 'soundMode');
    }

    public get sampleId(): string | null { return this._sampleId; }
    /** The sample it plays: a bound one, else {@link sampleId}. */
    public get playingSampleId(): string | null { return this._boundSample?.id ?? this._sampleId; }

    /** @experimental Where its bound sample is (null: none asked for). */
    public get boundAssetState(): BoundAssetState | null { return this._boundState; }

    /**
     * @experimental Play the sample a Data Binding asks for instead of its own (options: BoundSoundOptions): a sound in
     * the project by id, or an audio file at an address. Voices playing restart with it once it has decoded.
     */
    public async applyBoundAsset(request: BoundAssetRequest<unknown>, signal: AbortSignal, access: BoundAssetAccess = { auth: 'none' }): Promise<void> {
        const asset = typeof request?.asset === 'string' ? request.asset.trim() : '';
        const options = (request?.options ?? {}) as BoundSoundOptions;
        throwIfCancelled(signal, asset);
        if (!asset) throw new Error('A request names no asset');
        const requestNo = ++this._boundRequest;
        const current = () => requestNo === this._boundRequest && !signal.aborted;
        const set = (state: BoundAssetState) => { if (current()) this._boundState = state; };
        set({ phase: 'loading', asset, progress: 0, message: null });
        let loaded: { id: string; owned: boolean } | null = null;
        try {
            if (isAssetAddress(asset)) {
                const bytes = await fetchBytes(asset, {
                    auth: access.auth, signal,
                    onProgress: (done, total) => { if (total > 0) set({ phase: 'loading', asset, progress: 0.9 * done / total, message: null }); },
                });
                throwIfCancelled(signal, asset);
                const id = AudioManager.Instance.addSoundFromBytes(bytes, mimeOfName(new URL(asset, 'http://x/').pathname));
                if (!id) throw new Error(`${asset} holds no audio`);
                loaded = { id, owned: true };
                await AudioManager.Instance.getSound(id)!.whenDecoded();
            } else {
                const sound = AudioManager.Instance.getSound(asset);
                if (!sound) throw new Error(`There is no sound '${asset}' in the project`);
                loaded = { id: asset, owned: false };
                await sound.whenDecoded();
            }
            if (!current()) throw new BoundAssetCancelled(asset);
        } catch (error) {
            if (loaded?.owned) AudioManager.Instance.removeSound(loaded.id);
            if (error instanceof BoundAssetCancelled || !current()) throw new BoundAssetCancelled(asset);
            this._boundState = { phase: 'failed', asset, progress: 0, message: String((error as Error)?.message ?? error) };
            throw error;
        }
        this._useBoundSample(loaded, options.play === true);
        this._boundState = { phase: 'ready', asset, progress: 1, message: null };
    }

    /** @experimental Play its own sample again. */
    public clearBoundAsset(): void {
        this._boundRequest++;
        this._boundState = null;
        if (this._boundSample) this._useBoundSample(null, false);
    }

    private _useBoundSample(next: { id: string; owned: boolean } | null, play: boolean): void {
        const was = this._boundSample;
        if (was?.id === next?.id) {
            if (play && !this.isPlaying) this.play();
            return;
        }
        const wasPlaying = this.isPlaying;
        this.stop();
        if (was?.owned) AudioManager.Instance.removeSound(was.id);
        this._boundSample = next;
        if (wasPlaying || play) this.play({ restart: true });
    }
    public set sampleId(value: string | null) {
        if (value === this._sampleId) return;
        const wasPlaying = this.isPlaying;
        this.stop();
        this._sampleId = value || null;
        if (wasPlaying) this.play({ restart: true });
        this._notifyChange('component', 'sampleId');
    }

    public get volume(): number { return this._volume; }
    public set volume(value: number) {
        this._volume = clamp01(finiteOr(value, 1));
        this._pushVolumes();
        this._notifyChange('component', 'volume');
    }

    public get loopMode(): LoopMode { return this._loopMode; }
    public set loopMode(value: LoopMode) {
        this._loopMode = readLoopMode(value);
        const sound = this._sample();
        if (sound && this._loopMode !== 'inherit') {
            for (const v of this._live) sound.setVoiceLoop(v.id, this._loopMode === 'on');
        }
        this._notifyChange('component', 'loopMode');
    }

    public get playOnStart(): boolean { return this._playOnStart; }
    public set playOnStart(value: boolean) {
        this._playOnStart = value;
        this._notifyChange('component', 'playOnStart');
    }

    /** How many plays may sound at once, 1..32. 1: a play restarts the sound. Lowering it lets the ones sounding finish. */
    public get voices(): number { return this._maxVoices; }
    public set voices(value: number) {
        this._maxVoices = readVoices(value);
        this._notifyChange('component', 'voices');
    }

    /** What a play does when all `voices` are busy. */
    public get whenFull(): WhenFull { return this._whenFull; }
    public set whenFull(value: WhenFull) {
        this._whenFull = readWhenFull(value);
        this._notifyChange('component', 'whenFull');
    }

    /** Spatial: a voice stays where it started (a shot rings where it was fired) instead of following the node. */
    public get voicesStayPut(): boolean { return this._stayPut; }
    public set voicesStayPut(value: boolean) {
        this._stayPut = value === true;
        this._notifyChange('component', 'voicesStayPut');
    }

    /** Semitones, 0..12: each play's pitch moves by a random amount up to this, either way. */
    public get pitchVariation(): number { return this._pitchVariation; }
    public set pitchVariation(value: number) {
        this._pitchVariation = readPitchVariation(value);
        this._notifyChange('component', 'pitchVariation');
    }

    /** 0..1: each play's volume is lowered by a random share up to this (never raised). */
    public get volumeVariation(): number { return this._volumeVariation; }
    public set volumeVariation(value: number) {
        this._volumeVariation = clamp01(finiteOr(value, 0));
        this._notifyChange('component', 'volumeVariation');
    }

    /** Seconds, 0..5: a play this soon after the last one is ignored. */
    public get retrigger(): number { return this._retrigger; }
    public set retrigger(value: number) {
        this._retrigger = readRetrigger(value);
        this._notifyChange('component', 'retrigger');
    }

    /** The distance falloff. Read-only reference; assign the whole object or use the setters below. */
    /** Which slice of the sample it plays: `''` all of it, a slice's name, or `'*'` (RANDOM_SLICE) a different one each play. */
    public get slice(): string { return this._slice; }
    public set slice(value: string) {
        const next = typeof value === 'string' ? value : '';
        if (next === this._slice) return;
        this._slice = next;
        this._lastSlice = null;
        this._notifyChange('component', 'slice');
    }

    /** The slices of the sample it plays (empty before the sample is loaded, or for one without slices). */
    public get slices(): readonly string[] {
        return this._sample()?.slices.map(s => s.name) ?? [];
    }

    public get spatial(): SpatialSettings { return this._spatial; }
    public set spatial(value: SpatialSettings) {
        this._spatial = parseSpatialSettings(value);
        this._pushSpatial();
    }

    public get distanceModel(): DistanceModel { return this._spatial.distanceModel; }
    public set distanceModel(value: DistanceModel) {
        this.spatial = { ...this._spatial, distanceModel: value };
    }

    public get refDistance(): number { return this._spatial.refDistance; }
    public set refDistance(value: number) {
        this.spatial = { ...this._spatial, refDistance: value };
    }

    public get maxDistance(): number { return this._spatial.maxDistance; }
    public set maxDistance(value: number) {
        this.spatial = { ...this._spatial, maxDistance: value };
    }

    public get rolloffFactor(): number { return this._spatial.rolloffFactor; }
    public set rolloffFactor(value: number) {
        this.spatial = { ...this._spatial, rolloffFactor: value };
    }

    // -----------------------------------------------------------------------------------------------
    // Serialization
    // -----------------------------------------------------------------------------------------------

    // -----------------------------------------------------------------------------------------------
    // Occlusion and the spatial budget (run by the scene's audio pass)
    // -----------------------------------------------------------------------------------------------

    /** Spatial: muffled and quieter while something solid stands between it and the listener. */
    public get occlusion(): boolean { return this._occlusion; }
    public set occlusion(v: boolean) {
        this._occlusion = !!v;
        if (!this._occlusion && this._occluded > 0) this.setOccluded(false);
    }
    /** The collision layers that block it, as a mask. */
    public get occlusionLayers(): number { return this._occlusionLayers; }
    public set occlusionLayers(v: number) { this._occlusionLayers = Number.isFinite(v) ? v >>> 0 : 0xffffffff; }
    /** Hz it is muffled down to when blocked. */
    public get occludedCutoff(): number { return this._occludedCutoff; }
    public set occludedCutoff(v: number) { this._occludedCutoff = Math.min(20000, Math.max(100, finiteOr(v, 900))); this._reapplyOcclusion(); }
    /** dB it drops by when blocked. */
    public get occludedVolume(): number { return this._occludedVolume; }
    public set occludedVolume(v: number) { this._occludedVolume = Math.min(0, Math.max(-60, finiteOr(v, -10))); this._reapplyOcclusion(); }

    /** 0 clear, 1 blocked, as the last test found. */
    public get occluded(): number { return this._occluded; }
    /** Audio-clock seconds it was last tested. */
    public get occlusionTestedAt(): number { return this._occlusionTestedAt; }

    /** Whether the audio pass should test it: it occludes, is spatial and has a voice going. */
    public get wantsOcclusionTest(): boolean {
        return this._occlusion && this._mode === 'spatial' && this._live.some(v => !v.audition);
    }

    /** Record a test's result (blocked or not) and ease its voices to it. */
    public setOccluded(blocked: boolean, at = this._occlusionTestedAt): void {
        this._occlusionTestedAt = at;
        const next = blocked ? 1 : 0;
        if (next === this._occluded) return;
        this._occluded = next;
        const sound = this._sample();
        if (sound) for (const v of this._live) if (!v.audition) this._pushOcclusion(sound, v);
    }

    /**
     * Its spatial voices, with each one's distance from the listener: what the spatial budget sorts to give HRTF to
     * the nearest (see {@link setVoiceHrtf}).
     */
    public spatialVoices(out: { node: SoundNode; voice: number; distance: number }[]): void {
        if (this._mode !== 'spatial') return;
        for (const v of this._live) if (!v.audition) out.push({ node: this, voice: v.id, distance: this._distance(v) });
    }

    /** Pan a voice with HRTF or equal power, when that changes. */
    public setVoiceHrtf(voiceId: number, hrtf: boolean): void {
        const v = this._live.find(x => x.id === voiceId);
        if (!v || (v.hrtf ?? true) === hrtf) return;
        v.hrtf = hrtf;
        this._sample()?.setVoicePanningModel(voiceId, hrtf ? 'HRTF' : 'equalpower');
    }

    private _pushOcclusion(sound: Sound, v: Voice, tau = 0.08): void {
        sound.setVoiceOcclusion(v.id, occlusionCutoff(this._occluded, this._occludedCutoff),
            occlusionGain(this._occluded, this._occludedVolume), tau);
    }

    private _reapplyOcclusion(): void {
        if (this._occluded <= 0) return;
        const sound = this._sample();
        if (sound) for (const v of this._live) if (!v.audition) this._pushOcclusion(sound, v);
    }

    protected _serializePayload(): any {
        return {
            sound: {
                mode: this._mode,
                sampleId: this._sampleId,
                volume: this._volume,
                loopMode: this._loopMode,
                playOnStart: this._playOnStart,
                distanceModel: this._spatial.distanceModel,
                refDistance: this._spatial.refDistance,
                maxDistance: this._spatial.maxDistance,
                rolloffFactor: this._spatial.rolloffFactor,
                // Overlap: written only when set, so a scene saved before it existed reads back unchanged.
                ...(this._maxVoices !== 1 ? { voices: this._maxVoices } : {}),
                ...(this._whenFull !== 'oldest' ? { whenFull: this._whenFull } : {}),
                ...(this._stayPut ? { voicesStayPut: true } : {}),
                ...(this._pitchVariation > 0 ? { pitchVariation: this._pitchVariation } : {}),
                ...(this._volumeVariation > 0 ? { volumeVariation: this._volumeVariation } : {}),
                ...(this._retrigger > 0 ? { retrigger: this._retrigger } : {}),
                ...(this._slice ? { slice: this._slice } : {}),
                // Occlusion: written only when on or changed, like the overlap fields.
                ...(this._occlusion ? { occlusion: true } : {}),
                ...(this._occlusionLayers !== 0xffffffff ? { occlusionLayers: this._occlusionLayers } : {}),
                ...(this._occludedCutoff !== 900 ? { occludedCutoff: this._occludedCutoff } : {}),
                ...(this._occludedVolume !== -10 ? { occludedVolume: this._occludedVolume } : {}),
                // The area: written once it is used or shaped, so a scene saved before areas reads back unchanged
                // (no `area` is the whole scene).
                ...(!this._wholeScene || !this._areaIsDefault()
                    ? { area: { size: [...this._areaSize], blendDistance: this._areaBlend, ...(this._wholeScene ? { wholeScene: true } : {}) } }
                    : {}),
            },
        };
    }

    public static parse(parent: Node, json: any) {
        const node = new SoundNode(json.name, json.sound ?? {}, json.id);
        // finishParse ATTACHES the node. Never call parent.addChild after it — see tests/nodeParse.test.ts.
        Node.finishParse(node, parent, json);
    }

    /**
     * Selection bounds: an ambient sound's area, or a small box around the emitter's origin. It has no geometry of its
     * own.
     */
    public getBoundingBox(): { min: vec3, max: vec3 } {
        if (this.bounded) return boxWorldBounds(this.worldTransform, this._areaSize);
        const position = this.worldPosition;
        const scale = this.worldScale;
        const radius = Math.max(scale[0], scale[1], scale[2]) * 0.5;
        return {
            min: vec3.fromValues(position[0] - radius, position[1] - radius, position[2] - radius),
            max: vec3.fromValues(position[0] + radius, position[1] + radius, position[2] + radius),
        };
    }

    // -----------------------------------------------------------------------------------------------
    // Internals
    // -----------------------------------------------------------------------------------------------

    /**
     * The sample is not registered: one a published application loads late (AudioManager.setSoundLoader) plays once it
     * is, if this node still plays it then.
     */
    private _playOnceLoaded(options: SoundPlayOptions): void {
        const id = this.playingSampleId;
        if (!id || this._awaitingSample) return;
        const loading = AudioManager.Instance.requestSound(id);
        if (!loading) return;
        this._awaitingSample = true;
        void loading.then(ok => {
            this._awaitingSample = false;
            if (ok && this.playingSampleId === id && this._scene) this.play(options);
        });
    }

    private _sample(): Sound | undefined {
        const id = this.playingSampleId;
        return id ? AudioManager.Instance.getSound(id) : undefined;
    }

    /**
     * The slice a play takes: `want` by name, a random one for `'*'` (not the last one taken, when there is a choice),
     * or null for the whole sample (`''`, or a name the sample has no slice of).
     */
    private _pickSlice(sound: Sound, want: string): string | null {
        if (!want) return null;
        const names = sound.slices.map(s => s.name);
        if (want !== RANDOM_SLICE) return names.includes(want) ? want : null;
        if (!names.length) return null;
        const pool = names.length > 1 && this._lastSlice ? names.filter(n => n !== this._lastSlice) : names;
        const pick = pool[Math.floor(Math.random() * pool.length)];
        this._lastSlice = pick;
        return pick;
    }

    private _newest(): Voice | undefined {
        return this._live[this._live.length - 1];
    }

    /** Forget the voices that ended on their own (or were stopped elsewhere). */
    private _prune(sound: Sound): void {
        let kept = 0;
        for (const v of this._live) if (sound.voiceAlive(v.id)) this._live[kept++] = v;
        this._live.length = kept;
    }

    /** The voice a play takes over when all are busy: the oldest, the quietest, or the farthest from the listener. */
    private _victim(sound: Sound): Voice {
        const live = this._live;
        let best = live[0];
        if (this._whenFull === 'quietest') {
            let lowest = Infinity;
            for (const v of live) {
                const level = sound.voiceLevel(v.id) * this._attenuation(v);
                // Strictly lower: on a tie the oldest goes.
                if (level < lowest) { lowest = level; best = v; }
            }
        } else if (this._whenFull === 'farthest' && this._mode === 'spatial') {
            let farthest = -1;
            for (const v of live) {
                const d = this._distance(v);
                if (d > farthest + 1e-6) { farthest = d; best = v; }
            }
        }
        return best;
    }

    /** A voice's distance from the listener: where it stays, or the node. */
    private _distance(v: Voice): number {
        return vec3.distance(v.position ?? this.worldPosition, AudioManager.Instance.listenerPosition as vec3);
    }

    /** How much of a voice reaches the listener: a spatial one through its falloff, an ambient one through its area. */
    private _attenuation(v: Voice): number {
        if (v.audition) return 1;
        if (this._mode !== 'spatial') return this.areaWeight;
        const s = this._spatial;
        return attenuationAt(this._distance(v), s.distanceModel, s.refDistance, s.maxDistance, s.rolloffFactor);
    }

    private _voiceVolume(sound: Sound, v: Voice): number {
        const area = v.audition || !this.bounded ? 1 : this._areaWeight;
        return sound.settings.volume * this._volume * this._gain * v.gain * area;
    }

    /** A sound caption for a voice that starts where the listener hears it (the sample's, when it has one). */
    private _postCaption(sound: Sound, v: Voice): void {
        const caption = sound.settings.caption;
        if (!caption || v.audition) return;
        const s = captionStore.settings;
        if (!s.enabled || !s.sfx) return;
        if (this._mode === 'spatial') {
            const at = v.position ?? this.worldPosition;
            const listener = AudioManager.Instance.listenerPosition;
            if (vec3.distance(at as vec3, listener as vec3) > caption.range) return;
            captionStore.show(caption.text, { kind: 'sfx', direction: captionDirection(listener, AudioManager.Instance.listenerForward, at) });
        } else if (this.areaWeight > 0) {
            captionStore.show(caption.text, { kind: 'sfx' });
        }
    }

    /** What the listener should hear of it from where it is now (1 unless it is ambient within an area). */
    private _areaTarget(): number {
        return this.bounded ? this.areaWeightAt(AudioManager.Instance.listenerPosition as vec3) : 1;
    }

    private _areaIsDefault(): boolean {
        const s = this._areaSize;
        return this._areaBlend === DEFAULT_AREA_BLEND && s[0] === DEFAULT_AREA_SIZE[0] && s[1] === DEFAULT_AREA_SIZE[1] && s[2] === DEFAULT_AREA_SIZE[2];
    }

    private _pushVolumes(): void {
        const sound = this._sample();
        if (sound) for (const v of this._live) sound.setVoiceVolume(v.id, this._voiceVolume(sound, v));
    }

    private _pushPosition(sound: Sound, v: Voice): void {
        const p = v.position ?? this.worldPosition;
        sound.setVoicePosition(v.id, p[0], p[1], p[2]);
    }

    private _pushSpatial(): void {
        const sound = this._sample();
        if (sound && this._mode === 'spatial') {
            for (const v of this._live) sound.setVoiceSpatial(v.id, this._spatial);
        }
        this._notifyChange('component', 'spatial');
    }
}

function readLoopMode(value: unknown): LoopMode {
    return value === 'on' || value === 'off' ? value : 'inherit';
}

function readVoices(value: unknown): number {
    return Math.round(clamp(finiteOr(value, 1), 1, MAX_VOICES));
}

function readWhenFull(value: unknown): WhenFull {
    return typeof value === 'string' && (WHEN_FULL as readonly string[]).includes(value) ? value as WhenFull : 'oldest';
}

function readPitchVariation(value: unknown): number {
    return clamp(finiteOr(value, 0), 0, 12);
}

function readRetrigger(value: unknown): number {
    return clamp(finiteOr(value, 0), 0, 5);
}
