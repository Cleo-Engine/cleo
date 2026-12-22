import { vec3 } from "gl-matrix";
import { BVH } from "./bvh";
import { dequantizeNormals, dequantizePositions, readQuantizedPosition, QUANTIZED_VERTEX_BYTES, type QuantizedFrame } from "../elements/quantizedVertices";
import { add3, cross3, dot3, normalize3, scale3, sub3 } from "./math";
// A leaf: decoding an image needs nothing else from graphics (see imageLoad.ts).
import { imageToArray } from "../graphics/imageLoad";

/** Anything the constructor accepts for a vertex attribute: flat typed/plain arrays, or the legacy
 *  array-of-tuples shape. */
export type AttributeInput = Float32Array | number[] | number[][] | readonly (readonly number[])[];
export type IndexInput = Uint32Array | Uint16Array | number[];

/**
 * Flattens any accepted attribute shape into a `Float32Array` of `count * stride` floats. A
 * `Float32Array` passes through untouched — no copy — so a worker's transferable is used directly.
 */
function toFlat(input: AttributeInput | undefined, stride: number): Float32Array {
    if (!input || (input as ArrayLike<unknown>).length === 0) return EMPTY_F32;
    if (input instanceof Float32Array) return input;

    const arr = input as ArrayLike<unknown>;
    // Legacy nested shape: [[x,y,z], [x,y,z], ...] (elements may themselves be Float32Array(3)).
    if (typeof arr[0] === 'object' && arr[0] !== null) {
        const nested = input as ArrayLike<ArrayLike<number>>;
        const out = new Float32Array(nested.length * stride);
        for (let i = 0; i < nested.length; i++) {
            const v = nested[i];
            for (let c = 0; c < stride; c++) out[i * stride + c] = v[c];
        }
        return out;
    }
    // Already flat, but a plain number[].
    return new Float32Array(input as number[]);
}

const EMPTY_F32 = new Float32Array(0);
const EMPTY_U32 = new Uint32Array(0);
const NO_ATTRIBUTES: ReadonlySet<string> = new Set();

type V3 = [number, number, number];
type V2 = [number, number];

// The regular icosahedron as three golden rectangles: 12 vertices (unnormalized) and 20 faces, wound CCW from
// outside. The source of `Icosahedron`, `Icosphere` and, as its dual, `Dodecahedron`.
const GOLDEN = (1 + Math.sqrt(5)) / 2;
const ICOSAHEDRON_VERTICES: readonly V3[] = [
    [-1, GOLDEN, 0], [1, GOLDEN, 0], [-1, -GOLDEN, 0], [1, -GOLDEN, 0],
    [0, -1, GOLDEN], [0, 1, GOLDEN], [0, -1, -GOLDEN], [0, 1, -GOLDEN],
    [GOLDEN, 0, -1], [GOLDEN, 0, 1], [-GOLDEN, 0, -1], [-GOLDEN, 0, 1],
];
const ICOSAHEDRON_FACES: readonly (readonly [number, number, number])[] = [
    [0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11],
    [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8],
    [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9],
    [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1],
];

/**
 * Vertex data for a mesh, stored as **flat typed arrays** (`positions[i*3 + 0..2]`) — the shape
 * `Mesh.create` uploads and the only shape a worker can transfer. The constructor also accepts the
 * legacy array-of-tuples shape, normalising it to flat on the way in.
 */
export class Geometry {
    // The positions and normals as given, or, of quantized vertices (`fromQuantized`), empty: `_positions` and `_normals`
    // then read them back out of `_packed`.
    private _floatPositions: Float32Array = EMPTY_F32;
    private _floatNormals: Float32Array = EMPTY_F32;
    private _packed: { bytes: Uint8Array; words: Uint16Array; frame: QuantizedFrame } | null = null;
    private _unpacked: WeakRef<{ positions: Float32Array; normals: Float32Array }> | null = null;
    private _uvs: Float32Array;
    private _tangents!: Float32Array;
    private _bitangents!: Float32Array;
    private readonly _indices: Uint32Array;
    /**
     * The LIGHTMAP uv set (a second uv set): every triangle its own place in [0, 1], no two overlapping, what a
     * baked occlusion map is laid out in (graphics/bake/). Empty when the mesh has none. Not a constructor
     * argument: set it with {@link setLightmapUVs}.
     */
    private _lightmapUVs: Float32Array = EMPTY_F32;
    private _bvh?: BVH;
    private _boundingSphere?: { center: vec3; radius: number };
    private _boundingBox?: { min: vec3; max: vec3 };

    constructor(
        positions: AttributeInput = EMPTY_F32,
        normals: AttributeInput = EMPTY_F32,
        uvs: AttributeInput = EMPTY_F32,
        tangents: AttributeInput = EMPTY_F32,
        bitangents: AttributeInput = EMPTY_F32,
        indices: IndexInput = EMPTY_U32,
        calculateTangents: boolean = true
    ) {
        this._positions = toFlat(positions, 3);
        this._normals = toFlat(normals, 3);
        this._uvs = toFlat(uvs, 2);
        this._tangents = toFlat(tangents, 3);
        this._bitangents = toFlat(bitangents, 3);
        this._indices = indices instanceof Uint32Array ? indices : Uint32Array.from(indices as ArrayLike<number>);

        if ((this._tangents.length === 0 || this._bitangents.length === 0) && calculateTangents)
            this._calculateTangents();
    }

    /**
     * A geometry whose vertices are quantized (elements/quantizedVertices.ts): `bytes` is held as it is, and is what is
     * uploaded. {@link positions} and {@link normals} are read back out of it when asked for, and let go of when nothing
     * holds them: read one vertex with {@link readPosition}. No other attribute, and no tangent frame.
     */
    public static fromQuantized(bytes: Uint8Array, frame: QuantizedFrame, indices: IndexInput): Geometry {
        const geometry = new Geometry(EMPTY_F32, EMPTY_F32, EMPTY_F32, EMPTY_F32, EMPTY_F32, indices, false);
        const own = bytes.byteOffset % 4 === 0 ? bytes : bytes.slice();
        geometry._packed = { bytes: own, words: new Uint16Array(own.buffer, own.byteOffset, own.byteLength >> 1), frame };
        geometry.quantizedFrame = frame;
        return geometry;
    }

    private get _positions(): Float32Array { return this._packed ? this._unpack().positions : this._floatPositions; }
    private set _positions(v: Float32Array) { this._floatPositions = v; }
    private get _normals(): Float32Array { return this._packed ? this._unpack().normals : this._floatNormals; }
    private set _normals(v: Float32Array) { this._floatNormals = v; }

    private _unpack(): { positions: Float32Array; normals: Float32Array } {
        const known = this._unpacked?.deref();
        if (known) return known;
        const { bytes, frame } = this._packed!;
        const made = { positions: dequantizePositions(bytes, frame), normals: dequantizeNormals(bytes) };
        this._unpacked = new WeakRef(made);
        return made;
    }

    /** Hold floats from now on: before anything writes the vertices in place. */
    private _unpackForGood(): void {
        if (!this._packed) return;
        const { positions, normals } = this._unpack();
        this._floatPositions = positions;
        this._floatNormals = normals;
        this._packed = null;
        this._unpacked = null;
        this.quantizedFrame = null;
    }

    /** The quantized vertices, ready to upload; null when this geometry holds floats. */
    public get quantizedVertices(): Float32Array | null {
        const p = this._packed;
        return p ? new Float32Array(p.bytes.buffer, p.bytes.byteOffset, p.bytes.byteLength >> 2) : null;
    }

    /** Vertex `v`'s position into `out`, without reading the others back when they are quantized. */
    public readPosition(v: number, out: { [i: number]: number }): void {
        if (this._packed) { readQuantizedPosition(this._packed.words, this._packed.frame, v, out); return; }
        const p = this._floatPositions;
        out[0] = p[v * 3]; out[1] = p[v * 3 + 1]; out[2] = p[v * 3 + 2];
    }

    /**
     * Concatenate several geometries into one, returning the merged geometry and the index range each
     * input occupies in it — the ranges a multi-material {@link Model} draws one at a time.
     *
     * Two invariants:
     *  - **Index offsetting.** Each part's indices address its own vertices, so they shift by the number
     *    of vertices already emitted. `_indices` is a `Uint32Array`, so passing 65k vertices is safe.
     *  - **Attribute presence.** `getData` drops an attribute whose array is empty, which silently
     *    changes the interleaved stride. If ANY part has an attribute, every part must contribute its
     *    slot — parts that lack it are zero-padded — or the merged vertex buffer desyncs.
     *
     * Vertices are copied verbatim, with no transform baked in. A caller merging STATIC parts that sit
     * at different transforms has to bake them first.
     */
    public static merge(parts: Geometry[]): { geometry: Geometry; ranges: { start: number; count: number }[] } {
        if (parts.length === 0) return { geometry: new Geometry(), ranges: [] };
        if (parts.length === 1)
            return { geometry: parts[0], ranges: [{ start: 0, count: parts[0].indices.length }] };

        const totalVertices = parts.reduce((n, p) => n + p.vertexCount, 0);
        const totalIndices = parts.reduce((n, p) => n + p.indices.length, 0);

        // An attribute is carried only if at least one part has it; parts missing it are zero-filled.
        // Lightmap uvs are the exception: they are kept only when EVERY part has them (a zero-filled part would
        // overlap the others' charts), each part's charts moved into a cell of their own.
        const lightmap = parts.every(p => p.hasLightmapUVs) ? new Float32Array(totalVertices * 2) : null;
        const cells = Math.ceil(Math.sqrt(parts.length));
        const wants = {
            normals: parts.some(p => p.normals.length > 0),
            uvs: parts.some(p => p.uvs.length > 0),
            tangents: parts.some(p => p.tangents.length > 0),
            bitangents: parts.some(p => p.bitangents.length > 0),
        };
        const positions = new Float32Array(totalVertices * 3);
        const normals = wants.normals ? new Float32Array(totalVertices * 3) : EMPTY_F32;
        const uvs = wants.uvs ? new Float32Array(totalVertices * 2) : EMPTY_F32;
        const tangents = wants.tangents ? new Float32Array(totalVertices * 3) : EMPTY_F32;
        const bitangents = wants.bitangents ? new Float32Array(totalVertices * 3) : EMPTY_F32;
        const indices = new Uint32Array(totalIndices);

        const ranges: { start: number; count: number }[] = [];
        let vertexBase = 0;
        let indexBase = 0;
        for (const part of parts) {
            positions.set(part.positions, vertexBase * 3);
            if (wants.normals && part.normals.length) normals.set(part.normals, vertexBase * 3);
            if (wants.uvs && part.uvs.length) uvs.set(part.uvs, vertexBase * 2);
            if (wants.tangents && part.tangents.length) tangents.set(part.tangents, vertexBase * 3);
            if (wants.bitangents && part.bitangents.length) bitangents.set(part.bitangents, vertexBase * 3);
            if (lightmap) {
                const k = ranges.length, scale = 1 / cells;
                const ox = (k % cells) * scale, oy = Math.floor(k / cells) * scale;
                const L = part.lightmapUVs;
                for (let i = 0; i < part.vertexCount; i++) {
                    lightmap[(vertexBase + i) * 2] = ox + L[i * 2] * scale;
                    lightmap[(vertexBase + i) * 2 + 1] = oy + L[i * 2 + 1] * scale;
                }
            }

            const src = part.indices;
            for (let i = 0; i < src.length; i++) indices[indexBase + i] = src[i] + vertexBase;

            ranges.push({ start: indexBase, count: src.length });
            vertexBase += part.vertexCount;
            indexBase += src.length;
        }

        // Only recompute tangents when some part lacks them; the recompute runs over the whole buffer.
        const haveAll = tangents.length > 0 && bitangents.length > 0;
        const geometry = new Geometry(positions, normals, uvs, tangents, bitangents, indices, !haveAll);
        if (lightmap) geometry.setLightmapUVs(lightmap);
        return { geometry, ranges };
    }

    // Flat: component `c` of vertex `i` is `positions[i * 3 + c]` (stride 2 for uvs).
    public get positions(): Float32Array { return this._positions; }
    public get normals(): Float32Array { return this._normals; }
    public get uvs(): Float32Array { return this._uvs; }
    public get indices(): Uint32Array { return this._indices; }
    public get tangents(): Float32Array { return this._tangents; }
    public get bitangents(): Float32Array { return this._bitangents; }
    /** The lightmap uv set, flat (`[u0, v0, u1, v1, ...]`), or empty. See {@link setLightmapUVs}. */
    public get lightmapUVs(): Float32Array { return this._lightmapUVs; }
    /** Whether the mesh has a lightmap uv set, one pair per vertex. */
    public get hasLightmapUVs(): boolean { return this._lightmapUVs.length > 0 && this._lightmapUVs.length === this.vertexCount * 2; }
    /**
     * Give the mesh its lightmap uv set (one pair per vertex), or take it away (`null`). A set of the wrong length
     * is refused (left empty): a second uv set that does not line up with the vertices would read garbage.
     */
    public setLightmapUVs(uvs: AttributeInput | null | undefined): this {
        const flat = uvs ? toFlat(uvs, 2) : EMPTY_F32;
        this._lightmapUVs = flat.length === this.vertexCount * 2 ? flat : EMPTY_F32;
        return this;
    }
    /** Number of vertices, not the float count. Feeds `Mesh.create`'s unindexed `drawArrays` count. */
    public get vertexCount(): number { return this._packed ? this._packed.bytes.byteLength / QUANTIZED_VERTEX_BYTES : this._floatPositions.length / 3; }
    /**
     * Bounding Volume Hierarchy over this geometry's triangles, built lazily in object space and
     * memoized. Shared across every node that references this geometry.
     */
    public get bvh(): BVH {
        if (!this._bvh) {
            // Non-indexed geometry: consecutive triples are triangles, so synthesise an identity list.
            let indices = this._indices;
            if (indices.length < 3) {
                indices = new Uint32Array(this.vertexCount);
                for (let i = 0; i < indices.length; i++) indices[i] = i;
            }
            this._bvh = BVH.fromBuffers(this._positions, indices, this._packed ? (v, out) => this.readPosition(v, out) : undefined);
        }
        return this._bvh;
    }
    /**
     * Object-space bounding sphere (center + radius), computed lazily and cached. Purely local-space,
     * so only a vertex edit invalidates it, via {@link invalidateBounds}.
     *
     * Derived from {@link boundingBox}, and it MUST NOT go back to `this.bvh.bounds` — the warning on
     * boundingBox applies here for the same reason and bit harder. Touching `bvh` force-builds the
     * hierarchy, and frustum culling reads this sphere every frame for every node; terrain then makes it
     * pathological, because `_refreshChunkGeometry` calls `invalidateBounds()` on every sculpt or paint
     * frame, so every chunk would discard and rebuild a BVH over its whole triangle list per frame of a
     * brush drag — and that cost scales with the render-density multiplier.
     *
     * A position-pass AABB is a superset of the triangle AABB whenever a vertex is referenced by no
     * triangle, so the sphere can only ever be conservative. That is the right direction for culling,
     * and this function already fell back to exactly this pass whenever the BVH held no triangles.
     */
    public get boundingSphere(): { center: vec3; radius: number } {
        if (this._boundingSphere) return this._boundingSphere;

        const box = this.boundingBox;
        const center = vec3.fromValues((box.min[0] + box.max[0]) / 2,
                                       (box.min[1] + box.max[1]) / 2,
                                       (box.min[2] + box.max[2]) / 2);
        const dx = box.max[0] - box.min[0], dy = box.max[1] - box.min[1], dz = box.max[2] - box.min[2];
        const radius = 0.5 * Math.sqrt(dx * dx + dy * dy + dz * dz);
        this._boundingSphere = { center, radius };
        return this._boundingSphere;
    }
    /**
     * Object-space axis-aligned bounding box, computed lazily and cached; like {@link boundingSphere}
     * it only invalidates on a vertex change ({@link invalidateBounds}). Returns a LIVE cached
     * reference — callers must not mutate it.
     *
     * Must keep computing this from a direct pass over the positions, never from `this.bvh.bounds`:
     * touching `bvh` force-builds the hierarchy, and camera collision queries this every frame.
     */
    public get boundingBox(): { min: vec3; max: vec3 } {
        if (this._boundingBox) return this._boundingBox;

        const min = vec3.fromValues(Infinity, Infinity, Infinity);
        const max = vec3.fromValues(-Infinity, -Infinity, -Infinity);

        if (this.vertexCount === 0) {
            vec3.set(min, 0, 0, 0);
            vec3.set(max, 0, 0, 0);
        } else if (this._packed) {
            const { words, frame } = this._packed, step = frame.size / 65535;
            for (let a = 0; a < 3; a++) {
                let lo = 65535, hi = 0;
                for (let i = a; i < words.length; i += QUANTIZED_VERTEX_BYTES / 2) { const w = words[i]; if (w < lo) lo = w; if (w > hi) hi = w; }
                min[a] = frame.origin[a] + lo * step;
                max[a] = frame.origin[a] + hi * step;
            }
        } else {
            const positions = this._floatPositions;
            for (let i = 0; i < positions.length; i += 3)
                for (let a = 0; a < 3; a++) {
                    const v = positions[i + a];
                    if (v < min[a]) min[a] = v;
                    if (v > max[a]) max[a] = v;
                }
        }

        this._boundingBox = { min, max };
        return this._boundingBox;
    }
    /**
     * Uniformly scale the geometry in object (vertex) space, multiplying every position by `factor` and
     * invalidating the cached BVH + bounding sphere/box. Normals/tangents are unaffected by uniform scaling.
     * Used to bake an import-normalization scale into the mesh so the asset keeps an identity transform.
     */
    public scale(factor: number): void {
        if (factor === 1) return;
        this._unpackForGood();
        for (let i = 0; i < this._positions.length; i++) this._positions[i] *= factor;
        this.invalidateBounds();
    }

    /**
     * Drop the cached BVH and bounding sphere/box so the next reader recomputes them. Anything that
     * rewrites `positions` IN PLACE must call this.
     *
     * Clears the geometry's OBJECT-space caches only. A node holding it also caches a world-space
     * sphere keyed on its transform — see `Node.invalidateWorldBounds`.
     */
    public invalidateBounds(): void {
        this._bvh = undefined;
        this._boundingSphere = undefined;
        this._boundingBox = undefined;
    }

    /**
     * Attributes {@link getData} writes as zeros when it is asked for them and this geometry has none, so the stride is
     * the one the asking program's layout expects. An Element Model batch sets uv, tangent and bitangent: it has none of
     * them (its materials project by position, its normals need no tangent frame) and its program reads none, but a
     * shader library from before (an older data.bin's) has element programs that still declare them. Empty for every
     * other geometry: an absent attribute is left out.
     */
    public zeroAttributes: ReadonlySet<string> = NO_ATTRIBUTES;

    /**
     * Set on an Element Model batch whose vertices are uploaded quantized (elements/quantizedVertices.ts): where they
     * lie. {@link positions} are in model space all the same; the GPU's copy is in this frame, and a draw carries it by
     * ModelNode.vertexTransform. Null for every other geometry.
     */
    public quantizedFrame: QuantizedFrame | null = null;

    /** Floats a vertex takes in {@link getData}'s array for `attributes`: those asked for and present, as it packs them. */
    public packedFloats(attributes: readonly string[]): number {
        if (this.vertexCount === 0) return 0;
        const has = (name: string, array: { length: number }, size: number) =>
            ((array.length > 0 || this.zeroAttributes.has(name)) && attributes.includes(name) ? size : 0);
        return (attributes.includes('position') ? 3 : 0) + has('normal', this._normals, 3) + has('uv', this._uvs, 2)
             + has('tangent', this._tangents, 3) + has('bitangent', this._bitangents, 3) + (this.hasLightmapUVs && attributes.includes('uv2') ? 2 : 0);
    }

    /** Interleaves the requested attributes into a single buffer ready for `Mesh.create` to upload. */
    public getData(attributes: string[] = []): Float32Array {
        const count = this.vertexCount;
        if (count === 0) return EMPTY_F32;

        // An attribute contributes only when requested AND present (or written as zeros, `zeroAttributes`): no holes
        // in the stride.
        const zero = this.zeroAttributes;
        const wantPosition = attributes.includes('position');
        const wantNormal = (this._normals.length > 0 || zero.has('normal')) && attributes.includes('normal');
        const wantUv = (this._uvs.length > 0 || zero.has('uv')) && attributes.includes('uv');
        const wantTangent = (this._tangents.length > 0 || zero.has('tangent')) && attributes.includes('tangent');
        const wantBitangent = (this._bitangents.length > 0 || zero.has('bitangent')) && attributes.includes('bitangent');
        const hasNormal = this._normals.length > 0, hasUv = this._uvs.length > 0;
        const hasTangent = this._tangents.length > 0, hasBitangent = this._bitangents.length > 0;
        const wantUv2 = this.hasLightmapUVs && attributes.includes('uv2');

        const stride = (wantPosition ? 3 : 0) + (wantNormal ? 3 : 0) + (wantUv ? 2 : 0)
                     + (wantTangent ? 3 : 0) + (wantBitangent ? 3 : 0) + (wantUv2 ? 2 : 0);
        if (stride === 0) return EMPTY_F32;

        const out = new Float32Array(count * stride);
        const positions = this._positions, normals = this._normals;
        let o = 0;
        for (let i = 0; i < count; i++) {
            const i3 = i * 3, i2 = i * 2;
            if (wantPosition) {
                out[o++] = positions[i3]; out[o++] = positions[i3 + 1]; out[o++] = positions[i3 + 2];
            }
            // An attribute it has none of is left at the array's zeros (`zeroAttributes`).
            if (wantNormal) {
                if (hasNormal) { out[o] = normals[i3]; out[o + 1] = normals[i3 + 1]; out[o + 2] = normals[i3 + 2]; }
                o += 3;
            }
            if (wantUv) {
                if (hasUv) { out[o] = this._uvs[i2]; out[o + 1] = this._uvs[i2 + 1]; }
                o += 2;
            }
            if (wantTangent) {
                if (hasTangent) { out[o] = this._tangents[i3]; out[o + 1] = this._tangents[i3 + 1]; out[o + 2] = this._tangents[i3 + 2]; }
                o += 3;
            }
            if (wantBitangent) {
                if (hasBitangent) { out[o] = this._bitangents[i3]; out[o + 1] = this._bitangents[i3 + 1]; out[o + 2] = this._bitangents[i3 + 2]; }
                o += 3;
            }
            if (wantUv2) {
                out[o++] = this._lightmapUVs[i2]; out[o++] = this._lightmapUVs[i2 + 1];
            }
        }
        return out;
    }


    /**
     * Weld duplicated vertices and rebuild the normals as a SOFT field, splitting only at real creases.
     *
     * A mesh can arrive with every triangle owning its own three vertices — assimp's glTF2 exporter runs
     * `MakeVerboseFormat`, so the .fbx/.glb route unindexes everything it touches. Measured on a scanned
     * branch: 1963 authored positions became 11823 vertices with an identity index buffer. Nothing is
     * shared, so nothing can be interpolated ACROSS an edge, and both halves of the shading are faceted:
     *
     *   - the normals at one position disagreed by **55.8 degrees median** while sitting only 9.4 degrees
     *     from their own face, i.e. a per-face field wearing a smooth field's clothes. `nShade` is
     *     interpolated per pixel, but interpolation can only smooth data that is smooth;
     *   - `Geometry._calculateTangents` accumulates per VERTEX, so with no vertex shared it degenerates
     *     to per-face and the parallax chart jumps at every triangle boundary too.
     *
     * `creaseDeg` is the auto-smooth angle: two faces meeting at less than it share a normal, and at more
     * they keep their own. 45 by default — the branch's dihedral is 25.6 degrees median with a 80.4
     * degree p90, so that smooths the surface and leaves the genuine bark creases hard. 0 keeps
     * everything faceted; 180 smooths everything.
     *
     * Returns a NEW geometry (the index buffer is readonly, and the vertex count changes). Tangents are
     * recomputed afterwards on purpose: they are only worth anything once the vertices they accumulate
     * over are shared, and `_calculateTangents` measures its own handedness, so seams stay split.
     */
    public weldSmooth(creaseDeg: number = 45): Geometry {
        return this.weldSmoothWith(creaseDeg, []).geometry;
    }

    /**
     * {@link weldSmooth}, carrying extra PER-VERTEX attributes through the weld — a skinned mesh's joint
     * indices and weights. The weld renumbers vertices, so any array indexed by the old vertex order is
     * wrong afterwards; passing it here returns it in the new order. The attributes also join the weld
     * key, so two corners are only shared when their influences agree too.
     *
     * This is not optional for skinning. Welding a skinned mesh and keeping its old joint arrays gives
     * every vertex some OTHER vertex's bones: in the bind pose every bone matrix is ~identity, so the
     * model looks perfect at rest and explodes the moment a clip moves a bone.
     *
     * `sourceOf[i]` is the old vertex new vertex `i` was copied from: what data too irregular to pass as a
     * fixed-width attribute (a mesh's sparse morphs) is renumbered with.
     */
    public weldSmoothWith<T extends ArrayLike<number>>(
        creaseDeg: number, attributes: readonly { data: T; components: number }[],
    ): { geometry: Geometry; attributes: Float32Array[]; sourceOf: Uint32Array } {
        const P = this._positions, U = this._uvs, I = this._indices;
        const triCount = Math.floor(I.length / 3);
        if (triCount === 0 || P.length < 9)
            return { geometry: this, attributes: attributes.map(a => Float32Array.from(a.data as ArrayLike<number>)),
                     sourceOf: Uint32Array.from({ length: this.vertexCount }, (_, i) => i) };
        // The lightmap uvs ride along as one more carried attribute: in the key, so a lightmap seam stays split.
        const lightmap = this.hasLightmapUVs;
        const carriedIn: readonly { data: ArrayLike<number>; components: number }[] =
            lightmap ? [...attributes, { data: this._lightmapUVs, components: 2 }] : attributes;

        const cosCrease = Math.cos(Math.max(0, Math.min(180, creaseDeg)) * Math.PI / 180);
        const hasUvs = U.length >= this.vertexCount * 2;

        // Face normals, NOT normalised: their length is twice the triangle's area, which is the weight
        // an average should use — a sliver must not count as much as the face beside it.
        const fx = new Float32Array(triCount), fy = new Float32Array(triCount), fz = new Float32Array(triCount);
        for (let t = 0; t < triCount; t++) {
            const a = I[t * 3] * 3, b = I[t * 3 + 1] * 3, c = I[t * 3 + 2] * 3;
            const e1x = P[b] - P[a], e1y = P[b + 1] - P[a + 1], e1z = P[b + 2] - P[a + 2];
            const e2x = P[c] - P[a], e2y = P[c + 1] - P[a + 1], e2z = P[c + 2] - P[a + 2];
            fx[t] = e1y * e2z - e1z * e2y;
            fy[t] = e1z * e2x - e1x * e2z;
            fz[t] = e1x * e2y - e1y * e2x;
        }

        // Corners sharing a POSITION. Exact float keys: the duplication this undoes copies the same
        // bits, so there is nothing to tolerance away, and a tolerance would weld genuinely distinct
        // vertices on a dense scan.
        const atPosition = new Map<string, number[]>();
        for (let t = 0; t < triCount; t++)
            for (let k = 0; k < 3; k++) {
                const v = I[t * 3 + k] * 3;
                const key = `${P[v]},${P[v + 1]},${P[v + 2]}`;
                const bucket = atPosition.get(key);
                if (bucket) bucket.push(t * 3 + k); else atPosition.set(key, [t * 3 + k]);
            }

        // The smoothed normal per CORNER: the area-weighted sum of every face at that position whose
        // own normal is within the crease angle of this corner's face. Per corner rather than per
        // position, so a vertex on a crease gets one normal per side instead of one mush of both.
        const cn = new Float32Array(triCount * 3 * 3);
        for (const bucket of atPosition.values()) {
            for (const corner of bucket) {
                const t = (corner / 3) | 0;
                const lx = fx[t], ly = fy[t], lz = fz[t];
                const lLen = Math.hypot(lx, ly, lz) || 1;
                let nx = 0, ny = 0, nz = 0;
                for (const other of bucket) {
                    const o = (other / 3) | 0;
                    const ox = fx[o], oy = fy[o], oz = fz[o];
                    const oLen = Math.hypot(ox, oy, oz) || 1;
                    // cos of the angle between the two FACE normals, both normalised for the test only.
                    if ((lx * ox + ly * oy + lz * oz) / (lLen * oLen) < cosCrease) continue;
                    nx += ox; ny += oy; nz += oz;      // area-weighted: unnormalised on purpose
                }
                const len = Math.hypot(nx, ny, nz);
                const o3 = corner * 3;
                if (len > 1e-12) { cn[o3] = nx / len; cn[o3 + 1] = ny / len; cn[o3 + 2] = nz / len; }
                else { cn[o3] = lx / lLen; cn[o3 + 1] = ly / lLen; cn[o3 + 2] = lz / lLen; }
            }
        }

        // Rebuild, sharing a vertex only where position, uv AND smoothed normal all agree. That is what
        // keeps a uv seam and a crease split while everything else welds — 36.3% of the branch's
        // positions are uv seams, and averaging a tangent across one would be wrong.
        const remap = new Map<string, number>();
        const positions: number[] = [], normals: number[] = [], uvs: number[] = [];
        const carried: number[][] = carriedIn.map(() => []);
        const sourceOf: number[] = [];
        const indices = new Uint32Array(triCount * 3);
        for (let corner = 0; corner < triCount * 3; corner++) {
            const vertex = I[corner];
            const v = vertex * 3, v2 = vertex * 2, o3 = corner * 3;
            const nx = Math.round(cn[o3] * 1e4) / 1e4;
            const ny = Math.round(cn[o3 + 1] * 1e4) / 1e4;
            const nz = Math.round(cn[o3 + 2] * 1e4) / 1e4;
            const u = hasUvs ? U[v2] : 0, w = hasUvs ? U[v2 + 1] : 0;
            let key = `${P[v]},${P[v + 1]},${P[v + 2]}|${u},${w}|${nx},${ny},${nz}`;
            for (const a of carriedIn) {
                const base = vertex * a.components;
                for (let c = 0; c < a.components; c++) key += (c ? ',' : '|') + a.data[base + c];
            }
            let index = remap.get(key);
            if (index === undefined) {
                index = positions.length / 3;
                remap.set(key, index);
                sourceOf.push(vertex);
                positions.push(P[v], P[v + 1], P[v + 2]);
                normals.push(cn[o3], cn[o3 + 1], cn[o3 + 2]);
                if (hasUvs) uvs.push(u, w);
                for (let k = 0; k < carriedIn.length; k++) {
                    const a = carriedIn[k], base = vertex * a.components;
                    for (let c = 0; c < a.components; c++) carried[k].push(a.data[base + c]);
                }
            }
            indices[corner] = index;
        }

        // Empty tangents, so the constructor rebuilds them over the SHARED vertices — which is the
        // second half of the point. Recomputing is not optional: the old ones index a vertex set that
        // no longer exists.
        const geometry = new Geometry(new Float32Array(positions), new Float32Array(normals),
                                      new Float32Array(uvs), EMPTY_F32, EMPTY_F32, indices);
        if (lightmap) geometry.setLightmapUVs(new Float32Array(carried.pop()!));
        return { geometry, attributes: carried.map(values => new Float32Array(values)), sourceOf: Uint32Array.from(sourceOf) };
    }
    /**
     * World units spanned by ONE UV UNIT on this mesh — `sqrt(surfaceArea / uvArea)`.
     *
     * The number that says whether a depth written in uv means millimetres or metres, and the one thing
     * that would have made a whole class of parallax confusion obvious on sight. A tiling material puts
     * one repeat inside a few centimetres; an atlas-mapped photogrammetry scan puts one repeat around
     * the WHOLE OBJECT. Measured on a scanned branch 62 units long whose uv covers it exactly: 47.97 —
     * so a 0.05 uv relief depth was asking for 2.4 units, a fifth of the branch's thickness.
     *
     * Areas rather than per-triangle averages, so slivers and a chaotic auto-unwrap cannot dominate:
     * both sums are over the same triangles, and their ratio is the mean squared scale. The shader
     * derives the same quantity per fragment from its own derivatives (`ParallaxBasis.worldPerUv`);
     * this is the whole-mesh figure, for showing a number in the inspector and choosing a default.
     *
     * Returns 1 — a neutral factor, "uv units ARE world units" — for a mesh with no usable chart, so a
     * caller can divide by it unguarded.
     */
    public worldPerUv(): number {
        const P = this._positions, U = this._uvs, I = this._indices;
        if (I.length < 3 || U.length < 2 || P.length < 3) return 1;

        let world = 0, chart = 0;
        for (let i = 0; i + 2 < I.length; i += 3) {
            const a = I[i], b = I[i + 1], c = I[i + 2];
            const a3 = a * 3, b3 = b * 3, c3 = c * 3;
            const e1x = P[b3] - P[a3], e1y = P[b3 + 1] - P[a3 + 1], e1z = P[b3 + 2] - P[a3 + 2];
            const e2x = P[c3] - P[a3], e2y = P[c3 + 1] - P[a3 + 1], e2z = P[c3 + 2] - P[a3 + 2];
            const cx = e1y * e2z - e1z * e2y, cy = e1z * e2x - e1x * e2z, cz = e1x * e2y - e1y * e2x;
            world += Math.hypot(cx, cy, cz);   // twice the triangle's area; the 2s cancel in the ratio

            const a2 = a * 2, b2 = b * 2, c2 = c * 2;
            const du1 = U[b2] - U[a2], dv1 = U[b2 + 1] - U[a2 + 1];
            const du2 = U[c2] - U[a2], dv2 = U[c2 + 1] - U[a2 + 1];
            chart += Math.abs(du1 * dv2 - du2 * dv1);
        }
        if (!(world > 0) || !(chart > 0)) return 1;
        return Math.sqrt(world / chart);
    }

    /**
     * Recompute smooth per-vertex normals in place from the current positions and indices
     * (area-weighted face-normal accumulation). Used after deforming positions at runtime
     * (e.g. terrain sculpting). No-op if the geometry is not indexed.
     */
    public computeNormals(): void {
        if (this._indices.length === 0) return;

        // Sized to the positions, not reused: a geometry loaded without normals has an empty array here.
        this._unpackForGood();
        if (this._normals.length !== this._positions.length) this._normals = new Float32Array(this._positions.length);
        else this._normals.fill(0);

        const pA = vec3.create(), pB = vec3.create(), pC = vec3.create();
        const edge1 = vec3.create(), edge2 = vec3.create(), faceNormal = vec3.create();

        for (let f = 0; f < this._indices.length; f += 3) {
            const a = this._indices[f] * 3, b = this._indices[f + 1] * 3, c = this._indices[f + 2] * 3;
            vec3.set(pA, this._positions[a], this._positions[a + 1], this._positions[a + 2]);
            vec3.set(pB, this._positions[b], this._positions[b + 1], this._positions[b + 2]);
            vec3.set(pC, this._positions[c], this._positions[c + 1], this._positions[c + 2]);
            vec3.subtract(edge1, pB, pA);
            vec3.subtract(edge2, pC, pA);
            // Non-normalized cross => magnitude proportional to face area (area weighting)
            vec3.cross(faceNormal, edge1, edge2);
            this._normals[a] += faceNormal[0]; this._normals[a + 1] += faceNormal[1]; this._normals[a + 2] += faceNormal[2];
            this._normals[b] += faceNormal[0]; this._normals[b + 1] += faceNormal[1]; this._normals[b + 2] += faceNormal[2];
            this._normals[c] += faceNormal[0]; this._normals[c + 1] += faceNormal[1]; this._normals[c + 2] += faceNormal[2];
        }

        const n = vec3.create();
        for (let i = 0; i < this._normals.length; i += 3) {
            vec3.set(n, this._normals[i], this._normals[i + 1], this._normals[i + 2]);
            vec3.normalize(n, n);
            this._normals[i] = n[0]; this._normals[i + 1] = n[1]; this._normals[i + 2] = n[2];
        }
    }

    // Per-vertex tangent frame from UVs: accumulate each face's UV-space tangent onto its 3 vertices, then
    // Gram-Schmidt against the vertex normal. Indexed BY VERTEX — that is how the interleaver reads them.
    private _calculateTangents(): void {
        const n = this.vertexCount;
        const acc = new Float32Array(n * 3);
        // The BITANGENT is accumulated too, and only for its SIGN. Without it this function had no way
        // to know whether a mesh's uv chart is right- or left-handed, so it forced one handedness on
        // every mesh — see the sign derivation at the bottom of the loop below.
        const bacc = new Float32Array(n * 3);
        const hasUvs = this._uvs.length >= n * 2;

        for (let i = 0; i + 2 < this._indices.length; i += 3) {
            const i0 = this._indices[i], i1 = this._indices[i + 1], i2 = this._indices[i + 2];
            if (i0 >= n || i1 >= n || i2 >= n || !hasUvs) continue;
            const p0 = i0 * 3, p1 = i1 * 3, p2 = i2 * 3;
            const t0 = i0 * 2, t1 = i1 * 2, t2 = i2 * 2;
            const e1x = this._positions[p1] - this._positions[p0];
            const e1y = this._positions[p1 + 1] - this._positions[p0 + 1];
            const e1z = this._positions[p1 + 2] - this._positions[p0 + 2];
            const e2x = this._positions[p2] - this._positions[p0];
            const e2y = this._positions[p2 + 1] - this._positions[p0 + 1];
            const e2z = this._positions[p2 + 2] - this._positions[p0 + 2];
            const du1 = this._uvs[t1] - this._uvs[t0], dv1 = this._uvs[t1 + 1] - this._uvs[t0 + 1];
            const du2 = this._uvs[t2] - this._uvs[t0], dv2 = this._uvs[t2 + 1] - this._uvs[t0 + 1];
            const denom = du1 * dv2 - du2 * dv1;
            const f = Math.abs(denom) < 1e-8 ? 0 : 1.0 / denom;
            const tx = f * (dv2 * e1x - dv1 * e2x);
            const ty = f * (dv2 * e1y - dv1 * e2y);
            const tz = f * (dv2 * e1z - dv1 * e2z);
            acc[p0] += tx; acc[p0 + 1] += ty; acc[p0 + 2] += tz;
            acc[p1] += tx; acc[p1 + 1] += ty; acc[p1 + 2] += tz;
            acc[p2] += tx; acc[p2 + 1] += ty; acc[p2 + 2] += tz;
            // The matching dP/dv. Its magnitude is discarded below; what is kept is which side of
            // `cross(N, T)` it falls on, which is the chart's handedness.
            const bx = f * (du1 * e2x - du2 * e1x);
            const by = f * (du1 * e2y - du2 * e1y);
            const bz = f * (du1 * e2z - du2 * e1z);
            bacc[p0] += bx; bacc[p0 + 1] += by; bacc[p0 + 2] += bz;
            bacc[p1] += bx; bacc[p1 + 1] += by; bacc[p1 + 2] += bz;
            bacc[p2] += bx; bacc[p2 + 1] += by; bacc[p2 + 2] += bz;
        }

        this._tangents = new Float32Array(n * 3);
        this._bitangents = new Float32Array(n * 3);
        const hasNormals = this._normals.length >= n * 3;
        for (let i = 0; i < n; i++) {
            const i3 = i * 3;
            const nx = hasNormals ? this._normals[i3] : 0;
            const ny = hasNormals ? this._normals[i3 + 1] : 1;
            const nz = hasNormals ? this._normals[i3 + 2] : 0;
            let tx = acc[i3], ty = acc[i3 + 1], tz = acc[i3 + 2];
            // Gram-Schmidt: remove the normal component.
            const d = nx * tx + ny * ty + nz * tz;
            tx -= nx * d; ty -= ny * d; tz -= nz * d;
            let len = Math.hypot(tx, ty, tz);
            if (len < 1e-8) {
                // No UV gradient (or degenerate): pick any tangent perpendicular to the normal.
                const ax = Math.abs(nx) < 0.9 ? 1 : 0, ay = Math.abs(nx) < 0.9 ? 0 : 1, az = 0;
                tx = ay * nz - az * ny;
                ty = az * nx - ax * nz;
                tz = ax * ny - ay * nx;
                len = Math.hypot(tx, ty, tz) || 1;
            }
            tx /= len; ty /= len; tz /= len;
            this._tangents[i3] = tx; this._tangents[i3 + 1] = ty; this._tangents[i3 + 2] = tz;
            // HANDEDNESS IS MEASURED FROM THE CHART, not assumed — Lengyel's `w`, the same quantity
            // glTF stores in `TANGENT.w`.
            //
            // This used to be `-(N x T)` unconditionally, "matching the engine's existing convention".
            // The convention is real — `chunks/modelVarying.wgsl` negates the bitangent again for the
            // green-down normal maps the importers produce — but a convention cannot substitute for a
            // measurement: a uv chart is right- or left-handed as a fact about the mesh, and forcing one
            // sign MIRRORS THE V AXIS on every mesh whose chart runs the other way. A mirrored V decodes
            // the normal map's green channel backwards, so the relief lights from the wrong side and
            // reads inside-out, while the parallax march — which builds its own basis from screen-space
            // derivatives in `chunks/parallax.wgsl` and is therefore always right — shifts the other
            // way. The two disagreeing is what "the parallax is inverted" looks like.
            //
            // It went unnoticed because the engine's own primitives supply explicit tangents AND
            // bitangents, so they never reach this function; only meshes that arrive without a full
            // frame do, which in practice means imported ones. Hence "correct in the material preview,
            // inverted in the scene": the preview subject is `Geometry.Sphere`.
            //
            // `< 0` keeps the old result exactly wherever the old result was right, so nothing that
            // already looked correct moves.
            const cx = ny * tz - nz * ty, cy = nz * tx - nx * tz, cz = nx * ty - ny * tx;
            const dot = cx * bacc[i3] + cy * bacc[i3 + 1] + cz * bacc[i3 + 2];
            // A vertex whose chart is degenerate — a sphere's poles, where every triangle collapses in
            // uv — has no measurable handedness, and the sign of near-zero noise is not one. Falling
            // back to the old fixed convention keeps those vertices bit-identical to what they were
            // instead of letting a pole flip against the rest of the surface it belongs to.
            const w = Math.abs(dot) < 1e-8 ? -1 : (dot < 0 ? -1 : 1);
            this._bitangents[i3] = cx * w;
            this._bitangents[i3 + 1] = cy * w;
            this._bitangents[i3 + 2] = cz * w;
        }
    }

    public static Triangle(base: number = 1, height: number = 1): Geometry {
        return new Geometry(
            [
                [-base/2, -height/2, 0.0],
                [base/2, -height/2, 0.0],
                [0.0, height/2, 0.0]
            ],
            [
                [0.0, 0.0, 1.0],
                [0.0, 0.0, 1.0],
                [0.0, 0.0, 1.0]
            ],
            [
                [0.0, 0.0],
                [1.0, 0.0],
                [0.5, 1.0]
            ],
            [
                [1.0, 0.0, 0.0],
                [1.0, 0.0, 0.0],
                [1.0, 0.0, 0.0]
            ],
            [
                [0.0, 1.0, 0.0],
                [0.0, 1.0, 0.0],
                [0.0, 1.0, 0.0]
            ],
            [0, 1, 2],
        );
    }

    public static Quad(base: number = 1, height: number = 1): Geometry {
        return new Geometry(
            [
                [-base/2, -height/2, 0.0],
                [base/2, -height/2, 0.0],
                [base/2, height/2, 0.0],
                [-base/2, height/2, 0.0]
            ],
            [
                [0.0, 0.0, 1.0],
                [0.0, 0.0, 1.0],
                [0.0, 0.0, 1.0],
                [0.0, 0.0, 1.0]
            ],
            [
                [0.0, 0.0],
                [1.0, 0.0],
                [1.0, 1.0],
                [0.0, 1.0]
            ],
            [
                [1.0, 0.0, 0.0],
                [1.0, 0.0, 0.0],
                [1.0, 0.0, 0.0],
                [1.0, 0.0, 0.0]
            ],
            [
                [0.0, 1.0, 0.0],
                [0.0, 1.0, 0.0],
                [0.0, 1.0, 0.0],
                [0.0, 1.0, 0.0]
            ],
            [0, 1, 2, 0, 2, 3]
        );
    }

    /**
     * Flat disc on the XY plane (+Z normal), centred on the origin — a triangle fan around a real centre
     * vertex at index 0, with `segments + 1` rim vertices so the UV seam is duplicated rather than folded.
     */
    public static Circle(diameter: number = 1, segments: number = 32): Geometry {
        const positions: [number, number, number][] = [];
        const normals: [number, number, number][] = [];
        const uvs: [number, number][] = [];
        const indices: number[] = [];

        const angle = 2 * Math.PI / segments;
        const radius = diameter / 2;

        positions.push([0.0, 0.0, 0.0]);
        normals.push([0.0, 0.0, 1.0]);
        uvs.push([0.5, 0.5]);

        for (let i = 0; i <= segments; i++) {
            const x = radius * Math.cos(angle * i);
            const y = radius * Math.sin(angle * i);

            positions.push([x, y, 0.0]);
            normals.push([0.0, 0.0, 1.0]);
            uvs.push([0.5 + x / radius / 2, 0.5 + y / radius / 2]);
        }

        // i + 2 stays in range because the rim runs to index `segments + 1`.
        for (let i = 0; i < segments; i++)
            indices.push(0, i + 1, i + 2);

        return new Geometry(positions, normals, uvs, [], [], indices);
    }

    public static Cube(width: number = 1, height: number = 1, depth: number = 1, asWireframe: boolean = false): Geometry {
        const positions: [number, number, number][] = [];
        const normals: [number, number, number][] = [];
        const uvs: [number, number][] = [];
        const indices: number[] = [];

        const vertices: [number, number, number][] = [
            [-width/2, -height/2, depth/2],
            [width/2, -height/2, depth/2],
            [width/2, height/2, depth/2],
            [-width/2, height/2, depth/2],
            [-width/2, -height/2, -depth/2],
            [width/2, -height/2, -depth/2],
            [width/2, height/2, -depth/2],
            [-width/2, height/2, -depth/2]
        ];

        const faces = [
            [0, 1, 2, 3], // front
            [1, 5, 6, 2], // right
            [5, 4, 7, 6], // back
            [4, 0, 3, 7], // left
            [3, 2, 6, 7], // top
            [4, 5, 1, 0]  // bottom
        ];

        const faceNormals: [number, number, number][] = [
            [0.0, 0.0, 1.0],
            [1.0, 0.0, 0.0],
            [0.0, 0.0, -1.0],
            [-1.0, 0.0, 0.0],
            [0.0, 1.0, 0.0],
            [0.0, -1.0, 0.0]
        ];

        const faceUVs: [number, number][] = [
            [0.0, 0.0],
            [1.0, 0.0],
            [1.0, 1.0],
            [0.0, 1.0]
        ];


        for (let i = 0; i < faces.length; i++) {
            for (let j = 0; j < faces[i].length; j++) {
                positions.push(vertices[faces[i][j]]);
                normals.push(faceNormals[i]);
                uvs.push(faceUVs[j]);
            }
            if (!asWireframe) {
                indices.push(i * 4 + 0);
                indices.push(i * 4 + 1);
                indices.push(i * 4 + 2);
                indices.push(i * 4 + 0);
                indices.push(i * 4 + 2);
                indices.push(i * 4 + 3);
            }
        }

        if (asWireframe) {
            indices.push(0, 1, 1, 2, 2, 3, 3, 0);
            indices.push(1, 5, 5, 6, 6, 2);
            indices.push(0, 9, 9, 10, 10, 3);
            indices.push(5, 9, 6, 10);
        }
        
        return new Geometry(positions, normals, uvs, [], [], indices, !asWireframe);
    }

    /**
     * Wireframe geometry for a convex hull collider. `vertices` are the hull points, `faces` are index
     * loops. Each hull edge is emitted exactly once as a gl.LINES pair, because wireframe materials draw
     * the index buffer as line pairs. Normals and uvs must be filled for every vertex: `getData()` skips
     * empty attribute arrays while the VAO is strided by the *shader's* attribute list.
     */
    public static ConvexHull(vertices: number[][], faces: number[][]): Geometry {
        const positions: [number, number, number][] = [];
        const normals: [number, number, number][] = [];
        const uvs: [number, number][] = [];

        // The hull is centered on its centroid, so the outward direction doubles as a normal.
        for (const v of vertices) {
            positions.push([v[0], v[1], v[2]]);
            const l = Math.hypot(v[0], v[1], v[2]) || 1;
            normals.push([v[0] / l, v[1] / l, v[2] / l]);
            uvs.push([0, 0]);
        }

        const indices: number[] = [];
        const seen = new Set<string>();
        for (const face of faces) {
            for (let i = 0; i < face.length; i++) {
                const a = face[i];
                const b = face[(i + 1) % face.length];
                const key = a < b ? `${a},${b}` : `${b},${a}`;
                if (seen.has(key)) continue;
                seen.add(key);
                indices.push(a, b);
            }
        }

        return new Geometry(positions, normals, uvs, [], [], indices, false);
    }

    public static Sphere(segments: number = 32, radius: number = 1): Geometry {
        const positions: [number, number, number][] = [];
        const normals: [number, number, number][] = [];
        const uvs: [number, number][] = [];
        const indices: number[] = [];

        for (let i = 0; i <= segments; ++i)
        {
            let v = i / segments;
            let phi = v * Math.PI;

            for (let j = 0; j <= segments; ++j)
            {
                let u = j / segments;
                let theta = u * 2 * Math.PI;

                const x = Math.cos(theta) * Math.sin(phi) * radius;
                const y = Math.cos(phi) * radius;
                const z = Math.sin(theta) * Math.sin(phi) * radius;

                let pos = [x, y, z];
                let uv = [(segments - j) / segments, v];
                let nor = vec3.normalize(vec3.create(), vec3.fromValues(x,y,z));

                positions.push([pos[0], pos[1], pos[2]]);
                uvs.push([uv[0], uv[1]]);
                normals.push([nor[0], nor[1], nor[2]]);
            }
        }

        for (let i = 0; i < segments; ++i)
            for (let j = 0; j < segments; ++j)
            {
                let k1 = i * (segments + 1) + j;
                let k2 = k1 + segments + 1;

                indices.push(k1);
                indices.push(k1 + 1);
                indices.push(k2);

                indices.push(k2);
                indices.push(k1 + 1);
                indices.push(k2 + 1);
            }


        return new Geometry(positions, normals, uvs, [], [], indices);
    }

    public static Cylinder(segments: number = 32, radius: number = 1, height: number = 1): Geometry {
        const positions: [number, number, number][] = [];
        const normals: [number, number, number][] = [];
        const uvs: [number, number][] = [];
        const indices: number[] = [];
    
        const halfHeight = height / 2;
    
        for (let i = 0; i <= segments; i++) {
            const theta = (i / segments) * 2 * Math.PI;
            const sinTheta = Math.sin(theta);
            const cosTheta = Math.cos(theta);
    
            for (let j = 0; j <= 1; j++) {
                const sign = j === 0 ? -1 : 1; // Switch between top and bottom
                const x = cosTheta * radius;
                const y = sign * halfHeight;
                const z = sinTheta * radius;
    
                const u = i / segments;
                const v = (1 + sign) / 2; // Map top to 1 and bottom to 0
    
                const normal = vec3.normalize(vec3.create(), vec3.fromValues(x, 0, z));
    
                positions.push([x, y, z]);
                normals.push([normal[0], normal[1], normal[2]]);
                uvs.push([u, v]);
            }
        }
    
        for (let i = 0; i < segments; ++i) {
            for (let j = 0; j < 1; ++j) {
                const k1 = i * 2 + j;
                const k2 = k1 + 2;
    
                indices.push(k1);
                indices.push(k1 + 1);
                indices.push(k2);
    
                indices.push(k2);
                indices.push(k1 + 1);
                indices.push(k2 + 1);
            }
        }

        // Caps. Each is a triangle fan around a real CENTRE vertex at (0, +/-halfHeight, 0); hubbing the
        // fan on a rim vertex instead gives sliver triangles and an unplaceable cap UV.
        const angle = 2 * Math.PI / segments;
        for (const sign of [1, -1]) {
            const centre = positions.length;
            positions.push([0.0, sign * halfHeight, 0.0]);
            normals.push([0.0, sign, 0.0]);
            uvs.push([0.5, 0.5]);

            // segments + 1 rim vertices: the seam is duplicated so u wraps cleanly rather than folding back.
            for (let i = 0; i <= segments; i++) {
                const x = radius * Math.cos(angle * i);
                const z = radius * Math.sin(angle * i);

                positions.push([x, sign * halfHeight, z]);
                normals.push([0.0, sign, 0.0]);
                // Mirror v on the bottom cap, otherwise the two faces read as mirror images of each other.
                uvs.push([0.5 + x / radius / 2, 0.5 + sign * z / radius / 2]);
            }

            // Wind CCW as seen from outside the cap, so the two faces front-face in opposite directions.
            for (let i = 0; i < segments; i++) {
                const a = centre + 1 + i;
                const b = centre + 2 + i;
                if (sign > 0) indices.push(centre, b, a);
                else indices.push(centre, a, b);
            }
        }

        return new Geometry(positions, normals, uvs, [], [], indices);
    }

    /**
     * Y-aligned capsule centred on the origin — a cylinder capped by two hemispheres.
     *
     * `cylinderHeight` is the STRAIGHT SECTION ONLY: total height is `cylinderHeight + 2 * radius`,
     * mirroring `Shape.Capsule`. A `cylinderHeight` of 0 degenerates to a sphere.
     *
     * Built as one lathed surface: both hemispheres are swept as ring stacks with their equator rings
     * displaced to +/-cylinderHeight/2, and the wall between those two rings IS the straight section.
     */
    public static Capsule(segments: number = 32, radius: number = 1, cylinderHeight: number = 1): Geometry {
        const positions: [number, number, number][] = [];
        const normals: [number, number, number][] = [];
        const uvs: [number, number][] = [];
        const indices: number[] = [];

        const halfCyl = Math.max(0, cylinderHeight) / 2;
        // Stacks per hemisphere: a quarter of `segments`, matching Sphere()'s smoothness per degree.
        const capStacks = Math.max(2, Math.round(segments / 4));

        // Ring profile from the top pole to the bottom pole. `y`/`r` are the ring's position and radius;
        // `ny`/`nr` are its normal's vertical and radial parts — taken from the un-displaced hemisphere, so
        // the straight section's normals come out perfectly horizontal.
        const rings: { y: number, r: number, ny: number, nr: number }[] = [];
        for (let half = 0; half <= 1; ++half) {
            const offset = half === 0 ? halfCyl : -halfCyl;
            for (let i = 0; i <= capStacks; ++i) {
                const phi = (half + i / capStacks) * (Math.PI / 2);
                rings.push({
                    y: Math.cos(phi) * radius + offset, r: Math.sin(phi) * radius,
                    ny: Math.cos(phi), nr: Math.sin(phi),
                });
            }
        }

        for (let i = 0; i < rings.length; ++i) {
            const ring = rings[i];
            for (let j = 0; j <= segments; ++j) {
                const theta = (j / segments) * 2 * Math.PI;
                const cosTheta = Math.cos(theta), sinTheta = Math.sin(theta);

                positions.push([cosTheta * ring.r, ring.y, sinTheta * ring.r]);
                normals.push([cosTheta * ring.nr, ring.ny, sinTheta * ring.nr]);
                uvs.push([(segments - j) / segments, i / (rings.length - 1)]);
            }
        }

        for (let i = 0; i < rings.length - 1; ++i)
            for (let j = 0; j < segments; ++j) {
                const k1 = i * (segments + 1) + j;
                const k2 = k1 + segments + 1;

                indices.push(k1, k1 + 1, k2);
                indices.push(k2, k1 + 1, k2 + 1);
            }

        return new Geometry(positions, normals, uvs, [], [], indices);
    }

    /**
     * Y-aligned cone centred on the origin: apex at +height/2, base cap at -height/2.
     *
     * The apex is duplicated PER SEGMENT rather than shared, so each side triangle carries its own normal
     * and UV; a shared apex averages every side normal into a pinched, over-bright tip. The base reuses
     * Cylinder's centre-vertex fan.
     */
    public static Cone(segments: number = 32, radius: number = 0.5, height: number = 1): Geometry {
        const positions: [number, number, number][] = [];
        const normals: [number, number, number][] = [];
        const uvs: [number, number][] = [];
        const indices: number[] = [];

        const halfHeight = height / 2;
        const angle = 2 * Math.PI / segments;

        // Side. The slope normal tilts by the cone's half-angle: for a profile running (radius, -h/2) to
        // (0, +h/2), the outward normal is proportional to (cos * height, radius, sin * height).
        for (let i = 0; i < segments; i++) {
            // Apex normal is the MIDPOINT of the segment it caps, so the shading stays symmetric about it.
            for (const [t, y, r] of [[i + 0.5, halfHeight, 0], [i, -halfHeight, radius], [i + 1, -halfHeight, radius]] as const) {
                const theta = angle * t;
                const cosTheta = Math.cos(theta), sinTheta = Math.sin(theta);
                const normal = vec3.normalize(vec3.create(), vec3.fromValues(cosTheta * height, radius, sinTheta * height));

                positions.push([cosTheta * r, y, sinTheta * r]);
                normals.push([normal[0], normal[1], normal[2]]);
                uvs.push([t / segments, r === 0 ? 1 : 0]);
            }
            const base = i * 3;
            indices.push(base, base + 2, base + 1);
        }

        // Base cap: centre vertex + duplicated-seam rim, wound CCW seen from below.
        const centre = positions.length;
        positions.push([0.0, -halfHeight, 0.0]);
        normals.push([0.0, -1.0, 0.0]);
        uvs.push([0.5, 0.5]);

        for (let i = 0; i <= segments; i++) {
            const x = radius * Math.cos(angle * i);
            const z = radius * Math.sin(angle * i);

            positions.push([x, -halfHeight, z]);
            normals.push([0.0, -1.0, 0.0]);
            uvs.push([0.5 + x / radius / 2, 0.5 - z / radius / 2]);
        }

        for (let i = 0; i < segments; i++)
            indices.push(centre, centre + 1 + i, centre + 2 + i);

        return new Geometry(positions, normals, uvs, [], [], indices);
    }

    /**
     * Torus lying in the XZ plane (Y up), centred on the origin. `radius` is the distance from the origin to
     * the centre of the tube; `tube` is the tube's own radius, so the outer extent is `radius + tube`.
     *
     * Both rings carry a duplicated seam vertex (hence the `<=` bounds), which is what lets u and v each run
     * a clean 0..1 instead of wrapping back onto themselves.
     */
    public static Torus(radialSegments: number = 32, tubularSegments: number = 16, radius: number = 0.5, tube: number = 0.2): Geometry {
        const positions: [number, number, number][] = [];
        const normals: [number, number, number][] = [];
        const uvs: [number, number][] = [];
        const indices: number[] = [];

        radialSegments = Math.max(3, Math.floor(radialSegments));
        tubularSegments = Math.max(3, Math.floor(tubularSegments));

        for (let i = 0; i <= radialSegments; i++) {
            const u = (i / radialSegments) * 2 * Math.PI;
            const cosU = Math.cos(u), sinU = Math.sin(u);

            for (let j = 0; j <= tubularSegments; j++) {
                const v = (j / tubularSegments) * 2 * Math.PI;
                const cosV = Math.cos(v), sinV = Math.sin(v);

                // The normal is the offset from the tube's centre circle, which is already unit length.
                const nx = cosV * cosU, ny = sinV, nz = cosV * sinU;

                positions.push([(radius + tube * cosV) * cosU, tube * sinV, (radius + tube * cosV) * sinU]);
                normals.push([nx, ny, nz]);
                uvs.push([i / radialSegments, j / tubularSegments]);
            }
        }

        for (let i = 0; i < radialSegments; i++)
            for (let j = 0; j < tubularSegments; j++) {
                const k1 = i * (tubularSegments + 1) + j;
                const k2 = k1 + tubularSegments + 1;

                indices.push(k1, k1 + 1, k2);
                indices.push(k1 + 1, k2 + 1, k2);
            }

        return new Geometry(positions, normals, uvs, [], [], indices);
    }

    /**
     * Square-based pyramid centred on the origin: apex at +height/2, base at -height/2.
     *
     * Every face owns its vertices: the creases are hard, so sharing corners would average unrelated
     * normals and round them off. Same rule as `Cube`.
     */
    public static Pyramid(base: number = 1, height: number = 1): Geometry {
        const positions: [number, number, number][] = [];
        const normals: [number, number, number][] = [];
        const uvs: [number, number][] = [];
        const indices: number[] = [];

        const h = height / 2;
        const b = base / 2;
        const apex: [number, number, number] = [0, h, 0];
        // Base corners, counter-clockwise seen from ABOVE.
        const corners: [number, number, number][] = [[-b, -h, b], [b, -h, b], [b, -h, -b], [-b, -h, -b]];

        for (let i = 0; i < 4; i++) {
            const c0 = corners[i];
            const c1 = corners[(i + 1) % 4];

            // Flat face normal from the edge cross product, so it is exact rather than approximated.
            const e0 = vec3.sub(vec3.create(), vec3.fromValues(...c1), vec3.fromValues(...c0));
            const e1 = vec3.sub(vec3.create(), vec3.fromValues(...apex), vec3.fromValues(...c0));
            const n = vec3.normalize(vec3.create(), vec3.cross(vec3.create(), e0, e1));

            const start = positions.length;
            positions.push([...c0], [...c1], [...apex]);
            normals.push([n[0], n[1], n[2]], [n[0], n[1], n[2]], [n[0], n[1], n[2]]);
            uvs.push([0, 0], [1, 0], [0.5, 1]);
            indices.push(start, start + 1, start + 2);
        }

        const start = positions.length;
        for (const c of corners) {
            positions.push([...c]);
            normals.push([0.0, -1.0, 0.0]);
            uvs.push([0.5 + c[0] / base, 0.5 - c[2] / base]);
        }
        // Reversed relative to the CCW-from-above corner order, so the base front-faces downward.
        indices.push(start, start + 2, start + 1);
        indices.push(start, start + 3, start + 2);

        return new Geometry(positions, normals, uvs, [], [], indices);
    }

    // ---------------------------------------------------------------------------------------------
    // Round shapes, prisms, the flat ring and the Platonic solids. Centred on the origin by their bounds,
    // Y up, wound CCW from outside like everything above.
    // ---------------------------------------------------------------------------------------------

    /**
     * Half a sphere standing on its flat base, centred on the origin by its bounds: the base at `-radius/2`,
     * the top of the dome at `+radius/2`. The dome's last row closes on one apex vertex PER SEGMENT, as
     * `Cone`'s does, so no triangle collapses to a point; the base is a disc round a real centre vertex.
     */
    public static Hemisphere(segments: number = 32, radius: number = 0.5): Geometry {
        const positions: V3[] = [];
        const normals: V3[] = [];
        const uvs: V2[] = [];
        const indices: number[] = [];

        const seg = Math.max(3, Math.floor(segments));
        const rings = Math.max(2, Math.round(seg / 4));
        const yShift = -radius / 2;
        const row = seg + 1;

        // Rows from the equator (j = 0) up to the last row below the apex.
        for (let j = 0; j < rings; ++j) {
            const phi = (j / rings) * Math.PI / 2;
            const cosPhi = Math.cos(phi), sinPhi = Math.sin(phi);
            for (let i = 0; i <= seg; ++i) {
                const theta = (i / seg) * 2 * Math.PI;
                const n: V3 = [Math.cos(theta) * cosPhi, sinPhi, Math.sin(theta) * cosPhi];
                positions.push([n[0] * radius, n[1] * radius + yShift, n[2] * radius]);
                normals.push(n);
                uvs.push([i / seg, j / rings]);
            }
        }
        // (i, j) -> (i, j+1) runs up the meridian and (i+1, j) round the parallel; up x round is outward.
        for (let j = 0; j < rings - 1; ++j)
            for (let i = 0; i < seg; ++i) {
                const a = j * row + i, b = a + row;
                indices.push(a, b, b + 1, a, b + 1, a + 1);
            }

        const lastRow = (rings - 1) * row;
        for (let i = 0; i < seg; ++i) {
            const apex = positions.length;
            positions.push([0, radius + yShift, 0]);
            normals.push([0, 1, 0]);
            uvs.push([(i + 0.5) / seg, 1]);
            indices.push(lastRow + i, apex, lastRow + i + 1);
        }

        // The base: a disc round a real centre vertex, wound CCW seen from below (Cone's base).
        const centre = positions.length;
        positions.push([0, yShift, 0]);
        normals.push([0, -1, 0]);
        uvs.push([0.5, 0.5]);
        for (let i = 0; i <= seg; ++i) {
            const theta = (i / seg) * 2 * Math.PI;
            const x = Math.cos(theta) * radius, z = Math.sin(theta) * radius;
            positions.push([x, yShift, z]);
            normals.push([0, -1, 0]);
            uvs.push([0.5 + x / radius / 2, 0.5 - z / radius / 2]);
        }
        for (let i = 0; i < seg; ++i) indices.push(centre, centre + 1 + i, centre + 2 + i);

        return new Geometry(positions, normals, uvs, [], [], indices);
    }

    /**
     * A geodesic sphere: an icosahedron whose every triangle is split in four `detail` times and pushed out onto
     * the sphere. Its triangles are near-equal everywhere, where `Sphere`'s crowd at the poles, so it shades
     * and deforms evenly. Smooth normals; uv is the same equirectangular mapping as `Sphere`'s, with the
     * triangles that straddle its seam given their own vertices past u = 1 and each pole vertex split per
     * triangle, so no triangle smears the whole texture across itself.
     */
    public static Icosphere(detail: number = 2, radius: number = 0.5): Geometry {
        const verts: V3[] = ICOSAHEDRON_VERTICES.map(v => normalize3(v));
        let faces = ICOSAHEDRON_FACES.map(f => [f[0], f[1], f[2]] as [number, number, number]);

        const levels = Math.max(0, Math.min(6, Math.floor(detail)));
        for (let l = 0; l < levels; ++l) {
            const midpoints = new Map<string, number>();
            const mid = (a: number, b: number): number => {
                const key = a < b ? `${a}_${b}` : `${b}_${a}`;
                let m = midpoints.get(key);
                if (m === undefined) {
                    m = verts.push(normalize3(add3(verts[a], verts[b]))) - 1;
                    midpoints.set(key, m);
                }
                return m;
            };
            const next: [number, number, number][] = [];
            for (const [a, b, c] of faces) {
                const ab = mid(a, b), bc = mid(b, c), ca = mid(c, a);
                next.push([a, ab, ca], [b, bc, ab], [c, ca, bc], [ab, bc, ca]);
            }
            faces = next;
        }

        const positions: V3[] = [];
        const normals: V3[] = [];
        const uvs: V2[] = [];
        const indices: number[] = [];
        // Sphere's mapping: u = 1 - theta / 2pi round +Y from +X toward +Z, v = 0 at the top.
        for (const v of verts) {
            let theta = Math.atan2(v[2], v[0]);
            if (theta < 0) theta += 2 * Math.PI;
            positions.push(scale3(v, radius));
            normals.push([v[0], v[1], v[2]]);
            uvs.push([1 - theta / (2 * Math.PI), Math.acos(Math.min(1, Math.max(-1, v[1]))) / Math.PI]);
        }
        // By the normal, which every copy below shares with its source (the unit position).
        const isPole = (i: number) => Math.abs(normals[i][1]) > 1 - 1e-9;
        const copyWithU = (i: number, u: number): number => {
            positions.push([...positions[i]]);
            normals.push([...normals[i]]);
            uvs.push([u, uvs[i][1]]);
            return positions.length - 1;
        };
        const wrapped = new Map<number, number>();

        for (const face of faces) {
            const tri = [...face];
            // Outward by construction (the table is CCW from outside and the split keeps it); checked anyway.
            const pa = verts[tri[0]], pb = verts[tri[1]], pc = verts[tri[2]];
            if (dot3(cross3(sub3(pb, pa), sub3(pc, pa)), add3(add3(pa, pb), pc)) < 0) [tri[1], tri[2]] = [tri[2], tri[1]];

            const off = tri.filter(i => !isPole(i));
            const us = off.map(i => uvs[i][0]);
            if (Math.max(...us) - Math.min(...us) > 0.5)
                for (let k = 0; k < 3; ++k) {
                    const i = tri[k];
                    if (isPole(i) || uvs[i][0] >= 0.5) continue;
                    let w = wrapped.get(i);
                    if (w === undefined) { w = copyWithU(i, uvs[i][0] + 1); wrapped.set(i, w); }
                    tri[k] = w;
                }
            for (let k = 0; k < 3; ++k)
                if (isPole(tri[k])) {
                    const others = tri.filter((_, m) => m !== k);
                    tri[k] = copyWithU(tri[k], (uvs[others[0]][0] + uvs[others[1]][0]) / 2);
                }
            indices.push(tri[0], tri[1], tri[2]);
        }

        return new Geometry(positions, normals, uvs, [], [], indices);
    }

    /**
     * A box with rounded edges and corners, centred on the origin. `radius` is the rounding (kept under half
     * the smallest side) and `segments` the rows across each rounded edge. Each face is a grid whose outer rows
     * sit at `inner + radius * tan(angle)`; pushing every grid point out from the inner box by `radius` lands
     * those rows on the rounding at even angles, and two neighbouring faces meet exactly at 45 degrees, so the
     * six grids close without a seam.
     */
    public static RoundedCube(width: number = 1, height: number = 1, depth: number = 1,
                              radius: number = 0.1, segments: number = 4): Geometry {
        const positions: V3[] = [];
        const normals: V3[] = [];
        const uvs: V2[] = [];
        const indices: number[] = [];

        const half: V3 = [width / 2, height / 2, depth / 2];
        const r = Math.min(Math.max(radius, 1e-4), Math.min(half[0], half[1], half[2]) * 0.999);
        const inner: V3 = [half[0] - r, half[1] - r, half[2] - r];
        const seg = Math.max(1, Math.floor(segments));

        // Grid coordinates along one axis: the flat middle is one cell, each rounded band `seg` cells.
        const coordsOf = (axis: number): number[] => {
            const band: number[] = [];
            for (let k = 0; k <= seg; ++k) band.push(inner[axis] + r * Math.tan((k / seg) * Math.PI / 4));
            return [...band.map(c => -c).reverse(), ...band];
        };
        const coords = [coordsOf(0), coordsOf(1), coordsOf(2)];

        for (let k = 0; k < 3; ++k)
            for (const s of [1, -1]) {
                // e_i x e_j = s * e_k, so the grid's (i, j) order winds CCW from outside.
                let i = (k + 1) % 3, j = (k + 2) % 3;
                if (s < 0) [i, j] = [j, i];
                const ci = coords[i], cj = coords[j];
                const base = positions.length;
                for (let b = 0; b < cj.length; ++b)
                    for (let a = 0; a < ci.length; ++a) {
                        const p: V3 = [0, 0, 0];
                        p[k] = s * half[k];
                        p[i] = ci[a];
                        p[j] = cj[b];
                        const q: V3 = [
                            Math.min(inner[0], Math.max(-inner[0], p[0])),
                            Math.min(inner[1], Math.max(-inner[1], p[1])),
                            Math.min(inner[2], Math.max(-inner[2], p[2])),
                        ];
                        const n = normalize3(sub3(p, q));
                        positions.push(add3(q, scale3(n, r)));
                        normals.push(n);
                        uvs.push([(ci[a] + half[i]) / (2 * half[i]), (cj[b] + half[j]) / (2 * half[j])]);
                    }
                const rowLen = ci.length;
                for (let b = 0; b < cj.length - 1; ++b)
                    for (let a = 0; a < rowLen - 1; ++a) {
                        const v00 = base + b * rowLen + a, v10 = v00 + 1, v01 = v00 + rowLen, v11 = v01 + 1;
                        indices.push(v00, v10, v11, v00, v11, v01);
                    }
            }

        return new Geometry(positions, normals, uvs, [], [], indices);
    }

    /**
     * A truncated cone, Y-aligned and centred on the origin: radius `bottomRadius` at `-height/2`, `topRadius` at
     * `+height/2`. A smooth slanted side and a disc on each end round a real centre vertex. Either radius is kept
     * above zero: a frustum with a point for a top is a `Cone`.
     */
    public static Frustum(segments: number = 32, topRadius: number = 0.25, bottomRadius: number = 0.5,
                          height: number = 1): Geometry {
        const positions: V3[] = [];
        const normals: V3[] = [];
        const uvs: V2[] = [];
        const indices: number[] = [];
        Geometry._pushFrustum(positions, normals, uvs, indices, segments,
            Math.max(1e-4, bottomRadius), Math.max(1e-4, topRadius), -height / 2, height / 2, true);
        return new Geometry(positions, normals, uvs, [], [], indices);
    }

    /**
     * A right prism on a regular polygon of `sides` sides, Y-aligned: flat walls with hard creases, and a cap on
     * each end fanned round a real centre vertex. `radius` is the polygon's circumradius; one corner points
     * toward +Z. Centred on the origin by its bounds, which for an odd number of sides moves the polygon's own
     * centre off it along Z.
     */
    public static Prism(sides: number = 6, radius: number = 0.5, height: number = 1): Geometry {
        const positions: V3[] = [];
        const normals: V3[] = [];
        const uvs: V2[] = [];
        const indices: number[] = [];

        const n = Math.max(3, Math.floor(sides));
        const hh = height / 2;
        const angleOf = (k: number) => Math.PI / 2 + (2 * Math.PI * k) / n;
        const ring: V2[] = [];
        for (let k = 0; k < n; ++k) ring.push([Math.cos(angleOf(k)) * radius, Math.sin(angleOf(k)) * radius]);

        for (let k = 0; k < n; ++k) {
            const p0 = ring[k], p1 = ring[(k + 1) % n];
            const am = angleOf(k + 0.5);
            // A regular polygon's edge faces the angle half way between its corners. Tube's outer-wall order.
            Geometry._pushQuad(positions, normals, uvs, indices,
                [p0[0], -hh, p0[1]], [p0[0], hh, p0[1]], [p1[0], hh, p1[1]], [p1[0], -hh, p1[1]],
                [Math.cos(am), 0, Math.sin(am)]);
        }
        for (const s of [1, -1]) {
            const centre = positions.length;
            positions.push([0, s * hh, 0]);
            normals.push([0, s, 0]);
            uvs.push([0.5, 0.5]);
            for (const p of ring) {
                positions.push([p[0], s * hh, p[1]]);
                normals.push([0, s, 0]);
                uvs.push([0.5 + p[0] / radius / 2, 0.5 - s * p[1] / radius / 2]);
            }
            for (let k = 0; k < n; ++k) {
                const a = centre + 1 + k, b = centre + 1 + ((k + 1) % n);
                if (s > 0) indices.push(centre, b, a);
                else indices.push(centre, a, b);
            }
        }

        Geometry._recentre(positions);
        return new Geometry(positions, normals, uvs, [], [], indices);
    }

    /** A flat annulus on the XY plane facing +Z, centred on the origin, like `Circle` with a hole. */
    public static Ring(outerDiameter: number = 1, innerDiameter: number = 0.5, segments: number = 32): Geometry {
        const positions: V3[] = [];
        const normals: V3[] = [];
        const uvs: V2[] = [];
        const indices: number[] = [];

        const seg = Math.max(3, Math.floor(segments));
        const outer = outerDiameter / 2;
        const inner = Math.min(Math.max(innerDiameter / 2, 1e-4), outer - 1e-4);
        for (let i = 0; i <= seg; ++i) {
            const theta = (i / seg) * 2 * Math.PI;
            const c = Math.cos(theta), s = Math.sin(theta);
            for (const r of [inner, outer]) {
                positions.push([c * r, s * r, 0]);
                normals.push([0, 0, 1]);
                uvs.push([0.5 + (c * r) / outer / 2, 0.5 + (s * r) / outer / 2]);
            }
        }
        for (let i = 0; i < seg; ++i) {
            const in0 = 2 * i, out0 = in0 + 1, in1 = in0 + 2, out1 = in0 + 3;
            indices.push(in0, out0, out1, in0, out1, in1);
        }

        return new Geometry(positions, normals, uvs, [], [], indices);
    }

    /** A regular tetrahedron with circumradius `radius`, centred on the origin. Flat faces. */
    public static Tetrahedron(radius: number = 0.5): Geometry {
        return Geometry._polyhedron([[1, 1, 1], [1, -1, -1], [-1, 1, -1], [-1, -1, 1]],
            [[2, 1, 0], [0, 3, 2], [1, 3, 0], [2, 3, 1]], radius);
    }

    /** A regular octahedron with circumradius `radius`, a corner on each axis. Flat faces. */
    public static Octahedron(radius: number = 0.5): Geometry {
        return Geometry._polyhedron([[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]],
            [[0, 2, 4], [0, 4, 3], [0, 3, 5], [0, 5, 2], [1, 2, 5], [1, 5, 3], [1, 3, 4], [1, 4, 2]], radius);
    }

    /** A regular icosahedron with circumradius `radius`, centred on the origin. Flat faces. */
    public static Icosahedron(radius: number = 0.5): Geometry {
        return Geometry._polyhedron([...ICOSAHEDRON_VERTICES], ICOSAHEDRON_FACES.map(f => [...f]), radius);
    }

    /**
     * A regular dodecahedron with circumradius `radius`, centred on the origin. Built as the icosahedron's dual:
     * a corner at the centre of each icosahedron face, a pentagon round each icosahedron corner.
     */
    public static Dodecahedron(radius: number = 0.5): Geometry {
        const ico = ICOSAHEDRON_VERTICES.map(v => normalize3(v));
        const corners = ICOSAHEDRON_FACES.map(f => normalize3(add3(add3(ico[f[0]], ico[f[1]]), ico[f[2]])));
        const faces = ico.map((axis, vi) => {
            const around = ICOSAHEDRON_FACES.map((f, fi) => (f.includes(vi) ? fi : -1)).filter(fi => fi >= 0);
            // Order the five corners by angle round the axis: CCW seen from outside.
            const first = corners[around[0]];
            const t = normalize3(sub3(first, scale3(axis, dot3(first, axis))));
            const b = cross3(axis, t);
            const angle = (fi: number) => Math.atan2(dot3(corners[fi], b), dot3(corners[fi], t));
            return around.sort((p, q) => angle(p) - angle(q));
        });
        return Geometry._polyhedron(corners, faces, radius);
    }

    /**
     * Flat horizontal grid on the XZ plane (Y up), centred on the origin. `cols`/`rows` are the number of
     * quads along X/Z, producing (cols+1)*(rows+1) vertices. Intended as the base mesh for terrain that is
     * then sculpted by mutating the Y of each vertex. UVs span 0..1 across the whole plane.
     */
    public static Plane(width: number = 1, depth: number = 1, cols: number = 1, rows: number = 1): Geometry {
        const positions: [number, number, number][] = [];
        const normals: [number, number, number][] = [];
        const uvs: [number, number][] = [];
        const indices: number[] = [];

        cols = Math.max(1, Math.floor(cols));
        rows = Math.max(1, Math.floor(rows));
        const halfW = width / 2;
        const halfD = depth / 2;

        for (let r = 0; r <= rows; r++) {
            const v = r / rows;
            const z = -halfD + v * depth;
            for (let c = 0; c <= cols; c++) {
                const u = c / cols;
                const x = -halfW + u * width;
                positions.push([x, 0.0, z]);
                normals.push([0.0, 1.0, 0.0]);
                uvs.push([u, v]);
            }
        }

        const stride = cols + 1;
        for (let r = 0; r < rows; r++) {
            for (let c = 0; c < cols; c++) {
                const tl = r * stride + c;
                const tr = tl + 1;
                const bl = (r + 1) * stride + c;
                const br = bl + 1;
                // CCW winding, front face up
                indices.push(tl, bl, tr);
                indices.push(tr, bl, br);
            }
        }

        return new Geometry(positions, normals, uvs, [], [], indices);
    }

    // ---------------------------------------------------------------------------------------------
    // Complex / structural geometries.
    //
    // Level-blockout shapes, several of them unions of flat faces. Build them through the two helpers
    // below so winding, per-face normals and quad triangulation stay written ONCE: an inverted face is
    // invisible under backface culling and passes every count and bounds check.
    // `tests/geometryPrimitives.test.ts` asserts each factory's winding against its authored normal.
    // ---------------------------------------------------------------------------------------------

    /**
     * Append one flat quad. `a b c d` must run counter-clockwise as seen from the `normal` side; the quad
     * is split into (a,b,c) + (a,c,d), so it must also be planar and convex.
     */
    private static _pushQuad(
        positions: [number, number, number][], normals: [number, number, number][],
        uvs: [number, number][], indices: number[],
        a: [number, number, number], b: [number, number, number],
        c: [number, number, number], d: [number, number, number],
        normal: [number, number, number],
    ): void {
        const base = positions.length;
        positions.push(a, b, c, d);
        normals.push(normal, normal, normal, normal);
        uvs.push([0, 0], [1, 0], [1, 1], [0, 1]);
        indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }

    /** Append one flat triangle. `a b c` counter-clockwise as seen from the `normal` side. */
    private static _pushTri(
        positions: [number, number, number][], normals: [number, number, number][],
        uvs: [number, number][], indices: number[],
        a: [number, number, number], b: [number, number, number], c: [number, number, number],
        normal: [number, number, number],
    ): void {
        const base = positions.length;
        positions.push(a, b, c);
        normals.push(normal, normal, normal);
        uvs.push([0, 0], [1, 0], [0.5, 1]);
        indices.push(base, base + 1, base + 2);
    }

    /**
     * Append an axis-aligned box, optionally yawed about +Y. Every face owns its four vertices, matching
     * `Cube`. `centre` is in final coordinates and `yaw` rotates the box about ITS OWN centre; a yaw has
     * determinant +1, so it carries winding and normals with it and cannot flip a face.
     */
    private static _pushBox(
        positions: [number, number, number][], normals: [number, number, number][],
        uvs: [number, number][], indices: number[],
        centre: [number, number, number], half: [number, number, number], yaw: number = 0,
    ): void {
        const [hx, hy, hz] = half;
        const cos = Math.cos(yaw), sin = Math.sin(yaw);
        // Rotation about +Y, applied to corner offsets and face normals alike.
        const spin = (v: [number, number, number]): [number, number, number] =>
            yaw === 0 ? [v[0], v[1], v[2]] : [v[0] * cos + v[2] * sin, v[1], -v[0] * sin + v[2] * cos];
        const at = (v: [number, number, number]): [number, number, number] => {
            const r = spin(v);
            return [r[0] + centre[0], r[1] + centre[1], r[2] + centre[2]];
        };

        const c = [
            at([-hx, -hy, hz]), at([hx, -hy, hz]), at([hx, hy, hz]), at([-hx, hy, hz]),
            at([-hx, -hy, -hz]), at([hx, -hy, -hz]), at([hx, hy, -hz]), at([-hx, hy, -hz]),
        ];
        const faces = [[0, 1, 2, 3], [1, 5, 6, 2], [5, 4, 7, 6], [4, 0, 3, 7], [3, 2, 6, 7], [4, 5, 1, 0]];
        const faceNormals: [number, number, number][] = [
            [0, 0, 1], [1, 0, 0], [0, 0, -1], [-1, 0, 0], [0, 1, 0], [0, -1, 0]];

        for (let i = 0; i < faces.length; ++i) {
            const f = faces[i];
            Geometry._pushQuad(positions, normals, uvs, indices,
                c[f[0]], c[f[1]], c[f[2]], c[f[3]], spin(faceNormals[i]));
        }
    }

    /**
     * Wedge / triangular prism, centred on the origin: a slope rising toward +Z, from `-height/2` at the
     * `-Z` edge up to `+height/2` at the `+Z` edge. The building block of a blockout ramp.
     */
    public static Ramp(width: number = 1, height: number = 1, depth: number = 1): Geometry {
        const positions: [number, number, number][] = [];
        const normals: [number, number, number][] = [];
        const uvs: [number, number][] = [];
        const indices: number[] = [];

        const w = width / 2, h = height / 2, d = depth / 2;
        const A: [number, number, number] = [-w, -h, -d];
        const B: [number, number, number] = [w, -h, -d];
        const C: [number, number, number] = [w, -h, d];
        const D: [number, number, number] = [-w, -h, d];
        const E: [number, number, number] = [-w, h, d];
        const F: [number, number, number] = [w, h, d];

        Geometry._pushQuad(positions, normals, uvs, indices, A, B, C, D, [0, -1, 0]);
        Geometry._pushQuad(positions, normals, uvs, indices, D, C, F, E, [0, 0, 1]);
        // Slope. Its normal leans back toward the low end: (0, depth, -height), normalised.
        const sl = Math.hypot(depth, height);
        Geometry._pushQuad(positions, normals, uvs, indices, A, E, F, B, [0, depth / sl, -height / sl]);
        Geometry._pushTri(positions, normals, uvs, indices, A, D, E, [-1, 0, 0]);
        Geometry._pushTri(positions, normals, uvs, indices, B, F, C, [1, 0, 0]);

        return new Geometry(positions, normals, uvs, [], [], indices);
    }

    /**
     * Quarter-pyramid corner piece, centred on the origin: a rectangular base at `-height/2` with the apex
     * directly above the `(+X, +Z)` corner. Mates with `Ramp` at a 90-degree turn.
     */
    public static CornerRamp(width: number = 1, height: number = 1, depth: number = 1): Geometry {
        const positions: [number, number, number][] = [];
        const normals: [number, number, number][] = [];
        const uvs: [number, number][] = [];
        const indices: number[] = [];

        const w = width / 2, h = height / 2, d = depth / 2;
        const A: [number, number, number] = [-w, -h, -d];
        const B: [number, number, number] = [w, -h, -d];
        const C: [number, number, number] = [w, -h, d];
        const D: [number, number, number] = [-w, -h, d];
        const P: [number, number, number] = [w, h, d];

        Geometry._pushQuad(positions, normals, uvs, indices, A, B, C, D, [0, -1, 0]);
        Geometry._pushTri(positions, normals, uvs, indices, B, P, C, [1, 0, 0]);
        Geometry._pushTri(positions, normals, uvs, indices, D, C, P, [0, 0, 1]);
        // The two slopes, meeting along the A-P diagonal.
        const sz = Math.hypot(depth, height), sx = Math.hypot(width, height);
        Geometry._pushTri(positions, normals, uvs, indices, A, P, B, [0, depth / sz, -height / sz]);
        Geometry._pushTri(positions, normals, uvs, indices, A, D, P, [-height / sx, width / sx, 0]);

        return new Geometry(positions, normals, uvs, [], [], indices);
    }

    /**
     * Straight flight of stairs ascending toward +Z, centred on the origin, solid down to the ground.
     * Built as ONE extruded stepped profile, not a stack of boxes, so there are no internal faces and no
     * coplanar overlap. Each side is tiled by n full-height columns.
     */
    public static Stairs(steps: number = 8, width: number = 1, height: number = 1, depth: number = 1): Geometry {
        const positions: [number, number, number][] = [];
        const normals: [number, number, number][] = [];
        const uvs: [number, number][] = [];
        const indices: number[] = [];

        const n = Math.max(1, Math.floor(steps));
        const w = width / 2, h = height / 2, d = depth / 2;
        const rise = height / n, run = depth / n;

        for (let i = 0; i < n; ++i) {
            const z0 = -d + i * run, z1 = z0 + run;
            const y0 = -h + i * rise, y1 = y0 + rise;

            // Riser, facing the approach (-Z).
            Geometry._pushQuad(positions, normals, uvs, indices,
                [w, y0, z0], [-w, y0, z0], [-w, y1, z0], [w, y1, z0], [0, 0, -1]);
            // Tread, facing up.
            Geometry._pushQuad(positions, normals, uvs, indices,
                [-w, y1, z0], [-w, y1, z1], [w, y1, z1], [w, y1, z0], [0, 1, 0]);
            // Side columns run from the ground to this step's tread, tiling the profile with no overlap.
            Geometry._pushQuad(positions, normals, uvs, indices,
                [-w, -h, z0], [-w, -h, z1], [-w, y1, z1], [-w, y1, z0], [-1, 0, 0]);
            Geometry._pushQuad(positions, normals, uvs, indices,
                [w, -h, z0], [w, y1, z0], [w, y1, z1], [w, -h, z1], [1, 0, 0]);
        }

        Geometry._pushQuad(positions, normals, uvs, indices,
            [-w, -h, d], [w, -h, d], [w, h, d], [-w, h, d], [0, 0, 1]);        // back wall
        Geometry._pushQuad(positions, normals, uvs, indices,
            [-w, -h, -d], [w, -h, -d], [w, -h, d], [-w, -h, d], [0, -1, 0]);   // underside

        return new Geometry(positions, normals, uvs, [], [], indices);
    }

    /**
     * Spiral staircase: `steps` rectangular treads swept around the Y axis, centred on the origin. The
     * treads are straight boxes, not curved wedges, so every face stays flat. Each tread is `rise` thick
     * so consecutive ones stack flush; `sweep` is the total turn in radians.
     */
    public static SpiralStairs(
        steps: number = 12, innerRadius: number = 0.15, outerRadius: number = 0.6,
        height: number = 1, sweep: number = Math.PI * 2,
    ): Geometry {
        const positions: [number, number, number][] = [];
        const normals: [number, number, number][] = [];
        const uvs: [number, number][] = [];
        const indices: number[] = [];

        const n = Math.max(1, Math.floor(steps));
        const inner = Math.max(0, Math.min(innerRadius, outerRadius));
        const rise = height / n;
        const mid = (inner + outerRadius) / 2;
        const radial = Math.max(1e-4, (outerRadius - inner) / 2);
        // Tread width from the arc length at the mid radius, so treads meet without a visible gap.
        const tread = Math.max(1e-4, Math.abs(sweep) / n * mid);

        for (let i = 0; i < n; ++i) {
            const angle = sweep * i / n;
            // The tread's centre, orbited to `angle` by the same rotation _pushBox applies to its corners.
            const centre: [number, number, number] = [
                mid * Math.cos(angle), -height / 2 + (i + 0.5) * rise, -mid * Math.sin(angle)];
            Geometry._pushBox(positions, normals, uvs, indices,
                centre, [radial, rise / 2, tread / 2], angle);
        }

        return new Geometry(positions, normals, uvs, [], [], indices);
    }

    /**
     * Hollow open-top box — a room shell: a floor slab plus four walls of `thickness`, centred on the
     * origin. The walls stand ON the floor and the X walls are inset between the Z walls, so the pieces
     * meet face to face without interpenetrating. Their coplanar contact faces carry opposite normals,
     * so backface culling only ever draws one of each pair.
     */
    public static HollowBox(
        width: number = 1, height: number = 1, depth: number = 1, thickness: number = 0.1,
    ): Geometry {
        const positions: [number, number, number][] = [];
        const normals: [number, number, number][] = [];
        const uvs: [number, number][] = [];
        const indices: number[] = [];

        // Clamped so an oversized thickness cannot invert a wall, which would flip its winding.
        const t = Math.max(1e-4, Math.min(thickness, Math.min(width, depth) / 2 - 1e-4, height - 1e-4));
        const w = width / 2, h = height / 2, d = depth / 2;
        const wallH = (height - t) / 2;
        const wallY = -h + t + wallH;
        const box = (centre: [number, number, number], half: [number, number, number]) =>
            Geometry._pushBox(positions, normals, uvs, indices, centre, half);

        box([0, -h + t / 2, 0], [w, t / 2, d]);                 // floor
        box([0, wallY, -d + t / 2], [w, wallH, t / 2]);          // -Z wall
        box([0, wallY, d - t / 2], [w, wallH, t / 2]);           // +Z wall
        box([-w + t / 2, wallY, 0], [t / 2, wallH, d - t]);      // -X wall, inset between the others
        box([w - t / 2, wallY, 0], [t / 2, wallH, d - t]);       // +X wall

        return new Geometry(positions, normals, uvs, [], [], indices);
    }

    /**
     * Hollow cylinder (pipe), Y-aligned and centred on the origin: an outer wall, an inward-facing inner
     * wall, and two annular caps. The caps are rings rather than discs, so unlike `Cylinder` there is no
     * centre vertex — there is no centre to have.
     */
    public static Tube(
        segments: number = 32, outerRadius: number = 0.5, innerRadius: number = 0.3, height: number = 1,
    ): Geometry {
        const positions: [number, number, number][] = [];
        const normals: [number, number, number][] = [];
        const uvs: [number, number][] = [];
        const indices: number[] = [];

        const seg = Math.max(3, Math.floor(segments));
        const outer = Math.max(outerRadius, innerRadius);
        // Kept strictly inside the outer wall: equal radii would collapse every cap quad to zero area.
        const inner = Math.max(1e-4, Math.min(innerRadius, outer - 1e-4));
        const hh = height / 2;
        const step = 2 * Math.PI / seg;

        for (let i = 0; i < seg; ++i) {
            const a0 = step * i, a1 = step * (i + 1);
            const c0 = Math.cos(a0), s0 = Math.sin(a0);
            const c1 = Math.cos(a1), s1 = Math.sin(a1);

            const oTop0: [number, number, number] = [c0 * outer, hh, s0 * outer];
            const oTop1: [number, number, number] = [c1 * outer, hh, s1 * outer];
            const oBot0: [number, number, number] = [c0 * outer, -hh, s0 * outer];
            const oBot1: [number, number, number] = [c1 * outer, -hh, s1 * outer];
            const iTop0: [number, number, number] = [c0 * inner, hh, s0 * inner];
            const iTop1: [number, number, number] = [c1 * inner, hh, s1 * inner];
            const iBot0: [number, number, number] = [c0 * inner, -hh, s0 * inner];
            const iBot1: [number, number, number] = [c1 * inner, -hh, s1 * inner];

            // Flat-shaded per segment: one normal at the segment's mid angle keeps each quad planar-exact.
            const am = (a0 + a1) / 2;
            const outN: [number, number, number] = [Math.cos(am), 0, Math.sin(am)];
            const inN: [number, number, number] = [-outN[0], 0, -outN[2]];

            Geometry._pushQuad(positions, normals, uvs, indices, oBot0, oTop0, oTop1, oBot1, outN);
            Geometry._pushQuad(positions, normals, uvs, indices, iBot1, iTop1, iTop0, iBot0, inN);
            Geometry._pushQuad(positions, normals, uvs, indices, iTop0, iTop1, oTop1, oTop0, [0, 1, 0]);
            Geometry._pushQuad(positions, normals, uvs, indices, oBot0, oBot1, iBot1, iBot0, [0, -1, 0]);
        }

        return new Geometry(positions, normals, uvs, [], [], indices);
    }

    /**
     * Archway: an annular sector in the XY plane, extruded along Z. With the default half turn it is a
     * semicircular arch spanning `2 * radius` and rising `radius`. The AABB is re-centred on the origin
     * like every other factory, so for a half turn the springing line sits at `y = -radius / 2`.
     */
    public static Arch(
        segments: number = 24, radius: number = 0.5, thickness: number = 0.15,
        depth: number = 0.3, sweep: number = Math.PI,
    ): Geometry {
        const positions: [number, number, number][] = [];
        const normals: [number, number, number][] = [];
        const uvs: [number, number][] = [];
        const indices: number[] = [];

        const seg = Math.max(2, Math.floor(segments));
        const outer = radius;
        const band = Math.max(1e-4, Math.min(thickness, outer - 1e-4));
        const innerR = outer - band;
        const hd = depth / 2;
        // A half turn spans y in [0, outer]; shift so the bounds straddle the origin like the other shapes.
        const yShift = -outer / 2;
        const step = sweep / seg;
        const at = (r: number, a: number, z: number): [number, number, number] =>
            [Math.cos(a) * r, Math.sin(a) * r + yShift, z];

        for (let i = 0; i < seg; ++i) {
            const a0 = step * i, a1 = step * (i + 1);
            const am = (a0 + a1) / 2;
            const outN: [number, number, number] = [Math.cos(am), Math.sin(am), 0];
            const inN: [number, number, number] = [-outN[0], -outN[1], 0];

            Geometry._pushQuad(positions, normals, uvs, indices,
                at(outer, a0, -hd), at(outer, a1, -hd), at(outer, a1, hd), at(outer, a0, hd), outN);
            Geometry._pushQuad(positions, normals, uvs, indices,
                at(innerR, a1, -hd), at(innerR, a0, -hd), at(innerR, a0, hd), at(innerR, a1, hd), inN);
            Geometry._pushQuad(positions, normals, uvs, indices,
                at(outer, a0, hd), at(outer, a1, hd), at(innerR, a1, hd), at(innerR, a0, hd), [0, 0, 1]);
            Geometry._pushQuad(positions, normals, uvs, indices,
                at(innerR, a0, -hd), at(innerR, a1, -hd), at(outer, a1, -hd), at(outer, a0, -hd), [0, 0, -1]);
        }

        // The two cut ends. Their outward normals are tangential: -theta at the start, +theta at the end.
        const endN = (a: number, sign: number): [number, number, number] =>
            [Math.sin(a) * sign, -Math.cos(a) * sign, 0];
        Geometry._pushQuad(positions, normals, uvs, indices,
            at(innerR, 0, -hd), at(outer, 0, -hd), at(outer, 0, hd), at(innerR, 0, hd), endN(0, 1));
        Geometry._pushQuad(positions, normals, uvs, indices,
            at(outer, sweep, -hd), at(innerR, sweep, -hd), at(innerR, sweep, hd), at(outer, sweep, hd),
            endN(sweep, -1));

        return new Geometry(positions, normals, uvs, [], [], indices);
    }

    // ---------------------------------------------------------------------------------------------
    // More helpers, for the shapes below and the round ones above.
    // ---------------------------------------------------------------------------------------------

    /**
     * Append an axis-aligned rectangle in the plane `axis = at`, facing `sign` along that axis. `a` runs along
     * the next axis round (x -> y -> z -> x) and `b` along the one after, which is what lets one corner order
     * wind CCW from the facing side whatever the axis. `uvFrame` (`[aMin, aSpan, bMin, bSpan]`) maps uv from a
     * larger face the rectangle is one strip of, so the strips tile as one face; by default it runs 0..1.
     */
    private static _pushRect(
        positions: V3[], normals: V3[], uvs: V2[], indices: number[],
        axis: number, at: number, sign: number, a0: number, a1: number, b0: number, b1: number,
        uvFrame?: [number, number, number, number],
    ): void {
        const i = (axis + 1) % 3, j = (axis + 2) % 3;
        const n: V3 = [0, 0, 0];
        n[axis] = sign > 0 ? 1 : -1;
        const [fa, fs, fb, ft] = uvFrame ?? [a0, a1 - a0, b0, b1 - b0];
        const corners: V2[] = sign > 0 ? [[a0, b0], [a1, b0], [a1, b1], [a0, b1]] : [[a0, b0], [a0, b1], [a1, b1], [a1, b0]];
        const base = positions.length;
        for (const [a, b] of corners) {
            const p: V3 = [0, 0, 0];
            p[axis] = at;
            p[i] = a;
            p[j] = b;
            positions.push(p);
            normals.push([n[0], n[1], n[2]]);
            uvs.push([(a - fa) / fs, (b - fb) / ft]);
        }
        indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }

    /**
     * Append a Y-aligned frustum (a cylinder when the radii match): a smooth side from `y0` at radius `r0` to
     * `y1` at radius `r1`, and with `caps` a disc on each end round a real centre vertex. Both radii must be
     * above zero.
     */
    private static _pushFrustum(
        positions: V3[], normals: V3[], uvs: V2[], indices: number[],
        segments: number, r0: number, r1: number, y0: number, y1: number, caps: boolean,
    ): void {
        const seg = Math.max(3, Math.floor(segments));
        const h = y1 - y0;
        const side = positions.length;
        for (let i = 0; i <= seg; ++i) {
            const theta = (i / seg) * 2 * Math.PI;
            const c = Math.cos(theta), s = Math.sin(theta);
            // The slant normal: for a profile from (r0, y0) to (r1, y1), outward is (h, r0 - r1) in (radial, y).
            const n = normalize3([c * h, r0 - r1, s * h]);
            positions.push([c * r0, y0, s * r0], [c * r1, y1, s * r1]);
            normals.push(n, [n[0], n[1], n[2]]);
            uvs.push([i / seg, 0], [i / seg, 1]);
        }
        for (let i = 0; i < seg; ++i) {
            const b0 = side + 2 * i, t0 = b0 + 1, b1 = b0 + 2, t1 = b0 + 3;
            indices.push(b0, t0, b1, t0, t1, b1);
        }
        if (!caps) return;
        for (const [y, r, ny] of [[y0, r0, -1], [y1, r1, 1]]) {
            const centre = positions.length;
            positions.push([0, y, 0]);
            normals.push([0, ny, 0]);
            uvs.push([0.5, 0.5]);
            for (let i = 0; i <= seg; ++i) {
                const theta = (i / seg) * 2 * Math.PI;
                const x = Math.cos(theta) * r, z = Math.sin(theta) * r;
                positions.push([x, y, z]);
                normals.push([0, ny, 0]);
                uvs.push([0.5 + x / r / 2, 0.5 + ny * z / r / 2]);
            }
            // The bottom is Cone's base (CCW seen from below); the top runs the other way round.
            for (let i = 0; i < seg; ++i)
                if (ny < 0) indices.push(centre, centre + 1 + i, centre + 2 + i);
                else indices.push(centre, centre + 2 + i, centre + 1 + i);
        }
    }

    /**
     * A convex polyhedron from corner directions (scaled onto `radius`) and faces (corner indices, any polygon).
     * Every face owns its corners, so the creases stay hard; it is fanned from its first corner and mapped
     * planar 0..1. A face listed clockwise is turned round: the solid is convex and centred, so its outward
     * side is the one away from the origin, and no table order can wind it inside out.
     */
    private static _polyhedron(directions: readonly (readonly number[])[], faces: readonly (readonly number[])[], radius: number): Geometry {
        const positions: V3[] = [];
        const normals: V3[] = [];
        const uvs: V2[] = [];
        const indices: number[] = [];

        const corners = directions.map(d => scale3(normalize3(d), radius));
        for (const face of faces) {
            let poly = face.map(i => corners[i]);
            const centre = scale3(poly.reduce((s, p) => add3(s, p), [0, 0, 0] as V3), 1 / poly.length);
            let n = normalize3(cross3(sub3(poly[1], poly[0]), sub3(poly[2], poly[0])));
            if (dot3(n, centre) < 0) {
                poly = [...poly].reverse();
                n = scale3(n, -1);
            }
            const t = normalize3(sub3(poly[0], centre));
            const b = cross3(n, t);
            const local = poly.map(p => [dot3(sub3(p, centre), t), dot3(sub3(p, centre), b)]);
            const extent = Math.max(...local.map(([u, v]) => Math.max(Math.abs(u), Math.abs(v)))) || 1;

            const base = positions.length;
            poly.forEach((p, k) => {
                positions.push([p[0], p[1], p[2]]);
                normals.push([n[0], n[1], n[2]]);
                uvs.push([0.5 + local[k][0] / extent / 2, 0.5 + local[k][1] / extent / 2]);
            });
            for (let k = 1; k < poly.length - 1; ++k) indices.push(base, base + k, base + k + 1);
        }

        return new Geometry(positions, normals, uvs, [], [], indices);
    }

    /**
     * Move a factory's positions so its bounds are centred on the origin, for the shapes whose natural origin
     * is not (an odd-sided polygon, a sector, a helix). Replaces each entry rather than editing it: the helpers
     * push shared corner tuples, and editing one in place would move it once per slot that holds it.
     */
    private static _recentre(positions: V3[]): void {
        const min: V3 = [Infinity, Infinity, Infinity], max: V3 = [-Infinity, -Infinity, -Infinity];
        for (const p of positions)
            for (let k = 0; k < 3; ++k) {
                if (p[k] < min[k]) min[k] = p[k];
                if (p[k] > max[k]) max[k] = p[k];
            }
        const c: V3 = [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2];
        for (let i = 0; i < positions.length; ++i) positions[i] = sub3(positions[i], c);
    }

    /** Replace the uvs from `from` on with a planar projection: `u` from axis `ua`, `v` from axis `va`. */
    private static _planarUvs(positions: V3[], uvs: V2[], from: number, ua: number, va: number, scale: number): void {
        for (let i = from; i < positions.length; ++i)
            uvs[i] = [0.5 + positions[i][ua] * scale, 0.5 + positions[i][va] * scale];
    }

    /**
     * Append a tube swept along a curve: `rings + 1` cross-sections of `radialSegments` sides, the i-th at
     * `frame(i / rings)`, which gives the centre `c`, the tangent `t` and a unit normal `n` across it (the
     * binormal is `t x n`). Smooth normals. With `caps`, a disc closes each end round a real centre vertex.
     * Torus's winding: across x along is outward when the frame is right-handed this way.
     */
    private static _pushSweep(
        positions: V3[], normals: V3[], uvs: V2[], indices: number[],
        rings: number, radialSegments: number, tube: number,
        frame: (s: number) => { c: V3; t: V3; n: V3 }, caps: boolean,
    ): void {
        const J = Math.max(3, Math.floor(radialSegments));
        const base = positions.length;
        const ringAt: { c: V3; t: V3; n: V3; b: V3 }[] = [];
        for (let i = 0; i <= rings; ++i) {
            const f = frame(i / rings);
            const b = normalize3(cross3(f.t, f.n));
            ringAt.push({ ...f, b });
            for (let j = 0; j <= J; ++j) {
                const v = (j / J) * 2 * Math.PI;
                const nrm = add3(scale3(f.n, Math.cos(v)), scale3(b, Math.sin(v)));
                positions.push(add3(f.c, scale3(nrm, tube)));
                normals.push(nrm);
                uvs.push([i / rings, j / J]);
            }
        }
        for (let i = 0; i < rings; ++i)
            for (let j = 0; j < J; ++j) {
                const k1 = base + i * (J + 1) + j, k2 = k1 + J + 1;
                indices.push(k1, k1 + 1, k2, k1 + 1, k2 + 1, k2);
            }
        if (!caps) return;
        for (const [end, sign] of [[0, -1], [rings, 1]]) {
            const { c, t, n, b } = ringAt[end];
            const centre = positions.length;
            const normal = scale3(t, sign);
            positions.push([c[0], c[1], c[2]]);
            normals.push(normal);
            uvs.push([0.5, 0.5]);
            for (let j = 0; j <= J; ++j) {
                const v = (j / J) * 2 * Math.PI;
                positions.push(add3(c, scale3(add3(scale3(n, Math.cos(v)), scale3(b, Math.sin(v))), tube)));
                normals.push([normal[0], normal[1], normal[2]]);
                uvs.push([0.5 + Math.cos(v) / 2, 0.5 + Math.sin(v) / 2]);
            }
            // n x b = t: a fan in rising j faces along the tangent, which is outward at the far end.
            for (let j = 0; j < J; ++j)
                if (sign > 0) indices.push(centre, centre + 1 + j, centre + 2 + j);
                else indices.push(centre, centre + 2 + j, centre + 1 + j);
        }
    }

    // ---------------------------------------------------------------------------------------------
    // More blockout pieces, and the decorative shapes.
    // ---------------------------------------------------------------------------------------------

    /**
     * A wall slab, `width` along X, `height` along Y and `thickness` along Z, centred on the origin, with an
     * optional rectangular `opening` through it: centred along the wall, `bottom` above its foot (0 makes a
     * doorway, more a window). One closed shell with no faces inside it: each side is framed by up to four
     * strips round the opening, and the opening is lined by its reveals.
     */
    public static Wall(width: number = 1, height: number = 1, thickness: number = 0.1,
                       opening?: { width: number; height: number; bottom?: number }): Geometry {
        const positions: V3[] = [];
        const normals: V3[] = [];
        const uvs: V2[] = [];
        const indices: number[] = [];

        const hw = width / 2, hh = height / 2, ht = thickness / 2;
        if (!opening) {
            Geometry._pushBox(positions, normals, uvs, indices, [0, 0, 0], [hw, hh, ht]);
            return new Geometry(positions, normals, uvs, [], [], indices);
        }
        const rect = (axis: number, at: number, sign: number, a0: number, a1: number, b0: number, b1: number,
                      frame?: [number, number, number, number]) =>
            Geometry._pushRect(positions, normals, uvs, indices, axis, at, sign, a0, a1, b0, b1, frame);

        // Kept inside the wall: a jamb, a lintel (and a sill) of at least a millimetre each.
        const ow = Math.min(Math.max(opening.width, 1e-3), width - 2e-3);
        const bottom = Math.min(Math.max(opening.bottom ?? 0, 0), height - 2e-3);
        const oh = Math.min(Math.max(opening.height, 1e-3), height - bottom - 1e-3);
        const x0 = -ow / 2, x1 = ow / 2, y0 = -hh + bottom, y1 = y0 + oh;
        const sill = bottom > 1e-9;

        // Both broad sides (z, so a = x and b = y), each as one face for its uv.
        const side: [number, number, number, number] = [-hw, width, -hh, height];
        for (const s of [1, -1]) {
            rect(2, s * ht, s, -hw, x0, -hh, hh, side);
            rect(2, s * ht, s, x1, hw, -hh, hh, side);
            rect(2, s * ht, s, x0, x1, y1, hh, side);
            if (sill) rect(2, s * ht, s, x0, x1, -hh, y0, side);
        }
        // The ends (x: a = y, b = z), the top and the foot (y: a = z, b = x); a doorway splits the foot in two.
        rect(0, -hw, -1, -hh, hh, -ht, ht);
        rect(0, hw, 1, -hh, hh, -ht, ht);
        rect(1, hh, 1, -ht, ht, -hw, hw);
        if (sill) rect(1, -hh, -1, -ht, ht, -hw, hw);
        else {
            rect(1, -hh, -1, -ht, ht, -hw, x0);
            rect(1, -hh, -1, -ht, ht, x1, hw);
        }
        // The reveals, facing into the opening.
        rect(0, x0, 1, y0, y1, -ht, ht);
        rect(0, x1, -1, y0, y1, -ht, ht);
        rect(1, y1, -1, -ht, ht, x0, x1);
        if (sill) rect(1, y0, 1, -ht, ht, x0, x1);

        return new Geometry(positions, normals, uvs, [], [], indices);
    }

    /**
     * A column: a square plinth and a matching capital, `capWidth` across and `capHeight` tall, with a round
     * shaft of `radius` between them, `height` tall overall and centred on the origin. Three closed pieces that
     * touch; the faces where they meet point opposite ways, so culling never draws both.
     */
    public static Column(segments: number = 16, radius: number = 0.15, height: number = 1,
                         capHeight: number = 0.1, capWidth: number = 0.4): Geometry {
        const positions: V3[] = [];
        const normals: V3[] = [];
        const uvs: V2[] = [];
        const indices: number[] = [];

        const hh = height / 2;
        const ch = Math.min(Math.max(capHeight, 1e-3), height * 0.45);
        const cw = Math.max(capWidth, 1e-3);
        Geometry._pushBox(positions, normals, uvs, indices, [0, -hh + ch / 2, 0], [cw / 2, ch / 2, cw / 2]);
        Geometry._pushBox(positions, normals, uvs, indices, [0, hh - ch / 2, 0], [cw / 2, ch / 2, cw / 2]);
        const r = Math.max(radius, 1e-4);
        Geometry._pushFrustum(positions, normals, uvs, indices, segments, r, r, -hh + ch, hh - ch, true);

        return new Geometry(positions, normals, uvs, [], [], indices);
    }

    /**
     * A quarter pipe: a concave quarter circle of `radius` rising from the floor at +Z to a flat `deck` at the
     * back (-Z), extruded `width` along X. `radius` tall and `deck + radius` deep, centred on the origin. The
     * curve is smooth-shaded; each end is tiled by upright columns under the curve, like `Stairs`' sides.
     */
    public static QuarterPipe(segments: number = 16, width: number = 1, radius: number = 1, deck: number = 0.2): Geometry {
        const positions: V3[] = [];
        const normals: V3[] = [];
        const uvs: V2[] = [];
        const indices: number[] = [];

        const seg = Math.max(2, Math.floor(segments));
        const R = Math.max(radius, 1e-3);
        const dk = Math.max(0, deck);
        const hw = width / 2;
        const depth = dk + R;
        const y0 = -R / 2, z0 = -depth / 2;
        // The curve at alpha: from the deck's edge (alpha 0) down to the floor (alpha pi/2), round the
        // centre (z0 + depth, y0 + R); its outward normal points back at that centre.
        const curve = (i: number): { y: number; z: number; n: V3 } => {
            const alpha = (i / seg) * Math.PI / 2;
            return { y: y0 + R - R * Math.sin(alpha), z: z0 + dk + R - R * Math.cos(alpha),
                     n: [0, Math.sin(alpha), Math.cos(alpha)] };
        };
        const rect = (axis: number, at: number, sign: number, a0: number, a1: number, b0: number, b1: number) =>
            Geometry._pushRect(positions, normals, uvs, indices, axis, at, sign, a0, a1, b0, b1);

        rect(1, y0, -1, z0, z0 + depth, -hw, hw);
        rect(2, z0, -1, -hw, hw, y0, y0 + R);
        if (dk > 0) rect(1, y0 + R, 1, z0, z0 + dk, -hw, hw);

        const strip = positions.length;
        for (let i = 0; i <= seg; ++i) {
            const { y, z, n } = curve(i);
            positions.push([-hw, y, z], [hw, y, z]);
            normals.push(n, [n[0], n[1], n[2]]);
            uvs.push([0, i / seg], [1, i / seg]);
        }
        for (let i = 0; i < seg; ++i) {
            const a = strip + 2 * i, b = a + 1, d = a + 2, c = a + 3;
            indices.push(a, d, c, a, c, b);
        }

        for (const s of [1, -1]) {
            const x = s * hw;
            const from = positions.length;
            if (dk > 0) rect(0, x, s, y0, y0 + R, z0, z0 + dk);
            for (let i = 0; i < seg; ++i) {
                const p = curve(i), q = curve(i + 1);
                const a: V3 = [x, y0, p.z], b: V3 = [x, p.y, p.z], c: V3 = [x, q.y, q.z], d: V3 = [x, y0, q.z];
                // The last column's far edge has no height left: a triangle.
                if (i === seg - 1) {
                    if (s > 0) Geometry._pushTri(positions, normals, uvs, indices, a, b, c, [1, 0, 0]);
                    else Geometry._pushTri(positions, normals, uvs, indices, a, c, b, [-1, 0, 0]);
                } else if (s > 0) Geometry._pushQuad(positions, normals, uvs, indices, a, b, c, d, [1, 0, 0]);
                else Geometry._pushQuad(positions, normals, uvs, indices, a, d, c, b, [-1, 0, 0]);
            }
            Geometry._planarUvs(positions, uvs, from, 2, 1, 1 / Math.max(depth, R));
        }

        return new Geometry(positions, normals, uvs, [], [], indices);
    }

    /**
     * A curved wall: an annular sector of `sweep` radians (a quarter turn by default) on the XZ plane, `radius`
     * to its outer face and `thickness` deep, extruded `height` along Y. Smooth-shaded faces, flat ends and
     * caps; centred on the origin by its bounds.
     */
    public static CurvedWall(segments: number = 16, radius: number = 1, thickness: number = 0.1, height: number = 1,
                             sweep: number = Math.PI / 2): Geometry {
        const positions: V3[] = [];
        const normals: V3[] = [];
        const uvs: V2[] = [];
        const indices: number[] = [];

        const seg = Math.max(1, Math.floor(segments));
        const outer = Math.max(radius, 2e-4);
        const inner = Math.min(Math.max(outer - thickness, 1e-4), outer - 1e-4);
        const turn = Math.min(Math.max(sweep, 1e-3), 2 * Math.PI - 1e-3);
        const hh = height / 2;
        const at = (r: number, a: number, y: number): V3 => [Math.cos(a) * r, y, Math.sin(a) * r];

        // The two curved faces, smooth: outer as Tube's outer wall, inner as its inner one.
        for (const [r, sign] of [[outer, 1], [inner, -1]]) {
            const base = positions.length;
            for (let i = 0; i <= seg; ++i) {
                const a = (i / seg) * turn;
                const n: V3 = [Math.cos(a) * sign, 0, Math.sin(a) * sign];
                positions.push(at(r, a, -hh), at(r, a, hh));
                normals.push(n, [n[0], n[1], n[2]]);
                uvs.push([i / seg, 0], [i / seg, 1]);
            }
            for (let i = 0; i < seg; ++i) {
                const b0 = base + 2 * i, t0 = b0 + 1, b1 = b0 + 2, t1 = b0 + 3;
                if (sign > 0) indices.push(b0, t0, t1, b0, t1, b1);
                else indices.push(b1, t1, t0, b1, t0, b0);
            }
        }
        // Top and bottom, Tube's cap order; then the two cut ends, facing back and forward along the turn.
        const caps = positions.length;
        for (let i = 0; i < seg; ++i) {
            const a0 = (i / seg) * turn, a1 = ((i + 1) / seg) * turn;
            Geometry._pushQuad(positions, normals, uvs, indices,
                at(inner, a0, hh), at(inner, a1, hh), at(outer, a1, hh), at(outer, a0, hh), [0, 1, 0]);
            Geometry._pushQuad(positions, normals, uvs, indices,
                at(outer, a0, -hh), at(outer, a1, -hh), at(inner, a1, -hh), at(inner, a0, -hh), [0, -1, 0]);
        }
        Geometry._planarUvs(positions, uvs, caps, 0, 2, 1 / (2 * outer));
        Geometry._pushQuad(positions, normals, uvs, indices,
            at(inner, 0, -hh), at(inner, 0, hh), at(outer, 0, hh), at(outer, 0, -hh), [0, 0, -1]);
        Geometry._pushQuad(positions, normals, uvs, indices,
            at(inner, turn, -hh), at(outer, turn, -hh), at(outer, turn, hh), at(inner, turn, hh),
            [-Math.sin(turn), 0, Math.cos(turn)]);

        Geometry._recentre(positions);
        return new Geometry(positions, normals, uvs, [], [], indices);
    }

    /**
     * A ladder: two rails `railWidth` square-ish (`depth` deep) at the sides of `width`, and `rungs` square bars
     * between them evenly up its `height`. Centred on the origin; closed boxes that touch.
     */
    public static Ladder(rungs: number = 6, width: number = 0.5, height: number = 1, depth: number = 0.05,
                         railWidth: number = 0.05): Geometry {
        const positions: V3[] = [];
        const normals: V3[] = [];
        const uvs: V2[] = [];
        const indices: number[] = [];

        const n = Math.max(1, Math.floor(rungs));
        const hw = width / 2, hh = height / 2, hd = depth / 2;
        const rw = Math.min(Math.max(railWidth, 1e-3), width / 3);
        Geometry._pushBox(positions, normals, uvs, indices, [-hw + rw / 2, 0, 0], [rw / 2, hh, hd]);
        Geometry._pushBox(positions, normals, uvs, indices, [hw - rw / 2, 0, 0], [rw / 2, hh, hd]);
        const span = width - 2 * rw;
        const bar = Math.min(rw * 0.7, depth * 0.9, height / (n + 1) / 2);
        for (let k = 1; k <= n; ++k)
            Geometry._pushBox(positions, normals, uvs, indices, [0, -hh + (k * height) / (n + 1), 0], [span / 2, bar / 2, bar / 2]);

        return new Geometry(positions, normals, uvs, [], [], indices);
    }

    /**
     * A railing `length` long along X: `posts` square posts `postSize` across, a top rail `railHeight` tall
     * resting on them, and a thinner rail between each pair of posts half way up. Centred on the origin;
     * closed boxes that touch.
     */
    public static Railing(posts: number = 3, length: number = 1, height: number = 1, postSize: number = 0.06,
                          railHeight: number = 0.06): Geometry {
        const positions: V3[] = [];
        const normals: V3[] = [];
        const uvs: V2[] = [];
        const indices: number[] = [];

        const n = Math.max(2, Math.floor(posts));
        const hl = length / 2, hh = height / 2;
        const ps = Math.min(Math.max(postSize, 1e-3), length / n);
        const rh = Math.min(Math.max(railHeight, 1e-3), height / 2);
        const postH = height - rh;
        const xs: number[] = [];
        for (let k = 0; k < n; ++k) xs.push(-hl + ps / 2 + (k * (length - ps)) / (n - 1));

        for (const x of xs)
            Geometry._pushBox(positions, normals, uvs, indices, [x, -hh + postH / 2, 0], [ps / 2, postH / 2, ps / 2]);
        Geometry._pushBox(positions, normals, uvs, indices, [0, hh - rh / 2, 0], [hl, rh / 2, ps / 2]);
        const bar = ps / 2;
        for (let k = 0; k < n - 1; ++k) {
            const xa = xs[k] + ps / 2, xb = xs[k + 1] - ps / 2;
            if (xb - xa > 1e-6)
                Geometry._pushBox(positions, normals, uvs, indices, [(xa + xb) / 2, -hh + postH / 2, 0], [(xb - xa) / 2, bar / 2, bar / 2]);
        }

        return new Geometry(positions, normals, uvs, [], [], indices);
    }

    /**
     * A pipe bend: a tube of `pipeRadius` swept `sweep` radians (a quarter turn by default) round a circle of
     * `bendRadius` on the XZ plane, both ends capped. Centred on the origin by its bounds.
     */
    public static PipeBend(radialSegments: number = 16, tubularSegments: number = 16, bendRadius: number = 0.5,
                           pipeRadius: number = 0.15, sweep: number = Math.PI / 2): Geometry {
        const positions: V3[] = [];
        const normals: V3[] = [];
        const uvs: V2[] = [];
        const indices: number[] = [];

        const R = Math.max(bendRadius, 2e-4);
        const r = Math.min(Math.max(pipeRadius, 1e-4), R - 1e-4);
        const turn = Math.min(Math.max(sweep, 1e-3), 2 * Math.PI - 1e-3);
        Geometry._pushSweep(positions, normals, uvs, indices, Math.max(1, Math.floor(tubularSegments)), radialSegments, r,
            s => {
                const a = s * turn;
                const c = Math.cos(a), sn = Math.sin(a);
                return { c: [c * R, 0, sn * R], t: [-sn, 0, c], n: [c, 0, sn] };
            }, true);

        Geometry._recentre(positions);
        return new Geometry(positions, normals, uvs, [], [], indices);
    }

    /**
     * A coil spring: a wire of `wireRadius` wound `turns` times round the Y axis at `coilRadius`, `height` tall
     * overall, both ends capped. The cross-section's frame is the exact one a helix has (the radial direction is
     * square to its tangent), so the wire never twists. Centred on the origin by its bounds.
     */
    public static Spring(turns: number = 4, coilRadius: number = 0.35, wireRadius: number = 0.05, height: number = 1,
                         segmentsPerTurn: number = 32, radialSegments: number = 12): Geometry {
        const positions: V3[] = [];
        const normals: V3[] = [];
        const uvs: V2[] = [];
        const indices: number[] = [];

        const T = Math.max(0.25, turns);
        const Rc = Math.max(coilRadius, 2e-4);
        const r = Math.min(Math.max(wireRadius, 1e-4), Rc * 0.9);
        const rise = Math.max(0, height - 2 * r);
        const total = 2 * Math.PI * T;
        const rings = Math.max(4, Math.ceil(T * Math.max(8, Math.floor(segmentsPerTurn))));
        Geometry._pushSweep(positions, normals, uvs, indices, rings, radialSegments, r, s => {
            const theta = s * total;
            const c = Math.cos(theta), sn = Math.sin(theta);
            return {
                c: [Rc * c, -rise / 2 + rise * s, Rc * sn],
                t: normalize3([-Rc * sn * total, rise, Rc * c * total]),
                n: [c, 0, sn],
            };
        }, true);

        Geometry._recentre(positions);
        return new Geometry(positions, normals, uvs, [], [], indices);
    }

    /**
     * A (p, q) torus knot lying on the XZ plane: a closed tube of radius `tube` that winds `p` times round the
     * axis and `q` times through the hole of a torus of size `radius`. Centred on the origin by its bounds.
     */
    public static TorusKnot(tubularSegments: number = 128, radialSegments: number = 12, radius: number = 0.35,
                            tube: number = 0.08, p: number = 2, q: number = 3): Geometry {
        const positions: V3[] = [];
        const normals: V3[] = [];
        const uvs: V2[] = [];
        const indices: number[] = [];

        const P = Math.max(1, Math.floor(p)), Q = Math.max(1, Math.floor(q));
        const span = 2 * Math.PI * P;
        // The usual knot curve, turned to lie on XZ (y -> -z, z -> y: a rotation, so the winding is kept).
        const curve = (u: number): V3 => {
            const cs = Math.cos((Q / P) * u);
            const x = radius * (2 + cs) * 0.5 * Math.cos(u);
            const y = radius * (2 + cs) * 0.5 * Math.sin(u);
            const z = radius * Math.sin((Q / P) * u) * 0.5;
            return [x, z, -y];
        };
        Geometry._pushSweep(positions, normals, uvs, indices, Math.max(8, Math.floor(tubularSegments)), radialSegments,
            Math.max(tube, 1e-4), s => {
                const u = s * span;
                const c = curve(u), ahead = curve(u + 1e-3), behind = curve(u - 1e-3);
                const t = normalize3(sub3(ahead, behind));
                // Square the direction from the knot's centre off the tangent: a normal that turns with the knot.
                const out = add3(ahead, behind);
                return { c, t, n: normalize3(sub3(out, scale3(t, dot3(out, t)))) };
            }, false);

        Geometry._recentre(positions);
        return new Geometry(positions, normals, uvs, [], [], indices);
    }

    /**
     * A spur gear lying on the XZ plane, `thickness` along Y: `teeth` flat-topped teeth from `rootRadius` out to
     * `outerRadius`, and an axle hole of `holeRadius`. Flat walls; each face is strips between the hole and the
     * rim. Centred on the origin by its bounds.
     */
    public static Gear(teeth: number = 12, outerRadius: number = 0.5, rootRadius: number = 0.4, thickness: number = 0.2,
                       holeRadius: number = 0.1): Geometry {
        const positions: V3[] = [];
        const normals: V3[] = [];
        const uvs: V2[] = [];
        const indices: number[] = [];

        const n = Math.max(3, Math.floor(teeth));
        const Ro = Math.max(outerRadius, 3e-3);
        const Rr = Math.min(Math.max(rootRadius, 2e-3), Ro - 1e-4);
        const Rh = Math.min(Math.max(holeRadius, 1e-3), Rr - 1e-3);
        const hh = thickness / 2;
        const pitch = (2 * Math.PI) / n;

        // Four corners per tooth: up the flank, across the tip, down the flank; the root runs to the next tooth.
        const profile: { a: number; r: number }[] = [];
        for (let k = 0; k < n; ++k) {
            const a = k * pitch;
            profile.push({ a, r: Rr }, { a: a + 0.15 * pitch, r: Ro }, { a: a + 0.45 * pitch, r: Ro }, { a: a + 0.6 * pitch, r: Rr });
        }
        const m = profile.length;
        const rim = (k: number, y: number): V3 => [Math.cos(profile[k].a) * profile[k].r, y, Math.sin(profile[k].a) * profile[k].r];
        const hole = (k: number, y: number): V3 => [Math.cos(profile[k].a) * Rh, y, Math.sin(profile[k].a) * Rh];

        const faces = positions.length;
        for (let k = 0; k < m; ++k) {
            const k1 = (k + 1) % m;
            Geometry._pushQuad(positions, normals, uvs, indices, hole(k, hh), hole(k1, hh), rim(k1, hh), rim(k, hh), [0, 1, 0]);
            Geometry._pushQuad(positions, normals, uvs, indices, rim(k, -hh), rim(k1, -hh), hole(k1, -hh), hole(k, -hh), [0, -1, 0]);
        }
        Geometry._planarUvs(positions, uvs, faces, 0, 2, 1 / (2 * Ro));
        for (let k = 0; k < m; ++k) {
            const k1 = (k + 1) % m;
            // An edge running CCW round +Y faces (dz, -dx) outward; the hole's walls face the other way.
            const e = sub3(rim(k1, 0), rim(k, 0));
            Geometry._pushQuad(positions, normals, uvs, indices, rim(k, -hh), rim(k, hh), rim(k1, hh), rim(k1, -hh),
                normalize3([e[2], 0, -e[0]]));
            const eh = sub3(hole(k1, 0), hole(k, 0));
            Geometry._pushQuad(positions, normals, uvs, indices, hole(k1, -hh), hole(k1, hh), hole(k, hh), hole(k, -hh),
                normalize3([-eh[2], 0, eh[0]]));
        }

        Geometry._recentre(positions);
        return new Geometry(positions, normals, uvs, [], [], indices);
    }

    /**
     * A star of `points` points on the XY plane, `outerRadius` to its tips and `innerRadius` to the notches
     * between them, extruded `depth` along Z; one tip points up. Each face is a fan round a real centre vertex
     * (a star is fan-able from its centre); flat walls. Centred on the origin by its bounds.
     */
    public static Star(points: number = 5, outerRadius: number = 0.5, innerRadius: number = 0.2, depth: number = 0.2): Geometry {
        const positions: V3[] = [];
        const normals: V3[] = [];
        const uvs: V2[] = [];
        const indices: number[] = [];

        const n = Math.max(3, Math.floor(points));
        const R = Math.max(outerRadius, 2e-4);
        const r = Math.min(Math.max(innerRadius, 1e-4), R - 1e-4);
        const hd = depth / 2;
        const ring: V2[] = [];
        for (let k = 0; k < 2 * n; ++k) {
            const a = Math.PI / 2 + (k * Math.PI) / n;
            const rad = k % 2 === 0 ? R : r;
            ring.push([Math.cos(a) * rad, Math.sin(a) * rad]);
        }
        const count = ring.length;

        for (const s of [1, -1]) {
            const centre = positions.length;
            positions.push([0, 0, s * hd]);
            normals.push([0, 0, s]);
            uvs.push([0.5, 0.5]);
            for (const p of ring) {
                positions.push([p[0], p[1], s * hd]);
                normals.push([0, 0, s]);
                uvs.push([0.5 + (s * p[0]) / R / 2, 0.5 + p[1] / R / 2]);
            }
            for (let k = 0; k < count; ++k) {
                const a = centre + 1 + k, b = centre + 1 + ((k + 1) % count);
                if (s > 0) indices.push(centre, a, b);
                else indices.push(centre, b, a);
            }
        }
        for (let k = 0; k < count; ++k) {
            const q0 = ring[k], q1 = ring[(k + 1) % count];
            // The outline runs CCW seen from +Z, so an edge (dx, dy) faces (dy, -dx).
            Geometry._pushQuad(positions, normals, uvs, indices,
                [q0[0], q0[1], -hd], [q1[0], q1[1], -hd], [q1[0], q1[1], hd], [q0[0], q0[1], hd],
                normalize3([q1[1] - q0[1], -(q1[0] - q0[0]), 0]));
        }

        Geometry._recentre(positions);
        return new Geometry(positions, normals, uvs, [], [], indices);
    }

    public static async Terrain(heightmapPath: string): Promise<Geometry> {
        return new Promise<Geometry>((resolve, reject) => {
            const positions: [number, number, number][] = [];
            const normals: [number, number, number][] = [];
            const uvs: [number, number][] = [];
            const indices: number[] = [];

            imageToArray(heightmapPath).then((image: { data: Uint8Array, width: number, height: number }) => {
                const width = image.width;
                const height = image.height;
    
                const halfWidth = width / 2;
                const halfHeight = height / 2;
                let data = image.data;

                const amplitude = Math.sqrt(Math.max(width, height)) / 2;
    
                for (let i = 0; i <= width; i++) {
                    for (let j = 0; j <= height; j++) {
                        const x = -halfWidth + j;
                        const y = ((data[(i * height + j) * 4] / 255 ) * 2 - 1) * amplitude;
                        const z = halfHeight - i;
    
                        positions.push([x, y, z]);
                        uvs.push([j / height, i / width]);
                        let normal = vec3.fromValues(0.0, 0.0, 0.0);
                        if (i > 0 && j > 0) {
                            const v1 = vec3.fromValues(positions[i * (height + 1) + j][0], positions[i * (height + 1) + j][1], positions[i * (height + 1) + j][2]);
                            const v2 = vec3.fromValues(positions[(i - 1) * (height + 1) + j][0], positions[(i - 1) * (height + 1) + j][1], positions[(i - 1) * (height + 1) + j][2]);
                            const v3 = vec3.fromValues(positions[i * (height + 1) + j - 1][0], positions[i * (height + 1) + j - 1][1], positions[i * (height + 1) + j - 1][2]);
                            const v4 = vec3.fromValues(positions[(i - 1) * (height + 1) + j - 1][0], positions[(i - 1) * (height + 1) + j - 1][1], positions[(i - 1) * (height + 1) + j - 1][2]);
                            const e1 = vec3.create();
                            const e2 = vec3.create();
                            const e3 = vec3.create();
                            const e4 = vec3.create();
                            vec3.sub(e1, v1, v2);
                            vec3.sub(e2, v1, v3);
                            vec3.sub(e3, v1, v4);
                            vec3.sub(e4, v2, v3);
                            const t1 = vec3.create();
                            const t2 = vec3.create();
                            const t3 = vec3.create();
                            const t4 = vec3.create();
                            vec3.cross(t1, e1, e2);
                            vec3.cross(t2, e1, e3);
                            vec3.cross(t3, e1, e4);
                            vec3.cross(t4, e2, e3);
                            vec3.add(normal, normal, t1);
                            vec3.add(normal, normal, t2);
                            vec3.add(normal, normal, t3);
                            vec3.add(normal, normal, t4);
                            vec3.normalize(normal, normal);
                            vec3.scale(normal, normal, -1.0);
                        }
                        normals.push([normal[0], normal[1], normal[2]]);
                    }
                }
    
                for (let i = 0; i < width - 1; i++) {
                    for (let j = 0; j < height - 1; j++) {
                        const topLeft = i * (height + 1) + j;
                        const topRight = topLeft + 1;
                        const bottomLeft = (i + 1) * (height + 1) + j;
                        const bottomRight = bottomLeft + 1;
                
                        // Change the order of indices to create triangles in a counter-clockwise direction
                        indices.push(topLeft, topRight, bottomLeft);
                        indices.push(topRight, bottomRight, bottomLeft);
                    }
                }
    
                resolve(new Geometry(positions, normals, uvs, [], [], indices));
            }
            ).catch((error: unknown) => {
                reject(error);
            });
        });
    }
}