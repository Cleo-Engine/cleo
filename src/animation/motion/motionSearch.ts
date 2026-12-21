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
    /**
     * Only frames of the databases in this mask, bits over `MotionTable.databaseNames` (a merged set's); 0 allows every
     * database.
     */
    databaseMask?: number;
    /** Frames in [skipFrom, skipTo] are left out (the stretch being played, around where it is). */
    skipFrom?: number;
    skipTo?: number;
    /** More frame windows `[from, to]` left out: what played a moment ago (a motion player's reselect history). */
    skips?: readonly (readonly [number, number])[];
    /** A cost to beat: frames no better than this are not returned. */
    bestCost?: number;
    /**
     * The value each of the table's attributes is matched against (a motion state's parameters), in the table's
     * order; NaN, or absent, leaves that attribute out.
     */
    attributes?: ArrayLike<number>;
}

/** What frame `f` costs beyond its features: its bias, and how far its attributes are from the ones asked for. */
export function frameExtra(table: MotionTable, f: number, attributes?: ArrayLike<number>): number {
    let c = table.frameBias?.[f] ?? 0;
    const A = table.attributes?.length ?? 0;
    if (A && attributes) {
        const defs = table.settings.attributes;
        for (let a = 0; a < A; a++) {
            const q = attributes[a];
            if (!(q === q) || defs[a].weight === 0) continue;
            const x = (table.values[f * A + a] - q) / defs[a].scale;
            c += defs[a].weight * x * x;
        }
    }
    return c;
}

// The least cost beyond the features any frame within a box could have: its least bias, and per attribute the
// distance from the asked value to the box's span of values.
function boxExtra(table: MotionTable, bias: Float32Array, values: Float32Array, box: number, attributes?: ArrayLike<number>): number {
    let c = bias[box];
    if (!Number.isFinite(c)) c = 0;
    const A = table.attributes.length;
    if (A && attributes) {
        const defs = table.settings.attributes;
        for (let a = 0; a < A; a++) {
            const q = attributes[a];
            if (!(q === q) || defs[a].weight === 0) continue;
            const lo = values[(box * A + a) * 2], hi = values[(box * A + a) * 2 + 1];
            const x = (q < lo ? lo - q : q > hi ? q - hi : 0) / defs[a].scale;
            c += defs[a].weight * x * x;
        }
    }
    return c;
}

/** Whether a search must weigh more than the features: a bias, or an attribute asked for. */
function hasExtra(table: MotionTable, attributes?: ArrayLike<number>): boolean {
    if (table.anyBias) return true;
    if (!attributes || !table.attributes?.length) return false;
    for (let a = 0; a < table.attributes.length; a++) if (attributes[a] === attributes[a]) return true;
    return false;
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

/** The squared distance of `query` from frame `f`, group by group (for a debugger), with its bias and attributes. */
export function frameCostByGroup(table: MotionTable, query: ArrayLike<number>, f: number, attributes?: ArrayLike<number>): { name: string; cost: number }[] {
    const o = f * table.dims;
    const out = table.groups.map(g => {
        let c = 0;
        for (let d = g.offset; d < g.offset + g.size; d++) { const x = table.features[o + d] - query[d]; c += x * x; }
        return { name: g.name, cost: c };
    });
    const bias = table.frameBias?.[f] ?? 0;
    if (bias) out.push({ name: 'bias', cost: bias });
    const attrs = frameExtra(table, f, attributes) - bias;
    if (attrs) out.push({ name: 'attributes', cost: attrs });
    return out;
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

/**
 * Whether frame `f` keeps the tags in `mask` for the table's tag tail: a stretch tag ending within it is no frame to
 * switch to, as the last moments of a stretch are not. Searchable frames are that far from their stretch's end, so the
 * frame looked at is in the same stretch.
 */
function tagsHold(table: MotionTable, f: number, mask: number): boolean {
    const ahead = f + (table.tagTail ?? 0);
    return (table.frameTags[ahead < table.frames ? ahead : table.frames - 1] & mask) !== 0;
}

/** Whether frame `f` lies in one of the windows. */
function skipped(skips: readonly (readonly [number, number])[], f: number): boolean {
    for (const w of skips) if (f >= w[0] && f <= w[1]) return true;
    return false;
}

/** The nearest searchable frame to `query` that the options allow. */
export function searchMotion(table: MotionTable, query: ArrayLike<number>, opts: MotionSearchOptions = {}): MotionMatch {
    const { dims, frames, features: F, searchable, frameTags, boxes } = table;
    const mask = opts.tagMask ?? 0;
    const dbMask = table.frameDatabases && table.databaseNames?.length ? (opts.databaseMask ?? 0) : 0;
    const frameDatabases = table.frameDatabases;
    const skipFrom = opts.skipFrom ?? -1, skipTo = opts.skipTo ?? -2;
    const skips = opts.skips?.length ? opts.skips : null;
    let best = opts.bestCost ?? Infinity;
    let bestFrame = -1;
    // A bias or an attribute adds to a frame's cost, and to a box's least cost: none (the usual case) costs nothing.
    const extra = hasExtra(table, opts.attributes) && !!boxes.smallBias;
    const attrs = opts.attributes;
    const largeCount = Math.ceil(frames / BOX_LARGE);
    for (let L = 0; L < largeCount; L++) {
        if (!boxes.largeSearchable[L] || (mask && !(boxes.largeTags[L] & mask)) || (dbMask && !(boxes.largeDatabases[L] & dbMask))) continue;
        const lx = extra ? boxExtra(table, boxes.largeBias, boxes.largeValues, L, attrs) : 0;
        if (lx + boxBound(boxes.largeMin, boxes.largeMax, L, dims, query, best - lx) >= best) continue;
        const smallFrom = L * (BOX_LARGE / BOX_SMALL);
        const smallTo = Math.min(Math.ceil(frames / BOX_SMALL), smallFrom + BOX_LARGE / BOX_SMALL);
        for (let S = smallFrom; S < smallTo; S++) {
            if (!boxes.smallSearchable[S] || (mask && !(boxes.smallTags[S] & mask)) || (dbMask && !(boxes.smallDatabases[S] & dbMask))) continue;
            const sx = extra ? boxExtra(table, boxes.smallBias, boxes.smallValues, S, attrs) : 0;
            if (sx + boxBound(boxes.smallMin, boxes.smallMax, S, dims, query, best - sx) >= best) continue;
            const fTo = Math.min(frames, (S + 1) * BOX_SMALL);
            for (let f = S * BOX_SMALL; f < fTo; f++) {
                if (!searchable[f] || (mask && (!(frameTags[f] & mask) || !tagsHold(table, f, mask))) || (f >= skipFrom && f <= skipTo)) continue;
                if ((dbMask && !(frameDatabases[f] & dbMask)) || (skips && skipped(skips, f))) continue;
                const o = f * dims;
                let c = extra ? frameExtra(table, f, attrs) : 0;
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
    const dbMask = table.databaseNames?.length ? (opts.databaseMask ?? 0) : 0;
    const skipFrom = opts.skipFrom ?? -1, skipTo = opts.skipTo ?? -2;
    let best = opts.bestCost ?? Infinity, bestFrame = -1;
    for (let f = 0; f < table.frames; f++) {
        if (!table.searchable[f] || (mask && (!(table.frameTags[f] & mask) || !tagsHold(table, f, mask))) || (f >= skipFrom && f <= skipTo)) continue;
        if ((dbMask && !(table.frameDatabases[f] & dbMask)) || (opts.skips && skipped(opts.skips, f))) continue;
        const c = frameCost(table, query, f) + frameExtra(table, f, opts.attributes);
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
export function setQueryTrajectory(table: MotionTable, query: Float32Array, positions: ArrayLike<number>, directions: ArrayLike<number>, history?: ArrayLike<number>): void {
    const T = table.settings.trajectory.times.length;
    const o = table.trajectoryOffset;
    for (let i = 0; i < 2 * T; i++) {
        query[o + i] = ((positions[i] ?? 0) - table.mean[o + i]) * table.scale[o + i];
        const j = o + 2 * T + i;
        query[j] = ((directions[i] ?? 0) - table.mean[j]) * table.scale[j];
    }
    // Where it was (x, z per second back, furthest first); without one known, the frame's own stays in the query.
    const h = table.historyOffset ?? -1;
    if (h < 0 || !history) return;
    const H = 2 * table.settings.trajectory.history.length;
    for (let i = 0; i < H && i < history.length; i++) query[h + i] = (history[i] - table.mean[h + i]) * table.scale[h + i];
}
