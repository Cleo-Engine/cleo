// Fullscreen for the running application (App.setFullscreen): what goes fullscreen, and asking the page for it.
// The page's own Fullscreen API, so a host decides only WHICH element by marking it; nothing is installed.

/**
 * The attribute a host puts on the element that holds the engine's canvas AND what is drawn over it as page elements
 * (the UI, the touch controls), so going fullscreen takes them together. Studio's play surface carries it. With none
 * round the canvas (a published application, whose page IS the application), the whole page goes fullscreen.
 */
export const PLAY_SURFACE_ATTRIBUTE = 'data-cleo-play-surface';

/** What a closest-ancestor lookup needs: an element, or a stand-in in a test. */
interface Closest { closest(selector: string): unknown }

/** The element fullscreen takes for a canvas: the play surface round it, else the page's root element. */
export function fullscreenTargetOf(canvas: Closest | null | undefined, root: unknown): unknown {
    const surface = canvas?.closest?.(`[${PLAY_SURFACE_ATTRIBUTE}]`);
    return surface ?? root;
}

/** Whether the page shows something fullscreen now. False with no page (a headless run). */
export function pageIsFullscreen(): boolean {
    return typeof document !== 'undefined' && !!document.fullscreenElement;
}

/**
 * Enter or leave fullscreen with what holds `canvas`. Resolves true when the page is then as asked, false when it
 * could not be (no page, fullscreen refused: a browser asks for a click or a key press just before, and a page that
 * embeds the application must allow it). Entering while already fullscreen, or leaving while not, changes nothing.
 */
export async function requestPageFullscreen(on: boolean, canvas: Closest | null | undefined): Promise<boolean> {
    if (typeof document === 'undefined') return false;
    if (on === pageIsFullscreen()) return true;
    try {
        if (!on) {
            await document.exitFullscreen();
            return !pageIsFullscreen();
        }
        if (!document.fullscreenEnabled) return false;
        const target = fullscreenTargetOf(canvas, document.documentElement) as Element;
        await target.requestFullscreen();
        return pageIsFullscreen();
    } catch {
        return false;
    }
}
