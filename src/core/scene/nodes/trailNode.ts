import { v4 as uuidv4 } from 'uuid';
import { vec3 } from "gl-matrix";
import { Node } from "./node";
import { RibbonNode, type RibbonOptions } from "./ribbonNode";
import { catmullRomWeights, evaluateCurve, evaluateGradient, type Vec3Tuple } from "../../math";
import { addRibbonStrip, type RibbonMesh } from "../../ribbon";
import { logScriptError } from "../../scripting/scriptErrors";
import { applyPreset } from "../../presets";
import { TRAIL_PRESETS, type TrailPreset } from "./trailPresets";
import type { Scene } from "../scene";

/** A trail's shape: a ribbon that faces the camera, or the surface a blade sweeps between two points of the node. */
export type TrailShape = 'ribbon' | 'blade';

/** One point a trail left, in the world. What `onTrailPoint` and `onTrailUpdate` get to change. */
export interface TrailPoint {
    /** Where it is: a ribbon's middle, a blade's hilt side. */
    position: Vec3Tuple;
    /** A blade's tip side; null for a ribbon. */
    tip: Vec3Tuple | null;
    /** Seconds since it was left. */
    age: number;
    /** A factor of the trail's width here. */
    width: number;
    /** A colour over the trail's own, or null. */
    color: Vec3Tuple | null;
    /** A factor of the trail's opacity here. */
    alpha: number;
    /** Metres the node had travelled when it was left. */
    travelled: number;
    /** The trail is broken between the point before it and this one. */
    gap: boolean;
}

export interface TrailOptions extends RibbonOptions {
    shape?: TrailShape;
    /** A blade's two points, in the node's space. */
    base?: ArrayLike<number>;
    tip?: ArrayLike<number>;
    lifetime?: number;
    maxLength?: number;
    minDistance?: number;
    smoothing?: number;
    breakDistance?: number;
    emitting?: boolean;
}

const DEFAULT_WIDTH = 0.3;
const DEFAULTS = { lifetime: 0.6, maxLength: 0, minDistance: 0.05, smoothing: 3, breakDistance: 0 };
const BASE: Vec3Tuple = [0, 0, 0], TIP: Vec3Tuple = [0, 1, 0];
/** A trail never holds more points than this: a fast node with a tiny Min distance and a long life drops its oldest. */
const MAX_POINTS = 2048;

const tuple = (v: unknown, fallback: Vec3Tuple): Vec3Tuple => {
    const p = v as ArrayLike<number> | undefined;
    return p && p.length >= 3 && Number.isFinite(p[0]) && Number.isFinite(p[1]) && Number.isFinite(p[2]) ? [p[0], p[1], p[2]] : [...fallback];
};
const same = (a: Vec3Tuple, b: Vec3Tuple) => a[0] === b[0] && a[1] === b[1] && a[2] === b[2];
const apart = (a: ArrayLike<number>, b: ArrayLike<number>) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/**
 * A trail left in the world by whatever carries it: put it under a ship's engine, a sword or a projectile, in a 2D or
 * a 3D scene. A `ribbon` faces the camera; a `blade` is the surface swept between {@link base} and {@link tip}. Each
 * point fades over {@link lifetime} of application time, and is read after everything has moved, sockets included, so a
 * sword in a hand leaves it from where the hand is drawn.
 *
 * To make it more than its settings, extend it: {@link onTrailPoint} runs as each point is left, {@link onTrailUpdate}
 * on all of them before the trail is drawn.
 */
export class TrailNode extends RibbonNode {
    private _shape: TrailShape;
    private _base: Vec3Tuple;
    private _tip: Vec3Tuple;
    private _lifetime: number;
    private _maxLength: number;
    private _minDistance: number;
    private _smoothing: number;
    private _breakDistance: number;
    private _emitting: boolean;

    /** Oldest first. The last is the live end, moving with the node, while `_open`. */
    private _trail: TrailPoint[] = [];
    private _open = false;
    /** The next point starts a new run. */
    private _broken = true;
    private _travelled = 0;
    private _from: Scene | null = null;

    constructor(name: string, options: TrailOptions = {}, id: string = uuidv4()) {
        super(name, 'trail', options, DEFAULT_WIDTH, id);
        this._shape = options.shape === 'blade' ? 'blade' : 'ribbon';
        this._base = tuple(options.base, BASE);
        this._tip = tuple(options.tip, TIP);
        const at = (key: keyof typeof DEFAULTS, min = 0) => {
            const v = options[key];
            return typeof v === 'number' && Number.isFinite(v) ? Math.max(min, v) : DEFAULTS[key];
        };
        this._lifetime = at('lifetime', 0.01);
        this._maxLength = at('maxLength');
        this._minDistance = at('minDistance', 0.001);
        this._smoothing = Math.min(8, Math.round(at('smoothing')));
        this._breakDistance = at('breakDistance');
        this._emitting = options.emitting !== false;
    }

    public get ribbonInWorld(): boolean { return true; }

    /** A `ribbon` that faces the camera, or the surface a `blade` sweeps. */
    public get shape(): TrailShape { return this._shape; }
    public set shape(v: TrailShape) { this._set('shape', v === 'blade' ? 'blade' : 'ribbon', true); this.clear(); }
    /** A blade's hilt end, and a ribbon's point, in the node's space. */
    public get base(): Vec3Tuple { return this._base; }
    public set base(v: Vec3Tuple) { this._set('base', tuple(v, this._base), false); }
    /** A blade's tip, in the node's space. */
    public get tip(): Vec3Tuple { return this._tip; }
    public set tip(v: Vec3Tuple) { this._set('tip', tuple(v, this._tip), false); }
    /** Seconds of application time a point lasts. */
    public get lifetime(): number { return this._lifetime; }
    public set lifetime(v: number) { this._set('lifetime', Math.max(0.01, +v || 0.01), true); }
    /** Metres of trail kept at most; 0 for no limit. */
    public get maxLength(): number { return this._maxLength; }
    public set maxLength(v: number) { this._set('maxLength', Math.max(0, +v || 0), true); }
    /** Metres the node moves between two points. */
    public get minDistance(): number { return this._minDistance; }
    public set minDistance(v: number) { this._set('minDistance', Math.max(0.001, +v || 0.001), false); }
    /** Pieces drawn between two points, 0 to 8: more bends a fast swing's corners into a curve. */
    public get smoothing(): number { return this._smoothing; }
    public set smoothing(v: number) { this._set('smoothing', Math.max(0, Math.min(8, Math.round(+v || 0))), true); }
    /** A jump longer than this in one frame (a teleport) leaves no streak; 0 never breaks the trail. */
    public get breakDistance(): number { return this._breakDistance; }
    public set breakDistance(v: number) { this._set('breakDistance', Math.max(0, +v || 0), false); }
    /** Whether it leaves points now. Turned off, what it left fades out. */
    public get emitting(): boolean { return this._emitting; }
    public set emitting(v: boolean) { this._set('emitting', v === true, false); }

    /** The points it has now, oldest first, in the world. */
    public get points(): readonly TrailPoint[] { return this._trail; }

    /** Take on a look by id (see TRAIL_PRESETS), or a preset object. Returns false for an unknown id. */
    public applyPreset(idOrPreset: string | TrailPreset): boolean {
        return applyPreset(this, TRAIL_PRESETS, idOrPreset);
    }

    /** Take the whole trail away at once. */
    public clear(): void {
        this._trail = [];
        this._open = false;
        this._broken = true;
        this._stale = true;
    }

    /** Start a new run from where the node is next: nothing joins it to what it left so far (a teleport). */
    public breakTrail(): void { this._broken = true; }

    /** Called as a point is left. Override it to move, tint or widen it. */
    public onTrailPoint(point: TrailPoint): void {}
    /** Called every frame the trail has points, before it is drawn: `points` oldest first, `delta` in seconds. */
    public onTrailUpdate(points: TrailPoint[], delta: number): void {}

    private _call(hook: 'onTrailPoint' | 'onTrailUpdate', ...args: any[]): void {
        try { (this[hook] as (...a: any[]) => void)(...args); }
        catch (e) { logScriptError(`Error in ${hook} for node ${this.name}`, e, 'Script'); }
    }

    /**
     * @internal Age the trail by `delta` seconds of application time and add where the node is now (Scene.update, after
     * everything has moved). Nothing moves on while the application is paused.
     */
    public advanceTrail(delta: number): void {
        if (this.scene !== this._from) { this._from = this.scene; this.clear(); }
        if (!(delta > 0)) return;
        const trail = this._trail;
        if (trail.length > 0) this._stale = true;
        for (const p of trail) p.age += delta;

        const m = this.worldTransform;
        const put = (p: Vec3Tuple): Vec3Tuple => {
            const w = vec3.transformMat4(vec3.create(), p as vec3, m);
            return [w[0], w[1], w[2]];
        };
        if (this._emitting && this.visible) {
            const position = put(this._base), tip = this._shape === 'blade' ? put(this._tip) : null;
            const live = this._open ? trail[trail.length - 1] : null;
            const moved = live ? Math.max(apart(live.position, position), tip && live.tip ? apart(live.tip, tip) : 0) : 0;
            if (live && this._breakDistance > 0 && moved > this._breakDistance) this._broken = true;
            if (!live || this._broken) {
                // Two points: the one left here, and the live end that moves on with the node.
                this._push(position, tip, true);
                this._push([...position], tip ? [...tip] : null, false);
                this._broken = false;
                this._open = true;
            } else {
                this._travelled += moved;
                live.position = position;
                live.tip = tip;
                live.age = 0;
                live.travelled = this._travelled;
                const left = trail[trail.length - 2];
                const since = Math.max(apart(left.position, position), tip && left.tip ? apart(left.tip, tip) : 0);
                if (since >= this._minDistance) this._push([...position], tip ? [...tip] : null, false);
            }
        } else this._open = false;

        // The oldest go: past their life, past the length kept, past the most a trail holds.
        const pts = this._trail, end = pts[pts.length - 1];
        let drop = 0;
        // One dead point stays while the next lives, so the tail shortens smoothly (see _build).
        while (drop + 1 < pts.length && pts[drop + 1].age >= this._lifetime) drop++;
        if (this._maxLength > 0) while (drop + 1 < pts.length && end.travelled - pts[drop + 1].travelled > this._maxLength) drop++;
        drop = Math.max(drop, pts.length - MAX_POINTS);
        if (drop > 0) { pts.splice(0, drop); pts[0].gap = true; }
        if (pts.length === 1 && !this._open && pts[0].age >= this._lifetime) pts.length = 0;
        if (this._trail.length > 0) { this._call('onTrailUpdate', this._trail, delta); this._stale = true; }
    }

    private _push(position: Vec3Tuple, tip: Vec3Tuple | null, gap: boolean): void {
        const point: TrailPoint = { position, tip, age: 0, width: 1, color: null, alpha: 1, travelled: this._travelled, gap };
        this._trail.push(point);
        this._call('onTrailPoint', point);
    }

    protected _build(mesh: RibbonMesh): void {
        const pts = this._trail;
        for (let from = 0; from < pts.length;) {
            let to = from + 1;
            while (to < pts.length && !pts[to].gap) to++;
            if (to - from >= 2) this._run(mesh, pts, from, to);
            from = to;
        }
    }

    /** Draw points `from` to `to` (past the last) as one run, newest first: its head is where the gradient starts. */
    private _run(mesh: RibbonMesh, pts: readonly TrailPoint[], from: number, to: number): void {
        const head = pts[pts.length - 1].travelled, pieces = this._smoothing + 1;
        const curve = this.widthCurve, gradient = this.gradient, tint = this.color, half = this.width / 2;
        const positions: number[] = [], tips: number[] = [], halfWidths: number[] = [], colors: number[] = [], distances: number[] = [], fractions: number[] = [];
        const w = [0, 0, 0, 0];
        let ended = false, lastT = 0;

        const mix = (a: TrailPoint, b: TrailPoint, c: TrailPoint, d: TrailPoint, f: number, key: 'position' | 'tip', out: number[]) => {
            const pa = a[key] ?? a.position, pb = b[key] ?? b.position, pc = c[key] ?? c.position, pd = d[key] ?? d.position;
            for (let k = 0; k < 3; k++) out.push(pa[k] * w[0] + pb[k] * w[1] + pc[k] * w[2] + pd[k] * w[3]);
        };
        const add = (i: number, f: number) => {
            // Between point i and the older i - 1.
            const b = pts[i], c = pts[Math.max(from, i - 1)], a = pts[Math.min(to - 1, i + 1)], d = pts[Math.max(from, i - 2)];
            catmullRomWeights(f, w);
            mix(a, b, c, d, f, 'position', positions);
            if (b.tip) mix(a, b, c, d, f, 'tip', tips);
            const lerp = (x: number, y: number) => x + (y - x) * f;
            const travelled = lerp(b.travelled, c.travelled);
            const t = Math.min(1, Math.max(0, lifeAt(lerp(b.age, c.age), travelled)));
            const g = gradient ? evaluateGradient(gradient, t) : null;
            // With no gradient of its own a trail fades out along it.
            const alpha = (g ? g[3] : 1 - t) * lerp(b.alpha, c.alpha);
            for (let k = 0; k < 3; k++)
                colors.push(tint[k] * (g ? g[k] : 1) * lerp(b.color ? b.color[k] : 1, c.color ? c.color[k] : 1));
            colors.push(alpha);
            halfWidths.push(half * lerp(b.width, c.width) * (curve ? Math.max(0, evaluateCurve(curve, t)) : 1));
            distances.push(travelled);
            fractions.push(t);
        };
        const lifeAt = (age: number, travelled: number) =>
            Math.max(age / this._lifetime, this._maxLength > 0 ? (head - travelled) / this._maxLength : 0);

        lastT = lifeAt(pts[to - 1].age, pts[to - 1].travelled);
        if (lastT < 1) add(to - 1, 0);
        for (let i = to - 1; i > from && !ended && lastT < 1; i--) {
            const start = lifeAt(pts[i].age, pts[i].travelled), stop = lifeAt(pts[i - 1].age, pts[i - 1].travelled);
            // Where the trail's life runs out inside this piece: it ends there, not at the point.
            const limit = stop > 1 ? (1 - start) / Math.max(1e-6, stop - start) : 1;
            for (let k = 1; k <= pieces && !ended; k++) {
                const f = Math.min(limit, k / pieces);
                add(i, f);
                if (f >= limit && stop > 1) ended = true;
            }
        }

        const n = distances.length;
        if (n < 2) return;
        if (this._shape === 'blade' && tips.length === positions.length) {
            let l = -1, r = -1;
            for (let i = 0; i < n; i++) {
                const c = i * 4, q = i * 3;
                // A blade's width factor draws its tip side in toward the hilt.
                const k = half > 0 ? Math.min(1, halfWidths[i] / half) : 1;
                const a = mesh.placed(positions[q], positions[q + 1], positions[q + 2], colors[c], colors[c + 1], colors[c + 2], colors[c + 3], fractions[i], 0, distances[i]);
                const b = mesh.placed(positions[q] + (tips[q] - positions[q]) * k, positions[q + 1] + (tips[q + 1] - positions[q + 1]) * k,
                    positions[q + 2] + (tips[q + 2] - positions[q + 2]) * k, colors[c], colors[c + 1], colors[c + 2], colors[c + 3], fractions[i], 1, distances[i]);
                if (l >= 0) mesh.quad(l, r, a, b);
                l = a; r = b;
            }
            return;
        }
        addRibbonStrip(mesh, { count: n, closed: false, positions, halfWidths, colors, distances, fractions, join: 'miter', cap: 'butt' });
    }

    /** @internal A trail is not what a click means to pick: its node is, by its icon. */
    public raycastNode(): null { return null; }

    protected _serializePayload(): any {
        const out: Record<string, unknown> = {};
        if (this._shape === 'blade') out.shape = 'blade';
        if (!same(this._base, BASE)) out.base = [...this._base];
        if (!same(this._tip, TIP)) out.tip = [...this._tip];
        for (const key of Object.keys(DEFAULTS) as (keyof typeof DEFAULTS)[])
            if (this[key] !== DEFAULTS[key]) out[key] = this[key];
        if (!this._emitting) out.emitting = false;
        return { trail: { ...out, ...this._ribbonPayload(DEFAULT_WIDTH) } };
    }

    public static parse(parent: Node, json: any) {
        const node = new TrailNode(json.name, json.trail ?? {}, json.id);
        Node.finishParse(node, parent, json);
    }
}
