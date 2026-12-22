import { describe, expect, it } from 'vitest';
import { vec3 } from 'gl-matrix';
import { batchGeometry, batchVertexCount } from '../src/elements/batchGeometry';
import { windQuantized, windWithNormals } from '../src/elements/batchIndices';
import { decodeRanges, decodeWords, encodeRanges, encodeWords, readElementModelData } from '../src/elements/elementData';
import { isQuantizedGeometry, MAX_QUANTIZED_STEP } from '../src/elements/quantizedVertices';
import { Geometry } from '../src/core/geometry';
import { BVH } from '../src/core/bvh';
import { parseGeometry } from '../src/graphics/model';

// An Element Model batch's one form for its file, memory and GPU (src/elements/batchGeometry.ts), what Geometry reads back
// out of it, and data saved before being read into it.

/** One flat square an element, `size` on a side, at each `at`, every triangle's corners its own (six vertices, two twice). */
function squares(at: [number, number, number][], size = 1) {
    const positions: number[] = [], normals: number[] = [], indices: number[] = [], ranges: number[] = [];
    at.forEach(([x, y, z], e) => {
        const first = indices.length;
        for (const [u, v] of [[0, 0], [1, 0], [1, 1], [0, 0], [1, 1], [0, 1]]) {
            indices.push(positions.length / 3);
            positions.push(x + u * size, y + v * size, z);
            normals.push(0, 0, 1);
        }
        ranges.push(e, first, 6);
    });
    return { positions: new Float32Array(positions), normals: new Float32Array(normals), indices: new Uint32Array(indices), ranges: new Uint32Array(ranges) };
}

/** As a project saved it before: floats, and texture coordinates of zeros. */
function saved(at: [number, number, number][], size = 1, colors = at.map((_, e) => 0xff000000 + e)) {
    const s = squares(at, size);
    return {
        models: [{ material: { type: 'pbr', name: 'kept' }, geometry: { positions: s.positions, normals: s.normals, texCoords: new Float32Array(s.positions.length / 3 * 2), indices: s.indices } }],
        ranges: [encodeRanges(s.ranges)], colors: [encodeWords(new Uint32Array(colors))],
        elements: { globalIds: at.map((_, i) => `E${i}`) }, origin: [0, 0, 0],
    };
}

const packed = (s: ReturnType<typeof squares>) => {
    const g = new Geometry(s.positions, s.normals, [], [], [], s.indices, false);
    const { min, max } = g.boundingBox;
    return batchGeometry({ ...s, min: [...min] as any, max: [...max] as any });
};

describe('a quantized geometry', () => {
    const source = squares([[3.3, -2.1, 7.7], [20.4, 5.5, -9.9], [-30.01, 0, 1.23]]);
    const g = parseGeometry(packed(source));

    it('reads its positions and normals back within half a step, and has no others', () => {
        expect(g.vertexCount).toBe(18);
        expect(g.positions.length).toBe(source.positions.length);
        g.positions.forEach((v, i) => expect(Math.abs(v - source.positions[i])).toBeLessThanOrEqual(MAX_QUANTIZED_STEP / 2 + 1e-6));
        expect(Array.from(g.normals)).toEqual(Array.from(source.normals));
        expect(g.uvs.length + g.tangents.length + g.bitangents.length).toBe(0);
        const p = vec3.create();
        g.readPosition(7, p);
        expect(Array.from(p)).toEqual(Array.from(g.positions.subarray(21, 24)));
        for (let a = 0; a < 3; a++) {
            const all = Array.from(g.positions).filter((_, i) => i % 3 === a);
            expect(g.boundingBox.min[a]).toBe(Math.min(...all));
            expect(g.boundingBox.max[a]).toBe(Math.max(...all));
        }
    });

    it('has its triangles wound by its normals as its floats would be', () => {
        const [a, b] = [Uint32Array.from(source.indices), Uint32Array.from(source.indices)];
        for (const i of [a, b]) for (const t of [3, 12]) [i[t + 1], i[t + 2]] = [i[t + 2], i[t + 1]];
        expect(windQuantized((packed(source) as { quantized: Uint8Array }).quantized, a)).toBe(2);
        expect(windWithNormals(source.positions, source.normals, b)).toBe(2);
        expect(a).toEqual(b);
        expect(Array.from(a)).toEqual(Array.from(source.indices));
    });

    it('uploads the very bytes it was given', () => {
        const form = packed(source) as { quantized: Uint8Array };
        const h = parseGeometry(form);
        expect(h.quantizedVertices!.buffer).toBe(form.quantized.buffer);
        expect(h.quantizedVertices!.byteLength).toBe(18 * 12);
    });

    it('is picked where its floats are, and a hierarchy taken out of it holds them', () => {
        const ray = [vec3.fromValues(20.9, 5.7, 5), vec3.fromValues(0, 0, -1)] as const;
        const hit = g.bvh.raycast(...ray)!;
        const want = BVH.fromBuffers(source.positions, source.indices).raycast(...ray)!;
        expect(hit.triangle).toBe(want.triangle);
        expect(Math.abs(hit.t - want.t)).toBeLessThan(1e-3);
        expect(BVH.fromSerialized(g.bvh.serialize()).raycast(...ray)!.t).toBeCloseTo(hit.t, 5);
    });

    it('holds floats once it is written in place', () => {
        const h = parseGeometry(packed(source));
        const was = Float32Array.from(h.positions);
        h.scale(2);
        expect(h.quantizedFrame).toBeNull();
        expect(h.quantizedVertices).toBeNull();
        h.positions.forEach((v, i) => expect(v).toBeCloseTo(was[i] * 2, 4));
    });
});

describe('Element Model data saved before', () => {
    it('is read into quantized batches, its duplicate vertices made one, the rest as it was', () => {
        const raw = saved([[0, 0, 0], [5, 0, 0]]);
        const data = readElementModelData(raw)!;
        expect(data.models).toHaveLength(1);
        const g = data.models[0].geometry;
        expect(isQuantizedGeometry(g)).toBe(true);
        expect(g.texCoords).toBeUndefined();
        expect(batchVertexCount(g)).toBe(8);
        expect(data.models[0].material).toBe(raw.models[0].material);
        expect(Array.from(decodeRanges(data.ranges[0]))).toEqual([0, 0, 6, 1, 6, 6]);
        expect(Array.from(decodeWords(data.colors![0]))).toEqual([0xff000000, 0xff000001]);
        // What it was given is as it was, and is not made again when read again.
        expect(raw.models[0].geometry.positions.length).toBe(36);
        expect(readElementModelData(raw)!.models).toBe(data.models);
        // What it is read into is read as it is.
        expect(readElementModelData(data)!.models).toBe(data.models);
    });

    it('has a batch wider than a quantized box made into several that fit, each element whole', () => {
        const at: [number, number, number][] = Array.from({ length: 40 }, (_, i) => [i * 10, 0, 0]);
        const data = readElementModelData(saved(at))!;
        expect(data.models.length).toBeGreaterThan(4);
        const colors = new Map<number, number>();
        data.models.forEach((m, i) => {
            expect(isQuantizedGeometry(m.geometry)).toBe(true);
            const g = parseGeometry(m.geometry), ranges = decodeRanges(data.ranges[i]), words = decodeWords(data.colors![i]);
            for (let k = 0; k < ranges.length; k += 3) {
                colors.set(ranges[k], words[k / 3]);
                const p = vec3.create();
                g.readPosition(g.indices[ranges[k + 1]], p);
                expect(Math.abs(p[0] - ranges[k] * 10)).toBeLessThan(1e-3);
                expect(ranges[k + 2]).toBe(6);
            }
        });
        expect(colors.size).toBe(40);
        for (const [e, word] of colors) expect(word).toBe(0xff000000 + e);
    });

    it('keeps one element wider than that in floats, as it was', () => {
        const data = readElementModelData(saved([[0, 0, 0]], 100))!;
        const g = data.models[0].geometry;
        expect(isQuantizedGeometry(g)).toBe(false);
        expect(Math.max(...g.positions)).toBe(100);
        expect(readElementModelData(data)!.models).toBe(data.models);
    });

    it('is left alone when its ranges do not cover it', () => {
        const raw = saved([[0, 0, 0], [5, 0, 0]]);
        raw.ranges = [encodeRanges(new Uint32Array([0, 0, 6]))];
        expect(readElementModelData(raw)!.models[0].geometry).toBe(raw.models[0].geometry);
    });
});
