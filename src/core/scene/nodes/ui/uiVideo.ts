import { UINode } from "./uiNode";
import type { Node } from "../node";
import type { Scene } from "../../scene";
import { CleoEngine } from "../../../engine";
import { VideoPlayback, MIN_VIDEO_RATE, MAX_VIDEO_RATE } from "../../../../video/playback";
import { clamp, clamp01, finiteOr } from "../../../math";

/** How a UI Video's picture fills its box: whole and letterboxed, filling it and cropped, or stretched to it. */
export type UIVideoFit = 'contain' | 'cover' | 'fill';

export const UI_VIDEO_FITS: readonly UIVideoFit[] = ['contain', 'cover', 'fill'];

/**
 * UI Video (the `video` feature): a video asset playing in a box of the UI, a menu's background or a tutorial clip
 * in a HUD. The page shows it as a `<video>` element in the box (the UI layer puts this node's {@link element} there),
 * so the browser decodes and draws it with the rest of the UI: no upload to the GPU, and in a world panel laid flat
 * it turns with the panel. Its sound goes through the mixer on its bus (UI by default), and its captions to the
 * player's.
 *
 * It plays like a Video node (play, pause, stop, seek, playhead and the rest), pauses with the application unless its
 * process mode keeps it running (a menu's background, set to Always), and Studio's authoring scene shows its first
 * frame without playing it.
 */
export class UIVideoNode extends UINode {
    private _videoId: string | null = null;
    private _fit: UIVideoFit = 'cover';
    private _playOnStart = true;
    private readonly _playback: VideoPlayback;
    private _auditioning = false;
    private _unloadQueued = false;
    /** Takes its per-frame work off the scene, while it is in one. */
    private _offFrame: (() => void) | null = null;

    constructor(name: string = 'video', id?: string) {
        super(name, 'uiVideo', id);
        this._offsetMax = [320, 180];
        const node = this;
        this._playback = new VideoPlayback({
            get label() { return `UI Video "${node.name}"`; },
            held: gamePaused => node._heldNow(gamePaused),
            onElement: el => node._onElement(el),
        }, { loop: true, muted: false, volume: 1, rate: 1, bus: 'ui', spatial: null, captions: true });
    }

    // --- Lifecycle ---

    public override get scene() { return super.scene; }
    public override set scene(scene: Scene | null) {
        const was = super.scene;
        super.scene = scene;
        if (scene !== was) {
            this._offFrame?.();
            // Every frame, rendered or not: its pause and its captions.
            this._offFrame = scene ? scene.addLateUpdate(() => this._playback.tick()) : null;
        }
        if (scene && !was) {
            this._unloadQueued = false;
            this._load();
        } else if (!scene && was && !this._unloadQueued) {
            this._unloadQueued = true;
            queueMicrotask(() => {
                if (!this._unloadQueued) return;
                this._unloadQueued = false;
                if (!this.scene) this._playback.close();
            });
        }
    }

    public onStart(): void {
        if (this._playOnStart) this.play();
    }

    public onDespawn(): void {
        this.stop();
    }

    // --- Playback ---

    /** Play from `offset` seconds, else from where it is. Studio's authoring scene keeps it still ({@link audition}). */
    public play(options: { offset?: number } = {}): void {
        if (this._scene?.soundsEnabled === false && !this._auditioning) return;
        this._playback.play(options.offset);
    }

    /** Play it where the authoring scene keeps it still. */
    public audition(options: { offset?: number } = {}): void {
        this._auditioning = true;
        this.play(options);
    }

    public stop(): void { this._auditioning = false; this._playback.stop(); }
    public pause(): void { this._playback.pause(); }
    public resume(): void { if (!this._playback.ended) this.play(); }
    public seek(seconds: number): void { this._playback.seek(seconds); }
    public get playhead(): number { return this._playback.playhead; }
    public get duration(): number { return this._playback.duration; }
    public get isPlaying(): boolean { return this._playback.isPlaying; }
    public get ready(): boolean { return this._playback.ready; }
    /** Call `fn` each time it plays to its end (not when it loops). Returns the unsubscribe. */
    public onEnded(fn: () => void): () => void { return this._playback.onEnded(fn); }
    /** Runtime only: a multiplier on {@link volume}. */
    public get gain(): number { return this._playback.gain; }
    public set gain(v: number) { this._playback.gain = v; }

    /** The `<video>` playing it, which the UI layer shows in this node's box (null until it loads). */
    public get element(): HTMLVideoElement | null { return this._playback.element; }

    // --- Settings ---

    public get videoId(): string | null { return this._videoId; }
    public set videoId(v: string | null) {
        const id = typeof v === 'string' && v ? v : null;
        if (id === this._videoId) return;
        const p = this._videoId;
        this._videoId = id;
        if (this._scene) this._load();
        this._touch();
        this._notifyChange('component', 'videoId', p, id);
    }

    public get fit(): UIVideoFit { return this._fit; }
    public set fit(v: UIVideoFit) {
        const p = this._fit;
        this._fit = UI_VIDEO_FITS.includes(v) ? v : 'cover';
        this._touch();
        this._notifyChange('component', 'fit', p, this._fit);
    }

    public get playOnStart(): boolean { return this._playOnStart; }
    public set playOnStart(v: boolean) { const p = this._playOnStart; this._playOnStart = v === true; this._notifyChange('component', 'playOnStart', p, this._playOnStart); }

    public get loop(): boolean { return this._playback.settings.loop; }
    public set loop(v: boolean) { this._setPlayback('loop', v === true); }
    public get muted(): boolean { return this._playback.settings.muted; }
    public set muted(v: boolean) { this._setPlayback('muted', v === true); }
    /** 0..1, the sound's level before its bus. */
    public get volume(): number { return this._playback.settings.volume; }
    public set volume(v: number) { this._setPlayback('volume', clamp01(finiteOr(v, 1))); }
    public get playbackRate(): number { return this._playback.settings.rate; }
    public set playbackRate(v: number) { this._setPlayback('rate', clamp(finiteOr(v, 1), MIN_VIDEO_RATE, MAX_VIDEO_RATE), 'playbackRate'); }
    /** The mixer bus its sound plays on. */
    public get bus(): string { return this._playback.settings.bus; }
    public set bus(v: string) { this._setPlayback('bus', typeof v === 'string' && v ? v : 'ui'); }
    /** Show the video's captions while it plays. */
    public get captions(): boolean { return this._playback.settings.captions; }
    public set captions(v: boolean) { this._setPlayback('captions', v === true); }

    // --- Saving ---

    /** @internal */
    protected _serializeUIPayload(): any {
        const s = this._playback.settings;
        return {
            videoId: this._videoId,
            ...(this._fit !== 'cover' ? { fit: this._fit } : {}),
            ...(this._playOnStart ? {} : { playOnStart: false }),
            ...(s.loop ? {} : { loop: false }),
            ...(s.muted ? { muted: true } : {}),
            ...(s.volume !== 1 ? { volume: s.volume } : {}),
            ...(s.rate !== 1 ? { playbackRate: s.rate } : {}),
            ...(s.bus !== 'ui' ? { bus: s.bus } : {}),
            ...(s.captions ? {} : { captions: false }),
        };
    }

    /** @internal */
    protected _parsePayload(ui: any): void {
        this._videoId = typeof ui.videoId === 'string' && ui.videoId ? ui.videoId : null;
        if (UI_VIDEO_FITS.includes(ui.fit)) this._fit = ui.fit;
        this._playOnStart = ui.playOnStart !== false;
        this._playback.set({
            loop: ui.loop !== false,
            muted: ui.muted === true,
            volume: clamp01(finiteOr(ui.volume, 1)),
            rate: clamp(finiteOr(ui.playbackRate, 1), MIN_VIDEO_RATE, MAX_VIDEO_RATE),
            bus: typeof ui.bus === 'string' && ui.bus ? ui.bus : 'ui',
            captions: ui.captions !== false,
        });
    }

    public static parse(parent: Node, json: any): void {
        UINode._parseUI(new UIVideoNode(json.name, json.id), parent, json);
    }

    // --- Internals ---

    private _setPlayback<K extends 'loop' | 'muted' | 'volume' | 'rate' | 'bus' | 'captions'>(
        field: K, value: VideoPlayback['settings'][K], key: string = field,
    ): void {
        const p = this._playback.settings[field];
        if (p === value) return;
        this._playback.set({ [field]: value });
        this._notifyChange('component', key, p, value);
    }

    private _heldNow(gamePaused: boolean): boolean {
        const paused = gamePaused && !this._auditioning;
        const mode = this.effectiveProcessMode;
        return mode === 'disabled' || (mode === 'pausable' && paused) || (mode === 'whenPaused' && !paused);
    }

    private _load(): void {
        if (CleoEngine.instance?.headless) return;
        void this._playback.open(this._videoId);
    }

    private _onElement(_el: HTMLVideoElement | null): void {
        // The UI layer puts the new element in the box at its next sync.
        this._touch();
    }
}
