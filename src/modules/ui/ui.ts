// `UI`: the script-facing entry to UI as a whole, beside the UI node classes: the screen stack and the focus.
import { CleoEngine } from "../../core/engine";
import type { UINode } from "../../core/scene/nodes/ui/uiNode";
import type { UIRootNode } from "../../core/scene/nodes/ui/uiRoot";
import { focusedUINode } from "../../core/scene/nodes/ui/uiFocus";
import { screenStackIfAny, topScreen, type UIScreenOptions } from "../../core/scene/nodes/ui/uiScreens";
import { unwrapScriptNode } from "../../core/scene/nodes/nodeScripting";
import { clearScreens, listScreens, popScreen, pushScreen, removeScreen } from "./screens";
import { setUIScale, uiScaleSetting } from "../../core/scene/nodes/ui/uiRoot";
import { setUIReducedMotion, uiReducedMotion } from "../../core/scene/nodes/ui/uiAnimate";
import {
    formatCurrency, formatDate, formatNumber, isRTL, setUILocale, setUITextScale, translate, uiLocale, uiStrings,
    uiTextScale,
} from "../../core/scene/nodes/ui/uiStrings";

/**
 * Menus as a stack of screens, each a UI root (a Canvas): open one over the application with `push`, close it with
 * `pop`. While a screen is open the focus moves inside the top one, by the UI map's Navigate, Submit and Cancel; it
 * takes the application's input, frees the cursor and takes the clicks over it, as its options say, and gives each back
 * when it closes (whichever closes last).
 *
 *   UI.screens.push(this.getNode('Pause Menu'))          // a root in the scene, shown while open
 *   UI.screens.push('Settings')                         // a template, made for the push and removed when it closes
 *   UI.screens.pop()
 */
export const screens = {
    /**
     * Open `screen` on top: a UI root in the scene, or the name of a template holding one (made for the push, removed
     * again when it closes). `options` override the root's own Screen stack settings for this push. A screen open
     * already comes to the top. Returns the screen, or null when it cannot open.
     */
    push(screen: UIRootNode | string, options?: UIScreenOptions): UIRootNode | null {
        return pushScreen(screen, options);
    },
    /** Close the top screen. Returns it, or null when none is open. */
    pop(): UIRootNode | null {
        return popScreen();
    },
    /** Close `screen` wherever it is in the stack. Returns whether it was open. */
    remove(screen: UIRootNode): boolean {
        return removeScreen(screen);
    },
    /** Close every open screen, top first. */
    clear(): void {
        clearScreens();
    },
    /** Whether `screen` is open. */
    has(screen: UIRootNode): boolean {
        const root = unwrapScriptNode(screen);
        const scene = root?.scene;
        return !!scene && !!screenStackIfAny(scene)?.some(e => e.root === root);
    },
    /** The top screen, or null. */
    get top(): UIRootNode | null {
        return topScreen(CleoEngine.instance?.scene);
    },
    /** The open screens, bottom first. */
    get list(): UIRootNode[] {
        return listScreens();
    },
};

export const UI = {
    screens,
    /** The element holding the focus, or null. Give it with `node.focus()`, take it with `node.blur()`. */
    get focused(): UINode | null {
        return focusedUINode(CleoEngine.instance?.scene);
    },
    /**
     * The player's UI scale: every screen Canvas is drawn this many times its own scale (0.25 to 4, default 1). A
     * settings menu's "UI size" slider writes it; a Canvas laid out to fit its screen keeps fitting, at the new size.
     */
    get scale(): number { return uiScaleSetting(); },
    set scale(value: number) { setUIScale(value); },
    /**
     * The player's reduced motion setting: every UI animation (`node.animate`) lands at once. A published application
     * starts with the device's own preference; a settings menu may change it.
     */
    get reducedMotion(): boolean { return uiReducedMotion(); },
    set reducedMotion(on: boolean) { setUIReducedMotion(on); },
    /**
     * The language text is shown in: one of `UI.locales` (Options, Project, Text), or `pseudo` to test a layout. Every
     * Text with a key changes with it. A published application starts in the one that best fits the player's languages.
     */
    get locale(): string { return uiLocale(); },
    set locale(value: string) { setUILocale(value); },
    /** The locales the application has text in, the default first. */
    get locales(): string[] { return uiStrings().locales.slice(); },
    /** Whether the current locale is written right to left (its Texts are laid out that way). */
    get rtl(): boolean { return isRTL(); },
    /**
     * The text of `key` in the current locale, with `{name}` replaced by `params.name`: `UI.translate('coins', {
     * count: 3 })`. A key with `.one` / `.other` rows picks the plural for `params.count`. The key itself when the
     * table has no such key.
     */
    translate(key: string, params?: Record<string, unknown>): string { return translate(key, params); },
    /** A number written the locale's way. */
    formatNumber(n: number, options?: Intl.NumberFormatOptions): string { return formatNumber(n, options); },
    /** A date (and time, as the options ask) written the locale's way. */
    formatDate(d: Date | number, options?: Intl.DateTimeFormatOptions): string { return formatDate(d, options); },
    /** An amount of money in `currency` (`'EUR'`), the locale's way. */
    formatCurrency(n: number, currency: string): string { return formatCurrency(n, currency); },
    /** The player's text size: every UI font this many times its size (0.5 to 3, default 1). A settings menu writes it. */
    get textScale(): number { return uiTextScale(); },
    set textScale(value: number) { setUITextScale(value); },
};
