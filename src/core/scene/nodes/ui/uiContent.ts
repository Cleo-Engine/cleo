import { Node } from "../node";
import { UINode, numTuple } from "./uiNode";
import type { UIImageFit, UITextAlign, UITextVAlign } from "./uiNode";
import type { UIStyleKey } from "./uiTheme";
import { PSEUDO_LOCALE, pseudoLocalize, translate, uiLocale } from "./uiStrings";

/** What a Text does with text that does not fit its rect: overflows it, is cut at its edge, or ends in an ellipsis. */
export type UITextOverflow = 'visible' | 'clip' | 'ellipsis';
const OVERFLOWS: readonly UITextOverflow[] = ['visible', 'clip', 'ellipsis'];

/** A Text's key parameters as stored: strings and finite numbers by name, or null for none. */
function cleanParams(v: unknown): Readonly<Record<string, string | number>> | null {
    if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
    const out: Record<string, string | number> = {};
    for (const [name, value] of Object.entries(v as Record<string, unknown>)) {
        if (typeof value === 'string' || (typeof value === 'number' && Number.isFinite(value))) out[name] = value;
    }
    return Object.keys(out).length ? out : null;
}

function sameParams(a: Readonly<Record<string, string | number>> | null, b: Readonly<Record<string, string | number>> | null): boolean {
    if (a === b) return true;
    if (!a || !b) return false;
    const keys = Object.keys(a);
    return keys.length === Object.keys(b).length && keys.every(k => a[k] === b[k]);
}

/**
 * UI elements that display content: Text and Image.
 */

export class UITextNode extends UINode {
    private _text: string = 'Text';
    private _fontSize: number = 16;
    private _fontFamily: string = '';
    private _fontWeight: number = 400;
    private _align: UITextAlign = 'left';
    private _vAlign: UITextVAlign = 'top';
    private _wrap: boolean = true;
    private _lineHeight: number = 1.2;
    private _letterSpacing: number = 0;
    private _textKey: string = '';
    private _textParams: Readonly<Record<string, string | number>> | null = null;
    private _richText: boolean = false;
    private _overflow: UITextOverflow = 'visible';
    private _maxLines: number = 0;
    private _shrinkToFit: boolean = false;
    private _minFontSize: number = 8;
    private _announce: boolean = false;

    constructor(name: string = 'text', id?: string) {
        super(name, 'uiText', id);
        this._offsetMax = [200, 24];
    }

    /**
     * A key of the application's string table: the Text shows that key's text in the player's language (Options,
     * Project, Text), and changes with it; `text` is what shows when the table has no such key. Empty: `text` as
     * written.
     */
    public get textKey(): string { return this._textKey; }
    public set textKey(v: string) { const p = this._textKey; this._textKey = String(v ?? '').trim(); this._touch(); this._notifyChange('component', 'textKey', p, this._textKey); }
    /**
     * The values its key's `{name}` placeholders take, as `UI.translate` would fill them: `{ count: 3 }` shows
     * "3 diamonds", a `count` picking the plural form. It shows them in whatever language the player switches to.
     * Assigning the same values again does nothing.
     */
    public get textParams(): Readonly<Record<string, string | number>> | null { return this._textParams; }
    public set textParams(v: Readonly<Record<string, string | number>> | null) {
        const next = cleanParams(v);
        if (sameParams(next, this._textParams)) return;
        const p = this._textParams;
        this._textParams = next;
        this._touch();
        this._notifyChange('component', 'textParams', p, next);
    }
    /** What it shows: its key's text in the player's language when it has a key, else its text. */
    public get displayText(): string {
        if (this._textKey) return translate(this._textKey, this._textParams ?? undefined, this._text);
        // The pseudo locale shows every text the way it would a translated one, to test the layout.
        return uiLocale() === PSEUDO_LOCALE && this._text ? pseudoLocalize(this._text) : this._text;
    }
    /** Its text takes the allow-listed tags: <b>, <i>, <u>, <s>, <color=...>, <size=...>, <action=Jump>, <br>. */
    public get richText(): boolean { return this._richText; }
    public set richText(v: boolean) { const p = this._richText; this._richText = !!v; this._touch(); this._notifyChange('component', 'richText', p, this._richText); }
    /** Text that does not fit its rect: overflows it (`visible`), is cut (`clip`), or ends in `…` (`ellipsis`). */
    public get overflow(): UITextOverflow { return this._overflow; }
    public set overflow(v: UITextOverflow) { const p = this._overflow; this._overflow = OVERFLOWS.includes(v) ? v : 'visible'; this._touch(); this._notifyChange('component', 'overflow', p, this._overflow); }
    /** The most lines it shows, the last ending in `…` with `overflow: 'ellipsis'`. 0: as many as fit. */
    public get maxLines(): number { return this._maxLines; }
    public set maxLines(v: number) { const p = this._maxLines; this._maxLines = Math.max(0, Math.floor(Number(v) || 0)); this._touch(); this._notifyChange('component', 'maxLines', p, this._maxLines); }
    /** Its font shrinks, down to `minFontSize`, until its text fits its rect. */
    public get shrinkToFit(): boolean { return this._shrinkToFit; }
    public set shrinkToFit(v: boolean) { const p = this._shrinkToFit; this._shrinkToFit = !!v; this._touch(); this._notifyChange('component', 'shrinkToFit', p, this._shrinkToFit); }
    public get minFontSize(): number { return this._minFontSize; }
    public set minFontSize(v: number) { const p = this._minFontSize; this._minFontSize = Math.max(1, Number(v) || 1); this._touch(); this._notifyChange('component', 'minFontSize', p, this._minFontSize); }
    /** Assistive tech reads it out whenever it changes (a live region): a score, a warning, a subtitle. */
    public get announce(): boolean { return this._announce; }
    public set announce(v: boolean) { const p = this._announce; this._announce = !!v; this._touch(); this._notifyChange('component', 'announce', p, this._announce); }

    public get text(): string { return this._text; }
    public set text(v: string) {
        const next = String(v ?? '');
        if (next === this._text) return;   // scripts rewrite this every frame; only a real change counts
        const p = this._text;
        this._text = next;
        this._touch();
        this._notifyChange('component', 'text', p, next);
    }
    public get fontSize(): number { return this._styled('fontSize', this._fontSize); }
    public set fontSize(v: number) { const p = this._fontSize; this._fontSize = Math.max(1, v); this._touch(); this._notifyChange('component', 'fontSize', p, this._fontSize); }
    public get fontFamily(): string { return this._styled('fontFamily', this._fontFamily); }
    public set fontFamily(v: string) { const p = this._fontFamily; this._fontFamily = v ?? ''; this._touch(); this._notifyChange('component', 'fontFamily', p, this._fontFamily); }
    public get fontWeight(): number { return this._styled('fontWeight', this._fontWeight); }
    public set fontWeight(v: number) { const p = this._fontWeight; this._fontWeight = v; this._touch(); this._notifyChange('component', 'fontWeight', p, v); }
    public get align(): UITextAlign { return this._align; }
    public set align(v: UITextAlign) { const p = this._align; this._align = v; this._touch(); this._notifyChange('component', 'align', p, v); }
    public get vAlign(): UITextVAlign { return this._vAlign; }
    public set vAlign(v: UITextVAlign) { const p = this._vAlign; this._vAlign = v; this._touch(); this._notifyChange('component', 'vAlign', p, v); }
    public get wrap(): boolean { return this._wrap; }
    public set wrap(v: boolean) { const p = this._wrap; this._wrap = v; this._touch(); this._notifyChange('component', 'wrap', p, v); }
    public get lineHeight(): number { return this._styled('lineHeight', this._lineHeight); }
    public set lineHeight(v: number) { const p = this._lineHeight; this._lineHeight = Math.max(0, v); this._touch(); this._notifyChange('component', 'lineHeight', p, this._lineHeight); }
    /** Extra space between letters, in em (0.3 spreads a wordmark); negative tightens. */
    public get letterSpacing(): number { return this._styled('letterSpacing', this._letterSpacing); }
    public set letterSpacing(v: number) {
        const p = this._letterSpacing;
        this._letterSpacing = Number.isFinite(+v) ? Math.min(2, Math.max(-0.5, +v)) : 0;
        this._touch();
        this._notifyChange('component', 'letterSpacing', p, this._letterSpacing);
    }

    /** @internal A Text's colour is its text's: a style's `textColor`, and its own font values. */
    protected _styleKeyOf(prop: string): string { return prop === 'tint' ? 'textColor' : prop; }

    /** @internal */
    protected _ownStyleValue(key: UIStyleKey): unknown {
        switch (key) {
            case 'textColor': return this._tint;
            case 'tint': return undefined;
            case 'fontFamily': return this._fontFamily;
            case 'fontSize': return this._fontSize;
            case 'fontWeight': return this._fontWeight;
            case 'letterSpacing': return this._letterSpacing;
            case 'lineHeight': return this._lineHeight;
            default: return super._ownStyleValue(key);
        }
    }

    /** @internal */
    protected _serializeUIPayload(): any {
        return {
            text: this._text, fontSize: this._fontSize, fontFamily: this._fontFamily,
            fontWeight: this._fontWeight, align: this._align, vAlign: this._vAlign,
            wrap: this._wrap, lineHeight: this._lineHeight,
            // Only when set: a text saved before the field, or without spacing, keeps its exact payload.
            ...(this._letterSpacing !== 0 ? { letterSpacing: this._letterSpacing } : {}),
            ...(this._textKey ? { textKey: this._textKey } : {}),
            ...(this._textParams ? { textParams: { ...this._textParams } } : {}),
            ...(this._richText ? { richText: true } : {}),
            ...(this._overflow !== 'visible' ? { overflow: this._overflow } : {}),
            ...(this._maxLines > 0 ? { maxLines: this._maxLines } : {}),
            ...(this._shrinkToFit ? { shrinkToFit: true, minFontSize: this._minFontSize } : {}),
            ...(this._announce ? { announce: true } : {}),
        };
    }

    /** @internal */
    protected _parsePayload(ui: any): void {
        if (typeof ui.text === 'string') this._text = ui.text;
        if (typeof ui.fontSize === 'number') this._fontSize = Math.max(1, ui.fontSize);
        if (typeof ui.fontFamily === 'string') this._fontFamily = ui.fontFamily;
        if (typeof ui.fontWeight === 'number') this._fontWeight = ui.fontWeight;
        if (ui.align === 'left' || ui.align === 'center' || ui.align === 'right') this._align = ui.align;
        if (ui.vAlign === 'top' || ui.vAlign === 'middle' || ui.vAlign === 'bottom') this._vAlign = ui.vAlign;
        if (typeof ui.wrap === 'boolean') this._wrap = ui.wrap;
        if (typeof ui.lineHeight === 'number') this._lineHeight = Math.max(0, ui.lineHeight);
        if (typeof ui.letterSpacing === 'number' && Number.isFinite(ui.letterSpacing)) this._letterSpacing = Math.min(2, Math.max(-0.5, ui.letterSpacing));
        this._textKey = typeof ui.textKey === 'string' ? ui.textKey : '';
        this._textParams = cleanParams(ui.textParams);
        this._richText = ui.richText === true;
        this._overflow = OVERFLOWS.includes(ui.overflow) ? ui.overflow : 'visible';
        this._maxLines = typeof ui.maxLines === 'number' ? Math.max(0, Math.floor(ui.maxLines)) : 0;
        this._shrinkToFit = ui.shrinkToFit === true;
        if (typeof ui.minFontSize === 'number') this._minFontSize = Math.max(1, ui.minFontSize);
        this._announce = ui.announce === true;
    }

    public static parse(parent: Node, json: any): void {
        UINode._parseUI(new UITextNode(json.name, json.id), parent, json);
    }
}

/**
 * A textured quad.
 *
 * `textureId` references the engine's texture store, never a raw URL or data URI: that is what makes a
 * UI image participate in asset hashing, resync and the publish pass that packs referenced textures.
 */
export class UIImageNode extends UINode {
    private _textureId: string | null = null;
    private _fit: UIImageFit = 'fill';
    private _uvRect: [number, number, number, number] = [0, 0, 1, 1];
    private _slice: [number, number, number, number] = [0, 0, 0, 0];

    constructor(name: string = 'image', id?: string) {
        super(name, 'uiImage', id);
        this._offsetMax = [64, 64];
    }

    public get textureId(): string | null { return this._textureId; }
    public set textureId(v: string | null) { const p = this._textureId; this._textureId = v || null; this._touch(); this._notifyChange('component', 'textureId', p, this._textureId); }
    public get fit(): UIImageFit { return this._fit; }
    public set fit(v: UIImageFit) { const p = this._fit; this._fit = v; this._touch(); this._notifyChange('component', 'fit', p, v); }
    public get uvRect(): [number, number, number, number] { return this._uvRect; }
    public set uvRect(v: [number, number, number, number]) { const p = this._uvRect; this._uvRect = numTuple(v, [0, 0, 1, 1]); this._touch(); this._notifyChange('component', 'uvRect', p, this._uvRect); }
    /**
     * Nine-slice borders, left, top, right, bottom, in the image's pixels: the corners keep their size, the edges and
     * the middle stretch (or repeat, with `fit: 'tile'`). All 0: the whole image is drawn as `fit` says.
     */
    public get slice(): [number, number, number, number] { return this._slice; }
    public set slice(v: [number, number, number, number]) { const p = this._slice; this._slice = numTuple(v, [0, 0, 0, 0]).map(x => Math.max(0, x)) as [number, number, number, number]; this._touch(); this._notifyChange('component', 'slice', p, this._slice); }

    /** @internal */
    protected _serializeUIPayload(): any {
        return { textureId: this._textureId, fit: this._fit, uvRect: [...this._uvRect], ...(this._slice.some(v => v > 0) ? { slice: [...this._slice] } : {}) };
    }

    /** @internal */
    protected _parsePayload(ui: any): void {
        this._textureId = typeof ui.textureId === 'string' ? ui.textureId : null;
        if (ui.fit === 'fill' || ui.fit === 'contain' || ui.fit === 'cover' || ui.fit === 'tile') this._fit = ui.fit;
        this._uvRect = numTuple(ui.uvRect, [0, 0, 1, 1]);
        this._slice = numTuple(ui.slice, [0, 0, 0, 0]);
    }

    public static parse(parent: Node, json: any): void {
        UINode._parseUI(new UIImageNode(json.name, json.id), parent, json);
    }
}
