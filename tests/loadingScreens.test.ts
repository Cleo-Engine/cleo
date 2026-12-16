import { describe, it, expect, afterEach, vi } from 'vitest';
import {
    LoadingScreen, openScreen, resetScreens, resolveImageRef, resolveLook, setBaseScreenStyle, setGameIdentity,
    setImageResolver, setScreenAssets, steadyView, type LoadingScreenView,
} from '../src/core/screens/loadingScreen';
import { CardTimeline, Splash, madeWithCleoCard, setBaseStartCards, startCards } from '../src/core/screens/splash';
import { CLEO_BRAND_FONT_FAMILY, CLEO_LOOK_DEFAULTS, cleoFontFace, cleoScreenMarkup, gameSubtitle, lookFromStyle, lookSignature } from '../src/core/screens/cleoLook';
import { CLEO_BRAND_FONT, CLEO_LOGO_FILES, fillGamePage, gamePageSplash, hasSplashRegions } from '../src/core/screens/cleoPage';
import { resetScriptModules } from '../src/core/scripting/scriptRuntime';

// The application's loading screens and intro cards (src/core/screens): what a style resolves to, what a script's
// choices last for, the progress a screen is shown, the cards' timeline and the page a publish writes. The DOM half
// (Cleo's screen in a page, the cards over it) runs in the published player; here everything that decides what it
// shows.

afterEach(() => {
    resetScreens();
    setBaseScreenStyle(null);
    setBaseStartCards(null);
    setGameIdentity(null);
    setScreenAssets(null);
    setImageResolver(null);
});

describe('the default look', () => {
    it("is Studio's splash with the game's name and version in place of Studio", () => {
        expect(gameSubtitle({ name: 'Duskwell', version: '1.0.2' })).toBe('Duskwell (1.0.2)');
        expect(gameSubtitle({ name: 'Duskwell', version: '' })).toBe('Duskwell');
        expect(gameSubtitle({ name: '  ', version: '2.0.0' })).toBe('Cleo Game (2.0.0)');
        const { look } = lookFromStyle({}, { name: 'Duskwell', version: '1.0.2' }, CLEO_LOGO_FILES);
        expect(look.title).toBe(CLEO_LOOK_DEFAULTS.title);
        expect(look.subtitle).toBe('Duskwell (1.0.2)');
        expect(look.logo).toEqual({ src: CLEO_LOGO_FILES.logo, pixels: CLEO_LOGO_FILES.logoPixels });
        expect(look.background).toBe(CLEO_LOOK_DEFAULTS.background);
    });

    it('takes the host identity and logo', () => {
        setGameIdentity({ name: 'Hollow Keep', version: '0.3.0' });
        setScreenAssets({ logo: '/brand/logo.png', logoPixels: '/brand/logo-pixel.png' });
        const { look, pending } = resolveLook();
        expect(look.subtitle).toBe('Hollow Keep (0.3.0)');
        expect(look.logo?.src).toBe('/brand/logo.png');
        expect(pending).toEqual({});
    });

    it('draws a bar where there is no logo, and leaves a texture id to resolve', () => {
        const none = lookFromStyle({ logo: null }, null, CLEO_LOGO_FILES);
        expect(none.look.logo).toBeNull();
        expect(cleoScreenMarkup(none.look)).toContain('cleo-screen-bar');
        const id = lookFromStyle({ logo: 'a1b2c3d4', backgroundImage: 'e5f6' }, null, CLEO_LOGO_FILES);
        expect(id.pendingLogo).toBe('a1b2c3d4');
        expect(id.pendingBackground).toBe('e5f6');
        expect(cleoScreenMarkup(id.look)).not.toContain('cleo-screen-bar');
        // A path or a URL is an image already.
        expect(lookFromStyle({ logo: 'splash/a1.png' }, null, null).look.logo?.src).toBe('splash/a1.png');
    });

    it("escapes the game's name in its markup", () => {
        const { look } = lookFromStyle({}, { name: '<b>Tom & "Jerry"</b>', version: '1.0.0' }, null);
        const html = cleoScreenMarkup(look, { stage: '<i>' });
        expect(html).not.toContain('<b>');
        expect(html).toContain('&lt;b&gt;Tom &amp; &quot;Jerry&quot;&lt;/b&gt; (1.0.0)');
        expect(html).toContain('&lt;i&gt;');
    });
});

describe('LoadingScreen', () => {
    it("merges a script's style over the project's", () => {
        setBaseScreenStyle({ title: 'MY STUDIO', accent: '#ff0000' });
        LoadingScreen.style({ title: 'LOADING', subtitle: '' });
        LoadingScreen.style({ title: undefined, background: '#000000' });
        expect(LoadingScreen.current).toEqual({ title: 'LOADING', subtitle: '', accent: '#ff0000', background: '#000000' });
        expect(resolveLook().look.subtitle).toBe('');
    });

    it("forgets what scripts set when their modules reset (a new Play, a game starting), not the project's", () => {
        setBaseScreenStyle({ accent: '#00ff00' });
        setBaseStartCards([{ text: 'Studio' }]);
        LoadingScreen.style({ title: 'X' });
        LoadingScreen.use(() => ({ update() { }, close() { } }));
        Splash.atStart(null);
        expect(LoadingScreen.custom).toBe(true);
        expect(startCards()).toEqual([]);
        resetScriptModules();
        expect(LoadingScreen.custom).toBe(false);
        expect(LoadingScreen.current).toEqual({ accent: '#00ff00' });
        expect(startCards()).toEqual([{ text: 'Studio' }]);
    });

    it('is nothing without a page (a NetSync host, a test)', () => {
        const view = openScreen('scene', { title: 'Loading' }, undefined);
        expect(() => { view.update(0.5, 'x'); void view.close(); }).not.toThrow();
    });

    it("never shows progress going backwards, and a custom screen's error never stops the load", async () => {
        const seen: number[] = [];
        const errors: unknown[] = [];
        const inner: LoadingScreenView = {
            update(f) { seen.push(f); if (f > 0.9) throw new Error('broken'); },
            close() { throw new Error('also broken'); },
        };
        const view = steadyView(inner, e => errors.push(e));
        view.update(0.4, 'a');
        view.update(0.2, 'b');
        view.update(Number.NaN, 'c');
        view.update(2, 'd');
        await view.close();
        view.update(1, 'after');
        expect(seen).toEqual([0.4, 0.4, 0.4, 1]);
        expect(errors).toHaveLength(2);
    });

    it('resolves a texture id once the host can, and a URL at once', async () => {
        expect(await resolveImageRef('https://example.com/a.png')).toBe('https://example.com/a.png');
        const pending = resolveImageRef('tex-1');
        let done: string | null | undefined;
        void pending.then(url => { done = url; });
        await Promise.resolve();
        expect(done).toBeUndefined();
        setImageResolver(async id => `blob:${id}`);
        expect(await pending).toBe('blob:tex-1');
        setImageResolver(async () => { throw new Error('gone'); });
        expect(await resolveImageRef('tex-2')).toBeNull();
    });
});

describe('Splash', () => {
    it('fades each card in, holds it, fades it out, then the next', () => {
        const t = new CardTimeline([{ seconds: 1, fade: 0.5 }, { seconds: 2, fade: 0 }]);
        expect(t.advance(0.25)).toEqual({ index: 0, opacity: 0.5, done: false });
        expect(t.advance(0.5).opacity).toBe(1);
        expect(t.advance(1).opacity).toBeCloseTo(0.5);
        expect(t.advance(0.25)).toEqual({ index: 1, opacity: 1, done: false });
        expect(t.advance(2).done).toBe(true);
    });

    it('skips a card from the opacity it has, so one fading in does not flash', () => {
        const t = new CardTimeline([{ seconds: 5, fade: 1 }, {}]);
        expect(t.advance(0.3).opacity).toBeCloseTo(0.3);
        t.skip();
        expect(t.frame().opacity).toBeCloseTo(0.3);
        expect(t.advance(0.3).index).toBe(1);
    });

    it("plays the project's cards as the game starts, Cleo's first when asked; the startup script's instead", () => {
        setScreenAssets(CLEO_LOGO_FILES);
        setBaseStartCards([{ image: 'studio-logo' }], { madeWithCleo: true });
        expect(startCards()).toEqual([madeWithCleoCard(), { image: 'studio-logo' }]);
        expect(madeWithCleoCard()).toMatchObject({ image: CLEO_LOGO_FILES.logo, text: 'Made with Cleo Engine' });
        Splash.atStart([{ text: 'Act I' }]);
        expect(startCards()).toEqual([{ text: 'Act I' }]);
    });

    it('resolves at once with nothing to show, or no page to show it on', async () => {
        const fn = vi.fn();
        await Splash.play([]).then(fn);
        await Splash.play([{ text: 'x' }]).then(fn);
        expect(fn).toHaveBeenCalledTimes(2);
    });
});

describe("a published game's page", () => {
    const template = [
        '<html><head><title>Cleo Game</title><!--CLEO_SPLASH_HEAD--><!--/CLEO_SPLASH_HEAD--></head>',
        '<body><!--CLEO_SPLASH--><div id="cleo-loading">Loading…</div><!--/CLEO_SPLASH--></body></html>',
    ].join('\n');

    it('opens on the game splash, the markup the engine adopts', () => {
        expect(hasSplashRegions(template)).toBe(true);
        const html = fillGamePage(template, { name: 'Duskwell', version: '1.0.2' });
        expect(html).toContain('<style id="cleo-screen-style">');
        expect(html).toContain('Duskwell (1.0.2)');
        expect(html).toContain('id="cleo-loading"');
        expect(html).toContain(`src="${CLEO_LOGO_FILES.logo}"`);
        // What the engine compares before it keeps the page's screen.
        const { look } = lookFromStyle({}, { name: 'Duskwell', version: '1.0.2' }, CLEO_LOGO_FILES);
        expect(html).toContain(`data-cleo-look="${lookSignature(look).replace(/"/g, '&quot;')}"`);
        // The wordmarks in the brand typeface, loaded from beside the page, and any URL kept inside its CSS string.
        expect(html).toContain(`src: url("${CLEO_BRAND_FONT.font}")`);
        expect(html).toContain(`.cleo-screen-brand { text-align: center; font-family: '${CLEO_BRAND_FONT_FAMILY}'`);
        expect(cleoFontFace('a"b</style>')).toContain('url("a\\"b\\3c /style>")');
        // Filled again (a publish over the player's default fill): the same page.
        expect(fillGamePage(html, { name: 'Duskwell', version: '1.0.2' })).toBe(html);
    });

    it("carries the game's info as script-safe JSON", () => {
        const { head } = gamePageSplash({ name: 'x</script><script>alert(1)</script>', version: '', cards: [{ text: 'a\u2028b' }] });
        expect(head).not.toContain('</script><script>alert');
        expect(head).toContain('\\u003c/script>');
        expect(head).not.toContain('\u2028');
        const json = /window\.CLEO_GAME_INFO = (.*);<\/script>/.exec(head)![1];
        expect(JSON.parse(json)).toMatchObject({ name: 'x</script><script>alert(1)</script>', cards: [{ text: 'a\u2028b' }], madeWithCleo: false });
    });

    it('leaves a page without the regions alone', () => {
        expect(fillGamePage('<html></html>', { name: 'a', version: '' })).toBe('<html></html>');
    });
});
