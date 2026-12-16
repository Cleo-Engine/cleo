// How densely a node's points lie on the surfaces they were measured on, for sizing them on screen. An octree level's
// nominal spacing is only the closest its points may be: where a scan is sparse (a far wall, ground at a low angle), a
// fine node holds the few points its ancestors had no room for, and points sized by its level would leave holes.
//
// Measured, not stored: one pass over a node's points as it is read, a fraction of a millisecond.

import { POINT_STRIDE } from './container';

/** Cells a side of the finest grid the surface is measured with. */
const GRID = 32;
/** Points a cell must hold on average before its count says how many lie on that much surface. */
const ENOUGH = 4;
/** A tilted surface crosses more cells than a level one of the same area: the mean of the two. */
const TILT = 0.85;

const bits = new Uint8Array(GRID * GRID * GRID);

/** Points per square metre of surface in a node's `bytes`, whose cube is `size` across (0 for none). */
export function surfaceDensity(bytes: Uint8Array, size: number): number {
    const count = Math.floor(bytes.byteLength / POINT_STRIDE);
    if (count === 0 || !(size > 0)) return 0;
    // The high byte of each coordinate is enough: a cell is 2048 quantization steps, or more on a coarser grid.
    for (let grid = GRID, shift = 3; ; grid >>= 1, shift++) {
        const cells = grid * grid * grid;
        bits.fill(0, 0, cells);
        let occupied = 0;
        for (let i = 0, o = 1; i < count; i++, o += POINT_STRIDE) {
            const cell = (bytes[o] >> shift) + grid * ((bytes[o + 2] >> shift) + grid * (bytes[o + 4] >> shift));
            if (bits[cell] === 0) { bits[cell] = 1; occupied++; }
        }
        // Too few points a cell: each has one to itself, and the count says nothing yet. Coarser.
        if (count >= occupied * ENOUGH || grid <= 2) {
            const side = size / grid;
            return count / (occupied * side * side * TILT);
        }
    }
}
