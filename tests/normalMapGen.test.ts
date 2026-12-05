import { describe, expect, it } from 'vitest';
import { generateNormalMap } from '../src/graphics/tilemap/normalMapGen';
import { bevelHeight, distanceToTransparent, luminanceHeight, sobelNormals } from '../src/core/math';

// A tileset's generated normal map (normalMapGen.ts) and the kernels under it (core/math.ts): flat paint faces the
// viewer, a bevel leans out of the shape's transparent edge, and no tile takes a slope from its atlas neighbour.

/** A w x h RGBA image filled by `paint(x, y)`. */
function image(w: number, h: number, paint: (x: number, y: number) => [number, number, number, number]) {
    const data = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data.set(paint(x, y), (y * w + x) * 4);
    return { data, width: w, height: h };
}
const px = (map: Uint8ClampedArray, w: number, x: number, y: number) => Array.from(map.subarray((y * w + x) * 4, (y * w + x) * 4 + 4));
const FLAT = [128, 128, 255, 255];

describe('normal map kernels', () => {
    it('reads luminance times alpha as height', () => {
        const out = luminanceHeight([255, 255, 255, 255, 255, 255, 255, 0, 0, 0, 0, 255], 3, 1, new Float32Array(3));
        expect(out[0]).toBeCloseTo(1);
        expect(out[1]).toBe(0);
        expect(out[2]).toBe(0);
    });

    it('measures the distance to the nearest transparent pixel, never past the block edge', () => {
        const opaque = image(4, 4, () => [255, 255, 255, 255]);
        expect([...distanceToTransparent(opaque.data, 4, 4, new Float32Array(16))].every(d => d === Infinity)).toBe(true);
        const hole = image(5, 1, x => [255, 255, 255, x === 0 ? 0 : 255]);
        expect([...distanceToTransparent(hole.data, 5, 1, new Float32Array(5))]).toEqual([0, 1, 2, 3, 4]);
    });

    it('rounds a bevel from 0 at the edge to 1 at its radius', () => {
        const h = bevelHeight(new Float32Array([0, 1, 2, 3, Infinity]), 3);
        expect(h[0]).toBe(0);
        expect(h[1]).toBeGreaterThan(0.5);
        expect(h[2]).toBeGreaterThan(h[1]);
        expect(h[3]).toBe(1);
        expect(h[4]).toBe(1);
    });

    it('turns a flat field into a normal facing the viewer and a rise into a lean away from it', () => {
        const flat = sobelNormals(new Float32Array(9), 3, 3, 2, new Uint8ClampedArray(36));
        expect(px(flat, 3, 1, 1)).toEqual(FLAT);
        // Rising to the right: the normal leans left (x < 0); rising down the picture: it leans up (y > 0).
        const right = sobelNormals(new Float32Array([0, 0.5, 1, 0, 0.5, 1, 0, 0.5, 1]), 3, 3, 2, new Uint8ClampedArray(36));
        expect(px(right, 3, 1, 1)[0]).toBeLessThan(128);
        expect(px(right, 3, 1, 1)[1]).toBe(128);
        const down = sobelNormals(new Float32Array([0, 0, 0, 0.5, 0.5, 0.5, 1, 1, 1]), 3, 3, 2, new Uint8ClampedArray(36));
        expect(px(down, 3, 1, 1)[1]).toBeGreaterThan(128);
        expect(px(down, 3, 1, 1)[0]).toBe(128);
    });
});

describe('generateNormalMap', () => {
    it('leaves a flat opaque tile facing the viewer, and pixels outside every tile flat', () => {
        const img = image(10, 8, () => [90, 140, 60, 255]);
        const map = generateNormalMap(img, [[0, 0, 8, 8]]);
        for (let y = 0; y < 8; y++) for (let x = 0; x < 10; x++) expect(px(map, 10, x, y)).toEqual(FLAT);
    });

    it('bevels a shape out of its transparent surround: its left edge leans left, its top edge up', () => {
        // An opaque 6x6 square in the middle of a transparent 10x10 tile.
        const img = image(10, 10, (x, y) => [200, 200, 200, x >= 2 && x < 8 && y >= 2 && y < 8 ? 255 : 0]);
        const map = generateNormalMap(img, [[0, 0, 10, 10]], { bevel: 2, detail: 0, strength: 2 });
        expect(px(map, 10, 2, 5)[0]).toBeLessThan(128);
        expect(px(map, 10, 7, 5)[0]).toBeGreaterThan(128);
        expect(px(map, 10, 5, 2)[1]).toBeGreaterThan(128);
        expect(px(map, 10, 5, 7)[1]).toBeLessThan(128);
        // The middle is past the bevel: flat.
        expect(px(map, 10, 5, 5)).toEqual(FLAT);
    });

    it('never takes a slope from the neighbouring tile', () => {
        // Two 4x4 tiles side by side, one white and one black: in one image that is a cliff at x = 4.
        const img = image(8, 4, x => x < 4 ? [255, 255, 255, 255] : [0, 0, 0, 255]);
        const map = generateNormalMap(img, [[0, 0, 4, 4], [4, 0, 4, 4]], { detail: 1 });
        for (let y = 0; y < 4; y++) for (let x = 0; x < 8; x++) expect(px(map, 8, x, y)).toEqual(FLAT);
    });

    it('follows regions of any size and clips them to the image', () => {
        const img = image(6, 6, (x, y) => [255, 255, 255, x >= 1 && x < 4 && y >= 1 && y < 4 ? 255 : 0]);
        const map = generateNormalMap(img, [[0, 0, 5, 5], [4, 4, 9, 9]], { bevel: 1, detail: 0, strength: 2 });
        expect(map.length).toBe(6 * 6 * 4);
        expect(px(map, 6, 1, 2)[0]).toBeLessThan(128);
    });
});
