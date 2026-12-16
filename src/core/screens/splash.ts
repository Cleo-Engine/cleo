// Intro cards: full-screen logos (a studio's, "Made with Cleo Engine") shown one after another as an application
// starts, before its first scene. `Splash.play(cards)` plays them whenever a script likes; the cards the application
// plays as it starts are the project's settings (Options ▸ Project ▸ Published application ▸ Splash and loading), or
// what the startup script sets with `Splash.atStart()`. The published player plays them over its loading screen, and
// holds the first scene's start until they end, so loading goes on behind them.

import {
    ensureScreenStyles, onResetScreens, resolveImageRef, screenAssets, type ImageRef,
} from './loadingScreen';
import { escapeHtml, safeCssColor } from './cleoLook';

/** One card: an image, a line of text, or both, over a background. */
export interface SplashCard {
    image?: ImageRef;
    text?: string;
    /** CSS colour behind the card. Default black. */
    background?: string;
    /** How long it stays fully shown, in seconds. Default 2.5. */
    seconds?: number;
    /** How long it fades in, and out, in seconds. Default 0.6. */
    fade?: number;
}

export interface SplashPlayOptions {
    /** A key, a click or a touch ends the card on screen early. Default true. */
    skippable?: boolean;
}

export const SPLASH_DEFAULT_SECONDS = 2.5;
export const SPLASH_DEFAULT_FADE = 0.6;

/** Where a card sequence is: which card, how visible it is, and whether it has ended. */
export interface CardFrame {
    index: number;
    opacity: number;
    done: boolean;
}

/**
 * The cards' timeline, without any DOM: each card fades in, holds, and fades out, then the next. `advance` moves it
 * on by real seconds; `skip` sends the card on screen straight to its fade-out.
 */
export class CardTimeline {
    private index = 0;
    private t = 0;
    private readonly spans: { fade: number; hold: number }[];

    constructor(cards: readonly Pick<SplashCard, 'seconds' | 'fade'>[]) {
        this.spans = cards.map(c => ({
            fade: Math.max(0, Number.isFinite(c.fade) ? c.fade! : SPLASH_DEFAULT_FADE),
            hold: Math.max(0, Number.isFinite(c.seconds) ? c.seconds! : SPLASH_DEFAULT_SECONDS),
        }));
    }

    get done(): boolean { return this.index >= this.spans.length; }

    /** The frame after `seconds` more. */
    advance(seconds: number): CardFrame {
        this.t += Math.max(0, seconds);
        while (!this.done) {
            const { fade, hold } = this.spans[this.index];
            const length = fade * 2 + hold;
            if (this.t < length) break;
            this.t -= length;
            this.index++;
        }
        return this.frame();
    }

    /** The card on screen fades out now (or keeps fading out). */
    skip(): void {
        if (this.done) return;
        const { fade, hold } = this.spans[this.index];
        // From the same opacity it has now, so a card skipped while fading in does not jump to fully shown.
        const shown = this.frame().opacity;
        const outStart = fade + hold;
        if (this.t < outStart) this.t = outStart + (fade > 0 ? (1 - shown) * fade : 0);
    }

    frame(): CardFrame {
        if (this.done) return { index: this.spans.length, opacity: 0, done: true };
        const { fade, hold } = this.spans[this.index];
        const t = this.t;
        const opacity = fade <= 0 ? 1
            : t < fade ? t / fade
                : t < fade + hold ? 1
                    : Math.max(0, 1 - (t - fade - hold) / fade);
        return { index: this.index, opacity, done: false };
    }
}

let baseCards: SplashCard[] = [];
let madeWithCleo = false;
let scriptCards: SplashCard[] | null | undefined;
onResetScreens(() => { scriptCards = undefined; });

/** The "Made with Cleo Engine" card: Cleo's logo over its line. */
export function madeWithCleoCard(): SplashCard {
    return { image: screenAssets()?.logo, text: 'Made with Cleo Engine', seconds: SPLASH_DEFAULT_SECONDS };
}

/** Host: the cards the project's settings play as the application starts, and whether Cleo's card comes first. */
export function setBaseStartCards(cards: readonly SplashCard[] | null, options: { madeWithCleo?: boolean } = {}): void {
    baseCards = [...(cards ?? [])];
    madeWithCleo = !!options.madeWithCleo;
}

/** Host: the cards the application plays as it starts: the startup script's, else the project's. */
export function startCards(): SplashCard[] {
    const cards = scriptCards !== undefined ? (scriptCards ?? []) : baseCards;
    return madeWithCleo && scriptCards === undefined ? [madeWithCleoCard(), ...cards] : [...cards];
}

/** An image's URL, or null when it fails or takes longer than `ms` (a card shows its text alone then). */
function imageWithin(ref: ImageRef | undefined, ms: number): Promise<string | null> {
    if (!ref) return Promise.resolve(null);
    return Promise.race([
        resolveImageRef(ref).then(url => (url ? new Promise<string | null>(resolve => {
            const img = new Image();
            img.onload = () => resolve(url);
            img.onerror = () => resolve(null);
            img.src = url;
        }) : null)),
        new Promise<null>(resolve => setTimeout(() => resolve(null), ms)),
    ]);
}

/** Plays `cards` over the whole page; resolves when the last has faded out. */
async function playCards(cards: readonly SplashCard[], options: SplashPlayOptions): Promise<void> {
    if (!cards.length || typeof document === 'undefined') return;
    ensureScreenStyles();
    const root = document.createElement('div');
    root.className = 'cleo-cards';
    document.body.appendChild(root);
    try {
        const urls = await Promise.all(cards.map(c => imageWithin(c.image, 4000)));
        const elements = cards.map((card, i) => {
            const el = document.createElement('div');
            el.className = 'cleo-card';
            el.style.background = safeCssColor(card.background, '#000');
            el.innerHTML = `${urls[i] ? `<img src="${escapeHtml(urls[i]!)}" alt="">` : ''}${card.text ? `<p>${escapeHtml(card.text)}</p>` : ''}`;
            root.appendChild(el);
            return el;
        });
        const timeline = new CardTimeline(cards);
        const skip = () => timeline.skip();
        const skippable = options.skippable !== false;
        if (skippable) {
            window.addEventListener('keydown', skip);
            window.addEventListener('pointerdown', skip);
        }
        try {
            await new Promise<void>(resolve => {
                let last = performance.now();
                const tick = (now: number) => {
                    // At most a tenth of a second a frame: the application loads behind the cards, and a long stall (a
                    // shader build) must not skip a card the player never saw.
                    const frame = timeline.advance(Math.min(0.1, Math.max(0, now - last) / 1000));
                    last = now;
                    elements.forEach((el, i) => { el.style.opacity = i === frame.index ? String(frame.opacity) : '0'; });
                    if (frame.done) { resolve(); return; }
                    requestAnimationFrame(tick);
                };
                requestAnimationFrame(tick);
            });
        } finally {
            if (skippable) {
                window.removeEventListener('keydown', skip);
                window.removeEventListener('pointerdown', skip);
            }
        }
    } finally {
        root.remove();
    }
}

/** Intro cards, for scripts: `import { Splash } from 'cleo'`. */
export const Splash = {
    /** Shows `cards` one after another over everything; resolves when they have all played (or been skipped). */
    play(cards: readonly SplashCard[], options: SplashPlayOptions = {}): Promise<void> {
        return playCards(Array.isArray(cards) ? cards : [], options);
    },
    /**
     * The cards the application plays as it starts, instead of the project's (null: none). From the startup script: by
     * the time any other script runs, the application has started.
     */
    atStart(cards: readonly SplashCard[] | null): void {
        scriptCards = cards === null ? null : [...cards];
    },
};
