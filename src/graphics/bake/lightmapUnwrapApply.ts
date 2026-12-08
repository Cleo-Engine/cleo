// A lightmap unwrap (bake/occlusionBakeFormat.ts OcclusionUnwrap) applied to a mesh: every attribute carried to the
// new vertices through the vertex map, the new triangles (in the same order, so submesh ranges still hold) and the
// lightmap uv set. Pure.

import { Geometry } from '../../core/geometry';
import type { OcclusionUnwrap } from './occlusionBakeFormat';

function remap(data: Float32Array, components: number, vertexMap: Uint32Array): Float32Array {
    if (data.length === 0) return data;
    const out = new Float32Array(vertexMap.length * components);
    for (let i = 0; i < vertexMap.length; i++)
        for (let c = 0; c < components; c++) out[i * components + c] = data[vertexMap[i] * components + c] ?? 0;
    return out;
}

/** Meshes made by {@link applyLightmapUnwrap}, and the (keyed) unwrap each was made with. */
const applied = new WeakMap<Geometry, OcclusionUnwrap>();

/**
 * The unwrap `geometry` was made with by {@link applyLightmapUnwrap}, when it was given a keyed one: a bake made
 * again over a mesh a previous bake unwrapped carries the same unwrap, so the asset (which never had the uvs)
 * still loads into it.
 */
export function appliedLightmapUnwrap(geometry: Geometry): OcclusionUnwrap | null {
    return applied.get(geometry) ?? null;
}

/**
 * `geometry` re-indexed by `unwrap`, with its lightmap uv set. Tangents are carried (not recomputed): the
 * surface and its texture uvs are the same.
 */
export function applyLightmapUnwrap(geometry: Geometry, unwrap: Pick<OcclusionUnwrap, 'vertexMap' | 'indices' | 'lightmapUVs'> & { key?: string }): Geometry {
    const m = unwrap.vertexMap;
    const haveTangents = geometry.tangents.length > 0 && geometry.bitangents.length > 0;
    const out = new Geometry(remap(geometry.positions, 3, m), remap(geometry.normals, 3, m), remap(geometry.uvs, 2, m),
        remap(geometry.tangents, 3, m), remap(geometry.bitangents, 3, m), new Uint32Array(unwrap.indices), !haveTangents);
    out.setLightmapUVs(new Float32Array(unwrap.lightmapUVs));
    if (typeof unwrap.key === 'string') applied.set(out, unwrap as OcclusionUnwrap);
    return out;
}
