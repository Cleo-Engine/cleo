import { describe, it, expect } from 'vitest';
import { vec3 } from 'gl-matrix';
import './helpers/features';
import { Raycaster } from '../src/core/raycaster';
import { Node } from '../src/core/scene/nodes/node';
import { BVH } from '../src/core/bvh';
import { Geometry } from '../src/core/geometry';
import { submeshOfTriangle } from '../src/graphics/model';

// A raycast hit refined against a mesh's triangles says which triangle it hit, and the model's submeshes say which
// material slot holds it: what dropping a material on one part of a multi-material model applies to.

/** A node with a mesh's BVH and bounds, which is all a precise raycast reads (ModelNode's own getBVH). */
class MeshStub extends Node {
    constructor(private readonly bvh: BVH, private readonly box: { min: vec3; max: vec3 }) { super('mesh', 'model'); }
    public override getBVH(): BVH | null { return this.bvh; }
    public override getBoundingBox(): { min: vec3; max: vec3 } { return this.box; }
}

describe('raycast hits name their triangle and its submesh', () => {
    const geometry = Geometry.Cube(1, 1, 1);
    const node = new MeshStub(BVH.fromBuffers(geometry.positions, geometry.indices),
        { min: vec3.fromValues(-0.5, -0.5, -0.5), max: vec3.fromValues(0.5, 0.5, 0.5) });
    const half = Math.floor(geometry.indices.length / 6) * 3;
    const submeshes = [{ start: 0, count: half }, { start: half, count: geometry.indices.length - half }];

    const hitFrom = (origin: [number, number, number], direction: [number, number, number]) =>
        Raycaster.raycast({ origin: vec3.fromValues(...origin), direction: vec3.fromValues(...direction) }, [node])[0];

    it('gives the triangle on the face it hit', () => {
        for (const [origin, direction, axis, side] of [
            [[0.1, 5, 0.1], [0, -1, 0], 1, 0.5], [[0.1, 0.1, -5], [0, 0, 1], 2, -0.5], [[5, 0.1, 0.1], [-1, 0, 0], 0, 0.5],
        ] as [[number, number, number], [number, number, number], number, number][]) {
            const hit = hitFrom(origin, direction);
            expect(hit?.triangle).toBeTypeOf('number');
            const t = hit.triangle!;
            // All three corners of the triangle hit lie on that face.
            for (let k = 0; k < 3; k++) {
                const v = geometry.indices[t * 3 + k];
                expect(geometry.positions[v * 3 + axis]).toBeCloseTo(side);
            }
            expect(submeshOfTriangle(submeshes, t)).toBe(t * 3 < half ? 0 : 1);
        }
    });

    it('reads a single-draw model as slot 0, and a triangle past every range as 0', () => {
        expect(submeshOfTriangle([], 3)).toBe(0);
        expect(submeshOfTriangle(submeshes, 1e6)).toBe(0);
    });
});
