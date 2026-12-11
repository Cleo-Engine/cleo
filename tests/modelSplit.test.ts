import { describe, it, expect, beforeAll } from 'vitest';
import { setGLContext } from '../src/graphics/rhi/webgl2/glContext';
import { WebGL2Device } from '../src/graphics/rhi/webgl2/webgl2Device';
import { setDevice } from '../src/graphics/rhi/deviceHandle';
import { Geometry } from '../src/core/geometry';
import { Model } from '../src/graphics/model';
import { Material } from '../src/graphics/material';
import { compactRanges, extractSubmesh, extractSubmeshes, rangeBounds, remapSkinnedCloth, withoutSubmesh, withoutSubmeshes } from '../src/graphics/modelSplit';

// Cutting one material range out of a merged mesh — the reverse of modelMerge. A range keeps only the
// vertices its triangles use, renumbered, with every attribute (joint weights included) carried along.

// A stub GL context and device, as tests/submeshRoundTrip.test.ts does: a Model allocates its mesh buffers
// through the RHI on construction, and nothing here draws.
beforeAll(() => {
    let n = 0;
    const constants: Record<string, number> = {
        UNSIGNED_SHORT: 0x1403, UNSIGNED_INT: 0x1405, ARRAY_BUFFER: 0x8892,
        ELEMENT_ARRAY_BUFFER: 0x8893, STATIC_DRAW: 0x88e4, FLOAT: 0x1406, TRIANGLES: 0x0004,
    };
    const objects = new Set(['createVertexArray', 'createBuffer', 'createTexture']);
    const gl = new Proxy({}, {
        get: (_t, key: string) => (key in constants ? constants[key] : objects.has(key) ? () => ({ id: ++n }) : () => undefined),
    });
    setGLContext(gl as any);
    setDevice(new WebGL2Device(gl as unknown as WebGL2RenderingContext));
});

/** Two quads side by side, merged: range 0 = quad A (vertices 0-3), range 1 = quad B (vertices 4-7). */
function twoQuads(): Geometry {
    const positions: number[] = [], uvs: number[] = [];
    for (const x0 of [0, 2]) {
        positions.push(x0, 0, 0, x0 + 1, 0, 0, x0 + 1, 1, 0, x0, 1, 0);
        uvs.push(0, 0, 1, 0, 1, 1, 0, 1);
    }
    const normals = new Array(24).fill(0).map((_, i) => (i % 3 === 2 ? 1 : 0));
    const indices = [0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7];
    return new Geometry(positions, normals, uvs, undefined, undefined, indices, true);
}

const triangles = (positions: ArrayLike<number>, indices: ArrayLike<number>) => {
    const out: string[] = [];
    for (let i = 0; i < indices.length; i += 3) {
        const tri: number[] = [];
        for (let k = 0; k < 3; k++) { const v = indices[i + k]; tri.push(positions[v * 3], positions[v * 3 + 1], positions[v * 3 + 2]); }
        out.push(tri.join(','));
    }
    return out;
};

describe('compactRanges', () => {
    it('keeps only the vertices a range uses, renumbered, drawing the same triangles', () => {
        const g = twoQuads();
        const c = compactRanges(g, [{ start: 6, count: 6 }]);
        expect(c.positions.length).toBe(4 * 3);
        expect(Math.max(...c.indices)).toBe(3);
        expect(triangles(c.positions, c.indices)).toEqual(triangles(g.positions, g.indices.slice(6, 12)));
        expect(c.uvs.length).toBe(4 * 2);
        expect(c.normals.length).toBe(4 * 3);
        expect(c.submeshes).toEqual([{ start: 0, count: 6 }]);
    });

    it('compacts joint attributes with the vertices', () => {
        const g = twoQuads();
        const joints = new Float32Array(8 * 4).map((_, i) => Math.floor(i / 4));     // vertex v -> joint v
        const weights = new Float32Array(8 * 4).fill(0.25);
        const c = compactRanges(g, [{ start: 6, count: 6 }], joints, weights);
        // The kept vertices were 4..7, in first-use order.
        expect(Array.from(c.jointIndices!.filter((_, i) => i % 4 === 0))).toEqual([4, 5, 6, 7]);
        expect(c.jointWeights!.length).toBe(16);
    });

    it('lays several kept ranges end to end with fresh offsets', () => {
        const c = compactRanges(twoQuads(), [{ start: 6, count: 6 }, { start: 0, count: 6 }]);
        expect(c.submeshes).toEqual([{ start: 0, count: 6 }, { start: 6, count: 6 }]);
        expect(c.positions.length).toBe(8 * 3);
    });
});

describe('extractSubmesh / withoutSubmesh', () => {
    const merged = () => {
        const a = Material.PBR({ baseColor: [1, 0, 0] }), b = Material.PBR({ baseColor: [0, 0, 1] });
        return { model: new Model(twoQuads(), [a, b], [{ start: 0, count: 6 }, { start: 6, count: 6 }]), a, b };
    };

    it('extracts one sub-mesh as a whole-buffer model with its own material', () => {
        const { model, b } = merged();
        const part = extractSubmesh(model, 1);
        expect(part.materials).toEqual([b]);
        expect(part.submeshes).toEqual([]);
        expect(part.geometry.vertexCount).toBe(4);
        expect(part.geometry.indices.length).toBe(6);
    });

    it('removes one sub-mesh and keeps the rest parallel to their materials', () => {
        const { model, a } = merged();
        const rest = withoutSubmesh(model, 1);
        expect(rest.materials).toEqual([a]);
        expect(rest.geometry.vertexCount).toBe(4);
    });

    it('rejects a sub-mesh that does not exist, and removing the only one', () => {
        const { model } = merged();
        expect(() => extractSubmesh(model, 2)).toThrow(RangeError);
        const single = extractSubmesh(model, 0);
        expect(() => withoutSubmesh(single, 0)).toThrow(RangeError);
    });
});

/** Three quads in a row, merged: range i = quad i, each with its own material. */
function threeQuads() {
    const positions: number[] = [], uvs: number[] = [];
    for (const x0 of [0, 2, 4]) {
        positions.push(x0, 0, 0, x0 + 1, 0, 0, x0 + 1, 1, 0, x0, 1, 0);
        uvs.push(0, 0, 1, 0, 1, 1, 0, 1);
    }
    const normals = new Array(36).fill(0).map((_, i) => (i % 3 === 2 ? 1 : 0));
    const indices = [0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7, 8, 9, 10, 8, 10, 11];
    const g = new Geometry(positions, normals, uvs, undefined, undefined, indices, true);
    const mats = [Material.PBR({ baseColor: [1, 0, 0] }), Material.PBR({ baseColor: [0, 1, 0] }), Material.PBR({ baseColor: [0, 0, 1] })];
    return { model: new Model(g, mats, [{ start: 0, count: 6 }, { start: 6, count: 6 }, { start: 12, count: 6 }]), mats };
}

describe('extractSubmeshes / withoutSubmeshes', () => {
    it('keeps several sub-meshes in their order, each with its material', () => {
        const { model, mats } = threeQuads();
        const part = extractSubmeshes(model, [2, 0]);
        expect(part.materials).toEqual([mats[0], mats[2]]);
        expect(part.submeshes).toEqual([{ start: 0, count: 6 }, { start: 6, count: 6 }]);
        expect(part.geometry.vertexCount).toBe(8);
    });

    it('removes several sub-meshes and keeps the one left as a whole-buffer model', () => {
        const { model, mats } = threeQuads();
        const rest = withoutSubmeshes(model, [0, 2, 2]);
        expect(rest.materials).toEqual([mats[1]]);
        expect(rest.submeshes).toEqual([]);
        expect(rest.geometry.vertexCount).toBe(4);
    });

    it('refuses an empty list, every sub-mesh, and an index that does not exist', () => {
        const { model } = threeQuads();
        expect(() => extractSubmeshes(model, [])).toThrow(RangeError);
        expect(() => withoutSubmeshes(model, [0, 1, 2])).toThrow(RangeError);
        expect(() => extractSubmeshes(model, [3])).toThrow(RangeError);
        expect(() => withoutSubmeshes(model, [-1])).toThrow(RangeError);
    });

    it('maps each kept vertex to its new number, and the dropped ones to -1', () => {
        const c = compactRanges(threeQuads().model.geometry, [{ start: 12, count: 6 }]);
        expect(Array.from(c.vertexMap.slice(8))).toEqual([0, 1, 2, 3]);
        expect(Array.from(c.vertexMap.slice(0, 8)).every(v => v === -1)).toBe(true);
    });
});

describe('remapSkinnedCloth', () => {
    it('keeps the cloth vertices still there, renumbered, with their weights and backstops', () => {
        const map = new Int32Array([-1, -1, 0, 1]);
        const cloth = { vertices: [0, 2, 3], weights: [0.1, 0.5, 1], backstops: [0, 0.2, 0.3], maxDistance: 0.25, stiffness: 0.8 };
        const out = remapSkinnedCloth(cloth, map)!;
        expect(out.vertices).toEqual([0, 1]);
        expect(out.weights).toEqual([0.5, 1]);
        expect(out.backstops).toEqual([0.2, 0.3]);
        expect(out.stiffness).toBe(0.8);
        expect(cloth.vertices).toEqual([0, 2, 3]);
    });

    it('is null when no cloth vertex is left, or there was no cloth', () => {
        expect(remapSkinnedCloth({ vertices: [0], weights: [1], maxDistance: 1 }, new Int32Array([-1, 0]))).toBeNull();
        expect(remapSkinnedCloth(null, new Int32Array(2))).toBeNull();
    });
});

describe('rangeBounds', () => {
    it('bounds only the vertices the ranges use', () => {
        const g = threeQuads().model.geometry;
        expect(rangeBounds(g, [{ start: 6, count: 6 }])).toEqual({ min: [2, 0, 0], max: [3, 1, 0] });
        expect(rangeBounds(g, [{ start: 0, count: 6 }, { start: 12, count: 6 }])).toEqual({ min: [0, 0, 0], max: [5, 1, 0] });
    });

    it('is null for ranges with no triangle', () => {
        expect(rangeBounds(threeQuads().model.geometry, [{ start: 0, count: 0 }])).toBeNull();
    });
});
