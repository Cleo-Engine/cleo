import { describe, expect, it } from 'vitest';
import { groupRangesBy, windWithNormals } from '../src/elements/batchIndices';

// An Element Model batch's index buffer made ready to draw (src/elements/batchIndices.ts): wound with its normals, and
// each element type's triangles put together.

describe('a batch wound with its normals', () => {
    it('turns round a triangle wound against its normals, and leaves the rest', () => {
        const positions = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);
        const normals = new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]);
        const indices = new Uint32Array([0, 1, 2, 0, 2, 1]);
        expect(windWithNormals(positions, normals, indices)).toBe(1);
        expect(Array.from(indices)).toEqual([0, 1, 2, 0, 1, 2]);
    });

    it('does nothing without a normal for every vertex', () => {
        const indices = new Uint32Array([0, 2, 1]);
        expect(windWithNormals(new Float32Array(9), new Float32Array(0), indices)).toBe(0);
        expect(Array.from(indices)).toEqual([0, 2, 1]);
    });
});

describe('a batch grouped by element type', () => {
    // Four elements of a triangle each: types A, B, A, B; then three indices no range names.
    const indices = new Uint32Array([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14]);
    const ranges = new Uint32Array([0, 0, 3, 1, 3, 3, 2, 6, 3, 3, 9, 3]);
    const type = (e: number) => e % 2;

    it('moves each range whole, the groups in order, what no range names last', () => {
        const out = groupRangesBy(indices, ranges, type);
        expect(Array.from(out.indices)).toEqual([0, 1, 2, 6, 7, 8, 3, 4, 5, 9, 10, 11, 12, 13, 14]);
        expect(Array.from(out.ranges)).toEqual([0, 0, 3, 2, 3, 3, 1, 6, 3, 3, 9, 3]);
        expect(out.blocks).toEqual([{ group: 0, start: 0, count: 6 }, { group: 1, start: 6, count: 6 }, { group: -1, start: 12, count: 3 }]);
        expect(out.order).toEqual([0, 2, 1, 3]);
        // The input is left as it was.
        expect(Array.from(ranges)).toEqual([0, 0, 3, 1, 3, 3, 2, 6, 3, 3, 9, 3]);
    });

    it('hands back the same buffer when nothing moves, with its blocks', () => {
        const out = groupRangesBy(indices, ranges, () => 0);
        expect(out.indices).toBe(indices);
        expect(out.ranges).toBe(ranges);
        expect(out.blocks).toEqual([{ group: 0, start: 0, count: 12 }, { group: -1, start: 12, count: 3 }]);
    });

    it('puts ranges of no group after the grouped ones', () => {
        const out = groupRangesBy(indices, ranges, e => (e === 0 ? -1 : 0));
        expect(out.order).toEqual([1, 2, 3, 0]);
        expect(out.blocks.map(b => b.group)).toEqual([0, -1]);
    });

    it('leaves ranges that overlap as they are, one block', () => {
        const overlapping = new Uint32Array([0, 0, 6, 1, 3, 3]);
        const out = groupRangesBy(indices, overlapping, type);
        expect(out.indices).toBe(indices);
        expect(out.blocks).toEqual([{ group: -1, start: 0, count: 15 }]);
    });
});
