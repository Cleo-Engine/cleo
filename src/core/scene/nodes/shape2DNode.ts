import { vec3 } from "gl-matrix";
import { Node } from "./node";
import type { NodeType } from "./nodeType";
import { capsulePolygon2D, convexHull2D, polygonArea2x2D } from "../../math";

/**
 * A 2D outline's kind: a box `size` across (square to the world), a circle of `radius`, a capsule filling `size`
 * (its round ends on the shorter sides), or a convex polygon through `points`. All but the box turn and scale with
 * the node.
 */
export type Shape2DKind = 'box' | 'circle' | 'capsule' | 'polygon';

/**
 * A node of the 2D world that is an outline in the plane: the Collider 2D (Body2DNode) and the Light Occluder 2D
 * (LightOccluder2DNode). One shape model, one set of Studio grips and one inspector for both. A box is world-aligned
 * and unscaled whatever the node's rotation and scale; the other kinds turn and scale with it.
 */
export class Shape2DNode extends Node {
    public size: [number, number] = [2, 0.5];
    /** Its outline (see Shape2DKind). */
    public shape: Shape2DKind = 'box';
    /** A circle's radius, in the node's space. */
    public radius: number = 0.5;
    /**
     * A polygon's corners in the node's space, round its origin, as flat x, y pairs: at least three. The outline is
     * their convex hull, so a corner pushed inward is left out.
     */
    public points: number[] = [-1, -0.25, 1, -0.25, 1, 0.25, -1, 0.25];

    constructor(name: string, nodeType: NodeType, size: [number, number], id: string) {
        super(name, nodeType, id);
        this.size = [Math.max(0, size[0]), Math.max(0, size[1])];
    }

    /** Whether the outline is a circle, a capsule or a polygon rather than its box. */
    public get isShaped(): boolean { return this.shape !== 'box'; }

    /**
     * Its outline in its own space, flat xy pairs counter-clockwise: a circle's or a capsule's 12 corners, a polygon's
     * hull, a box's four corners. Fewer than three corners (a polygon of fewer points) gives its box's.
     */
    public outline(out: number[] = []): number[] {
        out.length = 0;
        if (this.shape === 'circle') {
            const r = Math.max(0, this.radius);
            return capsulePolygon2D(0, 0, r, r, out);
        }
        const hw = Math.max(0, this.size[0]) / 2, hh = Math.max(0, this.size[1]) / 2;
        if (this.shape === 'capsule') return capsulePolygon2D(0, 0, hw, hh, out);
        if (this.shape === 'polygon' && this.points.length >= 6) {
            const pairs: [number, number][] = [];
            for (let i = 0; i + 1 < this.points.length; i += 2) {
                const x = +this.points[i], y = +this.points[i + 1];
                if (Number.isFinite(x) && Number.isFinite(y)) pairs.push([x, y]);
            }
            const hull = convexHull2D(pairs);
            if (hull.length >= 3) { for (const [x, y] of hull) out.push(x, y); return out; }
        }
        out.push(-hw, -hh, hw, -hh, hw, hh, -hw, hh);
        return out;
    }

    // The outline in the world, kept until the node moves or its outline changes (see worldOutline).
    private readonly _world = { verts: [] as number[], count: 0, version: 0 };
    private readonly _local: number[] = [];
    // What the world outline was built from: checked every step, so plain fields and no closures.
    private _builtTransform = -1;
    private _builtShape: Shape2DKind | '' = '';
    private _builtRadius = NaN;
    private _builtW = NaN;
    private _builtH = NaN;
    private readonly _builtPoints: number[] = [];
    private _builtExtra = '';

    /** What a subclass's {@link outline} depends on beside the fields here, as one string: its outline is rebuilt when it changes. */
    protected _outlineExtra(): string { return ''; }

    private _outlineCurrent(): boolean {
        if (this._builtTransform !== this.transformVersion || this._builtShape !== this.shape || this._builtRadius !== this.radius
            || this._builtW !== this.size[0] || this._builtH !== this.size[1] || this._builtExtra !== this._outlineExtra()) return false;
        if (this.shape !== 'polygon') return true;
        const pts = this.points, built = this._builtPoints;
        if (built.length !== pts.length) return false;
        for (let i = 0; i < pts.length; i++) if (built[i] !== pts[i]) return false;
        return true;
    }

    /**
     * Its outline in the world (see {@link outline}), turned, scaled and moved as the node is, and a `version` that
     * moves whenever it changes: the 2D world rebuilds its copy only then.
     */
    public worldOutline(): { readonly verts: readonly number[], readonly count: number, readonly version: number } {
        if (this._outlineCurrent()) return this._world;
        const local = this.outline(this._local);
        const m = this.worldTransform;
        const w = this._world;
        const count = local.length / 2;
        w.verts.length = local.length;
        for (let i = 0; i < count; i++) {
            const x = local[i * 2], y = local[i * 2 + 1];
            w.verts[i * 2] = m[0] * x + m[4] * y + m[12];
            w.verts[i * 2 + 1] = m[1] * x + m[5] * y + m[13];
        }
        w.count = count;
        w.version++;
        this._builtTransform = this.transformVersion;
        this._builtShape = this.shape;
        this._builtRadius = this.radius;
        this._builtW = this.size[0];
        this._builtH = this.size[1];
        this._builtExtra = this._outlineExtra();
        this._builtPoints.length = 0;
        if (this.shape === 'polygon') for (const v of this.points) this._builtPoints.push(v);
        return w;
    }

    /**
     * Its outline in the world as it is drawn and gripped, flat xy pairs, always counter-clockwise: a box is its
     * {@link bounds} rectangle (world-aligned and unscaled), every other kind its {@link worldOutline}, re-wound when
     * a mirrored node turned it clockwise. Returns `out`.
     */
    public worldPolygon(out: number[] = []): number[] {
        out.length = 0;
        if (!this.isShaped) {
            const b = this.bounds(this._boxScratch);
            out.push(b[0], b[1], b[2], b[1], b[2], b[3], b[0], b[3]);
            return out;
        }
        const w = this.worldOutline();
        for (let i = 0; i < w.count * 2; i++) out.push(w.verts[i]);
        if (polygonArea2x2D(out, w.count) < 0) {
            for (let i = 0, j = w.count - 1; i < j; i++, j--) {
                const x = out[i * 2], y = out[i * 2 + 1];
                out[i * 2] = out[j * 2]; out[i * 2 + 1] = out[j * 2 + 1];
                out[j * 2] = x; out[j * 2 + 1] = y;
            }
        }
        return out;
    }
    private readonly _boxScratch: [number, number, number, number] = [0, 0, 0, 0];

    /** The box in the world, or for a shaped one the box round its outline: [minX, minY, maxX, maxY]. */
    public bounds(out: [number, number, number, number] = [0, 0, 0, 0]): [number, number, number, number] {
        if (this.isShaped) {
            const w = this.worldOutline();
            out[0] = out[1] = Infinity; out[2] = out[3] = -Infinity;
            for (let i = 0; i < w.count; i++) {
                const x = w.verts[i * 2], y = w.verts[i * 2 + 1];
                if (x < out[0]) out[0] = x; if (x > out[2]) out[2] = x;
                if (y < out[1]) out[1] = y; if (y > out[3]) out[3] = y;
            }
            if (w.count > 0) return out;
        }
        const p = this.worldPosition;
        out[0] = p[0] - this.size[0] / 2; out[1] = p[1] - this.size[1] / 2;
        out[2] = p[0] + this.size[0] / 2; out[3] = p[1] + this.size[1] / 2;
        return out;
    }

    public getBoundingBox(): { min: vec3, max: vec3 } {
        const b = this.bounds(), z = this.worldPosition[2];
        return { min: vec3.fromValues(b[0], b[1], z - 0.05), max: vec3.fromValues(b[2], b[3], z + 0.05) };
    }

    /** The shape's part of a serialized payload: `size` always, the rest only when it is not a box's default. */
    protected _shapePayload(): Record<string, unknown> {
        return {
            size: [this.size[0], this.size[1]],
            ...(this.shape !== 'box' ? { shape: this.shape } : {}),
            ...(this.shape === 'circle' ? { radius: this.radius } : {}),
            ...(this.shape === 'polygon' ? { points: [...this.points] } : {}),
        };
    }

    /** The `size` of a serialized payload, or `fallback`. */
    protected static _parseSize(d: any, fallback: [number, number]): [number, number] {
        return Array.isArray(d?.size) && d.size.length >= 2 ? [+d.size[0] || 0, +d.size[1] || 0] : fallback;
    }

    /** Read the shape's part of a serialized payload (its `size` is the constructor's) into `node`. */
    protected static _parseShape(node: Shape2DNode, d: any): void {
        node.shape = d?.shape === 'circle' || d?.shape === 'capsule' || d?.shape === 'polygon' ? d.shape : 'box';
        if (typeof d?.radius === 'number' && Number.isFinite(d.radius)) node.radius = Math.max(0, d.radius);
        if (Array.isArray(d?.points) && d.points.length >= 6 && d.points.every((v: unknown) => typeof v === 'number' && Number.isFinite(v)))
            node.points = d.points.slice(0, d.points.length - (d.points.length % 2));
    }
}
