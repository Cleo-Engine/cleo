// A tileset's normal map made from its own atlas: what a lit tilemap layer or a lit sprite bends its light with
// (Tileset.normalTextureId) when nobody painted one. Each tile is worked on alone, its edges clamped, so a tile
// never takes a slope from its neighbour in the atlas and tiles that meet in a map meet flat.
//
// The height comes from two places: a BEVEL rising from the tile's transparent pixels (a crate, a coin, a ledge's
// lip stands out of the wall behind it), and DETAIL from the paint's brightness (mortar between bricks sinks, a
// highlight stands up). A fully opaque tile has no bevel, so a floor of grass tiles is lit by its detail alone. The
// detail is the brightness STRETCHED over each tile's own range, darkest paint to brightest, so dark art (a night
// dungeon's bricks) gets the same relief as bright art.

import { bevelHeight, distanceToTransparent, luminanceHeight, sobelNormals } from "../../core/math";

/** How a normal map is made from an atlas. */
export interface NormalMapOptions {
    /** How far in from a transparent edge the bevel rises, in pixels. 0 for no bevel. */
    bevel: number;
    /** How much of the height is the paint's brightness (0..1); the rest is the bevel. */
    detail: number;
    /** How many pixels tall a full rise in height is: steeper slopes, stronger shading. */
    strength: number;
}

export const DEFAULT_NORMAL_MAP_OPTIONS: Readonly<NormalMapOptions> = { bevel: 3, detail: 0.4, strength: 2 };

/** Less of a brightness range than this (about four steps of 255) is paint without detail: flat. */
const FLAT_RANGE = 4 / 255;

/**
 * Stretch luminance heights over the range the tile's OPAQUE pixels span (in place): its darkest paint 0, its
 * brightest 1. Transparent pixels stay 0. A tile of one flat colour comes out 1 wherever it is opaque.
 */
function stretchOverOpaque(heights: Float32Array, rgba: ArrayLike<number>): void {
    let lo = Infinity, hi = -Infinity;
    for (let i = 0; i < heights.length; i++) {
        if (rgba[i * 4 + 3] < 128) continue;
        lo = Math.min(lo, heights[i]); hi = Math.max(hi, heights[i]);
    }
    const range = hi - lo;
    for (let i = 0; i < heights.length; i++) {
        if (rgba[i * 4 + 3] < 128) { heights[i] = 0; continue; }
        heights[i] = range < FLAT_RANGE ? 1 : Math.min(1, Math.max(0, (heights[i] - lo) / range));
    }
}

/** An image's pixels as ImageData has them: RGBA bytes, row by row from the top. */
export interface PixelImage {
    readonly data: ArrayLike<number>;
    readonly width: number;
    readonly height: number;
}

/** A tile's pixel rectangle in the atlas: x, y, width, height. */
export type PixelRect = readonly [number, number, number, number];

/**
 * The normal map of `image` cut into `rects` (a tileset's tiles or regions), as RGBA bytes the size of the image.
 * Pixels in no rect (margins, spacing) are flat: (128, 128, 255, 255). Rects are clipped to the image.
 */
export function generateNormalMap(image: PixelImage, rects: readonly PixelRect[],
                                  options: Partial<NormalMapOptions> = {}): Uint8ClampedArray {
    const o = { ...DEFAULT_NORMAL_MAP_OPTIONS, ...options };
    const detail = Math.min(1, Math.max(0, o.detail));
    const { width: W, height: H } = image;
    const out = new Uint8ClampedArray(W * H * 4);
    for (let i = 0; i < out.length; i += 4) { out[i] = 128; out[i + 1] = 128; out[i + 2] = 255; out[i + 3] = 255; }

    let block = new Uint8ClampedArray(0), lum = new Float32Array(0), dist = new Float32Array(0), normals = new Uint8ClampedArray(0);
    for (const rect of rects) {
        const x0 = Math.max(0, Math.floor(rect[0])), y0 = Math.max(0, Math.floor(rect[1]));
        const x1 = Math.min(W, Math.floor(rect[0] + rect[2])), y1 = Math.min(H, Math.floor(rect[1] + rect[3]));
        const w = x1 - x0, h = y1 - y0;
        if (w <= 0 || h <= 0) continue;
        const n = w * h;
        if (lum.length < n) {
            block = new Uint8ClampedArray(n * 4); lum = new Float32Array(n); dist = new Float32Array(n);
            normals = new Uint8ClampedArray(n * 4);
        }
        // Copy the tile out, so every kernel sees its edges as the block's and clamps there.
        for (let y = 0; y < h; y++) {
            const src = ((y0 + y) * W + x0) * 4;
            for (let k = 0; k < w * 4; k++) block[y * w * 4 + k] = image.data[src + k];
        }
        const l = luminanceHeight(block, w, h, lum.subarray(0, n));
        stretchOverOpaque(l, block);
        const heights = o.bevel > 0 ? bevelHeight(distanceToTransparent(block, w, h, dist.subarray(0, n)), o.bevel) : null;
        if (heights) for (let i = 0; i < n; i++) heights[i] = heights[i] * (1 - detail) + l[i] * detail;
        else for (let i = 0; i < n; i++) l[i] *= detail;
        sobelNormals(heights ?? l, w, h, o.strength, normals);
        for (let y = 0; y < h; y++) {
            const dst = ((y0 + y) * W + x0) * 4;
            for (let k = 0; k < w * 4; k++) out[dst + k] = normals[y * w * 4 + k];
        }
    }
    return out;
}
