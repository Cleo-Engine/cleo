// Back to front order of a splat capture's splats, for the alpha blending that draws them: a counting sort on the
// splats' distance along the view, quantized to 16 bits between the nearest and the farthest. Runs in the sort
// worker (splatSortWorker.ts), or on the main thread where there is none; the GPU draws the last order it got
// while the next is worked out.
//
// Counting sort, not a comparison sort: two passes over the splats and one over 65536 buckets, whatever the view,
// which keeps a two-million-splat capture at a few milliseconds a sort.

/** Distinct depths the sort tells apart. */
export const SORT_BUCKETS = 65536;

/** Scratch the sort reuses between calls (sized for the capture on first use). */
export interface SortScratch {
    keys: Uint16Array;
    counts: Uint32Array;
    depths: Float32Array;
}

export function sortScratch(count: number): SortScratch {
    return { keys: new Uint16Array(count), counts: new Uint32Array(SORT_BUCKETS), depths: new Float32Array(count) };
}

/**
 * Write into `order` (count entries) the splat indices far to near along `forward` from `eye`, both in the splats'
 * own frame. `centres` holds `stride` floats a splat, x y z first. Returns how many splats lie in front of the
 * eye (all of them are written; those behind sort first, as the farthest, and the vertex stage drops them).
 */
export function sortSplats(centres: Float32Array, stride: number, count: number,
                           eye: readonly number[], forward: readonly number[],
                           order: Uint32Array, scratch: SortScratch): number {
    const { keys, counts, depths } = scratch;
    const ex = eye[0], ey = eye[1], ez = eye[2];
    const fx = forward[0], fy = forward[1], fz = forward[2];
    let min = Infinity, max = -Infinity, ahead = 0;
    for (let i = 0; i < count; i++) {
        const o = i * stride;
        const d = (centres[o] - ex) * fx + (centres[o + 1] - ey) * fy + (centres[o + 2] - ez) * fz;
        depths[i] = d;
        if (d > 0) ahead++;
        if (d < min) min = d;
        if (d > max) max = d;
    }
    counts.fill(0);
    const range = max - min;
    const scale = range > 0 ? (SORT_BUCKETS - 1) / range : 0;
    // Far to near: the farthest takes key 0.
    for (let i = 0; i < count; i++) {
        const k = Math.floor((max - depths[i]) * scale);
        keys[i] = k;
        counts[k]++;
    }
    let at = 0;
    for (let k = 0; k < SORT_BUCKETS; k++) { const c = counts[k]; counts[k] = at; at += c; }
    for (let i = 0; i < count; i++) order[counts[keys[i]]++] = i;
    return ahead;
}
