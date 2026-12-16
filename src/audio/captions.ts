/**
 * Captions: what is said and what is heard, written on the screen. Dialogue lines (a Dialogue node's, or a script's
 * `Captions.show`) and sound captions (a sample's `caption`, posted when one of its voices starts near the listener,
 * with the side it came from). One store per application: the overlay (core/screens/captionsOverlay.ts) draws what it
 * holds.
 *
 * The project sets the defaults (`config.audio.captions`); the player's own choice (on or off, the sound captions, the
 * size and the backing) is kept between sessions in the application's save storage (core/save/playerPrefs.ts).
 */

import { clamp01, finiteOr } from '../core/math';

export type CaptionSize = 'small' | 'medium' | 'large';
export const CAPTION_SIZES: readonly CaptionSize[] = ['small', 'medium', 'large'];

export interface CaptionSettings {
    /** Captions shown at all. */
    enabled: boolean;
    /** Sound captions too ("[door creaks]"), not only what is said. */
    sfx: boolean;
    size: CaptionSize;
    /** 0..1: how opaque the band behind the text is. */
    background: number;
    /** Each line starts with who says it. */
    speakerNames: boolean;
    /** The most lines on screen at once (dialogue first). */
    maxLines: number;
}

export const DEFAULT_CAPTION_SETTINGS: CaptionSettings = {
    enabled: false, sfx: true, size: 'medium', background: 0.6, speakerNames: true, maxLines: 3,
};

export function parseCaptionSettings(raw: unknown): CaptionSettings {
    const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<CaptionSettings>;
    const d = DEFAULT_CAPTION_SETTINGS;
    return {
        enabled: typeof r.enabled === 'boolean' ? r.enabled : d.enabled,
        sfx: typeof r.sfx === 'boolean' ? r.sfx : d.sfx,
        size: (CAPTION_SIZES as readonly string[]).includes(r.size as string) ? r.size as CaptionSize : d.size,
        background: clamp01(finiteOr(r.background, d.background)),
        speakerNames: typeof r.speakerNames === 'boolean' ? r.speakerNames : d.speakerNames,
        maxLines: Math.round(Math.min(8, Math.max(1, finiteOr(r.maxLines, d.maxLines)))),
    };
}

/** Where a sound came from, as the listener faces. */
export type CaptionDirection = 'left' | 'right' | 'behind' | null;

export interface CaptionEntry {
    id: number;
    kind: 'dialogue' | 'sfx';
    text: string;
    speaker?: string;
    /** CSS colour of the speaker's name. */
    color?: string;
    direction?: CaptionDirection;
    /** How many times a sound caption repeated while it showed ("x3"). */
    count: number;
    /** Seconds (the store's clock) it stops showing at; Infinity until removed. */
    until: number;
    /** Order of arrival. */
    order: number;
}

export interface CaptionShowOptions {
    speaker?: string;
    color?: string;
    /** Seconds it shows for; absent: until removed (a dialogue line) or 3 s (a sound). */
    seconds?: number;
    kind?: 'dialogue' | 'sfx';
    direction?: CaptionDirection;
}

/** The side a sound came from: the source's bearing in the listener's frame (forward, up). */
export function captionDirection(listener: ArrayLike<number>, forward: ArrayLike<number>, source: ArrayLike<number>): CaptionDirection {
    const dx = source[0] - listener[0], dz = source[2] - listener[2];
    const len = Math.hypot(dx, dz);
    if (len < 1) return null;
    const fx = forward[0], fz = forward[2];
    const flen = Math.hypot(fx, fz) || 1;
    // The listener's right, with y up: forward × up = (-fz, 0, fx).
    const ahead = (dx * fx + dz * fz) / (len * flen);
    const side = (dx * -fz + dz * fx) / (len * flen);
    if (ahead < -0.5) return 'behind';
    if (Math.abs(side) < 0.35) return null;
    return side > 0 ? 'right' : 'left';
}

/** A sound caption repeated within this many seconds is counted on the one showing rather than shown again. */
const MERGE_WINDOW = 2.5;
const SFX_SECONDS = 3;

/** What is on screen now, and the settings it is drawn with. Pure but for its clock and listeners. */
export class CaptionStore {
    private _entries: CaptionEntry[] = [];
    private _next = 1;
    private _order = 0;
    private _listeners = new Set<() => void>();
    private _settings: CaptionSettings = { ...DEFAULT_CAPTION_SETTINGS };

    /** Seconds: performance.now by default; a test or a movie gives its own. */
    constructor(private _clock: () => number = () => (typeof performance !== 'undefined' ? performance.now() : Date.now()) / 1000) {}

    public setClock(clock: () => number): void { this._clock = clock; }
    public get settings(): CaptionSettings { return this._settings; }
    public set settings(s: CaptionSettings) { this._settings = parseCaptionSettings(s); this._changed(); }

    /** Show a caption. Returns its id (to update or remove it). A sound caption shown again while it shows counts up. */
    public show(text: string, options: CaptionShowOptions = {}): number {
        const now = this._clock();
        const kind = options.kind ?? 'dialogue';
        if (kind === 'sfx') {
            const same = this._entries.find(e => e.kind === 'sfx' && e.text === text && e.until > now && e.until - SFX_SECONDS + MERGE_WINDOW > now);
            if (same) {
                same.count++;
                same.until = now + (options.seconds ?? SFX_SECONDS);
                same.direction = options.direction ?? same.direction;
                this._changed();
                return same.id;
            }
        }
        const entry: CaptionEntry = {
            id: this._next++, kind, text, count: 1, order: this._order++,
            until: options.seconds !== undefined ? now + Math.max(0, options.seconds) : kind === 'sfx' ? now + SFX_SECONDS : Infinity,
            ...(options.speaker ? { speaker: options.speaker } : {}),
            ...(options.color ? { color: options.color } : {}),
            ...(options.direction !== undefined ? { direction: options.direction } : {}),
        };
        this._entries.push(entry);
        this._changed();
        return entry.id;
    }

    /** Change a caption's text (a line's next segment). */
    public update(id: number, text: string): void {
        const e = this._entries.find(x => x.id === id);
        if (!e || e.text === text) return;
        e.text = text;
        this._changed();
    }

    public remove(id: number): void {
        const before = this._entries.length;
        this._entries = this._entries.filter(e => e.id !== id);
        if (this._entries.length !== before) this._changed();
    }

    public clear(): void {
        if (!this._entries.length) return;
        this._entries = [];
        this._changed();
    }

    /**
     * What shows now: dialogue first, then sounds, each in arrival order, at most `maxLines` (the newest kept), none
     * while captions are off. Expired ones are dropped.
     */
    public visible(): CaptionEntry[] {
        const now = this._clock();
        const before = this._entries.length;
        this._entries = this._entries.filter(e => e.until > now);
        if (this._entries.length !== before) this._changed();
        const s = this._settings;
        if (!s.enabled) return [];
        const shown = this._entries.filter(e => e.kind === 'dialogue' || s.sfx);
        const dialogue = shown.filter(e => e.kind === 'dialogue').sort((a, b) => a.order - b.order);
        const sfx = shown.filter(e => e.kind === 'sfx').sort((a, b) => a.order - b.order);
        const all = [...dialogue, ...sfx];
        if (all.length <= s.maxLines) return all;
        // Over the limit: keep every dialogue line that fits, newest last; sounds give way first.
        const keepDialogue = dialogue.slice(-s.maxLines);
        const room = s.maxLines - keepDialogue.length;
        return [...keepDialogue, ...(room > 0 ? sfx.slice(-room) : [])];
    }

    /** Hear about every change. Returns the function that stops listening. */
    public onChange(fn: () => void): () => void {
        this._listeners.add(fn);
        return () => { this._listeners.delete(fn); };
    }

    private _changed(): void { for (const fn of [...this._listeners]) fn(); }
}

/** The one store an application shows its captions from. */
export const captionStore = new CaptionStore();

/** How a caption line reads: "Mara: Over here!", "[door creaks] x2", "← [footsteps]". */
export function captionText(e: CaptionEntry, speakerNames: boolean): string {
    const arrow = e.direction === 'left' ? '← ' : e.direction === 'right' ? '' : e.direction === 'behind' ? '↓ ' : '';
    const tail = e.direction === 'right' ? ' →' : '';
    const count = e.count > 1 ? ` x${e.count}` : '';
    if (e.kind === 'sfx') return `${arrow}[${e.text}]${count}${tail}`;
    return speakerNames && e.speaker ? `${e.speaker}: ${e.text}` : e.text;
}
