// An Element Model batch's index buffer made ready to draw (src/core/scene/nodes/elementModelNode.ts `_addChunk`), on a
// copy, so the data it came from (and what saves it) stays as it was:
//
//  - wound with its normals: a triangle whose corners run against its vertices' normals is turned round. A BIM tool's
//    mirrored placement flips the winding of what it places and not the normals, and a batch is drawn from both sides
//    (a ceiling's two faces both face down in many files), where a face lights by its winding: a mirrored beam wound
//    inward would light from inside, dark;
//  - grouped by element type: the elements of each type made one run of the buffer, so a batch draws one range a type
//    with that type's material (`groupRangesBy`). Vertices never move, so what reads them by vertex (the element
//    states, the runs, the ghost sharing the geometry) is unchanged.

import { QUANTIZED_VERTEX_BYTES } from './quantizedVertices';

/**
 * Turn round, in place, every triangle of `indices` whose face (by its corners' order) points away from the sum of its
 * corners' normals. Nothing is done without normals for every vertex; a triangle with no area, or normals that cancel,
 * is left as it is. Returns how many were turned.
 */
export function windWithNormals(positions: ArrayLike<number>, normals: ArrayLike<number>, indices: Uint32Array): number {
    if (!normals.length || normals.length !== positions.length) return 0;
    return wind(positions, 3, normals, 3, indices);
}

/** {@link windWithNormals} for quantized vertices (quantizedVertices.ts), read where they lie. */
export function windQuantized(vertices: Uint8Array, indices: Uint32Array): number {
    if (!vertices.byteLength) return 0;
    const own = vertices.byteOffset % 2 === 0 ? vertices : vertices.slice();
    return wind(new Uint16Array(own.buffer, own.byteOffset, own.byteLength >> 1), QUANTIZED_VERTEX_BYTES / 2,
                new Int8Array(own.buffer, own.byteOffset + 8, own.byteLength - 8), QUANTIZED_VERTEX_BYTES, indices);
}

/** Vertex `v`'s position is at `v * ps` of `positions`, its normal at `v * ns` of `normals`. */
function wind(positions: ArrayLike<number>, ps: number, normals: ArrayLike<number>, ns: number, indices: Uint32Array): number {
    let turned = 0;
    for (let t = 0; t + 2 < indices.length; t += 3) {
        const ia = indices[t], ib = indices[t + 1], ic = indices[t + 2];
        const a = ia * ps, b = ib * ps, c = ic * ps, na = ia * ns, nb = ib * ns, nc = ic * ns;
        const ux = positions[b] - positions[a], uy = positions[b + 1] - positions[a + 1], uz = positions[b + 2] - positions[a + 2];
        const vx = positions[c] - positions[a], vy = positions[c + 1] - positions[a + 1], vz = positions[c + 2] - positions[a + 2];
        const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
        const sx = normals[na] + normals[nb] + normals[nc];
        const sy = normals[na + 1] + normals[nb + 1] + normals[nc + 1];
        const sz = normals[na + 2] + normals[nb + 2] + normals[nc + 2];
        if (nx * sx + ny * sy + nz * sz < 0) {
            indices[t + 1] = ic;
            indices[t + 2] = ib;
            turned++;
        }
    }
    return turned;
}

/** A run of a batch's index buffer that holds one group's elements (or, `group` -1, indices no range names). */
export interface IndexBlock {
    group: number;
    start: number;
    count: number;
}

/**
 * The batch's index buffer with each group's elements together: `ranges` ([element, first index, count] triples by
 * first index) moved as wholes, the groups in ascending order (`groupOf` an element's group, -1 for none) and each
 * group's ranges in the order they were, then any indices no range names. Returns the buffer and ranges (still by first
 * index), new ones only when something moved, the buffer's blocks, one a group, and `order`: where each range came
 * from (`order[k]` the index the k-th range had, for what is kept by range, as its colour). Ranges that overlap (a
 * batch no importer makes) are left as they are, the whole buffer one ungrouped block.
 */
export function groupRangesBy(indices: Uint32Array, ranges: Uint32Array, groupOf: (element: number) => number):
    { indices: Uint32Array; ranges: Uint32Array; blocks: IndexBlock[]; order: number[] } {
    const n = Math.floor(ranges.length / 3);
    const identity = Array.from({ length: n }, (_, i) => i);
    const whole = { indices, ranges, blocks: indices.length ? [{ group: -1, start: 0, count: indices.length }] : [], order: identity };
    const order = identity.slice();
    const groups = new Int32Array(n);
    for (let i = 0; i < n; i++) { const g = groupOf(ranges[i * 3]); groups[i] = Number.isInteger(g) && g >= 0 ? g : -1; }
    // Ungrouped ranges after every group, as the indices no range names are.
    const key = (i: number) => (groups[i] < 0 ? Number.MAX_SAFE_INTEGER : groups[i]);
    order.sort((a, b) => key(a) - key(b) || a - b);

    // What no range covers, kept in order at the end.
    const gaps: [number, number][] = [];
    let at = 0;
    for (let i = 0; i < n; i++) {
        const start = ranges[i * 3 + 1], end = start + ranges[i * 3 + 2];
        if (start < at || end > indices.length) return whole;
        if (start > at) gaps.push([at, start - at]);
        at = end;
    }
    if (at < indices.length) gaps.push([at, indices.length - at]);

    const outIndices = new Uint32Array(indices.length);
    const outRanges = new Uint32Array(ranges.length);
    const blocks: IndexBlock[] = [];
    let write = 0, moved = false;
    const block = (group: number, count: number) => {
        const last = blocks[blocks.length - 1];
        if (last && last.group === group && last.start + last.count === write) last.count += count;
        else blocks.push({ group, start: write, count });
    };
    for (let k = 0; k < n; k++) {
        const i = order[k];
        const start = ranges[i * 3 + 1], count = ranges[i * 3 + 2];
        if (start !== write) moved = true;
        outIndices.set(indices.subarray(start, start + count), write);
        outRanges[k * 3] = ranges[i * 3];
        outRanges[k * 3 + 1] = write;
        outRanges[k * 3 + 2] = count;
        block(groups[i], count);
        write += count;
    }
    for (const [start, count] of gaps) {
        if (start !== write) moved = true;
        outIndices.set(indices.subarray(start, start + count), write);
        block(-1, count);
        write += count;
    }
    return moved ? { indices: outIndices, ranges: outRanges, blocks, order } : { indices, ranges, blocks, order: identity };
}
