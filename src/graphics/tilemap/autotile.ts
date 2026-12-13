// Auto-tiling: a terrain set maps a neighbour bitmask to the tiles that fit it. The masks are the
// standard Wang families — `edge` (4 orthogonal bits), `corner` (4 diagonals), `blob` (all 8, with
// 47-blob normalization). Hexagonal grids always use all six bits whatever the declared kind.

import type { TerrainSet, VariantSet, WangKind } from "./tileset";
export { cellNoise } from "../../core/math";

/**
 * Fold a neighbour-sameness ring into the bitmask a terrain set is keyed by. `same` must be in
 * {@link neighbours} order. The blob case drops any diagonal whose two adjacent edges are not both set,
 * which is what collapses 256 combinations into the 47 that are visually distinct.
 */
export function autoTileMask(kind: WangKind, same: boolean[]): number {
    if (same.length === 6) {
        let m = 0;
        for (let i = 0; i < 6; i++) if (same[i]) m |= 1 << i;
        return m;
    }
    if (kind === 'edge') {
        let m = 0;
        for (let i = 0; i < 4; i++) if (same[i * 2]) m |= 1 << i;      // N, E, S, W
        return m;
    }
    if (kind === 'corner') {
        let m = 0;
        for (let i = 0; i < 4; i++) if (same[i * 2 + 1]) m |= 1 << i;  // NE, SE, SW, NW
        return m;
    }
    let m = 0;
    for (let i = 0; i < 8; i++) {
        if (!same[i]) continue;
        if (i % 2 === 1) {
            // A diagonal only reads as "filled" when the two edges flanking it are filled too.
            const prev = same[(i + 7) % 8];
            const next = same[(i + 1) % 8];
            if (!prev || !next) continue;
        }
        m |= 1 << i;
    }
    return m;
}

/**
 * How far one mask is from another, for a set with no rule for the exact one: each side that differs counts twice a
 * corner (a blob set's odd bits), since a wrong side shows as a seam along a whole edge and a wrong corner as a notch.
 */
export function terrainMaskDistance(kind: WangKind, a: number, b: number): number {
    let d = 0;
    for (let x = (a ^ b) >>> 0, bit = 0; x !== 0; x >>>= 1, bit++) if (x & 1) d += kind === 'blob' && bit % 2 === 1 ? 1 : 2;
    return d;
}

/**
 * The tile to draw for `mask`, or -1 when the set has no tiles at all: one of the exact rule's tiles, else one of the
 * nearest rule's (the fewest sides, then corners, that differ; the lower mask on a tie), so a set that leaves some
 * shapes out still draws its closest tile there rather than punching a hole in the map. An edge-authored set answers
 * a blob mask with its edges' tile, the nearest by a corner or more.
 */
export function bestMatchTile(set: TerrainSet, mask: number, rng: () => number = Math.random): number {
    let list: number[] | undefined = set.tiles[mask];
    if (!list || list.length === 0) {
        list = undefined;
        let best = Infinity, bestKey = Infinity;
        for (const key of Object.keys(set.tiles)) {
            const candidates = set.tiles[Number(key)];
            if (!candidates || candidates.length === 0) continue;
            const k = Number(key);
            const d = terrainMaskDistance(set.kind, mask, k);
            if (d < best || (d === best && k < bestKey)) { best = d; bestKey = k; list = candidates; }
        }
        if (!list) return -1;
    }
    if (list.length === 1) return list[0];
    return list[Math.min(list.length - 1, Math.floor(rng() * list.length))];
}

/** Tile to draw for `mask`, or -1 when the set has nothing at all: {@link bestMatchTile}. */
export function resolveAutoTile(set: TerrainSet, mask: number, rng: () => number = Math.random): number {
    return bestMatchTile(set, mask, rng);
}

/**
 * Draw one tile from a variant set by weight, or -1 when it is empty. A non-positive weight parks a
 * variant without deleting it.
 */
export function pickWeightedVariant(set: VariantSet, rng: () => number = Math.random): number {
    let total = 0;
    for (const t of set.tiles) total += Math.max(0, t.weight);
    if (total <= 0) return set.tiles.length > 0 ? set.tiles[0].index : -1;
    let roll = rng() * total;
    for (const t of set.tiles) {
        roll -= Math.max(0, t.weight);
        if (roll <= 0) return t.index;
    }
    return set.tiles[set.tiles.length - 1].index;
}

