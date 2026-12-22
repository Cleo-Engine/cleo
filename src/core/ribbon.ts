// Lines, trails and 2D shapes as triangles: the geometry render/ribbons.ts draws.
//
// Two kinds of vertex share one format (RIBBON_VERTEX_LAYOUT, graphics/rhi/vertexLayouts.ts):
//
//   a STRIP vertex   a point of a path, the path's direction there and how far to push it sideways and along, in
//                    half-widths. The vertex shader works out which way "sideways" is, so that the strip turns its
//                    face to whatever camera draws it: one buffer serves every view.
//   a PLACED vertex  half-width 0: it stays where it is (a blade's edges, a shape's fill).
//
// Everything is in the space the node draws in: its own, or the world for a trail. A leaf: no node, no GPU.

import { rayTriangleIntersection } from './math';

/** Floats a vertex: centre xyz, direction xyz, (across, along, half-width), colour rgba, (distance, fraction, v). */
export const RIBBON_VERTEX_FLOATS = 16;

/** How a strip turns a corner: a point (a bevel where it would be too long), cut flat, or round. */
export type RibbonJoin = 'miter' | 'bevel' | 'round';
/** How an open strip ends: flat at its last point, half a width past it, or round. */
export type RibbonCap = 'butt' | 'square' | 'round';

/** A miter longer than this many half-widths becomes a bevel. */
const MITER_LIMIT = 4;
/** Turns gentler than this (their miter's scale) are always mitred: a smooth curve needs no joins. */
const SMOOTH_MITER = 1.03;
/** The widest angle one step of a round join or cap spans, radians. */
const ROUND_STEP = Math.PI / 8;

/** One path to draw as a strip: a point's position, half-width, colour, distance along and fraction of the whole. */
export interface RibbonPath {
    count: number;
    closed: boolean;
    /** xyz a point. */
    positions: ArrayLike<number>;
    /** Half the width a point. */
    halfWidths: ArrayLike<number>;
    /** rgba a point, as authored (sRGB). */
    colors: ArrayLike<number>;
    /** How far along the path a point is, metres: dashes and tiled textures. A closed path's end is `closeDistance`. */
    distances: ArrayLike<number>;
    /** 0 at the start, 1 at the end: stretched textures. */
    fractions: ArrayLike<number>;
    closeDistance?: number;
    join: RibbonJoin;
    cap: RibbonCap;
}

/** Vertices and indices as they grow, with their bounds. `version` moves with every rebuild: the GPU copy follows it. */
export class RibbonMesh {
    public vertices = new Float32Array(RIBBON_VERTEX_FLOATS * 64);
    public indices = new Uint32Array(192);
    public vertexCount = 0;
    public indexCount = 0;
    public version = 0;
    /** The box round the vertices' centres, and the widest half-width beyond it. Empty: min past max. */
    public readonly min: [number, number, number] = [Infinity, Infinity, Infinity];
    public readonly max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
    public maxHalfWidth = 0;
    /** The strips' centre segments (x0 y0 z0 x1 y1 z1 half-width), for picking. */
    public readonly segments: number[] = [];

    public get empty(): boolean { return this.indexCount === 0; }

    /** Start again. */
    public clear(): void {
        this.vertexCount = this.indexCount = this.maxHalfWidth = 0;
        this.segments.length = 0;
        this.min[0] = this.min[1] = this.min[2] = Infinity;
        this.max[0] = this.max[1] = this.max[2] = -Infinity;
        this.version++;
    }

    public vertex(x: number, y: number, z: number, dx: number, dy: number, dz: number, across: number, along: number,
                  half: number, r: number, g: number, b: number, a: number, distance: number, fraction: number, v: number): number {
        const at = this.vertexCount * RIBBON_VERTEX_FLOATS;
        if (at + RIBBON_VERTEX_FLOATS > this.vertices.length) {
            const bigger = new Float32Array(this.vertices.length * 2);
            bigger.set(this.vertices);
            this.vertices = bigger;
        }
        const o = this.vertices;
        o[at] = x; o[at + 1] = y; o[at + 2] = z;
        o[at + 3] = dx; o[at + 4] = dy; o[at + 5] = dz;
        o[at + 6] = across; o[at + 7] = along; o[at + 8] = half;
        o[at + 9] = r; o[at + 10] = g; o[at + 11] = b; o[at + 12] = a;
        o[at + 13] = distance; o[at + 14] = fraction; o[at + 15] = v;
        const min = this.min, max = this.max;
        if (x < min[0]) min[0] = x; if (x > max[0]) max[0] = x;
        if (y < min[1]) min[1] = y; if (y > max[1]) max[1] = y;
        if (z < min[2]) min[2] = z; if (z > max[2]) max[2] = z;
        const reach = half * Math.hypot(across, along);
        if (reach > this.maxHalfWidth) this.maxHalfWidth = reach;
        return this.vertexCount++;
    }

    /** A vertex drawn exactly where it is. `u`, `v` are its texture coordinates. */
    public placed(x: number, y: number, z: number, r: number, g: number, b: number, a: number, u: number, v: number, distance = u): number {
        return this.vertex(x, y, z, 0, 0, 0, 0, 0, 0, r, g, b, a, distance, u, v);
    }

    public triangle(a: number, b: number, c: number): void {
        if (this.indexCount + 3 > this.indices.length) {
            const bigger = new Uint32Array(this.indices.length * 2);
            bigger.set(this.indices);
            this.indices = bigger;
        }
        this.indices[this.indexCount++] = a;
        this.indices[this.indexCount++] = b;
        this.indices[this.indexCount++] = c;
    }

    /** Join two pairs of vertices (left, right) with a quad. */
    public quad(l0: number, r0: number, l1: number, r1: number): void {
        this.triangle(l0, r0, l1);
        this.triangle(l1, r0, r1);
    }
}

/**
 * Add `path` to `mesh` as a strip, with its joins and caps. Points on top of one another are skipped; fewer than two
 * left draw nothing.
 */
export function addRibbonStrip(mesh: RibbonMesh, path: RibbonPath): void {
    const p = path.positions;
    // The points that are apart: a segment of no length has no direction.
    const keep: number[] = [];
    const apart = (i: number, j: number) => Math.hypot(p[i * 3] - p[j * 3], p[i * 3 + 1] - p[j * 3 + 1], p[i * 3 + 2] - p[j * 3 + 2]) > 1e-6;
    for (let i = 0; i < path.count; i++) if (keep.length === 0 || apart(i, keep[keep.length - 1])) keep.push(i);
    if (path.closed && keep.length > 1 && !apart(keep[0], keep[keep.length - 1])) keep.pop();
    const n = keep.length;
    if (n < 2) return;
    const closed = path.closed && n >= 3;

    const dir = (from: number, to: number): [number, number, number] => {
        const a = keep[from] * 3, b = keep[to] * 3;
        const x = p[b] - p[a], y = p[b + 1] - p[a + 1], z = p[b + 2] - p[a + 2];
        const l = Math.hypot(x, y, z) || 1;
        return [x / l, y / l, z / l];
    };

    let lastL = -1, lastR = -1;
    /** One pair of vertices across the strip at point `i`, joined to the pair before it. */
    const pair = (i: number, d: readonly number[], across: number, along: number, distance: number, fraction: number, v = 1): void => {
        const k = keep[i], c = k * 4, half = path.halfWidths[k];
        const at = (side: number) => mesh.vertex(p[k * 3], p[k * 3 + 1], p[k * 3 + 2], d[0], d[1], d[2], side * across, along, half,
            path.colors[c], path.colors[c + 1], path.colors[c + 2], path.colors[c + 3], distance + along * half, fraction, 0.5 + 0.5 * side * v);
        const l = at(1), r = at(-1);
        if (lastL >= 0) mesh.quad(lastL, lastR, l, r);
        lastL = l; lastR = r;
    };

    /** The pairs that turn from `a` to `b` at point `i`. */
    const corner = (i: number, a: readonly number[], b: readonly number[], distance: number, fraction: number): void => {
        const cos = Math.max(-1, Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2]));
        const scale = 1 / Math.sqrt(Math.max(1e-6, (1 + cos) / 2));
        if (scale < SMOOTH_MITER || (path.join === 'miter' && scale <= MITER_LIMIT)) {
            const x = a[0] + b[0], y = a[1] + b[1], z = a[2] + b[2], l = Math.hypot(x, y, z) || 1;
            pair(i, [x / l, y / l, z / l], scale, 0, distance, fraction);
            return;
        }
        pair(i, a, 1, 0, distance, fraction);
        const angle = Math.acos(cos), sin = Math.sin(angle);
        if (path.join === 'round') {
            if (sin > 1e-3) {
                const steps = Math.ceil(angle / ROUND_STEP);
                for (let s = 1; s < steps; s++) {
                    const wa = Math.sin(angle * (1 - s / steps)) / sin, wb = Math.sin(angle * s / steps) / sin;
                    pair(i, [a[0] * wa + b[0] * wb, a[1] * wa + b[1] * wb, a[2] * wa + b[2] * wb], 1, 0, distance, fraction);
                }
            } else cap(i, a, 1, distance, fraction);   // straight back on itself: the turn is a round end
        }
        pair(i, b, 1, 0, distance, fraction);
    };

    /** The pairs past an end, `side` 1 after the last point, -1 before the first. */
    const cap = (i: number, d: readonly number[], side: number, distance: number, fraction: number): void => {
        const steps = Math.ceil(Math.PI / 2 / ROUND_STEP) * 2;
        // The straight pair at the point itself is the caller's: before this one at the end, after it at the start.
        for (let s = 1; s <= steps; s++) {
            const t = (side > 0 ? s : steps + 1 - s) / steps * Math.PI / 2;
            const across = Math.cos(t);
            pair(i, d, across, side * Math.sin(t), distance, fraction, across);
        }
    };

    const at = (i: number) => [path.distances[keep[i]], path.fractions[keep[i]]] as const;
    if (closed) {
        const firstIn = dir(n - 1, 0), firstOut = dir(0, 1);
        // The seam sits in the middle of the first corner, so its join is whole: out of it here, into it at the end.
        const cos = firstIn[0] * firstOut[0] + firstIn[1] * firstOut[1] + firstIn[2] * firstOut[2];
        const scale = 1 / Math.sqrt(Math.max(1e-6, (1 + cos) / 2));
        const mitred = scale < SMOOTH_MITER || (path.join === 'miter' && scale <= MITER_LIMIT);
        const [d0, f0] = at(0);
        if (mitred) corner(0, firstIn, firstOut, d0, f0);
        else pair(0, firstOut, 1, 0, d0, f0);
        for (let i = 1; i < n; i++) { const [d, f] = at(i); corner(i, dir(i - 1, i), dir(i, (i + 1) % n), d, f); }
        corner(0, firstIn, firstOut, path.closeDistance ?? d0, 1);
    } else {
        const first = dir(0, 1), last = dir(n - 2, n - 1);
        const [d0, f0] = at(0), [d1, f1] = at(n - 1);
        if (path.cap === 'round') cap(0, first, -1, d0, f0);
        else if (path.cap === 'square') pair(0, first, 1, -1, d0, f0);
        pair(0, first, 1, 0, d0, f0);
        for (let i = 1; i < n - 1; i++) { const [d, f] = at(i); corner(i, dir(i - 1, i), dir(i, i + 1), d, f); }
        pair(n - 1, last, 1, 0, d1, f1);
        if (path.cap === 'round') cap(n - 1, last, 1, d1, f1);
        else if (path.cap === 'square') pair(n - 1, last, 1, 1, d1, f1);
    }
    for (let i = 0; i + 1 < n + (closed ? 1 : 0); i++) {
        const a = keep[i], b = keep[(i + 1) % n];
        mesh.segments.push(p[a * 3], p[a * 3 + 1], p[a * 3 + 2], p[b * 3], p[b * 3 + 1], p[b * 3 + 2],
            Math.max(path.halfWidths[a], path.halfWidths[b]));
    }
}

/** Where a ray comes nearest to a segment: how far along the ray, and how far apart they are there. */
export function raySegmentDistance(o: ArrayLike<number>, d: ArrayLike<number>, ax: number, ay: number, az: number,
                                   bx: number, by: number, bz: number): { t: number; distance: number } {
    const ux = bx - ax, uy = by - ay, uz = bz - az;
    const wx = o[0] - ax, wy = o[1] - ay, wz = o[2] - az;
    const uu = ux * ux + uy * uy + uz * uz, ud = ux * d[0] + uy * d[1] + uz * d[2];
    const uw = ux * wx + uy * wy + uz * wz, dw = d[0] * wx + d[1] * wy + d[2] * wz;
    const den = uu - ud * ud;
    let s = den > 1e-9 ? (uw - ud * dw) / den : 0;
    s = Math.max(0, Math.min(1, s));
    const t = Math.max(0, ud * s - dw);
    const x = o[0] + d[0] * t - (ax + ux * s), y = o[1] + d[1] * t - (ay + uy * s), z = o[2] + d[2] * t - (az + uz * s);
    return { t, distance: Math.hypot(x, y, z) };
}

/** How near a click has to come to a thin line, as a part of its distance from the eye: a few pixels. */
const PICK_SLACK = 0.006;

/**
 * The nearest hit of a world ray (unit `dir`) on what `mesh` draws, placed by `matrix` (null for a mesh already in the
 * world), or null. `pixels` says its widths are pixels, not metres: a strip is then hit within a few pixels of it.
 */
export function raycastRibbon(mesh: RibbonMesh, matrix: ArrayLike<number> | null, pixels: boolean, origin: ArrayLike<number>,
                              dir: ArrayLike<number>, maxT: number): { t: number; instance: number } | null {
    const put = (x: number, y: number, z: number): [number, number, number] => matrix
        ? [matrix[0] * x + matrix[4] * y + matrix[8] * z + matrix[12],
           matrix[1] * x + matrix[5] * y + matrix[9] * z + matrix[13],
           matrix[2] * x + matrix[6] * y + matrix[10] * z + matrix[14]]
        : [x, y, z];
    let best = Infinity;
    const s = mesh.segments;
    for (let i = 0; i < s.length; i += 7) {
        const a = put(s[i], s[i + 1], s[i + 2]), b = put(s[i + 3], s[i + 4], s[i + 5]);
        const near = raySegmentDistance(origin, dir, a[0], a[1], a[2], b[0], b[1], b[2]);
        if (near.t < best && near.distance <= Math.max(pixels ? 0 : s[i + 6], PICK_SLACK * near.t)) best = near.t;
    }
    // The placed triangles: all three of their vertices without a half-width.
    const v = mesh.vertices, F = RIBBON_VERTEX_FLOATS;
    for (let i = 0; i < mesh.indexCount; i += 3) {
        const a = mesh.indices[i] * F, b = mesh.indices[i + 1] * F, c = mesh.indices[i + 2] * F;
        if (v[a + 8] !== 0 || v[b + 8] !== 0 || v[c + 8] !== 0) continue;
        const t = rayTriangleIntersection(origin as any, dir as any, put(v[a], v[a + 1], v[a + 2]), put(v[b], v[b + 1], v[b + 2]), put(v[c], v[c + 1], v[c + 2]));
        if (t !== null && t < best) best = t;
    }
    return best < maxT ? { t: best, instance: 0 } : null;
}

/** The world box of what `mesh` draws, placed by `matrix`, or null when it draws nothing. `pad` widens it all round. */
export function ribbonBounds(mesh: RibbonMesh, matrix: ArrayLike<number> | null, pad: number): { min: [number, number, number]; max: [number, number, number] } | null {
    if (mesh.empty) return null;
    const min: [number, number, number] = [Infinity, Infinity, Infinity], max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < 8; i++) {
        const x = i & 1 ? mesh.max[0] : mesh.min[0], y = i & 2 ? mesh.max[1] : mesh.min[1], z = i & 4 ? mesh.max[2] : mesh.min[2];
        for (let c = 0; c < 3; c++) {
            const w = matrix ? matrix[c] * x + matrix[4 + c] * y + matrix[8 + c] * z + matrix[12 + c] : [x, y, z][c];
            if (w < min[c]) min[c] = w;
            if (w > max[c]) max[c] = w;
        }
    }
    for (let c = 0; c < 3; c++) { min[c] -= pad; max[c] += pad; }
    return { min, max };
}

/** How one range of a ribbon mesh's indices is drawn (render/ribbons.ts). */
export interface RibbonPart {
    start: number;
    count: number;
    textureId: string | null;
    /** Metres a tiled texture repeats over; 0 stretches it once from start to end. */
    tile: number;
    /** Repeats (or lengths) a second the texture slides along. */
    scroll: number;
    blend: 'alpha' | 'additive';
    /** Brightness: over 1 it feeds bloom. */
    intensity: number;
    opacity: number;
    /** How far in from its edges it fades, 0..1 of its half-width. */
    softness: number;
    /** Its widths are screen pixels. */
    pixels: boolean;
    /** It lies flat in the node's XY plane rather than facing the camera. */
    flat: boolean;
    /** [dash, gap, offset] in metres, or null for a solid line. */
    dash: readonly [number, number, number] | null;
    /** Takes the 2D scene's lights (a flat 2D frame only), darkened by the 2D shadows this much. */
    lit: boolean;
    receive: number;
    /** Drawn over everything, whatever is in front of it. */
    onTop: boolean;
}

/** What render/ribbons.ts draws: a Line, a Trail or a Shape 2D. */
export interface RibbonDrawable {
    readonly isRibbon: true;
    /** Its geometry, brought up to date. */
    ribbonMesh(): RibbonMesh;
    /** Its ranges, in the order they draw. */
    ribbonParts(): readonly RibbonPart[];
    /** Its geometry is in the world already (a trail), not in the node's space. */
    readonly ribbonInWorld: boolean;
    readonly sortingOrder: number;
}
