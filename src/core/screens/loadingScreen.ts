// The screen an application shows while it loads: as it starts (its splash) and while `App.loadScene` switches scenes.
// Cleo's look by default (cleoLook.ts): the logo filling with progress, CLEO ENGINE, and the application's name and
// version. An application restyles it with `LoadingScreen.style()`, or replaces it with a screen of its own
// (`LoadingScreen.use()`); the project's Splash and loading settings in Studio are the style it starts from.
//
// HOST-level DOM, not scene UI: a scene switch disposes the outgoing scene halfway through, and the incoming one has
// not parsed yet; only something outside both stays on screen across the swap. The published player adopts the
// screen its index.html already shows (Publish wrote the same markup there), so the first paint and what the engine
// drives are one element.

import { Logger } from '../logger';
import { assetRefOf } from '../properties/fieldRefs';
import { onScriptModulesReset } from '../scripting/scriptRuntime';
import type { Texture } from '../../graphics/texture';
import {
    cleoFontFace, cleoScreenCss, cleoScreenRootHtml, isImageUrl, lookFromStyle, lookSignature, type ResolvedScreenLook,
} from './cleoLook';

export { lookSignature };

/** An image for a screen: a Texture (a script field's), a texture asset's id, or a URL. */
export type ImageRef = Texture | string;

/** What a loading screen looks like. Unset fields keep the project's settings, then Cleo's defaults. */
export interface LoadingScreenStyle {
    /** The heading. Default: CLEO ENGINE. '' hides it. */
    title?: string;
    /** Under the heading. Default: the application's name and version, `Name (1.0.2)`. '' hides it. */
    subtitle?: string;
    /** CSS colours: the background, the text, and the glow's and bar's. */
    background?: string;
    textColor?: string;
    accent?: string;
    /** A picture covering the screen, behind everything. null for none. */
    backgroundImage?: ImageRef | null;
    /** The logo that fills with progress. Default: Cleo's. null for no logo: a plain bar instead. */
    logo?: ImageRef | null;
    /** The line under the logo: the stage's name, and the percentage. Both shown by default. */
    showStage?: boolean;
    showPercent?: boolean;
}

/** What a screen is shown for. */
export interface LoadingScreenInfo {
    /** `startup`: the application is starting (its splash). `scene`: `App.loadScene` is switching scenes. */
    kind: 'startup' | 'scene';
    /** The load's title: `loadingScreen: { title }`, else 'Loading'. */
    title: string;
    /** The scene being loaded (a scene switch). */
    scene?: string;
    /** The application's name and version, as published. */
    game: { name: string; version: string };
}

/** A screen as the engine drives it. */
export interface LoadingScreenView {
    /** Progress, 0..1 (it never goes backwards), and the stage's name. */
    update(fraction: number, stage: string): void;
    /** The load is done: animate out if you like, then remove what you added. */
    close(): void | Promise<void>;
}

/**
 * Builds a screen of your own into `container`: an element covering the application (the page for the splash, the
 * application's view for a scene switch), already on the page and empty. Return how the engine drives it.
 */
export type LoadingScreenFactory = (container: HTMLElement, info: LoadingScreenInfo) => LoadingScreenView;

let baseStyle: LoadingScreenStyle = {};
let scriptStyle: LoadingScreenStyle = {};
let factory: LoadingScreenFactory | null = null;
let game = { name: '', version: '' };
/** Where Cleo's logo, its pixelated copy and (optionally) the brand typeface are served. */
export interface ScreenAssets { logo: string; logoPixels: string; font?: string }

let assets: ScreenAssets | null = null;
let imageResolver: ((id: string) => Promise<string | null>) | null = null;
let resolverWaiters: (() => void)[] = [];
const resetHooks = new Set<() => void>();

/** Merges defined fields only, so `{ title: undefined }` keeps the title. */
function merged(into: LoadingScreenStyle, style: LoadingScreenStyle | null | undefined): LoadingScreenStyle {
    const out: LoadingScreenStyle = { ...into };
    for (const [k, v] of Object.entries(style ?? {})) if (v !== undefined) (out as Record<string, unknown>)[k] = v;
    return out;
}

/**
 * The loading screen, for scripts: `import { LoadingScreen } from 'cleo'`. Restyle Cleo's screen with `style()`, or
 * hand over one of your own with `use()`. Set it from the startup script (Options ▸ Project ▸ Published application) to
 * change the application's splash too; from any other script, it applies to the next `App.loadScene`.
 */
export const LoadingScreen = {
    /** Changes the look: the fields given are merged over the current ones. */
    style(style: LoadingScreenStyle): void {
        scriptStyle = merged(scriptStyle, style);
    },
    /** Shows `factory`'s screen instead of Cleo's (null: Cleo's again). A factory that throws falls back to Cleo's. */
    use(screen: LoadingScreenFactory | null): void {
        factory = typeof screen === 'function' ? screen : null;
    },
    /** Back to the project's settings: forgets `style()` and `use()`. */
    reset(): void {
        scriptStyle = {};
        factory = null;
    },
    /** The style in effect: the project's settings with `style()` over them. */
    get current(): Readonly<LoadingScreenStyle> {
        return merged(baseStyle, scriptStyle);
    },
    /** Whether a screen of the application's own (`use`) is in place. */
    get custom(): boolean {
        return factory !== null;
    },
};

/** Host: the application's name and version, for the default subtitle and `LoadingScreenInfo.game`. */
export function setGameIdentity(identity: { name?: string; version?: string } | null): void {
    game = { name: identity?.name ?? '', version: identity?.version ?? '' };
}

/** Host: the application's name and version as set. */
export function gameIdentity(): { name: string; version: string } {
    return { ...game };
}

/** Host: the style the project's settings give (Studio: Options ▸ Project ▸ Published application ▸ Splash and loading). */
export function setBaseScreenStyle(style: LoadingScreenStyle | null): void {
    baseStyle = merged({}, style);
}

/** Host: where Cleo's logo, its pixelated copy and the brand typeface (the wordmarks') are served (each host its own). */
export function setScreenAssets(urls: ScreenAssets | null): void {
    assets = urls ? { ...urls } : null;
}

/** Host: Cleo's logo and typeface URLs, or null where none are served. */
export function screenAssets(): ScreenAssets | null {
    return assets ? { ...assets } : null;
}

/**
 * Host: how a texture asset's id becomes an image URL (the player reads it from game.bin, Studio from its texture
 * store). Screens opened before there is one show their images once it is set.
 */
export function setImageResolver(resolver: ((id: string) => Promise<string | null>) | null): void {
    imageResolver = resolver;
    if (resolver) {
        const waiting = resolverWaiters;
        resolverWaiters = [];
        for (const wake of waiting) wake();
    }
}

/** Host: forget what scripts set (style, factory, start-up cards): a new Play, or an application starting. */
export function resetScreens(): void {
    LoadingScreen.reset();
    for (const hook of resetHooks) hook();
}

/** @internal What else resetScreens clears (the splash cards register theirs). */
export function onResetScreens(hook: () => void): void {
    resetHooks.add(hook);
}

// What scripts set lasts as long as their modules: a new Play, or an application starting, clears both.
onScriptModulesReset(resetScreens);

/** An image reference as a URL, or null: a texture id waits for the host's resolver. */
export async function resolveImageRef(ref: ImageRef | null | undefined): Promise<string | null> {
    if (!ref) return null;
    let id: string | null = null;
    if (typeof ref === 'string') {
        if (isImageUrl(ref)) return ref;
        id = ref;
    } else {
        id = assetRefOf(ref)?.id ?? null;
        if (!id) {
            const data = (ref as { data?: unknown }).data as { src?: string } | null | undefined;
            return typeof data?.src === 'string' && data.src ? data.src : null;
        }
    }
    if (!imageResolver) await new Promise<void>(resolve => resolverWaiters.push(resolve));
    try { return (await imageResolver?.(id)) ?? null; } catch { return null; }
}

/**
 * The look with every choice made, for what can be decided now: images given as URLs (and Cleo's logo) are in;
 * those that need resolving come back in `pending`.
 */
export function resolveLook(style: LoadingScreenStyle = LoadingScreen.current, identity = game):
    { look: ResolvedScreenLook; pending: { logo?: ImageRef; backgroundImage?: ImageRef } } {
    const { look, pendingLogo, pendingBackground } = lookFromStyle(style, identity, assets);
    const pending: { logo?: ImageRef; backgroundImage?: ImageRef } = {};
    if (pendingLogo !== undefined) pending.logo = pendingLogo as ImageRef;
    if (pendingBackground !== undefined) pending.backgroundImage = pendingBackground as ImageRef;
    return { look, pending };
}

/** Wraps a view so its progress never goes backwards and a failing custom view cannot break the load. */
export function steadyView(view: LoadingScreenView, onError: (e: unknown) => void = e => Logger.error(`Loading screen: ${String(e)}`, 'Script')): LoadingScreenView {
    let shown = 0;
    let closed = false;
    return {
        update(fraction, stage) {
            if (closed) return;
            shown = Math.max(shown, Math.min(1, Math.max(0, Number.isFinite(fraction) ? fraction : 0)));
            try { view.update(shown, stage ?? ''); } catch (e) { onError(e); }
        },
        async close() {
            if (closed) return;
            closed = true;
            try { await view.close(); } catch (e) { onError(e); }
        },
    };
}

const NOOP_VIEW: LoadingScreenView = { update() { }, close() { } };

const STYLE_ID = 'cleo-screen-style';

const FONT_STYLE_ID = 'cleo-screen-font';

/**
 * The screens' shared styles, once per page (a published page already has them, under the same id), and the brand
 * typeface's face where the host serves it (again only when the page does not already load it from there).
 */
export function ensureScreenStyles(): void {
    if (typeof document === 'undefined') return;
    if (!document.getElementById(STYLE_ID)) {
        const style = document.createElement('style');
        style.id = STYLE_ID;
        style.textContent = cleoScreenCss();
        document.head.appendChild(style);
    }
    const font = assets?.font;
    if (!font) return;
    let face = document.getElementById(FONT_STYLE_ID);
    if (face?.getAttribute('data-url') === font) return;
    if (!face) {
        face = document.createElement('style');
        face.id = FONT_STYLE_ID;
        document.head.appendChild(face);
    }
    face.setAttribute('data-url', font);
    face.textContent = cleoFontFace(font);
}

/** A Cleo screen's root element, parsed from its markup (the HTML parser decodes the escaped inline style). */
function buildRoot(look: ResolvedScreenLook, options: { id?: string; sweep?: boolean; stage?: string; fixed?: boolean }): HTMLElement {
    const template = document.createElement('template');
    template.innerHTML = cleoScreenRootHtml(look, options);
    return template.content.firstElementChild as HTMLElement;
}

/** The logo loader's layers switched from the waiting sweep to the fill (rest pixelated, window sharp). */
function toFill(loader: Element): void {
    if (!loader.classList.contains('cleo-logo-sweep')) return;
    const imgs = loader.querySelectorAll<HTMLImageElement>('.cleo-logo-rest > img, .cleo-logo-window > img');
    const sharp = loader.querySelector<HTMLImageElement>('.cleo-logo-size')?.getAttribute('src') ?? '';
    const pixels = loader.querySelector<HTMLImageElement>('img.cleo-logo-px')?.getAttribute('src') ?? sharp;
    const [rest, window_] = [imgs[0], imgs[1]];
    if (rest) { rest.src = pixels; rest.classList.add('cleo-logo-px'); }
    if (window_) { window_.src = sharp; window_.classList.remove('cleo-logo-px'); }
    loader.classList.remove('cleo-logo-sweep');
}

/** Cleo's screen in `root`: what update and close do to it, and its images filled in as they resolve. */
function driveCleoScreen(root: HTMLElement, pending: { logo?: ImageRef; backgroundImage?: ImageRef }): LoadingScreenView {
    const loader = root.querySelector('.cleo-logo-loader');
    const stageEl = root.querySelector<HTMLElement>('.cleo-screen-stage');
    const percentEl = root.querySelector<HTMLElement>('.cleo-screen-percent');
    if (pending.logo !== undefined && loader) {
        (loader as HTMLElement).style.visibility = 'hidden';
        void resolveImageRef(pending.logo).then(url => {
            if (!url) { loader.remove(); return; }
            loader.querySelectorAll<HTMLImageElement>("img").forEach(img => { img.src = url; });
            (loader as HTMLElement).style.setProperty('--cleo-logo', `url("${url.replace(/["\\]/g, '\\$&')}")`);
            (loader as HTMLElement).style.visibility = '';
        });
    }
    if (pending.backgroundImage !== undefined) {
        void resolveImageRef(pending.backgroundImage).then(url => {
            if (url) root.style.backgroundImage = `url("${url.replace(/["\\]/g, '\\$&')}")`;
        });
    }
    return {
        update(fraction, stage) {
            if (loader && fraction > 0) toFill(loader);
            root.style.setProperty('--cleo-progress', `${(fraction * 100).toFixed(1)}%`);
            root.setAttribute('aria-valuenow', String(Math.round(fraction * 100)));
            if (stageEl && stage) stageEl.textContent = stage;
            if (percentEl) percentEl.textContent = `${Math.round(fraction * 100)}%`;
        },
        close() {
            root.classList.add('cleo-screen-done');
            return new Promise<void>(resolve => setTimeout(() => { root.remove(); resolve(); }, 450));
        },
    };
}

export interface OpenScreenOptions {
    /**
     * The page's own screen to take over (the published player's #cleo-loading): kept when it already shows this
     * look, else replaced in place. Removed when the application's own screen (`use`) is shown instead.
     */
    adopt?: HTMLElement | null;
    /** Cleo's screen whatever a script set (showLoadingOverlay). */
    forceDefault?: boolean;
}

/**
 * Host: shows the loading screen for a load over `host` (the page's body for the start-up, the application's view for a
 * scene switch), until the view's `close()`. A no-op without a DOM or a host element.
 */
export function openScreen(kind: LoadingScreenInfo['kind'], load: { title?: string; scene?: string }, host: HTMLElement | null | undefined, options: OpenScreenOptions = {}): LoadingScreenView {
    if (!host || typeof document === 'undefined') return NOOP_VIEW;
    const info: LoadingScreenInfo = { kind, title: load.title ?? 'Loading', scene: load.scene, game: gameIdentity() };
    const fixed = kind === 'startup';
    // A scene's screen is placed against the application's view, which a static element would not be.
    if (!fixed && getComputedStyle(host).position === 'static') host.style.position = 'relative';
    ensureScreenStyles();

    if (factory && !options.forceDefault) {
        const container = document.createElement('div');
        container.className = 'cleo-screen-custom';
        Object.assign(container.style, { position: fixed ? 'fixed' : 'absolute', inset: '0', zIndex: fixed ? '9000' : '1000' } as Partial<CSSStyleDeclaration>);
        host.appendChild(container);
        try {
            const view = factory(container, info);
            if (!view || typeof view.update !== 'function') throw new Error('the factory returned no { update, close }');
            options.adopt?.remove();
            return steadyView({
                update: (f, s) => view.update(f, s),
                async close() { try { await view.close?.(); } finally { container.remove(); } },
            });
        } catch (e) {
            container.remove();
            Logger.error(`LoadingScreen.use: the application's loading screen failed, so Cleo's is shown (${e instanceof Error ? e.message : String(e)})`, 'Script');
        }
    }

    // A load's own title (App.loadScene's `{ title }`) is the line under the heading for this screen, in place of
    // the application's name: the stage line under the logo goes on to name each step.
    const style = merged(baseStyle, options.forceDefault ? {} : scriptStyle);
    if (load.title) style.subtitle = load.title;
    const { look, pending } = resolveLook(style);
    let root: HTMLElement;
    const adopt = options.adopt;
    if (adopt && adopt.isConnected && adopt.getAttribute('data-cleo-look') === lookSignature(look) && !pending.logo && !pending.backgroundImage) {
        root = adopt;
    } else {
        root = buildRoot(look, { id: adopt?.id || undefined, sweep: false, stage: info.title, fixed });
        if (adopt && adopt.isConnected) adopt.replaceWith(root);
        else host.appendChild(root);
    }
    return steadyView(driveCleoScreen(root, pending));
}
