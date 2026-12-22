import { describe, expect, it } from 'vitest';
import './helpers/features';
import { vec3 } from 'gl-matrix';
import { MathUtils } from '../src/cleoCore';
import { convexPieces2D, polygonArea2x2D, triangulatePolygon2D } from '../src/core/math';
import { Raycaster } from '../src/core/raycaster';
import { addRibbonStrip, RIBBON_VERTEX_FLOATS, RibbonMesh, type RibbonCap, type RibbonJoin } from '../src/core/ribbon';
import { Scene } from '../src/core/scene/scene';
import { Node } from '../src/core/scene/nodes/node';
import { CharacterBody2DNode } from '../src/core/scene/nodes/characterBody2DNode';
import { DrawnShape2DNode, DRAWN_SHAPE_2D_FORMS } from '../src/core/scene/nodes/drawnShape2DNode';
import { LineNode } from '../src/core/scene/nodes/lineNode';
import { TrailNode, type TrailPoint } from '../src/core/scene/nodes/trailNode';
import { TRAIL_PRESETS } from '../src/core/scene/nodes/trailPresets';
import { parseNodeJson } from '../src/core/scene/nodes/parseNodeJson';
import { hasLit2D } from '../src/graphics/render/frame2d';
import { createProgramUsage, usageFromSceneJson } from '../src/graphics/programUsage';

// Lines, trails and 2D shapes on the CPU: the geometry (src/core/ribbon.ts), the nodes, what they save, and what 2D
// bodies collide with. Their drawing is checked on a GPU by tools/viewSmoke.mjs.

/** Where the vertex shader puts each vertex, looked at down -z by an orthographic camera (chunks/ribbonVertex.wgsl). */
function placed(mesh: RibbonMesh): [number, number][] {
    const out: [number, number][] = [];
    for (let i = 0; i < mesh.vertexCount; i++) {
        const v = mesh.vertices.subarray(i * RIBBON_VERTEX_FLOATS, (i + 1) * RIBBON_VERTEX_FLOATS);
        // side = cross((0, 0, 1), direction)
        const sx = -v[4], sy = v[3];
        out.push([v[0] + (sx * v[6] + v[3] * v[7]) * v[8], v[1] + (sy * v[6] + v[4] * v[7]) * v[8]]);
    }
    return out;
}
/** Whether any triangle covers a point. */
function covers(mesh: RibbonMesh, x: number, y: number): boolean {
    const p = placed(mesh);
    for (let i = 0; i < mesh.indexCount; i += 3) {
        const [a, b, c] = [p[mesh.indices[i]], p[mesh.indices[i + 1]], p[mesh.indices[i + 2]]];
        const s = [[a, b], [b, c], [c, a]].map(([u, v]) => (v[0] - u[0]) * (y - u[1]) - (v[1] - u[1]) * (x - u[0]));
        if (s.every(k => k > 0) || s.every(k => k < 0)) return true;
    }
    return false;
}
function strip(points: number[][], join: RibbonJoin, cap: RibbonCap, closed = false): RibbonMesh {
    const mesh = new RibbonMesh();
    mesh.clear();
    const n = points.length;
    addRibbonStrip(mesh, {
        count: n, closed, positions: points.flatMap(p => [p[0], p[1], 0]), halfWidths: new Array(n).fill(0.5),
        colors: new Array(n * 4).fill(1), distances: points.map((_, i) => i), fractions: points.map((_, i) => i / n), join, cap,
    });
    return mesh;
}
const CORNER = [[0, 0], [4, 0], [4, 4]];

describe('a ribbon strip', () => {
    it('turns a corner sharp, cut or round', () => {
        // The outer corner of the turn at (4, 0) is (4.5, -0.5).
        expect(covers(strip(CORNER, 'miter', 'butt'), 4.45, -0.45)).toBe(true);
        for (const join of ['round', 'bevel'] as const) expect(covers(strip(CORNER, join, 'butt'), 4.45, -0.45)).toBe(false);
        // Between the cut and the arc: only the round one reaches it.
        expect(covers(strip(CORNER, 'round', 'butt'), 4.3, -0.3)).toBe(true);
        expect(covers(strip(CORNER, 'bevel', 'butt'), 4.3, -0.3)).toBe(false);
    });

    it('ends flat, square or round', () => {
        const line = [[0, 0], [4, 0]];
        for (const x of [-0.4, 4.4]) {
            expect(covers(strip(line, 'round', 'butt'), x, 0.01)).toBe(false);
            expect(covers(strip(line, 'round', 'square'), x, 0.45)).toBe(true);
            expect(covers(strip(line, 'round', 'round'), x, 0.01)).toBe(true);
            expect(covers(strip(line, 'round', 'round'), x, 0.45)).toBe(false);
        }
    });

    it('closes with a whole corner at its seam', () => {
        const square = [[0, 0], [4, 0], [4, 4], [0, 4]];
        for (const join of ['miter', 'round'] as const) {
            const mesh = strip(square, join, 'butt', true);
            for (const [x, y] of [[-0.3, -0.25], [4.3, -0.25], [4.3, 4.25], [-0.3, 4.25], [-0.2, 2.1]]) expect(covers(mesh, x, y), `${join} ${x},${y}`).toBe(true);
            expect(covers(mesh, 2, 2.1)).toBe(false);
        }
    });

    it('draws nothing from one point, or several in one place', () => {
        expect(strip([[1, 1], [1, 1], [1, 1]], 'miter', 'round').empty).toBe(true);
    });
});

describe('the Line node', () => {
    it('measures and walks its path, open, closed and smooth', () => {
        const line = new LineNode('line', { points: [[0, 0, 0], [3, 0, 0], [3, 4, 0]] });
        expect(line.length).toBeCloseTo(7);
        expect(line.pointAt(3 / 7)).toEqual([expect.closeTo(3), expect.closeTo(0), 0]);
        line.closed = true;
        expect(line.length).toBeCloseTo(12);
        expect(line.pointAt(1)).toEqual([0, 0, 0]);
        // A smooth closed square is round: as far from its middle on its sides as at its points.
        const round = new LineNode('round', { closed: true, smooth: true, points: [[1, 0, 0], [0, 1, 0], [-1, 0, 0], [0, -1, 0]] });
        for (let i = 0; i < 24; i++) expect(Math.hypot(...round.pointAt(i / 24))).toBeGreaterThan(0.87);
        expect(MathUtils.Spline3).toBeDefined();
    });

    it('changes only through its members, and its picture follows', () => {
        const line = new LineNode('line');
        const version = line.ribbonMesh().version;
        line.points[0][0] = 50;
        expect(line.points[0][0]).toBe(-1);
        line.setPoint(0, [-5, 0, 0]);
        line.addPoint([5, 5, 0]);
        expect(line.pointCount).toBe(3);
        expect(line.ribbonMesh().version).toBeGreaterThan(version);
        expect(line.getBoundingBox().min[0]).toBeLessThan(-4.9);
        line.removePoint(0);
        expect(line.points).toEqual([[1, 0, 0], [5, 5, 0]]);
    });

    it('is picked on the line, not in its box', () => {
        const scene = new Scene();
        const line = new LineNode('line', { points: [[0, 0, 0], [10, 10, 0]], width: 0.2 });
        scene.addNode(line);
        scene.update(1 / 60, 0, false);
        const at = (x: number, y: number) => Raycaster.raycast({ origin: vec3.fromValues(x, y, 5), direction: vec3.fromValues(0, 0, -1) }, [line]).length;
        expect(at(5, 5)).toBe(1);
        expect(at(8, 2)).toBe(0);
    });

    it('saves what is not its default, and reads it back', () => {
        const root = new Node('root');
        const line = new LineNode('line', { points: [[0, 0], [1, 2]] as any, smooth: true, dash: 0.5, width: 3, widthUnits: 'pixels', join: 'bevel', color: [1, 0, 0] });
        const json: any = (line as any)._serializePayload();
        expect(json.line).toEqual({ points: [[0, 0, 0], [1, 2, 0]], smooth: true, dash: 0.5, width: 3, widthUnits: 'pixels', join: 'bevel', color: [1, 0, 0] });
        parseNodeJson(root, { ...json, type: 'line', name: 'line', id: 'a' });
        expect((root.children[0] as any)._serializePayload()).toEqual(json);
    });
});

describe('the Trail node', () => {
    function moving(options = {}) {
        const scene = new Scene();
        const ship = new Node('ship');
        const trail = new TrailNode('trail', { minDistance: 0.05, lifetime: 1, ...options });
        ship.addChild(trail);
        scene.addNode(ship);
        scene.start();
        let x = 0;
        const step = (dx: number, dt = 0.1, paused = false) => { x += dx; ship.setPosition([x, 0, 0]); scene.update(dt, 0, paused); };
        return { scene, ship, trail, step };
    }

    it('follows what carries it, and its points die of age', () => {
        const { trail, step } = moving();
        for (let i = 0; i < 30; i++) step(0.5);
        const xs = trail.points.map(p => p.position[0]);
        expect(xs[xs.length - 1]).toBeCloseTo(15);
        // A second of it: five units a second.
        expect(xs[xs.length - 1] - xs[1]).toBeGreaterThan(3.9);
        expect(xs[xs.length - 1] - xs[1]).toBeLessThan(5.1);
        expect(trail.ribbonMesh().empty).toBe(false);
        trail.emitting = false;
        for (let i = 0; i < 15; i++) step(0.5);
        expect(trail.points).toHaveLength(0);
        expect(trail.ribbonMesh().empty).toBe(true);
    });

    it('starts where a script put it, and is never a frame behind what carries it', () => {
        const { scene, ship, trail } = moving();
        const spawned = new TrailNode('spawned', { minDistance: 0.05 });
        let x = 0;
        (ship as any).onUpdate = () => {
            ship.setPosition([++x, 0, 0]);
            if (x === 3) { scene.addNode(spawned); spawned.setPosition([40, 2, 0]); }
        };
        for (let i = 0; i < 5; i++) scene.update(0.1, 0, false);
        expect(x).toBe(5);
        expect(trail.points[trail.points.length - 1].position[0]).toBe(5);
        expect(spawned.points.length).toBeGreaterThan(0);
        for (const p of spawned.points) expect(p.position).toEqual([40, 2, 0]);
    });

    it('holds still while the application is paused', () => {
        const { trail, step } = moving();
        for (let i = 0; i < 5; i++) step(0.5);
        const before = trail.points.map(p => p.age);
        for (let i = 0; i < 20; i++) step(0, 0.1, true);
        expect(trail.points.map(p => p.age)).toEqual(before);
    });

    it('breaks on a jump, and when asked', () => {
        const { trail, step } = moving({ breakDistance: 5 });
        for (let i = 0; i < 4; i++) step(0.5);
        step(50);
        for (let i = 0; i < 2; i++) step(0.5);
        const runs = () => trail.points.filter(p => p.gap).length;
        expect(runs()).toBe(2);
        expect(trail.ribbonMesh().segments.length).toBeGreaterThan(0);
        for (let i = 0; i < trail.ribbonMesh().segments.length; i += 7)
            expect(Math.abs(trail.ribbonMesh().segments[i + 3] - trail.ribbonMesh().segments[i])).toBeLessThan(1);
        trail.breakTrail();
        step(0.5);
        expect(runs()).toBe(3);
        trail.clear();
        expect(trail.points).toHaveLength(0);
    });

    it('keeps no more than its length', () => {
        const { trail, step } = moving({ lifetime: 100, maxLength: 2 });
        for (let i = 0; i < 40; i++) step(0.25);
        const mesh = trail.ribbonMesh();
        expect(mesh.max[0] - mesh.min[0]).toBeGreaterThan(1.8);
        expect(mesh.max[0] - mesh.min[0]).toBeLessThan(2.05);
    });

    it('sweeps a blade between its two points', () => {
        const { trail, step } = moving({ shape: 'blade', base: [0, 0, 0], tip: [0, 2, 0] });
        for (let i = 0; i < 4; i++) step(0.5);
        const mesh = trail.ribbonMesh();
        expect(mesh.min[1]).toBeCloseTo(0);
        expect(mesh.max[1]).toBeCloseTo(2);
        expect(mesh.maxHalfWidth).toBe(0);
    });

    it('lets a script change its points, and survives one that throws', () => {
        const { trail, step } = moving();
        let left = 0;
        trail.onTrailPoint = (p: TrailPoint) => { left++; p.width = 3; };
        trail.onTrailUpdate = (points, delta) => { for (const p of points) p.position[1] += delta; };
        for (let i = 0; i < 6; i++) step(0.5);
        expect(left).toBeGreaterThan(5);
        expect(trail.points[0].position[1]).toBeGreaterThan(trail.points[trail.points.length - 2].position[1]);
        trail.onTrailUpdate = () => { throw new Error('mine'); };
        expect(() => step(0.5)).not.toThrow();
        expect(trail.points.length).toBeGreaterThan(3);
    });

    it('takes a preset on whole, over any other, and leaves what belongs to the scene', () => {
        const own = { emitting: false, base: [0, 0.2, 0], tip: [0, 1.4, 0], maxLength: 7, breakDistance: 9, textureId: 'tex', sortingOrder: -4 };
        const look = (t: TrailNode) => (t as any)._serializePayload().trail;
        for (const preset of TRAIL_PRESETS) {
            const fresh = new TrailNode('trail', own);
            expect(fresh.applyPreset(preset.id)).toBe(true);
            for (const before of TRAIL_PRESETS) {
                const trail = new TrailNode('trail', own);
                trail.applyPreset(before);
                trail.applyPreset(preset);
                expect(look(trail), `${preset.id} after ${before.id}`).toEqual(look(fresh));
            }
            expect(look(fresh)).toMatchObject(own);
        }
        const plain = new TrailNode('trail');
        plain.applyPreset('comet');
        plain.applyPreset('plain');
        expect(look(plain)).toEqual({});
        expect(plain.applyPreset('nothing')).toBe(false);
        // Editing one trail never reaches the table.
        expect(new Set(TRAIL_PRESETS.map(p => p.id)).size).toBe(TRAIL_PRESETS.length);
    });

    it('never saves its points', () => {
        const { trail, step } = moving(TRAIL_PRESETS.find(p => p.id === 'engine')!.options);
        for (let i = 0; i < 6; i++) step(0.5);
        const json: any = (trail as any)._serializePayload();
        expect(Object.keys(json.trail)).not.toContain('points');
        const root = new Node('root');
        parseNodeJson(root, { ...json, type: 'trail', name: 't', id: 't' });
        expect((root.children[0] as any)._serializePayload()).toEqual(json);
    });
});

/** Twice the area a list of triangles covers. */
const trianglesArea = (pts: number[], tris: number[]) => {
    let sum = 0;
    for (let i = 0; i < tris.length; i += 3) sum += polygonArea2x2D([0, 1, 2].flatMap(k => [pts[tris[i + k] * 2], pts[tris[i + k] * 2 + 1]]), 3);
    return sum;
};
const L_SHAPE = [0, 0, 6, 0, 6, 1, 1, 1, 1, 4, 0, 4];
const COMB = [0, 0, 7, 0, 7, 3, 6, 3, 6, 1, 4, 1, 4, 3, 3, 3, 3, 1, 1, 1, 1, 3, 0, 3];

describe('polygons', () => {
    it('are covered by their triangles and by convex pieces, folding inward or not', () => {
        const star = new DrawnShape2DNode('star', { form: 'star', size: [2, 2], sides: 7, innerRadius: 0.4 }).outline([]);
        // Corners along straight runs, too.
        const runs = [0, 0, 1, 0, 2, 0, 2, 1, 2, 2, 1, 1, 0, 2, 0, 1];
        for (const pts of [L_SHAPE, COMB, star, runs, [0, 0, 1, 0, 1, 1, 0, 1]]) {
            const area = polygonArea2x2D(pts, pts.length / 2);
            const tris = triangulatePolygon2D(pts);
            expect(trianglesArea(pts, tris)).toBeCloseTo(area, 6);
            const pieces = convexPieces2D(pts);
            for (const p of pieces) expect(MathUtils.isConvexPolygon(p)).toBe(true);
            expect(pieces.reduce((s, p) => s + polygonArea2x2D(p, p.length / 2), 0)).toBeCloseTo(area, 6);
        }
        expect(convexPieces2D(L_SHAPE).length).toBeLessThanOrEqual(3);
        expect(convexPieces2D([0, 0, 1, 0, 1, 1, 0, 1])).toHaveLength(1);
    });
});

describe('the Shape 2D node', () => {
    it('draws every form inside its size, its fill and outline as two ranges', () => {
        for (const form of DRAWN_SHAPE_2D_FORMS) {
            const shape = new DrawnShape2DNode(form, { form, size: [4, 2], outlineWidth: 0.1 });
            const parts = shape.ribbonParts();
            expect(parts, form).toHaveLength(2);
            expect(parts[0].count + parts[1].count).toBe(shape.ribbonMesh().indexCount);
            const mesh = shape.ribbonMesh();
            if (form !== 'polygon') { expect(mesh.max[0]).toBeLessThanOrEqual(2.001); expect(mesh.max[1]).toBeLessThanOrEqual(1.001); }
            shape.fill = false;
            expect(shape.ribbonParts()).toHaveLength(1);
        }
    });

    it('follows its grips, which write its size and points as plain fields', () => {
        const shape = new DrawnShape2DNode('s', { size: [1, 1] });
        const version = shape.ribbonMesh().version;
        shape.size = [6, 2];
        expect(shape.ribbonMesh().version).toBeGreaterThan(version);
        expect(shape.ribbonMesh().max[0]).toBeCloseTo(3);
        shape.form = 'polygon';
        shape.points = [0, 0, 9, 0, 9, 9];
        expect(shape.ribbonMesh().max[0]).toBeCloseTo(9);
    });

    it('cuts a gradient fill finely, without gaps or overlaps', () => {
        const shape = new DrawnShape2DNode('s', { form: 'star', size: [2, 2], gradient: { color: [{ t: 0, c: [1, 0, 0] }, { t: 1, c: [0, 0, 1] }], alpha: [{ t: 0, a: 1 }] } });
        const mesh = shape.ribbonMesh();
        const pts: number[] = [];
        for (let i = 0; i < mesh.vertexCount; i++) pts.push(mesh.vertices[i * RIBBON_VERTEX_FLOATS], mesh.vertices[i * RIBBON_VERTEX_FLOATS + 1]);
        const outline = shape.outline([]);
        expect(trianglesArea(pts, [...mesh.indices.subarray(0, mesh.indexCount)])).toBeCloseTo(polygonArea2x2D(outline, outline.length / 2), 4);
        expect(mesh.indexCount / 3).toBeGreaterThan(200);
        expect(mesh.indexCount / 3).toBeLessThan(6000);
    });

    it('is picked where it is drawn', () => {
        const scene = new Scene();
        const ring = new DrawnShape2DNode('ring', { form: 'ring', size: [4, 4], innerRadius: 0.5 });
        scene.addNode(ring);
        scene.update(1 / 60, 0, false);
        const at = (x: number) => Raycaster.raycast({ origin: vec3.fromValues(x, 0.01, 5), direction: vec3.fromValues(0, 0, -1) }, [ring]).length;
        expect(at(1.5)).toBe(1);
        expect(at(0)).toBe(0);
    });

    it('turns the 2D lighting on, and its lit program, when it is lit', () => {
        const scene = new Scene();
        const shape = new DrawnShape2DNode('s');
        scene.addNode(shape);
        expect(hasLit2D(scene)).toBe(false);
        shape.lit = true;
        expect(hasLit2D(scene)).toBe(true);
        const use = createProgramUsage();
        usageFromSceneJson({ type: 'shape2D', ...(shape as any)._serializePayload() }, use);
        expect([...use.names]).toEqual(expect.arrayContaining(['ribbon', 'ribbonLit']));
    });

    it('saves what is not its default, and reads it back', () => {
        const root = new Node('root');
        const shape = new DrawnShape2DNode('s', { form: 'polygon', points: L_SHAPE, solid: 'oneWay', outlineWidth: 0.2, textureId: 'brick', textureMode: 'tile' });
        const json: any = (shape as any)._serializePayload();
        expect(json.shape2D).toEqual({ size: [1, 1], form: 'polygon', points: L_SHAPE, solid: 'oneWay', outlineWidth: 0.2, textureId: 'brick', textureMode: 'tile' });
        parseNodeJson(root, { ...json, type: 'shape2D', name: 's', id: 's' });
        expect((root.children[0] as any)._serializePayload()).toEqual(json);
    });
});

describe('a solid Shape 2D', () => {
    function drop(shape: DrawnShape2DNode, x: number, y: number) {
        const scene = new Scene();
        scene.dimension = '2D';
        const body = new CharacterBody2DNode('body');
        body.size = [0.6, 1.6];
        body.driveWithoutController = true;
        body.setPosition([x, y, 0]);
        scene.addNodes(shape, body);
        scene.start();
        const run = (frames: number, move = 0) => { for (let i = 0; i < frames; i++) { if (move) body.drive().move[0] = move; scene.update(1 / 60, i / 60, false); } };
        return { scene, body, run };
    }

    it('holds a body up, inside a fold too, and lets it through when it is not solid', () => {
        // An L: a floor 1 high with a wall at its left.
        const solid = drop(new DrawnShape2DNode('l', { form: 'polygon', points: L_SHAPE, solid: 'solid' }), 3, 3);
        solid.run(120);
        expect(solid.body.worldPosition[1]).toBeCloseTo(1, 1);
        const open = drop(new DrawnShape2DNode('l', { form: 'polygon', points: L_SHAPE }), 3, 3);
        open.run(120);
        expect(open.body.worldPosition[1]).toBeLessThan(-1);
    });

    it('is walked over without catching on the seams between its pieces', () => {
        const comb = new DrawnShape2DNode('hills', { form: 'polygon', solid: 'solid',
            points: [0, 0, 20, 0, 20, 2, 16, 2, 12, 1, 8, 1, 4, 2, 0, 2] });
        const { body, run } = drop(comb, 1, 3);
        run(60);
        expect(body.worldPosition[1]).toBeCloseTo(2, 1);
        run(600, 1);
        expect(body.worldPosition[0]).toBeGreaterThan(15);
    });

    it('carries what stands on it, and is found by a ray', () => {
        const lift = new DrawnShape2DNode('lift', { size: [4, 1], solid: 'solid' });
        const { scene, body, run } = drop(lift, 0, 2);
        run(120);
        expect(body.worldPosition[1]).toBeCloseTo(0.5, 1);
        for (let i = 0; i < 60; i++) { lift.addX(0.05); scene.update(1 / 60, i / 60, false); }
        expect(body.worldPosition[0]).toBeCloseTo(3, 0);
        const hit = scene.physics2D!.raycast(3, 5, 0, -1, 20);
        expect(hit).not.toBeNull();
    });
});
