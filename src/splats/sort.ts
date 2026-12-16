// Back to front order of the splats a capture draws, for the alpha blending that draws them: a counting sort on the
// splats' distance along the view, quantized to 16 bits between the nearest and the farthest. Runs in the sort
// worker (splatSortWorker.ts), or on the main thread where there is none; the GPU draws the last order it got
// while the next is worked out. Where the GPU can sort (WebGPU), the renderer sorts there instead (render/splats.ts).
//
// Counting sort, not a comparison sort: two passes over the splats and one over 65536 buckets, whatever the view,
// which keeps a two-million-splat capture at a few milliseconds a sort.

import { SPLAT_PAGE } from './container';

/** Distinct depths the sort tells apart. */
export const SORT_BUCKETS = 65536;

/** Scratch the sort reuses between calls (grown as the splats drawn grow). */
export interface SortScratch {
    keys: Uint16Array;
    counts: Uint32Array;
    depths: Float32Array;
}

export function sortScratch(count: number): SortScratch {
    return { keys: new Uint16Array(count), counts: new Uint32Array(SORT_BUCKETS), depths: new Float32Array(count) };
}

/**
 * One node's splats as the sort sees them: their centres (x, y, z, opacity), and the renderer's pages they sit in,
 * one a SPLAT_PAGE splats: splat j is drawn as `pages[j / SPLAT_PAGE] * SPLAT_PAGE + j % SPLAT_PAGE`.
 */
export interface SortSet {
    centres: Float32Array;
    count: number;
    pages: ArrayLike<number>;
}

/**
 * Write into `order` the drawn indices of every splat of `sets`, far to near along `forward` from `eye`, both in the
 * splats' own frame. Returns how many were written (every splat of every set: those behind the eye sort first, as
 * the farthest, and the vertex stage drops them).
 */
export function sortSplatSets(sets: readonly SortSet[], eye: readonly number[], forward: readonly number[],
                              order: Uint32Array, scratch: SortScratch): number {
    const { keys, counts, depths } = scratch;
    const ex = eye[0], ey = eye[1], ez = eye[2];
    const fx = forward[0], fy = forward[1], fz = forward[2];
    let min = Infinity, max = -Infinity, total = 0;
    for (const set of sets) {
        const c = set.centres;
        for (let j = 0; j < set.count; j++, total++) {
            const o = j * 4;
            const d = (c[o] - ex) * fx + (c[o + 1] - ey) * fy + (c[o + 2] - ez) * fz;
            depths[total] = d;
            if (d < min) min = d;
            if (d > max) max = d;
        }
    }
    counts.fill(0);
    const range = max - min;
    const scale = range > 0 ? (SORT_BUCKETS - 1) / range : 0;
    // Far to near: the farthest takes key 0.
    for (let i = 0; i < total; i++) {
        const k = Math.floor((max - depths[i]) * scale);
        keys[i] = k;
        counts[k]++;
    }
    let at = 0;
    for (let k = 0; k < SORT_BUCKETS; k++) { const c = counts[k]; counts[k] = at; at += c; }
    let i = 0;
    for (const set of sets) {
        const pages = set.pages;
        for (let j = 0; j < set.count; j++, i++) {
            order[counts[keys[i]]++] = pages[(j / SPLAT_PAGE) | 0] * SPLAT_PAGE + (j % SPLAT_PAGE);
        }
    }
    return total;
}
