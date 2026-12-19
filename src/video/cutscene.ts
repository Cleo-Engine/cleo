// A cutscene: a video asset played over the whole application, on top of its UI, with its captions over it, until it
// ends or the player skips it. Plain DOM (a `<video>` the browser decodes and draws), so it costs the renderer nothing
// and plays at the video's own size and rate; the application keeps running under it unless asked to pause.
//
// The skip rule: never, any input, holding any input for a moment (with the hint filling as it is held), or any input
// once the video has been watched to the end before on this device.

import { VideoPlayback } from './playback';
import { CleoEngine } from '../core/engine';
import { mountCaptions } from '../core/screens/captionsOverlay';
import { clamp01, finiteOr } from '../core/math';

/** @experimental When a cutscene can be skipped: never, by any input, by holding an input, or once watched before. */
export type CutsceneSkip = 'never' | 'anyInput' | 'hold' | 'afterFirstView';

/** @experimental How a cutscene plays. */
export interface CutsceneOptions {
    /** Default any input. */
    skip?: CutsceneSkip;
    /** Seconds an input is held to skip, for `'hold'`. Default 1. */
    holdSeconds?: number;
    /** What the hint in the corner says, while it can be skipped. Default "Skip" ("Hold to skip" for `'hold'`); '' shows none. */
    skipLabel?: string;
    /** The mixer bus its sound plays on. Default SFX. */
    bus?: string;
    /** 0..1 */
    volume?: number;
    /** Show its captions (when the player has captions on). Default on. */
    captions?: boolean;
    /** The whole picture letterboxed (default), or filling the view and cropped. */
    fit?: 'contain' | 'cover';
    /** CSS colour around a letterboxed picture. Default black. */
    background?: string;
    /** Pause the application while it plays (and resume it after, if it was running). Default off. */
    pauseApplication?: boolean;
}

/** @experimental How a cutscene finished: played to its end, skipped, or it could not play (no such video, no page). */
export type CutsceneResult = 'ended' | 'skipped' | 'failed';

/** Inputs within this long of the start are not a skip: the click that started it, a key still held. */
const SKIP_GUARD_SECONDS = 0.4;

/** The key a cutscene watched to the end is remembered under, on this device. */
const seenKey = (videoId: string) => `cleo:cutsceneSeen:${videoId}`;

function seenBefore(videoId: string): boolean {
    try { return typeof localStorage !== 'undefined' && localStorage.getItem(seenKey(videoId)) === '1'; } catch { return false; }
}

function rememberSeen(videoId: string): void {
    try { localStorage.setItem(seenKey(videoId), '1'); } catch { /* private mode: it stays unskippable */ }
}

/**
 * @experimental Play video asset `videoId` over the whole application until it ends or is skipped. Resolves with how it
 * finished. Only one plays at a time: a second call ends the first as skipped.
 */
export function playCutscene(videoId: string, options: CutsceneOptions = {}): Promise<CutsceneResult> {
    if (typeof document === 'undefined' || CleoEngine.instance?.headless) return Promise.resolve('failed');
    current?.finish('skipped');
    return new Promise<CutsceneResult>(resolve => { current = new Cutscene(videoId, options, resolve); });
}

/** @experimental Whether a cutscene is playing now. */
export function cutscenePlaying(): boolean { return current !== null; }

/** @experimental End the cutscene playing now, as skipped. */
export function skipCutscene(): void { current?.finish('skipped'); }

let current: Cutscene | null = null;

class Cutscene {
    private readonly _root: HTMLDivElement;
    private readonly _hint: HTMLDivElement;
    private readonly _playback: VideoPlayback;
    private readonly _offCaptions: () => void;
    private readonly _started = performance.now(); // wall-clock: input guard and hold timing, not simulation
    private readonly _skip: CutsceneSkip;
    private readonly _holdSeconds: number;
    private readonly _wasPaused: boolean | null;
    private _holdingSince: number | null = null;
    private _padDown = false;
    private _raf = 0;
    private _done = false;

    constructor(videoId: string, options: CutsceneOptions, private readonly _resolve: (r: CutsceneResult) => void) {
        this._skip = options.skip === 'afterFirstView' && !seenBefore(videoId) ? 'never' : (options.skip ?? 'anyInput');
        this._holdSeconds = Math.max(0.1, finiteOr(options.holdSeconds, 1));
        const engine = CleoEngine.instance;
        this._wasPaused = options.pauseApplication && engine ? engine.isPaused : null;
        if (options.pauseApplication && engine) engine.isPaused = true;

        const host = engine?.viewport?.parentElement ?? document.body;
        const root = this._root = document.createElement('div');
        root.setAttribute('data-cleo-cutscene', '');
        Object.assign(root.style, {
            position: host === document.body ? 'fixed' : 'absolute', inset: '0', zIndex: '50',
            background: options.background ?? '#000', overflow: 'hidden', cursor: 'none',
        } as Partial<CSSStyleDeclaration>);
        const hint = this._hint = document.createElement('div');
        Object.assign(hint.style, {
            position: 'absolute', right: '4%', bottom: '4%', zIndex: '31', padding: '4px 12px', borderRadius: '4px',
            font: '500 15px/1.4 system-ui, -apple-system, "Segoe UI", sans-serif', color: '#fff',
            background: 'rgba(0, 0, 0, 0.5)', opacity: '0', transition: 'opacity 0.3s', pointerEvents: 'none',
        } as Partial<CSSStyleDeclaration>);
        const label = options.skipLabel ?? (this._skip === 'hold' ? 'Hold to skip' : 'Skip');
        hint.textContent = label;
        if (this._skip !== 'never' && label) root.appendChild(hint);
        host.appendChild(root);
        this._offCaptions = mountCaptions(root);

        const fit = options.fit === 'cover' ? 'cover' : 'contain';
        this._playback = new VideoPlayback({
            label: `Cutscene ${videoId}`,
            // It runs over the application: never held by its pause (which it may have made itself).
            held: () => false,
            onFailed: () => this.finish('failed'),
            onElement: el => {
                if (!el) return;
                Object.assign(el.style, { position: 'absolute', inset: '0', width: '100%', height: '100%', objectFit: fit, pointerEvents: 'none' });
                root.insertBefore(el, root.firstChild);
            },
        }, {
            loop: false, muted: false, volume: clamp01(finiteOr(options.volume, 1)), rate: 1,
            bus: options.bus || 'sfx', spatial: null, captions: options.captions !== false,
        });
        this._playback.onEnded(() => { rememberSeen(videoId); this.finish('ended'); });
        void this._playback.open(videoId).then(ok => {
            if (this._done) return;
            if (!ok) { this.finish('failed'); return; }
            this._playback.play(0);
        });

        window.addEventListener('keydown', this._onDown, true);
        window.addEventListener('pointerdown', this._onDown, true);
        window.addEventListener('keyup', this._onUp, true);
        window.addEventListener('pointerup', this._onUp, true);
        this._raf = requestAnimationFrame(this._frame);
    }

    public finish(result: CutsceneResult): void {
        if (this._done) return;
        this._done = true;
        if (current === this) current = null;
        cancelAnimationFrame(this._raf);
        window.removeEventListener('keydown', this._onDown, true);
        window.removeEventListener('pointerdown', this._onDown, true);
        window.removeEventListener('keyup', this._onUp, true);
        window.removeEventListener('pointerup', this._onUp, true);
        this._playback.close();
        this._offCaptions();
        this._root.remove();
        const engine = CleoEngine.instance;
        if (engine && this._wasPaused !== null) engine.isPaused = this._wasPaused;
        this._resolve(result);
    }

    /** Seconds since it started (wall clock: input timing). */
    private _age(): number { return (performance.now() - this._started) / 1000; } // wall-clock: input timing

    private readonly _onDown = (e: Event): void => {
        // The cutscene takes every input while it plays: none reaches the application under it.
        e.stopPropagation();
        this._press();
    };

    private readonly _onUp = (e: Event): void => {
        e.stopPropagation();
        this._release();
    };

    /** An input went down: a skip, or the start of a hold. */
    private _press(): void {
        if (this._skip === 'never' || this._age() < SKIP_GUARD_SECONDS) return;
        this._hint.style.opacity = '1';
        if (this._skip === 'hold') { this._holdingSince ??= performance.now(); return; } // wall-clock: input timing
        this.finish('skipped');
    }

    private _release(): void {
        this._holdingSince = null;
        this._paintHold(0);
    }

    private readonly _frame = (): void => {
        if (this._done) return;
        this._playback.tick();
        // A gamepad's buttons, read as any other input.
        const pads = typeof navigator !== 'undefined' && navigator.getGamepads ? navigator.getGamepads() : [];
        let padDown = false;
        for (const pad of pads) if (pad?.buttons.some(b => b.pressed)) padDown = true;
        if (padDown !== this._padDown) {
            this._padDown = padDown;
            if (padDown) this._press(); else this._release();
            if (this._done) return;
        }
        if (this._holdingSince !== null) {
            const held = (performance.now() - this._holdingSince) / 1000 / this._holdSeconds; // wall-clock: input timing
            this._paintHold(held);
            if (held >= 1) { this.finish('skipped'); return; }
        }
        this._raf = requestAnimationFrame(this._frame);
    };

    /** The hint fills from the left as the hold goes on. */
    private _paintHold(share: number): void {
        const p = Math.round(clamp01(share) * 100);
        this._hint.style.background = p > 0
            ? `linear-gradient(to right, rgba(255,255,255,0.35) ${p}%, rgba(0,0,0,0.5) ${p}%)`
            : 'rgba(0, 0, 0, 0.5)';
    }
}
