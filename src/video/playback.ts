// One video playing: a `<video>` element over the URL its asset resolves to (core/assets/videoSources.ts), its sound
// through the mixer (audio/mediaAudio.ts), its captions to the player's (audio/captions.ts), held still while the
// application is paused. What the Video node, the UI Video node and a cutscene share; each adds where the picture
// goes (a texture, a box on the page, the whole window).
//
// The element is never attached to the page by this class: a host that shows it as an element (UI Video, a cutscene)
// puts it where it wants it, and the Video node reads its frames into a texture.

import { cueAt, resolveVideoSource, type VideoCue } from '../core/assets/videoSources';
import { MediaAudio } from '../audio/mediaAudio';
import { AudioManager } from '../audio/audioManager';
import { captionStore } from '../audio/captions';
import type { SpatialSettings } from '../audio/soundSettings';
import { clamp, clamp01, finiteOr } from '../core/math';
import { Logger } from '../core/logger';

/** The slowest and the fastest a video plays (what browsers accept). */
export const MIN_VIDEO_RATE = 0.0625;
export const MAX_VIDEO_RATE = 16;

/** What a playback asks of whatever shows it. */
export interface PlaybackHost {
    /** For messages: "Video "tv"". */
    readonly label: string;
    /**
     * Whether it is held still now: the application paused (and the host pauses with it), or Studio's authoring scene,
     * which keeps videos still as it keeps sounds quiet. `gamePaused` is the application's pause, as the mixer saw it.
     */
    held(gamePaused: boolean): boolean;
    /** Something new to show: a frame decoded, a seek landed. */
    onFrame?(): void;
    /** The element changed (opened, or let go: null). */
    onElement?(element: HTMLVideoElement | null): void;
    /** It cannot be played: its file is not one the browser plays, or it could not be read. */
    onFailed?(message: string): void;
}

/** What a playback starts with; each can be changed after. */
export interface PlaybackSettings {
    loop: boolean;
    muted: boolean;
    /** 0..1 */
    volume: number;
    rate: number;
    bus: string;
    /** Heard from a place in the world, with this falloff (null: the same everywhere). */
    spatial: SpatialSettings | null;
    captions: boolean;
}

export class VideoPlayback {
    private _element: HTMLVideoElement | null = null;
    private _audio: MediaAudio | null = null;
    private _captions: readonly VideoCue[] | undefined;
    /** Where else it plays from, while it has not been tried (ResolvedVideo.fallback). */
    private _fallback: (() => Promise<string | null>) | null = null;
    private _videoId: string | null = null;
    /** Which open is current: one that resolves after a newer one, or after a close, is dropped. */
    private _open = 0;
    private _opening: Promise<boolean> | null = null;
    private _wantPlaying = false;
    private _pendingOffset: number | null = null;
    private _held = false;
    private _awaitingGesture = false;
    private _caption: { cue: VideoCue; id: number } | null = null;
    private _gain = 1;
    private _settings: PlaybackSettings;
    private readonly _ended = new Set<() => void>();

    constructor(private readonly _host: PlaybackHost, settings: PlaybackSettings) {
        this._settings = { ...settings };
    }

    /** The element playing it (null before it opens, after it closes, and in a host with no page). */
    public get element(): HTMLVideoElement | null { return this._element; }

    /** The video asset open, or opening. */
    public get videoId(): string | null { return this._videoId; }

    /**
     * Open video asset `videoId` (null: close). Resolves true once its element exists, false when there is none to open
     * (no page, an asset this application does not have) or another open replaced this one.
     */
    public open(videoId: string | null): Promise<boolean> {
        if (videoId === this._videoId) return this._opening ?? Promise.resolve(!!this._element);
        const playing = this._wantPlaying;
        this.close();
        this._wantPlaying = playing && !!videoId;
        this._videoId = videoId;
        if (!videoId || typeof document === 'undefined') return Promise.resolve(false);
        const open = ++this._open;
        const opening = this._opening = resolveVideoSource(videoId).then(source => {
            if (open !== this._open) return false;
            this._opening = null;
            if (!source) {
                Logger.warn(`${this._host.label}: video ${videoId} is not in this application`, 'Video');
                return false;
            }
            this._fallback = source.fallback ?? null;
            this._attach(source.url, source.captions);
            return true;
        });
        return opening;
    }

    /** Let go of the element and its sound. Play state is forgotten. */
    public close(): void {
        this._open++;
        this._opening = null;
        this._fallback = null;
        this._videoId = null;
        this._wantPlaying = false;
        this._held = false;
        this._pendingOffset = null;
        this._dropCaption();
        const el = this._element;
        this._element = null;
        if (el) {
            el.pause();
            el.removeAttribute('src');
            el.load();
            this._host.onElement?.(null);
        }
        this._audio?.disconnect();
        this._audio = null;
    }

    // -----------------------------------------------------------------------------------------------
    // Playback
    // -----------------------------------------------------------------------------------------------

    /** Play from `offset` seconds, else from where it is (the start, once it ended). */
    public play(offset?: number): void {
        this._wantPlaying = true;
        if (typeof offset === 'number' && Number.isFinite(offset)) this._pendingOffset = Math.max(0, offset);
        else if (this._element?.ended) this._pendingOffset = 0;
        this._apply();
    }

    /** Stop where it is. */
    public pause(): void {
        this._wantPlaying = false;
        this._element?.pause();
        this._dropCaption();
    }

    /** Stop and go back to the start. */
    public stop(): void {
        this._wantPlaying = false;
        this._pendingOffset = null;
        const el = this._element;
        if (el) { el.pause(); if (el.readyState > 0) el.currentTime = 0; }
        this._dropCaption();
        this._host.onFrame?.();
    }

    public seek(seconds: number): void {
        if (!Number.isFinite(seconds)) return;
        const t = Math.max(0, seconds);
        const el = this._element;
        if (el && el.readyState > 0) { el.currentTime = Math.min(t, this.duration || t); this._pendingOffset = null; }
        else this._pendingOffset = t;
        this._host.onFrame?.();
    }

    /** Seconds into the video now (where it will start, until it can). */
    public get playhead(): number {
        if (this._pendingOffset !== null) return this._pendingOffset;
        return this._element?.currentTime ?? 0;
    }

    /** Its length in seconds: 0 until loaded, Infinity for a live stream. */
    public get duration(): number {
        const d = this._element?.duration;
        return typeof d === 'number' && !Number.isNaN(d) ? d : 0;
    }

    /** Playing, or meaning to be (started and waiting for its file, or held by the application's pause). */
    public get isPlaying(): boolean { return this._wantPlaying; }

    /** It has reached its end (and does not loop). */
    public get ended(): boolean { return !!this._element?.ended; }

    /** Its file is loaded far enough to show a frame. */
    public get ready(): boolean { return (this._element?.readyState ?? 0) >= 2; }

    /** Call `fn` each time it plays to its end (not when it loops). Returns the unsubscribe. */
    public onEnded(fn: () => void): () => void {
        this._ended.add(fn);
        return () => { this._ended.delete(fn); };
    }

    // -----------------------------------------------------------------------------------------------
    // Settings
    // -----------------------------------------------------------------------------------------------

    public get settings(): Readonly<PlaybackSettings> { return this._settings; }

    /** Change some of its settings: each takes effect at once. */
    public set(changes: Partial<PlaybackSettings>): void {
        const s = this._settings = { ...this._settings, ...changes };
        s.volume = clamp01(finiteOr(s.volume, 1));
        s.rate = clamp(finiteOr(s.rate, 1), MIN_VIDEO_RATE, MAX_VIDEO_RATE);
        const el = this._element;
        if (el) {
            el.loop = s.loop;
            el.playbackRate = s.rate;
            el.defaultPlaybackRate = s.rate;
        }
        if ('bus' in changes || 'spatial' in changes) this._route();
        this._applyVolume();
        this._applyMuted();
        if (!s.captions) this._dropCaption();
    }

    /** Runtime only: a multiplier on the volume (what a sequence fades). */
    public get gain(): number { return this._gain; }
    public set gain(value: number) {
        this._gain = clamp01(finiteOr(value, 1));
        this._applyVolume();
    }

    /** Where a spatial video's sound comes from (world space). */
    public setPosition(x: number, y: number, z: number): void {
        this._audio?.setPosition(x, y, z);
    }

    /** Once a frame: hold or release it with the application's pause, and show the caption of where it is. */
    public tick(): void {
        if (!this._element) return;
        const held = this._wantPlaying && this._host.held(AudioManager.Instance.gamePaused);
        if (held !== this._held) {
            this._held = held;
            this._apply();
        }
        this._syncCaption();
    }

    // -----------------------------------------------------------------------------------------------
    // Internals
    // -----------------------------------------------------------------------------------------------

    private _attach(url: string, captions: readonly VideoCue[] | undefined): void {
        const s = this._settings;
        const el = document.createElement('video');
        el.playsInline = true;
        el.preload = 'auto';
        el.crossOrigin = 'anonymous';
        el.loop = s.loop;
        el.playbackRate = s.rate;
        el.defaultPlaybackRate = s.rate;
        this._element = el;
        this._captions = captions;
        this._audio = MediaAudio.of(el);
        this._route();
        this._applyMuted();
        const frame = () => { if (el === this._element) this._host.onFrame?.(); };
        el.addEventListener('loadeddata', frame);
        el.addEventListener('seeked', frame);
        el.addEventListener('loadedmetadata', () => {
            if (el !== this._element) return;
            el.playbackRate = this._settings.rate;
            this._apply();
        });
        el.addEventListener('ended', () => {
            if (el !== this._element || el.loop) return;
            this._wantPlaying = false;
            this._dropCaption();
            for (const fn of [...this._ended]) fn();
        });
        el.addEventListener('error', () => {
            if (el !== this._element) return;
            // Its URL failed: once, play it from where the host says it can be played from instead, from where it was.
            const fallback = this._fallback;
            this._fallback = null;
            if (fallback) {
                const at = el.currentTime;
                const open = this._open;
                void fallback().then(url => {
                    if (!url || open !== this._open || el !== this._element) return;
                    if (at > 0 && this._pendingOffset === null) this._pendingOffset = at;
                    el.src = url;
                    this._apply();
                });
                return;
            }
            const message = `${this._host.label} cannot be played: ${el.error?.message || 'its file is not a video this browser plays'}`;
            Logger.warn(message, 'Video');
            this._host.onFailed?.(message);
        });
        // A new frame from the decoder: one upload a frame, however many surfaces and views show it. Without the
        // callback (an old browser), each time and play event stands in.
        if (typeof el.requestVideoFrameCallback === 'function') {
            const next = () => {
                if (el !== this._element) return;
                this._host.onFrame?.();
                el.requestVideoFrameCallback(next);
            };
            el.requestVideoFrameCallback(next);
        } else {
            el.addEventListener('timeupdate', frame);
            el.addEventListener('playing', frame);
        }
        el.src = url;
        this._host.onElement?.(el);
        this._apply();
    }

    /** Make the element do what it should: play or not, from where. */
    private _apply(): void {
        const el = this._element;
        if (!el) return;
        if (this._pendingOffset !== null && el.readyState > 0) {
            el.currentTime = Math.min(this._pendingOffset, el.duration || this._pendingOffset);
            this._pendingOffset = null;
        }
        if (!this._wantPlaying || this._held) {
            if (!el.paused) el.pause();
            this._dropCaption();
            return;
        }
        if (!el.paused) return;
        el.play().catch((e: unknown) => {
            if (el !== this._element || (e as DOMException)?.name !== 'NotAllowedError' || el.muted) return;
            // The browser starts nothing with sound before the page is used: it starts silent, and gets its sound at
            // the first click or key.
            this._awaitingGesture = true;
            el.muted = true;
            el.play().catch(() => {});
            const unmute = () => {
                window.removeEventListener('pointerdown', unmute, true);
                window.removeEventListener('keydown', unmute, true);
                this._awaitingGesture = false;
                this._applyMuted();
            };
            window.addEventListener('pointerdown', unmute, true);
            window.addEventListener('keydown', unmute, true);
        });
    }

    private _route(): void {
        this._audio?.route(this._settings.bus, this._settings.spatial);
        this._applyVolume();
    }

    private _applyVolume(): void {
        if (this._audio) this._audio.volume = this._settings.volume * this._gain;
    }

    private _applyMuted(): void {
        const el = this._element;
        if (el && !this._awaitingGesture) el.muted = this._settings.muted;
    }

    /** The caption of where it is, while it plays (the player's caption settings decide whether it is seen). */
    private _syncCaption(): void {
        const el = this._element;
        const cue = this._settings.captions && this._wantPlaying && !this._held && el && !el.paused
            ? cueAt(this._captions, el.currentTime) : null;
        if (cue === (this._caption?.cue ?? null)) return;
        this._dropCaption();
        if (!cue) return;
        this._caption = { cue, id: captionStore.show(cue.text, { kind: 'dialogue', ...(cue.speaker ? { speaker: cue.speaker } : {}) }) };
    }

    private _dropCaption(): void {
        if (this._caption) captionStore.remove(this._caption.id);
        this._caption = null;
    }
}
