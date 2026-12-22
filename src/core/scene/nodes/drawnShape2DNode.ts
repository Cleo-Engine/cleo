import { v4 as uuidv4 } from 'uuid';
import type { vec3 } from "gl-matrix";
import { Node } from "./node";
import { Shape2DNode } from "./shape2DNode";
import { convexPieces2D, DEG2RAD, evaluateGradient, parseGradient, polygonArea2x2D, triangulatePolygon2D, type Gradient } from "../../math";
import { addRibbonStrip, RibbonMesh, raycastRibbon, type RibbonDrawable, type RibbonPart } from "../../ribbon";

/**
 * What a Shape 2D is: all but the `polygon` fill the node's `size`; a polygon runs through its `points`, and may fold
 * inward.
 */
export type DrawnShape2DForm = 'rectangle' | 'roundedRectangle' | 'ellipse' | 'capsule' | 'ring' | 'star' | 'regular' | 'polygon';
export const DRAWN_SHAPE_2D_FORMS: readonly DrawnShape2DForm[] =
    ['rectangle', 'roundedRectangle', 'ellipse', 'capsule', 'ring', 'star', 'regular', 'polygon'];

/** Whether 2D bodies collide with it: not at all, on every side, or from above only. */
export type DrawnShape2DSolid = 'none' | 'solid' | 'oneWay';

export interface DrawnShape2DOptions {
    form?: DrawnShape2DForm;
    size?: ArrayLike<number>;
    points?: ArrayLike<number>;
    cornerRadius?: number;
    sides?: number;
    innerRadius?: number;
    fill?: boolean;
    color?: ArrayLike<number>;
    opacity?: number;
    gradient?: Gradient | null;
    gradientType?: 'linear' | 'radial';
    gradientAngle?: number;
    textureId?: string | null;
    textureMode?: 'stretch' | 'tile';
    tileSize?: number;
    outlineWidth?: number;
    outlineColor?: ArrayLike<number>;
    blend?: 'alpha' | 'additive';
    intensity?: number;
    sortingOrder?: number;
    lit?: boolean;
    shadowIntensity?: number;
    solid?: DrawnShape2DSolid;
    layer?: number;
    mask?: number;
}

/** What a field left out is, and so what a save leaves out. */
const DEFAULTS = {
    form: 'rectangle' as DrawnShape2DForm, cornerRadius: 0.2, sides: 5, innerRadius: 0.5, fill: true, opacity: 1,
    gradientType: 'linear' as 'linear' | 'radial', gradientAngle: 90, textureId: null as string | null,
    textureMode: 'stretch' as 'stretch' | 'tile', tileSize: 1, outlineWidth: 0, blend: 'alpha' as 'alpha' | 'additive',
    intensity: 1, sortingOrder: 0, lit: false, shadowIntensity: 1, solid: 'none' as DrawnShape2DSolid, layer: 1, mask: -1,
};
type Field = keyof typeof DEFAULTS;
const FIELDS = Object.keys(DEFAULTS) as Field[];
/** The fields its triangles hold: changing one builds them again. */
const SHAPE_FIELDS: ReadonlySet<string> = new Set(['form', 'cornerRadius', 'sides', 'innerRadius', 'fill', 'gradientType', 'gradientAngle', 'textureMode', 'tileSize', 'outlineWidth']);
/** The numbers' ranges. */
const RANGE: Partial<Record<Field, [number, number]>> = {
    cornerRadius: [0, Infinity], sides: [3, 64], innerRadius: [0, 0.99], opacity: [0, 1], tileSize: [0.001, Infinity],
    outlineWidth: [0, Infinity], intensity: [0, Infinity], shadowIntensity: [0, 1],
};
const CHOICES: Partial<Record<Field, readonly string[]>> = {
    form: DRAWN_SHAPE_2D_FORMS, gradientType: ['linear', 'radial'], textureMode: ['stretch', 'tile'], blend: ['alpha', 'additive'],
    solid: ['none', 'solid', 'oneWay'],
};

/** Corners of a whole ellipse as it is drawn, and as bodies collide with it. */
const DRAWN_CORNERS = 64;
const SOLID_CORNERS = 24;
/** A gradient's fill is cut into triangles no longer than this part of the shape, so its colours run smoothly. */
const GRADIENT_CELLS = 28;

const rgb = (v: ArrayLike<number> | undefined, fallback: readonly number[]): [number, number, number] =>
    v && v.length >= 3 && Number.isFinite(v[0]) && Number.isFinite(v[1]) && Number.isFinite(v[2])
        ? [Math.max(0, v[0]), Math.max(0, v[1]), Math.max(0, v[2])] : [fallback[0], fallback[1], fallback[2]];

/** `value` as field `key` holds it: in range, one of its choices, or `fallback`. */
function clean<K extends Field>(key: K, value: unknown, fallback: (typeof DEFAULTS)[K]): (typeof DEFAULTS)[K] {
    const base = DEFAULTS[key], choices = CHOICES[key];
    if (choices) return (choices.includes(value as string) ? value : fallback) as any;
    if (key === 'textureId') return (typeof value === 'string' && value ? value : null) as any;
    if (typeof base === 'boolean') return (value === undefined ? fallback : value === true) as any;
    if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
    const [min, max] = RANGE[key] ?? [-Infinity, Infinity];
    const v = Math.min(max, Math.max(min, value));
    return (key === 'sides' || key === 'layer' || key === 'mask' ? Math.trunc(v) : v) as any;
}

/**
 * A flat shape drawn in a 2D scene (a Shape 2D): a rectangle, an ellipse, a star, a polygon drawn point by point.
 * Filled with a colour, a gradient or a texture, outlined, lit by the scene's 2D lights if asked, and solid to 2D
 * bodies if asked: ground drawn and walked on with one node. Unlike a box Collider 2D, every form turns and scales with
 * its node. A solid one stays where it is put, or carries what stands on it when a script moves it; it never falls (a
 * Collider 2D with mass does).
 */
export class DrawnShape2DNode extends Shape2DNode implements RibbonDrawable {
    public readonly isRibbon = true as const;
    public readonly ribbonInWorld = false;

    private _values: { -readonly [K in Field]: (typeof DEFAULTS)[K] } = { ...DEFAULTS };
    private _color: [number, number, number] = [1, 1, 1];
    private _outlineColor: [number, number, number] = [0, 0, 0];
    private _gradient: Gradient | null = null;

    private readonly _mesh = new RibbonMesh();
    private _stale = true;
    /** What the mesh was built from of the plain fields a grip writes. */
    private _meshSize: [number, number] = [NaN, NaN];
    private _meshPoints: number[] = [];
    private _fillCount = 0;
    private readonly _fillPart: RibbonPart;
    private readonly _outlinePart: RibbonPart;
    private readonly _parts: RibbonPart[] = [];
    private _pieces: { form: string; version: number; world: number[][] } | null = null;

    /** @internal Where it was at the last 2D physics step: its motion since carries what stands on it. */
    public lastX: number = NaN;
    public lastY: number = NaN;

    constructor(name: string, options: DrawnShape2DOptions = {}, id: string = uuidv4()) {
        super(name, 'shape2D', [1, 1], id);
        for (const key of FIELDS) (this._values as any)[key] = clean(key, (options as any)[key], DEFAULTS[key]);
        const s = options.size;
        if (s && s.length >= 2) this.size = [Math.max(0, +s[0] || 0), Math.max(0, +s[1] || 0)];
        this.points = [-0.5, -0.5, 0.5, -0.5, 0.5, 0.5, -0.5, 0.5];
        const p = options.points;
        if (p && p.length >= 6 && Array.from(p).every(Number.isFinite)) this.points = Array.from(p).slice(0, p.length - (p.length % 2));
        this._color = rgb(options.color, [1, 1, 1]);
        this._outlineColor = rgb(options.outlineColor, [0, 0, 0]);
        this._gradient = options.gradient ? parseGradient(options.gradient) : null;
        const part = (): RibbonPart => ({
            start: 0, count: 0, textureId: null, tile: 0, scroll: 0, blend: 'alpha', intensity: 1, opacity: 1, softness: 0,
            pixels: false, flat: true, dash: null, lit: false, receive: 1, onTop: false,
        });
        this._fillPart = part();
        this._outlinePart = part();
        this._shapeForGrips();
    }

    /** Which of the 2D shapes' grips it takes (Shape2DNode): its size's, turned with the node, or a polygon's corners'. */
    private _shapeForGrips(): void { this.shape = this._values.form === 'polygon' ? 'polygon' : 'capsule'; }

    private _put<K extends Field>(key: K, value: unknown): void {
        const prev = this._values[key];
        this._values[key] = clean(key, value, prev);
        if (key === 'form') this._shapeForGrips();
        if (SHAPE_FIELDS.has(key)) this._stale = true;
        this._notifyChange('component', key, prev, this._values[key]);
    }

    /** What it is: every form but `polygon` fills {@link size}; a polygon runs through {@link points}. */
    public get form(): DrawnShape2DForm { return this._values.form; }
    public set form(v: DrawnShape2DForm) { this._put('form', v); }
    /** A rounded rectangle's corners' radius. */
    public get cornerRadius(): number { return this._values.cornerRadius; }
    public set cornerRadius(v: number) { this._put('cornerRadius', v); }
    /** A star's points, or a regular polygon's sides. */
    public get sides(): number { return this._values.sides; }
    public set sides(v: number) { this._put('sides', v); }
    /** A ring's hole, or a star's inner corners, as a part of its size, 0 to 1. */
    public get innerRadius(): number { return this._values.innerRadius; }
    public set innerRadius(v: number) { this._put('innerRadius', v); }
    /** Whether its inside is drawn: off leaves its outline. */
    public get fill(): boolean { return this._values.fill; }
    public set fill(v: boolean) { this._put('fill', v); }
    /** The fill's colour, over its gradient and texture. */
    public get color(): [number, number, number] { return this._color; }
    public set color(v: [number, number, number]) { const prev = this._color; this._color = rgb(v, prev); this._stale = true; this._notifyChange('component', 'color', prev, this._color); }
    public get opacity(): number { return this._values.opacity; }
    public set opacity(v: number) { this._put('opacity', v); }
    /** The fill's gradient, or null for one colour. Assign a new one to change it. */
    public get gradient(): Gradient | null { return this._gradient; }
    public set gradient(v: Gradient | null) { const prev = this._gradient; this._gradient = v ? parseGradient(v) : null; this._stale = true; this._notifyChange('component', 'gradient', prev, this._gradient); }
    public get gradientType(): 'linear' | 'radial' { return this._values.gradientType; }
    public set gradientType(v: 'linear' | 'radial') { this._put('gradientType', v); }
    /** Which way a linear gradient runs, degrees: 0 to the right, 90 up. */
    public get gradientAngle(): number { return this._values.gradientAngle; }
    public set gradientAngle(v: number) { this._put('gradientAngle', v); }
    /** The fill's texture by id, or null. */
    public get textureId(): string | null { return this._values.textureId; }
    public set textureId(v: string | null) { this._put('textureId', v); }
    /** The texture once over the whole shape, or again every {@link tileSize}. */
    public get textureMode(): 'stretch' | 'tile' { return this._values.textureMode; }
    public set textureMode(v: 'stretch' | 'tile') { this._put('textureMode', v); }
    /** Units one tile of the texture is across. */
    public get tileSize(): number { return this._values.tileSize; }
    public set tileSize(v: number) { this._put('tileSize', v); }
    /** The outline's width, world units whatever the node's scale; 0 for none. */
    public get outlineWidth(): number { return this._values.outlineWidth; }
    public set outlineWidth(v: number) { this._put('outlineWidth', v); }
    public get outlineColor(): [number, number, number] { return this._outlineColor; }
    public set outlineColor(v: [number, number, number]) { const prev = this._outlineColor; this._outlineColor = rgb(v, prev); this._stale = true; this._notifyChange('component', 'outlineColor', prev, this._outlineColor); }
    public get blend(): 'alpha' | 'additive' { return this._values.blend; }
    public set blend(v: 'alpha' | 'additive') { this._put('blend', v); }
    /** Its brightness: over 1 it glows through bloom. */
    public get intensity(): number { return this._values.intensity; }
    public set intensity(v: number) { this._put('intensity', v); }
    /** Which is drawn over which: higher on top, as a sprite's. */
    public get sortingOrder(): number { return this._values.sortingOrder; }
    public set sortingOrder(v: number) { this._put('sortingOrder', v); }
    /** Whether the scene's 2D lights and ambient light it, as a lit sprite. */
    public get lit(): boolean { return this._values.lit; }
    public set lit(v: boolean) { this._put('lit', v); }
    /** How much the 2D shadows darken it when it is lit, 0 to 1. */
    public get shadowIntensity(): number { return this._values.shadowIntensity; }
    public set shadowIntensity(v: number) { this._put('shadowIntensity', v); }
    /** Whether 2D bodies collide with it. */
    public get solid(): DrawnShape2DSolid { return this._values.solid; }
    public set solid(v: DrawnShape2DSolid) { this._put('solid', v); }
    /** The collision layer it is on when it is solid: one bit (layer 1, Default, is 1). */
    public get layer(): number { return this._values.layer; }
    public set layer(v: number) { this._put('layer', v); }
    /** The layers it collides with when it is solid (bits); -1 = all. */
    public get mask(): number { return this._values.mask; }
    public set mask(v: number) { this._put('mask', v); }

    /** What a collider answers (Body2DNode): the 2D world asks its shapes and its colliders alike. */
    public get enabled(): boolean { return this._values.solid !== 'none'; }
    public get kind(): 'solid' | 'oneWay' { return this._values.solid === 'oneWay' ? 'oneWay' : 'solid'; }

    /** Its outer outline in its own space, counter-clockwise flat xy pairs. */
    public outline(out: number[] = []): number[] { return this._outlineOf(DRAWN_CORNERS, out); }

    private _outlineOf(corners: number, out: number[]): number[] {
        out.length = 0;
        const v = this._values, hw = Math.max(0, this.size[0]) / 2, hh = Math.max(0, this.size[1]) / 2;
        /** A quarter-turn arc's points, from `from` degrees, round (cx, cy). */
        const arc = (cx: number, cy: number, r: number, from: number, sweep: number) => {
            const n = Math.max(2, Math.round(corners * sweep / 360));
            for (let i = 0; i <= n; i++) { const a = (from + sweep * i / n) * DEG2RAD; out.push(cx + r * Math.cos(a), cy + r * Math.sin(a)); }
        };
        switch (v.form) {
            case 'polygon': {
                for (let i = 0; i + 1 < this.points.length; i += 2)
                    if (Number.isFinite(this.points[i]) && Number.isFinite(this.points[i + 1])) out.push(this.points[i], this.points[i + 1]);
                if (polygonArea2x2D(out, out.length / 2) < 0) {
                    const turned: number[] = [];
                    for (let i = out.length - 2; i >= 0; i -= 2) turned.push(out[i], out[i + 1]);
                    out.length = 0;
                    out.push(...turned);
                }
                return out;
            }
            case 'roundedRectangle': case 'capsule': {
                const r = Math.min(hw, hh, v.form === 'capsule' ? Infinity : v.cornerRadius);
                if (r <= 1e-6) break;
                arc(hw - r, -hh + r, r, -90, 90);
                arc(hw - r, hh - r, r, 0, 90);
                arc(-hw + r, hh - r, r, 90, 90);
                arc(-hw + r, -hh + r, r, 180, 90);
                return out;
            }
            case 'ellipse': case 'ring':
                for (let i = 0; i < corners; i++) { const a = 2 * Math.PI * i / corners; out.push(hw * Math.cos(a), hh * Math.sin(a)); }
                return out;
            case 'star': case 'regular': {
                const star = v.form === 'star', n = star ? v.sides * 2 : v.sides;
                for (let i = 0; i < n; i++) {
                    const a = Math.PI / 2 + 2 * Math.PI * i / n, k = star && i % 2 === 1 ? Math.max(0.01, v.innerRadius) : 1;
                    out.push(hw * k * Math.cos(a), hh * k * Math.sin(a));
                }
                return out;
            }
        }
        out.push(-hw, -hh, hw, -hh, hw, hh, -hw, hh);
        return out;
    }

    /** What else than Shape2DNode's own fields its outline depends on (see worldOutline). */
    protected _outlineExtra(): string {
        const v = this._values;
        return `${v.form}|${v.cornerRadius}|${v.sides}|${v.innerRadius}`;
    }

    /**
     * What 2D bodies collide with, in the world: convex polygons, counter-clockwise flat xy pairs. An outline that folds
     * inward, or a ring, is several. `version` moves whenever they change.
     */
    public solidPieces(): { readonly pieces: readonly (readonly number[])[], readonly version: number } {
        const version = this.worldOutline().version;
        if (this._pieces?.version === version) return { pieces: this._pieces.world, version };
        const local = this._outlineOf(SOLID_CORNERS, []);
        const pieces: number[][] = [];
        if (this._values.form === 'ring' && this._values.innerRadius > 0) {
            const n = local.length / 2, k = this._values.innerRadius;
            for (let i = 0; i < n; i++) {
                const j = (i + 1) % n, ax = local[i * 2], ay = local[i * 2 + 1], bx = local[j * 2], by = local[j * 2 + 1];
                pieces.push([ax * k, ay * k, ax, ay, bx, by, bx * k, by * k]);
            }
        } else pieces.push(...convexPieces2D(local));
        const m = this.worldTransform;
        for (const piece of pieces) {
            for (let i = 0; i < piece.length; i += 2) {
                const x = piece[i], y = piece[i + 1];
                piece[i] = m[0] * x + m[4] * y + m[12];
                piece[i + 1] = m[1] * x + m[5] * y + m[13];
            }
            if (polygonArea2x2D(piece, piece.length / 2) >= 0) continue;
            const turned: number[] = [];
            for (let i = piece.length - 2; i >= 0; i -= 2) turned.push(piece[i], piece[i + 1]);
            for (let i = 0; i < turned.length; i++) piece[i] = turned[i];
        }
        this._pieces = { form: this._values.form, version, world: pieces };
        return { pieces, version };
    }

    /** @internal */
    public ribbonMesh(): RibbonMesh {
        const pts = this._meshPoints, polygon = this._values.form === 'polygon';
        if (!this._stale && (this._meshSize[0] !== this.size[0] || this._meshSize[1] !== this.size[1]
            || (polygon && (pts.length !== this.points.length || this.points.some((v, i) => v !== pts[i]))))) this._stale = true;
        if (this._stale) {
            this._stale = false;
            this._meshSize = [this.size[0], this.size[1]];
            this._meshPoints = polygon ? [...this.points] : [];
            this._build();
        }
        return this._mesh;
    }

    private _build(): void {
        const mesh = this._mesh, v = this._values;
        mesh.clear();
        const outline = this.outline([]), n = outline.length / 2;
        this._fillCount = 0;
        if (n < 3) return;
        const hole: number[] = [];
        if (v.form === 'ring' && v.innerRadius > 0) for (const c of outline) hole.push(c * v.innerRadius);

        if (v.fill) {
            const verts = outline.slice(), tris: number[] = [];
            if (hole.length > 0) {
                verts.push(...hole);
                for (let i = 0; i < n; i++) { const j = (i + 1) % n; tris.push(i, j, n + i, n + i, j, n + j); }
            } else tris.push(...triangulatePolygon2D(outline));
            this._fillWith(verts, tris);
            this._fillCount = mesh.indexCount;
        }
        if (v.outlineWidth > 0) for (const ring of hole.length > 0 ? [outline, hole] : [outline]) {
            const count = ring.length / 2, positions: number[] = [], colors: number[] = [], distances: number[] = [], fractions: number[] = [];
            let run = 0;
            for (let i = 0; i < count; i++) {
                if (i > 0) run += Math.hypot(ring[i * 2] - ring[i * 2 - 2], ring[i * 2 + 1] - ring[i * 2 - 1]);
                positions.push(ring[i * 2], ring[i * 2 + 1], 0);
                colors.push(...this._outlineColor, 1);
                distances.push(run);
                fractions.push(0);
            }
            addRibbonStrip(mesh, {
                count, closed: true, positions, colors, distances, fractions, halfWidths: new Array(count).fill(v.outlineWidth / 2),
                closeDistance: run, join: 'miter', cap: 'butt',
            });
        }
    }

    /** The fill's triangles into the mesh, with their colours and texture coordinates. */
    private _fillWith(verts: number[], tris: number[]): void {
        const v = this._values, mesh = this._mesh, gradient = this._gradient;
        let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
        for (let i = 0; i < verts.length; i += 2) {
            x0 = Math.min(x0, verts[i]); x1 = Math.max(x1, verts[i]);
            y0 = Math.min(y0, verts[i + 1]); y1 = Math.max(y1, verts[i + 1]);
        }
        const w = Math.max(1e-9, x1 - x0), h = Math.max(1e-9, y1 - y0), cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
        let indices = tris;
        if (gradient) indices = refine(verts, tris, Math.hypot(w, h) / GRADIENT_CELLS);
        const a = v.gradientAngle * DEG2RAD, dx = Math.cos(a), dy = Math.sin(a);
        // From one side of the shape to the other, along the angle.
        const reach = Math.max(1e-9, (Math.abs(dx) * w + Math.abs(dy) * h) / 2);
        for (let i = 0; i < verts.length; i += 2) {
            const x = verts[i], y = verts[i + 1];
            const t = !gradient ? 0 : v.gradientType === 'radial' ? Math.hypot((x - cx) / (w / 2), (y - cy) / (h / 2))
                : 0.5 + ((x - cx) * dx + (y - cy) * dy) / (2 * reach);
            const g = gradient ? evaluateGradient(gradient, Math.min(1, Math.max(0, t))) : null;
            const tile = v.textureMode === 'tile';
            mesh.placed(x, y, 0, this._color[0] * (g ? g[0] : 1), this._color[1] * (g ? g[1] : 1), this._color[2] * (g ? g[2] : 1), g ? g[3] : 1,
                tile ? x / v.tileSize : (x - x0) / w, tile ? y / v.tileSize : (y - y0) / h);
        }
        for (let i = 0; i < indices.length; i += 3) mesh.triangle(indices[i], indices[i + 1], indices[i + 2]);
    }

    /** @internal */
    public ribbonParts(): readonly RibbonPart[] {
        const mesh = this.ribbonMesh(), v = this._values, parts = this._parts;
        parts.length = 0;
        for (const p of [this._fillPart, this._outlinePart]) {
            p.blend = v.blend; p.intensity = v.intensity; p.opacity = v.opacity; p.lit = v.lit; p.receive = v.shadowIntensity;
        }
        this._fillPart.count = this._fillCount;
        this._fillPart.textureId = v.textureId;
        this._outlinePart.start = this._fillCount;
        this._outlinePart.count = mesh.indexCount - this._fillCount;
        if (this._fillPart.count > 0) parts.push(this._fillPart);
        if (this._outlinePart.count > 0) parts.push(this._outlinePart);
        return parts;
    }

    /** @internal The nearest hit of a world ray on what it draws: a click on a star's notch goes through. */
    public raycastNode(origin: vec3, dir: vec3, maxT: number): { t: number; instance: number } | null {
        return raycastRibbon(this.ribbonMesh(), this.worldTransform, false, origin, dir, maxT);
    }

    protected _serializePayload(): any {
        const v = this._values, out: Record<string, unknown> = { size: [this.size[0], this.size[1]] };
        for (const key of FIELDS) if (v[key] !== DEFAULTS[key]) out[key] = v[key];
        if (v.form === 'polygon') out.points = [...this.points];
        if (this._color.some(c => c !== 1)) out.color = [...this._color];
        if (this._outlineColor.some(c => c !== 0)) out.outlineColor = [...this._outlineColor];
        if (this._gradient) out.gradient = {
            color: this._gradient.color.map(k => ({ t: k.t, c: [...k.c] })),
            alpha: this._gradient.alpha.map(k => ({ ...k })),
        };
        return { shape2D: out };
    }

    public static parse(parent: Node, json: any) {
        const node = new DrawnShape2DNode(json.name, json.shape2D ?? {}, json.id);
        Node.finishParse(node, parent, json);
    }
}

/**
 * `tris` over `verts` (xy pairs, added to) cut until no edge is longer than `longest`. An edge is cut in its middle or
 * not at all, whichever triangle asks, so the pieces still meet edge to edge.
 */
function refine(verts: number[], tris: number[], longest: number): number[] {
    const middles = new Map<string, number>();
    const cut = (a: number, b: number): number => {
        if (Math.hypot(verts[a * 2] - verts[b * 2], verts[a * 2 + 1] - verts[b * 2 + 1]) <= longest) return -1;
        const key = a < b ? `${a},${b}` : `${b},${a}`;
        let m = middles.get(key);
        if (m === undefined) {
            m = verts.length / 2;
            verts.push((verts[a * 2] + verts[b * 2]) / 2, (verts[a * 2 + 1] + verts[b * 2 + 1]) / 2);
            middles.set(key, m);
        }
        return m;
    };
    let work = tris;
    for (let round = 0; round < 8; round++) {
        const next: number[] = [];
        let any = false;
        for (let i = 0; i < work.length; i += 3) {
            let a = work[i], b = work[i + 1], c = work[i + 2];
            let ab = cut(a, b), bc = cut(b, c), ca = cut(c, a);
            const cuts = +(ab >= 0) + +(bc >= 0) + +(ca >= 0);
            if (cuts === 0) { next.push(a, b, c); continue; }
            any = true;
            if (cuts === 3) { next.push(a, ab, ca, ab, b, bc, ca, bc, c, ab, bc, ca); continue; }
            // Turned until the first edge is cut and the last is not.
            while (!(ab >= 0 && ca < 0)) { [a, b, c] = [b, c, a]; [ab, bc, ca] = [bc, ca, ab]; }
            if (cuts === 1) next.push(a, ab, c, ab, b, c);
            else next.push(a, ab, c, ab, bc, c, ab, b, bc);
        }
        work = next;
        if (!any) break;
    }
    return work;
}
