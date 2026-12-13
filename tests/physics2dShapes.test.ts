import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import './helpers/features';
import { CleoEngine } from '../src/core/engine';
import { Scene } from '../src/core/scene/scene';
import { CharacterBody2DNode } from '../src/core/scene/nodes/characterBody2DNode';
import { Body2DNode } from '../src/core/scene/nodes/body2DNode';
import { TilemapNode } from '../src/core/scene/nodes/tilemapNode';
import { Tilemap } from '../src/graphics/tilemap/tilemap';
import { Tileset } from '../src/graphics/tilemap/tileset';
import {
    capsulePolygon2D, pointInConvexPolygon2D, polygonArea2x2D, rayEntersConvexPolygon2D, rectOverlapsConvexPolygon2D,
} from '../src/core/math';
import { createMoveResult, moveAndSlide, overlapsSolid, raycast2D } from '../src/physics2d/collide2d';
import type { Body2DShape, MoveOptions } from '../src/physics2d/collide2d';
import {
    FLOOR_NORMAL_Y, ShapeIndex2D, createConvexShape2D, setConvexShape2D, shapeFloor2D, shapesNear,
} from '../src/physics2d/shape2d';
import { EDGE_CEILING, EDGE_FLOOR, EDGE_WALL, TILE_NONE, TILE_SHAPE, TILE_SOLID } from '../src/physics2d/types';
import type { CollisionWorld2D, ConvexShape2D, Grid2D } from '../src/physics2d/types';

// Convex shapes in the 2D world: a Collider 2D's circle, capsule or polygon, and a tile's own outline. A body (a
// feet-anchored box) stands on their floors by the middle of its feet as on a slope, is stopped by their walls and
// undersides, and steps over those low enough. The plain tiles and boxes are tests/physics2d.test.ts.

const opts = (o: Partial<MoveOptions> = {}): MoveOptions => ({ dropThrough: false, stepUp: 0.5, snapDown: 0.5, grounded: false, ...o });
const body = (x: number, y: number): Body2DShape => ({ x, y, halfWidth: 0.4, height: 1.8 });

/** A shape from corners. */
function shape(pts: number[], oneWay = false): ConvexShape2D {
    return setConvexShape2D(createConvexShape2D('shape', oneWay), pts, pts.length / 2);
}
const circle = (cx: number, cy: number, r: number) => shape(capsulePolygon2D(cx, cy, r, r));

/** A flat floor of solid cells, its top at y = 0, from x = -50 to 50. */
const FLOOR: Grid2D = {
    originX: 0, originY: 0, cellWidth: 1, cellHeight: 1,
    sample: (col, row) => (row === 0 && col >= -50 && col < 50 ? TILE_SOLID : TILE_NONE),
};
const worldOf = (...shapes: ConvexShape2D[]): CollisionWorld2D => ({ grids: [FLOOR], boxes: [], shapes });

/** Drive a body along x at `speed` a step, under a little gravity, as a controller does; returns its path. */
function walk(world: CollisionWorld2D, start: Body2DShape, speed: number, steps: number) {
    let b = start, grounded = true;
    let r = createMoveResult();
    const path: { x: number, y: number, grounded: boolean, hitRight: boolean, hitLeft: boolean }[] = [];
    for (let i = 0; i < steps; i++) {
        r = moveAndSlide(world, b, speed, -0.01, opts({ grounded }), r);
        b = { ...b, x: r.x, y: r.y };
        grounded = r.grounded;
        path.push({ x: r.x, y: r.y, grounded, hitRight: r.hitRight, hitLeft: r.hitLeft });
    }
    return path;
}

describe('2D polygon maths', () => {
    it('makes a circle a 12-gon with a flat top, and a capsule of the same corners pulled apart', () => {
        const c = capsulePolygon2D(0, 0, 1, 1);
        expect(c.length).toBe(24);
        for (let i = 0; i < 12; i++) expect(Math.hypot(c[i * 2], c[i * 2 + 1])).toBeCloseTo(1, 9);
        const ys = Array.from({ length: 12 }, (_, i) => c[i * 2 + 1]);
        const top = Math.max(...ys);
        expect(ys.filter(y => Math.abs(y - top) < 1e-9)).toHaveLength(2);
        expect(polygonArea2x2D(c, 12)).toBeGreaterThan(0);
        const cap = capsulePolygon2D(0, 0, 0.5, 2);
        const capYs = Array.from({ length: 12 }, (_, i) => cap[i * 2 + 1]);
        const capXs = Array.from({ length: 12 }, (_, i) => cap[i * 2]);
        expect(Math.max(...capYs)).toBeCloseTo(2 - 0.5 + 0.5 * Math.sin(75 * Math.PI / 180), 9);
        // Its flat sides, as a circle's: the 12-gon lies within the round, never more than 3.4% of the radius in.
        expect(Math.max(...capXs)).toBeCloseTo(0.5 * Math.cos(15 * Math.PI / 180), 9);
    });

    it('tests points and rectangles against a convex polygon, touching not counting', () => {
        const tri = [0, 0, 2, 0, 0, 2];
        expect(pointInConvexPolygon2D(tri, 3, 0.5, 0.5)).toBe(true);
        expect(pointInConvexPolygon2D(tri, 3, 1.5, 1.5)).toBe(false);
        expect(rectOverlapsConvexPolygon2D(tri, 3, 0.2, 0.2, 0.4, 0.4)).toBe(true);
        // Inside the triangle's bounds, past its long side.
        expect(rectOverlapsConvexPolygon2D(tri, 3, 1.2, 1.2, 1.9, 1.9)).toBe(false);
        // Touching its bottom edge from below.
        expect(rectOverlapsConvexPolygon2D(tri, 3, 0.5, -1, 1, 0)).toBe(false);
    });

    it('finds where a ray enters a convex polygon, and by which edge', () => {
        const square = [0, 0, 1, 0, 1, 1, 0, 1];
        const out: [number, number] = [0, 0];
        expect(rayEntersConvexPolygon2D(square, 4, -2, 0.5, 1, 0, 10, out)).toBe(true);
        expect(out[0]).toBeCloseTo(2, 9);
        expect(out[1]).toBe(3);   // the left edge, from corner 3 (0, 1) to corner 0
        expect(rayEntersConvexPolygon2D(square, 4, -2, 0.5, 1, 0, 1.5, out)).toBe(false);
        expect(rayEntersConvexPolygon2D(square, 4, 0.5, 0.5, 1, 0, 10, out)).toBe(true);
        expect(out).toEqual([0, -1]);
        expect(rayEntersConvexPolygon2D(square, 4, -2, 2, 1, 0, 10, out)).toBe(false);
    });
});

describe('ConvexShape2D', () => {
    it('winds counter-clockwise and sorts its edges into floors, walls and ceilings', () => {
        // A ramp given clockwise: rising to the right at 30 degrees, a wall at its high end.
        const ramp = shape([0, 0, 2, 2 * Math.tan(Math.PI / 6), 2, 0]);
        expect(ramp.count).toBe(3);
        expect(polygonArea2x2D(ramp.verts, 3)).toBeGreaterThan(0);
        expect([...ramp.kinds].sort()).toEqual([EDGE_FLOOR, EDGE_WALL, EDGE_CEILING].sort());
        expect(ramp.floorX0).toBeCloseTo(0, 9);
        expect(ramp.floorX1).toBeCloseTo(2, 9);
        // A 60 degree ramp is a wall.
        const steep = shape([0, 0, 1, 0, 1, Math.tan(Math.PI / 3)]);
        expect(steep.kinds.includes(EDGE_FLOOR)).toBe(false);
        expect(Number.isNaN(steep.floorX0)).toBe(true);
        expect(FLOOR_NORMAL_Y).toBeCloseTo(Math.cos(50 * Math.PI / 180), 12);
    });

    it("gives a circle's top three edges as its floor", () => {
        const c = circle(0, 0, 1);
        expect(c.kinds.filter(k => k === EDGE_FLOOR)).toHaveLength(3);
        expect(c.floorX0).toBeCloseTo(-Math.SQRT1_2, 9);
        expect(c.floorX1).toBeCloseTo(Math.SQRT1_2, 9);
    });

    it('stands feet on the floor under their middle, then on its end, then on its steep side', () => {
        const c = circle(0, 0, 1);
        const top = Math.sin(75 * Math.PI / 180);
        // Middle on the flat top.
        expect(shapeFloor2D(c, -0.4, 0.4, 0)).toBeCloseTo(top, 9);
        // Middle past the floor's right end (x = 0.707), the end within the feet: stood on as a ledge's corner.
        expect(shapeFloor2D(c, 0.4, 1.2, 0.8)).toBeCloseTo(Math.SQRT1_2, 9);
        // Past that, over the steep side only: the inner corner of the feet rests on it.
        const f = shapeFloor2D(c, 0.85, 1.65, 1.25);
        expect(f).toBeLessThan(Math.SQRT1_2);
        expect(f).toBeGreaterThan(0);
        // Beside it: nothing.
        expect(shapeFloor2D(c, 1.1, 1.9, 1.5)).toBe(-Infinity);
    });
});

describe('moveAndSlide against shapes', () => {
    it('lands a falling body on a circle and stands it on its top', () => {
        const w = worldOf(circle(0, 3, 1));
        const r = moveAndSlide(w, body(0, 8), 0, -10, opts());
        expect(r.y).toBeCloseTo(3 + Math.sin(75 * Math.PI / 180), 9);
        expect(r.grounded).toBe(true);
        expect(r.groundBox?.owner).toBe('shape');
    });

    it('catches a body falling past a circle on its top or its side, never letting it sink in', () => {
        const c = circle(0, 3, 1);
        const w = worldOf(c);
        for (const x of [0.75, 0.9, 1.1, 1.3]) {
            const r = moveAndSlide(w, body(x, 8), 0, -10, opts());
            expect(r.grounded, `x ${x}`).toBe(true);
            expect(r.y, `x ${x}`).toBeGreaterThan(3);
        }
        // Past the floor's end, on the steep side: its corner rests on the surface, and nothing of it is inside.
        const r = moveAndSlide(w, body(1.3, 8), 0, -10, opts());
        expect(overlapsSolid(w, r.x - 0.4 + 1e-3, r.y + 1e-3, r.x + 0.4 - 1e-3, r.y + 1.8)).toBe(false);
    });

    it('walks up a polygon ramp by the middle of its feet, and on along its top', () => {
        // Rising 1 in 2 from x = 2 to 6, then flat to 9.
        const ramp = shape([2, 0, 9, 0, 9, 2, 6, 2]);
        const path = walk(worldOf(ramp), body(0, 0), 0.05, 170);
        for (const p of path) expect(p.grounded).toBe(true);
        expect(path.some(p => p.hitRight)).toBe(false);
        // Halfway up, the middle of the feet is on the line.
        const mid = path.find(p => p.x >= 4)!;
        expect(mid.y).toBeCloseTo((mid.x - 2) / 2, 1);
        expect(path[path.length - 1].y).toBeCloseTo(2, 6);
    });

    it('is stopped at the foot of a steep side, never lifted up it a step at a time', () => {
        // A 60 degree face from (3, 0) up to (4, 1.73).
        const rock = shape([3, 0, 6, 0, 6, 1.732, 4, 1.732]);
        const path = walk(worldOf(rock), body(0, 0), 0.05, 120);
        const end = path[path.length - 1];
        expect(end.y).toBeCloseTo(0, 6);
        expect(end.x + 0.4).toBeCloseTo(3, 3);
        expect(path.some(p => p.hitRight)).toBe(true);
    });

    it('steps over a pebble lower than its step, and stops at a stone taller than it', () => {
        const pebble = circle(3, 0.2, 0.2);
        const over = walk(worldOf(pebble), body(0, 0), 0.05, 140);
        expect(over[over.length - 1].x).toBeGreaterThan(5);
        expect(over.some(p => p.hitRight)).toBe(false);
        const stone = circle(3, 0.6, 0.6);
        const stopped = walk(worldOf(stone), body(0, 0), 0.05, 140);
        expect(stopped[stopped.length - 1].x).toBeLessThan(3);
        expect(stopped.some(p => p.hitRight)).toBe(true);
    });

    it("stops a head at a shape's underside", () => {
        const c = circle(0, 4, 0.5);
        const r = moveAndSlide(worldOf(c), body(0, 0), 0, 5, opts());
        expect(r.hitCeiling).toBe(true);
        expect(r.y + 1.8).toBeCloseTo(4 - 0.5 * Math.sin(75 * Math.PI / 180), 6);
    });

    it('lands on a one-way shape from above and passes it from below and the sides', () => {
        const ledge = shape([-2, 2, 2, 2, 2, 2.5, -2, 2.5], true);
        const w = worldOf(ledge);
        expect(moveAndSlide(w, body(0, 4), 0, -3, opts()).y).toBeCloseTo(2.5, 9);
        expect(moveAndSlide(w, body(0, 0), 0, 1.5, opts()).hitCeiling).toBe(false);
        expect(moveAndSlide(w, body(-4, 1.5), 5, 0, opts()).hitRight).toBe(false);
        expect(moveAndSlide(w, body(0, 2.5), 0, -1, opts({ dropThrough: true })).y).toBeCloseTo(1.5, 9);
    });

    it('meets shapes through a spatial index exactly as by walking them all', () => {
        let seed = 7;
        const rand = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
        const shapes: ConvexShape2D[] = [];
        for (let i = 0; i < 300; i++) shapes.push(circle(rand() * 200 - 100, rand() * 40, 0.3 + rand() * 1.5));
        const index = new ShapeIndex2D();
        index.build(shapes);
        const plain: CollisionWorld2D = { grids: [FLOOR], boxes: [], shapes };
        const hashed: CollisionWorld2D = { grids: [FLOOR], boxes: [], shapes, shapeIndex: index };
        for (let i = 0; i < 200; i++) {
            const b = body(rand() * 200 - 100, rand() * 40);
            const dx = rand() * 4 - 2, dy = rand() * 4 - 2;
            const a = moveAndSlide(plain, b, dx, dy, opts()), c = moveAndSlide(hashed, b, dx, dy, opts());
            expect([c.x, c.y, c.grounded, c.hitLeft, c.hitRight, c.hitCeiling]).toEqual([a.x, a.y, a.grounded, a.hitLeft, a.hitRight, a.hitCeiling]);
        }
        // A query far from everything finds nothing, and one over a shape finds it.
        expect(shapesNear(hashed, 1000, 1000, 1001, 1001)).toHaveLength(0);
        const s = shapes[0];
        expect(shapesNear(hashed, s.minX, s.minY, s.maxX, s.maxY)).toContain(s);
    });
});

describe('raycast2D and overlapsSolid against shapes', () => {
    it('hits a circle exactly, with its face as the normal', () => {
        const c = circle(5, 1, 1);
        const hit = raycast2D(worldOf(c), 0, 1, 1, 0, 20)!;
        expect(hit.owner).toBe('shape');
        // The 12-gon's flat side, cos 15 degrees out from the centre.
        expect(hit.x).toBeCloseTo(5 - Math.cos(15 * Math.PI / 180), 9);
        expect(hit.normal[0]).toBeCloseTo(-1, 9);
        expect(raycast2D(worldOf(c), 0, 1, 1, 0, 3)).toBeNull();
        // The floor is nearer than the circle along a ray down and across.
        const down = raycast2D(worldOf(c), 0, 1, 1, -1, 20)!;
        expect(down.owner).toBeNull();
        expect(down.y).toBeCloseTo(0, 2);
    });

    it('overlaps a polygon only where it is', () => {
        const tri = shape([0, 1, 2, 1, 0, 3]);
        const w = worldOf(tri);
        expect(overlapsSolid(w, 0.2, 1.2, 0.4, 1.4)).toBe(true);
        expect(overlapsSolid(w, 1.4, 2.4, 1.9, 2.9)).toBe(false);
    });
});

let authoring = false;
beforeEach(() => { authoring = CleoEngine.authoringMode; CleoEngine.authoringMode = false; });
afterEach(() => { CleoEngine.authoringMode = authoring; });

/** A scene with a floor of solid tiles (its top at y = 0, x from -20 to 20) and a player body driven directly. */
function level(extra?: (scene: Scene, map: Tilemap) => void) {
    const scene = new Scene();
    scene.dimension = '2D';
    const ts = new Tileset({ id: 'ts', textureId: 'ts.png', imageWidth: 64, imageHeight: 16, tileWidth: 16, tileHeight: 16, columns: 4, rows: 1 });
    ts.setMeta(0, { solid: true });
    ts.setMeta(1, { solid: true, shape: [0, 0, 1, 0, 1, 0.5, 0, 0.5] });   // a half block
    ts.setMeta(2, { solid: true, shape: [0, 0, 1, 0, 1, 1] });             // a ramp up to the right
    ts.setMeta(3, { oneWay: true, shape: [0, 0.5, 1, 0.5, 1, 0.75, 0, 0.75] });
    const map = new Tilemap({ kind: 'orthogonal', cellWidth: 1, cellHeight: 1 });
    map.registerTileset(ts);
    map.addLayer({ tilesetId: 'ts' });
    for (let x = -20; x < 20; x++) map.setTile(0, x, 0, 0);
    extra?.(scene, map);
    scene.addNode(new TilemapNode('Map', map));
    const player = new CharacterBody2DNode('Player');
    player.driveWithoutController = true;
    player.setPosition([0, 2, 0]);
    scene.addNode(player);
    scene.start();
    return { scene, player, map };
}
const run = (scene: Scene, seconds: number, fps = 60, each?: () => void) => {
    for (let t = 0; t < seconds - 1e-9; t += 1 / fps) { each?.(); scene.update(1 / fps, 0, false); }
};

describe('shaped tiles', () => {
    it('reads a tile with an outline as a shape, turned as the cell is', () => {
        const { map } = level();
        map.setTile(0, 5, -1, 2, { flipX: true });
        expect(map.collision2DAt(5, -1, [0, 0])).toBe(TILE_SHAPE);
        // The ramp mirrored: rising to the left.
        expect(map.collision2DShapeAt(5, -1)).toEqual({ points: [1, 0, 0, 0, 0, 1], oneWay: false });
        // A plain solid tile on another layer wins over a shape.
        map.addLayer({ tilesetId: 'ts' });
        map.setTile(1, 5, -1, 0);
        expect(map.collision2DAt(5, -1, [0, 0])).toBe(TILE_SOLID);
    });

    it('stands a body on a half block at half height', () => {
        const { scene, player } = level((_, map) => { for (let x = -2; x <= 2; x++) map.setTile(0, x, -1, 1); });
        run(scene, 1);
        expect(player.position[1]).toBeCloseTo(0.5, 5);
        expect(player.isGrounded).toBe(true);
    });

    it('walks a body up ramp tiles onto the block beside them', () => {
        const { scene, player } = level((_, map) => {
            map.setTile(0, 3, -1, 2);
            for (let x = 4; x < 10; x++) map.setTile(0, x, -1, 0);
        });
        run(scene, 0.4);
        // Walk speed 8: in 0.7 s up the ramp at x 3..4 and onto the blocks (to x 10).
        run(scene, 0.7, 60, () => { player.drive().move[0] = 1; });
        expect(player.position[0]).toBeGreaterThan(4.5);
        expect(player.position[1]).toBeCloseTo(1, 5);
    });

    it('holds a body on a one-way shaped tile from above only', () => {
        const { scene, player } = level((_, map) => { for (let x = -2; x <= 2; x++) map.setTile(0, x, -3, 3); });
        player.setPosition([0, 6, 0]);
        run(scene, 1.5);
        // Row -3 spans y 2..3: the outline's top is 0.75 up it.
        expect(player.position[1]).toBeCloseTo(2.75, 5);
    });
});

describe('shaped Collider 2D nodes in the 2D world', () => {
    it('stands a body on a circle collider', () => {
        const { scene, player } = level((scene) => {
            const ball = new Body2DNode('Ball');
            ball.shape = 'circle';
            ball.radius = 1;
            ball.setPosition([0, 3, 0]);
            scene.addNode(ball);
        });
        player.setPosition([0, 8, 0]);
        run(scene, 1.5);
        expect(player.position[1]).toBeCloseTo(3 + Math.sin(75 * Math.PI / 180), 5);
        expect(player.groundNode?.name).toBe('Ball');
    });

    it('turns a polygon with its node: a box turned 30 degrees is a ramp', () => {
        const { scene, player } = level((scene) => {
            const slab = new Body2DNode('Slab');
            slab.shape = 'polygon';
            slab.points = [-3, -0.25, 3, -0.25, 3, 0.25, -3, 0.25];
            slab.setPosition([0, 2, 0]);
            slab.setRotation([0, 0, 30]);
            scene.addNode(slab);
        });
        player.setPosition([0, 8, 0]);
        run(scene, 1.5);
        // On the slab's top face, through (0, 2 + 0.25 / cos 30) and rising 1 in tan 30.
        expect(player.position[1]).toBeCloseTo(2 + 0.25 / Math.cos(Math.PI / 6), 3);
        expect(player.onSlope).toBe(true);
    });

    it('carries a body standing on a moving shaped platform', () => {
        const { scene, player } = level((scene) => {
            const lift = new Body2DNode('Lift');
            lift.shape = 'capsule';
            lift.size = [4, 0.5];
            lift.setPosition([0, 3, 0]);
            scene.addNode(lift);
        });
        player.setPosition([0, 6, 0]);
        run(scene, 1);
        const lift = scene.colliders2D.values().next().value as Body2DNode;
        const x0 = player.position[0];
        run(scene, 0.5, 60, () => lift.setPosition([lift.position[0] + 0.02, 3, 0]));
        expect(player.position[0] - x0).toBeCloseTo(0.02 * 29, 1);
    });
});
