import { v4 as uuidv4 } from 'uuid';
import { Node } from "./node";
import type { Scene } from "../scene";
import { CleoEngine } from "../../engine";
import { Texture } from "../../../graphics/texture";
import { TextureManager, type LiveTextureSource } from "../../../graphics/systems/textureManager";
import { videoTextureId } from "../../assets/videoSources";
import { DEFAULT_SPATIAL_SETTINGS, parseSpatialSettings, type DistanceModel, type SpatialSettings } from "../../../audio/soundSettings";
import { VideoPlayback, MIN_VIDEO_RATE, MAX_VIDEO_RATE, type PlaybackHost } from "../../../video/playback";
import type { BoundTextureSlots } from "../boundTextureSlots";
import { clamp, clamp01, finiteOr } from "../../math";
import { Logger } from "../../logger";

export { MIN_VIDEO_RATE, MAX_VIDEO_RATE };

/**
 * Video: a video asset playing in the scene (the `video` feature, src/modules/video). Its picture is a texture,
 * `video:<videoId>` ({@link videoTextureId}), that any material slot or decal names as it names any texture; with
 * {@link showIn} set it shows itself in a slot of its parent's material (a Model's or a Decal's), which is how Studio's
 * Video Screen is a quad with a Video under it. Its sound goes through the mixer on its {@link bus}, heard from where
 * the node is when {@link spatial} is on (a TV across the room), or the same everywhere (a cutscene's soundtrack).
 *
 * The picture is written once per new frame of the video, before the frame is drawn, and only while something drew the
 * texture in the last couple of frames (`Texture.lastDrawn`): a screen out of view costs its decode and nothing on the
 * GPU, and {@link pauseWhenUnseen} stops the decode too. Every view of a frame (split panes, captures) shows the same
 * frame.
 *
 * It plays like a Sound node (play, pause, stop, seek, playhead, duration, gain, playbackRate, isPlaying), so a
 * Sequencer audio track can drive one. It pauses with the application unless its process mode keeps it running, and
 * its captions (the asset's WebVTT) go to the player's captions while it plays. Studio's authoring scene shows its
 * first frame without playing it, as it keeps sounds quiet; the card's Preview plays it there ({@link audition}).
 *
 * One node writes a video's picture at a time: the one that last started playing it, of those in a scene.
 */

/** Where a Video shows its picture on its parent: nowhere (a texture only), as its material's emission, or its base colour. */
export type VideoShowIn = 'none' | 'emission' | 'baseColor';

export const VIDEO_SHOW_IN: readonly VideoShowIn[] = ['none', 'emission', 'baseColor'];

/** The material slot each {@link VideoShowIn} fills. */
const SLOT_OF: Readonly<Record<Exclude<VideoShowIn, 'none'>, string>> = { emission: 'emissiveMap', baseColor: 'baseColorTexture' };

/** Frames since the picture was last drawn within which it is still written: past them it is out of view. */
const SEEN_FRAMES = 2;
/** Frames out of view after which a video set to pause when unseen pauses. */
const UNSEEN_PAUSE_FRAMES = 30;

export interface VideoNodeOptions {
    /** The video asset it plays. */
    videoId?: string | null;
    /** Start playing when the scene starts. Default on. */
    playOnStart?: boolean;
    /** Start again from the beginning at the end. Default on. */
    loop?: boolean;
    /** Silent. */
    muted?: boolean;
    /** 0..1, the sound's level before its bus. */
    volume?: number;
    playbackRate?: number;
    /** The mixer bus its sound plays on. Default SFX. */
    bus?: string;
    /** Heard from where the node is, falling off with distance (else the same everywhere). Default off. */
    spatial?: boolean;
    distanceModel?: DistanceModel;
    refDistance?: number;
    maxDistance?: number;
    rolloffFactor?: number;
    /** Where it shows its picture on its parent. Default nowhere. */
    showIn?: VideoShowIn;
    /** Pause while nothing draws its picture (and its sound with it), resuming when it is seen again. */
    pauseWhenUnseen?: boolean;
    /** Show the video's captions while it plays (when the player has captions on). Default on. */
    captions?: boolean;
}

/** What {@link VideoNode.play} is given: where in the video to start. */
export interface VideoPlayOptions {
    /** Seconds into the video. Default: where it is (the start, when it ended or never played). */
    offset?: number;
}

/** A video's picture, and the nodes in the scenes that play it: the last of them writes it. */
interface Picture {
    texture: Texture;
    textureId: string;
    holders: VideoNode[];
}

/** Every video's picture in use, by video asset id. */
const pictures = new Map<string, Picture>();

export class VideoNode extends Node implements LiveTextureSource {
    private _videoId: string | null;
    private _playOnStart: boolean;
    private _spatialOn: boolean;
    private _spatial: SpatialSettings;
    private _showIn: VideoShowIn;
    private _pauseWhenUnseen: boolean;
    private readonly _playback: VideoPlayback;

    private _picture: Picture | null = null;
    /** A new frame is decoded that the texture does not have yet. */
    private _newFrame = false;
    private _uploaded = false;
    private _shownOn: { parent: Node; slots: BoundTextureSlots } | null = null;
    private _auditioning = false;
    private _unloadQueued = false;
    private _frame = 0;
    /** Takes its per-frame work off the scene (Scene.addLateUpdate), while it is in one. */
    private _offFrame: (() => void) | null = null;

    constructor(name: string, options: VideoNodeOptions = {}, id: string = uuidv4()) {
        super(name, 'video', id);
        this._videoId = typeof options.videoId === 'string' && options.videoId ? options.videoId : null;
        this._playOnStart = options.playOnStart !== false;
        this._spatialOn = options.spatial === true;
        this._spatial = parseSpatialSettings({
            distanceModel: options.distanceModel ?? DEFAULT_SPATIAL_SETTINGS.distanceModel,
            refDistance: options.refDistance ?? DEFAULT_SPATIAL_SETTINGS.refDistance,
            maxDistance: options.maxDistance ?? DEFAULT_SPATIAL_SETTINGS.maxDistance,
            rolloffFactor: options.rolloffFactor ?? DEFAULT_SPATIAL_SETTINGS.rolloffFactor,
        });
        this._showIn = VIDEO_SHOW_IN.includes(options.showIn as VideoShowIn) ? options.showIn as VideoShowIn : 'none';
        this._pauseWhenUnseen = options.pauseWhenUnseen === true;
        const node = this;
        const host: PlaybackHost = {
            get label() { return `Video "${node.name}"`; },
            held: gamePaused => node._held(gamePaused),
            onFrame: () => { node._newFrame = true; },
            onElement: el => node._onElement(el),
        };
        this._playback = new VideoPlayback(host, {
            loop: options.loop !== false,
            muted: options.muted === true,
            volume: clamp01(finiteOr(options.volume, 1)),
            rate: clamp(finiteOr(options.playbackRate, 1), MIN_VIDEO_RATE, MAX_VIDEO_RATE),
            bus: typeof options.bus === 'string' && options.bus ? options.bus : 'sfx',
            spatial: this._spatialOn ? this._spatial : null,
            captions: options.captions !== false,
        });
    }

    // -----------------------------------------------------------------------------------------------
    // Lifecycle
    // -----------------------------------------------------------------------------------------------

    public override get scene() { return super.scene; }
    public override set scene(scene: Scene | null) {
        const was = super.scene;
        super.scene = scene;
        if (scene !== was) {
            this._offFrame?.();
            // Every frame, rendered or not (a scene with no camera, a hidden viewport): its pause, captions and sound.
            this._offFrame = scene ? scene.addLateUpdate(() => this._tick()) : null;
        }
        if (scene && !was) {
            this._unloadQueued = false;
            this._load();
        } else if (!scene && was && !this._unloadQueued) {
            // Moved from one parent to another, it leaves and comes back in the same task: it keeps its element.
            this._unloadQueued = true;
            queueMicrotask(() => {
                if (!this._unloadQueued) return;
                this._unloadQueued = false;
                if (!this.scene) this._unload();
            });
        }
    }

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
     * Play from `offset` seconds, else from where it is (the start, when it ended). Studio's authoring scene keeps
     * videos still while you build, as it keeps sounds quiet: there, only {@link audition} plays one.
     */
    public play(options: VideoPlayOptions = {}): void {
        if (this._scene?.soundsEnabled === false && !this._auditioning) return;
        this._takePicture();
        this._playback.play(options.offset);
    }

    /** Play it where the authoring scene keeps it still: the card's Preview. */
    public audition(options: VideoPlayOptions = {}): void {
        this._auditioning = true;
        this.play(options);
    }

    /** Stop and go back to the start. */
    public stop(): void {
        this._auditioning = false;
        this._playback.stop();
    }

    /** Stop where it is ({@link resume} or {@link play} goes on from there). */
    public pause(): void { this._playback.pause(); }

    /** Go on from where it was paused. */
    public resume(): void {
        if (!this._playback.ended) this.play();
    }

    /** Move to `seconds` into the video, playing or not. */
    public seek(seconds: number): void { this._playback.seek(seconds); }

    /** Seconds into the video now. */
    public get playhead(): number { return this._playback.playhead; }

    /** Its length in seconds: 0 until loaded. */
    public get duration(): number { return this._playback.duration; }

    /** Playing, or meaning to be (started and waiting for its file, or held by the application's pause). */
    public get isPlaying(): boolean { return this._playback.isPlaying; }

    /** Its file is loaded far enough to show a frame. */
    public get ready(): boolean { return this._playback.ready; }

    /** The picture's size in pixels ([0, 0] until loaded). */
    public get videoSize(): [number, number] {
        const el = this._playback.element;
        return el ? [el.videoWidth, el.videoHeight] : [0, 0];
    }

    /** The texture id its picture is shown under (what a material slot names), or null with no video set. */
    public get textureId(): string | null { return this._videoId ? videoTextureId(this._videoId) : null; }

    /** Call `fn` each time it plays to its end (not when it loops). Returns the unsubscribe. */
    public onEnded(fn: () => void): () => void { return this._playback.onEnded(fn); }

    /** Runtime only: a multiplier on {@link volume} (what a sequence fades). */
    public get gain(): number { return this._playback.gain; }
    public set gain(value: number) { this._playback.gain = value; }

    // -----------------------------------------------------------------------------------------------
    // Settings
    // -----------------------------------------------------------------------------------------------

    public get videoId(): string | null { return this._videoId; }
    public set videoId(value: string | null) {
        const id = typeof value === 'string' && value ? value : null;
        if (id === this._videoId) return;
        const prev = this._videoId;
        this._releasePicture();
        this._clearShown();
        this._uploaded = false;
        this._videoId = id;
        if (this._scene) this._load();
        this._notifyChange('component', 'videoId', prev, id);
    }

    public get playOnStart(): boolean { return this._playOnStart; }
    public set playOnStart(value: boolean) {
        const prev = this._playOnStart;
        this._playOnStart = value === true;
        this._notifyChange('component', 'playOnStart', prev, this._playOnStart);
    }

    public get loop(): boolean { return this._playback.settings.loop; }
    public set loop(value: boolean) { this._setPlayback('loop', value === true); }

    public get muted(): boolean { return this._playback.settings.muted; }
    public set muted(value: boolean) { this._setPlayback('muted', value === true); }

    /** 0..1, the sound's level before its bus. */
    public get volume(): number { return this._playback.settings.volume; }
    public set volume(value: number) { this._setPlayback('volume', clamp01(finiteOr(value, 1))); }

    public get playbackRate(): number { return this._playback.settings.rate; }
    public set playbackRate(value: number) {
        this._setPlayback('rate', clamp(finiteOr(value, 1), MIN_VIDEO_RATE, MAX_VIDEO_RATE), 'playbackRate');
    }

    /** The mixer bus its sound plays on. */
    public get bus(): string { return this._playback.settings.bus; }
    public set bus(value: string) { this._setPlayback('bus', typeof value === 'string' && value ? value : 'sfx'); }

    /** Heard from where the node is, falling off with distance (else the same everywhere). */
    public get spatial(): boolean { return this._spatialOn; }
    public set spatial(value: boolean) {
        const prev = this._spatialOn;
        this._spatialOn = value === true;
        this._playback.set({ spatial: this._spatialOn ? this._spatial : null });
        this._notifyChange('component', 'spatial', prev, this._spatialOn);
    }

    public get distanceModel(): DistanceModel { return this._spatial.distanceModel; }
    public set distanceModel(value: DistanceModel) { this._setSpatial({ ...this._spatial, distanceModel: value }, 'distanceModel'); }
    public get refDistance(): number { return this._spatial.refDistance; }
    public set refDistance(value: number) { this._setSpatial({ ...this._spatial, refDistance: value }, 'refDistance'); }
    public get maxDistance(): number { return this._spatial.maxDistance; }
    public set maxDistance(value: number) { this._setSpatial({ ...this._spatial, maxDistance: value }, 'maxDistance'); }
    public get rolloffFactor(): number { return this._spatial.rolloffFactor; }
    public set rolloffFactor(value: number) { this._setSpatial({ ...this._spatial, rolloffFactor: value }, 'rolloffFactor'); }

    /** Where it shows its picture on its parent: nowhere, its material's emission, or its base colour. */
    public get showIn(): VideoShowIn { return this._showIn; }
    public set showIn(value: VideoShowIn) {
        const prev = this._showIn;
        this._showIn = VIDEO_SHOW_IN.includes(value) ? value : 'none';
        this._syncShown();
        this._notifyChange('component', 'showIn', prev, this._showIn);
    }

    /** Pause while nothing draws its picture, resuming when it is seen again. */
    public get pauseWhenUnseen(): boolean { return this._pauseWhenUnseen; }
    public set pauseWhenUnseen(value: boolean) {
        const prev = this._pauseWhenUnseen;
        this._pauseWhenUnseen = value === true;
        this._notifyChange('component', 'pauseWhenUnseen', prev, this._pauseWhenUnseen);
    }

    /** Show the video's captions while it plays. */
    public get captions(): boolean { return this._playback.settings.captions; }
    public set captions(value: boolean) { this._setPlayback('captions', value === true); }

    // -----------------------------------------------------------------------------------------------
    // The frame's work (TextureManager's live sources: once a frame, before it is drawn)
    // -----------------------------------------------------------------------------------------------

    /** Once a frame, after every script: hold or release it with the application's pause, place its sound, caption it. */
    private _tick(): void {
        if (!this._playback.element) return;
        this._playback.tick();
        if (this._spatialOn) {
            const p = this.worldPosition;
            this._playback.setPosition(p[0], p[1], p[2]);
        }
    }

    /** @internal The renderer's pump, before the frame is drawn: show the picture on the parent, and write its new frame. */
    public pump(frame: number): void {
        const el = this._playback.element;
        if (!el) return;
        this._frame = frame;
        this._syncShown();
        const picture = this._picture;
        if (!picture || picture.holders[picture.holders.length - 1] !== this) return;
        if (!this._newFrame || el.readyState < 2 || !el.videoWidth || !el.videoHeight) return;
        // Written only while something draws it, and always the first frame, so a screen has its picture when it
        // comes into view.
        if (this._uploaded && picture.texture.lastDrawn < frame - SEEN_FRAMES) return;
        try {
            picture.texture.uploadSource(el, el.videoWidth, el.videoHeight);
        } catch (e) {
            // A video from another origin without CORS cannot be read: it plays, but its picture stays black.
            if (!this._uploaded) Logger.warn(`Video "${this.name}": its picture cannot be shown (${(e as Error)?.message ?? e})`, 'Video');
        }
        this._uploaded = true;
        this._newFrame = false;
    }

    // -----------------------------------------------------------------------------------------------
    // Saving
    // -----------------------------------------------------------------------------------------------

    protected _serializePayload(): any {
        const s = this._spatial;
        const d = DEFAULT_SPATIAL_SETTINGS;
        const p = this._playback.settings;
        return {
            video: {
                videoId: this._videoId,
                ...(this._playOnStart ? {} : { playOnStart: false }),
                ...(p.loop ? {} : { loop: false }),
                ...(p.muted ? { muted: true } : {}),
                ...(p.volume !== 1 ? { volume: p.volume } : {}),
                ...(p.rate !== 1 ? { playbackRate: p.rate } : {}),
                ...(p.bus !== 'sfx' ? { bus: p.bus } : {}),
                ...(this._spatialOn ? { spatial: true } : {}),
                ...(s.distanceModel !== d.distanceModel ? { distanceModel: s.distanceModel } : {}),
                ...(s.refDistance !== d.refDistance ? { refDistance: s.refDistance } : {}),
                ...(s.maxDistance !== d.maxDistance ? { maxDistance: s.maxDistance } : {}),
                ...(s.rolloffFactor !== d.rolloffFactor ? { rolloffFactor: s.rolloffFactor } : {}),
                ...(this._showIn !== 'none' ? { showIn: this._showIn } : {}),
                ...(this._pauseWhenUnseen ? { pauseWhenUnseen: true } : {}),
                ...(p.captions ? {} : { captions: false }),
            },
        };
    }

    public static parse(parent: Node, json: any): void {
        const node = new VideoNode(json.name, json.video ?? {}, json.id);
        // finishParse ATTACHES the node. Never call parent.addChild after it — see tests/nodeParse.test.ts.
        Node.finishParse(node, parent, json);
    }

    // -----------------------------------------------------------------------------------------------
    // Internals
    // -----------------------------------------------------------------------------------------------

    private _setPlayback<K extends 'loop' | 'muted' | 'volume' | 'rate' | 'bus' | 'captions'>(
        field: K, value: VideoPlayback['settings'][K], key: string = field,
    ): void {
        const prev = this._playback.settings[field];
        if (prev === value) return;
        this._playback.set({ [field]: value });
        this._notifyChange('component', key, prev, value);
    }

    private _setSpatial(next: SpatialSettings, key: keyof SpatialSettings): void {
        const prev = this._spatial[key];
        this._spatial = parseSpatialSettings(next);
        if (this._spatialOn) this._playback.set({ spatial: this._spatial });
        this._notifyChange('component', key, prev, this._spatial[key]);
    }

    /** Held still: with the application's pause (by its process mode), or unseen when asked to be. */
    private _held(gamePaused: boolean): boolean {
        const paused = gamePaused && !this._auditioning;
        const mode = this.effectiveProcessMode;
        if (mode === 'disabled' || (mode === 'pausable' && paused) || (mode === 'whenPaused' && !paused)) return true;
        const picture = this._picture;
        return this._pauseWhenUnseen && this._uploaded && !!picture && picture.texture.lastDrawn < this._frame - UNSEEN_PAUSE_FRAMES;
    }

    private _load(): void {
        if (!this._videoId || CleoEngine.instance?.headless) return;
        void this._playback.open(this._videoId);
    }

    private _unload(): void {
        this._playback.close();
        this._clearShown();
        this._releasePicture();
        this._uploaded = false;
    }

    private _onElement(el: HTMLVideoElement | null): void {
        if (!el) { TextureManager.Instance.removeLiveSource(this); return; }
        TextureManager.Instance.addLiveSource(this);
        this._takePicture();
        this._syncShown();
    }

    /** Hold the video's picture (made by the first node of it to), and write it from now on. */
    private _takePicture(): void {
        const id = this._videoId;
        if (!id || !this._playback.element) return;
        let picture = this._picture;
        if (!picture) {
            picture = pictures.get(id) ?? null;
            if (!picture) {
                const texture = new Texture({ mipMap: false, wrapping: 'clamp' });
                // Black until the first frame: a screen that is off, not the white of a missing texture.
                texture.createFromPixels(new Uint8ClampedArray([0, 0, 0, 255]), 1, 1);
                const textureId = TextureManager.Instance.addTexture(texture, videoTextureId(id));
                picture = { texture, textureId, holders: [] };
                pictures.set(id, picture);
            }
            this._picture = picture;
        }
        const at = picture.holders.indexOf(this);
        if (at >= 0) picture.holders.splice(at, 1);
        picture.holders.push(this);
        this._newFrame = true;
    }

    private _releasePicture(): void {
        const picture = this._picture;
        const id = this._videoId;
        this._picture = null;
        if (!picture || !id) return;
        const at = picture.holders.indexOf(this);
        if (at >= 0) picture.holders.splice(at, 1);
        const next = picture.holders[picture.holders.length - 1];
        if (next) { next._newFrame = true; return; }
        pictures.delete(id);
        TextureManager.Instance.removeTexture(picture.textureId);
        picture.texture.delete();
    }

    /** Show the picture in the parent's material slot, following the node to a new parent. */
    private _syncShown(): void {
        const parent = this.parent;
        const slots = this._showIn !== 'none' && this._picture ? slotsOf(parent) : null;
        if (this._shownOn && (this._shownOn.parent !== parent || !slots)) this._clearShown();
        if (!slots || !parent || !this._videoId) return;
        const slot = SLOT_OF[this._showIn as Exclude<VideoShowIn, 'none'>];
        const id = videoTextureId(this._videoId);
        const shown = slots.shown;
        if (this._shownOn && shown?.slot === slot && shown.id === id) return;
        slots.show(slot, undefined, id, false);
        this._shownOn = { parent, slots };
    }

    private _clearShown(): void {
        this._shownOn?.slots.clear();
        this._shownOn = null;
    }
}

/** The texture slots of `parent`'s materials a Video can show its picture in: a Model's or a Decal's. */
function slotsOf(parent: Node | null): BoundTextureSlots | null {
    return (parent as { boundTextureSlots?: BoundTextureSlots } | null)?.boundTextureSlots ?? null;
}
