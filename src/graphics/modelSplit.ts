import { Geometry } from '../core/geometry';
import { Model, Submesh } from './model';
import { AnimatedModel } from '../animation/animatedModel';
import type { SkinnedClothData } from '../physics/cloth/skinnedClothData';
import { compactMorphTargets } from '../animation/morphTargets';

// Splitting a merged mesh: the reverse of modelMerge.ts. A merged model is ONE geometry drawn in index
// ranges (`submeshes`), one material each; cutting a range out means keeping only the vertices its
// triangles reference, renumbered, with every per-vertex attribute — joint weights included — compacted
// the same way. A skinned piece keeps its skin as is: joint indices are skin-space, never per-part.

const EMPTY = new Float32Array(0);

/** The ranges a model draws: its submeshes, or the whole index buffer as one. */
export function drawRanges(model: { geometry: Geometry; submeshes: Submesh[] }): Submesh[] {
    return model.submeshes.length ? model.submeshes : [{ start: 0, count: model.geometry.indices.length }];
}

/** The plain arrays of a compacted geometry. GL-free, so the arithmetic is testable on its own. */
export interface CompactedRanges {
    positions: Float32Array;
    normals: Float32Array;
    uvs: Float32Array;
    tangents: Float32Array;
    bitangents: Float32Array;
    /** The lightmap uv set, empty when the source has none. */
    lightmapUVs: Float32Array;
    indices: Uint32Array;
    jointIndices: Float32Array | null;
    jointWeights: Float32Array | null;
    /** The kept ranges' new positions in `indices`, in the order given. */
    submeshes: Submesh[];
    /** Per source vertex, its new index, or -1 when no kept triangle uses it. */
    vertexMap: Int32Array;
}

/**
 * Keep only `ranges` of `geometry`: the vertices their triangles use, renumbered in first-use order (so
 * a vertex two kept ranges share stays shared), every attribute carried, and the ranges laid end to end.
 */
export function compactRanges(geometry: Geometry, ranges: Submesh[],
                              jointIndices: Float32Array | null = null,
                              jointWeights: Float32Array | null = null): CompactedRanges {
    const src = geometry.indices;
    const remap = new Map<number, number>();
    const order: number[] = [];
    let total = 0;
    for (const r of ranges) total += r.count;
    const indices = new Uint32Array(total);
    const submeshes: Submesh[] = [];
    let w = 0;
    for (const r of ranges) {
        submeshes.push({ start: w, count: r.count });
        for (let i = r.start; i < r.start + r.count; i++) {
            const old = src[i];
            let fresh = remap.get(old);
            if (fresh === undefined) { fresh = order.length; remap.set(old, fresh); order.push(old); }
            indices[w++] = fresh;
        }
    }
    const vertexMap = new Int32Array(Math.floor(geometry.positions.length / 3)).fill(-1);
    for (let v = 0; v < order.length; v++) if (order[v] < vertexMap.length) vertexMap[order[v]] = v;
    const gather = (attr: ArrayLike<number> | null | undefined, size: number): Float32Array => {
        if (!attr || attr.length === 0) return EMPTY;
        const out = new Float32Array(order.length * size);
        for (let v = 0; v < order.length; v++)
            for (let k = 0; k < size; k++) out[v * size + k] = attr[order[v] * size + k] ?? 0;
        return out;
    };
    return {
        positions: gather(geometry.positions, 3),
        normals: gather(geometry.normals, 3),
        uvs: gather(geometry.uvs, 2),
        tangents: gather(geometry.tangents, 3),
        bitangents: gather(geometry.bitangents, 3),
        lightmapUVs: geometry.hasLightmapUVs ? gather(geometry.lightmapUVs, 2) : EMPTY,
        indices,
        jointIndices: jointIndices ? gather(jointIndices, 4) : null,
        jointWeights: jointWeights ? gather(jointWeights, 4) : null,
        submeshes,
        vertexMap,
    };
}

/**
 * A skinned model's cloth after its vertices were renumbered by {@link compactRanges}: each listed vertex
 * that is still there under its new number, with its weight (and backstop); null when none is left.
 */
export function remapSkinnedCloth(cloth: SkinnedClothData | null, vertexMap: Int32Array): SkinnedClothData | null {
    if (!cloth) return null;
    const vertices: number[] = [];
    const weights: number[] = [];
    const backstops: number[] = [];
    cloth.vertices.forEach((v, i) => {
        const fresh = v < vertexMap.length ? vertexMap[v] : -1;
        if (fresh < 0) return;
        vertices.push(fresh);
        weights.push(cloth.weights[i] ?? 0);
        if (cloth.backstops) backstops.push(cloth.backstops[i] ?? 0);
    });
    if (!vertices.length) return null;
    const out: SkinnedClothData = { ...cloth, vertices, weights };
    if (cloth.backstops) out.backstops = backstops;
    else delete out.backstops;
    if (cloth.colliders) out.colliders = cloth.colliders.map(c => ({ ...c, a: [...c.a], b: [...c.b] }));
    return out;
}

/**
 * The bounding box of `ranges` of a geometry: every vertex their triangles use, in the geometry's own
 * space. Null when the ranges hold no triangle. GL-free, so it reads plain arrays.
 */
export function rangeBounds(geometry: { positions: ArrayLike<number>; indices: ArrayLike<number> },
                            ranges: readonly Submesh[]): { min: [number, number, number]; max: [number, number, number] } | null {
    const p = geometry.positions, idx = geometry.indices;
    const min: [number, number, number] = [Infinity, Infinity, Infinity];
    const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
    let any = false;
    for (const r of ranges) {
        const end = Math.min(idx.length, r.start + r.count);
        for (let i = Math.max(0, r.start); i < end; i++) {
            const o = idx[i] * 3;
            if (o + 2 >= p.length) continue;
            for (let k = 0; k < 3; k++) {
                const v = p[o + k];
                if (v < min[k]) min[k] = v;
                if (v > max[k]) max[k] = v;
            }
            any = true;
        }
    }
    return any ? { min, max } : null;
}

/** Build a model of the same kind as `source` from kept range indices `keep` (into `drawRanges`). */
function rebuild(source: Model | AnimatedModel, keep: number[]): Model | AnimatedModel {
    const ranges = drawRanges(source);
    const animated = source instanceof AnimatedModel;
    const c = compactRanges(source.geometry, keep.map(i => ranges[i]),
        animated ? (source as AnimatedModel).jointIndices : null,
        animated ? (source as AnimatedModel).jointWeights : null);
    // Tangents were carried, not recomputed: the source's are already right for these vertices.
    const haveTangents = c.tangents.length > 0 && c.bitangents.length > 0;
    const geometry = new Geometry(c.positions, c.normals, c.uvs, c.tangents, c.bitangents, c.indices, !haveTangents);
    if (c.lightmapUVs.length) geometry.setLightmapUVs(c.lightmapUVs);
    const materials = keep.map(i => source.materials[i] ?? source.materials[0]);
    // One range is a whole-buffer draw: no submesh list, exactly as an unmerged model has.
    const submeshes = keep.length > 1 ? c.submeshes : [];
    if (animated) {
        const a = source as AnimatedModel;
        const model = new AnimatedModel(geometry, materials, a.skin ?? undefined, c.jointIndices ?? undefined,
            c.jointWeights ?? undefined, a.animations, submeshes);
        // The cloth names vertices by number, and those numbers just changed.
        model.skinnedCloth = remapSkinnedCloth(a.skinnedCloth, c.vertexMap);
        // So do the morphs' (a morph left with no vertex in these ranges is dropped, with its default).
        model.morphTargets = a.morphTargets ? compactMorphTargets(a.morphTargets, c.vertexMap) : null;
        const kept = new Set(model.morphTargets?.names ?? []);
        model.morphDefaults = Object.fromEntries(Object.entries(a.morphDefaults).filter(([name]) => kept.has(name)));
        return model;
    }
    return new Model(geometry, materials, submeshes);
}

/** `indices` checked against `model`'s ranges, without repeats, in ascending order. */
function checkIndices(model: Model | AnimatedModel, indices: readonly number[]): number[] {
    const n = drawRanges(model).length;
    for (const index of indices)
        if (!Number.isInteger(index) || index < 0 || index >= n)
            throw new RangeError(`sub-mesh ${index} does not exist (the model has ${n})`);
    return [...new Set(indices)].sort((a, b) => a - b);
}

/** Sub-meshes `indices` of `model` as a model of their own: their materials, only their vertices. */
export function extractSubmeshes(model: Model | AnimatedModel, indices: readonly number[]): Model | AnimatedModel {
    const keep = checkIndices(model, indices);
    if (!keep.length) throw new RangeError('no sub-mesh to extract');
    return rebuild(model, keep);
}

/** `model` without sub-meshes `indices`; the others keep their order and materials. One must be left. */
export function withoutSubmeshes(model: Model | AnimatedModel, indices: readonly number[]): Model | AnimatedModel {
    const drop = new Set(checkIndices(model, indices));
    const n = drawRanges(model).length;
    const keep = Array.from({ length: n }, (_, i) => i).filter(i => !drop.has(i));
    if (!keep.length) throw new RangeError(n < 2 ? 'cannot remove the only sub-mesh' : 'cannot remove every sub-mesh');
    return rebuild(model, keep);
}

/** Sub-mesh `index` of `model` as a model of its own: its material, only its vertices. */
export function extractSubmesh(model: Model | AnimatedModel, index: number): Model | AnimatedModel {
    return extractSubmeshes(model, [index]);
}

/** `model` without sub-mesh `index`; the others keep their order and materials. Needs two or more. */
export function withoutSubmesh(model: Model | AnimatedModel, index: number): Model | AnimatedModel {
    return withoutSubmeshes(model, [index]);
}
