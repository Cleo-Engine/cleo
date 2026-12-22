import { isQuantizedGeometry } from "../elements/quantizedVertices";
import { Mesh } from './mesh';
import type { ElementDraw } from './elementStates';
import { Material } from './material';
import { Geometry } from '../core/geometry';
import type { ImportTransform } from './utils/gltfLoader';
import type { AnimatedModel } from '../animation/animatedModel';
import { Logger } from '../core/logger';
import { SharedGeometry } from './sharedGeometry';
import { QUANTIZED_ELEMENT_VERTEX } from './rhi/vertexLayouts';
import { buildMeshShape, isFlatShape, parseMeshShape, type MeshShape } from '../core/shapes/shapes';

interface FromPathptions {
    filePaths: string[];
    material?: Material;
}

interface FromFileOptions {
    files: File[]
    material?: Material;
}

/** A model file read into meshes: what {@link Model.fromPath} and {@link Model.fromFile} build models from. */
export type ImportedMesh = { name: string, geometry: Geometry, material: Material, transform?: ImportTransform };

/**
 * What reads model files (FBX, OBJ, glTF...) for {@link Model.fromPath} and {@link Model.fromFile}: the model
 * loader (loader.ts, with assimp's 5 MB of WASM and the glTF reader). Installed by the full engine (src/cleo.ts)
 * rather than imported here, so a published application, which loads its models packed and never reads a model
 * file, does not carry the importers.
 */
export interface ModelFileImporter {
    loadModelsFromPath(filePaths: string[]): Promise<ImportedMesh[]>;
    loadModelsFromFile(files: File[]): Promise<ImportedMesh[]>;
    /** Skinned, animated models read from a glTF file, for {@link AnimatedModel.fromPath}. */
    loadAnimatedModelsFromPath?(filePath: string): Promise<ImportedAnimatedModel[]>;
    /** Skinned, animated models read from uploaded glTF files, for {@link AnimatedModel.fromFile}. */
    loadAnimatedModelsFromFile?(files: File[]): Promise<ImportedAnimatedModel[]>;
}

/** One animated model a glTF file holds, as the importer reads it. */
export type ImportedAnimatedModel = { name: string, model: AnimatedModel, transform?: ImportTransform };

let modelFileImporter: ModelFileImporter | null = null;

/** Install what {@link Model.fromPath} and {@link Model.fromFile} read files with (src/cleo.ts installs the loader). */
export function setModelFileImporter(importer: ModelFileImporter | null): void {
    modelFileImporter = importer;
}

/** @internal The installed importer, or an error saying this build reads no model files. */
export function requireModelFileImporter(): ModelFileImporter {
    if (!modelFileImporter)
        throw new Error('Model: this build reads no model files (import them in Studio; a published application loads its models packed)');
    return modelFileImporter;
}

/** One slice of a model's index buffer, drawn with `materials[i]`. */
export type Submesh = { start: number; count: number };

/** The index of the submesh whose index range holds `triangle`'s first index, or 0 when none does (see Model.submeshOfTriangle). */
export function submeshOfTriangle(submeshes: readonly Submesh[], triangle: number): number {
    const first = triangle * 3;
    for (let i = 0; i < submeshes.length; i++) {
        const s = submeshes[i];
        if (first >= s.start && first < s.start + s.count) return i;
    }
    return 0;
}

/**
 * A geometry's buffers as they go into a serialized model — **typed arrays, copied**.
 *
 * Not `Array.from`: a plain `number[]` is PACKED_DOUBLE_ELEMENTS, 8 bytes per element, so writing a mesh
 * out that way doubles it, and an asset library of them stops fitting through a structured clone
 * (`DataCloneError … out of memory` on the way to IndexedDB). Everything that reads this shape back
 * already prefers typed arrays: `Geometry`'s constructor passes a `Float32Array`/`Uint32Array` through
 * with NO copy, and both the bundle and publish packers convert to typed arrays as their first step.
 *
 * Copied rather than aliased on purpose. `Array.from` was also acting as a defensive copy, and handing
 * out the live buffer would leave a stored asset sharing memory with the scene it was captured from.
 * A copy at 4 bytes an element is still half of what this used to cost.
 */
export function serializeGeometry(geometry: Geometry): any {
    return {
        positions: new Float32Array(geometry.positions),
        normals: new Float32Array(geometry.normals),
        tangents: new Float32Array(geometry.tangents),
        bitangents: new Float32Array(geometry.bitangents),
        texCoords: new Float32Array(geometry.uvs),
        indices: new Uint32Array(geometry.indices),
        // Written only when the mesh has one, so every mesh saved before keeps its bytes.
        ...(geometry.hasLightmapUVs ? { lightmapUVs: new Float32Array(geometry.lightmapUVs) } : {}),
    };
}

/**
 * A {@link Geometry} from {@link serializeGeometry}'s shape (and the lightmap uv set when it has one). `noTangents`
 * (never saved: what an Element Model's batches are read with) works out no tangent frame for a mesh without one. An
 * Element Model's batch saved quantized (elements/batchGeometry.ts) holds its vertices so.
 */
export function parseGeometry(g: any): Geometry {
    if (isQuantizedGeometry(g)) return Geometry.fromQuantized(g.quantized, { origin: g.origin, size: g.size }, g.indices);
    const geometry = new Geometry(g.positions, g.normals, g.texCoords, g.tangents, g.bitangents, g.indices, g.noTangents !== true);
    if (g.lightmapUVs && g.lightmapUVs.length) geometry.setLightmapUVs(g.lightmapUVs);
    return geometry;
}

/**
 * The program an Element Model batch's vertex buffer is written for (Model.vertexProgram): the element programs'
 * vertex (modelVertex.wgsl `CLEO_ELEMENT`), its position and normal alone.
 */
export const ELEMENT_VERTEX_PROGRAM = 'pbrElement';

export class Model {
    private _geometry: Geometry;
    // Bumped on every swap; `ModelNode` compares it to decide whether the upload is still valid.
    private _geometryVersion: number = 0;
    private _shape: Readonly<MeshShape> | null = null;
    // Its own, or, for a model whose geometry is shared (`_sharedKey`), the mesh every model drawing that geometry in
    // the same vertex layout uses (bindSharedMesh).
    private _mesh: Mesh;
    /** The key the geometry is shared under (SharedGeometry), or null when the geometry is this model's own. */
    private _sharedKey: string | null = null;
    /** The vertex layout of the shared mesh this model holds, or null when it holds none. */
    private _sharedLayout: string | null = null;
    // One material per submesh; `material` is the get/set alias for `materials[0]`.
    private _materials: Material[];
    // Index ranges parallel to `_materials`, empty when the model is one whole-buffer draw. All parts
    // must share `type` and `config.transparent` — the renderer picks its pass from `materials[0]`.
    private _submeshes: Submesh[];
    /** Set by {@link setDrawRanges}: the ranges are what is drawn, however few (none draws nothing). */
    private _explicitRanges = false;
    /**
     * An Element Model batch (src/core/scene/nodes/elementModelNode.ts): each vertex's element look, and which
     * elements this model's draws keep. Drawn through the element programs (graphics/elementStates.ts); runtime only.
     */
    public elementDraw: ElementDraw | null = null;

    /**
     * The program its vertex buffer is written for: what `ModelNode.initializeModel` packs it to, and every pass that
     * draws it names as the buffer's (`builtFor`), whichever program draws. Its material's, except an Element Model
     * batch's: the element programs' vertex, its position and normal alone (24 bytes where the PBR vertex is 56), or
     * those quantized (12: Geometry.quantizedFrame), which is a layout's name and not a program's.
     */
    public get vertexProgram(): string {
        if (!this.elementDraw) return this.material.type;
        return this._geometry.quantizedFrame ? QUANTIZED_ELEMENT_VERTEX : ELEMENT_VERTEX_PROGRAM;
    }

    constructor(geometry: Geometry, material: Material | Material[], submeshes: Submesh[] = []) {
        this._geometry = geometry;
        this._materials = Array.isArray(material) ? (material.length ? material : [Material.Default({})]) : [material];
        // A submesh list that does not line up with the materials is dropped, and the model falls back
        // to one whole-buffer draw with materials[0].
        this._submeshes = submeshes.length === this._materials.length ? submeshes : [];
        if (submeshes.length && submeshes.length !== this._materials.length)
            Logger.warn(`Model: ${submeshes.length} submeshes vs ${this._materials.length} materials — submeshes dropped`, 'Model');

        this._mesh = new Mesh();
    }

    /**
     * A shape the engine makes itself, keeping its parameters ({@link shape}). With no `material` it has the default one,
     * drawn on both sides when the shape is flat.
     */
    public static fromShape(shape: MeshShape, material: Material = Material.Default({}, isFlatShape(shape.kind) ? { side: 'double' } : undefined)): Model {
        const model = new Model(buildMeshShape(shape), material);
        model._shape = shape;
        return model;
    }

    public static fromPath(config: FromPathptions): Promise<{name: string, model: Model, transform?: ImportTransform}[]> {
        return new Promise<{name: string, model: Model, transform?: ImportTransform}[]>((resolve, reject) => {
            Promise.resolve().then(() => requireModelFileImporter().loadModelsFromPath(config.filePaths))
            .then((meshes) => {
                const models: {name: string, model: Model, transform?: ImportTransform}[] = [];
                for (const mesh of meshes)
                    models.push({
                        name: mesh.name,
                        model: new Model( mesh.geometry, config?.material ? config.material : mesh.material),
                        transform: mesh.transform
                    });
                resolve(models);
            })
            .catch(err => reject(err));
        });
    }

    public static fromFile(config: FromFileOptions): Promise<{name: string, model: Model, transform?: ImportTransform}[]> {
        return new Promise<{name: string, model: Model, transform?: ImportTransform}[]>((resolve, reject) => {
            Promise.resolve().then(() => requireModelFileImporter().loadModelsFromFile(config.files))
            .then((meshes) => {
                const models: {name: string, model: Model, transform?: ImportTransform}[] = [];
                for (const mesh of meshes)
                    models.push({
                        name: mesh.name,
                        model: new Model( mesh.geometry, config?.material ? config.material : mesh.material),
                        transform: mesh.transform
                    });
                resolve(models);
            })
            .catch(err => reject(err));
        });
    }

    public static parse(data: any): Model {
        // A `geometryKey` (a host that knows two models draw the same geometry: SharedGeometry) takes the geometry
        // every live model with that key uses, so a scene placing an asset another live scene has reads and uploads
        // nothing. The arrays beside it, when the JSON carries them too, are what the first one is built from.
        const key = typeof data.geometryKey === 'string' && data.geometryKey ? data.geometryKey : null;
        const shared = key ? SharedGeometry.acquire(key, data.geometry ? () => parseGeometry(data.geometry) : undefined) : null;
        if (key && !shared && !data.geometry)
            Logger.error(`Model: geometry '${key}' is neither resident nor in the scene data; the model is drawn empty.`, 'Model');
        const geometry = shared ?? parseGeometry(data.geometry ?? {});

        // Both shapes must read: `materials`/`submeshes` is the multi-material form, `material` the single one.
        const materials = Array.isArray(data.materials) && data.materials.length
            ? data.materials.map((m: any) => Material.parse(m))
            : [Material.parse(data.material)];

        const model = new Model(geometry, materials, Array.isArray(data.submeshes) ? data.submeshes : []);
        if (shared) model._sharedKey = key;
        model._shape = parseMeshShape(data.shape);
        return model;
    }

    public serialize(): any {
        const geometry = serializeGeometry(this._geometry);

        // `material` is written for every model so readers of the single-material shape keep working;
        // `materials`/`submeshes` appear only when there are several.
        const out: any = { geometry, material: this._materials[0].serialize() };
        if (this._submeshes.length > 1) {
            out.materials = this._materials.map(m => m.serialize());
            out.submeshes = this._submeshes.map(s => ({ start: s.start, count: s.count }));
        }
        if (this._shape) out.shape = { ...this._shape };
        return out;
    }

    public get geometry(): Geometry { return this._geometry; }
    /** Identity of the current geometry, for `ModelNode`'s re-upload check. */
    public get geometryVersion(): number { return this._geometryVersion; }
    /**
     * The shape the geometry was made from, with its parameters, or null when nobody said: a mesh of its own, or a shape
     * in a project saved before they were kept (`ModelNode.shape` knows those too).
     */
    public get shape(): Readonly<MeshShape> | null { return this._shape; }
    /** The key this model's geometry is shared under (see SharedGeometry), or null when it is the model's own. */
    public get sharedGeometryKey(): string | null { return this._sharedKey; }

    /**
     * For a model whose geometry is shared: draw with the mesh every model of that geometry uses in vertex layout
     * `layout`, which `upload` fills the first time (no model had it in that layout yet). False, binding nothing, for
     * a model whose geometry is its own. ModelNode.initializeModel calls it in place of uploading.
     */
    public bindSharedMesh(layout: string, upload: (mesh: Mesh) => void): boolean {
        const key = this._sharedKey;
        if (key === null) return false;
        if (this._sharedLayout === layout) return true;
        const mesh = SharedGeometry.acquireMesh(key, layout, () => { const m = new Mesh(); upload(m); return m; });
        // Its own mesh was never uploaded (a shared model never draws with it), or it is another layout's.
        if (this._sharedLayout !== null) SharedGeometry.releaseMesh(key, this._sharedLayout);
        else this._mesh.dispose();
        this._mesh = mesh;
        this._sharedLayout = layout;
        return true;
    }

    /** Let go of the shared geometry and mesh, leaving the model an empty mesh of its own. */
    private _leaveShared(): void {
        const key = this._sharedKey;
        if (key === null) return;
        if (this._sharedLayout !== null) {
            SharedGeometry.releaseMesh(key, this._sharedLayout);
            this._sharedLayout = null;
            this._mesh = new Mesh();
        }
        this._sharedKey = null;
        SharedGeometry.release(key);
    }


    /**
     * Replace this model's geometry, by default with one that is no shape's: pass the `shape` it was made from, or the
     * one the model had when only its vertices were re-indexed. Its callers own their mesh outright:
     * `Terrain._rebuildChunksIfDensityChanged`, Studio's transform gizmo, which
     * swaps a handle between a resting and a thicker hover shape (`gizmoHandles.thickenHandles`),
     * `ClothNode`, whose panel is rebuilt when its size or resolution changes, and `ModelNode.setShape`.
     *
     * Chunks are built in the terrain's constructor, before any layer exists, so the first `setLayer` is
     * when the real vertex density becomes knowable and every chunk has to be rebuilt at it. That
     * changes the vertex COUNT, and `Mesh.updateVertexData` is a fixed-size write. Bumping the version
     * makes
     * `ModelNode.initialized` go false, which re-runs `initializeModel` and therefore `Mesh.create`,
     * which reallocates. Little else should call it: an ordinary model's geometry is the
     * authored asset, and `serialize()` writes it. The bar is ownership — a model whose geometry is a
     * shared asset, or that anything else may serialize, must not be swapped under its users.
     */
    public setGeometry(geometry: Geometry, shape: Readonly<MeshShape> | null = null): void {
        this._shape = shape;
        if (this._geometry === geometry) return;
        // A shared geometry is not this model's to swap: it takes a mesh of its own from here on.
        this._leaveShared();
        this._geometry = geometry;
        this._geometryVersion++;
    }
    /**
     * Release this model's GPU buffers.
     *
     * Dropping the last JS reference to a `Model` frees NOTHING — the VBO, IBO and VAO are driver
     * objects the GC cannot reach (see Mesh.dispose). Nothing called this until Studio was found
     * orphaning a full mesh set on every model re-instantiation, LOD regenerate and scene resync.
     *
     * Call it ONLY where the caller provably owns the mesh and is discarding it for good. It is
     * deliberately NOT wired into `Node.removeChild`: re-parenting goes through that too, and foliage
     * prototypes and terrain chunks share meshes, so an over-eager call renders geometry invisible with
     * no error at all. Safe to call twice.
     *
     * A model whose geometry is shared lets go of it instead: the mesh is destroyed with the last model drawing it.
     */
    public dispose(): void {
        this._leaveShared();
        this._mesh.dispose();
    }

    public get mesh(): Mesh { return this._mesh; }
    /** The first material. Assigning replaces it, leaving any further submesh materials alone. */
    public get material(): Material { return this._materials[0]; }
    public set material(material: Material) { this._materials[0] = material; }
    public get materials(): Material[] { return this._materials; }
    public set materials(materials: Material[]) { if (materials.length) this._materials = materials; }
    /** Index ranges parallel to {@link materials}; empty when the whole index buffer is one draw. */
    public get submeshes(): Submesh[] { return this._submeshes; }
    /** True when this model needs one draw call per material rather than a single whole-buffer draw. */
    public get hasSubmeshes(): boolean { return this._explicitRanges || this._submeshes.length > 1; }

    /**
     * Draw only `ranges` of the index buffer, each with its material (parallel): what an Element Model redraws its
     * batches with when elements are coloured, hidden or highlighted (src/core/scene/nodes/elementModelNode.ts), with
     * no new geometry and nothing uploaded. Every material must share the first's type and transparency. One range or
     * none is drawn as given (none draws nothing); `null` stops drawing them as ranges (the ranges set last stay as
     * the model's submeshes: a model drawn this way is never serialized).
     */
    public setDrawRanges(ranges: Submesh[] | null, materials?: Material[]): void {
        if (!ranges) { this._explicitRanges = false; return; }
        if (materials && materials.length !== ranges.length) throw new Error(`Model.setDrawRanges: ${ranges.length} ranges vs ${materials.length} materials`);
        this._submeshes = ranges;
        if (materials && materials.length) this._materials = materials;
        this._explicitRanges = true;
    }

    /**
     * Draw the whole index buffer in one draw again, with `material` (the first material by default): what undoes
     * {@link setDrawRanges}, whose ranges would otherwise stay as the model's submeshes.
     */
    public drawWhole(material: Material = this._materials[0]): void {
        this._submeshes = [];
        this._explicitRanges = false;
        this._materials = [material];
    }

    /**
     * Which submesh (material slot) holds `triangle`, a triangle index into the geometry (a raycast hit's
     * `triangle`): the slot whose index range covers its first index. 0 for a single-draw model, and for a
     * triangle no range covers.
     */
    public submeshOfTriangle(triangle: number): number {
        return submeshOfTriangle(this._submeshes, triangle);
    }
}