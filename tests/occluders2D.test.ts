import { describe, it, expect } from 'vitest';
import './helpers/features';
import { Scene } from '../src/core/scene/scene';
import { LightOccluder2DNode } from '../src/core/scene/nodes/lightOccluder2DNode';
import { parseNodeJson } from '../src/core/scene/nodes/parseNodeJson';
import { segmentsCross2D, segmentDistance2D } from '../src/core/math';
import {
    MAX_OCCLUDER_EDGES_PER_LIGHT, OCCLUDER_DATA_WIDTH, occluderLights2D, occluderPolygons2D, planOccluders2D,
    sunDirection2D, type OccluderPolygon2D,
} from '../src/graphics/render/occluders2D';
import type { LightNode } from '../src/core/scene/nodes/lightNode';

// 2D SHADOWS from Light Occluder 2Ds: the lights that Cast Shadows test, per pixel, the edges of the occluders they
// reach (render/occluders2D.ts, shaders/wgsl/chunks/shadow2D.wgsl). Pinned here: the crossing test the shader shares,
// the node, and which edges each light record gets, where.

const view: [number, number, number, number] = [-20, -10, 20, 10];

/** A light as the walk reads it. */
const light = (type: string, castShadows: boolean, at: [number, number] = [0, 0], range = 10, index = 0, forward: number[] = [0, -1, 0]) =>
    ({ type, castShadows, index, light: { range }, worldPosition: [at[0], at[1], 2], worldForward: forward }) as unknown as LightNode;

/** A box occluder's polygon, counter-clockwise, from its min and max corners. */
const box = (x0: number, y0: number, x1: number, y1: number, insideLit = true): OccluderPolygon2D =>
    ({ verts: [x0, y0, x1, y0, x1, y1, x0, y1], count: 4, insideLit, bounds: [x0, y0, x1, y1] });

/** The edges a header points at, as [x0, y0, x1, y1] lists. */
function edgesOf(plan: NonNullable<ReturnType<typeof planOccluders2D>>, header: number): number[][] {
    const first = plan.data[header * 4], count = plan.data[header * 4 + 1];
    const out: number[][] = [];
    for (let i = 0; i < count; i++) out.push(Array.from(plan.data.subarray((first + i) * 4, (first + i) * 4 + 4)));
    return out;
}

/** Whether a pixel at p sees the light at l past the edges of header h (the shader's walk). */
function lit(plan: NonNullable<ReturnType<typeof planOccluders2D>>, h: number, p: [number, number], l: [number, number]): boolean {
    return !edgesOf(plan, h).some(e => segmentsCross2D(p[0], p[1], l[0], l[1], e[0], e[1], e[2], e[3]));
}

describe('the crossing test (segmentsCross2D)', () => {
    it('crosses a segment that passes through, not one that stops short or runs alongside', () => {
        expect(segmentsCross2D(0, 0, 4, 0, 2, -1, 2, 1)).toBe(true);
        expect(segmentsCross2D(0, 0, 1, 0, 2, -1, 2, 1)).toBe(false);
        expect(segmentsCross2D(0, 0, 4, 0, 0, 1, 4, 1)).toBe(false);
        expect(segmentsCross2D(0, 0, 4, 0, 1, 0, 3, 0)).toBe(false);
    });

    it('meets an edge at its end, so light does not leak through a corner two edges share', () => {
        expect(segmentsCross2D(0, 0, 4, 0, 2, 0, 2, 1)).toBe(true);
        expect(segmentsCross2D(0, 0, 4, 0, 2, -1, 2, 0)).toBe(true);
        // But a pixel ON an edge's line is not behind it.
        expect(segmentsCross2D(2, 0, 4, 0, 2, -1, 2, 1)).toBe(false);
    });

    it('measures a point to a segment', () => {
        expect(segmentDistance2D(0, 1, -1, 0, 1, 0)).toBeCloseTo(1, 9);
        expect(segmentDistance2D(3, 0, -1, 0, 1, 0)).toBeCloseTo(2, 9);
        expect(segmentDistance2D(3, 4, 0, 0, 0, 0)).toBeCloseTo(5, 9);
    });
});

describe('the Light Occluder 2D node', () => {
    it('round-trips its shape and switches, writing only what is not the default', async () => {
        const n = new LightOccluder2DNode('Wall', [3, 1]);
        expect((n as any)._serializePayload()).toEqual({ lightOccluder2D: { size: [3, 1] } });
        n.shape = 'circle';
        n.radius = 0.75;
        n.insideLit = false;
        n.enabled = false;
        const scene = new Scene();
        scene.addNode(n);
        const json = await scene.serialize(true);
        const back = new Scene();
        back.parse(json, true);
        const copy = [...back.lightOccluders2D][0];
        expect(copy).toBeInstanceOf(LightOccluder2DNode);
        expect([copy.shape, copy.radius, copy.insideLit, copy.enabled]).toEqual(['circle', 0.75, false, false]);
    });

    it('is kept by the scene by type, and loads an odd shape as a box', () => {
        const root = new Scene().root;
        parseNodeJson(root, { type: 'lightOccluder2D', name: 'Odd', id: 'odd', position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1],
            children: [], lightOccluder2D: { size: [2, 1], shape: 'star' } });
        const odd = root.children[0] as LightOccluder2DNode;
        expect(odd.shape).toBe('box');
        expect(odd.insideLit).toBe(true);
    });

    it('gives its outline counter-clockwise in the world, a box square and unscaled, a mirrored polygon re-wound', () => {
        const scene = new Scene();
        const b = new LightOccluder2DNode('Box', [4, 2]);
        b.setPosition([10, 5, 0]);
        b.setRotation([0, 0, 30]);
        b.setScale([3, 3, 1]);
        const p = new LightOccluder2DNode('Mirror');
        p.shape = 'polygon';
        p.points = [-1, -1, 1, -1, 0, 1];
        p.setScale([-1, 1, 1]);
        scene.addNode(b);
        scene.addNode(p);
        scene.root.updateTransforms(null);
        expect(b.worldPolygon()).toEqual([8, 4, 12, 4, 12, 6, 8, 6]);
        const v = p.worldPolygon();
        let area = 0;
        for (let i = 0; i < 3; i++) { const j = (i + 1) % 3; area += v[i * 2] * v[j * 2 + 1] - v[j * 2] * v[i * 2 + 1]; }
        expect(area).toBeGreaterThan(0);
        // Hidden or switched off, it blocks nothing.
        p.enabled = false;
        expect(occluderPolygons2D([b, p]).length).toBe(1);
        b.visible = false;
        expect(occluderPolygons2D([b, p]).length).toBe(0);
    });
});

describe('the occluder edges (planOccluders2D)', () => {
    it('is planned only when an occluder and a light (or the sun) that Casts Shadows meet', () => {
        expect(planOccluders2D([], occluderLights2D([light('point', true)]), view)).toBeNull();
        expect(planOccluders2D([box(2, -1, 3, 1)], occluderLights2D([light('point', false)]), view)).toBeNull();
        expect(planOccluders2D([box(2, -1, 3, 1)], occluderLights2D([light('point', true)]), view)).not.toBeNull();
    });

    it('heads each light record in the order the frame packs them, the sun after them, the edges after that', () => {
        const lights = occluderLights2D([
            light('directional', true, [0, 0], 0, 0, [-1, 0, 0]), light('point', false, [0, 0], 10, 0), light('point', true, [0, 0], 10, 1),
            light('point', true, [0, 0], 10, -1),
        ]);
        expect(lights.records.map(r => r.casts)).toEqual([false, true]);
        const plan = planOccluders2D([box(2, -1, 3, 1)], lights, view)!;
        expect(plan.records).toBe(2);
        // Record 0 casts nothing; record 1 has the box's far side; the sun (shining toward -x) the box's left side.
        expect([plan.data[2], plan.data[4 + 2], plan.data[8 + 2]]).toEqual([0, 1, 1]);
        expect(plan.data[4]).toBe(3);
        expect(plan.data.length % (OCCLUDER_DATA_WIDTH * 4)).toBe(0);
        expect(plan.texels).toBe(3 + plan.edgeCounts.reduce((a, b) => a + b, 0));
    });

    it('lists only the far side of a lit-inside occluder: a pixel inside it is lit, one behind it is not', () => {
        const plan = planOccluders2D([box(2, -1, 3, 1)], occluderLights2D([light('point', true)]), view)!;
        // The light is on the inner side of the bottom, right and top edges' lines; the left edge faces it.
        expect(edgesOf(plan, 0)).toEqual([[2, -1, 3, -1], [3, -1, 3, 1], [3, 1, 2, 1]]);
        expect(lit(plan, 0, [2.5, 0], [0, 0])).toBe(true);
        expect(lit(plan, 0, [5, 0], [0, 0])).toBe(false);
        expect(lit(plan, 0, [5, 3], [0, 0])).toBe(true);
    });

    it('lists every edge of an occluder that is dark inside, so its own area is in its shadow', () => {
        const plan = planOccluders2D([box(2, -1, 3, 1, false)], occluderLights2D([light('point', true)]), view)!;
        expect(plan.edgeCounts[0]).toBe(4);
        expect(lit(plan, 0, [2.5, 0], [0, 0])).toBe(false);
        expect(lit(plan, 0, [1, 0], [0, 0])).toBe(true);
    });

    it('skips an occluder holding the light, and one out of its range', () => {
        const torchInWall = planOccluders2D([box(-1, -1, 1, 1), box(30, -1, 31, 1), box(2, -1, 3, 1)],
                                            occluderLights2D([light('point', true, [0, 0], 10)]), view)!;
        expect(edgesOf(torchInWall, 0)).toEqual([[2, -1, 3, -1], [3, -1, 3, 1], [3, 1, 2, 1]]);
        // Another light's shadows still fall from the box it sits in.
        const other = planOccluders2D([box(-1, -1, 1, 1)], occluderLights2D([light('point', true, [-5, 0], 10)]), view)!;
        expect(lit(other, 0, [3, 0], [-5, 0])).toBe(false);
    });

    it('gives the sun the far sides over the view, and nothing when it shines straight into the screen', () => {
        expect(sunDirection2D([0, 0, 1])).toBeNull();
        expect(sunDirection2D([0, 2, 1])).toEqual([0, 1]);
        // Shining down (toward the sun is up): a ledge shades what is under it.
        const plan = planOccluders2D([box(-2, 2, 2, 3), box(100, 2, 101, 3)],
                                     occluderLights2D([light('directional', true, [0, 0], 0, 0, [0, -1, 0])]), view)!;
        const sun = plan.records;
        // The ledge's underside only; the far box is outside the view swept toward the sun.
        expect(edgesOf(plan, sun)).toEqual([[-2, 2, 2, 2]]);
        expect(lit(plan, sun, [0, 0], [0, 50])).toBe(false);
        expect(lit(plan, sun, [5, 0], [5, 50])).toBe(true);
    });

    it('caps each light at the most edges the shader walks', () => {
        const many: OccluderPolygon2D[] = [];
        for (let i = 0; i < 400; i++) many.push(box(1 + i * 0.01, -1, 1.005 + i * 0.01, 1, false));
        const plan = planOccluders2D(many, occluderLights2D([light('point', true, [0, 0], 50)]), view)!;
        expect(plan.edgeCounts[0]).toBe(MAX_OCCLUDER_EDGES_PER_LIGHT);
    });
});
