// Frame helpers for loading screens, and the older overlay call. The screens themselves are in screens/: Cleo's look
// (cleoLook.ts), the LoadingScreen API scripts restyle or replace it with (loadingScreen.ts), and the intro cards
// (splash.ts).

import { openScreen } from './screens/loadingScreen';

export interface LoadingOverlayOptions {
    /** Under the heading, in place of the application's name. */
    title?: string;
}

export interface LoadingOverlay {
    /** Move the progress to `fraction` (0..1, never backwards) and, optionally, name the stage. */
    set(fraction: number, stage?: string): void;
    /** Fade out and detach. */
    hide(): void;
}

/**
 * Cleo's loading screen over `host` (the engine viewport) until `hide`, whatever a script set with LoadingScreen.
 * Kept for code written before LoadingScreen; `App.loadScene(name, { loadingScreen })` shows the application's own.
 */
export function showLoadingOverlay(host: HTMLElement | null | undefined, options: LoadingOverlayOptions = {}): LoadingOverlay {
    const view = openScreen('scene', { title: options.title }, host, { forceDefault: true });
    return {
        set(fraction: number, stage?: string) { view.update(fraction, stage ?? ''); },
        hide() { void view.close(); },
    };
}

/** Resolve on the next animation frame, so a stage's progress paints before the next one blocks. */
export function nextFrame(): Promise<void> {
    if (typeof requestAnimationFrame === 'undefined') return Promise.resolve();
    return new Promise(resolve => requestAnimationFrame(() => resolve()));
}

/**
 * Resolve once frames are flowing: a run of quick frames, or a cap. A new scene's first frames compile
 * its shaders, each a long stall, so lifting a loading screen on "a frame ran" shows exactly the hitch
 * it was hiding. The published player's boot screen waits the same way.
 */
export function whenFramesSmooth(maxFrames = 240): Promise<void> {
    if (typeof requestAnimationFrame === 'undefined') return Promise.resolve();
    return new Promise(resolve => {
        let last = performance.now(), smooth = 0, frames = 0;
        const tick = (now: number) => {
            smooth = now - last < 100 ? smooth + 1 : 0;
            last = now;
            if (smooth >= 10 || ++frames >= maxFrames) { resolve(); return; }
            requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
    });
}
