import { clamp } from "../../../math";
import { FlexItem, StackItem, UIAlign, UIAlignSelf, UIRect, copyRect, intersectRect, rectsEqual, setRect, solveRect } from "../../../uiLayout";
import { NodeType } from "../nodeType";
import { Node } from "../node";
import { engineEventBus } from "../../../eventBus";
import type { UIStackNode } from "./uiContainers";
import type { UIRootNode } from "./uiRoot";
import { blurUINode, focusUINode, moveUIFocus } from "./uiFocus";
import { UI_STYLE_KEYS, resolveUIStyle, uiThemeVersion, type UIStateName, type UIStyleKey } from "./uiTheme";
import { animateUI, isUIAnimating, stopUIAnimations, type UIAnimateOptions, type UIAnimateTarget } from "./uiAnimate";
import type { UIEasing } from "../../../math";
import type { ChangeKind } from "../../../eventBus";

/**
 * The UI element base class and the types every UI node shares.
 */

export type UIImageFit = 'fill' | 'contain' | 'cover' | 'tile';
/** Which end a progress bar fills from. */
export type UIFillDirection = 'ltr' | 'rtl' | 'btt' | 'ttb';
/** Horizontal text alignment. */
export type UITextAlign = 'left' | 'center' | 'right';
/** Vertical text alignment within the element's rect. */
export type UITextVAlign = 'top' | 'middle' | 'bottom';
/** Whether an element's size is authored, or measured from its content by the DOM layer. */
export type UISizing = 'fixed' | 'content';
/**
 * Whether an element can hold the focus that a menu's arrow keys and pad move: `auto` when it is a widget the player
 * can use (a button, slider, toggle or text field that is interactive and not disabled), `always` for any element (a
 * panel standing for an inventory slot), `never` to leave it out.
 */
export type UIFocusMode = 'auto' | 'always' | 'never';
/** A step the focus can take from an element: a direction on screen, or along the reading order (Tab). */
export type UIFocusDirection = 'up' | 'down' | 'left' | 'right' | 'next' | 'previous';
export const UI_FOCUS_DIRECTIONS: readonly UIFocusDirection[] = ['up', 'down', 'left', 'right', 'next', 'previous'];
const FOCUS_MODES: readonly UIFocusMode[] = ['auto', 'always', 'never'];
const ALIGN_SELVES: readonly UIAlignSelf[] = ['auto', 'start', 'center', 'end', 'stretch'];

/**
 * Elements loaded hidden as they were saved before UI kept each element's own visibility (player contract 71): hiding
 * an element then hid everything under it and showing it showed them all again, so a menu saved hidden saved every
 * element in it hidden too, none marked hidden on its own account (`ownVisibility`).
 */
const hiddenTheOldWay = new WeakSet<Node>();

/**
 * An element saved hidden only because an element above it was (both the old way): it loads visible, and shows with
 * that element, as it always did.
 */
function hiddenWithParent(parent: Node, json: any): boolean {
    return json?.ui?.ownVisibility !== true && hiddenTheOldWay.has(parent);
}

/**
 * RGBA in 0..1, **sRGB** — deliberately not the linear convention materials use. UI is composited by
 * the browser, outside the engine's linear pipeline, so a colour here goes straight to CSS.
 */
export type UIColor = [number, number, number, number];

export const rgba = (r: number, g: number, b: number, a: number): UIColor => [r, g, b, a];
export const emptyRect = (): UIRect => ({ x: 0, y: 0, width: 0, height: 0 });

/** Coerce serialized JSON into a fixed-length numeric tuple, tolerating absent or malformed input. */
export function numTuple<N extends number[]>(value: any, fallback: N): N {
    const out = fallback.slice() as N;
    if (!Array.isArray(value)) return out;
    for (let i = 0; i < out.length; i++)
        if (typeof value[i] === 'number' && isFinite(value[i])) out[i] = value[i];
    return out;
}

/**
 * Base class for every UI element.
 *
 * Rect authoring follows `RectTransform`: an anchor PAIR plus two offsets (see {@link solveRect}).
 * Screen-space UI nodes ignore `Node.position`/`rotation`/`scale` entirely; the one exception is a
 * world-space {@link UIRootNode}, whose `Node.position` IS the point it projects from.
 */
export class UINode extends Node {
    protected _anchorMin: [number, number] = [0, 0];
    protected _anchorMax: [number, number] = [0, 0];
    protected _offsetMin: [number, number] = [0, 0];
    protected _offsetMax: [number, number] = [100, 100];
    protected _pivot: [number, number] = [0, 0];
    protected _rotationDeg: number = 0;
    protected _scale2d: [number, number] = [1, 1];

    protected _opacity: number = 1;
    protected _tint: UIColor = rgba(1, 1, 1, 1);
    protected _zOrder: number = 0;
    protected _interactive: boolean = false;
    protected _clip: boolean = false;
    protected _sizing: UISizing = 'fixed';
    protected _padding: [number, number, number, number] = [0, 0, 0, 0];
    protected _borderRadius: number = 0;
    protected _borderWidth: number = 0;
    protected _borderColor: UIColor = rgba(0, 0, 0, 1);
    protected _focusMode: UIFocusMode = 'auto';
    /** Neighbours by NAME, one per step; empty: found on screen (or in tree order, for next and previous). */
    protected _focusUp: string = '';
    protected _focusDown: string = '';
    protected _focusLeft: string = '';
    protected _focusRight: string = '';
    protected _focusNext: string = '';
    protected _focusPrevious: string = '';
    // How it sits in a Column, Row or Grid (its `layout` block). Ignored anywhere else.
    protected _grow: number = 0;
    protected _shrink: number = 0;
    /** Its main size before growing or shrinking; below 0: its own size (`auto`). */
    protected _basis: number = -1;
    protected _minSize: [number, number] = [0, 0];
    protected _maxSize: [number, number] = [0, 0];
    protected _margin: [number, number, number, number] = [0, 0, 0, 0];
    protected _alignSelf: UIAlignSelf = 'auto';
    protected _ignoreLayout: boolean = false;
    // Style: a named style of the project's theme (uiTheme.ts), and the values this element sets over it.
    protected _style: string = '';
    protected _styleOverrides: Set<string> = new Set();
    // Box looks beyond a flat fill.
    protected _gradientColor: UIColor = rgba(0, 0, 0, 0);
    protected _gradientAngle: number = 180;
    protected _cornerRadii: [number, number, number, number] = [0, 0, 0, 0];
    protected _shadowColor: UIColor = rgba(0, 0, 0, 0);
    protected _shadowOffset: [number, number] = [0, 4];
    protected _shadowBlur: number = 8;
    protected _shadowSpread: number = 0;

    // --- Resolved by the UI pass. Derived state: assigned directly, never through _notifyChange. ---
    protected _rect: UIRect = emptyRect();        // absolute, in the root's reference units
    protected _localRect: UIRect = emptyRect();   // relative to the parent's rect — what the DOM writes
    protected _screenRect: UIRect = emptyRect();  // absolute, viewport CSS pixels — hit-tests + gizmos
    protected _clipRect: UIRect = emptyRect();
    protected _resolvedOpacity: number = 1;
    protected _resolvedVisible: boolean = true;
    protected _onScreen: boolean = true;
    protected _layoutVersion: number = 0;
    /**
     * Bumped by EVERY authored setter; the DOM layer re-reads a node whenever this moves.
     * `tests/uiNode.test.ts` asserts reflectively that every setter still bumps it.
     */
    protected _revision: number = 0;

    /** Content size measured by the DOM layer for `sizing: 'content'`, consumed by the NEXT solve. */
    protected _measured: [number, number] = [0, 0];

    // --- Pointer state, reported by the DOM layer while the application runs. Never saved. ---
    protected _hovered: boolean = false;
    protected _held: boolean = false;
    // --- Focus state, kept by the focus model (uiFocus.ts). Never saved. ---
    protected _focused: boolean = false;
    protected _focusVisible: boolean = false;

    /** Previous rect, so `layoutVersion` bumps only on an actual change rather than every frame. */
    private readonly _prevRect: UIRect = emptyRect();

    constructor(name: string, type: NodeType = 'uiPanel', id?: string) {
        super(name, type, id);
    }

    // --- Rect ---
    public get anchorMin(): [number, number] { return this._anchorMin; }
    public set anchorMin(v: [number, number]) { const p = this._anchorMin; this._anchorMin = numTuple(v, [0, 0]); this._touch(); this._notifyChange('component', 'anchorMin', p, this._anchorMin); }
    public get anchorMax(): [number, number] { return this._anchorMax; }
    public set anchorMax(v: [number, number]) { const p = this._anchorMax; this._anchorMax = numTuple(v, [0, 0]); this._touch(); this._notifyChange('component', 'anchorMax', p, this._anchorMax); }
    public get offsetMin(): [number, number] { return this._offsetMin; }
    public set offsetMin(v: [number, number]) { const p = this._offsetMin; this._offsetMin = numTuple(v, [0, 0]); this._touch(); this._notifyChange('component', 'offsetMin', p, this._offsetMin); }
    public get offsetMax(): [number, number] { return this._offsetMax; }
    public set offsetMax(v: [number, number]) { const p = this._offsetMax; this._offsetMax = numTuple(v, [0, 0]); this._touch(); this._notifyChange('component', 'offsetMax', p, this._offsetMax); }
    public get pivot(): [number, number] { return this._pivot; }
    public set pivot(v: [number, number]) { const p = this._pivot; this._pivot = numTuple(v, [0, 0]); this._touch(); this._notifyChange('component', 'pivot', p, this._pivot); }
    public get rotationDeg(): number { return this._rotationDeg; }
    public set rotationDeg(v: number) { const p = this._rotationDeg; this._rotationDeg = v; this._touch(); this._notifyChange('component', 'rotationDeg', p, v); }
    public get scale2d(): [number, number] { return this._scale2d; }
    public set scale2d(v: [number, number]) { const p = this._scale2d; this._scale2d = numTuple(v, [1, 1]); this._touch(); this._notifyChange('component', 'scale2d', p, this._scale2d); }

    /** Set position + size, the reading the inspector shows on a PINNED axis (`anchorMin === anchorMax`). */
    public setRect(x: number, y: number, width: number, height: number): UINode {
        this.offsetMin = [x, y];
        this.offsetMax = [x + width, y + height];
        return this;
    }

    /** Pin both axes to one anchor point (0..1 of the parent), e.g. `(1, 0)` for the top-right corner. */
    public setAnchor(x: number, y: number): UINode {
        this.anchorMin = [x, y];
        this.anchorMax = [x, y];
        return this;
    }

    /** Stretch to fill the parent, inset by the given margins. */
    public stretch(left: number = 0, top: number = 0, right: number = 0, bottom: number = 0): UINode {
        this.anchorMin = [0, 0];
        this.anchorMax = [1, 1];
        this.offsetMin = [left, top];
        this.offsetMax = [-right, -bottom];
        return this;
    }

    // --- Appearance ---
    public get opacity(): number { return this._styled('opacity', this._opacity); }
    public set opacity(v: number) { const p = this._opacity; this._opacity = clamp(v, 0, 1); this._touch(); this._notifyChange('component', 'opacity', p, this._opacity); }
    public get tint(): UIColor { return this._styled(this._styleKeyOf('tint') as UIStyleKey, this._tint); }
    public set tint(v: UIColor) { const p = this._tint; this._tint = numTuple(v, rgba(1, 1, 1, 1)); this._touch(); this._notifyChange('component', 'tint', p, this._tint); }
    public get zOrder(): number { return this._zOrder; }
    public set zOrder(v: number) { const p = this._zOrder; this._zOrder = v; this._touch(); this._notifyChange('component', 'zOrder', p, v); }
    public get interactive(): boolean { return this._interactive; }
    public set interactive(v: boolean) { const p = this._interactive; this._interactive = v; this._touch(); this._notifyChange('component', 'interactive', p, v); }
    public get clip(): boolean { return this._clip; }
    public set clip(v: boolean) { const p = this._clip; this._clip = v; this._touch(); this._notifyChange('component', 'clip', p, v); }
    public get sizing(): UISizing { return this._sizing; }
    public set sizing(v: UISizing) { const p = this._sizing; this._sizing = v; this._touch(); this._notifyChange('component', 'sizing', p, v); }
    public get padding(): [number, number, number, number] { return this._styled('padding', this._padding); }
    public set padding(v: [number, number, number, number]) { const p = this._padding; this._padding = numTuple(v, [0, 0, 0, 0]); this._touch(); this._notifyChange('component', 'padding', p, this._padding); }
    public get borderRadius(): number { return this._styled('borderRadius', this._borderRadius); }
    public set borderRadius(v: number) { const p = this._borderRadius; this._borderRadius = Math.max(0, v); this._touch(); this._notifyChange('component', 'borderRadius', p, this._borderRadius); }
    public get borderWidth(): number { return this._styled('borderWidth', this._borderWidth); }
    public set borderWidth(v: number) { const p = this._borderWidth; this._borderWidth = Math.max(0, v); this._touch(); this._notifyChange('component', 'borderWidth', p, this._borderWidth); }
    public get borderColor(): UIColor { return this._styled('borderColor', this._borderColor); }
    public set borderColor(v: UIColor) { const p = this._borderColor; this._borderColor = numTuple(v, rgba(0, 0, 0, 1)); this._touch(); this._notifyChange('component', 'borderColor', p, this._borderColor); }

    // --- Style and box looks ---
    /** The theme style it takes its look from (`''`: none). Its own values override the style's, one by one. */
    public get style(): string { return this._style; }
    public set style(v: string) { const p = this._style; this._style = String(v ?? '').trim(); this._touch(); this._notifyChange('component', 'style', p, this._style); }
    /** The style values this element sets itself, over its style's. */
    public get styleOverrides(): readonly string[] { return [...this._styleOverrides]; }
    /** Whether it sets `key` itself rather than taking it from its style. */
    public isStyleOverridden(key: string): boolean { return this._styleOverrides.has(key); }
    /** Give `key` back to the style (every value, with no key): the style's value shows again. */
    public resetStyleOverride(key?: string): void {
        if (key) this._styleOverrides.delete(key); else this._styleOverrides.clear();
        this._touch();
        this._notifyChange('component', 'styleOverrides', undefined, this.styleOverrides);
    }
    /** A second colour the fill fades into; transparent (the default) is none. */
    public get gradientColor(): UIColor { return this._styled('gradientColor', this._gradientColor); }
    public set gradientColor(v: UIColor) { const p = this._gradientColor; this._gradientColor = numTuple(v, rgba(0, 0, 0, 0)); this._touch(); this._notifyChange('component', 'gradientColor', p, this._gradientColor); }
    /** The gradient's direction in degrees, as CSS: 180 runs top to bottom, 90 left to right. */
    public get gradientAngle(): number { return this._styled('gradientAngle', this._gradientAngle); }
    public set gradientAngle(v: number) { const p = this._gradientAngle; this._gradientAngle = Number(v) || 0; this._touch(); this._notifyChange('component', 'gradientAngle', p, this._gradientAngle); }
    /** Each corner's radius, top left, top right, bottom right, bottom left; any above 0 replaces the corner radius. */
    public get cornerRadii(): [number, number, number, number] { return this._styled('cornerRadii', this._cornerRadii); }
    public set cornerRadii(v: [number, number, number, number]) { const p = this._cornerRadii; this._cornerRadii = numTuple(v, [0, 0, 0, 0]).map(x => Math.max(0, x)) as [number, number, number, number]; this._touch(); this._notifyChange('component', 'cornerRadii', p, this._cornerRadii); }
    /** A drop shadow's colour (a Text's text shadow); transparent (the default) is none. */
    public get shadowColor(): UIColor { return this._styled('shadowColor', this._shadowColor); }
    public set shadowColor(v: UIColor) { const p = this._shadowColor; this._shadowColor = numTuple(v, rgba(0, 0, 0, 0)); this._touch(); this._notifyChange('component', 'shadowColor', p, this._shadowColor); }
    public get shadowOffset(): [number, number] { return this._styled('shadowOffset', this._shadowOffset); }
    public set shadowOffset(v: [number, number]) { const p = this._shadowOffset; this._shadowOffset = numTuple(v, [0, 4]); this._touch(); this._notifyChange('component', 'shadowOffset', p, this._shadowOffset); }
    public get shadowBlur(): number { return this._styled('shadowBlur', this._shadowBlur); }
    public set shadowBlur(v: number) { const p = this._shadowBlur; this._shadowBlur = Math.max(0, Number(v) || 0); this._touch(); this._notifyChange('component', 'shadowBlur', p, this._shadowBlur); }
    public get shadowSpread(): number { return this._styled('shadowSpread', this._shadowSpread); }
    public set shadowSpread(v: number) { const p = this._shadowSpread; this._shadowSpread = Number(v) || 0; this._touch(); this._notifyChange('component', 'shadowSpread', p, this._shadowSpread); }

    /**
     * @internal A styled value as it shows: the style's (for the element at rest), unless the element sets it itself or the
     * style leaves it out, else its own. What its getter reads, so the inspector and a script see what is drawn.
     */
    protected _styled<T>(key: UIStyleKey, own: T): T {
        if (!this._style || this._styleOverrides.has(key)) return own;
        const v = resolveUIStyle(this._style)?.base[key];
        return v === undefined ? own : v as T;
    }

    /** @internal Which style value a changed property is: a Text's colour is its `textColor`. */
    protected _styleKeyOf(prop: string): string { return prop; }

    /** @internal This element's own value for a style key, or undefined when it has no such value of its own. */
    protected _ownStyleValue(key: UIStyleKey): unknown {
        switch (key) {
            case 'tint': return this._tint;
            case 'gradientColor': return this._gradientColor;
            case 'gradientAngle': return this._gradientAngle;
            case 'opacity': return this._opacity;
            case 'borderWidth': return this._borderWidth;
            case 'borderColor': return this._borderColor;
            case 'borderRadius': return this._borderRadius;
            case 'cornerRadii': return this._cornerRadii;
            case 'padding': return this._padding;
            case 'shadowColor': return this._shadowColor;
            case 'shadowOffset': return this._shadowOffset;
            case 'shadowBlur': return this._shadowBlur;
            case 'shadowSpread': return this._shadowSpread;
            default: return undefined;
        }
    }

    /** @internal Setting a styled value on an element with a style keeps it over the style's (an override). */
    protected _notifyChange(kind: ChangeKind, prop?: string, prev?: unknown, next?: unknown): void {
        if (this._style && kind === 'component' && prop) {
            const key = this._styleKeyOf(prop);
            if ((UI_STYLE_KEYS as readonly string[]).includes(key)) this._styleOverrides.add(key);
        }
        super._notifyChange(kind, prop, prev, next);
    }

    /** The state its look is in now: disabled, pressed, hovered, focused (with the ring), or none. */
    public get lookState(): UIStateName | null {
        if ((this as { disabled?: boolean }).disabled) return 'disabled';
        if (this._held) return 'pressed';
        if (this._hovered) return 'hover';
        if (this._focused && this._focusVisible) return 'focused';
        return null;
    }

    private _lookCache: { key: string; look: Partial<Record<UIStyleKey, unknown>> } | null = null;

    /**
     * What it looks like: each style value, from its style (and the style's block for `state`) unless it sets that value
     * itself, else its own. A value neither has is left out (the page's default).
     */
    public look(state: UIStateName | null = this.lookState): Partial<Record<UIStyleKey, unknown>> {
        const key = `${uiThemeVersion()}:${this._revision}:${state ?? ''}`;
        if (this._lookCache?.key === key) return this._lookCache.look;
        const style = this._style ? resolveUIStyle(this._style) : null;
        const out: Partial<Record<UIStyleKey, unknown>> = {};
        for (const k of UI_STYLE_KEYS) {
            const own = this._ownStyleValue(k);
            const fromStyle = style && !this._styleOverrides.has(k)
                ? (state && style.states[state]?.[k] !== undefined ? style.states[state]![k] : style.base[k])
                : undefined;
            const v = fromStyle !== undefined ? fromStyle : own;
            if (v !== undefined) out[k] = v;
        }
        this._lookCache = { key, look: out };
        return out;
    }

    /** The padding it lays its content out inside: its own, or its style's. */
    public get effectivePadding(): [number, number, number, number] {
        const p = this.look(null).padding;
        return Array.isArray(p) && p.length === 4 ? p as [number, number, number, number] : this._padding;
    }

    /** Its border's width as drawn: its own, or its style's. */
    public get effectiveBorderWidth(): number {
        const w = this.look(null).borderWidth;
        return typeof w === 'number' ? Math.max(0, w) : this._borderWidth;
    }

    /** The transition between its looks and the sounds it makes, from its style. */
    public get styleBehaviour(): { transition: number; sounds: { hover?: string; press?: string } } {
        const style = this._style ? resolveUIStyle(this._style) : null;
        return { transition: style?.transition ?? 0, sounds: style?.sounds ?? {} };
    }

    // --- Animation ---
    /**
     * Ease its look or place to `target` while the application runs (and while it is paused): `opacity`, `tint`,
     * `position` (a slide), the offsets, `scale2d`, `rotationDeg`, a border or gradient colour. Resolves true when it
     * lands, false when another animation of the same value takes over or it is stopped. With the player's reduced
     * motion on, it lands at once.
     *
     *   await this.animate({ opacity: 1, position: [0, 0] }, 0.3, 'easeOutBack')
     *
     * @param target The values to end at.
     * @param seconds How long it takes (default 0.25), or the options: `{ seconds, easing, delay }`.
     * @param easing How it eases (default `easeOut`).
     */
    public animate(target: UIAnimateTarget, seconds?: number | UIAnimateOptions, easing?: UIEasing): Promise<boolean> {
        const options: UIAnimateOptions = typeof seconds === 'object' ? seconds : { seconds, easing };
        return animateUI(this, target, options);
    }
    /** Stop its animations where they are, or with `land` where they were going. */
    public stopAnimations(land: boolean = false): void { stopUIAnimations(this, land); }
    /** Whether it is animating. */
    public get animating(): boolean { return isUIAnimating(this); }

    // --- In a Column, Row or Grid (its `layout` block) ---
    /** Its share of the free space along a Column or Row. 0: it keeps its size. */
    public get grow(): number { return this._grow; }
    public set grow(v: number) { const p = this._grow; this._grow = Math.max(0, Number(v) || 0); this._touch(); this._notifyChange('component', 'grow', p, this._grow); }
    /** Its share of an overflow, weighted by its size. 0 (the default): it never shrinks, and the overflow shows. */
    public get shrink(): number { return this._shrink; }
    public set shrink(v: number) { const p = this._shrink; this._shrink = Math.max(0, Number(v) || 0); this._touch(); this._notifyChange('component', 'shrink', p, this._shrink); }
    /** Its size along a Column or Row before growing or shrinking; below 0, its own size. */
    public get basis(): number { return this._basis; }
    public set basis(v: number) { const p = this._basis; this._basis = Number.isFinite(v) && v >= 0 ? v : -1; this._touch(); this._notifyChange('component', 'basis', p, this._basis); }
    /** The smallest it lays out at, width and height; 0 is none. */
    public get minSize(): [number, number] { return this._minSize; }
    public set minSize(v: [number, number]) { const p = this._minSize; this._minSize = numTuple(v, [0, 0]).map(x => Math.max(0, x)) as [number, number]; this._touch(); this._notifyChange('component', 'minSize', p, this._minSize); }
    /** The largest it lays out at, width and height; 0 is none. */
    public get maxSize(): [number, number] { return this._maxSize; }
    public set maxSize(v: [number, number]) { const p = this._maxSize; this._maxSize = numTuple(v, [0, 0]).map(x => Math.max(0, x)) as [number, number]; this._touch(); this._notifyChange('component', 'maxSize', p, this._maxSize); }
    /** Space kept round it in a Column, Row or Grid: left, top, right, bottom. */
    public get margin(): [number, number, number, number] { return this._margin; }
    public set margin(v: [number, number, number, number]) { const p = this._margin; this._margin = numTuple(v, [0, 0, 0, 0]); this._touch(); this._notifyChange('component', 'margin', p, this._margin); }
    /** Where it sits across its Column or Row: `auto` follows the container's `align`. */
    public get alignSelf(): UIAlignSelf { return this._alignSelf; }
    public set alignSelf(v: UIAlignSelf) { const p = this._alignSelf; this._alignSelf = ALIGN_SELVES.includes(v) ? v : 'auto'; this._touch(); this._notifyChange('component', 'alignSelf', p, this._alignSelf); }
    /** Placed by its own anchors and offsets inside a Column, Row or Grid, out of the flow (a badge over a list). */
    public get ignoreLayout(): boolean { return this._ignoreLayout; }
    public set ignoreLayout(v: boolean) { const p = this._ignoreLayout; this._ignoreLayout = !!v; this._touch(); this._notifyChange('component', 'ignoreLayout', p, this._ignoreLayout); }

    /**
     * Whether it is drawn, by its own flag. Unlike other nodes, a UI element's children keep theirs when it is hidden or
     * shown: what shows is resolved down the tree each frame (`resolvedVisible`), so a tooltip hidden inside a panel
     * stays hidden when the panel opens again.
     */
    public get visible(): boolean { return super.visible; }
    public set visible(value: boolean) {
        const changed = this._visible !== value;
        this._visible = value;
        this._touch();
        // Anything not UI below it (a 3D preview under a panel) still follows, as it always has.
        for (const child of this._children) if (!(child instanceof UINode)) child.visible = value;
        if (!changed) return;
        engineEventBus.emit('SCENE_CHANGED', { kind: 'visibility', node: this, get editorOwned() { return this.node!.isEditorOwned; }, scene: this._scene });
    }

    // --- Focus ---
    /** Whether this element can hold the focus. See {@link UIFocusMode}. */
    public get focusMode(): UIFocusMode { return this._focusMode; }
    public set focusMode(v: UIFocusMode) { const p = this._focusMode; this._focusMode = FOCUS_MODES.includes(v) ? v : 'auto'; this._touch(); this._notifyChange('component', 'focusMode', p, this._focusMode); }
    /** The element Up moves the focus to, by name; empty: the nearest one above. */
    public get focusUp(): string { return this._focusUp; }
    public set focusUp(v: string) { const p = this._focusUp; this._focusUp = String(v ?? '').trim(); this._touch(); this._notifyChange('component', 'focusUp', p, this._focusUp); }
    /** The element Down moves the focus to, by name; empty: the nearest one below. */
    public get focusDown(): string { return this._focusDown; }
    public set focusDown(v: string) { const p = this._focusDown; this._focusDown = String(v ?? '').trim(); this._touch(); this._notifyChange('component', 'focusDown', p, this._focusDown); }
    /** The element Left moves the focus to, by name; empty: the nearest one to the left. */
    public get focusLeft(): string { return this._focusLeft; }
    public set focusLeft(v: string) { const p = this._focusLeft; this._focusLeft = String(v ?? '').trim(); this._touch(); this._notifyChange('component', 'focusLeft', p, this._focusLeft); }
    /** The element Right moves the focus to, by name; empty: the nearest one to the right. */
    public get focusRight(): string { return this._focusRight; }
    public set focusRight(v: string) { const p = this._focusRight; this._focusRight = String(v ?? '').trim(); this._touch(); this._notifyChange('component', 'focusRight', p, this._focusRight); }
    /** The element Tab moves the focus to, by name; empty: the next one in the tree. */
    public get focusNext(): string { return this._focusNext; }
    public set focusNext(v: string) { const p = this._focusNext; this._focusNext = String(v ?? '').trim(); this._touch(); this._notifyChange('component', 'focusNext', p, this._focusNext); }
    /** The element Shift+Tab moves the focus to, by name; empty: the previous one in the tree. */
    public get focusPrevious(): string { return this._focusPrevious; }
    public set focusPrevious(v: string) { const p = this._focusPrevious; this._focusPrevious = String(v ?? '').trim(); this._touch(); this._notifyChange('component', 'focusPrevious', p, this._focusPrevious); }

    /** The neighbour named for a step, '' when none is. */
    public focusNeighbour(direction: UIFocusDirection): string {
        switch (direction) {
            case 'up': return this._focusUp;
            case 'down': return this._focusDown;
            case 'left': return this._focusLeft;
            case 'right': return this._focusRight;
            case 'next': return this._focusNext;
            case 'previous': return this._focusPrevious;
        }
        return '';
    }

    /** Whether this element can take the focus, by its {@link focusMode}. Where it is and whether it shows is not asked. */
    public get acceptsFocus(): boolean {
        if (this._focusMode === 'never') return false;
        if (this._focusMode === 'always') return true;
        return this._autoFocusable();
    }

    /** @internal What `focusMode: 'auto'` means for this type: a widget the player can use now. Plain elements never are. */
    protected _autoFocusable(): boolean { return false; }

    /** This element holds the focus: Submit acts on it, the arrow keys and pad move on from it. */
    public get focused(): boolean { return this._focused; }
    /**
     * The focus ring shows on it: the focus came by keys, pad or a script, not by a click (a button clicked keeps the
     * focus without the ring, as on the web).
     */
    public get focusVisible(): boolean { return this._focusVisible; }

    /**
     * Give this element the focus, with its ring showing: from here the arrow keys and pad move through the menu it is
     * in, Submit acts on the focused element and Cancel is sent at it. Returns false, and changes nothing, when it
     * cannot take the focus ({@link acceptsFocus}) or is in no scene.
     */
    public focus(): boolean { return focusUINode(this, true); }

    /** Let go of the focus, if this element holds it: nothing is focused afterwards and the menu stops navigating. */
    public blur(): void { if (this._focused) blurUINode(this); }

    /**
     * Move the focus one step from this element, as the arrow keys, pad or Tab would: to the neighbour named for the
     * step, else the nearest element that way on screen (for next and previous, along the tree). Returns whether it
     * moved.
     */
    public moveFocus(direction: UIFocusDirection): boolean { return moveUIFocus(this, direction); }

    /**
     * Act on this element as Submit does when it holds the focus: a button presses, a toggle flips, a text field
     * takes the keyboard. Plain elements do nothing.
     */
    public activate(): void { /* nothing to act on */ }

    /**
     * @internal A step of the arrow keys or pad while this element holds the focus, which a slider takes to move its
     * value. Returns true when it took it, so the focus stays.
     */
    public _nudgeByFocus(_dx: number, _dy: number): boolean { return false; }

    /**
     * @internal Cancel while this element holds the focus, which a text field holding the keyboard takes to give it
     * back. Returns true when it took it, so no `ui:Cancel` is sent.
     */
    public _cancelByFocus(): boolean { return false; }

    /** @internal Set by the focus model only (uiFocus.ts). */
    public _setFocusState(focused: boolean, visible: boolean): void {
        if (focused === this._focused && visible === this._focusVisible) return;
        this._focused = focused;
        this._focusVisible = visible;
        this._touch();
    }

    // --- Resolved layout (read-only; LIVE objects reused across frames, never copies) ---
    /** Absolute rect in the root's reference units. */
    public get rect(): UIRect { return this._rect; }
    /** Rect relative to the parent element — what the DOM layer positions with. */
    public get localRect(): UIRect { return this._localRect; }
    /** Absolute rect in viewport CSS pixels, post root-scale. Hit-testing and editor gizmos use this. */
    public get screenRect(): UIRect { return this._screenRect; }
    /** Intersection of every clipping ancestor's rect, in reference units. */
    public get clipRect(): UIRect { return this._clipRect; }
    /** This node's opacity multiplied down the ancestor chain. */
    public get resolvedOpacity(): number { return this._resolvedOpacity; }
    /** This node's `visible` AND every ancestor's. */
    public get resolvedVisible(): boolean { return this._resolvedVisible; }
    /** False when a world-space ancestor is behind the camera or fully outside the viewport. */
    public get onScreen(): boolean { return this._onScreen; }
    /** Bumped only when the resolved geometry actually changed — the DOM layer's skip check. */
    public get layoutVersion(): number { return this._layoutVersion; }
    /** Bumped by every authored setter — the DOM layer's other skip check. */
    public get revision(): number { return this._revision; }

    /** @internal Mark this node's authored state changed. EVERY setter must call it. */
    protected _touch(): void { this._revision++; }

    /**
     * Report the content size the DOM measured, for `sizing: 'content'`. Consumed by the NEXT frame's
     * solve: the measurement cannot exist until the DOM has laid the element out.
     */
    public setMeasuredContentSize(width: number, height: number): void {
        this._measured[0] = width;
        this._measured[1] = height;
    }

    /** Last measurement reported by the DOM layer, so it can tell whether anything actually changed. */
    public get measuredContentSize(): readonly [number, number] { return this._measured; }

    /** The pointer is over this element. Only an interactive element hears the pointer, so only one can be. */
    public get hovered(): boolean { return this._hovered; }
    /** The pointer is pressed down on this element (a button being pressed, before it is let go). */
    public get held(): boolean { return this._held; }

    /**
     * Report where the pointer is: over this element, and pressed down on it. The DOM layer calls it; a button draws
     * its hover and pressed colours from it.
     */
    public setPointerState(hovered: boolean, held: boolean): void {
        if (hovered === this._hovered && held === this._held) return;
        const pressed = held && !this._held;
        this._hovered = hovered;
        this._held = held;
        this._touch();
        // A press on an element that can take the focus takes it, without the ring, if its menu is the one being
        // navigated: a click on a HUD button in an application with no menu open leaves the focus alone.
        if (pressed && this.acceptsFocus) focusUINode(this, false, true);
    }

    /** @internal The main-axis size this node contributes to a parent {@link UIStackNode}. */
    protected _stackItem(horizontal: boolean): StackItem {
        const size = this.preferredSize;
        return { size: horizontal ? size[0] : size[1], flex: 0 };
    }

    /**
     * The size it asks for in a Column, Row or Grid, before growing or stretching: its authored width and height, or
     * with `sizing: 'content'` what it measures (its text) or holds (a hugging Column or Grid).
     */
    public get preferredSize(): [number, number] {
        const w = Math.max(0, this._offsetMax[0] - this._offsetMin[0]);
        const h = Math.max(0, this._offsetMax[1] - this._offsetMin[1]);
        if (this._sizing !== 'content') return [w, h];
        return [this._measured[0] > 0 ? this._measured[0] : w, this._measured[1] > 0 ? this._measured[1] : h];
    }

    /** @internal This element as the flex solve sees it in a Column or Row (`horizontal` for a Row). */
    public _flexItem(horizontal: boolean): FlexItem {
        const size = this.preferredSize;
        const main = horizontal ? 0 : 1, cross = horizontal ? 1 : 0;
        const [ml, mt, mr, mb] = this._margin;
        return {
            basis: this._basis >= 0 ? this._basis : size[main],
            grow: this._grow, shrink: this._shrink,
            min: this._minSize[main], max: this._maxSize[main],
            cross: size[cross], crossMin: this._minSize[cross], crossMax: this._maxSize[cross],
            marginStart: horizontal ? ml : mt, marginEnd: horizontal ? mr : mb,
            marginCrossStart: horizontal ? mt : ml, marginCrossEnd: horizontal ? mb : mr,
            alignSelf: this._alignSelf,
        };
    }

    /** @internal Its local rect again, from a container's rect: a Scroll lays its children out on a content area that moves. */
    public _localFrom(container: UIRect): void {
        setRect(this._localRect, this._rect.x - container.x, this._rect.y - container.y, this._rect.width, this._rect.height);
    }

    /**
     * Its content box: its rect inside the border and the padding, where a Column, Row or Grid lays its children out.
     * @internal
     */
    public _contentBox(out: UIRect): UIRect {
        const [l, t, r, b] = this.effectivePadding;
        const bw = this.effectiveBorderWidth;
        return setRect(out, this._rect.x + l + bw, this._rect.y + t + bw,
            Math.max(0, this._rect.width - l - r - bw * 2), Math.max(0, this._rect.height - t - b - bw * 2));
    }

    /**
     * Resolve this node and its descendants.
     *
     * `parentRect` is absolute in reference units; `origin`/`scale` convert that space into viewport
     * pixels for {@link screenRect}. Hidden subtrees are still solved; dormant subtrees are pruned.
     */
    public solveUI(
        parentRect: UIRect,
        parentClip: UIRect,
        parentOpacity: number,
        parentVisible: boolean,
        parentOnScreen: boolean,
        origin: { x: number, y: number },
        scale: number,
    ): void {
        copyRect(this._prevRect, this._rect);

        this._solveOwnRect(parentRect);

        setRect(this._localRect,
            this._rect.x - parentRect.x, this._rect.y - parentRect.y, this._rect.width, this._rect.height);
        setRect(this._screenRect,
            origin.x + this._rect.x * scale, origin.y + this._rect.y * scale,
            this._rect.width * scale, this._rect.height * scale);

        if (this._clip) intersectRect(this._clipRect, parentClip, this._rect);
        else copyRect(this._clipRect, parentClip);

        this._resolvedOpacity = parentOpacity * this._opacity;
        this._resolvedVisible = parentVisible && this._visible;
        this._onScreen = parentOnScreen;

        if (!rectsEqual(this._prevRect, this._rect)) this._layoutVersion++;

        this._solveChildren(origin, scale);
    }

    /**
     * Resolve this node into a slot a {@link UIStackNode} assigned it. The slot gives the MAIN axis verbatim;
     * across, the stack's `align` places the node, at its authored (or measured) size unless it stretches.
     * The node's own anchors and offsets give only its size here.
     */
    public solveUIInSlot(
        slot: UIRect,
        stackRect: UIRect,
        parentClip: UIRect,
        parentOpacity: number,
        parentVisible: boolean,
        parentOnScreen: boolean,
        origin: { x: number, y: number },
        scale: number,
        horizontal: boolean,
        align: 'start' | 'center' | 'end' | 'stretch',
    ): void {
        copyRect(this._prevRect, this._rect);

        // Cross-axis size: authored unless the stack stretches it.
        const crossMeasured = horizontal ? this._measured[1] : this._measured[0];
        const crossAuthored = this._sizing === 'content' && crossMeasured > 0
            ? crossMeasured
            : (horizontal
                ? this._offsetMax[1] - this._offsetMin[1]
                : this._offsetMax[0] - this._offsetMin[0]);
        const crossAvail = horizontal ? slot.height : slot.width;
        const crossSize = align === 'stretch' ? crossAvail : Math.max(0, crossAuthored);
        const crossOffset = align === 'center' ? (crossAvail - crossSize) / 2
            : align === 'end' ? crossAvail - crossSize
                : 0;

        if (horizontal) setRect(this._rect, slot.x, slot.y + crossOffset, slot.width, crossSize);
        else setRect(this._rect, slot.x + crossOffset, slot.y, crossSize, slot.height);

        // The DOM nests a stack's children inside the STACK element, so local coordinates are measured
        // from the stack's rect rather than the slot. `stackRect` carries that origin.
        setRect(this._localRect,
            this._rect.x - stackRect.x, this._rect.y - stackRect.y, this._rect.width, this._rect.height);

        setRect(this._screenRect,
            origin.x + this._rect.x * scale, origin.y + this._rect.y * scale,
            this._rect.width * scale, this._rect.height * scale);

        if (this._clip) intersectRect(this._clipRect, parentClip, this._rect);
        else copyRect(this._clipRect, parentClip);

        this._resolvedOpacity = parentOpacity * this._opacity;
        this._resolvedVisible = parentVisible && this._visible;
        this._onScreen = parentOnScreen;

        if (!rectsEqual(this._prevRect, this._rect)) this._layoutVersion++;

        this._solveChildren(origin, scale);
    }

    /**
     * Resolve this node into a rect its container (a Column, Row or Grid) worked out for it, exactly: the container owns
     * both axes. `containerRect` is the container's own rect, which the DOM nests this element in.
     */
    public solveUIAt(
        rect: UIRect,
        containerRect: UIRect,
        parentClip: UIRect,
        parentOpacity: number,
        parentVisible: boolean,
        parentOnScreen: boolean,
        origin: { x: number, y: number },
        scale: number,
    ): void {
        copyRect(this._prevRect, this._rect);
        copyRect(this._rect, rect);
        setRect(this._localRect,
            this._rect.x - containerRect.x, this._rect.y - containerRect.y, this._rect.width, this._rect.height);
        setRect(this._screenRect,
            origin.x + this._rect.x * scale, origin.y + this._rect.y * scale,
            this._rect.width * scale, this._rect.height * scale);
        if (this._clip) intersectRect(this._clipRect, parentClip, this._rect);
        else copyRect(this._clipRect, parentClip);
        this._resolvedOpacity = parentOpacity * this._opacity;
        this._resolvedVisible = parentVisible && this._visible;
        this._onScreen = parentOnScreen;
        if (!rectsEqual(this._prevRect, this._rect)) this._layoutVersion++;
        this._solveChildren(origin, scale);
    }

    /** @internal This node's own rect against its parent's: the anchor solve, then content sizing. */
    protected _solveOwnRect(parentRect: UIRect): void {
        solveRect(this._rect, parentRect, this._anchorMin, this._anchorMax, this._offsetMin, this._offsetMax);
        this._applyContentSize();
    }

    /**
     * True for a root the scene's UI pass solves by itself: a world-space root, or a screen root with no
     * root above it. Every other UI node, nested screen roots included, is solved by its parent's walk.
     */
    public get isTopLevelRoot(): boolean { return false; }

    /**
     * Replace the solved extent with the measured content size, on any PINNED axis, when `sizing` asks.
     * Pinned axes only: a stretched axis is sized by the distance between its anchors. The measurement
     * comes from the DOM one frame earlier (see `setMeasuredContentSize`).
     * @internal
     */
    protected _applyContentSize(): void {
        if (this._sizing !== 'content') return;
        if (this._anchorMin[0] === this._anchorMax[0] && this._measured[0] > 0) this._rect.width = this._measured[0];
        if (this._anchorMin[1] === this._anchorMax[1] && this._measured[1] > 0) this._rect.height = this._measured[1];
    }

    /**
     * Solve every live UI child against this node's rect. {@link UIStackNode} overrides it. A top-level
     * root below this node (a world-space one) is left to the scene's pass, which solves it once.
     * @internal
     */
    protected _solveChildren(origin: { x: number, y: number }, scale: number): void {
        for (const child of this._children)
            if (child instanceof UINode && child.spawned && !child.isTopLevelRoot)
                child.solveUI(this._rect, this._clipRect, this._resolvedOpacity, this._resolvedVisible,
                    this._onScreen, origin, scale);
    }

    /**
     * Live UI children in paint order: `zOrder` ascending, ties broken by tree order. A despawned child is
     * not live, so the DOM layer drops its element; a top-level root below this node is drawn at the top
     * of the layer instead, so it is not one of them either.
     */
    public get uiChildren(): UINode[] {
        const kids: UINode[] = [];
        for (const child of this._children)
            if (child instanceof UINode && child.spawned && !child.isTopLevelRoot) kids.push(child);
        // Array.prototype.sort is stable, so equal zOrders keep tree order — which is what authoring expects.
        return kids.sort((a, b) => a._zOrder - b._zOrder);
    }

    /** @internal */
    protected _serializeUIBase(): any {
        return {
            anchorMin: [...this._anchorMin], anchorMax: [...this._anchorMax],
            offsetMin: [...this._offsetMin], offsetMax: [...this._offsetMax],
            pivot: [...this._pivot], rotationDeg: this._rotationDeg, scale2d: [...this._scale2d],
            opacity: this._opacity, tint: [...this._tint], zOrder: this._zOrder,
            interactive: this._interactive, clip: this._clip, sizing: this._sizing,
            padding: [...this._padding], borderRadius: this._borderRadius,
            borderWidth: this._borderWidth, borderColor: [...this._borderColor],
            ...this._serializeFocus(),
            ...this._serializeLayout(),
            ...this._serializeLook(),
        };
    }

    /** The style, its overrides and the box looks: only what differs from the defaults. */
    private _serializeLook(): Record<string, unknown> {
        const out: Record<string, unknown> = {};
        if (this._style) out.style = this._style;
        if (this._styleOverrides.size > 0) out.styleOverrides = [...this._styleOverrides];
        const box: Record<string, unknown> = {};
        if (this._gradientColor[3] > 0) { box.gradientColor = [...this._gradientColor]; box.gradientAngle = this._gradientAngle; }
        if (this._cornerRadii.some(v => v > 0)) box.cornerRadii = [...this._cornerRadii];
        if (this._shadowColor[3] > 0)
            Object.assign(box, { shadowColor: [...this._shadowColor], shadowOffset: [...this._shadowOffset], shadowBlur: this._shadowBlur, shadowSpread: this._shadowSpread });
        if (Object.keys(box).length > 0) out.box = box;
        return out;
    }

    /** The `layout` block: only what differs from the defaults, so an element outside any Column carries nothing. */
    private _serializeLayout(): { layout?: Record<string, unknown> } {
        const layout: Record<string, unknown> = {};
        if (this._grow !== 0) layout.grow = this._grow;
        if (this._shrink !== 0) layout.shrink = this._shrink;
        if (this._basis >= 0) layout.basis = this._basis;
        if (this._minSize.some(v => v !== 0)) layout.minSize = [...this._minSize];
        if (this._maxSize.some(v => v !== 0)) layout.maxSize = [...this._maxSize];
        if (this._margin.some(v => v !== 0)) layout.margin = [...this._margin];
        if (this._alignSelf !== 'auto') layout.alignSelf = this._alignSelf;
        if (this._ignoreLayout) layout.ignore = true;
        return Object.keys(layout).length > 0 ? { layout } : {};
    }

    /** The `focus` block: only what differs from the defaults, so the elements that never set it carry nothing. */
    private _serializeFocus(): { focus?: Record<string, string> } {
        const focus: Record<string, string> = {};
        if (this._focusMode !== 'auto') focus.mode = this._focusMode;
        for (const direction of UI_FOCUS_DIRECTIONS) {
            const name = this.focusNeighbour(direction);
            if (name) focus[direction] = name;
        }
        return Object.keys(focus).length > 0 ? { focus } : {};
    }

    /**
     * Per-UI-type payload, merged into the `ui` block. Distinct from {@link _serializePayload}, which
     * contributes to the node's top level — the two names must not be confused when overriding.
     * @internal
     */
    protected _serializeUIPayload(): any { return {}; }

    /** @internal */
    protected _serializePayload(): any {
        return {
            // Unlike every other node family, UI persists `visible`: a panel authored hidden and revealed
            // by a script is the common case here.
            visible: this._visible,
            ui: {
                ...this._serializeUIBase(), ...this._serializeUIPayload(),
                // Hidden on its own account: an element keeps its visibility whatever its parent's (see the parse).
                ...(this._visible ? {} : { ownVisibility: true }),
            },
        };
    }

    /** @internal Restore the shared UI block. Subclasses read their payload from the same `json.ui` object. */
    protected _parseUIBase(ui: any): void {
        if (!ui) return;
        this._anchorMin = numTuple(ui.anchorMin, [0, 0]);
        this._anchorMax = numTuple(ui.anchorMax, [0, 0]);
        this._offsetMin = numTuple(ui.offsetMin, [0, 0]);
        this._offsetMax = numTuple(ui.offsetMax, [100, 100]);
        this._pivot = numTuple(ui.pivot, [0, 0]);
        if (typeof ui.rotationDeg === 'number') this._rotationDeg = ui.rotationDeg;
        this._scale2d = numTuple(ui.scale2d, [1, 1]);
        if (typeof ui.opacity === 'number') this._opacity = clamp(ui.opacity, 0, 1);
        // Absent: the class's own default (a panel's dark wash, a stack's nothing), not white for everyone.
        this._tint = numTuple(ui.tint, this._tint);
        if (typeof ui.zOrder === 'number') this._zOrder = ui.zOrder;
        if (typeof ui.interactive === 'boolean') this._interactive = ui.interactive;
        if (typeof ui.clip === 'boolean') this._clip = ui.clip;
        if (ui.sizing === 'content' || ui.sizing === 'fixed') this._sizing = ui.sizing;
        this._padding = numTuple(ui.padding, [0, 0, 0, 0]);
        if (typeof ui.borderRadius === 'number') this._borderRadius = Math.max(0, ui.borderRadius);
        if (typeof ui.borderWidth === 'number') this._borderWidth = Math.max(0, ui.borderWidth);
        this._borderColor = numTuple(ui.borderColor, rgba(0, 0, 0, 1));
        const layout = ui.layout && typeof ui.layout === 'object' ? ui.layout : {};
        this._grow = typeof layout.grow === 'number' ? Math.max(0, layout.grow) : 0;
        this._shrink = typeof layout.shrink === 'number' ? Math.max(0, layout.shrink) : 0;
        this._basis = typeof layout.basis === 'number' && layout.basis >= 0 ? layout.basis : -1;
        this._minSize = numTuple(layout.minSize, [0, 0]);
        this._maxSize = numTuple(layout.maxSize, [0, 0]);
        this._margin = numTuple(layout.margin, [0, 0, 0, 0]);
        this._alignSelf = ALIGN_SELVES.includes(layout.alignSelf) ? layout.alignSelf : 'auto';
        this._ignoreLayout = layout.ignore === true;
        this._style = typeof ui.style === 'string' ? ui.style.trim() : '';
        this._styleOverrides = new Set(Array.isArray(ui.styleOverrides) ? ui.styleOverrides.filter((k: unknown): k is string => typeof k === 'string') : []);
        const box = ui.box && typeof ui.box === 'object' ? ui.box : {};
        this._gradientColor = numTuple(box.gradientColor, rgba(0, 0, 0, 0));
        this._gradientAngle = typeof box.gradientAngle === 'number' ? box.gradientAngle : 180;
        this._cornerRadii = numTuple(box.cornerRadii, [0, 0, 0, 0]);
        this._shadowColor = numTuple(box.shadowColor, rgba(0, 0, 0, 0));
        this._shadowOffset = numTuple(box.shadowOffset, [0, 4]);
        this._shadowBlur = typeof box.shadowBlur === 'number' ? Math.max(0, box.shadowBlur) : 8;
        this._shadowSpread = typeof box.shadowSpread === 'number' ? box.shadowSpread : 0;
        const focus = ui.focus && typeof ui.focus === 'object' ? ui.focus : {};
        this._focusMode = FOCUS_MODES.includes(focus.mode) ? focus.mode : 'auto';
        const name = (v: unknown) => typeof v === 'string' ? v.trim() : '';
        this._focusUp = name(focus.up);
        this._focusDown = name(focus.down);
        this._focusLeft = name(focus.left);
        this._focusRight = name(focus.right);
        this._focusNext = name(focus.next);
        this._focusPrevious = name(focus.previous);
    }

    /**
     * The shared parse tail for every UI type. Ends at `Node.finishParse`, which already calls
     * `parent.addChild(node)`; a second `addChild` would fire a spurious reparent SCENE_CHANGED per node.
     * @internal
     */
    protected static _parseUI(node: UINode, parent: Node, json: any): void {
        node._parseUIBase(json?.ui);
        node._parsePayload(json?.ui ?? {});
        // Assigned to the field, not through the setter: the setter emits a visibility SCENE_CHANGED and
        // a scene load is not an edit.
        if (json?.visible === false) {
            if (json?.ui?.ownVisibility !== true) hiddenTheOldWay.add(node);
            if (!hiddenWithParent(parent, json)) node._visible = false;
        }
        Node.finishParse(node, parent, json);
    }

    /** @internal Per-type payload restore. Mirrors {@link _serializePayload}. */
    protected _parsePayload(_ui: any): void { /* no payload on the base */ }


    public static parse(parent: Node, json: any): void {
        UINode._parseUI(new UINode(json.name, json.type, json.id), parent, json);
    }
}
