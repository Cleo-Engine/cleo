import type { MotionTable } from './motionBake';
import { BOX_LARGE, BOX_SMALL } from './motionBake';

// ---------------------------------------------------------------------------
// The search: the frame whose features are nearest a query, by squared distance over the (already scaled)
// features. Exhaustive in result, not in work: runs of 64 and 16 frames carry the bounds of their features, and a
// run whose bound is already worse than the best frame found is skipped whole. Pure.
// ---------------------------------------------------------------------------

/** What a search may pick from. */
export interface MotionSearchOptions {
    /** Only frames sharing a tag with this mask; 0 allows every frame. */
    tagMask?: number;
    /** Frames in [skipFrom, skipTo] are left out (the stretch being played, around where it is). */
    skipFrom?: number;
    skipTo?: number;
    /** A cost to beat: frames no better than this are not returned. */
    bestCost?: number;
}

export interface MotionMatch {
    /** The frame found, or -1 when nothing beats `bestCost`. */
    frame: number;
    cost: number;
}

/** The squared distance of `query` from frame `f`. */
export function frameCost(table: MotionTable, query: ArrayLike<number>, f: number): number {
    const dims = table.dims, F = table.features, o = f * dims;
    let c = 0;
    for (let d = 0; d < dims; d++) { const x = F[o + d] - query[d]; c += x * x; }
    return c;
}

/** The squared distance of `query` from frame `f`, group by group (for a debugger). */
export function frameCostByGroup(table: MotionTable, query: ArrayLike<number>, f: number): { name: string; cost: number }[] {
    const o = f * table.dims;
    return table.groups.map(g => {
        let c = 0;
        for (let d = g.offset; d < g.offset + g.size; d++) { const x = table.features[o + d] - query[d]; c += x * x; }
        return { name: g.name, cost: c };
    });
}

// The least cost any frame within a box could have: per feature, the distance from the query to the box's span.
function boxBound(min: Float32Array, max: Float32Array, box: number, dims: number, query: ArrayLike<number>, limit: number): number {
    const o = box * dims;
    let c = 0;
    for (let d = 0; d < dims; d++) {
        const q = query[d], lo = min[o + d], hi = max[o + d];
        const x = q < lo ? lo - q : q > hi ? q - hi : 0;
        c += x * x;
        if (c >= limit) return c;
    }
    return c;
}

/** The nearest searchable frame to `query` that the options allow. */
export function searchMotion(table: MotionTable, query: ArrayLike<number>, opts: MotionSearchOptions = {}): MotionMatch {
    const { dims, frames, features: F, searchable, frameTags, boxes } = table;
    const mask = opts.tagMask ?? 0;
    const skipFrom = opts.skipFrom ?? -1, skipTo = opts.skipTo ?? -2;
    let best = opts.bestCost ?? Infinity;
    let bestFrame = -1;
    const largeCount = Math.ceil(frames / BOX_LARGE);
    for (let L = 0; L < largeCount; L++) {
        if (!boxes.largeSearchable[L] || (mask && !(boxes.largeTags[L] & mask))) continue;
        if (boxBound(boxes.largeMin, boxes.largeMax, L, dims, query, best) >= best) continue;
        const smallFrom = L * (BOX_LARGE / BOX_SMALL);
        const smallTo = Math.min(Math.ceil(frames / BOX_SMALL), smallFrom + BOX_LARGE / BOX_SMALL);
        for (let S = smallFrom; S < smallTo; S++) {
            if (!boxes.smallSearchable[S] || (mask && !(boxes.smallTags[S] & mask))) continue;
            if (boxBound(boxes.smallMin, boxes.smallMax, S, dims, query, best) >= best) continue;
            const fTo = Math.min(frames, (S + 1) * BOX_SMALL);
            for (let f = S * BOX_SMALL; f < fTo; f++) {
                if (!searchable[f] || (mask && !(frameTags[f] & mask)) || (f >= skipFrom && f <= skipTo)) continue;
                const o = f * dims;
                let c = 0;
                for (let d = 0; d < dims; d++) {
                    const x = F[o + d] - query[d];
                    c += x * x;
                    if (c >= best) break;
                }
                if (c < best) { best = c; bestFrame = f; }
            }
        }
    }
    return { frame: bestFrame, cost: bestFrame >= 0 ? best : Infinity };
}

/** The same search over every frame with no pruning: what {@link searchMotion} must agree with. */
export function searchMotionBrute(table: MotionTable, query: ArrayLike<number>, opts: MotionSearchOptions = {}): MotionMatch {
    const mask = opts.tagMask ?? 0;
    const skipFrom = opts.skipFrom ?? -1, skipTo = opts.skipTo ?? -2;
    let best = opts.bestCost ?? Infinity, bestFrame = -1;
    for (let f = 0; f < table.frames; f++) {
        if (!table.searchable[f] || (mask && !(table.frameTags[f] & mask)) || (f >= skipFrom && f <= skipTo)) continue;
        const c = frameCost(table, query, f);
        if (c < best) { best = c; bestFrame = f; }
    }
    return { frame: bestFrame, cost: bestFrame >= 0 ? best : Infinity };
}

/** The mask of the table's tags named in `names` (unknown names add nothing); 0 when none is named. */
export function motionTagMask(table: Pick<MotionTable, 'tags'>, names: readonly string[] | undefined): number {
    let m = 0;
    for (const n of names ?? []) { const i = table.tags.indexOf(n); if (i >= 0) m |= 1 << i; }
    return m;
}

/**
 * Write the trajectory part of a query, in place: `positions` and `directions` are `[x, z]` per trajectory time in
 * the character's frame (x across, z ahead), raw; they are centred and scaled as the table's are.
 */
export function setQueryTrajectory(table: MotionTable, query: Float32Array, positions: ArrayLike<number>, directions: ArrayLike<number>): void {
    const T = table.settings.trajectory.times.length;
    const o = table.trajectoryOffset;
    for (let i = 0; i < 2 * T; i++) {
        query[o + i] = ((positions[i] ?? 0) - table.mean[o + i]) * table.scale[o + i];
        const j = o + 2 * T + i;
        query[j] = ((directions[i] ?? 0) - table.mean[j]) * table.scale[j];
    }
}
