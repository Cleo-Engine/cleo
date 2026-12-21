import { describe, expect, it } from 'vitest';
import { batchElements, ElementBatcher, packColor, unpackColor, weldVertices, type ElementPiece } from '../src/elements/batchElements';

// An Element Model's batches made by place (src/elements/batchElements.ts): every element's triangles kept once, each
// batch within its size, glass apart, and each element's run carrying its own colour.

/** A unit box's 8 corners and 12 triangles at `x, z`, for element `element`. */
function box(element: number, x: number, z: number, color: [number, number, number, number] = [0.5, 0.5, 0.5, 1]): ElementPiece {
    const positions: number[] = [];
    for (let i = 0; i < 8; i++) positions.push(x + (i & 1), (i >> 1) & 1, z + ((i >> 2) & 1));
    const indices = [0, 1, 3, 0, 3, 2, 4, 6, 7, 4, 7, 5, 0, 4, 5, 0, 5, 1, 2, 3, 7, 2, 7, 6, 0, 2, 6, 0, 6, 4, 1, 5, 7, 1, 7, 3];
    return { element, color, positions: new Float32Array(positions), normals: new Float32Array(24), indices: new Uint32Array(indices) };
}

describe('batching elements by place', () => {
    const grid: ElementPiece[] = [];
    for (let i = 0; i < 400; i++) grid.push(box(i, (i % 20) * 3, Math.floor(i / 20) * 3, [((i * 7) % 10) / 10, 0.5, 0.5, 1]));

    it('keeps every element once, each batch within its size', () => {
        const batches = batchElements(grid, { maxVertices: 8 * 50 });
        expect(batches.length).toBeGreaterThanOrEqual(8);
        const seen: number[] = [];
        for (const b of batches) {
            expect(b.positions.length / 3).toBeLessThanOrEqual(400);
            for (let k = 0; k < b.ranges.length; k += 3) seen.push(b.ranges[k]);
            expect(b.ranges.length / 3).toBe(b.colors.length);
            expect(b.indices.length).toBe(Array.from(b.ranges).filter((_, i) => i % 3 === 2).reduce((a, c) => a + c, 0));
        }
        expect(seen.sort((a, b) => a - b)).toEqual(grid.map(p => p.element));
    });

    it('makes compact batches: each one\'s box far smaller than the whole', () => {
        const batches = batchElements(grid, { maxVertices: 8 * 50 });
        const area = (b: { min: number[]; max: number[] }) => (b.max[0] - b.min[0]) * (b.max[2] - b.min[2]);
        for (const b of batches) expect(area(b)).toBeLessThan(area({ min: [0, 0, 0], max: [58, 1, 58] }) / 4);
    });

    it('puts glass apart, and keeps each element\'s own colour with its range', () => {
        const pieces = [box(0, 0, 0, [1, 0, 0, 1]), box(1, 2, 0, [0.2, 0.4, 0.9, 0.4]), box(2, 4, 0, [0, 1, 0, 1]), box(0, 0, 2, [1, 0, 0, 1])];
        const batches = batchElements(pieces);
        expect(batches).toHaveLength(2);
        const [solid, glass] = batches;
        // Element 0's two pieces, one colour: one run.
        expect(Array.from(solid.ranges)).toEqual([0, 0, 72, 2, 72, 36]);
        expect(Array.from(solid.colors).map(unpackColor).map(c => c.map(v => Math.round(v * 255)))).toEqual([[255, 0, 0, 255], [0, 255, 0, 255]]);
        expect(glass.color[3]).toBeCloseTo(0.4);
        expect(Array.from(glass.ranges)).toEqual([1, 0, 36]);
        expect(packColor([0.2, 0.4, 0.9, 0.4])).toBe(glass.colors[0]);
    });
});

describe('batching pieces as a reader makes them', () => {
    it('makes the batches batchElements makes, and is empty after', () => {
        const pieces = Array.from({ length: 300 }, (_, i) => box(i, (i % 15) * 3, Math.floor(i / 15) * 3, [0.2, (i % 5) / 5, 0.5, i % 7 ? 1 : 0.4]));
        const batcher = new ElementBatcher({ maxVertices: 8 * 40 });
        for (const p of pieces) batcher.add(p);
        batcher.add({ ...box(999, 0, 0), indices: new Uint32Array(0) });
        expect(batcher.pieces).toBe(300);
        expect(batcher.vertices).toBe(2400);
        const streamed = batcher.finish();
        expect(streamed).toEqual(batchElements(pieces, { maxVertices: 8 * 40 }));
        expect(batcher.pieces).toBe(0);
        expect(batcher.finish()).toEqual([]);
    });
});

describe('welding an element\'s duplicate vertices', () => {
    // Two triangles of one square, each with corners of its own (as some readers hand them over): six vertices, two of
    // them twice over, and one with the same place but another normal (kept: it is another vertex of the surface).
    const square = () => ({
        positions: new Float32Array([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 0, 0, 1, 1, 0, 0, 1, 0]),
        normals: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]),
        indices: new Uint32Array([0, 1, 2, 3, 4, 5]),
    });

    it('makes exact duplicates one vertex, the triangles the same', () => {
        const s = square();
        const w = weldVertices(s.positions, s.normals, s.indices)!;
        expect(w.positions.length / 3).toBe(4);
        const corner = (i: number) => Array.from(w.positions.subarray(w.indices[i] * 3, w.indices[i] * 3 + 3));
        expect([0, 1, 2, 3, 4, 5].map(corner)).toEqual([[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 0, 0], [1, 1, 0], [0, 1, 0]]);
        expect(Array.from(w.normals)).toEqual(Array.from({ length: 12 }, (_, i) => (i % 3 === 2 ? 1 : 0)));
    });

    it('keeps a vertex in the same place with another normal, and returns null when nothing repeats', () => {
        const s = square();
        s.normals.set([1, 0, 0], 9);   // vertex 3: the same place as vertex 0, facing another way
        expect(weldVertices(s.positions, s.normals, s.indices)!.positions.length / 3).toBe(5);
        expect(weldVertices(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), new Float32Array(9), new Uint32Array([0, 1, 2]))).toBeNull();
    });

    it('welds within an element, never across two: an element\'s look is written into its own vertices', () => {
        const a = square(), b = square();
        const [batch] = batchElements([
            { element: 0, color: [1, 1, 1, 1], ...a }, { element: 1, color: [1, 1, 1, 1], ...b },
        ]);
        expect(batch.positions.length / 3).toBe(8);
        expect(Array.from(batch.ranges)).toEqual([0, 0, 6, 1, 6, 6]);
        expect(Math.max(...batch.indices.subarray(0, 6))).toBeLessThan(4);
        expect(Math.min(...batch.indices.subarray(6))).toBeGreaterThanOrEqual(4);
    });
});
