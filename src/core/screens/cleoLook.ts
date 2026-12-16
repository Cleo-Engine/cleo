// Cleo's loading screen, as strings: the look an application's start-up splash and its scene loading screens have by
// default. Studio's own splash (app-kit feedback/LoadingScreen.tsx and logoLoader.css), redone without React or a
// stylesheet: the player may import neither, and Publish writes this same markup into the application's index.html, so
// the first paint (before any script runs) is already the screen the engine then drives.
//
// No DOM here: loadingScreen.ts renders and updates it, Studio's publish writes it as text. Keep it looking like
// Studio's: the logo fills with progress from the left, sharp where loaded and pixelated where not, over a blurred
// glow cut to its shape; light passes behind the glass with the pixels (the sweep's band, or the fill's edge),
// glowing round its edges and through it, bent by the refraction filter ({@link cleoGlassDefs}); under it CLEO
// ENGINE and the application's name and version.

/** A screen's look with every choice made: what {@link cleoScreenMarkup} draws. */
export interface ResolvedScreenLook {
    /** The heading: CLEO ENGINE by default. */
    title: string;
    /** Under it: the application's name and version by default, `Name (1.0.2)`. */
    subtitle: string;
    /** The logo that fills with progress, and its pixelated copy (Cleo's by default); null for a plain bar. */
    logo: { src: string; pixels: string } | null;
    background: string;
    /** A picture behind everything, covering the screen; null for none. */
    backgroundImage: string | null;
    textColor: string;
    /** The glow's and the bar's colour. */
    accent: string;
    showStage: boolean;
    showPercent: boolean;
}

/** Studio's colours (app-kit styles/theme.css), as literals: the theme's variables exist only in the apps. */
export const CLEO_LOOK_DEFAULTS = {
    title: 'CLEO ENGINE',
    background: '#0f1117',
    textColor: '#e5e7eb',
    accent: '#326acc',
} as const;

/** The refraction filter's id: the light seen through the glass is drawn through it (`.cleo-logo-light`). */
export const GLASS_FILTER_ID = 'cleo-glass-refract';

/**
 * The refraction filter (app-kit LogoLoader.tsx's GlassDefs, as text): drifting noise that displaces the light seen
 * through the glass, as uneven glass bends it. Part of every logo loader's markup, since an element whose `filter: url(#…)` finds no filter is not
 * drawn at all in some browsers; the copies are identical, so whichever a page finds first is the same filter.
 */
export function cleoGlassDefs(): string {
    return `<svg class="cleo-glass-defs" width="0" height="0" aria-hidden="true" focusable="false" style="position:absolute;width:0;height:0;overflow:hidden">`
        + `<filter id="${GLASS_FILTER_ID}" x="-10%" y="-10%" width="120%" height="120%" color-interpolation-filters="sRGB">`
        + `<feTurbulence type="fractalNoise" baseFrequency="0.018 0.028" numOctaves="2" seed="7" result="noise">`
        + `<animate attributeName="baseFrequency" dur="10s" values="0.018 0.028;0.028 0.018;0.018 0.028" repeatCount="indefinite"/>`
        + `</feTurbulence>`
        + `<feDisplacementMap in="SourceGraphic" in2="noise" scale="18" xChannelSelector="R" yChannelSelector="G"/>`
        + `</filter></svg>`;
}

/** The brand typeface's family name (Outfit, served beside the screens: CLEO_BRAND_FONT), for the wordmarks. */
export const CLEO_BRAND_FONT_FAMILY = 'Cleo Outfit';

/**
 * The wordmarks' face (CLEO ENGINE and the name under it): Outfit from `url`, every weight in the one variable file.
 * For a <style> element's text, so the URL is CSS-escaped (and `<` too, so nothing in it can end the element).
 */
export function cleoFontFace(url: string): string {
    const css = String(url).replace(/[\\"\n\r<]/g, c => (c === '\n' ? '\\a ' : c === '\r' ? '\\d ' : c === '<' ? '\\3c ' : `\\${c}`));
    return `@font-face { font-family: '${CLEO_BRAND_FONT_FAMILY}'; src: url("${css}") format('truetype'); font-weight: 100 900; font-display: swap; }`;
}

/** `Name (1.0.2)`, or the name alone when there is no version. */
export function gameSubtitle(game: { name?: string; version?: string } | null | undefined): string {
    const name = (game?.name ?? '').trim() || 'Cleo Game';
    const version = (game?.version ?? '').trim();
    return version ? `${name} (${version})` : name;
}

/** Text safe inside HTML (element content and double-quoted attributes). */
export function escapeHtml(text: string): string {
    return String(text).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

/** A URL inside `url("…")` in an inline style attribute: CSS-escaped for the string, then HTML-escaped for the attribute. */
export function cssUrl(url: string): string {
    const css = String(url).replace(/[\\"\n\r]/g, c => (c === '\n' ? '\\a ' : c === '\r' ? '\\d ' : `\\${c}`));
    return `url(&quot;${escapeHtml(css)}&quot;)`;
}

/** A CSS colour as written by a user, kept to characters a colour can have (it lands in a style attribute). */
export function safeCssColor(value: string | undefined | null, fallback: string): string {
    const v = String(value ?? '').trim();
    return v && /^[#a-zA-Z0-9(),.%\s-]+$/.test(v) ? v : fallback;
}

/**
 * The styles every Cleo screen shares, scoped to `.cleo-screen`. Inserted once per page (loadingScreen.ts adds a
 * <style>, Publish writes it into index.html). The colours are custom properties set on each screen's root.
 */
export function cleoScreenCss(): string {
    return `
@property --cleo-progress { syntax: '<percentage>'; inherits: true; initial-value: 0%; }
@property --cleo-sweep { syntax: '<percentage>'; inherits: true; initial-value: -25%; }
.cleo-screen { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center;
  background-color: var(--cleo-bg); background-size: cover; background-position: center; color: var(--cleo-text);
  font-family: system-ui, -apple-system, 'Segoe UI', sans-serif; user-select: none; opacity: 1;
  transition: opacity 400ms ease; --cleo-accent-dim: color-mix(in srgb, var(--cleo-accent) 40%, #000);
  --cleo-accent-light: color-mix(in srgb, var(--cleo-accent) 45%, #fff); }
.cleo-screen.cleo-screen-done { opacity: 0; pointer-events: none; }
.cleo-screen-body { display: flex; flex-direction: column; align-items: center; gap: 22px; width: min(420px, 80%); }
.cleo-screen-brand { text-align: center; font-family: '${CLEO_BRAND_FONT_FAMILY}', system-ui, -apple-system, 'Segoe UI', sans-serif; }
.cleo-screen-brand h1 { margin: 0; font-size: 24px; font-weight: 600; letter-spacing: 0.3em; }
.cleo-screen-brand small { display: block; margin-top: 8px; font-size: 11px; letter-spacing: 0.3em;
  text-transform: uppercase; opacity: 0.65; }
.cleo-screen-status { display: flex; gap: 12px; justify-content: center; min-height: 1.2em; font-size: 12px; opacity: 0.6;
  font-variant-numeric: tabular-nums; }
.cleo-screen-bar { width: 100%; height: 4px; border-radius: 2px; background: color-mix(in srgb, var(--cleo-text) 12%, transparent);
  overflow: hidden; }
.cleo-screen-bar i { display: block; height: 100%; width: var(--cleo-progress); background: var(--cleo-accent);
  transition: width 300ms ease-out; }
.cleo-logo-loader { position: relative; isolation: isolate; width: 180px; transition: --cleo-progress 300ms ease-out;
  --cleo-light: calc(var(--cleo-progress) * 1.1 - 5%); }
.cleo-logo-loader .cleo-logo-size { display: block; width: 100%; height: auto; visibility: hidden; }
.cleo-logo-loader .cleo-logo-rest, .cleo-logo-loader .cleo-logo-window { position: absolute; inset: 0; }
.cleo-logo-loader .cleo-logo-rest > img, .cleo-logo-loader .cleo-logo-window > img { display: block; width: 100%; height: 100%; }
.cleo-logo-loader .cleo-logo-px { image-rendering: pixelated; }
.cleo-logo-loader .cleo-logo-rest { opacity: 0.3;
  -webkit-mask-image: linear-gradient(90deg, transparent calc(var(--cleo-progress) * 1.1 - 10%), #000 calc(var(--cleo-progress) * 1.1));
  mask-image: linear-gradient(90deg, transparent calc(var(--cleo-progress) * 1.1 - 10%), #000 calc(var(--cleo-progress) * 1.1)); }
.cleo-logo-loader .cleo-logo-window {
  -webkit-mask-image: linear-gradient(90deg, #000 calc(var(--cleo-progress) * 1.1 - 10%), transparent calc(var(--cleo-progress) * 1.1));
  mask-image: linear-gradient(90deg, #000 calc(var(--cleo-progress) * 1.1 - 10%), transparent calc(var(--cleo-progress) * 1.1)); }
.cleo-logo-loader .cleo-logo-glow { position: absolute; inset: 0; transform: scale(1.05); filter: blur(12px);
  animation: cleo-logo-breathe 2.4s ease-in-out infinite; }
.cleo-logo-loader .cleo-logo-glow i { position: absolute; inset: 0;
  background: linear-gradient(90deg, var(--cleo-accent-dim), var(--cleo-accent) 55%, var(--cleo-accent-light)) no-repeat;
  background-size: calc(var(--cleo-progress) * 1.1) 100%;
  -webkit-mask: var(--cleo-logo) center / contain no-repeat; mask: var(--cleo-logo) center / contain no-repeat; }
.cleo-logo-loader.cleo-logo-sweep { animation: cleo-logo-sweep 1.4s ease-in-out infinite; --cleo-light: var(--cleo-sweep); }
.cleo-logo-loader.cleo-logo-sweep .cleo-logo-rest {
  -webkit-mask-image: linear-gradient(90deg, #000 calc(var(--cleo-sweep) - 25%), transparent var(--cleo-sweep), #000 calc(var(--cleo-sweep) + 25%));
  mask-image: linear-gradient(90deg, #000 calc(var(--cleo-sweep) - 25%), transparent var(--cleo-sweep), #000 calc(var(--cleo-sweep) + 25%)); }
.cleo-logo-loader.cleo-logo-sweep .cleo-logo-window {
  -webkit-mask-image: linear-gradient(90deg, transparent calc(var(--cleo-sweep) - 25%), #000 var(--cleo-sweep), transparent calc(var(--cleo-sweep) + 25%));
  mask-image: linear-gradient(90deg, transparent calc(var(--cleo-sweep) - 25%), #000 var(--cleo-sweep), transparent calc(var(--cleo-sweep) + 25%)); }
.cleo-logo-loader.cleo-logo-sweep .cleo-logo-glow { opacity: 0.85; animation: none; }
.cleo-logo-loader.cleo-logo-sweep .cleo-logo-glow i { background-image: linear-gradient(90deg, var(--cleo-accent), var(--cleo-accent-light));
  background-size: 100% 100%; }
.cleo-logo-loader .cleo-logo-backlight, .cleo-logo-loader .cleo-logo-light { position: absolute; inset: 0; pointer-events: none; }
.cleo-logo-loader .cleo-logo-backlight { filter: blur(12px); }
.cleo-logo-loader .cleo-logo-backlight i, .cleo-logo-loader .cleo-logo-light i { position: absolute; inset: 0;
  background: linear-gradient(90deg, transparent calc(var(--cleo-light) - 25%), color-mix(in srgb, var(--cleo-accent-light) 40%, rgb(110 190 255)) calc(var(--cleo-light) - 10%),
    rgb(225 232 255) var(--cleo-light), color-mix(in srgb, var(--cleo-accent-light) 30%, rgb(196 150 255)) calc(var(--cleo-light) + 10%), transparent calc(var(--cleo-light) + 25%)); }
.cleo-logo-loader .cleo-logo-backlight i { -webkit-mask: var(--cleo-logo) center / 108% 108% no-repeat; mask: var(--cleo-logo) center / 108% 108% no-repeat; }
.cleo-logo-loader .cleo-logo-light { mix-blend-mode: overlay; opacity: 0.75;
  -webkit-mask: var(--cleo-logo) center / contain no-repeat; mask: var(--cleo-logo) center / contain no-repeat; }
.cleo-logo-loader .cleo-logo-light i { filter: url(#${GLASS_FILTER_ID}); }
@keyframes cleo-logo-sweep { from { --cleo-sweep: -25%; } to { --cleo-sweep: 125%; } }
@keyframes cleo-logo-breathe { 0%, 100% { opacity: 0.65; } 50% { opacity: 1; } }
.cleo-cards { position: fixed; inset: 0; z-index: 9500; background: #000; display: flex; align-items: center;
  justify-content: center; cursor: default; }
.cleo-card { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center;
  gap: 24px; opacity: 0; color: #e5e7eb; font-family: system-ui, -apple-system, 'Segoe UI', sans-serif; }
.cleo-card img { max-width: min(60vw, 720px); max-height: 60vh; object-fit: contain; }
.cleo-card p { margin: 0; font-size: 14px; letter-spacing: 0.3em; text-transform: uppercase; opacity: 0.75;
  font-family: '${CLEO_BRAND_FONT_FAMILY}', system-ui, -apple-system, 'Segoe UI', sans-serif; }
`;
}

/**
 * The inside of a screen's root (`.cleo-screen`): the logo loader (or a plain bar without a logo), the heading
 * and subtitle, and the stage line. `sweep` starts the logo in its waiting sweep, as a page does before it knows
 * any progress; the runtime turns it into the fill on the first update.
 */
export function cleoScreenMarkup(look: ResolvedScreenLook, options: { sweep?: boolean; stage?: string } = {}): string {
    const parts: string[] = [];
    if (look.logo) {
        const { src, pixels } = look.logo;
        const sweep = !!options.sweep;
        // The fill leaves the pixels to what is still loading; the sweep's band of light is them.
        const sharp = `<img src="${escapeHtml(src)}" alt="" draggable="false">`;
        const blocky = `<img class="cleo-logo-px" src="${escapeHtml(pixels)}" alt="" draggable="false">`;
        parts.push(
            `<div class="cleo-logo-loader${sweep ? ' cleo-logo-sweep' : ''}" style="--cleo-logo:${cssUrl(src)}" aria-hidden="true">`
            + cleoGlassDefs()
            + `<div class="cleo-logo-glow"><div class="cleo-logo-window"><i></i></div></div>`
            + `<div class="cleo-logo-backlight"><i></i></div>`
            + `<img class="cleo-logo-size" src="${escapeHtml(src)}" alt="" draggable="false">`
            + `<div class="cleo-logo-rest">${sweep ? sharp : blocky}</div>`
            + `<div class="cleo-logo-window">${sweep ? blocky : sharp}</div>`
            + `<div class="cleo-logo-light"><i></i></div>`
            + `</div>`);
    }
    if (look.title || look.subtitle) {
        parts.push(`<div class="cleo-screen-brand">${look.title ? `<h1>${escapeHtml(look.title)}</h1>` : ''}`
            + `${look.subtitle ? `<small>${escapeHtml(look.subtitle)}</small>` : ''}</div>`);
    }
    parts.push(`<div class="cleo-screen-status"><span class="cleo-screen-stage"${look.showStage ? '' : ' hidden'}>${escapeHtml(options.stage ?? '')}</span>`
        + `<span class="cleo-screen-percent"${look.showPercent ? '' : ' hidden'}></span></div>`);
    if (!look.logo) parts.push(`<div class="cleo-screen-bar"><i></i></div>`);
    return `<div class="cleo-screen-body">${parts.join('')}</div>`;
}

/** What a style may say, with images as URLs (strings) or as something to resolve first (anything else). */
export interface LookStyle {
    title?: string;
    subtitle?: string;
    background?: string;
    textColor?: string;
    accent?: string;
    backgroundImage?: unknown;
    logo?: unknown;
    showStage?: boolean;
    showPercent?: boolean;
}

/** Whether an image reference is a URL (else it is a texture asset's id, or a Texture, to resolve). */
export function isImageUrl(ref: unknown): ref is string {
    return typeof ref === 'string' && (/[/:]/.test(ref) || /\.(png|jpe?g|webp|gif|svg|avif)$/i.test(ref));
}

/**
 * A style made into a look: unset fields take Cleo's defaults, the subtitle the application's name and version, the
 * logo Cleo's (`cleoLogo`). An image that is not a URL yet comes back pending (and the logo as an empty slot), for the
 * caller to resolve.
 */
export function lookFromStyle(style: LookStyle, game: { name?: string; version?: string } | null, cleoLogo: { logo: string; logoPixels: string } | null):
    { look: ResolvedScreenLook; pendingLogo: unknown; pendingBackground: unknown } {
    let logo: ResolvedScreenLook['logo'] = null;
    let pendingLogo: unknown;
    if (style.logo === undefined) logo = cleoLogo ? { src: cleoLogo.logo, pixels: cleoLogo.logoPixels } : null;
    else if (style.logo !== null && style.logo !== '') {
        if (isImageUrl(style.logo)) logo = { src: style.logo, pixels: style.logo };
        else { pendingLogo = style.logo; logo = { src: '', pixels: '' }; }
    }
    let backgroundImage: string | null = null;
    let pendingBackground: unknown;
    if (style.backgroundImage) {
        if (isImageUrl(style.backgroundImage)) backgroundImage = style.backgroundImage;
        else pendingBackground = style.backgroundImage;
    }
    return {
        look: {
            title: style.title ?? CLEO_LOOK_DEFAULTS.title,
            subtitle: style.subtitle ?? gameSubtitle(game),
            logo,
            background: style.background || CLEO_LOOK_DEFAULTS.background,
            backgroundImage,
            textColor: style.textColor || CLEO_LOOK_DEFAULTS.textColor,
            accent: style.accent || CLEO_LOOK_DEFAULTS.accent,
            showStage: style.showStage ?? true,
            showPercent: style.showPercent ?? true,
        },
        pendingLogo,
        pendingBackground,
    };
}

/** A stable text for a look, so a page's screen is adopted only when it already shows the same thing. */
export function lookSignature(look: ResolvedScreenLook): string {
    return JSON.stringify([look.title, look.subtitle, look.logo?.src ?? null, look.background, look.backgroundImage,
        look.textColor, look.accent, look.showStage, look.showPercent]);
}

/**
 * A whole screen: its root (`.cleo-screen`, carrying the look's signature and colours) around
 * {@link cleoScreenMarkup}. `fixed` puts it over the whole page (a start-up splash), else over its parent.
 */
export function cleoScreenRootHtml(look: ResolvedScreenLook, options: { id?: string; sweep?: boolean; stage?: string; fixed?: boolean } = {}): string {
    const id = options.id ? ` id="${escapeHtml(options.id)}"` : '';
    const place = options.fixed ? ';position:fixed;z-index:9000' : ';z-index:1000';
    return `<div${id} class="cleo-screen" data-cleo-look="${escapeHtml(lookSignature(look))}" style="${cleoScreenRootStyle(look)}${place}"`
        + ` role="progressbar" aria-valuemin="0" aria-valuemax="100">${cleoScreenMarkup(look, options)}</div>`;
}

/** The custom properties and background a screen's root carries, as an inline style attribute's text. */
export function cleoScreenRootStyle(look: ResolvedScreenLook): string {
    const style = [
        `--cleo-bg:${safeCssColor(look.background, CLEO_LOOK_DEFAULTS.background)}`,
        `--cleo-text:${safeCssColor(look.textColor, CLEO_LOOK_DEFAULTS.textColor)}`,
        `--cleo-accent:${safeCssColor(look.accent, CLEO_LOOK_DEFAULTS.accent)}`,
    ];
    if (look.backgroundImage) style.push(`background-image:${cssUrl(look.backgroundImage)}`);
    return style.join(';');
}
