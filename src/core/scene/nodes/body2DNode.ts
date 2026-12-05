import { vec3 } from "gl-matrix";
import { v4 as uuidv4 } from 'uuid';
import { Node } from "./node";
import { applyPreset } from "../../presets";
import { capsulePolygon2D, convexHull2D } from "../../math";
import { BODY_2D_PRESETS, type Body2DPreset } from "./presets2D";

/** What a 2D collider is to a body: a solid block, or a platform stood on from above only. */
export type Body2DKind = 'solid' | 'oneWay';

/**
 * A 2D collider's outline: a box `size` across (square to the world), a circle of `radius`, a capsule filling `size`
 * (its round ends on the shorter sides), or a convex polygon through `points`. All but the box turn and scale with
 * the node.
 */
export type Body2DShapeKind = 'box' | 'circle' | 'capsule' | 'polygon';

/**
 * A collider of the 2D world: a solid block or a one-way platform, centred on the node, that 2D character bodies
 * (CharacterBody2DNode) collide with like tiles. Its `shape` is a box (`size` is the whole box, world-aligned
 * whatever the node's rotation), or a circle, capsule or convex polygon, which turn and scale with the node: their
 * tops are floors like slopes, their sides walls (src/physics2d/shape2d.ts). Everything under it moves with it.
 *
 * Mass 0 (the default): it stays where it is put. Move the node -- a script, a sequence -- and it is a
 * moving platform: a body standing on it is carried along.
 * Mass above 0 (a box only): it falls (`gravityScale` times the 2D world's gravity) and lands on the tilemaps' solid
 * and one-way tiles and on other colliders, pushed by nothing but what a script gives its `velocity2D`.
 *
 * Its `layer` is the collision layer it is on, its `mask` the layers it collides with: two colliders collide
 * when each one's mask holds the other's layer. The layers are the project's, named once for its 2D and 3D
 * physics alike (src/physics/collisionLayers.ts); tilemaps are on Default (layer 1). A Trigger looking for its
 * layer sees it.
 */
export class Body2DNode extends Node {
    public size: [number, number] = [2, 0.5];
    public kind: Body2DKind = 'solid';
    /** Its outline (see Body2DShapeKind). Only a box falls: a collider of another shape stays where it is put. */
    public shape: Body2DShapeKind = 'box';
    /** A circle's radius, in the node's space. */
    public radius: number = 0.5;
    /**
     * A polygon's corners in the node's space, round its origin, as flat x, y pairs: at least three. A body meets their
     * convex hull, so a corner pushed inward is left out.
     */
    public points: number[] = [-1, -0.25, 1, -0.25, 1, 0.25, -1, 0.25];
    /** Off: nothing collides with it (a door that has opened). */
    public enabled: boolean = true;
    /** 0: static or moved by hand. Above 0: falls and lands (see the class comment). */
    public mass: number = 0;
    /** How strongly the 2D world's gravity pulls it, when it has mass. */
    public gravityScale: number = 1;
    /** The collision layer it is on: one bit (layer 1, Default, is 1). */
    public layer: number = 1;
    /** The layers it collides with (bits); -1 = all. */
    public mask: number = -1;

    /** Its velocity, world units per second, while it has mass. A script may set it (a thrown crate). */
    public velocity2D: [number, number] = [0, 0];
    /** Whether it rested on something at the last 2D physics step. */
    public grounded: boolean = false;

    /** Whether it moves under gravity: a box with mass. */
    public get isDynamic(): boolean { return this.mass > 0 && this.shape === 'box'; }

    /** Whether a body meets its outline (a circle, a capsule, a polygon) rather than its box. */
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
    private _builtShape: Body2DShapeKind | '' = '';
    private _builtRadius = NaN;
    private _builtW = NaN;
    private _builtH = NaN;
    private readonly _builtPoints: number[] = [];

    private _outlineCurrent(): boolean {
        if (this._builtTransform !== this.transformVersion || this._builtShape !== this.shape || this._builtRadius !== this.radius
            || this._builtW !== this.size[0] || this._builtH !== this.size[1]) return false;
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
        this._builtPoints.length = 0;
        if (this.shape === 'polygon') for (const v of this.points) this._builtPoints.push(v);
        return w;
    }

    /** @internal Where it was at the last 2D physics step: its motion since carries what stands on it. */
    public lastX: number = NaN;
    public lastY: number = NaN;

    constructor(name: string, size: [number, number] = [2, 0.5], id: string = uuidv4()) {
        super(name, 'body2D', id);
        this.size = [Math.max(0, size[0]), Math.max(0, size[1])];
    }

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

    /** Applies a preset by id (see BODY_2D_PRESETS) or a preset object. Returns false for an unknown id. */
    public applyPreset(idOrPreset: string | Body2DPreset): boolean {
        return applyPreset(this, BODY_2D_PRESETS, idOrPreset);
    }

    protected _serializePayload(): any {
        return { body2D: {
            size: [this.size[0], this.size[1]], kind: this.kind,
            ...(this.shape !== 'box' ? { shape: this.shape } : {}),
            ...(this.shape === 'circle' ? { radius: this.radius } : {}),
            ...(this.shape === 'polygon' ? { points: [...this.points] } : {}),
            ...(this.enabled ? {} : { enabled: false }),
            ...(this.mass > 0 ? { mass: this.mass } : {}),
            ...(this.gravityScale !== 1 ? { gravityScale: this.gravityScale } : {}),
            ...(this.layer !== 1 ? { layer: this.layer } : {}),
            ...(this.mask !== -1 ? { mask: this.mask } : {}),
        } };
    }

    public static parse(parent: Node, json: any) {
        const d = json.body2D ?? {};
        const size: [number, number] = Array.isArray(d.size) && d.size.length >= 2 ? [+d.size[0] || 0, +d.size[1] || 0] : [2, 0.5];
        const node = new Body2DNode(json.name, size, json.id);
        node.kind = d.kind === 'oneWay' ? 'oneWay' : 'solid';
        node.shape = d.shape === 'circle' || d.shape === 'capsule' || d.shape === 'polygon' ? d.shape : 'box';
        if (typeof d.radius === 'number' && Number.isFinite(d.radius)) node.radius = Math.max(0, d.radius);
        if (Array.isArray(d.points) && d.points.length >= 6 && d.points.every((v: unknown) => typeof v === 'number' && Number.isFinite(v)))
            node.points = d.points.slice(0, d.points.length - (d.points.length % 2));
        node.enabled = d.enabled !== false;
        const num = (v: unknown, fallback: number) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);
        node.mass = Math.max(0, num(d.mass, 0));
        node.gravityScale = num(d.gravityScale, 1);
        node.layer = Math.trunc(num(d.layer, 1));
        node.mask = Math.trunc(num(d.mask, -1));
        Node.finishParse(node, parent, json);
    }
}
