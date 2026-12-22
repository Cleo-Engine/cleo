import { v4 as uuidv4 } from 'uuid';
import { vec3 } from "gl-matrix";
import { Node } from "./node";
import { RibbonNode, type RibbonOptions } from "./ribbonNode";
import { evaluateCurve, evaluateGradient, Spline3, type Vec3Tuple } from "../../math";
import { addRibbonStrip, type RibbonCap, type RibbonJoin, type RibbonMesh } from "../../ribbon";

export interface LineOptions extends RibbonOptions {
    points?: readonly ArrayLike<number>[];
    closed?: boolean;
    smooth?: boolean;
    join?: RibbonJoin;
    cap?: RibbonCap;
    /** Metres of each dash; 0 draws it solid. */
    dash?: number;
    gap?: number;
    dashOffset?: number;
}

const DEFAULT_WIDTH = 0.1;
/** A line whose width or colour changes along it has at least this many pieces, so the change is smooth. */
const SHADED_PIECES = 32;
/** Pieces a smooth line's path has between two of its points. */
const SMOOTH_PIECES = 16;

/** `v` as points, dropping what is not three finite numbers (two: a 2D point, z 0). */
function readPoints(v: unknown): Vec3Tuple[] {
    if (!Array.isArray(v)) return [];
    const out: Vec3Tuple[] = [];
    for (const p of v as ArrayLike<number>[]) {
        if (!p || !Number.isFinite(p[0]) || !Number.isFinite(p[1])) continue;
        out.push([p[0], p[1], Number.isFinite(p[2]) ? p[2] : 0]);
    }
    return out;
}

/**
 * A line through points in the node's space, in a 2D or a 3D scene: a cable, a laser, a route on a map, an outline.
 * Straight or smooth, open or closed, solid or dashed; it faces the camera, or lies flat in the node's XY plane.
 * Studio edits its points in the viewport; a script sets {@link points}, {@link setPoint} or {@link addPoint}.
 */
export class LineNode extends RibbonNode {
    private _points: Vec3Tuple[];
    private _closed: boolean;
    private _smooth: boolean;
    private _join: RibbonJoin;
    private _cap: RibbonCap;
    private _dash: number;
    private _gap: number;
    private _dashOffset: number;
    /** The path drawn: the points, or the curve through them. xyz a point, and how far along each is. */
    private _path: number[] = [];
    private _distances: number[] = [];
    private _pathStale = true;

    constructor(name: string, options: LineOptions = {}, id: string = uuidv4()) {
        super(name, 'line', options, DEFAULT_WIDTH, id);
        this._points = options.points ? readPoints(options.points) : [[-1, 0, 0], [1, 0, 0]];
        this._closed = options.closed === true;
        this._smooth = options.smooth === true;
        this._join = options.join === 'miter' || options.join === 'bevel' ? options.join : 'round';
        this._cap = options.cap === 'square' || options.cap === 'round' ? options.cap : 'butt';
        this._dash = Math.max(0, options.dash ?? 0) || 0;
        this._gap = Math.max(0, options.gap ?? 0.2) || 0;
        this._dashOffset = +(options.dashOffset ?? 0) || 0;
    }

    public get ribbonInWorld(): boolean { return false; }

    private _path_(key: string, value: unknown): void { this._pathStale = true; this._set(key, value, true); }

    /** Its points, in the node's space. A copy: assign the list, or use {@link setPoint}, to change it. */
    public get points(): Vec3Tuple[] { return this._points.map(p => [p[0], p[1], p[2]]); }
    public set points(v: readonly ArrayLike<number>[]) { this._path_('points', readPoints(v)); }
    public get pointCount(): number { return this._points.length; }

    /** Move point `index`. Does nothing when there is none. */
    public setPoint(index: number, point: ArrayLike<number>): void {
        const next = readPoints([point])[0];
        if (!next || !this._points[index]) return;
        const points = this._points.slice();
        points[index] = next;
        this._path_('points', points);
    }

    /** Add a point at the end, or before `index`. */
    public addPoint(point: ArrayLike<number>, index: number = this._points.length): void {
        const next = readPoints([point])[0];
        if (!next) return;
        const points = this._points.slice();
        points.splice(index, 0, next);
        this._path_('points', points);
    }

    public removePoint(index: number): void {
        if (!this._points[index]) return;
        this._path_('points', this._points.filter((_, i) => i !== index));
    }

    /** Whether its end runs back to its start. */
    public get closed(): boolean { return this._closed; }
    public set closed(v: boolean) { this._path_('closed', v === true); }
    /** A curve through its points rather than straight runs between them. */
    public get smooth(): boolean { return this._smooth; }
    public set smooth(v: boolean) { this._path_('smooth', v === true); }
    public get join(): RibbonJoin { return this._join; }
    public set join(v: RibbonJoin) { this._set('join', v === 'miter' || v === 'bevel' ? v : 'round', true); }
    public get cap(): RibbonCap { return this._cap; }
    public set cap(v: RibbonCap) { this._set('cap', v === 'square' || v === 'round' ? v : 'butt', true); }
    /** Metres of each dash; 0 draws it solid. */
    public get dash(): number { return this._dash; }
    public set dash(v: number) { this._set('dash', Math.max(0, +v || 0), false); }
    /** Metres between dashes. */
    public get gap(): number { return this._gap; }
    public set gap(v: number) { this._set('gap', Math.max(0, +v || 0), false); }
    /** Metres the dashes are moved along: change it every frame and they march. */
    public get dashOffset(): number { return this._dashOffset; }
    public set dashOffset(v: number) { this._set('dashOffset', +v || 0, false); }

    /** The path's length in the node's space, its closing run included. */
    public get length(): number { this._walk(); return this._distances[this._distances.length - 1] ?? 0; }

    /** The point `t` (0 to 1) of the way along the line, in the node's space. */
    public pointAt(t: number): Vec3Tuple {
        this._walk();
        const path = this._path, d = this._distances, n = d.length;
        if (n === 0) return [0, 0, 0];
        const at = Math.max(0, Math.min(1, t)) * d[n - 1];
        let i = 1;
        while (i < n - 1 && d[i] < at) i++;
        if (n === 1) return [path[0], path[1], path[2]];
        const span = d[i] - d[i - 1], f = span > 1e-9 ? (at - d[i - 1]) / span : 0, a = (i - 1) * 3, b = i * 3;
        return [path[a] + (path[b] - path[a]) * f, path[a + 1] + (path[b + 1] - path[a + 1]) * f, path[a + 2] + (path[b + 2] - path[a + 2]) * f];
    }

    /** {@link pointAt} in the world: where to put something that follows the line. */
    public worldPointAt(t: number): vec3 {
        return vec3.transformMat4(vec3.create(), this.pointAt(t) as vec3, this.worldTransform);
    }

    /** Work out the path: a closed one ends on its first point again. */
    private _walk(): void {
        if (!this._pathStale) return;
        this._pathStale = false;
        const path: number[] = this._path = [];
        const pts = this._points, closed = this._closed && pts.length >= 3;
        if (this._smooth && pts.length >= 3) {
            const spline = new Spline3(pts, closed);
            const pieces = Math.max(1, spline.segmentCount) * SMOOTH_PIECES;
            for (let i = 0; i <= pieces; i++) path.push(...spline.pointAt(i / pieces));
        } else {
            for (const p of pts) path.push(p[0], p[1], p[2]);
            if (closed) path.push(pts[0][0], pts[0][1], pts[0][2]);
        }
        const d: number[] = this._distances = path.length ? [0] : [];
        for (let i = 3; i < path.length; i += 3)
            d.push(d[d.length - 1] + Math.hypot(path[i] - path[i - 3], path[i + 1] - path[i - 2], path[i + 2] - path[i - 1]));
    }

    protected _build(mesh: RibbonMesh): void {
        this._walk();
        const total = this.length, src = this._path, dist = this._distances;
        if (dist.length < 2 || total <= 1e-6) return;
        const curve = this.widthCurve, gradient = this.gradient;
        const piece = curve || gradient ? total / SHADED_PIECES : Infinity;
        const positions: number[] = [], distances: number[] = [];
        for (let i = 0; i < dist.length; i++) {
            if (i > 0) {
                const span = dist[i] - dist[i - 1], extra = Math.ceil(span / piece) - 1;
                for (let k = 1; k <= extra; k++) {
                    const f = k / (extra + 1), a = (i - 1) * 3, b = i * 3;
                    for (let c = 0; c < 3; c++) positions.push(src[a + c] + (src[b + c] - src[a + c]) * f);
                    distances.push(dist[i - 1] + span * f);
                }
            }
            positions.push(src[i * 3], src[i * 3 + 1], src[i * 3 + 2]);
            distances.push(dist[i]);
        }
        const n = distances.length, half = this.width / 2, tint = this.color;
        const halfWidths = new Array<number>(n), colors = new Array<number>(n * 4), fractions = new Array<number>(n);
        for (let i = 0; i < n; i++) {
            const t = distances[i] / total;
            fractions[i] = t;
            halfWidths[i] = half * (curve ? Math.max(0, evaluateCurve(curve, t)) : 1);
            const c = gradient ? evaluateGradient(gradient, t) : null;
            for (let k = 0; k < 3; k++) colors[i * 4 + k] = tint[k] * (c ? c[k] : 1);
            colors[i * 4 + 3] = c ? c[3] : 1;
        }
        const closed = this._closed && this._points.length >= 3;
        // A closed path repeats its first point; the strip closes itself.
        addRibbonStrip(mesh, {
            count: closed ? n - 1 : n, closed, positions, halfWidths, colors, distances, fractions,
            closeDistance: total, join: this._join, cap: this._cap,
        });
    }

    /** @internal */
    public ribbonParts() {
        const parts = super.ribbonParts();
        this._part.dash = this._dash > 0 && this._gap > 0 ? [this._dash, this._gap, this._dashOffset] : null;
        return parts;
    }

    protected _serializePayload(): any {
        return { line: {
            points: this.points,
            ...(this._closed ? { closed: true } : {}),
            ...(this._smooth ? { smooth: true } : {}),
            ...(this._join !== 'round' ? { join: this._join } : {}),
            ...(this._cap !== 'butt' ? { cap: this._cap } : {}),
            ...(this._dash > 0 ? { dash: this._dash } : {}),
            ...(this._gap !== 0.2 ? { gap: this._gap } : {}),
            ...(this._dashOffset !== 0 ? { dashOffset: this._dashOffset } : {}),
            ...this._ribbonPayload(DEFAULT_WIDTH),
        } };
    }

    public static parse(parent: Node, json: any) {
        const node = new LineNode(json.name, json.line ?? {}, json.id);
        Node.finishParse(node, parent, json);
    }
}
