import type { UIColor } from "./uiNode";

/**
 * The project's UI theme: named STYLES a UI element points at (`node.style = 'Primary Button'`), so a look is
 * authored once and every element using it follows, with TOKENS (named colours and sizes, `$accent`) the styles read,
 * per-STATE blocks (hover, pressed, focused, disabled), a transition between them and the sounds an element makes, and
 * the FONTS the application loads. One theme per project: Studio keeps it in the project's settings and a published
 * application carries it in its config.
 *
 * An element with a style takes each value from it unless it overrides that value itself: setting a styled property on
 * the element marks it overridden (`node.styleOverrides`), and `resetStyleOverride` hands it back to the style.
 */

export type UIStateName = 'hover' | 'pressed' | 'focused' | 'disabled';
export const UI_STATES: readonly UIStateName[] = ['hover', 'pressed', 'focused', 'disabled'];

/** A colour, or a token's name (`$accent`). */
export type UIColorValue = UIColor | string;
/** A number, or a token's name (`$gap`). */
export type UINumberValue = number | string;

/** The values a style sets. Every one is optional: what a style leaves out stays the element's own. */
export interface UIStyleValues {
    /** Fill: a panel's or a button's. A Text's colour is its `textColor`. */
    tint?: UIColorValue;
    /** A second colour the fill fades into, at `gradientAngle` degrees (0: downwards). Transparent: no gradient. */
    gradientColor?: UIColorValue;
    gradientAngle?: UINumberValue;
    opacity?: UINumberValue;
    borderWidth?: UINumberValue;
    borderColor?: UIColorValue;
    borderRadius?: UINumberValue;
    /** Per corner, top left, top right, bottom right, bottom left; any above 0 replaces `borderRadius`. */
    cornerRadii?: [number, number, number, number];
    padding?: [number, number, number, number];
    /** A drop shadow (a Text's: its text shadow). Transparent: none. */
    shadowColor?: UIColorValue;
    shadowOffset?: [number, number];
    shadowBlur?: UINumberValue;
    shadowSpread?: UINumberValue;
    fontFamily?: string;
    fontSize?: UINumberValue;
    fontWeight?: UINumberValue;
    /** A Text's colour, and a button's or a toggle's label colour. */
    textColor?: UIColorValue;
    letterSpacing?: UINumberValue;
    lineHeight?: UINumberValue;
}

export type UIStyleKey = keyof UIStyleValues;

/** Every value a style can set, in the order the inspector shows them. */
export const UI_STYLE_KEYS: readonly UIStyleKey[] = [
    'tint', 'gradientColor', 'gradientAngle', 'opacity', 'borderWidth', 'borderColor', 'borderRadius', 'cornerRadii',
    'padding', 'shadowColor', 'shadowOffset', 'shadowBlur', 'shadowSpread',
    'fontFamily', 'fontSize', 'fontWeight', 'textColor', 'letterSpacing', 'lineHeight',
];

/** A named style: its values, the style it builds on, and how it looks in each state. */
export interface UIStyle extends UIStyleValues {
    /** A style whose values this one starts from (and overrides). */
    extends?: string;
    /** The values that change while the element is hovered, pressed, focused or disabled. */
    states?: Partial<Record<UIStateName, UIStyleValues>>;
    /** Seconds a change of state takes to blend in. 0: at once. */
    transition?: number;
    /** Sound samples (ids) played as the pointer reaches it and as it is pressed. */
    sounds?: { hover?: string; press?: string };
}

/** A font the application loads, by the family a style or an element names. */
export interface UIFontFace {
    family: string;
    /** The font file: a `data:` URL (imported into the project) or a URL. */
    src: string;
    weight?: string;
    style?: string;
}

export interface UITheme {
    tokens?: Record<string, UIColor | number>;
    styles?: Record<string, UIStyle>;
    fonts?: UIFontFace[];
}

/** A style with its `extends` followed and its tokens replaced: the values to apply, as plain numbers and colours. */
export interface UIResolvedStyle {
    base: Partial<Record<UIStyleKey, unknown>>;
    states: Partial<Record<UIStateName, Partial<Record<UIStyleKey, unknown>>>>;
    transition: number;
    sounds: { hover?: string; press?: string };
}

let current: UITheme = {};
let version = 1;
const resolved = new Map<string, UIResolvedStyle | null>();

/** Use `theme` from now on (null: none). Every element with a style is drawn again. */
export function setUITheme(theme: UITheme | null | undefined): void {
    current = parseUITheme(theme);
    version++;
    resolved.clear();
}

/** The theme in use. */
export function uiTheme(): UITheme { return current; }

/** Moves whenever the theme is replaced: the UI layer redraws every styled element. */
export function uiThemeVersion(): number { return version; }

const isColor = (v: unknown): v is UIColor => Array.isArray(v) && v.length === 4 && v.every(x => typeof x === 'number' && isFinite(x));

/** A theme read tolerantly: unknown keys dropped, malformed entries skipped. */
export function parseUITheme(raw: unknown): UITheme {
    const o = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {};
    const tokens: Record<string, UIColor | number> = {};
    if (o.tokens && typeof o.tokens === 'object')
        for (const [k, v] of Object.entries(o.tokens as Record<string, unknown>))
            if (typeof v === 'number' && isFinite(v)) tokens[k] = v;
            else if (isColor(v)) tokens[k] = [...v] as UIColor;
    const styles: Record<string, UIStyle> = {};
    if (o.styles && typeof o.styles === 'object')
        for (const [k, v] of Object.entries(o.styles as Record<string, unknown>))
            if (v && typeof v === 'object' && k.trim()) styles[k] = v as UIStyle;
    const fonts: UIFontFace[] = Array.isArray(o.fonts)
        ? (o.fonts as unknown[]).filter((f): f is UIFontFace => !!f && typeof (f as UIFontFace).family === 'string' && typeof (f as UIFontFace).src === 'string')
        : [];
    return { tokens, styles, fonts };
}

/** The theme's token `name` (without its `$`): a colour or a number, or undefined when the theme has none. */
export function uiThemeToken(name: string): UIColor | number | undefined {
    return current.tokens?.[name];
}

/** A value with its token (`$name`) replaced; a token missing from the theme leaves the value out. */
function tokenOf(v: unknown): unknown {
    if (typeof v === 'string' && v.startsWith('$')) {
        const t = current.tokens?.[v.slice(1)];
        return t === undefined ? undefined : Array.isArray(t) ? [...t] : t;
    }
    return v;
}

function resolveValues(values: UIStyleValues | undefined): Partial<Record<UIStyleKey, unknown>> {
    const out: Partial<Record<UIStyleKey, unknown>> = {};
    if (!values) return out;
    for (const key of UI_STYLE_KEYS) {
        if (!(key in values)) continue;
        const v = tokenOf((values as Record<string, unknown>)[key]);
        if (v !== undefined && v !== null) out[key] = v;
    }
    return out;
}

/** A named style resolved against the theme in use, or null when there is none of that name. Cached. */
export function resolveUIStyle(name: string): UIResolvedStyle | null {
    if (!name) return null;
    if (resolved.has(name)) return resolved.get(name)!;
    const chain: UIStyle[] = [];
    const seen = new Set<string>();
    for (let at: string | undefined = name; at && !seen.has(at); at = current.styles?.[at]?.extends) {
        seen.add(at);
        const style = current.styles?.[at];
        if (!style) break;
        chain.unshift(style);
    }
    if (!chain.length) { resolved.set(name, null); return null; }
    const out: UIResolvedStyle = { base: {}, states: {}, transition: 0, sounds: {} };
    for (const style of chain) {
        Object.assign(out.base, resolveValues(style));
        for (const state of UI_STATES)
            if (style.states?.[state]) out.states[state] = { ...(out.states[state] ?? {}), ...resolveValues(style.states[state]) };
        if (typeof style.transition === 'number' && style.transition >= 0) out.transition = style.transition;
        if (style.sounds) out.sounds = { ...out.sounds, ...style.sounds };
    }
    resolved.set(name, out);
    return out;
}

/** The names of the theme's styles, sorted. */
export function uiStyleNames(): string[] {
    return Object.keys(current.styles ?? {}).sort((a, b) => a.localeCompare(b));
}
