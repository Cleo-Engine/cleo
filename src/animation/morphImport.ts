/**
 * Morphs through an import: the weld that renumbers a mesh's vertices, and the normal deltas a file left out.
 * Shared by the import worker (Studio's importJobs) and Loader.assembleGltfModels so both routes agree.
 */
import { Geometry } from '../core/geometry';
import { deriveNormalDeltas, morphSignature, remapMorphTargets, type MorphTargets } from './morphTargets';

export interface WeldedMesh {
    geometry: Geometry;
    jointIndices?: Float32Array;
    jointWeights?: Float32Array;
    morphs: MorphTargets | null;
}

/**
 * {@link Geometry.weldSmoothWith} carrying a mesh's joint attributes and morphs: the joints as attributes, the
 * morphs by a per-vertex signature in the weld key (corners that move differently are never shared) and then
 * renumbered through the weld's `sourceOf`.
 */
export function weldWithMorphs(raw: Geometry, creaseDeg: number,
                               joints: { indices: Float32Array; weights: Float32Array } | null,
                               morphs: MorphTargets | null): WeldedMesh {
    const attributes: { data: ArrayLike<number>; components: number }[] = [];
    if (joints) attributes.push({ data: joints.indices, components: 4 }, { data: joints.weights, components: 4 });
    if (morphs) attributes.push({ data: morphSignature(morphs, raw.vertexCount), components: 2 });
    const welded = raw.weldSmoothWith(creaseDeg, attributes);
    return {
        geometry: welded.geometry,
        ...(joints ? { jointIndices: welded.attributes[0], jointWeights: welded.attributes[1] } : {}),
        morphs: morphs ? remapMorphTargets(morphs, welded.sourceOf, welded.geometry.vertexCount) : null,
    };
}

/** `morphs` with normal deltas measured from `geometry` for every morph that has none. */
export function completeMorphNormals(geometry: { positions: ArrayLike<number>; indices: ArrayLike<number> },
                                     morphs: MorphTargets): MorphTargets {
    return deriveNormalDeltas(geometry.positions, geometry.indices, morphs);
}
