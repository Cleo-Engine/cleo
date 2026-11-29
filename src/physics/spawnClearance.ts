import { quat, mat4, vec3 } from "gl-matrix";
import { touch, type QueryShape } from "./overlap";
import {
    clipSegmentToPlanes, closestSegmentSegment, dot3, quatMultiplyTuple, quatRotateTuple, sub3,
} from "../core/math";

// WILL IT FIT: whether a template, made at a spot, would start inside something solid. A Player Spawn asks it
// while it is edited (the editor's scene builds no bodies, so the physics world has nothing to query) and once more
// as it spawns (a parsed scene's bodies are built at the first physics step, which has not run yet). So it reads
// node data, not bodies: the template's colliders from its JSON, the scene's from its Collider nodes and
// landscapes, sized and placed by the same rules the physics uses (Node.attachShapes, navSourceForShape).
//
// Exact for spheres, capsules and boxes (overlap.ts's tests). A cylinder in the scene is tested as its box AND its
// axis, a convex hull as its face planes padded by the query's radius, a plane as its half-space and a landscape
// at the query's foot ring: all conservative near edges, where they can call a near miss a hit. A template's own
// cylinders and hulls stand in as their boxes.
//
// "Standing on the floor" must not count, so the query is the template shrunk a little and lifted a little
// (SPAWN_SKIN), the way CharacterNode's room-to-stand check shrinks its capsule.

type V3 = [number, number, number];
type Q = [number, number, number, number];

/** A solid the query is made of: a capsule (a sphere when its ends meet) or an oriented box. */
export type SolidShape =
    | { kind: 'capsule'; a: V3; b: V3; radius: number }
    | { kind: 'box'; center: V3; half: V3; rotation: Q };

/** One solid of a template, with the collision layer it is on and the layers it collides with. */
export interface SpawnPart { shape: SolidShape; layer: number; mask: number }

/**
 * A template's solids in its ROOT's frame (the root's position and rotation taken out, its scale kept, since an
 * instantiate replaces the first two and keeps the third), and their extent around the root's vertical axis.
 */
export interface SpawnFootprint {
    parts: SpawnPart[];
    /** The farthest any solid reaches from the root's vertical axis, metres. */
    radius: number;
    /** The lowest and highest any solid reaches, metres above the root. */
    bottom: number;
    top: number;
}

/** A solid of the scene, in world space. */
export type ObstacleShape =
    | SolidShape
    | { kind: 'cylinder'; a: V3; b: V3; radius: number; center: V3; half: V3; rotation: Q }
    | { kind: 'plane'; point: V3; normal: V3 }
    | { kind: 'convex'; planes: [number, number, number, number][]; vertices: V3[] };

/** One Collider of the scene. `reach` bounds its shapes around `center` (Infinity for a plane). */
export interface SpawnObstacle {
    id: string;
    name: string;
    layer: number;
    mask: number;
    shapes: ObstacleShape[];
    center: V3;
    reach: number;
}

/** A landscape: where it is, and its height there, world space. */
export interface SpawnHeightfield {
    name: string;
    contains(x: number, z: number): boolean;
    heightAt(x: number, z: number): number;
}

/** What a spawn has to fit among. */
export interface SpawnWorld { obstacles: SpawnObstacle[]; heightfields: SpawnHeightfield[] }

/** Where a spawn makes its template: a world position and a turn about world up, degrees. */
export interface SpawnPose { position: ArrayLike<number>; yawDeg: number }

export interface SpawnClearance {
    clear: boolean;
    /** The name of what it would overlap (a Collider, or a landscape), when not clear. */
    blockedBy: string | null;
    /** That Collider's node id; null for a landscape. */
    blockedById: string | null;
}

/** How much smaller, and how much higher, the query is than the template: what lets it stand on a floor. */
export const SPAWN_SKIN = { radiusScale: 0.9, boxInset: 0.02, lift: 0.05 } as const;

/** The layer a landscape is on (Default) for the layer test. */
const TERRAIN_LAYER = 1;

// ---------------------------------------------------------------------------------------------------------------
// Collider shapes, placed.

interface ShapeLike {
    type?: string; offset?: ArrayLike<number>; rotation?: ArrayLike<number>;
    width?: number; height?: number; depth?: number; radius?: number;
    vertices?: ArrayLike<ArrayLike<number>>; faces?: ArrayLike<ArrayLike<number>>;
}

const num = (v: unknown, fallback: number) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);
const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scale3 = (a: V3, k: number): V3 => [a[0] * k, a[1] * k, a[2] * k];

/**
 * A Collider's shapes in world space, from its rigid world pose and its world scale, as Node.attachShapes builds
 * them: an offset is scaled per axis and then rotated, a box's sides scale per axis, a sphere by the largest axis,
 * a capsule's and a cylinder's radius by the larger horizontal one and their height by Y (a capsule's `height` is
 * tip to tip), and a hull's vertices per axis.
 */
export function placeColliderShapes(shapes: readonly ShapeLike[], position: ArrayLike<number>, rotation: ArrayLike<number>,
                                    scale: ArrayLike<number>): ObstacleShape[] {
    const sx = Math.abs(scale[0] ?? 1), sy = Math.abs(scale[1] ?? 1), sz = Math.abs(scale[2] ?? 1);
    const R: Q = [rotation[0], rotation[1], rotation[2], rotation[3]];
    const P: V3 = [position[0], position[1], position[2]];
    const out: ObstacleShape[] = [];
    for (const s of shapes) {
        if (!s || typeof s !== 'object') continue;
        const o = s.offset ?? [0, 0, 0], r = s.rotation ?? [0, 0, 0];
        const center = add(P, quatRotateTuple(R, [num(o[0], 0) * sx, num(o[1], 0) * sy, num(o[2], 0) * sz]));
        const local = quat.fromEuler(quat.create(), num(r[0], 0), num(r[1], 0), num(r[2], 0));
        const q = quatMultiplyTuple(R, local as unknown as number[]) as Q;
        const radial = Math.max(sx, sz);
        switch (s.type) {
            case 'box':
                out.push({ kind: 'box', center, rotation: q,
                    half: [num(s.width, 1) * sx / 2, num(s.height, 1) * sy / 2, num(s.depth, 1) * sz / 2] });
                break;
            case 'sphere':
                out.push({ kind: 'capsule', a: center, b: center, radius: num(s.radius, 0.5) * Math.max(sx, sy, sz) });
                break;
            case 'capsule': {
                const radius = num(s.radius, 0.5) * radial;
                const core = Math.max(0, num(s.height, 2) * sy - 2 * radius) / 2;
                const axis = quatRotateTuple(q, [0, core, 0]);
                out.push({ kind: 'capsule', a: sub3(center, axis), b: add(center, axis), radius });
                break;
            }
            case 'cylinder': {
                const radius = num(s.radius, 0.5) * radial, halfHeight = num(s.height, 1) * sy / 2;
                const axis = quatRotateTuple(q, [0, halfHeight, 0]);
                out.push({ kind: 'cylinder', a: sub3(center, axis), b: add(center, axis), radius, center, half: [radius, halfHeight, radius], rotation: q });
                break;
            }
            case 'plane':
                // The half-space below the shape's local +Y, as the physics builds a plane (pal/jolt PlaneShape).
                out.push({ kind: 'plane', point: center, normal: quatRotateTuple(q, [0, 1, 0]) });
                break;
            case 'convex': {
                const hull = convexInWorld(s, center, q, [sx, sy, sz]);
                if (hull) out.push(hull);
                break;
            }
        }
    }
    return out;
}

function convexInWorld(s: ShapeLike, center: V3, q: Q, scale: V3): ObstacleShape | null {
    const verts = s.vertices, faces = s.faces;
    if (!verts || !faces || verts.length < 4) return null;
    const vertices: V3[] = [];
    for (let i = 0; i < verts.length; i++) {
        const v = verts[i];
        vertices.push(add(center, quatRotateTuple(q, [num(v[0], 0) * scale[0], num(v[1], 0) * scale[1], num(v[2], 0) * scale[2]])));
    }
    const centroid = vertices.reduce<V3>((c, v) => add(c, v), [0, 0, 0]).map(x => x / vertices.length) as V3;
    const planes: [number, number, number, number][] = [];
    for (let f = 0; f < faces.length; f++) {
        const face = faces[f];
        if (!face || face.length < 3) continue;
        // Newell's normal: robust for any planar polygon, whatever its winding.
        let nx = 0, ny = 0, nz = 0;
        for (let i = 0; i < face.length; i++) {
            const p = vertices[face[i]], n = vertices[face[(i + 1) % face.length]];
            if (!p || !n) { nx = ny = nz = 0; break; }
            nx += (p[1] - n[1]) * (p[2] + n[2]);
            ny += (p[2] - n[2]) * (p[0] + n[0]);
            nz += (p[0] - n[0]) * (p[1] + n[1]);
        }
        const len = Math.hypot(nx, ny, nz);
        if (len < 1e-9) continue;
        let n: V3 = [nx / len, ny / len, nz / len];
        let d = dot3(n, vertices[face[0]]);
        if (dot3(n, centroid) > d) { n = scale3(n, -1); d = -d; }
        planes.push([n[0], n[1], n[2], d]);
    }
    return planes.length >= 4 ? { kind: 'convex', planes, vertices } : null;
}

/** A shape's centre and a radius around it, for the cheap reject. */
function boundOf(s: ObstacleShape): { c: V3; r: number } {
    switch (s.kind) {
        case 'capsule':
        case 'cylinder': {
            const c = scale3(add(s.a, s.b), 0.5);
            return { c, r: Math.hypot(...sub3(s.b, s.a)) / 2 + s.radius + (s.kind === 'cylinder' ? s.radius * 0.5 : 0) };
        }
        case 'box': return { c: s.center, r: Math.hypot(...s.half) };
        case 'plane': return { c: s.point, r: Infinity };
        case 'convex': {
            const c = scale3(s.vertices.reduce<V3>((sum, v) => add(sum, v), [0, 0, 0]), 1 / s.vertices.length);
            return { c, r: Math.sqrt(Math.max(...s.vertices.map(v => { const d = sub3(v, c); return dot3(d, d); }))) };
        }
    }
}

/** One Collider of the scene as an obstacle (see {@link placeColliderShapes}). */
export function colliderObstacle(id: string, name: string, layer: number, mask: number, shapes: readonly ShapeLike[],
                                 position: ArrayLike<number>, rotation: ArrayLike<number>, scale: ArrayLike<number>): SpawnObstacle | null {
    const placed = placeColliderShapes(shapes, position, rotation, scale);
    if (placed.length === 0) return null;
    const bounds = placed.map(boundOf);
    const finite = bounds.filter(b => Number.isFinite(b.r));
    const center: V3 = finite.length
        ? scale3(finite.reduce<V3>((s, b) => add(s, b.c), [0, 0, 0]), 1 / finite.length)
        : [position[0], position[1], position[2]];
    let reach = 0;
    for (const b of bounds) reach = Math.max(reach, Number.isFinite(b.r) ? Math.hypot(...sub3(b.c, center)) + b.r : Infinity);
    return { id, name, layer, mask, shapes: placed, center, reach };
}

// ---------------------------------------------------------------------------------------------------------------
// A template's footprint, from its JSON.

const footprints = new WeakMap<object, SpawnFootprint | null>();

/** A node JSON's local matrix: position, then rotation (a saved quaternion, else Euler degrees), then scale. */
function localMatrix(n: any, root: boolean): mat4 {
    const m = mat4.create();
    const s = Array.isArray(n.scale) && n.scale.length >= 3 ? n.scale : [1, 1, 1];
    const scale: [number, number, number] = [num(s[0], 1), num(s[1], 1), num(s[2], 1)];
    // An instantiate replaces the root's position and rotation with the spawn's: only its scale stays.
    if (root) return mat4.fromScaling(m, scale);
    const p = Array.isArray(n.position) ? n.position : [0, 0, 0];
    let q: quat;
    if (Array.isArray(n.quaternion) && n.quaternion.length === 4) q = quat.fromValues(n.quaternion[0], n.quaternion[1], n.quaternion[2], n.quaternion[3]);
    else {
        const r = Array.isArray(n.rotation) ? n.rotation : [0, 0, 0];
        q = quat.fromEuler(quat.create(), num(r[0], 0), num(r[1], 0), num(r[2], 0));
    }
    return mat4.fromRotationTranslationScale(m, q, [num(p[0], 0), num(p[1], 0), num(p[2], 0)], scale);
}

/** A solid stand-in for an obstacle shape a template may hold: its box, for a cylinder and a hull. */
function asSolid(s: ObstacleShape): SolidShape | null {
    if (s.kind === 'capsule' || s.kind === 'box') return s;
    if (s.kind === 'cylinder') return { kind: 'box', center: s.center, half: s.half, rotation: s.rotation };
    if (s.kind === 'convex') {
        const min: V3 = [Infinity, Infinity, Infinity], max: V3 = [-Infinity, -Infinity, -Infinity];
        for (const v of s.vertices) for (let i = 0; i < 3; i++) { min[i] = Math.min(min[i], v[i]); max[i] = Math.max(max[i], v[i]); }
        return { kind: 'box', center: scale3(add(min, max), 0.5), half: scale3(sub3(max, min), 0.5), rotation: [0, 0, 0, 1] };
    }
    return null;   // a plane: a template's floor is not part of what it brings
}

/**
 * The solids a template is made of, from its node JSON: every Collider's shapes (a Trigger is a sensor, and a
 * collider with Simulate physics off is a ghost to the solver, so neither counts), skipping subtrees that start
 * dormant. Null when it has none. Cached per JSON object, so pass the same object while it is unchanged.
 */
export function templateFootprint(templateNode: unknown): SpawnFootprint | null {
    if (!templateNode || typeof templateNode !== 'object') return null;
    if (footprints.has(templateNode)) return footprints.get(templateNode)!;
    const parts: SpawnPart[] = [];
    const visit = (n: any, parent: mat4, root: boolean): void => {
        if (!n || typeof n !== 'object') return;
        if (!root && n.spawnOnStart === false) return;
        const world = mat4.multiply(mat4.create(), parent, localMatrix(n, root));
        const c = n.type === 'collider' ? n.collider : null;
        if (c && typeof c === 'object' && c.simulatePhysics !== false && Array.isArray(c.shapes)) {
            const position = mat4.getTranslation(vec3.create(), world);
            const scaling = mat4.getScaling(vec3.create(), world);
            const rotation = mat4.getRotation(quat.create(), world);
            const layer = Math.trunc(num(c.layer, 1)), mask = Math.trunc(num(c.mask, -1));
            for (const s of placeColliderShapes(c.shapes, position, rotation, scaling)) {
                const solid = asSolid(s);
                if (solid) parts.push({ shape: solid, layer, mask });
            }
        }
        if (Array.isArray(n.children)) for (const child of n.children) visit(child, world, false);
    };
    visit(templateNode, mat4.create(), true);
    let result: SpawnFootprint | null = null;
    if (parts.length) {
        let radius = 0, bottom = Infinity, top = -Infinity;
        for (const { shape } of parts) {
            for (const p of extremePoints(shape)) {
                radius = Math.max(radius, Math.hypot(p.point[0], p.point[2]) + p.pad);
                bottom = Math.min(bottom, p.point[1] - p.pad);
                top = Math.max(top, p.point[1] + p.pad);
            }
        }
        result = { parts, radius, bottom, top };
    }
    footprints.set(templateNode, result);
    return result;
}

/** Points that bound a solid, each with the radius around it (a capsule's ends; a box's corners). */
function extremePoints(s: SolidShape): { point: V3; pad: number }[] {
    if (s.kind === 'capsule') return [{ point: s.a, pad: s.radius }, { point: s.b, pad: s.radius }];
    return boxCorners(s).map(point => ({ point, pad: 0 }));
}

function boxCorners(s: { center: V3; half: V3; rotation: Q }): V3[] {
    const out: V3[] = [];
    for (const x of [-1, 1]) for (const y of [-1, 1]) for (const z of [-1, 1])
        out.push(add(s.center, quatRotateTuple(s.rotation, [x * s.half[0], y * s.half[1], z * s.half[2]])));
    return out;
}

// ---------------------------------------------------------------------------------------------------------------
// The test.

/** The footprint's solids at `pose`, shrunk and lifted by {@link SPAWN_SKIN}: what is tested. */
export function placeFootprint(fp: SpawnFootprint, pose: SpawnPose): SpawnPart[] {
    const half = (pose.yawDeg * Math.PI) / 360;
    const yaw: Q = [0, Math.sin(half), 0, Math.cos(half)];
    const at: V3 = [num(pose.position[0], 0), num(pose.position[1], 0) + SPAWN_SKIN.lift, num(pose.position[2], 0)];
    const place = (p: V3): V3 => add(at, quatRotateTuple(yaw, p));
    return fp.parts.map(({ shape, layer, mask }) => {
        if (shape.kind === 'capsule') {
            return { layer, mask, shape: { kind: 'capsule', a: place(shape.a), b: place(shape.b), radius: shape.radius * SPAWN_SKIN.radiusScale } };
        }
        const inset = (h: number) => Math.max(0.01, h - SPAWN_SKIN.boxInset);
        return { layer, mask, shape: {
            kind: 'box', center: place(shape.center), rotation: quatMultiplyTuple(yaw, shape.rotation) as Q,
            half: [inset(shape.half[0]), inset(shape.half[1]), inset(shape.half[2])],
        } };
    });
}

const collides = (a: { layer: number; mask: number }, b: { layer: number; mask: number }) => (a.mask & b.layer) !== 0 && (b.mask & a.layer) !== 0;

function solidBound(s: SolidShape): { c: V3; r: number } {
    return boundOf(s);
}

/** Whether a query solid overlaps an obstacle's shape. */
export function solidHits(q: SolidShape, o: ObstacleShape): boolean {
    switch (o.kind) {
        case 'capsule':
        case 'box':
            return touch(q as QueryShape, o as QueryShape) !== null;
        case 'cylinder': {
            // Inside its box AND within its radius of its axis: exact for a capsule a little way off either face.
            if (touch(q as QueryShape, { kind: 'box', center: o.center, half: o.half, rotation: o.rotation }) === null) return false;
            if (q.kind !== 'capsule') return true;
            const { dist2 } = closestSegmentSegment(q.a, q.b, o.a, o.b);
            const r = q.radius + o.radius;
            return dist2 <= r * r;
        }
        case 'plane': {
            const depth = (p: V3) => dot3(o.normal, sub3(p, o.point));
            if (q.kind === 'capsule') return Math.min(depth(q.a), depth(q.b)) - q.radius < 0;
            return Math.min(...boxCorners(q).map(depth)) < 0;
        }
        case 'convex': {
            if (q.kind === 'capsule') return clipSegmentToPlanes(q.a, q.b, o.planes, q.radius) !== null;
            // The box against the hull's face planes, then the hull against the box's axes.
            for (const [nx, ny, nz, d] of o.planes) {
                const n: V3 = [nx, ny, nz];
                let reach = 0;
                for (let i = 0; i < 3; i++) {
                    const axis = quatRotateTuple(q.rotation, i === 0 ? [1, 0, 0] : i === 1 ? [0, 1, 0] : [0, 0, 1]);
                    reach += q.half[i] * Math.abs(dot3(n, axis));
                }
                if (dot3(n, q.center) - reach > d) return false;
            }
            for (let i = 0; i < 3; i++) {
                const axis = quatRotateTuple(q.rotation, i === 0 ? [1, 0, 0] : i === 1 ? [0, 1, 0] : [0, 0, 1]);
                const c = dot3(axis, q.center);
                let lo = Infinity, hi = -Infinity;
                for (const v of o.vertices) { const p = dot3(axis, v); lo = Math.min(lo, p); hi = Math.max(hi, p); }
                if (hi < c - q.half[i] || lo > c + q.half[i]) return false;
            }
            return true;
        }
    }
}

/** Whether a query solid dips below a landscape: its foot ring (a capsule) or its corners (a box). */
export function solidUnderGround(q: SolidShape, ground: SpawnHeightfield): boolean {
    const below = (x: number, z: number, y: number) => ground.contains(x, z) && ground.heightAt(x, z) > y;
    if (q.kind === 'box') {
        const corners = boxCorners(q);
        const low = Math.min(...corners.map(c => c[1]));
        return corners.some(c => below(c[0], c[2], c[1])) || below(q.center[0], q.center[2], low);
    }
    const foot = q.a[1] <= q.b[1] ? q.a : q.b;
    if (below(foot[0], foot[2], foot[1] - q.radius)) return true;
    const ring = q.radius * 0.9, drop = q.radius * Math.sqrt(1 - 0.81);
    for (let i = 0; i < 8; i++) {
        const t = (i / 8) * Math.PI * 2;
        if (below(foot[0] + Math.cos(t) * ring, foot[2] + Math.sin(t) * ring, foot[1] - drop)) return true;
    }
    return false;
}

/**
 * Whether the template `fp` would fit at `pose` among `world`'s solids. The first thing it would overlap names
 * the answer.
 */
export function spawnClearance(fp: SpawnFootprint, pose: SpawnPose, world: SpawnWorld): SpawnClearance {
    const placed = placeFootprint(fp, pose);
    for (const part of placed) {
        const qb = solidBound(part.shape);
        for (const o of world.obstacles) {
            if (!collides(part, o)) continue;
            if (Number.isFinite(o.reach)) {
                const d = Math.hypot(...sub3(qb.c, o.center));
                if (d > qb.r + o.reach) continue;
            }
            for (const s of o.shapes) if (solidHits(part.shape, s)) return { clear: false, blockedBy: o.name, blockedById: o.id };
        }
        if (!collides(part, { layer: TERRAIN_LAYER, mask: -1 })) continue;
        for (const g of world.heightfields)
            if (solidUnderGround(part.shape, g)) return { clear: false, blockedBy: g.name, blockedById: null };
    }
    return { clear: true, blockedBy: null, blockedById: null };
}
