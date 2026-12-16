/**
 * The application's text in every language it speaks: a STRING TABLE of keys, each with its text per locale, the locale
 * the player chose, and the helpers that write numbers, dates and plurals the locale's way (the browser's `Intl`). A
 * Text with a `textKey` shows its key's text in the current locale and changes with it. Studio keeps the table in the
 * project's settings (Options ▸ Project ▸ Text); a published application carries it in its config.
 *
 * The `pseudo` locale is for testing a layout, never shipped: every string with its letters accented and padded about a
 * third longer, so text that would be cut off in a longer language shows it now. A locale listed as right-to-left lays
 * the UI out that way (`isRTL`).
 */

import { sourceLabel, type BindingSource } from "../../../../input/inputSources";

export interface UIStringTables {
    /** The locales the application has text in (`en`, `fr`, `ar`...). The first is the default. */
    locales?: string[];
    /** The locales written right to left. */
    rtl?: string[];
    /** Each key's text by locale. `{name}` in a text is a parameter: `UI.translate('hello', { name })`. */
    entries?: Record<string, Record<string, string>>;
}

export const PSEUDO_LOCALE = 'pseudo';

let tables: Required<UIStringTables> = { locales: [], rtl: [], entries: {} };
let locale = '';
let version = 1;

/** Use `raw` as the application's string tables (null: none). Text with a key redraws. */
export function setUIStrings(raw: UIStringTables | null | undefined): void {
    const o = raw && typeof raw === 'object' ? raw : {};
    const locales = Array.isArray(o.locales) ? o.locales.filter((l): l is string => typeof l === 'string' && !!l.trim()) : [];
    const rtl = Array.isArray(o.rtl) ? o.rtl.filter((l): l is string => typeof l === 'string') : [];
    const entries: Record<string, Record<string, string>> = {};
    if (o.entries && typeof o.entries === 'object')
        for (const [key, row] of Object.entries(o.entries))
            if (row && typeof row === 'object') {
                const clean: Record<string, string> = {};
                for (const [l, text] of Object.entries(row)) if (typeof text === 'string') clean[l] = text;
                entries[key] = clean;
            }
    tables = { locales, rtl, entries };
    if (!locale || (!locales.includes(locale) && locale !== PSEUDO_LOCALE))
        locale = hostLocale && locales.includes(hostLocale) ? hostLocale : locales[0] ?? '';
    version++;
}

export function uiStrings(): Required<UIStringTables> { return tables; }

/** Moves whenever the table or the locale changes: every Text with a key redraws. */
export function uiStringsVersion(): number { return version; }

/** The locale text is shown in. */
export function uiLocale(): string { return locale; }

/** Show text in `next` (one of the table's locales, or `pseudo`). Every Text with a key redraws. */
export function setUILocale(next: string): void {
    const l = String(next ?? '').trim();
    if (l === locale) return;
    locale = l;
    version++;
}

let hostLocale = '';

/**
 * The locale a play session starts in, as the host chooses it: Studio's preview locale, or a published application's
 * match for the player's languages ({@link matchUILocale}). Shown at once; {@link resetUILocale} comes back to it.
 */
export function setUIHostLocale(next: string): void {
    hostLocale = String(next ?? '').trim();
    resetUILocale();
}

/** Back to the host's locale (the table's first when the host chose none, or one the table lacks). */
export function resetUILocale(): void {
    const usable = hostLocale && (hostLocale === PSEUDO_LOCALE || tables.locales.includes(hostLocale));
    setUILocale(usable ? hostLocale : tables.locales[0] ?? '');
}

/**
 * Of the table's locales, the one that best fits the player's languages, in their order (`navigator.languages`): the
 * same tag (`pt-BR`), else the same language (`pt`). The table's first when none fits.
 */
export function matchUILocale(preferred: readonly string[]): string {
    const lower = tables.locales.map(l => l.toLowerCase());
    for (const want of preferred) {
        const w = String(want).toLowerCase();
        const exact = lower.indexOf(w);
        if (exact >= 0) return tables.locales[exact];
        const lang = w.split('-')[0];
        const near = lower.findIndex(l => l === lang || l.split('-')[0] === lang);
        if (near >= 0) return tables.locales[near];
    }
    return tables.locales[0] ?? '';
}

/** Whether `l` (the current locale by default) is written right to left. */
export function isRTL(l: string = locale): boolean { return tables.rtl.includes(l); }

/**
 * A string as the pseudo locale shows it: its letters accented, padded a third longer, bracketed. Parameters (`{name}`)
 * and rich text tags (`<b>`) are kept as they are.
 */
export function pseudoLocalize(text: string): string {
    const map: Record<string, string> = { a: 'á', e: 'é', i: 'í', o: 'ö', u: 'ü', c: 'ç', n: 'ñ', y: 'ý', A: 'Å', E: 'É', I: 'Î', O: 'Ö', U: 'Ü', C: 'Ç', N: 'Ñ' };
    let out = '';
    let kept = '';
    for (const ch of text) {
        if (!kept && (ch === '{' || ch === '<')) kept = ch === '{' ? '}' : '>';
        out += kept ? ch : (map[ch] ?? ch);
        if (ch === kept) kept = '';
    }
    const pad = '~'.repeat(Math.ceil(text.length / 3));
    return `[${out}${pad}]`;
}

/**
 * The text of `key` in the current locale (falling back to the default locale's, then to `fallback`, then to the key),
 * with `{name}` replaced by `params.name`. A key with `.one`, `.few`, `.other`... rows picks the plural form for
 * `params.count` the locale's way.
 */
export function translate(key: string, params?: Record<string, unknown>, fallback?: string): string {
    const pseudo = locale === PSEUDO_LOCALE;
    const base = tables.locales[0] ?? '';
    const pick = (k: string): string | undefined => {
        const row = tables.entries[k];
        if (!row) return undefined;
        return (!pseudo && row[locale] !== undefined) ? row[locale] : row[base];
    };
    let text: string | undefined;
    const count = params?.count;
    if (typeof count === 'number') {
        let form = 'other';
        try { form = new Intl.PluralRules(pseudo || !locale ? undefined : locale).select(count); } catch { /* an unknown locale */ }
        text = pick(`${key}.${form}`) ?? pick(`${key}.other`);
    }
    text ??= pick(key) ?? fallback ?? key;
    // Pseudo-localized before the parameters go in: a player's name is shown as it is.
    if (pseudo) text = pseudoLocalize(text);
    if (params) text = text.replace(/\{(\w+)\}/g, (m, name: string) => name in params ? formatValue(params[name]) : m);
    return text;
}

/**
 * The string table key naming a key, a button or a stick: `input.key.ShiftLeft`, `input.mouse.left`, `input.gamepad.a`,
 * `input.gamepadAxis.leftX`, `input.touch.tap`, `input.virtual.jump`, `input.pointer.deltaX`.
 */
export function inputLabelKey(source: BindingSource): string {
    switch (source.device) {
        case 'key': return `input.key.${source.code}`;
        case 'mouse': return `input.mouse.${source.button}`;
        case 'pointer': return `input.pointer.${source.axis}`;
        case 'gamepad': return `input.gamepad.${source.button}`;
        case 'gamepadAxis': return `input.gamepadAxis.${source.axis}`;
        case 'touch': return `input.touch.${source.gesture}`;
        case 'virtual': return `input.virtual.${source.control}`;
    }
}

/**
 * How a key, a button or a stick reads to the player, in their language: the strings' text for its
 * {@link inputLabelKey} when the application has one (`input.key.ShiftLeft`: "Mayús izq."), else its own name ("Left
 * Shift"). What key caps and Key Captures show.
 */
export function inputLabel(source: BindingSource): string {
    const own = sourceLabel(source);
    return translate(inputLabelKey(source), undefined, own);
}

function formatValue(v: unknown): string {
    return typeof v === 'number' ? formatNumber(v) : String(v);
}

const intlLocale = () => (locale && locale !== PSEUDO_LOCALE ? locale : undefined);

/** A number written the locale's way: `1,234.5` or `1 234,5`. */
export function formatNumber(n: number, options?: Intl.NumberFormatOptions): string {
    try { return new Intl.NumberFormat(intlLocale(), options).format(n); } catch { return String(n); }
}

/** A date (and time, with the options asking for it) written the locale's way. */
export function formatDate(d: Date | number, options?: Intl.DateTimeFormatOptions): string {
    try { return new Intl.DateTimeFormat(intlLocale(), options).format(d); } catch { return String(d); }
}

/** An amount of money in `currency` (`'EUR'`), the locale's way. */
export function formatCurrency(n: number, currency: string): string {
    return formatNumber(n, { style: 'currency', currency });
}

/** The player's text size (an accessibility setting): every UI font this many times its size. 0.5 to 3, default 1. */
let textScale = 1;
export function setUITextScale(scale: number): void {
    const s = Number.isFinite(scale) && scale > 0 ? Math.min(3, Math.max(0.5, scale)) : 1;
    if (s === textScale) return;
    textScale = s;
    version++;
}
export function uiTextScale(): number { return textScale; }
