// A terrain tile's heights: a picture whose colours are metres, decoded once into numbers, and read between its pixels.

import type { MapHeightEncoding } from "./sources";

/** A terrain tile's heights, metres above sea level, rows from the north. */
export interface HeightTile {
    size: number;
    data: Float32Array;
    min: number;
    max: number;
}

/** Below this there is no ground (the deepest sea floor is 10,935 m down): how both encodings write "no data". */
const NO_GROUND = -11500;

/** The heights in `rgba` (`size` x `size` pixels, straight from the picture: no colour conversion, no premultiplying). */
export function decodeHeights(rgba: Uint8Array | Uint8ClampedArray, size: number, encoding: MapHeightEncoding): HeightTile {
    const count = size * size;
    const data = new Float32Array(count);
    let min = Infinity, max = -Infinity;
    for (let i = 0, o = 0; i < count; i++, o += 4) {
        const r = rgba[o], g = rgba[o + 1], b = rgba[o + 2];
        let h = encoding === 'mapbox' ? (r * 65536 + g * 256 + b) * 0.1 - 10000 : r * 256 + g + b / 256 - 32768;
        // Nothing measured there, or a picture that is see-through there: sea level.
        if (h < NO_GROUND || (encoding === 'mapbox' && r === 0 && g === 0 && b === 0) || rgba[o + 3] === 0) h = 0;
        data[i] = h;
        if (h < min) min = h;
        if (h > max) max = h;
    }
    return { size, data, min, max };
}

/** The height at `u`, `v` of the tile (0..1 from its north-west corner), between its pixels' centres. */
export function sampleHeight(tile: HeightTile, u: number, v: number): number {
    const last = tile.size - 1;
    const x = Math.min(last, Math.max(0, u * tile.size - 0.5));
    const y = Math.min(last, Math.max(0, v * tile.size - 0.5));
    const x0 = Math.floor(x), y0 = Math.floor(y);
    const x1 = Math.min(last, x0 + 1), y1 = Math.min(last, y0 + 1);
    const fx = x - x0, fy = y - y0;
    const d = tile.data, n = tile.size;
    const top = d[y0 * n + x0] * (1 - fx) + d[y0 * n + x1] * fx;
    const bottom = d[y1 * n + x0] * (1 - fx) + d[y1 * n + x1] * fx;
    return top * (1 - fy) + bottom * fy;
}
