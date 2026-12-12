// ---------------------------------------------------------------------------------------------------
// A vertex's bone influences as the skinned shaders read them: four (joint, weight) pairs, `vec4<i32>` ids and
// `vec4<f32>` weights. A glTF can give eight (JOINTS_1 / WEIGHTS_1, which Character Creator, Daz and Blender write
// for faces and hands); each vertex keeps its four strongest, renormalized to sum to 1. Reading only the first four
// instead (packBoneStreams scales them up to a whole) hands a vertex whose strongest bone sits in the second set to
// whatever bones the first set names: a cheek follows the jaw's neighbour, not the cheek bone.
//
// GPU-free on purpose: tested on its own (tests/jointInfluences.test.ts).
// ---------------------------------------------------------------------------------------------------

/** Joint ids as the skinned shader binds them: a Float32Array, integer accessor types widened and float ones floored. */
export function jointIdsOf(data: ArrayLike<number>): Float32Array {
    const out = new Float32Array(data.length);
    const floor = data instanceof Float32Array || data instanceof Float64Array;
    for (let i = 0; i < data.length; i++) out[i] = floor ? Math.floor(data[i]) : data[i];
    return out;
}

/**
 * Each vertex's four strongest of the eight influences `joints0`/`weights0` and `joints1`/`weights1` give (four
 * per vertex each), strongest first, weights renormalized to sum to 1. A vertex whose weights are all zero keeps
 * zeros (the shader then draws it unskinned, as it would have). Without a second set, the first is returned as is.
 */
export function strongestInfluences(joints0: ArrayLike<number>, weights0: ArrayLike<number>,
                                    joints1?: ArrayLike<number> | null, weights1?: ArrayLike<number> | null):
                                    { jointIndices: Float32Array; jointWeights: Float32Array } {
    const ids0 = jointIdsOf(joints0);
    if (!joints1 || !weights1) return { jointIndices: ids0, jointWeights: Float32Array.from(weights0) };
    const ids1 = jointIdsOf(joints1);
    const vertices = Math.floor(Math.min(ids0.length, weights0.length) / 4);
    const second = Math.floor(Math.min(ids1.length, weights1.length) / 4);
    const jointIndices = new Float32Array(vertices * 4);
    const jointWeights = new Float32Array(vertices * 4);
    const id = new Float32Array(8), w = new Float32Array(8);
    for (let v = 0; v < vertices; v++) {
        let n = 0;
        for (let k = 0; k < 4; k++) { id[n] = ids0[v * 4 + k]; w[n] = weights0[v * 4 + k]; n++; }
        if (v < second) for (let k = 0; k < 4; k++) { id[n] = ids1[v * 4 + k]; w[n] = weights1[v * 4 + k]; n++; }
        // The four strongest, by selection: eight entries, so a sort would only cost more.
        let total = 0;
        for (let slot = 0; slot < 4; slot++) {
            let best = -1;
            for (let i = 0; i < n; i++) if (w[i] > 0 && (best < 0 || w[i] > w[best])) best = i;
            if (best < 0) break;
            jointIndices[v * 4 + slot] = id[best];
            jointWeights[v * 4 + slot] = w[best];
            total += w[best];
            w[best] = -1;
        }
        if (total > 0) for (let slot = 0; slot < 4; slot++) jointWeights[v * 4 + slot] /= total;
    }
    return { jointIndices, jointWeights };
}
