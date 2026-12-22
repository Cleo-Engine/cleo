// An Element Model batch's vertices as the GPU holds them (src/elements/quantizedVertices.ts): how far off they are,
// that batches meet, and that the layout says what was written.
import { describe, it, expect } from 'vitest';
import { MAX_QUANTIZED_EXTENT, MAX_QUANTIZED_STEP, QUANTIZED_VERTEX_BYTES, quantizedFrameOf, quantizeVertices, type QuantizedFrame } from '../src/elements/quantizedVertices';
import { batchElements, type ElementPiece } from '../src/elements/batchElements';
import { quantizedElementLayout } from '../src/graphics/rhi/vertexLayouts';
import { vertexFormatSize } from '../src/graphics/rhi/types';

const read = (data: Float32Array, v: number, f: QuantizedFrame) => {
    const words = new Uint16Array(data.buffer);
    return [0, 1, 2].map(a => f.origin[a] + (words[v * 6 + a] / 65535) * f.size);
};
/** A triangle of element `element` from (x, 0, 0), `width` metres long. */
const piece = (element: number, x: number, width = 1): ElementPiece => ({
    element, color: [0.5, 0.5, 0.5, 1], positions: new Float32Array([x, 0, 0, x + width, 0, 0, x, 1, 0]),
    normals: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]), indices: new Uint32Array([0, 1, 2]),
});

describe('quantized element vertices', () => {
    it('are within half a millimetre at the widest a batch can be, and closer in a smaller one', () => {
        for (const extent of [MAX_QUANTIZED_EXTENT, 40, 7.3, 0.2, 0]) {
            const min = [-103.217, 4.0371, 77.7], positions = new Float32Array(3000), normals = new Float32Array(3000);
            for (let i = 0; i < 3000; i++) positions[i] = min[i % 3] + ((i * 7919) % 1000) / 999 * extent;
            const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
            for (let i = 0; i < 3000; i++) { lo[i % 3] = Math.min(lo[i % 3], positions[i]); hi[i % 3] = Math.max(hi[i % 3], positions[i]); }
            // Rounding to float32 can push the widest box a hair past the limit: the box asked for is what matters here.
            const frame = quantizedFrameOf(lo, hi.map((h, a) => Math.min(h, lo[a] + MAX_QUANTIZED_EXTENT)))!;
            const data = quantizeVertices(positions, normals, frame), step = frame.size / 65535;
            expect(step).toBeLessThanOrEqual(MAX_QUANTIZED_STEP);
            let worst = 0;
            for (let v = 0; v < 1000; v++) read(data, v, frame).forEach((p, a) => { worst = Math.max(worst, Math.abs(p - positions[v * 3 + a])); });
            expect(worst).toBeLessThanOrEqual(step * 0.51);
        }
    });

    it('leaves a box too wide, or none at all, to floats', () => {
        expect(quantizedFrameOf([0, 0, 0], [MAX_QUANTIZED_EXTENT + 0.01, 1, 1])).toBeNull();
        expect(quantizedFrameOf([Infinity, 0, 0], [-Infinity, 0, 0])).toBeNull();
        expect(quantizedFrameOf([NaN, 0, 0], [1, 1, 1])).toBeNull();
    });

    it('puts a corner two batches of one step share in the same place', () => {
        const a = quantizedFrameOf([0.0123, 0, 0], [50.017, 3, 3])!, b = quantizedFrameOf([50.017, 0, 0], [100.2, 3, 3])!;
        expect(a.size).toBe(b.size);
        const corner = [50.017, 1.2345, 2.7182], n = [0, 1, 0];
        expect(read(quantizeVertices(corner, n, a), 0, a)[1]).toBeCloseTo(read(quantizeVertices(corner, n, b), 0, b)[1], 9);
        expect(read(quantizeVertices(corner, n, a), 0, a)[0]).toBeCloseTo(read(quantizeVertices(corner, n, b), 0, b)[0], 9);
    });

    it('keeps a normal\'s direction within half a degree, whatever its length', () => {
        const frame = quantizedFrameOf([0, 0, 0], [1, 1, 1])!;
        for (let i = 0; i < 500; i++) {
            const t = i * 2.399963, z = 1 - (2 * i + 1) / 500, r = Math.sqrt(1 - z * z), n = [Math.cos(t) * r, Math.sin(t) * r, z];
            const bytes = new Int8Array(quantizeVertices([0, 0, 0], n.map(c => c * 3), frame).buffer, 8, 3);
            const cos = (bytes[0] * n[0] + bytes[1] * n[1] + bytes[2] * n[2]) / Math.hypot(...bytes);
            expect(Math.acos(Math.min(1, cos)) * 180 / Math.PI).toBeLessThan(0.5);
        }
    });

    it('is described by the layout its buffer is drawn with', () => {
        const layout = quantizedElementLayout([{ name: 'a_elementState', location: 6 }, { name: 'a_normal', location: 1 }, { name: 'a_position', location: 0 }]);
        expect(layout.arrayStride).toBe(QUANTIZED_VERTEX_BYTES);
        expect(layout.attributes.map(a => [a.name, a.shaderLocation, a.offset, vertexFormatSize(a.format)]).sort())
            .toEqual([['a_normal', 1, 8, 4], ['a_position', 0, 0, 8]]);
    });
});

describe('batches made to be quantized', () => {
    it('are split until each is narrow enough, with nothing lost', () => {
        const batches = batchElements(Array.from({ length: 300 }, (_, i) => piece(i, i)));
        expect(batches.length).toBeGreaterThan(4);
        expect(batches.length).toBeLessThan(10);
        for (const b of batches) expect(quantizedFrameOf(b.min, b.max)).not.toBeNull();
        expect(batches.reduce((n, b) => n + b.indices.length, 0)).toBe(900);
    });

    it('put pieces wider than that apart, together, so their neighbours are still quantized', () => {
        const batches = batchElements([piece(0, 0), piece(1, 5, 200), piece(2, 10), piece(3, 8, 90)]);
        expect(batches.map(b => [Array.from(b.ranges.filter((_, i) => i % 3 === 0)), quantizedFrameOf(b.min, b.max) !== null]))
            .toEqual([[[0, 2], true], [[1, 3], false]]);
    });
});
