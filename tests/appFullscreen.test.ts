import { afterEach, describe, expect, it, vi } from 'vitest';
import { PLAY_SURFACE_ATTRIBUTE, fullscreenTargetOf, pageIsFullscreen, requestPageFullscreen } from '../src/core/fullscreen';

// App.setFullscreen goes through the page's own Fullscreen API: what it takes is the host's play surface round the
// canvas (Studio's view with its UI), or the whole page (a published application). No page: nothing to do.

/** A stand-in element: `closest` finds the surface when it has one. */
const element = (surface: unknown = null) => ({ closest: (selector: string) => selector === `[${PLAY_SURFACE_ATTRIBUTE}]` ? surface : null });

describe('fullscreenTargetOf', () => {
    it('takes the play surface round the canvas', () => {
        const surface = { id: 'surface' };
        expect(fullscreenTargetOf(element(surface), 'root')).toBe(surface);
    });

    it('takes the page root with no surface, or no canvas', () => {
        expect(fullscreenTargetOf(element(), 'root')).toBe('root');
        expect(fullscreenTargetOf(null, 'root')).toBe('root');
    });
});

describe('requestPageFullscreen', () => {
    afterEach(() => { vi.unstubAllGlobals(); });

    it('answers false with no page', async () => {
        expect(pageIsFullscreen()).toBe(false);
        expect(await requestPageFullscreen(true, null)).toBe(false);
    });

    function stubPage(enabled = true) {
        const doc = {
            fullscreenElement: null as unknown,
            fullscreenEnabled: enabled,
            documentElement: { requestFullscreen: vi.fn(async function (this: unknown) { doc.fullscreenElement = this; }) },
            exitFullscreen: vi.fn(async () => { doc.fullscreenElement = null; }),
        };
        vi.stubGlobal('document', doc);
        return doc;
    }

    it('fills the page from a published canvas, then leaves', async () => {
        const doc = stubPage();
        expect(await requestPageFullscreen(true, element())).toBe(true);
        expect(doc.fullscreenElement).toBe(doc.documentElement);
        // Asking again is no second request.
        expect(await requestPageFullscreen(true, element())).toBe(true);
        expect(doc.documentElement.requestFullscreen).toHaveBeenCalledTimes(1);
        expect(await requestPageFullscreen(false, element())).toBe(true);
        expect(doc.fullscreenElement).toBeNull();
    });

    it('fills the play surface when the host marks one', async () => {
        const doc = stubPage();
        const surface = { requestFullscreen: vi.fn(async () => { doc.fullscreenElement = surface; }) };
        expect(await requestPageFullscreen(true, element(surface))).toBe(true);
        expect(doc.fullscreenElement).toBe(surface);
        expect(doc.documentElement.requestFullscreen).not.toHaveBeenCalled();
    });

    it('answers false when the browser refuses or the page may not', async () => {
        const doc = stubPage();
        doc.documentElement.requestFullscreen = vi.fn(async () => { throw new Error('no user gesture'); });
        expect(await requestPageFullscreen(true, element())).toBe(false);
        stubPage(false);
        expect(await requestPageFullscreen(true, element())).toBe(false);
    });
});
