import { polygonArea2x2D, rectOverlapsConvexPolygon2D } from '../core/math';
import { EDGE_CEILING, EDGE_FLOOR, EDGE_WALL } from './types';
import type { CollisionWorld2D, ConvexShape2D, ShapeQuery2D } from './types';

// The 2D world's convex shapes (a Collider 2D's circle, capsule or polygon, a tile's own outline) as a body meets
// them. A body is a feet-anchored box (src/physics2d/collide2d.ts), and a shape is to it what tiles are:
//
// - FLOORS are the edges whose outward normal points up within 50 degrees of straight up. They run unbroken along a
//   convex shape's top. Like a slope tile, a sloped floor is stood on where the MIDDLE of the feet is over it, so a
//   body walks up and down it with its feet's middle on the line. Past the floor's end, a body stands on that end
//   (the lip) as on a ledge's corner; past that, over the shape's steep side only, its feet's corner rests on it.
// - WALLS (steeper edges, and the undersides) stop a body moving sideways. A shape low enough to step onto (its top,
//   or its floor's near end, within a step of the feet) is met from the step's height up, as a box is; any other
//   from the feet up, so a body is never lifted up a steep side a step at a time.
// - CEILINGS are every downward-facing edge: a head moving up stops at the lowest one over the box.

/** An edge is a floor when its outward normal's y is at least this: up within 50 degrees of straight up. */
export const FLOOR_NORMAL_Y = Math.cos(50 * Math.PI / 180);
/** Below this, a normal's component counts as zero: an edge this close to level is flat, to plumb is upright. */
const FLAT = 1e-6;
/** Two edges this close in world units are touching (collide2d's EPS). */
const EPS = 1e-4;

/** An empty shape, ready for {@link setConvexShape2D}. */
export function createConvexShape2D(owner: unknown = null, oneWay = false): ConvexShape2D {
    return {
        verts: [], count: 0, normals: [], kinds: [], minX: 0, minY: 0, maxX: 0, maxY: 0, oneWay,
        floorX0: NaN, floorY0: NaN, floorX1: NaN, floorY1: NaN, stamp: 0, dx: 0, dy: 0, owner,
    };
}

/**
 * Fill `shape` from `count` corners (flat xy pairs, a convex outline in either winding): its corners
 * counter-clockwise, edge normals and kinds, bounds and floor ends. Corners on top of each other are dropped. Writes
 * into the shape's own arrays, so a shape rebuilt every step allocates nothing once grown.
 */
export function setConvexShape2D(shape: ConvexShape2D, pts: ArrayLike<number>, count: number): ConvexShape2D {
    const v = shape.verts;
    const reverse = polygonArea2x2D(pts, count) < 0;
    let n = 0;
    for (let k = 0; k < count; k++) {
        const i = reverse ? count - 1 - k : k;
        const x = pts[i * 2], y = pts[i * 2 + 1];
        if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
        if (n > 0 && Math.abs(x - v[(n - 1) * 2]) < 1e-9 && Math.abs(y - v[(n - 1) * 2 + 1]) < 1e-9) continue;
        v[n * 2] = x; v[n * 2 + 1] = y;
        n++;
    }
    if (n > 1 && Math.abs(v[0] - v[(n - 1) * 2]) < 1e-9 && Math.abs(v[1] - v[(n - 1) * 2 + 1]) < 1e-9) n--;
    v.length = n * 2;
    shape.count = n < 3 ? 0 : n;
    shape.normals.length = shape.count * 2;
    shape.kinds.length = shape.count;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    let fx0 = NaN, fy0 = NaN, fx1 = NaN, fy1 = NaN;
    for (let i = 0; i < shape.count; i++) {
        const j = (i + 1) % shape.count;
        const ax = v[i * 2], ay = v[i * 2 + 1], bx = v[j * 2], by = v[j * 2 + 1];
        if (ax < minX) minX = ax; if (ax > maxX) maxX = ax;
        if (ay < minY) minY = ay; if (ay > maxY) maxY = ay;
        const len = Math.hypot(bx - ax, by - ay) || 1;
        const nx = (by - ay) / len, ny = -(bx - ax) / len;
        shape.normals[i * 2] = nx;
        shape.normals[i * 2 + 1] = ny;
        const kind = ny >= FLOOR_NORMAL_Y ? EDGE_FLOOR : ny <= -FLOOR_NORMAL_Y ? EDGE_CEILING : EDGE_WALL;
        shape.kinds[i] = kind;
        if (kind === EDGE_FLOOR) {
            // A floor edge runs right to left (counter-clockwise along the top): b is its left end, a its right.
            if (!(bx >= fx0)) { fx0 = bx; fy0 = by; }
            if (!(ax <= fx1)) { fx1 = ax; fy1 = ay; }
        }
    }
    if (shape.count === 0) minX = minY = maxX = maxY = NaN;
    shape.minX = minX; shape.minY = minY; shape.maxX = maxX; shape.maxY = maxY;
    shape.floorX0 = fx0; shape.floorY0 = fy0; shape.floorX1 = fx1; shape.floorY1 = fy1;
    return shape;
}

/** Whether the last floor {@link shapeFloor2D} or {@link shapeFloorAtMiddle} found is a sloped edge under the middle. */
export const SHAPE_FLOOR = { sloped: false };

/**
 * The height of `shape`'s floor straight under x (one of its floor edges spans it), or NaN. Sets SHAPE_FLOOR.sloped.
 */
export function shapeFloorAtMiddle(shape: ConvexShape2D, x: number): number {
    SHAPE_FLOOR.sloped = false;
    if (!(x >= shape.floorX0 && x <= shape.floorX1)) return NaN;
    const v = shape.verts, n = shape.count;
    for (let i = 0; i < n; i++) {
        if (shape.kinds[i] !== EDGE_FLOOR) continue;
        const j = (i + 1) % n;
        const ax = v[i * 2], ay = v[i * 2 + 1], bx = v[j * 2], by = v[j * 2 + 1];
        // Floor edges run right to left: b is the left end.
        if (x < bx || x > ax) continue;
        SHAPE_FLOOR.sloped = Math.abs(shape.normals[i * 2]) > FLAT;
        return ax - bx > FLAT ? by + (ay - by) * (x - bx) / (ax - bx) : Math.max(ay, by);
    }
    return NaN;
}

/** The highest point of `shape`'s upward-facing edges over [x0, x1], or -Infinity when none spans any of it. */
function topOver(shape: ConvexShape2D, x0: number, x1: number): number {
    const v = shape.verts, n = shape.count;
    let best = -Infinity;
    for (let i = 0; i < n; i++) {
        if (!(shape.normals[i * 2 + 1] > FLAT)) continue;
        const j = (i + 1) % n;
        best = Math.max(best, segmentExtremeOver(v[i * 2], v[i * 2 + 1], v[j * 2], v[j * 2 + 1], x0, x1, true));
    }
    return best;
}

/** The lowest point of `shape`'s downward-facing edges over [x0, x1], or +Infinity when none spans any of it. */
function bottomOver(shape: ConvexShape2D, x0: number, x1: number): number {
    const v = shape.verts, n = shape.count;
    let best = Infinity;
    for (let i = 0; i < n; i++) {
        if (!(shape.normals[i * 2 + 1] < -FLAT)) continue;
        const j = (i + 1) % n;
        best = Math.min(best, segmentExtremeOver(v[i * 2], v[i * 2 + 1], v[j * 2], v[j * 2 + 1], x0, x1, false));
    }
    return best;
}

/** A non-vertical segment's highest (or lowest) y over [x0, x1]: ±Infinity when it spans none of it. */
function segmentExtremeOver(ax: number, ay: number, bx: number, by: number, x0: number, x1: number, high: boolean): number {
    const lo = Math.max(Math.min(ax, bx), x0), hi = Math.min(Math.max(ax, bx), x1);
    if (lo > hi) return high ? -Infinity : Infinity;
    const run = bx - ax;
    const yAt = (x: number) => Math.abs(run) > FLAT ? ay + (by - ay) * (x - ax) / run : (high ? Math.max(ay, by) : Math.min(ay, by));
    const a = yAt(lo), b = yAt(hi);
    return high ? Math.max(a, b) : Math.min(a, b);
}

/**
 * The floor `shape` gives feet spanning [x0, x1] with their middle at `xm`: its floor under the middle; else the
 * higher of its floor's ends within the span (a ledge's corner); else, over its steep side only, the highest point
 * under the feet. -Infinity when it is not under them. Sets SHAPE_FLOOR.sloped.
 */
export function shapeFloor2D(shape: ConvexShape2D, x0: number, x1: number, xm: number): number {
    if (shape.count === 0 || shape.maxX <= x0 || shape.minX >= x1) { SHAPE_FLOOR.sloped = false; return -Infinity; }
    const middle = shapeFloorAtMiddle(shape, xm);
    if (!Number.isNaN(middle)) return middle;
    let lip = -Infinity;
    if (shape.floorX0 >= x0 && shape.floorX0 <= x1) lip = shape.floorY0;
    if (shape.floorX1 >= x0 && shape.floorX1 <= x1 && shape.floorY1 > lip) lip = shape.floorY1;
    if (lip > -Infinity) return lip;
    return topOver(shape, x0, x1);
}

/** The lowest underside of `shape` over [x0, x1], where a head moving up meets it; +Infinity when it is not over it. */
export function shapeCeiling2D(shape: ConvexShape2D, x0: number, x1: number): number {
    if (shape.count === 0 || shape.maxX <= x0 || shape.minX >= x1) return Infinity;
    return bottomOver(shape, x0, x1);
}

/**
 * Where a box moving sideways (`dir` 1 right, -1 left) from its feet at `feet` up to `top` first meets `shape`'s walls
 * and undersides: the world x of the contact, or NaN when it meets none. Floors are never walls: they are climbed
 * (collide2d's lift). `pad` is the step a body on the ground climbs: a shape whose top, or whose floor's near end, is
 * within it is met from that height up; any other from the feet up.
 */
export function shapeWallContact2D(shape: ConvexShape2D, dir: 1 | -1, feet: number, pad: number, top: number): number {
    if (shape.count === 0) return NaN;
    const nearLip = dir > 0 ? shape.floorY0 : shape.floorY1;
    const step = pad > 0 && (shape.maxY <= feet + pad + EPS || nearLip <= feet + pad + EPS);
    const bottom = feet + (step ? Math.max(EPS, pad) : EPS);
    if (shape.maxY <= bottom || shape.minY >= top) return NaN;
    const v = shape.verts, n = shape.count;
    let contact = dir > 0 ? Infinity : -Infinity;
    for (let i = 0; i < n; i++) {
        if (shape.kinds[i] === EDGE_FLOOR) continue;
        const nx = shape.normals[i * 2];
        // Only the edges facing the way it moves.
        if (dir > 0 ? nx >= -FLAT : nx <= FLAT) continue;
        const j = (i + 1) % n;
        const ax = v[i * 2], ay = v[i * 2 + 1], bx = v[j * 2], by = v[j * 2 + 1];
        if (Math.max(ay, by) < bottom || Math.min(ay, by) > top) continue;
        let xa: number, xb: number;
        if (Math.abs(by - ay) <= FLAT) { xa = ax; xb = bx; }
        else {
            // The part of the edge within the band.
            let t0 = (bottom - ay) / (by - ay), t1 = (top - ay) / (by - ay);
            if (t0 > t1) { const t = t0; t0 = t1; t1 = t; }
            t0 = Math.max(0, t0); t1 = Math.min(1, t1);
            if (t0 > t1) continue;
            xa = ax + (bx - ax) * t0; xb = ax + (bx - ax) * t1;
        }
        contact = dir > 0 ? Math.min(contact, xa, xb) : Math.max(contact, xa, xb);
    }
    return Number.isFinite(contact) ? contact : NaN;
}

/** Whether the box [minX, minY, maxX, maxY] overlaps `shape` (touching does not). */
export function shapeOverlapsRect2D(shape: ConvexShape2D, minX: number, minY: number, maxX: number, maxY: number): boolean {
    if (shape.count === 0 || shape.maxX <= minX || shape.minX >= maxX || shape.maxY <= minY || shape.minY >= maxY) return false;
    return rectOverlapsConvexPolygon2D(shape.verts, shape.count, minX, minY, maxX, maxY);
}

const NO_SHAPES: readonly ConvexShape2D[] = [];

/** The world's shapes that may touch [minX, minY, maxX, maxY]: through its index when it has one, else all of them. */
export function shapesNear(world: CollisionWorld2D, minX: number, minY: number, maxX: number, maxY: number): readonly ConvexShape2D[] {
    const shapes = world.shapes;
    if (!shapes || shapes.length === 0) return NO_SHAPES;
    return world.shapeIndex ? world.shapeIndex.query(minX, minY, maxX, maxY) : shapes;
}

/**
 * A spatial hash of shapes on square cells of {@link ShapeIndex2D.CELL} world units: a query walks the cells a
 * rectangle covers, and lists each shape in them once. Built once per change of the shapes (World2D rebuilds it when a
 * shape moved or the list changed); reuses its lists, so a rebuild of the same level allocates nothing.
 */
export class ShapeIndex2D implements ShapeQuery2D {
    /** Cell size, world units: about a body's size, so a body's queries cover a cell or four. */
    public static readonly CELL = 4;
    /** Past this many cells a query is answered with every shape: walking them is cheaper than the cells. */
    private static readonly MAX_QUERY_CELLS = 64;

    private readonly _cells = new Map<number, ConvexShape2D[]>();
    private readonly _filled: ConvexShape2D[][] = [];
    /** Shapes across more cells than a query walks (a long ground): in every answer, listed in no cell. */
    private readonly _big: ConvexShape2D[] = [];
    private readonly _out: ConvexShape2D[] = [];
    private _all: readonly ConvexShape2D[] = NO_SHAPES;
    private _stamp = 0;

    private static _key(cx: number, cy: number): number {
        const x = Math.max(-32767, Math.min(32767, cx)) + 32768, y = Math.max(-32767, Math.min(32767, cy)) + 32768;
        return y * 65536 + x;
    }

    /** Index `shapes`, forgetting what was indexed before. */
    public build(shapes: readonly ConvexShape2D[]): void {
        for (const list of this._filled) list.length = 0;
        this._filled.length = 0;
        this._big.length = 0;
        this._all = shapes;
        const C = ShapeIndex2D.CELL;
        for (const s of shapes) {
            if (s.count === 0) continue;
            const c0 = Math.floor(s.minX / C), c1 = Math.floor(s.maxX / C);
            const r0 = Math.floor(s.minY / C), r1 = Math.floor(s.maxY / C);
            if ((c1 - c0 + 1) * (r1 - r0 + 1) > ShapeIndex2D.MAX_QUERY_CELLS) { this._big.push(s); continue; }
            for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) {
                const key = ShapeIndex2D._key(c, r);
                let list = this._cells.get(key);
                if (!list) { list = []; this._cells.set(key, list); }
                if (list.length === 0) this._filled.push(list);
                list.push(s);
            }
        }
    }

    public query(minX: number, minY: number, maxX: number, maxY: number): readonly ConvexShape2D[] {
        const C = ShapeIndex2D.CELL;
        const c0 = Math.floor(minX / C), c1 = Math.floor(maxX / C);
        const r0 = Math.floor(minY / C), r1 = Math.floor(maxY / C);
        if (!(c1 >= c0 && r1 >= r0) || (c1 - c0 + 1) * (r1 - r0 + 1) > ShapeIndex2D.MAX_QUERY_CELLS) return this._all;
        const out = this._out;
        out.length = 0;
        const stamp = ++this._stamp;
        for (const s of this._big) { s.stamp = stamp; out.push(s); }
        for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) {
            const list = this._cells.get(ShapeIndex2D._key(c, r));
            if (!list) continue;
            for (const s of list) if (s.stamp !== stamp) { s.stamp = stamp; out.push(s); }
        }
        return out;
    }
}
