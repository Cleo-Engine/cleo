import { describe, it, expect } from 'vitest';
import { jointIdsOf, strongestInfluences } from '../src/animation/jointInfluences';

// The skinned shaders read four influences a vertex. A glTF of a Character Creator or Daz figure gives eight on its
// face and hands (JOINTS_1 / WEIGHTS_1); reading only the first four handed those vertices to the wrong bones.

describe('strongestInfluences', () => {
    it('keeps the four strongest of eight, strongest first, renormalized', () => {
        const { jointIndices, jointWeights } = strongestInfluences(
            [1, 2, 3, 4], [0.05, 0.3, 0.05, 0.1],
            [5, 6, 7, 8], [0.2, 0.02, 0.25, 0.03]);
        expect(Array.from(jointIndices)).toEqual([2, 7, 5, 4]);
        const kept = 0.3 + 0.25 + 0.2 + 0.1;
        expect(jointWeights[0]).toBeCloseTo(0.3 / kept, 6);
        expect(jointWeights[3]).toBeCloseTo(0.1 / kept, 6);
        expect(jointWeights.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 6);
    });

    it('works vertex by vertex, and leaves a vertex with no weight at zero', () => {
        const { jointIndices, jointWeights } = strongestInfluences(
            [0, 0, 0, 0, 9, 1, 0, 0], [0, 0, 0, 0, 0.5, 0.5, 0, 0],
            [0, 0, 0, 0, 3, 0, 0, 0], [0, 0, 0, 0, 0, 0, 0, 0]);
        expect(Array.from(jointWeights.subarray(0, 4))).toEqual([0, 0, 0, 0]);
        expect(Array.from(jointIndices.subarray(4, 6))).toEqual([9, 1]);
        expect(Array.from(jointWeights.subarray(4))).toEqual([0.5, 0.5, 0, 0]);
    });

    it('returns the first four as they are without a second set', () => {
        const { jointIndices, jointWeights } = strongestInfluences(new Uint16Array([3, 1, 0, 0]), new Float32Array([0.7, 0.2, 0, 0]));
        expect(jointIndices).toBeInstanceOf(Float32Array);
        expect(Array.from(jointIndices)).toEqual([3, 1, 0, 0]);
        expect(Array.from(jointWeights)).toEqual([0.7, 0.2, 0, 0].map(Math.fround));
    });

    it('floors float joint ids and widens integer ones', () => {
        expect(Array.from(jointIdsOf(new Float32Array([1.9, 101.2])))).toEqual([1, 101]);
        expect(Array.from(jointIdsOf(new Uint16Array([300, 2])))).toEqual([300, 2]);
    });
});
