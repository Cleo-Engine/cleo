// A published application's page (the player's index.html) with its splash written in: the same screen the engine then
// drives (cleoLook.ts), so the first paint, before any script has loaded, already shows the application's name and
// version in Cleo's look, or the look the project's settings give. Plain strings, no DOM and no imports beyond
// cleoLook: the player's build fills the template with the defaults (vite.player.config.ts), and Studio's Publish fills
// it again for each application.
//
// The template marks two regions, refilled in place each time (so filling is idempotent):
//   <!--CLEO_SPLASH_HEAD--> … <!--/CLEO_SPLASH_HEAD-->   the screens' styles and window.CLEO_GAME_INFO
//   <!--CLEO_SPLASH--> … <!--/CLEO_SPLASH-->             the start-up screen, #cleo-loading

import { cleoFontFace, cleoScreenCss, cleoScreenRootHtml, escapeHtml, lookFromStyle, type LookStyle } from './cleoLook';

/** Where a published application serves Cleo's logo and its pixelated copy (Publish writes them). */
export const CLEO_LOGO_FILES = { logo: 'cleo/logo.png', logoPixels: 'cleo/logo-pixel.png' } as const;

/** Where a published application serves the brand typeface, Outfit (the wordmarks'), and its licence (Publish writes them). */
export const CLEO_BRAND_FONT = { font: 'cleo/outfit.ttf', license: 'cleo/outfit-OFL.txt' } as const;

/** One intro card as the page carries it: images as URLs. */
export interface GamePageCard {
    image?: string;
    text?: string;
    background?: string;
    seconds?: number;
    fade?: number;
}

/** What an application's page says about it: `window.CLEO_GAME_INFO`. */
export interface GamePageInfo {
    name: string;
    version: string;
    /** The loading screen's style from the project's settings, images as URLs. */
    style?: LookStyle;
    /** The intro cards the project's settings play as the application starts. */
    cards?: GamePageCard[];
    /** Whether the "Made with Cleo Engine" card comes first. */
    madeWithCleo?: boolean;
}

const HEAD_BEGIN = '<!--CLEO_SPLASH_HEAD-->';
const HEAD_END = '<!--/CLEO_SPLASH_HEAD-->';
const BODY_BEGIN = '<!--CLEO_SPLASH-->';
const BODY_END = '<!--/CLEO_SPLASH-->';

/** JSON safe inside a <script> element. */
function scriptJson(value: unknown): string {
    return JSON.stringify(value).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
}

/**
 * The two regions' contents for a game: its splash's styles (with the brand typeface from `font`) and info, and the
 * start-up screen.
 */
export function gamePageSplash(info: GamePageInfo, logo: { logo: string; logoPixels: string } = CLEO_LOGO_FILES,
    font: string = CLEO_BRAND_FONT.font): { head: string; body: string } {
    const { look } = lookFromStyle(info.style ?? {}, info, logo);
    const pageInfo: GamePageInfo = {
        name: info.name, version: info.version, style: info.style ?? {}, cards: info.cards ?? [], madeWithCleo: !!info.madeWithCleo,
    };
    return {
        head: `<style id="cleo-screen-style">${cleoScreenCss()}</style>\n`
            + `<style id="cleo-screen-font" data-url="${escapeHtml(font)}">${cleoFontFace(font)}</style>\n`
            + `<link rel="preload" href="${escapeHtml(font)}" as="font" type="font/ttf" crossorigin>\n`
            + `<script>window.CLEO_GAME_INFO = ${scriptJson(pageInfo)};</script>`,
        // The logo sweeps until the engine knows any progress, as Studio's own pre-bundle splash does.
        body: cleoScreenRootHtml(look, { id: 'cleo-loading', sweep: true, stage: 'Loading…', fixed: true }),
    };
}

/** `html` with the region between `begin` and `end` holding `content` (the markers kept). Unchanged without them. */
function fillRegion(html: string, begin: string, end: string, content: string): string {
    const a = html.indexOf(begin);
    const b = a < 0 ? -1 : html.indexOf(end, a + begin.length);
    if (a < 0 || b < 0) return html;
    return html.slice(0, a + begin.length) + content + html.slice(b);
}

/** A page template with the application's splash written into its two regions. */
export function fillGamePage(html: string, info: GamePageInfo, logo?: { logo: string; logoPixels: string }, font?: string): string {
    const { head, body } = gamePageSplash(info, logo, font);
    return fillRegion(fillRegion(html, HEAD_BEGIN, HEAD_END, head), BODY_BEGIN, BODY_END, body);
}

/** Whether a page has both regions to fill. */
export function hasSplashRegions(html: string): boolean {
    return [HEAD_BEGIN, HEAD_END, BODY_BEGIN, BODY_END].every(mark => html.includes(mark));
}
