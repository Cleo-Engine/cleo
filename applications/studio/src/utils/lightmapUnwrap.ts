// A mesh's LIGHTMAP uv set made by xatlas (jpcy/xatlas, MIT, through the xatlasjs build): the mesh cut into
// charts, each flattened and packed into [0, 1] with no two overlapping -- what a baked occlusion map is laid out
// in (Geometry.lightmapUVs, engine bake/). The unwrap splits vertices along the charts' seams, so it returns a
// RE-INDEXED mesh: every old attribute is carried through `vertexMap`.
//
// No DOM, no engine import: the same code drives xatlas in the browser (through its worker, features/gi/
// xatlasClient.ts) and in Node (its node build, in tests).

/** The part of xatlasjs' `Api` this uses; through comlink every call returns a promise, so each is awaited. */
export interface XatlasApi {
    createAtlas(): unknown;
    addMesh(indexes: Uint16Array, vertices: Float32Array, normals?: Float32Array | null, coords?: Float32Array | null,
            meshObj?: unknown, useNormals?: boolean, useCoords?: boolean, scale?: number): unknown;
    generateAtlas(chartOptions: object, packOptions: object, returnMeshes?: boolean): unknown;
    destroyAtlas(): unknown;
}

/** What xatlasjs' `generateAtlas` hands back for one mesh. */
interface XatlasMesh {
    index: ArrayLike<number>;
    vertex: { coords1: ArrayLike<number> };
    vertexCount: number;
    oldIndexes: ArrayLike<number>;
}

interface XatlasAtlas {
    width: number;
    height: number;
    atlasCount: number;
    meshes: XatlasMesh[];
}

/** The unwrap of one mesh. */
export interface LightmapUnwrap {
    /** For each NEW vertex, the old vertex it copies. */
    vertexMap: Uint32Array;
    /** The new triangles, over the new vertices. */
    indices: Uint32Array;
    /** The lightmap uvs, 2 a new vertex, in [0, 1]. */
    lightmapUVs: Float32Array;
}

/** xatlasjs passes indices as 16 bits, in and out: a mesh past this many vertices is not unwrapped. */
export const UNWRAP_MAX_VERTICES = 65535;

/**
 * Unwrap `positions` / `indices`. `resolution` is the size the charts are packed for and `padding` the texels
 * between them at that size: a map baked near that resolution has clean edges. Null when the mesh is too big for
 * xatlasjs or xatlas made nothing usable.
 */
export async function unwrapLightmap(api: XatlasApi, positions: Float32Array, indices: Uint32Array,
                                     options: { resolution?: number; padding?: number } = {}): Promise<LightmapUnwrap | null> {
    const vertexCount = positions.length / 3;
    if (vertexCount < 3 || indices.length < 3 || vertexCount > UNWRAP_MAX_VERTICES) return null;
    const resolution = Math.max(16, Math.round(options.resolution ?? 256));
    const padding = Math.max(1, Math.round(options.padding ?? 2));
    await api.createAtlas();
    try {
        const added = await api.addMesh(Uint16Array.from(indices), new Float32Array(positions), null, null, 0, false, false, 1);
        if (!added) return null;
        const atlas = await api.generateAtlas({}, { padding, resolution, bilinear: true, blockAlign: false }, true) as XatlasAtlas;
        const mesh = atlas?.meshes?.[0];
        if (!mesh || mesh.vertexCount > UNWRAP_MAX_VERTICES || atlas.atlasCount !== 1) return null;
        // xatlas normalizes u by the atlas' width and v by its height; a map is square, so put both on its larger
        // side (the charts keep their shape and fill a rectangle at the corner of [0, 1]^2).
        const side = Math.max(atlas.width, atlas.height, 1);
        const su = atlas.width / side, sv = atlas.height / side;
        const count = mesh.vertexCount;
        const lightmapUVs = new Float32Array(count * 2);
        const vertexMap = new Uint32Array(count);
        for (let i = 0; i < count; i++) {
            lightmapUVs[i * 2] = mesh.vertex.coords1[i * 2] * su;
            lightmapUVs[i * 2 + 1] = mesh.vertex.coords1[i * 2 + 1] * sv;
            vertexMap[i] = mesh.oldIndexes[i];
        }
        return { vertexMap, indices: Uint32Array.from(mesh.index), lightmapUVs };
    } finally {
        await api.destroyAtlas();
    }
}

/** Carry a per-vertex attribute (`components` floats a vertex) through an unwrap's `vertexMap`. */
export function remapAttribute(data: ArrayLike<number>, components: number, vertexMap: Uint32Array): Float32Array {
    if (!data || data.length === 0) return new Float32Array(0);
    const out = new Float32Array(vertexMap.length * components);
    for (let i = 0; i < vertexMap.length; i++)
        for (let c = 0; c < components; c++) out[i * components + c] = data[vertexMap[i] * components + c] ?? 0;
    return out;
}

/** The pack resolution an unwrap aims at for a mesh of `worldArea` square units at `density` texels a unit. */
export function unwrapResolution(worldArea: number, density: number): number {
    return Math.min(512, Math.max(32, Math.ceil(Math.sqrt(Math.max(0, worldArea)) * density * 1.25)));
}
