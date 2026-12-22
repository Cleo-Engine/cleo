import { Geometry } from "../geometry";
import { polygonArea2x2D, triangulatePolygon2D } from "../math";

export type V2 = [number, number];
export type V3 = [number, number, number];

/** One point of a profile turned about the Y axis: how far out and how high, its normal (radial, up), and its v. */
export interface ProfilePoint { r: number; y: number; nr: number; ny: number; v: number }

const TURN = 2 * Math.PI;
/** Twice the area under which a triangle is dropped: what a pole's or a wedge's closed corner leaves. */
const NO_AREA = 1e-12;

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (v: V3): V3 => {
    const l = Math.hypot(v[0], v[1], v[2]);
    return l > 0 ? [v[0] / l, v[1] / l, v[2] / l] : [0, 1, 0];
};

/**
 * Collects a shape's triangles (shapeBuilders.ts). A triangle is wound to agree with its corners' normals and one
 * without area is left out, so a builder says where a face looks and never in which order its corners go.
 */
export class ShapeMesh {
    private readonly _positions: number[] = [];
    private readonly _normals: number[] = [];
    private readonly _uvs: number[] = [];
    private readonly _indices: number[] = [];

    public vertex(p: V3, n: V3, u: number, v: number): number {
        const i = this._positions.length / 3;
        this._positions.push(p[0], p[1], p[2]);
        this._normals.push(n[0], n[1], n[2]);
        this._uvs.push(u, v);
        return i;
    }

    private _at(list: number[], i: number): V3 { return [list[i * 3], list[i * 3 + 1], list[i * 3 + 2]]; }

    public triangle(a: number, b: number, c: number): void {
        const pa = this._at(this._positions, a);
        const f = cross(sub(this._at(this._positions, b), pa), sub(this._at(this._positions, c), pa));
        if (Math.hypot(f[0], f[1], f[2]) <= NO_AREA) return;
        const na = this._at(this._normals, a), nb = this._at(this._normals, b), nc = this._at(this._normals, c);
        const facing = f[0] * (na[0] + nb[0] + nc[0]) + f[1] * (na[1] + nb[1] + nc[1]) + f[2] * (na[2] + nb[2] + nc[2]);
        if (facing >= 0) this._indices.push(a, b, c);
        else this._indices.push(a, c, b);
    }

    /** A flat face of three or four corners in order round it, facing `normal` (by default the side they run counter-clockwise on). */
    public face(corners: V3[], normal?: V3, uvs: V2[] = [[0, 0], [1, 0], [1, 1], [0, 1]]): void {
        const n = normal ?? unit(corners.length > 3
            ? cross(sub(corners[2], corners[0]), sub(corners[3], corners[1]))
            : cross(sub(corners[1], corners[0]), sub(corners[2], corners[0])));
        const at = corners.map((p, i) => this.vertex(p, n, uvs[i][0], uvs[i][1]));
        this.triangle(at[0], at[1], at[2]);
        if (at.length > 3) this.triangle(at[0], at[2], at[3]);
    }

    /** A flat parallelogram from `origin` along `u` and `v`, in `nu` by `nv` cells, facing `u x v`. Uvs run 0 to 1. */
    public grid(origin: V3, u: V3, v: V3, nu: number, nv: number): void {
        const n = unit(cross(u, v));
        const base = this._positions.length / 3;
        for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) {
            const s = i / nu, t = j / nv;
            this.vertex([origin[0] + u[0] * s + v[0] * t, origin[1] + u[1] * s + v[1] * t, origin[2] + u[2] * s + v[2] * t], n, s, t);
        }
        for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
            const a = base + j * (nu + 1) + i, b = a + 1, d = a + nu + 1, c = d + 1;
            this.triangle(a, b, c);
            this.triangle(a, c, d);
        }
    }

    /** A box round `centre`, turned `yaw` radians about its own upright axis. */
    public box(centre: V3, half: V3, yaw: number = 0): void {
        if (!(half[0] > 0 && half[1] > 0 && half[2] > 0)) return;
        const c = Math.cos(yaw), s = Math.sin(yaw);
        const spin = (v: V3): V3 => [v[0] * c + v[2] * s, v[1], -v[0] * s + v[2] * c];
        const at = (x: number, y: number, z: number): V3 => {
            const p = spin([x * half[0], y * half[1], z * half[2]]);
            return [p[0] + centre[0], p[1] + centre[1], p[2] + centre[2]];
        };
        this.face([at(-1, -1, 1), at(1, -1, 1), at(1, 1, 1), at(-1, 1, 1)], spin([0, 0, 1]));
        this.face([at(1, -1, 1), at(1, -1, -1), at(1, 1, -1), at(1, 1, 1)], spin([1, 0, 0]));
        this.face([at(1, -1, -1), at(-1, -1, -1), at(-1, 1, -1), at(1, 1, -1)], spin([0, 0, -1]));
        this.face([at(-1, -1, -1), at(-1, -1, 1), at(-1, 1, 1), at(-1, 1, -1)], spin([-1, 0, 0]));
        this.face([at(-1, 1, 1), at(1, 1, 1), at(1, 1, -1), at(-1, 1, -1)], [0, 1, 0]);
        this.face([at(-1, -1, -1), at(1, -1, -1), at(1, -1, 1), at(-1, -1, 1)], [0, -1, 0]);
    }

    /** A box between two corners. */
    public slab(min: V3, max: V3): void {
        this.box([(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2],
            [(max[0] - min[0]) / 2, (max[1] - min[1]) / 2, (max[2] - min[2]) / 2]);
    }

    /**
     * A surface turned about the Y axis: `profile` swept `sweep` radians in `segments` steps. u follows the angle over a
     * whole turn (`flipU`: the other way round), so a part of a turn keeps the texture a whole one has.
     */
    public lathe(profile: readonly ProfilePoint[], segments: number, sweep: number, flipU: boolean = false): void {
        const base = this._positions.length / 3, row = segments + 1;
        const pole = (i: number) => profile[i].r < 1e-9;
        profile.forEach((p, i) => {
            for (let j = 0; j <= segments; j++) {
                // On the axis each triangle has its own corner, facing half way along what it covers.
                const a = (sweep * Math.min(segments, pole(i) ? j + 0.5 : j)) / segments;
                const c = Math.cos(a), s = Math.sin(a), u = a / TURN;
                this.vertex([c * p.r, p.y, s * p.r], [c * p.nr, p.ny, s * p.nr], flipU ? 1 - u : u, p.v);
            }
        });
        for (let i = 0; i + 1 < profile.length; i++) for (let j = 0; j < segments; j++) {
            const a = base + i * row + j, b = a + row;
            if (!pole(i + 1)) this.triangle(a, b, b + 1);
            if (!pole(i)) this.triangle(a, pole(i + 1) ? b : b + 1, a + 1);
        }
    }

    /** A level disc, or with `inner` a ring, about the Y axis, facing up (`side` 1) or down (-1). */
    public disc(y: number, inner: number, outer: number, side: 1 | -1, segments: number, sweep: number): void {
        if (outer - inner < 1e-9) return;
        const base = this._positions.length / 3;
        for (const r of [inner, outer]) for (let j = 0; j <= segments; j++) {
            const a = (sweep * j) / segments, x = Math.cos(a) * r, z = Math.sin(a) * r;
            this.vertex([x, y, z], [0, side, 0], 0.5 + x / outer / 2, 0.5 + (side * z) / outer / 2);
        }
        for (let j = 0; j < segments; j++) {
            const a = base + j, b = a + segments + 1;
            this.triangle(a, b, b + 1);
            this.triangle(a, b + 1, a + 1);
        }
    }

    /** The two faces a part turn leaves open: `section` (how far out, how high; an outline either way round) at each end. */
    public cuts(section: readonly V2[], sweep: number): void {
        if (sweep >= TURN - 1e-6) return;
        for (const [a, side] of [[0, -1], [sweep, 1]] as const) {
            const c = Math.cos(a), s = Math.sin(a);
            this.polygon(section, ([r, y]) => [c * r, y, s * r], [-s * side, 0, c * side]);
        }
    }

    /** A flat face over an outline that may fold inward, placed by `at`. Its uvs fit it into 0 to 1, keeping its proportions. */
    public polygon(outline: readonly V2[], at: (p: V2) => V3, normal: V3): void {
        const pts = outline.filter((p, i) => {
            const q = outline[(i + outline.length - 1) % outline.length];
            return Math.hypot(p[0] - q[0], p[1] - q[1]) > 1e-9;
        });
        if (pts.length < 3) return;
        if (polygonArea2x2D(pts.flat(), pts.length) < 0) pts.reverse();
        let x0 = Infinity, y0 = Infinity, size = 1e-9;
        for (const p of pts) { x0 = Math.min(x0, p[0]); y0 = Math.min(y0, p[1]); }
        for (const p of pts) size = Math.max(size, p[0] - x0, p[1] - y0);
        const ids = pts.map(p => this.vertex(at(p), normal, (p[0] - x0) / size, (p[1] - y0) / size));
        const t = triangulatePolygon2D(pts.flat());
        for (let i = 0; i < t.length; i += 3) this.triangle(ids[t[i]], ids[t[i + 1]], ids[t[i + 2]]);
    }

    /** A flat face between two outlines of as many points, strip by strip. */
    public between(a: readonly V2[], b: readonly V2[], at: (p: V2) => V3, normal: V3, closed: boolean = false): void {
        let size = 1e-9;
        for (const p of [...a, ...b]) size = Math.max(size, Math.abs(p[0]), Math.abs(p[1]));
        const put = (p: V2) => this.vertex(at(p), normal, 0.5 + p[0] / size / 2, 0.5 + p[1] / size / 2);
        const ia = a.map(put), ib = b.map(put);
        for (let i = 0; i + (closed ? 0 : 1) < a.length; i++) {
            const j = (i + 1) % a.length;
            this.triangle(ia[i], ib[i], ib[j]);
            this.triangle(ia[i], ib[j], ia[j]);
        }
    }

    /**
     * The wall that joins two copies of a path, `at(p, 0)` and `at(p, 1)`. `normals` gives each point's for a smooth
     * wall; without them each piece is flat, facing the right of the path as `at` carries it (`outward`).
     */
    public wall(path: readonly V2[], at: (p: V2, side: 0 | 1) => V3, outward: (n: V2) => V3, normals?: readonly V2[]): void {
        const last = Math.max(1, path.length - 1);
        for (let i = 0; i + 1 < path.length; i++) {
            const p = path[i], q = path[i + 1];
            const l = Math.hypot(q[0] - p[0], q[1] - p[1]);
            if (l < 1e-9) continue;
            const flat: V2 = [(q[1] - p[1]) / l, -(q[0] - p[0]) / l];
            const np = outward(normals ? normals[i] : flat), nq = outward(normals ? normals[i + 1] : flat);
            const a = this.vertex(at(p, 0), np, i / last, 0), b = this.vertex(at(q, 0), nq, (i + 1) / last, 0);
            const c = this.vertex(at(q, 1), nq, (i + 1) / last, 1), d = this.vertex(at(p, 1), np, i / last, 1);
            this.triangle(a, b, c);
            this.triangle(a, c, d);
        }
    }

    /**
     * A round tube along `frame(0..1)`: its middle and two directions across it, square to its run and each other.
     * `hole` is a bore of that radius through it, `caps` closes its ends, and u runs from 0 to `uSpan` along it.
     */
    public tube(rings: number, sides: number, radius: number, frame: (s: number) => { c: V3; n: V3; b: V3 },
                { caps = false, hole = 0, uSpan = 1 }: { caps?: boolean; hole?: number; uSpan?: number } = {}): void {
        const across = (f: { n: V3; b: V3 }, j: number): V3 => {
            const a = (j / sides) * TURN, c = Math.cos(a), s = Math.sin(a);
            return [f.n[0] * c + f.b[0] * s, f.n[1] * c + f.b[1] * s, f.n[2] * c + f.b[2] * s];
        };
        const out = (c: V3, d: V3, r: number): V3 => [c[0] + d[0] * r, c[1] + d[1] * r, c[2] + d[2] * r];
        const row = sides + 1;
        for (const [r, side] of hole > 0 ? [[radius, 1], [hole, -1]] : [[radius, 1]]) {
            const base = this._positions.length / 3;
            for (let i = 0; i <= rings; i++) {
                const f = frame(i / rings);
                for (let j = 0; j <= sides; j++) {
                    const d = across(f, j);
                    this.vertex(out(f.c, d, r), [d[0] * side, d[1] * side, d[2] * side], (i / rings) * uSpan, j / sides);
                }
            }
            for (let i = 0; i < rings; i++) for (let j = 0; j < sides; j++) {
                const a = base + i * row + j, b = a + row;
                this.triangle(a, a + 1, b);
                this.triangle(a + 1, b + 1, b);
            }
        }
        if (!caps) return;
        for (const end of [0, 1] as const) {
            const f = frame(end), along = sub(f.c, frame(end ? 1 - 1e-3 : 1e-3).c);
            let t = unit(cross(f.n, f.b));
            if (t[0] * along[0] + t[1] * along[1] + t[2] * along[2] < 0) t = [-t[0], -t[1], -t[2]];
            const base = this._positions.length / 3;
            for (const r of [hole, radius]) for (let j = 0; j <= sides; j++) {
                const a = (j / sides) * TURN, k = r / radius / 2;
                this.vertex(out(f.c, across(f, j), r), t, 0.5 + Math.cos(a) * k, 0.5 + Math.sin(a) * k);
            }
            for (let j = 0; j < sides; j++) {
                this.triangle(base + j, base + row + j, base + row + j + 1);
                this.triangle(base + j, base + row + j + 1, base + j + 1);
            }
        }
    }

    public geometry(): Geometry {
        return new Geometry(new Float32Array(this._positions), new Float32Array(this._normals), new Float32Array(this._uvs),
            undefined, undefined, new Uint32Array(this._indices));
    }
}

/** `g` moved by `by`. */
export function moved(g: Geometry, by: V3): Geometry {
    if (!by[0] && !by[1] && !by[2]) return g;
    const p = new Float32Array(g.positions);
    for (let i = 0; i < p.length; i++) p[i] += by[i % 3];
    return new Geometry(p, g.normals, g.uvs, g.tangents, g.bitangents, g.indices);
}

/** `g` with every triangle flat: its own corners, facing its own way. */
export function faceted(g: Geometry): Geometry {
    const n = g.indices.length;
    const positions = new Float32Array(n * 3), normals = new Float32Array(n * 3), uvs = new Float32Array(n * 2), indices = new Uint32Array(n);
    let k = 0;
    for (let t = 0; t < n; t += 3) {
        const p = [0, 1, 2].map(i => {
            const v = g.indices[t + i] * 3;
            return [g.positions[v], g.positions[v + 1], g.positions[v + 2]] as V3;
        });
        const f = cross(sub(p[1], p[0]), sub(p[2], p[0]));
        if (Math.hypot(f[0], f[1], f[2]) <= NO_AREA) continue;
        const normal = unit(f);
        for (let i = 0; i < 3; i++, k++) {
            const v = g.indices[t + i];
            positions.set(p[i], k * 3);
            normals.set(normal, k * 3);
            uvs[k * 2] = g.uvs[v * 2];
            uvs[k * 2 + 1] = g.uvs[v * 2 + 1];
            indices[k] = k;
        }
    }
    return new Geometry(positions.slice(0, k * 3), normals.slice(0, k * 3), uvs.slice(0, k * 2), undefined, undefined, indices.slice(0, k));
}
