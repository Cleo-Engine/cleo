import { vec3 } from "gl-matrix";
import { Geometry } from "../geometry";
import { faceted, moved, ShapeMesh, type ProfilePoint, type V2, type V3 } from "./shapeMesh";
import type { MeshShapeParams } from "./shapeParams";

// How each shape is made from its parameters (shapes.ts). Where Geometry already makes it, Geometry does; the rest,
// a part of a turn, an open end, a bore, is made here. Impossible pairs (an inner radius past the outer one) are held
// to the nearest that can be made.

/** A shape's parameters, settled: each builder reads the ones its shape has. */
export type Settled = Required<MeshShapeParams>;

const TURN = 2 * Math.PI;
/** The least thickness a wall, a ring or a slab is left with. */
const THIN = 1e-4;

const radians = (degrees: number) => (degrees * Math.PI) / 180;
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const same = (a: number, b: number) => Math.abs(a - b) < 1e-9;
const whole = (p: Settled) => p.sweep >= 360;
const sweepOf = (p: Settled) => (whole(p) ? TURN : radians(p.sweep));
const flat = (g: Geometry, p: Settled) => (p.shading === 'flat' ? faceted(g) : g);
/** `n + 1` of something, at 0 to 1. */
const along = <T>(n: number, at: (t: number) => T): T[] => Array.from({ length: n + 1 }, (_, i) => at(i / n));
const normal = (a: V3, b: V3, c: V3): V3 => {
    const n = vec3.cross(vec3.create(), vec3.sub(vec3.create(), b, a), vec3.sub(vec3.create(), c, a));
    vec3.normalize(n, n);
    return [n[0], n[1], n[2]];
};
/** `g` with its bounds' middle on the origin. */
const centred = (g: Geometry): Geometry => {
    const { min, max } = g.boundingBox;
    return moved(g, [-(min[0] + max[0]) / 2, -(min[1] + max[1]) / 2, -(min[2] + max[2]) / 2]);
};

// ---- Round solids -------------------------------------------------------------------------------------------------

/** A profile's outline, closed along the axis it turns about: what a part of a turn is cut to. */
const section = (profile: readonly ProfilePoint[]): V2[] => [
    ...profile.map(q => [q.r, q.y] as V2), [0, profile[profile.length - 1].y], [0, profile[0].y],
];

export function sphere(p: Settled): Geometry {
    const R = p.radius, top = p.topCut, bottom = Math.min(p.bottomCut, 0.98 - top);
    if (whole(p) && !top && !bottom && p.rings === p.segments) return flat(Geometry.Sphere(p.segments, R), p);
    const from = Math.acos(1 - 2 * top), to = Math.acos(2 * bottom - 1), sweep = sweepOf(p);
    const profile = along(p.rings, t => {
        const phi = from + (to - from) * t, s = Math.sin(phi), c = Math.cos(phi);
        return { r: s * R, y: c * R, nr: s, ny: c, v: phi / Math.PI };
    });
    const m = new ShapeMesh();
    m.lathe(profile, p.segments, sweep, true);
    if (top) m.disc(profile[0].y, 0, profile[0].r, 1, p.segments, sweep);
    if (bottom) m.disc(profile[p.rings].y, 0, profile[p.rings].r, -1, p.segments, sweep);
    m.cuts(section(profile), sweep);
    return flat(m.geometry(), p);
}

export function hemisphere(p: Settled): Geometry {
    const R = p.radius;
    if (whole(p) && p.base && p.rings === Math.max(2, Math.round(p.segments / 4))) return flat(Geometry.Hemisphere(p.segments, R), p);
    const sweep = sweepOf(p), m = new ShapeMesh();
    const profile = along(p.rings, t => {
        const phi = (t * Math.PI) / 2, c = t === 1 ? 0 : Math.cos(phi), s = Math.sin(phi);
        return { r: c * R, y: s * R - R / 2, nr: c, ny: s, v: t };
    });
    m.lathe(profile, p.segments, sweep);
    if (p.base) {
        m.disc(-R / 2, 0, R, -1, p.segments, sweep);
        m.cuts(section(profile), sweep);
    }
    return flat(m.geometry(), p);
}

export function capsule(p: Settled): Geometry {
    const R = p.radius, straight = Math.max(0, p.height - 2 * R);
    if (whole(p) && straight > 0 && p.rings === Math.max(2, Math.round(p.segments / 4)))
        return flat(Geometry.Capsule(p.segments, R, straight), p);
    const sweep = sweepOf(p), m = new ShapeMesh(), profile: ProfilePoint[] = [];
    for (const half of [0, 1]) for (let i = 0; i <= p.rings; i++) {
        const phi = ((half + i / p.rings) * Math.PI) / 2, s = Math.sin(phi), c = Math.cos(phi);
        profile.push({ r: s * R, y: c * R + (half ? -straight : straight) / 2, nr: s, ny: c, v: (half * (p.rings + 1) + i) / (2 * p.rings + 1) });
    }
    m.lathe(profile, p.segments, sweep, true);
    m.cuts(section(profile), sweep);
    return flat(m.geometry(), p);
}

/** A round solid with straight sides, from `r0` at the bottom to `r1` at the top. */
function coned(p: Settled, r0: number, r1: number, closed: boolean): Geometry {
    const h = p.height, l = Math.hypot(h, r0 - r1), sweep = sweepOf(p), m = new ShapeMesh();
    const profile = along(p.heightSegments, t => ({ r: r0 + (r1 - r0) * t, y: h * (t - 0.5), nr: h / l, ny: (r0 - r1) / l, v: t }));
    m.lathe(profile, p.segments, sweep);
    if (closed) {
        m.disc(-h / 2, 0, r0, -1, p.segments, sweep);
        m.disc(h / 2, 0, r1, 1, p.segments, sweep);
        m.cuts(section(profile), sweep);
    }
    return flat(m.geometry(), p);
}

export const cylinder = (p: Settled): Geometry => whole(p) && p.caps && p.heightSegments === 1
    ? flat(Geometry.Cylinder(p.segments, p.radius, p.height), p) : coned(p, p.radius, p.radius, p.caps);

export const cone = (p: Settled): Geometry => whole(p) && p.base && p.heightSegments === 1
    ? flat(Geometry.Cone(p.segments, p.radius, p.height), p) : coned(p, p.radius, 0, p.base);

export const frustum = (p: Settled): Geometry => whole(p) && p.caps && p.heightSegments === 1 && p.topRadius > 0 && p.bottomRadius > 0
    ? flat(Geometry.Frustum(p.segments, p.topRadius, p.bottomRadius, p.height), p)
    : coned(p, p.bottomRadius, p.topRadius, p.caps);

/** A ring round the Y axis, the frame of a tube bent about it. */
const bend = (radius: number, sweep: number) => (s: number): { c: V3; n: V3; b: V3 } => {
    const a = s * sweep, c = Math.cos(a), sn = Math.sin(a);
    return { c: [c * radius, 0, sn * radius], n: [c, 0, sn], b: [0, 1, 0] };
};

export function torus(p: Settled): Geometry {
    const tube = Math.min(p.tubeRadius, p.radius - THIN);
    if (whole(p)) return flat(Geometry.Torus(p.segments, p.tubeSegments, p.radius, tube), p);
    const m = new ShapeMesh();
    m.tube(p.segments, p.tubeSegments, tube, bend(p.radius, sweepOf(p)), { caps: true, uSpan: p.sweep / 360 });
    return flat(m.geometry(), p);
}

export const roundedCube = (p: Settled): Geometry =>
    flat(Geometry.RoundedCube(p.width, p.height, p.depth, p.edgeRadius, p.edgeSegments), p);

export const geodesicSphere = (p: Settled): Geometry => flat(Geometry.Icosphere(p.detail, p.radius), p);

/** `solid`, a polyhedron of `corners` to a face, its faces split `detail` times and pushed out onto its sphere. */
export function rounder(solid: Geometry, corners: number, p: Settled): Geometry {
    if (!p.detail) return solid;
    const n = 1 << p.detail, m = new ShapeMesh();
    const at = (i: number): V3 => [solid.positions[i * 3], solid.positions[i * 3 + 1], solid.positions[i * 3 + 2]];
    const uv = (i: number): V2 => [solid.uvs[i * 2], solid.uvs[i * 2 + 1]];
    const mix = <T extends number[]>(a: T, b: T, c: T, s: number, t: number): T => a.map((v, i) => v + (b[i] - v) * s + (c[i] - v) * t) as T;
    const split = (a: [V3, V2], b: [V3, V2], c: [V3, V2]) => {
        const id = (i: number, j: number) => {
            const q = mix(a[0], b[0], c[0], i / n, j / n), t = mix(a[1], b[1], c[1], i / n, j / n), l = Math.hypot(...q);
            const d: V3 = [q[0] / l, q[1] / l, q[2] / l];
            return m.vertex([d[0] * p.radius, d[1] * p.radius, d[2] * p.radius], d, t[0], t[1]);
        };
        const rows = Array.from({ length: n + 1 }, (_, j) => Array.from({ length: n + 1 - j }, (_, i) => id(i, j)));
        for (let j = 0; j < n; j++) for (let i = 0; i < n - j; i++) {
            m.triangle(rows[j][i], rows[j][i + 1], rows[j + 1][i]);
            if (i + 1 < n - j) m.triangle(rows[j][i + 1], rows[j + 1][i + 1], rows[j + 1][i]);
        }
    };
    for (let f = 0; f < solid.vertexCount; f += corners) {
        const face = Array.from({ length: corners }, (_, k) => [at(f + k), uv(f + k)] as [V3, V2]);
        if (corners === 3) { split(face[0], face[1], face[2]); continue; }
        // A pentagon from its middle: its own three triangles are too uneven to split.
        const mid = [0, 1, 2].map(i => face.reduce((s, c) => s + c[0][i], 0) / corners) as V3;
        for (let k = 0; k < corners; k++) split([mid, [0.5, 0.5]], face[k], face[(k + 1) % corners]);
    }
    return flat(m.geometry(), p);
}

// ---- Flat-faced solids ----------------------------------------------------------------------------------------------

export function cube(p: Settled): Geometry {
    const { width: w, height: h, depth: d, widthSegments: nw, heightSegments: nh, depthSegments: nd } = p;
    if (nw === 1 && nh === 1 && nd === 1) return Geometry.Cube(w, h, d);
    const m = new ShapeMesh(), x = w / 2, y = h / 2, z = d / 2;
    m.grid([-x, -y, z], [w, 0, 0], [0, h, 0], nw, nh);
    m.grid([x, -y, z], [0, 0, -d], [0, h, 0], nd, nh);
    m.grid([x, -y, -z], [-w, 0, 0], [0, h, 0], nw, nh);
    m.grid([-x, -y, -z], [0, 0, d], [0, h, 0], nd, nh);
    m.grid([-x, y, z], [w, 0, 0], [0, 0, -d], nw, nd);
    m.grid([-x, -y, -z], [w, 0, 0], [0, 0, d], nw, nd);
    return m.geometry();
}

/** Flat walls from one level outline up to a copy of it `top` as large, `height` above, and a face on each. */
function tapered(outline: readonly V2[], top: number, height: number, size: V2): Geometry {
    const m = new ShapeMesh(), n = outline.length, y = height / 2;
    const at = ([x, z]: V2, s: number, h: number): V3 => [x * s, h, z * s];
    for (let k = 0; k < n; k++) {
        const a = at(outline[k], 1, -y), b = at(outline[(k + 1) % n], 1, -y), c = at(outline[(k + 1) % n], top, y), d = at(outline[k], top, y);
        let out = normal(a, b, top > 0.5 ? c : [(c[0] + d[0]) / 2, y, (c[2] + d[2]) / 2]);
        if (out[0] * (a[0] + b[0]) + out[2] * (a[2] + b[2]) < 0) out = [-out[0], -out[1], -out[2]];
        m.face([a, b, c, d], out, [[0, 0], [1, 0], [0.5 + top / 2, 1], [0.5 - top / 2, 1]]);
    }
    for (const [s, side] of [[1, -1], [top, 1]]) {
        if (s < THIN) continue;
        const ids = [[0, 0] as V2, ...outline].map(q =>
            m.vertex(at(q, s, side * y), [0, side, 0], 0.5 + (q[0] / size[0]) * s, 0.5 + ((side * q[1]) / size[1]) * s * -1));
        for (let k = 0; k < n; k++) m.triangle(ids[0], ids[1 + k], ids[1 + ((k + 1) % n)]);
    }
    return m.geometry();
}

export function pyramid(p: Settled): Geometry {
    const { width: w, depth: d } = p;
    if (same(w, d) && !p.topSize) return Geometry.Pyramid(w, p.height);
    return tapered([[-w / 2, d / 2], [w / 2, d / 2], [w / 2, -d / 2], [-w / 2, -d / 2]], p.topSize, p.height, [w, d]);
}

export function prism(p: Settled): Geometry {
    if (same(p.topSize, 1)) return Geometry.Prism(p.sides, p.radius, p.height);
    const outline = Array.from({ length: p.sides }, (_, k): V2 => {
        const a = Math.PI / 2 + (TURN * k) / p.sides;
        return [Math.cos(a) * p.radius, Math.sin(a) * p.radius];
    });
    return centred(tapered(outline, p.topSize, p.height, [2 * p.radius, 2 * p.radius]));
}

/** An outline (z, y) carried across X from `-half` to `half`: a flat wall on each edge, and a face at each end. */
function carried(m: ShapeMesh, outline: readonly V2[], half: number, smooth?: (i: number) => boolean): void {
    let area = 0;
    outline.forEach((q, i) => { const r = outline[(i + 1) % outline.length]; area += q[0] * r[1] - r[0] * q[1]; });
    outline.forEach((q, i) => {
        const r = outline[(i + 1) % outline.length], dz = r[0] - q[0], dy = r[1] - q[1], l = Math.hypot(dz, dy) * Math.sign(area);
        if (Math.abs(l) < 1e-9 || smooth?.(i)) return;
        m.face([[-half, q[1], q[0]], [-half, r[1], r[0]], [half, r[1], r[0]], [half, q[1], q[0]]], [0, -dz / l, dy / l]);
    });
    for (const side of [1, -1]) m.polygon(outline, q => [side * half, q[1], q[0]], [side, 0, 0]);
}

export function ramp(p: Settled): Geometry {
    if (!p.lowHeight) return Geometry.Ramp(p.width, p.height, p.depth);
    const m = new ShapeMesh(), y = p.height / 2, z = p.depth / 2;
    carried(m, [[-z, -y], [z, -y], [z, y], [-z, Math.min(p.lowHeight, p.height) - y]], p.width / 2);
    return m.geometry();
}

export function cornerRamp(p: Settled): Geometry {
    if (!p.inside) return Geometry.CornerRamp(p.width, p.height, p.depth);
    // Low at one corner and high at the other three: two slopes that meet in a valley.
    const x = p.width / 2, y = p.height / 2, z = p.depth / 2, m = new ShapeMesh();
    const low: V3 = [-x, -y, -z], far: V3 = [x, y, z], right: V3 = [x, y, -z], back: V3 = [-x, y, z];
    const up = (n: V3): V3 => (n[1] < 0 ? [-n[0], -n[1], -n[2]] : n);
    m.face([low, right, far], up(normal(low, right, far)), [[0, 0], [1, 0], [1, 1]]);
    m.face([low, far, back], up(normal(low, far, back)), [[0, 0], [1, 1], [0, 1]]);
    m.face([[x, -y, z], [x, -y, -z], right, far], [1, 0, 0]);
    m.face([[-x, -y, z], [x, -y, z], far, back], [0, 0, 1]);
    m.face([low, [-x, -y, z], back], [-1, 0, 0], [[0, 0], [1, 0], [1, 1]]);
    m.face([[x, -y, -z], low, right], [0, 0, -1], [[0, 0], [1, 0], [0, 1]]);
    m.face([low, [x, -y, -z], [x, -y, z], [-x, -y, z]], [0, -1, 0]);
    return m.geometry();
}

export function stairs(p: Settled): Geometry {
    const { steps: n, width: w, height: h, depth: d } = p;
    if (p.underside === 'solid') return Geometry.Stairs(n, w, h, d);
    const rise = h / n, run = d / n, m = new ShapeMesh();
    if (p.underside === 'open') {
        const t = Math.min(p.treadThickness, rise);
        for (let i = 0; i < n; i++) m.slab([-w / 2, -h / 2 + (i + 1) * rise - t, -d / 2 + i * run], [w / 2, -h / 2 + (i + 1) * rise, -d / 2 + (i + 1) * run]);
        return m.geometry();
    }
    // The underside is a slope `t` under the steps' inner corners, down to the floor.
    const t = Math.min(p.treadThickness, h), outline: V2[] = [[-d / 2, -h / 2]];
    for (let i = 0; i < n; i++) outline.push([-d / 2 + i * run, -h / 2 + (i + 1) * rise], [-d / 2 + (i + 1) * run, -h / 2 + (i + 1) * rise]);
    outline.push([d / 2, h / 2 - t], [-d / 2 + (t / h) * d, -h / 2]);
    carried(m, outline, w / 2);
    return m.geometry();
}

export function spiralStairs(p: Settled): Geometry {
    const { steps: n, height: h, outerRadius: outer } = p, inner = Math.min(p.innerRadius, outer - THIN);
    const sweep = radians(p.sweep) * (p.clockwise ? -1 : 1), rise = h / n, t = Math.min(p.treadThickness || rise, rise);
    if (t >= rise && !p.columnRadius) return Geometry.SpiralStairs(n, inner, outer, h, sweep);
    const mid = (inner + outer) / 2, m = new ShapeMesh();
    for (let i = 0; i < n; i++) {
        const a = (sweep * i) / n;
        m.box([mid * Math.cos(a), -h / 2 + (i + 1) * rise - t / 2, -mid * Math.sin(a)],
            [(outer - inner) / 2, t / 2, Math.max(THIN, ((Math.abs(sweep) / n) * mid) / 2)], a);
    }
    const c = Math.min(p.columnRadius, outer);
    if (c) {
        m.lathe([{ r: c, y: -h / 2, nr: 1, ny: 0, v: 0 }, { r: c, y: h / 2, nr: 1, ny: 0, v: 1 }], 24, TURN);
        m.disc(h / 2, 0, c, 1, 24, TURN);
        m.disc(-h / 2, 0, c, -1, 24, TURN);
    }
    return m.geometry();
}

export function hollowBox(p: Settled): Geometry {
    const { width: w, height: h, depth: d } = p;
    if (p.floor && !p.ceiling && p.front && p.back && p.left && p.right) return Geometry.HollowBox(w, h, d, p.thickness);
    const t = Math.max(THIN, Math.min(p.thickness, Math.min(w, h, d) / 2 - THIN));
    const x = w / 2, y = h / 2, z = d / 2, m = new ShapeMesh();
    const y0 = p.floor ? t - y : -y, y1 = p.ceiling ? y - t : y;
    if (p.floor) m.slab([-x, -y, -z], [x, y0, z]);
    if (p.ceiling) m.slab([-x, y1, -z], [x, y, z]);
    if (p.back) m.slab([-x, y0, -z], [x, y1, t - z]);
    if (p.front) m.slab([-x, y0, z - t], [x, y1, z]);
    const z0 = p.back ? t - z : -z, z1 = p.front ? z - t : z;
    if (p.left) m.slab([-x, y0, z0], [t - x, y1, z1]);
    if (p.right) m.slab([x - t, y0, z0], [x, y1, z1]);
    return m.geometry();
}

export function wall(p: Settled): Geometry {
    const { width: w, height: h, thickness: t, openings: n } = p;
    if (n === 1 && !p.openingOffset) return Geometry.Wall(w, h, t, { width: p.openingWidth, height: p.openingHeight, bottom: p.openingBottom });
    // Kept inside the wall, as Geometry.Wall keeps its one: a millimetre of it is left at each side and over the top.
    const edge = 1e-3, room = w - 2 * edge, gap = n > 1 ? Math.min(p.spacing, room / n / 2) : 0;
    const ow = Math.min(p.openingWidth, (room - (n - 1) * gap) / n), all = n * ow + (n - 1) * gap;
    const from = clamp(p.openingOffset, (all - room) / 2, (room - all) / 2) - all / 2;
    const bottom = Math.min(p.openingBottom, h - 2 * edge), y0 = bottom - h / 2, y1 = y0 + Math.min(p.openingHeight, h - bottom - edge);
    const holes = Array.from({ length: n }, (_, i): V2 => [from + i * (ow + gap), from + i * (ow + gap) + ow]);
    const x = w / 2, y = h / 2, z = t / 2, m = new ShapeMesh();
    /** A level rectangle facing along Z, mapped as a part of the whole wall. */
    const broad = (side: number, xa: number, xb: number, ya: number, yb: number) => {
        if (xb - xa < 1e-9 || yb - ya < 1e-9) return;
        const corners: V2[] = [[xa, ya], [xb, ya], [xb, yb], [xa, yb]];
        m.face(corners.map(([a, b]) => [a, b, side * z] as V3), [0, 0, side], corners.map(([a, b]) => [0.5 + a / w, 0.5 + b / h] as V2));
    };
    const level = (at: number, side: number, xa: number, xb: number) =>
        m.face([[xa, at, -z], [xb, at, -z], [xb, at, z], [xa, at, z]], [0, side, 0]);
    const upright = (at: number, side: number, ya: number, yb: number) =>
        m.face([[at, ya, -z], [at, ya, z], [at, yb, z], [at, yb, -z]], [side, 0, 0]);
    const piers = [-x, ...holes.flat(), x];
    for (const side of [1, -1]) {
        for (let i = 0; i < piers.length; i += 2) broad(side, piers[i], piers[i + 1], -y, y);
        for (const [a, b] of holes) { broad(side, a, b, y1, y); broad(side, a, b, -y, y0); }
    }
    upright(-x, -1, -y, y);
    upright(x, 1, -y, y);
    level(y, 1, -x, x);
    if (bottom > 1e-9) level(-y, -1, -x, x);
    else for (let i = 0; i < piers.length; i += 2) level(-y, -1, piers[i], piers[i + 1]);
    for (const [a, b] of holes) {
        upright(a, 1, y0, y1);
        upright(b, -1, y0, y1);
        level(y1, -1, a, b);
        if (bottom > 1e-9) level(y0, 1, a, b);
    }
    return m.geometry();
}

export function ladder(p: Settled): Geometry {
    const { rungs: n, width: w, height: h, railDepth: d } = p, rail = Math.min(p.railWidth, w / 3);
    const own = Math.min(rail * 0.7, d * 0.9, h / (n + 1) / 2);
    if (same(p.rungThickness, own)) return Geometry.Ladder(n, w, h, d, p.railWidth);
    const m = new ShapeMesh(), rung = Math.min(p.rungThickness, h / (n + 1));
    for (const side of [-1, 1]) m.box([side * (w - rail) / 2, 0, 0], [rail / 2, h / 2, d / 2]);
    for (let k = 1; k <= n; k++) m.box([0, (k / (n + 1) - 0.5) * h, 0], [w / 2 - rail, rung / 2, rung / 2]);
    return m.geometry();
}

export function railing(p: Settled): Geometry {
    const { posts: n, length: l, height: h, midRails: bars } = p;
    if (bars === 1 && same(p.midRailThickness, p.postSize / 2)) return Geometry.Railing(n, l, h, p.postSize, p.railHeight);
    const post = Math.min(p.postSize, l / n), rail = Math.min(p.railHeight, h / 2), stand = h - rail, m = new ShapeMesh();
    const xs = along(n - 1, t => (t - 0.5) * (l - post));
    for (const x of xs) m.box([x, (stand - h) / 2, 0], [post / 2, stand / 2, post / 2]);
    m.box([0, (h - rail) / 2, 0], [l / 2, rail / 2, post / 2]);
    const bar = Math.min(p.midRailThickness, stand / (bars + 1)), between = (xs[1] - xs[0] - post) / 2;
    if (between > 1e-6) for (let i = 0; i < n - 1; i++) for (let k = 1; k <= bars; k++)
        m.box([(xs[i] + xs[i + 1]) / 2, (k / (bars + 1)) * stand - h / 2, 0], [between, bar / 2, bar / 2]);
    return m.geometry();
}

// ---- Flat shapes ----------------------------------------------------------------------------------------------------

export function quad(p: Settled): Geometry {
    if (p.widthSegments === 1 && p.heightSegments === 1) return Geometry.Quad(p.width, p.height);
    const m = new ShapeMesh();
    m.grid([-p.width / 2, -p.height / 2, 0], [p.width, 0, 0], [0, p.height, 0], p.widthSegments, p.heightSegments);
    return m.geometry();
}

/** A flat disc or ring on the XY plane, or a part of its turn. */
function sector(inner: number, outer: number, rings: number, segments: number, sweep: number): Geometry {
    const m = new ShapeMesh();
    const ids = along(rings, t => along(segments, s => {
        const r = inner + (outer - inner) * t, x = Math.cos(s * sweep) * r, y = Math.sin(s * sweep) * r;
        return m.vertex([x, y, 0], [0, 0, 1], 0.5 + x / outer / 2, 0.5 + y / outer / 2);
    }));
    for (let i = 0; i < rings; i++) for (let j = 0; j < segments; j++) {
        m.triangle(ids[i][j], ids[i + 1][j], ids[i + 1][j + 1]);
        m.triangle(ids[i][j], ids[i + 1][j + 1], ids[i][j + 1]);
    }
    return m.geometry();
}

export const circle = (p: Settled): Geometry =>
    whole(p) ? Geometry.Circle(2 * p.radius, p.segments) : sector(0, p.radius, 1, p.segments, sweepOf(p));

export function ring(p: Settled): Geometry {
    const inner = Math.min(p.innerRadius, p.outerRadius - THIN);
    return whole(p) && p.rings === 1 ? Geometry.Ring(2 * p.outerRadius, 2 * inner, p.segments)
        : sector(inner, p.outerRadius, p.rings, p.segments, sweepOf(p));
}

export function triangle(p: Settled): Geometry {
    if (!p.tipOffset) return Geometry.Triangle(p.width, p.height);
    const m = new ShapeMesh(), x = p.width / 2, y = p.height / 2;
    m.face([[-x, -y, 0], [x, -y, 0], [p.tipOffset * x, y, 0]], [0, 0, 1], [[0, 0], [1, 0], [0.5 + p.tipOffset / 2, 1]]);
    return m.geometry();
}

// ---- Curved pieces --------------------------------------------------------------------------------------------------

export function quarterPipe(p: Settled): Geometry {
    if (p.sweep >= 90) return flat(Geometry.QuarterPipe(p.segments, p.width, p.radius, p.deck), p);
    const R = p.radius, turn = radians(p.sweep), rise = R * (1 - Math.cos(turn)), reach = R * Math.sin(turn);
    const half = p.width / 2, z1 = (p.deck + reach) / 2, y0 = -rise / 2, m = new ShapeMesh();
    // Up the curve from the floor, back over the deck, and down.
    const curve = along(p.segments, t => {
        const a = t * turn, s = Math.sin(a), c = Math.cos(a);
        return { at: [z1 - R * s, y0 + R * (1 - c)] as V2, n: [s, c] as V2 };
    });
    carried(m, [...curve.map(q => q.at), [-z1, y0 + rise], [-z1, y0]], half, i => i < p.segments);
    m.wall(curve.map(q => q.at), (q, side) => [side ? half : -half, q[1], q[0]], n => [0, n[1], n[0]], curve.map(q => q.n));
    return flat(m.geometry(), p);
}

export function arch(p: Settled): Geometry {
    if (!p.legHeight && p.sweep === 180 && p.shading === 'flat')
        return Geometry.Arch(p.segments, p.radius, p.thickness, p.depth, Math.PI);
    const R = p.radius, r = R - clamp(p.thickness, THIN, R - THIN), turn = radians(p.sweep), z = p.depth / 2, m = new ShapeMesh();
    const from = (Math.PI - turn) / 2;
    const dirs = along(p.segments, t => [Math.cos(from + t * turn), Math.sin(from + t * turn)] as V2);
    const outer = dirs.map(([x, y]): V2 => [x * R, y * R]), inner = dirs.map(([x, y]): V2 => [x * r, y * r]);
    const at = (q: V2, side: number): V3 => [q[0], q[1], side ? z : -z];
    m.wall(outer, at, n => [n[0], n[1], 0], dirs);
    m.wall(inner, at, n => [-n[0], -n[1], 0], dirs);
    for (const side of [0, 1]) m.between(inner, outer, q => at(q, side), [0, 0, side ? 1 : -1]);
    const foot = Math.min(outer[0][1], inner[0][1]) - p.legHeight;
    for (const [i, side] of [[0, 1], [p.segments, -1]]) {
        const o = outer[i], q = inner[i], cut = dirs[i];
        if (!p.legHeight) { m.face([at(q, 0), at(o, 0), at(o, 1), at(q, 1)], [cut[1] * side, -cut[0] * side, 0]); continue; }
        // A leg straight down from each end, as wide as the end is.
        const of: V2 = [o[0], foot], qf: V2 = [q[0], foot];
        m.wall([o, of], at, () => [Math.sign(o[0] - q[0]), 0, 0]);
        m.wall([q, qf], at, () => [Math.sign(q[0] - o[0]), 0, 0]);
        m.face([at(qf, 0), at(of, 0), at(of, 1), at(qf, 1)], [0, -1, 0]);
        for (const s of [0, 1]) m.between([q, qf], [o, of], v => at(v, s), [0, 0, s ? 1 : -1]);
    }
    return flat(centred(m.geometry()), p);
}

export const curvedWall = (p: Settled): Geometry =>
    flat(Geometry.CurvedWall(p.segments, p.radius, p.thickness, p.height, radians(p.sweep)), p);

export function column(p: Settled): Geometry {
    const { height: h, topRadius: r1, bottomRadius: r0 } = p;
    if (same(r0, r1) && same(p.baseWidth, p.capitalWidth) && same(p.baseHeight, p.capitalHeight) && p.baseHeight >= 1e-3)
        return flat(Geometry.Column(p.segments, r0, h, p.baseHeight, p.baseWidth), p);
    const foot = Math.min(p.baseHeight, h * 0.45), head = Math.min(p.capitalHeight, h * 0.45), m = new ShapeMesh();
    if (foot) m.box([0, (foot - h) / 2, 0], [p.baseWidth / 2, foot / 2, p.baseWidth / 2]);
    if (head) m.box([0, (h - head) / 2, 0], [p.capitalWidth / 2, head / 2, p.capitalWidth / 2]);
    const y0 = foot - h / 2, y1 = h / 2 - head, l = Math.hypot(y1 - y0, r0 - r1), n = { nr: (y1 - y0) / l, ny: (r0 - r1) / l };
    m.lathe([{ r: r0, y: y0, ...n, v: 0 }, { r: r1, y: y1, ...n, v: 1 }], p.segments, TURN);
    m.disc(y0, 0, r0, -1, p.segments, TURN);
    m.disc(y1, 0, r1, 1, p.segments, TURN);
    return flat(m.geometry(), p);
}

export function tube(p: Settled): Geometry {
    const R = p.outerRadius, r = Math.min(p.innerRadius, R - THIN), y = p.height / 2;
    if (whole(p) && p.shading === 'flat') return Geometry.Tube(p.segments, R, r, p.height);
    const sweep = sweepOf(p), m = new ShapeMesh();
    m.lathe([{ r: R, y: -y, nr: 1, ny: 0, v: 0 }, { r: R, y, nr: 1, ny: 0, v: 1 }], p.segments, sweep);
    m.lathe([{ r, y: -y, nr: -1, ny: 0, v: 0 }, { r, y, nr: -1, ny: 0, v: 1 }], p.segments, sweep);
    m.disc(y, r, R, 1, p.segments, sweep);
    m.disc(-y, r, R, -1, p.segments, sweep);
    m.cuts([[r, -y], [R, -y], [R, y], [r, y]], sweep);
    return flat(m.geometry(), p);
}

export function pipeBend(p: Settled): Geometry {
    const R = p.radius, r = Math.min(p.tubeRadius, R - THIN);
    if (!p.innerRadius && !whole(p)) return flat(Geometry.PipeBend(p.tubeSegments, p.segments, R, r, radians(p.sweep)), p);
    const m = new ShapeMesh();
    m.tube(p.segments, p.tubeSegments, r, bend(R, sweepOf(p)), { caps: !whole(p), hole: Math.min(p.innerRadius, r - THIN) });
    return flat(centred(m.geometry()), p);
}

export function spring(p: Settled): Geometry {
    const { turns, bottomRadius: r0, topRadius: r1 } = p, wire = Math.min(p.wireRadius, Math.min(r0, r1) * 0.9);
    if (same(r0, r1)) return flat(Geometry.Spring(turns, r0, wire, p.height, p.segments, p.tubeSegments), p);
    const total = TURN * turns, rise = Math.max(0, p.height - 2 * wire), m = new ShapeMesh();
    m.tube(Math.max(4, Math.ceil(turns * p.segments)), p.tubeSegments, wire, s => {
        const a = s * total, c = Math.cos(a), sn = Math.sin(a), r = r0 + (r1 - r0) * s, dr = r1 - r0;
        const t = vec3.normalize(vec3.create(), [dr * c - r * sn * total, rise, dr * sn + r * c * total]);
        // The way out from the axis, made square to the wire; the coil's narrowing leans it.
        const n = vec3.scaleAndAdd(vec3.create(), [c, 0, sn], t, -(c * t[0] + sn * t[2]));
        vec3.normalize(n, n);
        const b = vec3.cross(vec3.create(), t, n);
        return { c: [r * c, rise * (s - 0.5), r * sn], n: [n[0], n[1], n[2]], b: [b[0], b[1], b[2]] };
    }, { caps: true });
    return flat(centred(m.geometry()), p);
}

export function torusKnot(p: Settled): Geometry {
    // Turns with a common factor would run over themselves: the same knot, once.
    const common = (a: number, b: number): number => (b ? common(b, a % b) : a), k = common(p.turnsRound, p.turnsThrough);
    const round = p.turnsRound / k, through = p.turnsThrough / k;
    // Each turn has the corners to be round, and the tube is thin enough not to fold through itself in one.
    const segments = Math.max(p.segments, 24 * Math.max(round, through)), tube = Math.min(p.tubeRadius, p.radius * 0.35);
    return flat(Geometry.TorusKnot(segments, p.tubeSegments, p.radius, tube, round, through), p);
}

export function gear(p: Settled): Geometry {
    const n = p.teeth, Ro = p.outerRadius, Rr = Math.min(p.rootRadius, Ro - THIN), Rh = Math.min(p.holeRadius, Rr * 0.9);
    if (same(p.toothWidth, 0.6) && same(p.toothTaper, 0.5) && Rh >= 1e-3) return Geometry.Gear(n, Ro, Rr, p.thickness, Rh);
    const pitch = TURN / n, tip = p.toothWidth * (1 - p.toothTaper), y = p.thickness / 2, m = new ShapeMesh();
    const corners: [number, number][] = [];
    for (let k = 0; k < n; k++) for (const [a, r] of [
        [0, Rr], [(p.toothWidth - tip) / 2, Ro], [(p.toothWidth + tip) / 2, Ro], [p.toothWidth, Rr],
    ]) corners.push([(k + a) * pitch, r]);
    const rim = corners.map(([a, r]): V2 => [Math.cos(a) * r, Math.sin(a) * r]), hole = corners.map(([a]): V2 => [Math.cos(a) * Rh, Math.sin(a) * Rh]);
    for (const side of [1, -1]) m.between(hole, rim, q => [q[0], side * y, q[1]], [0, side, 0], true);
    const sides = (loop: V2[], out: number) => loop.forEach((q, i) => {
        const r = loop[(i + 1) % loop.length], l = Math.hypot(r[0] - q[0], r[1] - q[1]);
        if (l > 1e-9) m.face([[q[0], -y, q[1]], [r[0], -y, r[1]], [r[0], y, r[1]], [q[0], y, q[1]]],
            [(out * (r[1] - q[1])) / l, 0, (-out * (r[0] - q[0])) / l]);
    });
    sides(rim, 1);
    if (Rh > 0) sides(hole, -1);
    return centred(m.geometry());
}

export function star(p: Settled): Geometry {
    const n = p.points, R = p.outerRadius, r = Math.min(p.innerRadius, R - THIN), z = p.depth / 2;
    if (!p.centerHeight) return Geometry.Star(n, R, r, p.depth);
    const m = new ShapeMesh();
    const rim = Array.from({ length: 2 * n }, (_, k): V2 => {
        const a = Math.PI / 2 + (k * Math.PI) / n, l = k % 2 ? r : R;
        return [Math.cos(a) * l, Math.sin(a) * l];
    });
    const uv = (q: V2): V2 => [0.5 + q[0] / R / 2, 0.5 + q[1] / R / 2];
    rim.forEach((q, k) => {
        const o = rim[(k + 1) % rim.length], l = Math.hypot(o[0] - q[0], o[1] - q[1]);
        for (const side of [1, -1]) {
            const c: V3 = [0, 0, side * (z + p.centerHeight)], a: V3 = [q[0], q[1], side * z], b: V3 = [o[0], o[1], side * z];
            m.face([c, a, b], side > 0 ? normal(c, a, b) : normal(c, b, a), [[0.5, 0.5], uv(q), uv(o)]);
        }
        m.face([[q[0], q[1], -z], [o[0], o[1], -z], [o[0], o[1], z], [q[0], q[1], z]], [(o[1] - q[1]) / l, (q[0] - o[0]) / l, 0]);
    });
    return centred(m.geometry());
}
