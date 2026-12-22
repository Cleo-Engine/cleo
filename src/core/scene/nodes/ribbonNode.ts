import { vec3 } from "gl-matrix";
import { Node } from "./node";
import type { NodeType } from "./nodeType";
import { parseCurve, parseGradient, type Curve, type Gradient } from "../../math";
import { RibbonMesh, raycastRibbon, ribbonBounds, type RibbonDrawable, type RibbonPart } from "../../ribbon";

/** Whether a width is metres in the world, or pixels on the screen whatever the distance. */
export type RibbonWidthUnits = 'world' | 'pixels';
/** Which way a ribbon turns its face: to the camera, or flat in its node's XY plane (paint on a floor). */
export type RibbonFacing = 'camera' | 'flat';
/** How a texture runs along a ribbon: once over its whole length, or again every `tileLength`. */
export type RibbonTextureMode = 'stretch' | 'tile';

/** How wide it is and how it looks: what a Line and a Trail share. */
export interface RibbonOptions {
    width?: number;
    widthUnits?: RibbonWidthUnits;
    /** The width along it, as a factor of `width`; null keeps it even. */
    widthCurve?: Curve | null;
    color?: number[];
    opacity?: number;
    /** The colour along it, multiplied by `color`; null keeps it even. */
    gradient?: Gradient | null;
    textureId?: string | null;
    textureMode?: RibbonTextureMode;
    tileLength?: number;
    textureScroll?: number;
    blend?: 'alpha' | 'additive';
    intensity?: number;
    softness?: number;
    facing?: RibbonFacing;
    sortingOrder?: number;
    onTop?: boolean;
}

const num = (v: unknown, fallback: number, min = -Infinity, max = Infinity): number =>
    typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback;

const DEFAULTS = {
    width: 0.1, widthUnits: 'world' as RibbonWidthUnits, color: [1, 1, 1], opacity: 1, textureMode: 'stretch' as RibbonTextureMode,
    tileLength: 1, textureScroll: 0, blend: 'alpha' as 'alpha' | 'additive', intensity: 1, softness: 0,
    facing: 'camera' as RibbonFacing, sortingOrder: 0, onTop: false,
};

/** What a Line (LineNode) and a Trail (TrailNode) have in common: a ribbon's width, colour, texture and blend. */
export abstract class RibbonNode extends Node implements RibbonDrawable {
    public readonly isRibbon = true as const;

    private _width: number;
    private _widthUnits: RibbonWidthUnits;
    private _widthCurve: Curve | null;
    private _color: [number, number, number];
    private _opacity: number;
    private _gradient: Gradient | null;
    private _textureId: string | null;
    private _textureMode: RibbonTextureMode;
    private _tileLength: number;
    private _textureScroll: number;
    private _blend: 'alpha' | 'additive';
    private _intensity: number;
    private _softness: number;
    private _facing: RibbonFacing;
    private _sortingOrder: number;
    private _onTop: boolean;

    /** Its geometry; `_stale` marks it out of date. */
    protected readonly _mesh = new RibbonMesh();
    protected _stale = true;
    protected readonly _part: RibbonPart = {
        start: 0, count: 0, textureId: null, tile: 0, scroll: 0, blend: 'alpha', intensity: 1, opacity: 1, softness: 0,
        pixels: false, flat: false, dash: null, lit: false, receive: 0, onTop: false,
    };
    private readonly _parts: readonly RibbonPart[] = [this._part];

    protected constructor(name: string, type: NodeType, options: RibbonOptions, defaultWidth: number, id: string) {
        super(name, type, id);
        const o = options;
        this._width = num(o.width, defaultWidth, 0);
        this._widthUnits = o.widthUnits === 'pixels' ? 'pixels' : 'world';
        this._widthCurve = o.widthCurve ? parseCurve(o.widthCurve) : null;
        this._color = RibbonNode._rgb(o.color);
        this._opacity = num(o.opacity, 1, 0, 1);
        this._gradient = o.gradient ? parseGradient(o.gradient) : null;
        this._textureId = typeof o.textureId === 'string' && o.textureId ? o.textureId : null;
        this._textureMode = o.textureMode === 'tile' ? 'tile' : 'stretch';
        this._tileLength = num(o.tileLength, DEFAULTS.tileLength, 0.001);
        this._textureScroll = num(o.textureScroll, 0);
        this._blend = o.blend === 'additive' ? 'additive' : 'alpha';
        this._intensity = num(o.intensity, 1, 0);
        this._softness = num(o.softness, 0, 0, 1);
        this._facing = o.facing === 'flat' ? 'flat' : 'camera';
        this._sortingOrder = num(o.sortingOrder, 0);
        this._onTop = o.onTop === true;
    }

    private static _rgb(v: unknown): [number, number, number] {
        const c = v as ArrayLike<number> | undefined;
        return c && c.length >= 3 ? [num(c[0], 1, 0), num(c[1], 1, 0), num(c[2], 1, 0)] : [1, 1, 1];
    }

    /** Set a look field: `shape` when the geometry holds it, so it has to be built again. */
    protected _set(key: string, value: unknown, shape: boolean): void {
        const self = this as any, prev = self['_' + key];
        self['_' + key] = value;
        if (shape) this._stale = true;
        this._notifyChange('component', key, prev, value);
    }

    /** How wide it is: metres, or pixels with `widthUnits` 'pixels'. The node's scale does not change it. */
    public get width(): number { return this._width; }
    public set width(v: number) { this._set('width', num(v, this._width, 0), true); }
    public get widthUnits(): RibbonWidthUnits { return this._widthUnits; }
    public set widthUnits(v: RibbonWidthUnits) { this._set('widthUnits', v === 'pixels' ? 'pixels' : 'world', false); }
    /** The width along it, as a factor of {@link width}, or null for an even one. Assign a new curve to change it. */
    public get widthCurve(): Curve | null { return this._widthCurve; }
    public set widthCurve(v: Curve | null) { this._set('widthCurve', v ? parseCurve(v) : null, true); }
    /** Its colour, over the gradient and the texture. */
    public get color(): [number, number, number] { return this._color; }
    public set color(v: [number, number, number]) { this._set('color', RibbonNode._rgb(v), true); }
    public get opacity(): number { return this._opacity; }
    public set opacity(v: number) { this._set('opacity', num(v, this._opacity, 0, 1), false); }
    /** The colour along it, or null for an even one. Assign a new gradient to change it. */
    public get gradient(): Gradient | null { return this._gradient; }
    public set gradient(v: Gradient | null) { this._set('gradient', v ? parseGradient(v) : null, true); }
    /** The texture drawn along it, by id, or null. */
    public get textureId(): string | null { return this._textureId; }
    public set textureId(v: string | null) { this._set('textureId', typeof v === 'string' && v ? v : null, false); }
    public get textureMode(): RibbonTextureMode { return this._textureMode; }
    public set textureMode(v: RibbonTextureMode) { this._set('textureMode', v === 'tile' ? 'tile' : 'stretch', false); }
    /** Metres a tiled texture repeats over. */
    public get tileLength(): number { return this._tileLength; }
    public set tileLength(v: number) { this._set('tileLength', num(v, this._tileLength, 0.001), false); }
    /** Repeats a second the texture slides along it. */
    public get textureScroll(): number { return this._textureScroll; }
    public set textureScroll(v: number) { this._set('textureScroll', num(v, this._textureScroll), false); }
    public get blend(): 'alpha' | 'additive' { return this._blend; }
    public set blend(v: 'alpha' | 'additive') { this._set('blend', v === 'additive' ? 'additive' : 'alpha', false); }
    /** Its brightness: over 1 it glows through bloom. */
    public get intensity(): number { return this._intensity; }
    public set intensity(v: number) { this._set('intensity', num(v, this._intensity, 0), false); }
    /** How far in from its edges it fades, 0 (crisp) to 1 (to its middle). */
    public get softness(): number { return this._softness; }
    public set softness(v: number) { this._set('softness', num(v, this._softness, 0, 1), false); }
    public get facing(): RibbonFacing { return this._facing; }
    public set facing(v: RibbonFacing) { this._set('facing', v === 'flat' ? 'flat' : 'camera', false); }
    /** Which is drawn over which in a 2D scene: higher on top, as a sprite's. */
    public get sortingOrder(): number { return this._sortingOrder; }
    public set sortingOrder(v: number) { this._set('sortingOrder', num(v, this._sortingOrder), false); }
    /** Drawn over everything in front of it. */
    public get onTop(): boolean { return this._onTop; }
    public set onTop(v: boolean) { this._set('onTop', v === true, false); }

    /** Bring `_mesh` up to date. Called only while `_stale`. */
    protected abstract _build(mesh: RibbonMesh): void;
    public abstract get ribbonInWorld(): boolean;

    /** @internal */
    public ribbonMesh(): RibbonMesh {
        if (this._stale) {
            this._stale = false;
            this._mesh.clear();
            this._build(this._mesh);
        }
        return this._mesh;
    }

    /** @internal */
    public ribbonParts(): readonly RibbonPart[] {
        const p = this._part;
        p.count = this.ribbonMesh().indexCount;
        p.textureId = this._textureId;
        p.tile = this._textureMode === 'tile' ? this._tileLength : 0;
        p.scroll = this._textureScroll;
        p.blend = this._blend;
        p.intensity = this._intensity;
        p.opacity = this._opacity;
        p.softness = this._softness;
        p.pixels = this._widthUnits === 'pixels';
        p.flat = this._facing === 'flat';
        p.onTop = this._onTop;
        return this._parts;
    }

    public getBoundingBox(): { min: vec3, max: vec3 } {
        const mesh = this.ribbonMesh();
        const box = ribbonBounds(mesh, this.ribbonInWorld ? null : this.worldTransform, this._widthUnits === 'pixels' ? 0.05 : Math.max(0.01, mesh.maxHalfWidth));
        if (box) return { min: vec3.clone(box.min), max: vec3.clone(box.max) };
        const p = this.worldPosition;
        return { min: vec3.fromValues(p[0] - 0.05, p[1] - 0.05, p[2] - 0.05), max: vec3.fromValues(p[0] + 0.05, p[1] + 0.05, p[2] + 0.05) };
    }

    /** @internal The nearest hit of a world ray on the ribbon itself (Raycaster.raycast): its box is mostly empty. */
    public raycastNode(origin: vec3, dir: vec3, maxT: number): { t: number; instance: number } | null {
        return raycastRibbon(this.ribbonMesh(), this.ribbonInWorld ? null : this.worldTransform, this._widthUnits === 'pixels', origin, dir, maxT);
    }

    /** The shared fields of a serialized payload, those at their default left out. */
    protected _ribbonPayload(defaultWidth: number): Record<string, unknown> {
        const out: Record<string, unknown> = {};
        const self = this as any;
        if (this._width !== defaultWidth) out.width = this._width;
        for (const key of ['widthUnits', 'opacity', 'textureMode', 'tileLength', 'textureScroll', 'blend', 'intensity', 'softness', 'facing', 'sortingOrder', 'onTop'] as const)
            if (self['_' + key] !== DEFAULTS[key]) out[key] = self['_' + key];
        if (this._color.some(c => c !== 1)) out.color = [...this._color];
        if (this._widthCurve) out.widthCurve = { keys: this._widthCurve.keys.map(k => ({ ...k })) };
        if (this._gradient) out.gradient = {
            color: this._gradient.color.map(k => ({ t: k.t, c: [...k.c] })),
            alpha: this._gradient.alpha.map(k => ({ ...k })),
        };
        if (this._textureId) out.textureId = this._textureId;
        return out;
    }
}
