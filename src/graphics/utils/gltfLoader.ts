import { Geometry } from "../../core/geometry";
import { Material, type FoliageSurfaceConfig, type InteractionConfig, type WindConfig } from "../material";
import { extrasOfGltfExtensions, type ExtraId, type ExtraValue } from "../materialExtras";
import { TextureManager } from "../systems/textureManager";
import { AnimatedModel, Skin, Animation, AnimationSampler, AnimationChannel, AnimationCurve, morphOnlyJoints, morphOnlySkin } from "../../animation/animatedModel";
import { bakeClipCubicSplines } from "../../animation/samplerBake";
import { strongestInfluences } from "../../animation/jointInfluences";
import { mirrorMorphTargetsX, morphTargetsFromDense, uniqueMorphNames, type MorphTargets } from "../../animation/morphTargets";
import { Logger } from "../../core/logger";
import { mat4, quat, vec3 } from "gl-matrix";
import { decomposeTRS } from "../../core/math";
import { collapseFbxPivots } from "./fbxPivots";
import { MeshoptDecoder } from "meshoptimizer/decoder";
import { applyImportRules, headerFacts, type ImportNote, type MaterialSource } from "./importMaterialRules";
import { materialFromDescriptor } from "./materialFromDescriptor";

// GLTF Types based on the specification
interface GLTFAsset {
    version: string;
    generator?: string;
    copyright?: string;
}

interface GLTFBuffer {
    uri?: string;
    byteLength: number;
}

/** EXT_meshopt_compression on a bufferView: where its compressed bytes are and how to decode them. */
interface MeshoptCompression {
    buffer: number;
    byteOffset?: number;
    byteLength: number;
    byteStride: number;
    count: number;
    mode: 'ATTRIBUTES' | 'TRIANGLES' | 'INDICES';
    filter?: 'NONE' | 'OCTAHEDRAL' | 'QUATERNION' | 'EXPONENTIAL' | 'COLOR';
}

/** KHR_texture_transform: uv' = offset + R(rotation) * (scale * uv). */
interface TextureTransform {
    offset?: [number, number];
    rotation?: number;
    scale?: [number, number];
}

type GLTFTextureInfo = { index: number; extensions?: { KHR_texture_transform?: TextureTransform } };

interface GLTFBufferView {
    buffer: number;
    byteOffset?: number;
    byteLength: number;
    byteStride?: number;
    target?: number;
    extensions?: { EXT_meshopt_compression?: MeshoptCompression };
}

interface GLTFAccessor {
    bufferView?: number;
    byteOffset?: number;
    componentType: number;
    count: number;
    type: string;
    max?: number[];
    min?: number[];
    normalized?: boolean;
    /**
     * Only some elements stored: `values` replace the listed `indices` of the base (the bufferView's data, or
     * zeros when there is none). How exporters write morph targets, which move a few vertices of many.
     */
    sparse?: {
        count: number;
        indices: { bufferView: number; byteOffset?: number; componentType: number };
        values: { bufferView: number; byteOffset?: number };
    };
}

interface GLTFMaterial {
    name?: string;
    pbrMetallicRoughness?: {
        baseColorFactor?: number[];
        baseColorTexture?: GLTFTextureInfo;
        metallicFactor?: number;
        roughnessFactor?: number;
        metallicRoughnessTexture?: GLTFTextureInfo;
    };
    normalTexture?: GLTFTextureInfo;
    occlusionTexture?: GLTFTextureInfo;
    emissiveTexture?: GLTFTextureInfo;
    emissiveFactor?: number[];
    alphaMode?: string;
    alphaCutoff?: number;
    doubleSided?: boolean;
    /**
     * The material extensions this loader reads.
     *
     * `emissiveFactor` is capped at 1 per channel by the spec, so glTF has the same problem this engine
     * had: an emissive surface cannot be authored bright enough to do anything in an HDR pipeline.
     * `KHR_materials_emissive_strength` is the spec's answer, and it maps exactly onto
     * `emissiveIntensity`. Silently dropping it meant every emissive material imported from a modern
     * exporter arrived at a fraction of its authored brightness.
     */
    extensions?: {
        KHR_materials_emissive_strength?: { emissiveStrength?: number };
        /**
         * Thin-surface diffuse transmission — maps onto the PBR `translucency` (leaves, grass). The
         * optional texture and colour factor are not read: the transmission colour is the base colour.
         */
        KHR_materials_diffuse_transmission?: { diffuseTransmissionFactor?: number };
        /** Read into the material EXTRAS (graphics/materialExtras.ts `extrasOfGltfExtensions`); textures are not. */
        KHR_materials_clearcoat?: { clearcoatFactor?: number; clearcoatRoughnessFactor?: number };
        KHR_materials_anisotropy?: { anisotropyStrength?: number; anisotropyRotation?: number };
        KHR_materials_iridescence?: { iridescenceFactor?: number; iridescenceIor?: number;
                                      iridescenceThicknessMinimum?: number; iridescenceThicknessMaximum?: number };
        /** Read into Refraction (`extrasOfGltfExtensions`); the textures by utils/importMaterialRules.ts. */
        KHR_materials_transmission?: { transmissionFactor?: number; transmissionTexture?: GLTFTextureInfo };
        KHR_materials_volume?: { thicknessFactor?: number; thicknessTexture?: GLTFTextureInfo;
                                 attenuationDistance?: number; attenuationColor?: number[] };
        KHR_materials_ior?: { ior?: number };
        KHR_materials_dispersion?: { dispersion?: number };
        KHR_materials_specular?: { specularFactor?: number; specularTexture?: GLTFTextureInfo;
                                   specularColorFactor?: number[]; specularColorTexture?: GLTFTextureInfo };
        KHR_materials_unlit?: Record<string, never>;
        KHR_materials_pbrSpecularGlossiness?: { diffuseFactor?: number[]; diffuseTexture?: GLTFTextureInfo;
                                                specularFactor?: number[]; glossinessFactor?: number;
                                                specularGlossinessTexture?: GLTFTextureInfo };
    };
    /**
     * Engine settings glTF has no field for, written by Cleo's own exporters (the Creator's Foliage
     * mode). Read back so a generated plant arrives already swaying.
     */
    extras?: { cleo?: { wind?: WindConfig; translucencyTint?: number[]; interaction?: InteractionConfig;
                        materialType?: string; foliage?: FoliageSurfaceConfig } };
}

/** `KHR_materials_diffuse_transmission`'s factor, clamped; 0 when the material does not use it. */
function translucencyOf(m: GLTFMaterial): number {
    const t = m.extensions?.KHR_materials_diffuse_transmission?.diffuseTransmissionFactor;
    return typeof t === 'number' && Number.isFinite(t) ? Math.min(1, Math.max(0, t)) : 0;
}

/**
 * The transmission tint: Cleo's own `extras.cleo.translucencyTint` ([r, g, b, blend]) when a Cleo exporter
 * wrote one, else the standard `diffuseTransmissionColorFactor` read as a full blend toward that colour.
 */
function translucencyTintOf(m: GLTFMaterial): number[] | undefined {
    const own = m.extras?.cleo?.translucencyTint;
    if (Array.isArray(own) && own.length === 4 && own.every(x => typeof x === 'number' && Number.isFinite(x))) return own;
    const c = (m.extensions?.KHR_materials_diffuse_transmission as any)?.diffuseTransmissionColorFactor;
    if (Array.isArray(c) && c.length === 3 && c.every((x: unknown) => typeof x === 'number' && Number.isFinite(x)) && c.some((x: number) => x !== 1))
        return [c[0], c[1], c[2], 1];
    return undefined;
}

/** The Cleo interaction block in a material's extras (`interactBend`, `interactRecovery`), or undefined. */
function interactionOf(m: GLTFMaterial): InteractionConfig | undefined {
    const i = m.extras?.cleo?.interaction;
    return i && typeof i === 'object' ? i : undefined;
}

/**
 * The Cleo foliage block (`extras.cleo.materialType: 'foliage'` + `extras.cleo.foliage`): the material is a
 * FOLIAGE material, with these surface settings. Undefined for any other material.
 */
function foliageOf(m: GLTFMaterial): FoliageSurfaceConfig | undefined {
    if (m.extras?.cleo?.materialType !== 'foliage') return undefined;
    const f = m.extras.cleo.foliage;
    return f && typeof f === 'object' ? f : {};
}

/** The Cleo wind block in a material's extras, or undefined. Never trusted beyond being an object. */
function windOf(m: GLTFMaterial): WindConfig | undefined {
    const w = m.extras?.cleo?.wind;
    return w && typeof w === 'object' ? w : undefined;
}

interface GLTFTexture {
    sampler?: number;
    source?: number;
    /** Image formats a browser decodes natively; the core `source` is then an optional fallback. */
    extensions?: { EXT_texture_webp?: { source: number }; EXT_texture_avif?: { source: number } };
}

interface GLTFImage {
    uri?: string;
    mimeType?: string;
    bufferView?: number;
    /** The authoring tool's name for it: an exporter may write `<colour>-<alpha>` for an image it merged. */
    name?: string;
}

interface GLTFMesh {
    name?: string;
    primitives: {
        attributes: {
            POSITION?: number;
            NORMAL?: number;
            TEXCOORD_0?: number;
            /** A second uv set: by convention a lightmap's (the second UV map exporters write). */
            TEXCOORD_1?: number;
            TANGENT?: number;
            JOINTS_0?: number;
            WEIGHTS_0?: number;
            /** A second four influences a vertex: a face's or a hand's (src/animation/jointInfluences.ts). */
            JOINTS_1?: number;
            WEIGHTS_1?: number;
        };
        indices?: number;
        material?: number;
        mode?: number;
        /** Morph targets: per morph, accessors of the deltas it adds. */
        targets?: { POSITION?: number; NORMAL?: number; TANGENT?: number }[];
    }[];
    /** The morphs' default weights (a node's own `weights` override them). */
    weights?: number[];
    /** `targetNames`: the morphs' names, the convention most exporters write. */
    extras?: { targetNames?: unknown[] };
}

interface GLTFSkin {
    name?: string;
    inverseBindMatrices?: number;
    joints: number[];
    skeleton?: number;
}

interface GLTFAnimationSampler {
    input: number;
    output: number;
    interpolation?: 'LINEAR' | 'STEP' | 'CUBICSPLINE';
}

interface GLTFAnimationChannel {
    sampler: number;
    target: {
        node?: number;
        path: 'translation' | 'rotation' | 'scale' | 'weights';
    };
}

interface GLTFAnimation {
    name?: string;
    samplers: GLTFAnimationSampler[];
    channels: GLTFAnimationChannel[];
}

interface GLTF {
    asset: GLTFAsset;
    scene?: number;
    scenes?: any[];
    nodes?: any[];
    meshes?: GLTFMesh[];
    materials?: GLTFMaterial[];
    textures?: GLTFTexture[];
    images?: GLTFImage[];
    accessors?: GLTFAccessor[];
    bufferViews?: GLTFBufferView[];
    buffers?: GLTFBuffer[];
    skins?: GLTFSkin[];
    animations?: GLTFAnimation[];
    extensionsUsed?: string[];
    extensionsRequired?: string[];
}

// Required extensions that change how geometry is STORED, and that this reader cannot decode. The reader has no decoder for any of them, so
// a file requiring one would parse into garbage vertices — refuse it instead, and let the caller fall back.
// EXT_meshopt_compression and KHR_mesh_quantization (what gltfpack writes) ARE read: see decodeMeshopt
// and getFloatAccessor.
const UNREADABLE_EXTENSIONS = ['KHR_draco_mesh_compression'];

// Binary glTF container: a 12-byte header, then a JSON chunk and an optional BIN chunk.
const GLB_MAGIC = 0x46546C67;       // 'glTF'
const GLB_CHUNK_JSON = 0x4E4F534A;  // 'JSON'
const GLB_CHUNK_BIN = 0x004E4942;   // 'BIN\0'

// Component type constants
const COMPONENT_TYPE = {
    BYTE: 5120,
    UNSIGNED_BYTE: 5121,
    SHORT: 5122,
    UNSIGNED_SHORT: 5123,
    UNSIGNED_INT: 5125,
    FLOAT: 5126
};

// Type size constants
const TYPE_SIZE = {
    SCALAR: 1,
    VEC2: 2,
    VEC3: 3,
    VEC4: 4,
    MAT2: 4,
    MAT3: 9,
    MAT4: 16
};

/** World-space TRS of the glTF scene node an imported mesh entry came from. */
export type ImportTransform = {
    translation: [number, number, number];
    rotation: [number, number, number, number];
    scale: [number, number, number];
};

/**
 * Where an image's pixels come from, without decoding them. `bytes` is transferable; the rest are
 * references the main thread resolves against `TextureManager`.
 */
export type GltfImageSource =
    /** `name`: a texture id to register it under (a map baked at import, utils/importMaterials.ts). */
    | { kind: 'bytes'; bytes: Uint8Array; mime: string; name?: string }
    | { kind: 'dataUri'; uri: string }
    | { kind: 'file'; fileName: string }
    | { kind: 'path'; uri: string }
    | { kind: 'missing'; uri?: string };

/** PBR material parameters plus indices into {@link GltfParseResult.images} — no texture ids, no GL. */
export interface GltfMaterialDescriptor {
    /** The glTF material's name. Assimp keeps the source's, so it names the FBX material it came from. */
    name?: string;
    baseColor: [number, number, number];
    metallic: number;
    roughness: number;
    opacity: number;
    emissiveFactor: [number, number, number];
    /** KHR_materials_emissive_strength, or 1. Multiplies the factor above. */
    emissiveIntensity: number;
    doubleSided: boolean;
    transparent: boolean;
    /** glTF `alphaMode: MASK` as a cutoff; 0 when the material is not masked. */
    alphaCutoff?: number;
    /** KHR_materials_diffuse_transmission, 0 when absent. */
    translucency?: number;
    /** The transmission tint, [r, g, b, blend], when the file carries one. */
    translucencyTint?: number[];
    /** `extras.cleo.wind`, when a Cleo exporter wrote one. */
    wind?: WindConfig;
    /** `extras.cleo.interaction`, when a Cleo exporter wrote one. */
    interaction?: InteractionConfig;
    /** A FOLIAGE material (`extras.cleo.materialType: 'foliage'`): its surface settings, else undefined. */
    foliage?: FoliageSurfaceConfig;
    /** The material extras its standard extensions describe (clearcoat, anisotropy, iridescence), by extra. */
    materialExtras?: Partial<Record<ExtraId, Record<string, ExtraValue>>>;
    /**
     * What the source file said, raw, for the import rules (utils/importMaterialRules.ts), which refine the fields
     * above from it: the alpha mode, the transmission, specular, spec/gloss and unlit extensions and their textures.
     * Absent on a descriptor no rules will see.
     */
    source?: MaterialSource;
    // ---- Set by the import rules; absent (off, or the factory's default) otherwise. ----
    /** The shading model: Basic for KHR_materials_unlit. PBR when absent. */
    shading?: 'pbr' | 'basic';
    /** Dielectric specular level (Material.PBR `reflectance`); 0.5 when absent. */
    reflectance?: number;
    /** glTF's rule: the metallic/roughness factors scale their map (Material.PBR `factorsScaleMaps`). */
    factorsScaleMaps?: boolean;
    /** Config switches (graphics/material.ts `MaterialConfig`). */
    alphaFromTexture?: boolean;
    opacityFromMask?: boolean;
    depthWrite?: boolean;
    translucentShadow?: boolean;
    textures: {
        baseColorTexture?: number;
        metallicRoughnessTexture?: number;
        normalMap?: number;
        occlusionMap?: number;
        emissiveMap?: number;
        /** A cutout or opacity map (red): recovered, or baked from a transmission texture. */
        mask?: number;
        /** A specular level map (red), baked from KHR_materials_specular. */
        specularMap?: number;
        /** Separate metallic / roughness maps (red), from an OBJ's map_Pm / map_Pr. */
        metallicMap?: number;
        roughnessMap?: number;
    };
}

/** One node that draws a mesh, as getMeshInstances walks the scene. */
interface MeshInstance {
    meshIndex: number;
    name?: string;
    transform?: ImportTransform;
    mirror?: boolean;
    skinIndex?: number;
    bone?: { node: number; name?: string; offset: number[] };
    /** The node's own morph weights, which override the mesh's. */
    weights?: number[];
    /** The node's `extras`: what the file says of it besides its mesh (an asset id, a tag). */
    extras?: Record<string, unknown>;
}

export interface GltfGeometryDescriptor {
    positions: Float32Array;
    normals: Float32Array;
    uvs: Float32Array;
    tangents: Float32Array;
    /** Built from `TANGENT.w`, the authored handedness. Empty when the file supplies no tangents. */
    bitangents: Float32Array;
    indices: Uint32Array;
    /** `TEXCOORD_1`, the file's lightmap uv set (V flipped like the uvs). Absent when the file has none. */
    lightmapUVs?: Float32Array;
}

export interface GltfMeshDescriptor {
    name: string;
    geometry: GltfGeometryDescriptor;
    materialIndex: number;
    transform?: ImportTransform;
    /**
     * An UNSKINNED mesh under a skeleton bone (an eye, a helmet, a sword in the hand): that bone's node,
     * and the mesh's transform relative to it at rest (column-major mat4), so a viewer can carry the mesh
     * with the posed bone. Absent for skinned meshes and meshes outside any skeleton.
     */
    bone?: { node: number; name?: string; offset: number[] };
    /** Present only for skinned primitives parsed in animated mode. */
    jointIndices?: Float32Array;
    jointWeights?: Float32Array;
    skinIndex?: number;
    /** The primitive's morphs and their default weights by name; animated mode only. */
    morph?: { targets: MorphTargets; defaults: Record<string, number> };
    /**
     * The `extras` of the node drawing it: what a file says of a part besides its mesh (an asset id, a tag, a sensor's
     * name). Studio keeps its plain values as the part's variables, so a Data Binding can match on them.
     */
    extras?: Record<string, unknown>;
}

/** Everything a glTF yields that needs no GL context. See `GLTFLoader.parseDescriptorsFromFiles`. */
export interface GltfParseResult {
    meshes: GltfMeshDescriptor[];
    materials: GltfMaterialDescriptor[];
    images: GltfImageSource[];
    /** Each image's authored name (`images[i].name` in the file), where it has one. Parallel to `images`. */
    imageNames?: (string | undefined)[];
    /** What the import rules changed, material by material, and why (utils/importMaterialRules.ts). */
    notes?: ImportNote[];
    skins: (Skin | undefined)[];
    animations: Animation[];
    /**
     * Images EMBEDDED in the source file that the conversion did not wire to any glTF material — an
     * .fbx's normal and specular maps, say — by their authored file name. The assembler resolves the
     * recovered texture slots against these before it looks among the uploaded files, so a map that
     * was inside the model all along is never reported missing. Set by the importer, not this reader.
     */
    embedded?: { name: string; bytes: Uint8Array; mime: string }[];
    /**
     * Only with `keepMaterialJson`: the file's own glTF material behind each `materials` slot, deep-copied
     * (null for the default material a primitive without one gets). For a writer that re-emits the file's
     * materials as authored rather than through the descriptor, which keeps only what the engine reads.
     */
    materialJson?: (Record<string, unknown> | null)[];
    /**
     * Only with `keepMaterialJson`: for each glTF texture index those material JSONs reference (core slots
     * and extensions alike), its index into `images`. Sparse.
     */
    textureImages?: (number | undefined)[];
}

/**
 * A mesh mirrored in its own X: every position, normal, tangent and bitangent with X negated, and every triangle
 * wound the other way round so its front still faces out. Where a mirrored glTF node's mirror goes (see
 * `getMeshInstances`), since a node's negative scale would draw the mesh inside out. New arrays throughout: the
 * accessor data can be a view onto a buffer other primitives and instances share.
 */
export function mirrorGeometryX(g: GltfGeometryDescriptor): GltfGeometryDescriptor {
    const flipX = (src: Float32Array): Float32Array => {
        const out = new Float32Array(src);
        for (let i = 0; i < out.length; i += 3) out[i] = -out[i];
        return out;
    };
    const indices = new Uint32Array(g.indices);
    for (let i = 0; i + 2 < indices.length; i += 3) {
        const b = indices[i + 1];
        indices[i + 1] = indices[i + 2];
        indices[i + 2] = b;
    }
    return {
        ...g,
        positions: flipX(g.positions), normals: flipX(g.normals),
        tangents: flipX(g.tangents), bitangents: flipX(g.bitangents),
        indices,
    };
}

export class GLTFLoader {
    // Definite-assignment: every load entry point (loadFromJson/loadFromUrl/loadFromFiles/...) assigns this
    // before anything reads it; the constructor has no data to assign from.
    private gltf!: GLTF;
    private buffers: ArrayBuffer[] = [];
    // A .glb's BIN chunk: the bytes of the buffer that declares no `uri`.
    private glbBin: ArrayBuffer | null = null;
    private basePath: string = '';
    private files: File[] = [];
    // Shared glTF resources are referenced once PER PRIMITIVE, so without these caches a file with N
    // primitives realizes N copies of each material and texture.
    private materialCache = new Map<number, Material>();
    private textureIdCache = new Map<string, string | undefined>();
    // Descriptor-mode state: images described once each, keyed the same way textureIdCache is.
    private imageSources: GltfImageSource[] = [];
    private imageNames: (string | undefined)[] = [];
    /** The glTF image behind each entry of `imageSources`, for the eager path to load it by. */
    private imageRefs: GLTFImage[] = [];
    private imageIndexCache = new Map<string, number>();

    async loadFromPath(filePath: string): Promise<{name: string, geometry: Geometry, material: Material, transform?: ImportTransform}[]> {
        // Extract base path for relative URI resolution
        this.basePath = filePath.substring(0, filePath.lastIndexOf('/') + 1);
        
        // Load the main GLTF JSON file
        const response = await fetch(filePath);
        const gltfJson = await response.json();
        this.gltf = gltfJson;

        // Load all buffers
        await this.loadBuffers();

        // Parse meshes and materials
        return this.parseMeshes();
    }

    async loadFromFiles(files: File[]): Promise<{name: string, geometry: Geometry, material: Material, transform?: ImportTransform}[]> {
        await this.readFromFiles(files);
        return this.parseMeshes();
    }

    /**
     * Read the .gltf (or, failing that, the .glb) among `files` and load its buffers. A .gltf wins when
     * both are present: the assimp route lists its converted .gltf ahead of the original source file.
     */
    private async readFromFiles(files: File[]): Promise<void> {
        // Keep the uploaded files so external texture URIs can be resolved against them
        this.files = files;
        this.glbBin = null;
        const gltfFile = files.find(f => f.name.toLowerCase().endsWith('.gltf'));
        const glbFile = gltfFile ? undefined : files.find(f => f.name.toLowerCase().endsWith('.glb'));
        if (gltfFile) {
            this.gltf = JSON.parse(await gltfFile.text());
        } else if (glbFile) {
            this.readGlb(await glbFile.arrayBuffer(), glbFile.name);
        } else {
            throw new Error('No GLTF file found in the uploaded files');
        }

        const unreadable = (this.gltf.extensionsRequired ?? []).filter(e => UNREADABLE_EXTENSIONS.includes(e));
        if (unreadable.length) throw new Error(`glTF requires unsupported extension(s): ${unreadable.join(', ')}`);

        await this.loadBuffersFromFiles();
        await this.decodeMeshopt();
    }

    /**
     * Inflate every EXT_meshopt_compression bufferView (gltfpack's output) into a buffer of its own and
     * repoint the view at it, so everything downstream reads plain bytes. Pure WASM — worker-safe.
     */
    private async decodeMeshopt(): Promise<void> {
        const views = (this.gltf.bufferViews ?? []).filter(v => v.extensions?.EXT_meshopt_compression);
        if (!views.length) return;
        await MeshoptDecoder.ready;
        for (const view of views) {
            const ext = view.extensions!.EXT_meshopt_compression!;
            const source = new Uint8Array(this.buffers[ext.buffer], ext.byteOffset || 0, ext.byteLength);
            const target = new Uint8Array(ext.count * ext.byteStride);
            MeshoptDecoder.decodeGltfBuffer(target, ext.count, ext.byteStride, source, ext.mode, ext.filter);
            view.buffer = this.buffers.push(target.buffer) - 1;
            view.byteOffset = 0;
            view.byteLength = target.byteLength;
            delete view.extensions;
        }
    }

    // The image a texture samples: a browser-decodable extension source first, else the core one.
    private static textureSource(texture: GLTFTexture): number | undefined {
        return texture.extensions?.EXT_texture_webp?.source ?? texture.extensions?.EXT_texture_avif?.source ?? texture.source;
    }

    // Split a binary glTF into its JSON (→ this.gltf) and BIN chunk (→ this.glbBin).
    private readGlb(bytes: ArrayBuffer, name: string): void {
        const view = new DataView(bytes);
        if (bytes.byteLength < 20 || view.getUint32(0, true) !== GLB_MAGIC)
            throw new Error(`${name} is not a binary glTF file`);
        const version = view.getUint32(4, true);
        if (version !== 2) throw new Error(`${name} is glTF ${version}; only glTF 2 is supported`);
        const total = Math.min(view.getUint32(8, true), bytes.byteLength);

        let json: any;
        for (let offset = 12; offset + 8 <= total;) {
            const length = view.getUint32(offset, true);
            const type = view.getUint32(offset + 4, true);
            const start = offset + 8;
            if (type === GLB_CHUNK_JSON) json = JSON.parse(new TextDecoder().decode(new Uint8Array(bytes, start, length)));
            // Copied to a buffer of its own, so accessor offsets are relative to 0 as for an external .bin.
            else if (type === GLB_CHUNK_BIN && !this.glbBin) this.glbBin = bytes.slice(start, start + length);
            offset = start + length;   // chunks are 4-byte padded already, and the length includes it
        }
        if (!json) throw new Error(`${name} has no JSON chunk`);
        this.gltf = json;
    }

    /** Load skinned, animated models from a file path. */
    async loadAnimatedFromPath(filePath: string): Promise<{name: string, model: AnimatedModel, transform?: ImportTransform}[]> {
        // Extract base path for relative URI resolution
        this.basePath = filePath.substring(0, filePath.lastIndexOf('/') + 1);
        
        // Load the main GLTF JSON file
        const response = await fetch(filePath);
        const gltfJson = await response.json();
        this.gltf = gltfJson;

        // Load all buffers
        await this.loadBuffers();

        // Parse meshes with animation data
        return this.parseAnimatedMeshes();
    }

    /** Load skinned, animated models from uploaded files. */
    async loadAnimatedFromFiles(files: File[]): Promise<{name: string, model: AnimatedModel, transform?: ImportTransform}[]> {
        await this.readFromFiles(files);
        // Parse meshes with animation data
        return this.parseAnimatedMeshes();
    }

    /**
     * Parse only animation clips and their source skeleton, for retargeting. Needs no mesh or skin —
     * an animation-only file's skeleton is reconstructed from the node hierarchy and animation targets.
     */
    async loadAnimationsFromFiles(files: File[]): Promise<{ animations: Animation[]; skin: Skin }> {
        await this.readFromFiles(files);
        return this.parseAnimationsAndSkeleton();
    }

    /** Build clips + a source Skin (with nodeNames/nodeParents) from the loaded glTF, mesh or not. */
    private parseAnimationsAndSkeleton(): { animations: Animation[]; skin: Skin } {
        const animations: Animation[] = [];
        if (this.gltf.animations) {
            for (const a of this.gltf.animations) animations.push(this.parseAnimation(a));
        }

        // Node name/parent/transform maps over ALL nodes (mirrors the parseSkin node loop).
        const nodeParents = new Map<number, number>();
        const nodeNames = new Map<number, string>();
        const nodeTransforms = new Map<number, mat4>();
        if (this.gltf.nodes) {
            for (let i = 0; i < this.gltf.nodes.length; i++) {
                const node = this.gltf.nodes[i];
                if (typeof node.name === 'string' && node.name.length > 0) nodeNames.set(i, node.name);
                if (node.children) for (const ci of node.children) nodeParents.set(ci, i);
                const t = mat4.create();
                if (node.matrix) { for (let k = 0; k < 16; k++) t[k] = node.matrix[k]; }
                else {
                    mat4.fromRotationTranslationScale(t,
                        (node.rotation ?? [0, 0, 0, 1]) as any,
                        (node.translation ?? [0, 0, 0]) as any,
                        (node.scale ?? [1, 1, 1]) as any);
                }
                nodeTransforms.set(i, t);
            }
        }

        // Fold assimp's FBX pivots away BEFORE anything reads the hierarchy — see fbxPivots.ts.
        const fromFile = this.gltf.skins && this.gltf.skins.length > 0 ? this.parseSkin(this.gltf.skins[0]) : null;
        const collapsed = collapseFbxPivots({ nodeParents, nodeTransforms, nodeNames }, animations, fromFile?.joints);
        const graph = {
            nodeParents: collapsed.nodeParents,
            nodeTransforms: collapsed.nodeTransforms,
            nodeNames: collapsed.nodeNames,
        };

        // Prefer a real skin (has inverse-bind matrices); else synthesize joints from animated nodes.
        if (fromFile) return { animations: collapsed.animations, skin: { ...fromFile, ...graph } };

        // AFTER the collapse, so the joints are the real bones rather than the pivots carrying curves.
        const animatedNodes = new Set<number>();
        for (const a of collapsed.animations) for (const ch of a.channels) animatedNodes.add(ch.targetNodeIndex);
        const joints = [...animatedNodes].sort((x, y) => x - y).map(ni => ({
            nodeIndex: ni, inverseBindMatrix: mat4.create(), parentIndex: collapsed.nodeParents.get(ni),
        }));
        return { animations: collapsed.animations, skin: { joints, ...graph } };
    }

    // Decode an embedded `data:` buffer URI through `fetch`, which decodes base64 natively.
    private static async decodeDataUri(uri: string): Promise<ArrayBuffer> {
        return (await fetch(uri)).arrayBuffer();
    }

    private async loadBuffers(): Promise<void> {
        if (!this.gltf.buffers) return;

        for (const buffer of this.gltf.buffers) {
            if (buffer.uri) {
                if (buffer.uri.startsWith('data:')) {
                    this.buffers.push(await GLTFLoader.decodeDataUri(buffer.uri));
                } else {
                    // External file
                    const bufferPath = this.basePath + buffer.uri;
                    const response = await fetch(bufferPath);
                    const arrayBuffer = await response.arrayBuffer();
                    this.buffers.push(arrayBuffer);
                }
            }
        }
    }

    private async loadBuffersFromFiles(): Promise<void> {
        if (!this.gltf.buffers) return;

        for (const [index, buffer] of this.gltf.buffers.entries()) {
            if (buffer.uri && !buffer.uri.startsWith('data:')) {
                // Find the buffer file among the provided files (folder import or multi-select)
                const bufferFile = this.findFile(buffer.uri);
                if (bufferFile) {
                    const arrayBuffer = await bufferFile.arrayBuffer();
                    this.buffers.push(arrayBuffer);
                } else {
                    Logger.warn(`Buffer file ${buffer.uri} not found in uploaded files`, 'Loader');
                    this.buffers.push(new ArrayBuffer(0));
                }
            } else if (buffer.uri && buffer.uri.startsWith('data:')) {
                this.buffers.push(await GLTFLoader.decodeDataUri(buffer.uri));
            } else if (this.glbBin && index === 0) {
                // A .glb's own buffer: the spec allows only the first. Any later uri-less buffer is a
                // placeholder (EXT_meshopt_compression's fallback) that no decoded view reads.
                this.buffers.push(this.glbBin);
            } else {
                // Missing URI
                this.buffers.push(new ArrayBuffer(0));
            }
        }
    }

    /**
     * An accessor as floats, whatever its storage: KHR_mesh_quantization stores positions, normals,
     * tangents and uvs as (normalized) 8/16-bit integers, and core glTF already allows that for
     * weights and animation outputs. Normalized values map to [0,1] / [-1,1] per the spec.
     */
    /**
     * A skinned primitive's bone influences, four a vertex: JOINTS_0/WEIGHTS_0, and with JOINTS_1/WEIGHTS_1 the
     * four strongest of the eight, renormalized (src/animation/jointInfluences.ts).
     */
    private jointInfluences(attributes: { JOINTS_0?: number; WEIGHTS_0?: number; JOINTS_1?: number; WEIGHTS_1?: number }):
                            { jointIndices: Float32Array; jointWeights: Float32Array } {
        const second = attributes.JOINTS_1 !== undefined && attributes.WEIGHTS_1 !== undefined;
        return strongestInfluences(
            this.getAccessorData(attributes.JOINTS_0!), this.getFloatAccessor(attributes.WEIGHTS_0!),
            second ? this.getAccessorData(attributes.JOINTS_1!) : null, second ? this.getFloatAccessor(attributes.WEIGHTS_1!) : null);
    }

    private getFloatAccessor(accessorIndex: number): Float32Array {
        const data = this.getAccessorData(accessorIndex);
        if (data instanceof Float32Array) return data;
        const accessor = this.gltf.accessors![accessorIndex];
        const out = new Float32Array(data.length);
        if (!accessor.normalized) {
            for (let i = 0; i < data.length; i++) out[i] = data[i];
            return out;
        }
        switch (accessor.componentType) {
            case COMPONENT_TYPE.UNSIGNED_BYTE: for (let i = 0; i < data.length; i++) out[i] = data[i] / 255; break;
            case COMPONENT_TYPE.UNSIGNED_SHORT: for (let i = 0; i < data.length; i++) out[i] = data[i] / 65535; break;
            case COMPONENT_TYPE.BYTE: for (let i = 0; i < data.length; i++) out[i] = Math.max(data[i] / 127, -1); break;
            case COMPONENT_TYPE.SHORT: for (let i = 0; i < data.length; i++) out[i] = Math.max(data[i] / 32767, -1); break;
            default: for (let i = 0; i < data.length; i++) out[i] = data[i];
        }
        return out;
    }

    private getAccessorData(accessorIndex: number): Float32Array | Uint16Array | Uint32Array {
        const accessor = this.gltf.accessors![accessorIndex];
        const typeSize = TYPE_SIZE[accessor.type as keyof typeof TYPE_SIZE];
        // No bufferView: the base is all zeros (the spec's rule, and the usual shape of a sparse morph target).
        const out = accessor.bufferView !== undefined
            ? this.readView(accessor.bufferView, accessor.byteOffset || 0, accessor.componentType, typeSize, accessor.count)
            : this.typedOf(accessor.componentType, new ArrayBuffer(accessor.count * typeSize * this.getComponentSize(accessor.componentType)));
        const sparse = accessor.sparse;
        if (sparse && sparse.count > 0) {
            const at = this.readView(sparse.indices.bufferView, sparse.indices.byteOffset || 0, sparse.indices.componentType, 1, sparse.count);
            const values = this.readView(sparse.values.bufferView, sparse.values.byteOffset || 0, accessor.componentType, typeSize, sparse.count);
            for (let i = 0; i < sparse.count; i++) {
                const e = at[i];
                if (e >= accessor.count) continue;
                for (let c = 0; c < typeSize; c++) out[e * typeSize + c] = values[i * typeSize + c];
            }
        }
        return out;
    }

    /** `count` elements of `typeSize` components from a bufferView, as a fresh tightly packed typed array. */
    private readView(viewIndex: number, offset: number, componentType: number, typeSize: number, count: number): Float32Array | Uint16Array | Uint32Array {
        const bufferView = this.gltf.bufferViews![viewIndex];
        const buffer = this.buffers[bufferView.buffer];

        const byteOffset = (bufferView.byteOffset || 0) + offset;
        const componentSize = this.getComponentSize(componentType);
        const elementSize = componentSize * typeSize;
        const stride = bufferView.byteStride || elementSize;

        let arrayBuffer: ArrayBuffer;
        if (stride === elementSize) {
            arrayBuffer = buffer.slice(byteOffset, byteOffset + count * elementSize);
        } else {
            // Interleaved view: gather each element out of its stride into a tightly packed copy.
            const src = new Uint8Array(buffer);
            const packed = new Uint8Array(count * elementSize);
            for (let i = 0; i < count; i++) {
                const from = byteOffset + i * stride;
                packed.set(src.subarray(from, from + elementSize), i * elementSize);
            }
            arrayBuffer = packed.buffer;
        }
        return this.typedOf(componentType, arrayBuffer);
    }

    private typedOf(componentType: number, arrayBuffer: ArrayBuffer): Float32Array | Uint16Array | Uint32Array {
        switch (componentType) {
            case COMPONENT_TYPE.FLOAT:
                return new Float32Array(arrayBuffer);
            case COMPONENT_TYPE.UNSIGNED_SHORT:
                return new Uint16Array(arrayBuffer);
            case COMPONENT_TYPE.UNSIGNED_INT:
                return new Uint32Array(arrayBuffer);
            case COMPONENT_TYPE.UNSIGNED_BYTE:
                return new Uint8Array(arrayBuffer) as any;
            case COMPONENT_TYPE.BYTE:
                return new Int8Array(arrayBuffer) as any;
            case COMPONENT_TYPE.SHORT:
                return new Int16Array(arrayBuffer) as any;
            default:
                throw new Error(`Unsupported component type: ${componentType}`);
        }
    }

    /**
     * The morph names of mesh `meshIndex`, one per morph target: `extras.targetNames` where the file has them,
     * else `<mesh>_<k>` (so a mesh's primitives agree with each other, and with its `weights` curves).
     */
    private morphNamesOf(meshIndex: number): string[] {
        const mesh = this.gltf.meshes?.[meshIndex];
        if (!mesh) return [];
        let count = 0;
        for (const p of mesh.primitives) count = Math.max(count, p.targets?.length ?? 0);
        const authored = Array.isArray(mesh.extras?.targetNames) ? mesh.extras!.targetNames! : [];
        const base = mesh.name || `Mesh${meshIndex}`;
        return uniqueMorphNames(Array.from({ length: count }, (_, k) => {
            const n = authored[k];
            return typeof n === 'string' && n ? n : `${base}_${k}`;
        }));
    }

    /** A primitive's morphs (deltas read, sparse or not) and their default weights by name. */
    private describeMorphs(primitive: GLTFMesh['primitives'][number], meshIndex: number, nodeWeights: number[] | undefined,
                           mirror: boolean | undefined, vertexCount: number): GltfMeshDescriptor['morph'] {
        const targets = primitive.targets;
        if (!targets?.length || vertexCount === 0) return undefined;
        const names = this.morphNamesOf(meshIndex).slice(0, targets.length);
        const positions = targets.map(t => (t.POSITION !== undefined ? this.getFloatAccessor(t.POSITION) : null));
        const normals = targets.map(t => (t.NORMAL !== undefined ? this.getFloatAccessor(t.NORMAL) : null));
        let morphs = morphTargetsFromDense(names, positions, normals.some(n => !!n) ? normals : null, vertexCount);
        if (mirror) morphs = mirrorMorphTargetsX(morphs);
        const weights = nodeWeights ?? this.gltf.meshes?.[meshIndex]?.weights ?? [];
        const defaults: Record<string, number> = {};
        weights.forEach((w, k) => { if (k < morphs.names.length && typeof w === 'number' && Number.isFinite(w) && w !== 0) defaults[morphs.names[k]] = w; });
        return { targets: morphs, defaults };
    }

    private getComponentSize(componentType: number): number {
        switch (componentType) {
            case COMPONENT_TYPE.BYTE:
            case COMPONENT_TYPE.UNSIGNED_BYTE:
                return 1;
            case COMPONENT_TYPE.SHORT:
            case COMPONENT_TYPE.UNSIGNED_SHORT:
                return 2;
            case COMPONENT_TYPE.UNSIGNED_INT:
            case COMPONENT_TYPE.FLOAT:
                return 4;
            default:
                throw new Error(`Unknown component type: ${componentType}`);
        }
    }

    // Match a glTF-relative URI against the provided files, handling folder imports and multi-select.
    private findFile(uri: string): File | undefined {
        const target = decodeURIComponent(uri).replace(/\\/g, '/').replace(/^\.?\//, '').toLowerCase();
        const base = target.split('/').pop()!;
        // Prefer a relative-path suffix match (disambiguates same-named files in different folders)
        const file = this.files.find(f => {
            const rel = ((f as any).webkitRelativePath || f.name).replace(/\\/g, '/').toLowerCase();
            return rel === target || rel.endsWith('/' + target);
        });
        // Fall back to basename (a plain multi-select <input> preserves only basenames)
        return file ?? this.files.find(f => f.name.toLowerCase() === base);
    }

    // The compressed bytes of an image stored in a bufferView. COPIED, not viewed: the Texture retains
    // them, and a view would pin the model's whole glTF buffer alive.
    private bufferViewImageBytes(image: GLTFImage): Uint8Array {
        const bufferView = this.gltf.bufferViews![image.bufferView!];
        const buffer = this.buffers[bufferView.buffer];
        const byteOffset = bufferView.byteOffset || 0;
        return new Uint8Array(buffer.slice(byteOffset, byteOffset + bufferView.byteLength));
    }

    // ---- descriptor mode -------------------------------------------------------------------------
    // Everything below produces PLAIN DATA — no Texture, Material, Geometry or GL — so glTF parsing can
    // run in a Web Worker. The eager paths below wrap these same functions, so the two cannot drift.

    // Describe an image without decoding or uploading it. File resolution happens here — only the
    // parser knows how a glTF URI maps onto the upload list — and the descriptor carries the name.
    private describeImage(image: GLTFImage): GltfImageSource {
        if (image.bufferView !== undefined)
            return { kind: 'bytes', bytes: this.bufferViewImageBytes(image), mime: image.mimeType || 'image/jpeg' };

        if (image.uri && image.uri.startsWith('data:'))
            return { kind: 'dataUri', uri: image.uri };

        if (image.uri) {
            // File-import flow: a URI that was not uploaded stays unresolved (kind 'missing') rather
            // than falling through to a relative fetch that is certain to fail.
            if (this.files.length) {
                const file = this.findFile(image.uri);
                return file ? { kind: 'file', fileName: file.name } : { kind: 'missing', uri: image.uri };
            }
            return { kind: 'path', uri: this.basePath + image.uri };
        }
        return { kind: 'missing' };
    }

    // Index into `GltfParseResult.images` for a texture reference, deduped by SOURCE: many texture
    // entries alias few images, and several image entries can share one URI.
    private imageIndexFor(textureIndex: number): number | undefined {
        if (!this.gltf.textures || !this.gltf.images) return undefined;
        const texture = this.gltf.textures[textureIndex];
        const source = texture && GLTFLoader.textureSource(texture);
        if (source === undefined) return undefined;

        const image = this.gltf.images[source];
        const cacheKey = image.uri !== undefined ? `uri:${image.uri}` : `bv:${image.bufferView}`;
        const cached = this.imageIndexCache.get(cacheKey);
        if (cached !== undefined) return cached;

        const index = this.imageSources.length;
        this.imageSources.push(this.describeImage(image));
        this.imageNames.push(image.name);
        this.imageRefs.push(image);
        this.imageIndexCache.set(cacheKey, index);
        return index;
    }

    /** Material parameters plus image *indices* — no texture ids, so no GL. */
    private describeMaterial(materialIndex?: number): GltfMaterialDescriptor {
        if (materialIndex === undefined || !this.gltf.materials)
            return { baseColor: [1, 1, 1], metallic: 1, roughness: 1, opacity: 1, emissiveFactor: [0, 0, 0], emissiveIntensity: 1, doubleSided: false, transparent: false, textures: {} };

        const gltfMaterial = this.gltf.materials[materialIndex];
        const pbr = gltfMaterial.pbrMetallicRoughness;

        const textures: GltfMaterialDescriptor['textures'] = {};
        if (pbr?.baseColorTexture) textures.baseColorTexture = this.imageIndexFor(pbr.baseColorTexture.index);
        if (pbr?.metallicRoughnessTexture) textures.metallicRoughnessTexture = this.imageIndexFor(pbr.metallicRoughnessTexture.index);
        if (gltfMaterial.normalTexture) textures.normalMap = this.imageIndexFor(gltfMaterial.normalTexture.index);
        if (gltfMaterial.occlusionTexture) textures.occlusionMap = this.imageIndexFor(gltfMaterial.occlusionTexture.index);
        if (gltfMaterial.emissiveTexture) textures.emissiveMap = this.imageIndexFor(gltfMaterial.emissiveTexture.index);

        return {
            baseColor: pbr?.baseColorFactor
                ? [pbr.baseColorFactor[0], pbr.baseColorFactor[1], pbr.baseColorFactor[2]]
                : [1, 1, 1],
            metallic: pbr?.metallicFactor === undefined ? 1.0 : pbr.metallicFactor,
            roughness: pbr?.roughnessFactor === undefined ? 1.0 : pbr.roughnessFactor,
            opacity: pbr?.baseColorFactor ? pbr.baseColorFactor[3] : 1.0,
            emissiveFactor: gltfMaterial.emissiveFactor
                ? [gltfMaterial.emissiveFactor[0], gltfMaterial.emissiveFactor[1], gltfMaterial.emissiveFactor[2]]
                : [0, 0, 0],
            emissiveIntensity:
                gltfMaterial.extensions?.KHR_materials_emissive_strength?.emissiveStrength ?? 1,
            doubleSided: !!gltfMaterial.doubleSided,
            transparent: gltfMaterial.alphaMode === 'BLEND',
            // 0.5 is the glTF default for MASK; 0 disables the cutout for every other alpha mode.
            alphaCutoff: gltfMaterial.alphaMode === 'MASK' ? (gltfMaterial.alphaCutoff ?? 0.5) : 0,
            translucency: translucencyOf(gltfMaterial),
            translucencyTint: translucencyTintOf(gltfMaterial),
            wind: windOf(gltfMaterial),
            interaction: interactionOf(gltfMaterial),
            foliage: foliageOf(gltfMaterial),
            materialExtras: extrasOfGltfExtensions(gltfMaterial.extensions),
            textures,
            name: gltfMaterial.name,
            source: this.describeMaterialSource(gltfMaterial),
        };
    }

    /** The raw inputs the import rules read (utils/importMaterialRules.ts `MaterialSource`), texture refs as image indices. */
    private describeMaterialSource(m: GLTFMaterial): MaterialSource {
        const ext = m.extensions ?? {};
        const num = (v: unknown, d: number) => typeof v === 'number' && Number.isFinite(v) ? v : d;
        const rgb = (v: unknown, d: number[]): [number, number, number] =>
            Array.isArray(v) && v.length >= 3 ? [num(v[0], d[0]), num(v[1], d[1]), num(v[2], d[2])] : [d[0], d[1], d[2]];
        const image = (info?: GLTFTextureInfo) => info ? this.imageIndexFor(info.index) : undefined;
        const alphaMode = m.alphaMode === 'BLEND' || m.alphaMode === 'MASK' ? m.alphaMode : 'OPAQUE';
        const out: MaterialSource = {
            alphaMode,
            opacityFactor: num(m.pbrMetallicRoughness?.baseColorFactor?.[3], 1),
            metallicFactor: num(m.pbrMetallicRoughness?.metallicFactor, 1),
        };
        const t = ext.KHR_materials_transmission;
        if (t) out.transmission = { factor: num(t.transmissionFactor, 0), texture: image(t.transmissionTexture) };
        const vol = ext.KHR_materials_volume;
        if (vol) out.volume = { thickness: num(vol.thicknessFactor, 0), thicknessTexture: image(vol.thicknessTexture) };
        if (ext.KHR_materials_ior) out.ior = num(ext.KHR_materials_ior.ior, 1.5);
        const sp = ext.KHR_materials_specular;
        if (sp) out.specular = { factor: num(sp.specularFactor, 1), texture: image(sp.specularTexture),
                                 color: rgb(sp.specularColorFactor, [1, 1, 1]), colorTexture: image(sp.specularColorTexture) };
        if (ext.KHR_materials_unlit) out.unlit = true;
        const sg = ext.KHR_materials_pbrSpecularGlossiness;
        if (sg) {
            const df = Array.isArray(sg.diffuseFactor) && sg.diffuseFactor.length >= 4 ? sg.diffuseFactor.map(v => num(v, 1)) : [1, 1, 1, 1];
            out.specGloss = { diffuse: [df[0], df[1], df[2], df[3]], diffuseTexture: image(sg.diffuseTexture),
                              specular: rgb(sg.specularFactor, [1, 1, 1]), glossiness: num(sg.glossinessFactor, 1),
                              specularGlossinessTexture: image(sg.specularGlossinessTexture) };
        }
        return out;
    }

    /** Vertex attributes as flat typed arrays — the shape `Geometry` adopts without copying. */
    // The first KHR_texture_transform among a material's textures. One per material is all a uv set can
    // carry; gltfpack writes the same one on every texture of the material.
    private textureTransformOf(materialIndex?: number): TextureTransform | undefined {
        const m = materialIndex === undefined ? undefined : this.gltf.materials?.[materialIndex];
        if (!m) return undefined;
        const infos = [m.pbrMetallicRoughness?.baseColorTexture, m.normalTexture, m.pbrMetallicRoughness?.metallicRoughnessTexture,
            m.occlusionTexture, m.emissiveTexture];
        for (const info of infos) if (info?.extensions?.KHR_texture_transform) return info.extensions.KHR_texture_transform;
        return undefined;
    }

    private describeGeometry(primitive: GLTFMesh['primitives'][0], mirror = false): GltfGeometryDescriptor {
        const empty = new Float32Array(0);
        let positions: Float32Array = empty, normals: Float32Array = empty;
        let uvs: Float32Array = empty, tangents: Float32Array = empty, bitangents: Float32Array = empty;

        if (primitive.attributes.POSITION !== undefined)
            positions = this.getFloatAccessor(primitive.attributes.POSITION);
        if (primitive.attributes.NORMAL !== undefined)
            normals = this.getFloatAccessor(primitive.attributes.NORMAL);
        if (primitive.attributes.TEXCOORD_0 !== undefined) {
            const src = this.getFloatAccessor(primitive.attributes.TEXCOORD_0);
            // KHR_texture_transform baked into the uvs: materials here have no per-texture transform,
            // and gltfpack relies on it to DEQUANTIZE uvs, so dropping it scrambles every texture.
            const t = this.textureTransformOf(primitive.material);
            const [ox, oy] = t?.offset ?? [0, 0], [sx, sy] = t?.scale ?? [1, 1];
            const cos = Math.cos(t?.rotation ?? 0), sin = Math.sin(t?.rotation ?? 0);
            // Flip V: glTF UVs have a bottom-left origin, the engine samples top-left. Copied rather
            // than adopted in place because the accessor data may be a view onto a shared buffer.
            uvs = new Float32Array(src.length);
            for (let i = 0; i < src.length; i += 2) {
                const u = src[i] * sx, v = src[i + 1] * sy;
                uvs[i] = ox + cos * u + sin * v;
                uvs[i + 1] = 1.0 - (oy - sin * u + cos * v);
            }
        } else if (positions.length) {
            // No uv set: zeros, one pair a vertex. A lit material's vertex buffer is laid out with a uv
            // (rhi/vertexLayouts.ts), and Geometry.getData leaves an absent attribute out of the interleave,
            // so a mesh without one was read at the wrong stride and drew as a fan of spikes.
            uvs = new Float32Array((positions.length / 3) * 2);
        }

        // glTF tangents are vec4: xyz plus a HANDEDNESS in w, with `bitangent = cross(N, T) * w`.
        //
        // `w` used to be dropped here ("Geometry stores vec3"), and dropping it cost the frame twice
        // over. It is the only record of whether the mesh's uv chart is right- or left-handed; and
        // because `Geometry` runs `_calculateTangents` whenever EITHER tangents or bitangents are
        // missing, arriving with tangents but no bitangents also threw the authored tangents away and
        // recomputed them. A mesh whose `w` is the opposite of the engine's assumed convention came out
        // mirrored in V, which decodes the normal map's green channel backwards.
        //
        // Note the V flip a few lines above: `uvs[i + 1] = 1.0 - src[i + 1]` reverses the chart's V
        // axis, which reverses its handedness — so the authored `w` is negated here to match the uv
        // this loader actually emits, rather than the uv the file was authored against.
        if (primitive.attributes.TANGENT !== undefined) {
            const src = this.getFloatAccessor(primitive.attributes.TANGENT);
            const count = src.length / 4;
            tangents = new Float32Array(count * 3);
            bitangents = new Float32Array(count * 3);
            for (let i = 0, o = 0; i < src.length; i += 4, o += 3) {
                const tx = src[i], ty = src[i + 1], tz = src[i + 2];
                tangents[o] = tx; tangents[o + 1] = ty; tangents[o + 2] = tz;
                const nx = normals[o], ny = normals[o + 1], nz = normals[o + 2];
                const w = -(src[i + 3] < 0 ? -1 : 1);   // negated: this loader flips V
                bitangents[o] = (ny * tz - nz * ty) * w;
                bitangents[o + 1] = (nz * tx - nx * tz) * w;
                bitangents[o + 2] = (nx * ty - ny * tx) * w;
            }
        }

        let indices: Uint32Array;
        if (primitive.indices !== undefined) {
            const data = this.getAccessorData(primitive.indices);
            indices = data instanceof Uint32Array ? data : Uint32Array.from(data);
        } else {
            // Non-indexed geometry: consecutive triples form triangles.
            const count = positions.length / 3;
            indices = new Uint32Array(count);
            for (let i = 0; i < count; i++) indices[i] = i;
        }

        // A second uv set, read as the lightmap's (Geometry.lightmapUVs): V flipped like the first, no texture
        // transform (that belongs to a material's textures, not to a lightmap).
        let lightmapUVs: Float32Array | undefined;
        if (primitive.attributes.TEXCOORD_1 !== undefined) {
            const src = this.getFloatAccessor(primitive.attributes.TEXCOORD_1);
            if (src.length === (positions.length / 3) * 2) {
                lightmapUVs = new Float32Array(src.length);
                for (let i = 0; i < src.length; i += 2) { lightmapUVs[i] = src[i]; lightmapUVs[i + 1] = 1.0 - src[i + 1]; }
            }
        }

        const g: GltfGeometryDescriptor = { positions, normals, uvs, tangents, bitangents, indices, ...(lightmapUVs ? { lightmapUVs } : {}) };
        return mirror ? mirrorGeometryX(g) : g;
    }

    /**
     * Parse uploaded glTF files into plain data. Pure — no DOM, no WebGL — so it is safe in a worker;
     * pair with `Loader.assembleGltfModels`. `animated` adds skins, clips and joint bindings.
     */
    public async parseDescriptorsFromFiles(files: File[], animated: boolean,
                                           opts?: { keepMaterialJson?: boolean }): Promise<GltfParseResult> {
        await this.readFromFiles(files);
        return this.buildDescriptors(animated, opts?.keepMaterialJson === true);
    }

    private buildDescriptors(animated: boolean, keepMaterialJson = false): GltfParseResult {
        this.imageSources = [];
        this.imageNames = [];
        this.imageRefs = [];
        this.imageIndexCache = new Map();

        const materials: GltfMaterialDescriptor[] = [];
        const materialIndexByGltfIndex = new Map<number, number>();
        const materialSlot = (gltfIndex?: number): number => {
            const key = gltfIndex === undefined ? -1 : gltfIndex;
            const existing = materialIndexByGltfIndex.get(key);
            if (existing !== undefined) return existing;
            const slot = materials.length;
            materials.push(this.describeMaterial(gltfIndex));
            materialIndexByGltfIndex.set(key, slot);
            return slot;
        };

        const skins: (Skin | null)[] = [];
        let animations: Animation[] = [];
        if (animated) {
            if (this.gltf.skins) for (const s of this.gltf.skins) skins.push(this.parseSkin(s));
            if (this.gltf.animations) for (const a of this.gltf.animations) animations.push(this.parseAnimation(a));
            animations = this.collapsePivots(skins, animations);
        }

        const meshes: GltfMeshDescriptor[] = [];
        // The file's one stand-in skeleton for meshes with morphs and no skin, made when first needed.
        let standIn = -1;
        if (this.gltf.meshes) {
            for (const instance of this.getMeshInstances()) {
                const mesh = this.gltf.meshes[instance.meshIndex];
                if (!mesh) continue;
                for (const primitive of mesh.primitives) {
                    const descriptor: GltfMeshDescriptor = {
                        name: instance.name || mesh.name || (animated ? 'AnimatedMesh' : 'Mesh'),
                        geometry: this.describeGeometry(primitive, instance.mirror),
                        materialIndex: materialSlot(primitive.material),
                        transform: instance.transform,
                        ...(instance.bone ? { bone: instance.bone } : {}),
                        ...(instance.extras ? { extras: instance.extras } : {}),
                    };

                    if (animated && primitive.attributes.JOINTS_0 !== undefined && primitive.attributes.WEIGHTS_0 !== undefined) {
                        // Joint indices ride in a Float32Array (that is what the skinned shader binds); a vertex
                        // given eight influences keeps its four strongest.
                        const influences = this.jointInfluences(primitive.attributes);
                        descriptor.jointIndices = influences.jointIndices;
                        descriptor.jointWeights = influences.jointWeights;
                        // Skins are referenced by the node that instantiates the mesh; fall back to the
                        // first skin when the node does not say.
                        descriptor.skinIndex = instance.skinIndex !== undefined ? instance.skinIndex : 0;
                    }
                    if (animated) {
                        const morph = this.describeMorphs(primitive, instance.meshIndex, instance.weights, instance.mirror,
                            descriptor.geometry.positions.length / 3);
                        if (morph) descriptor.morph = morph;
                        // A mesh with morphs and no skin gets a stand-in one, so it draws and animates like
                        // every animated model (its node transform still places it).
                        if (morph && !descriptor.jointIndices) {
                            if (standIn < 0) { standIn = skins.length; skins.push(morphOnlySkin()); }
                            const joints = morphOnlyJoints(descriptor.geometry.positions.length / 3);
                            descriptor.jointIndices = joints.jointIndices;
                            descriptor.jointWeights = joints.jointWeights;
                            descriptor.skinIndex = standIn;
                        }
                    }

                    meshes.push(descriptor);
                }
            }
        }

        const kept = keepMaterialJson ? this.materialJsonOf(materialIndexByGltfIndex, materials.length) : null;
        return { meshes, materials, images: this.imageSources, imageNames: this.imageNames,
                 skins: skins.map(s => s ?? undefined), animations, ...(kept ?? {}) };
    }

    // The raw material JSON per descriptor slot, and the image behind every texture those JSONs name (a
    // `*Texture: { index }` anywhere inside, extensions included). Images reached only this way join
    // `imageSources` like any other, so a writer finds their bytes there.
    private materialJsonOf(slots: Map<number, number>, count: number):
            { materialJson: (Record<string, unknown> | null)[]; textureImages: (number | undefined)[] } {
        const materialJson: (Record<string, unknown> | null)[] = new Array(count).fill(null);
        const textureImages: (number | undefined)[] = [];
        const visit = (value: unknown): void => {
            if (Array.isArray(value)) { value.forEach(visit); return; }
            if (!value || typeof value !== 'object') return;
            for (const [key, inner] of Object.entries(value as Record<string, unknown>)) {
                const index = (inner as { index?: unknown } | null)?.index;
                if (key.endsWith('Texture') && typeof index === 'number' && !(index in textureImages))
                    textureImages[index] = this.imageIndexFor(index);
                visit(inner);
            }
        };
        for (const [gltfIndex, slot] of slots) {
            const source = gltfIndex >= 0 ? this.gltf.materials?.[gltfIndex] : undefined;
            if (!source) continue;
            const copy = JSON.parse(JSON.stringify(source)) as Record<string, unknown>;
            materialJson[slot] = copy;
            visit(copy);
        }
        return { materialJson, textureImages };
    }

    // Fold assimp's FBX pivots away across every skin and clip at once — the node graph is one shared
    // hierarchy. A character and an animation file must BOTH be collapsed or their chains disagree.
    private collapsePivots(skins: (Skin | null)[], animations: Animation[]): Animation[] {
        const first = skins.find(s => s) as Skin | undefined;
        if (!first?.nodeNames || !first.nodeParents || !first.nodeTransforms) return animations;

        const joints = skins.flatMap(s => s?.joints ?? []);
        const collapsed = collapseFbxPivots(
            { nodeParents: first.nodeParents, nodeTransforms: first.nodeTransforms, nodeNames: first.nodeNames },
            animations, joints);
        if (collapsed.removed.size === 0) return animations;

        for (const skin of skins) {
            if (!skin) continue;
            skin.nodeParents = collapsed.nodeParents;
            skin.nodeTransforms = collapsed.nodeTransforms;
            skin.nodeNames = collapsed.nodeNames;
        }
        return collapsed.animations;
    }

    /** Buffers in `result` that can be transferred rather than copied across a worker boundary. */
    public static parseResultTransferables(result: GltfParseResult): ArrayBuffer[] {
        // A Set: one buffer can back several entries (an embedded image both bound to a glTF image and
        // listed in `embedded`), and a transfer list naming a buffer twice is a DataCloneError.
        const out = new Set<ArrayBuffer>();
        const add = (a?: { buffer: ArrayBufferLike; byteLength: number }) => {
            if (a && a.byteLength > 0) out.add(a.buffer as ArrayBuffer);
        };
        for (const m of result.meshes) {
            add(m.geometry.positions); add(m.geometry.normals); add(m.geometry.uvs);
            add(m.geometry.tangents); add(m.geometry.bitangents); add(m.geometry.indices);
            add(m.geometry.lightmapUVs);
            add(m.jointIndices); add(m.jointWeights);
            if (m.morph) {
                add(m.morph.targets.offsets); add(m.morph.targets.vertices);
                add(m.morph.targets.deltas); add(m.morph.targets.normalDeltas ?? undefined);
            }
        }
        for (const img of result.images) if (img.kind === 'bytes') add(img.bytes);
        for (const img of result.embedded ?? []) add(img.bytes);
        return [...out];
    }

    // Resolve a glTF texture reference to a TextureManager id: bufferView images, data URIs, uploaded
    // files and external paths.
    private loadTexture(textureIndex: number): string | undefined {
        if (!this.gltf.textures || !this.gltf.images) return undefined;

        const texture = this.gltf.textures[textureIndex];
        const source = texture && GLTFLoader.textureSource(texture);
        if (source === undefined) return undefined;

        const image = this.gltf.images[source];
        // Key on the image's SOURCE, so each underlying image is decoded and uploaded exactly once.
        const cacheKey = image.uri !== undefined ? `uri:${image.uri}` : `bv:${image.bufferView}`;
        if (this.textureIdCache.has(cacheKey)) return this.textureIdCache.get(cacheKey);
        const id = this.resolveTexture(image);
        this.textureIdCache.set(cacheKey, id);
        return id;
    }

    private resolveTexture(image: GLTFImage): string | undefined {
        const cfg = { wrapping: 'repeat' as const };

        try {
            // 1. Embedded image: hand the compressed bytes straight over, decoded from a Blob.
            if (image.bufferView !== undefined) {
                const bytes = this.bufferViewImageBytes(image);
                const mime = image.mimeType || 'image/jpeg';
                return TextureManager.Instance.addTextureFromBytes(bytes, mime, { ...cfg, mipMap: false });
            }

            // 2. Inline data URI
            if (image.uri && image.uri.startsWith('data:')) {
                return TextureManager.Instance.addTextureFromBase64(image.uri, { ...cfg, mipMap: false });
            }

            // 3. External URI
            if (image.uri) {
                // 3a. File-import flow. An unresolved reference returns undefined rather than falling
                // through to a relative fetch, which rejects with an image error Event.
                if (this.files.length) {
                    const file = this.findFile(image.uri);
                    return file ? TextureManager.Instance.addTextureFromFile(file, cfg) : undefined;
                }
                // 3b. Path-load flow: resolve relative to the GLTF's base path
                return TextureManager.Instance.addTextureFromPath(this.basePath + image.uri, cfg);
            }
        } catch (error) {
            Logger.print('warn', ['Failed to load texture:', error], 'Loader');
        }

        return undefined;
    }

    // One entry per scene-node -> mesh reference with the node's world TRS, so a multi-part file places
    // as authored. Falls back to one identity instance per mesh when no node references any.
    private getMeshInstances(): MeshInstance[] {
        const instances: MeshInstance[] = [];
        const nodes = this.gltf.nodes;
        const jointNodes = new Set<number>();
        for (const skin of this.gltf.skins ?? []) for (const j of skin?.joints ?? []) jointNodes.add(j);
        if (nodes && nodes.length) {
            let roots: number[] | undefined = this.gltf.scenes?.[this.gltf.scene ?? 0]?.nodes;
            if (!roots || !roots.length) {
                // No scene list — treat every parentless node as a root.
                const hasParent = new Set<number>();
                for (const n of nodes) for (const c of n?.children ?? []) hasParent.add(c);
                roots = nodes.map((_: any, i: number) => i).filter((i: number) => !hasParent.has(i));
            }
            // `bone`: the nearest joint above this node and its world matrix, for unskinned meshes it carries.
            const visit = (nodeIndex: number, parentWorld: mat4, bone?: { node: number; world: mat4 }) => {
                const node = nodes[nodeIndex];
                if (!node) return;
                const local = mat4.create();
                if (node.matrix) {
                    for (let k = 0; k < 16; k++) local[k] = node.matrix[k];
                } else {
                    mat4.fromRotationTranslationScale(local,
                        (node.rotation ?? [0, 0, 0, 1]) as any,
                        (node.translation ?? [0, 0, 0]) as any,
                        (node.scale ?? [1, 1, 1]) as any);
                }
                const world = mat4.multiply(mat4.create(), parentWorld, local);
                if (node.mesh !== undefined) {
                    // decomposeTRS, not mat4.getRotation/getScaling: those report every scale positive, so a
                    // MIRRORED node (negative determinant, a building flipped with a -1 scale) came
                    // out as some unrelated rotation of the unmirrored mesh.
                    const t = vec3.create(), r = quat.create(), s = vec3.create();
                    decomposeTRS(world, t, r, s);
                    // A node renders with its winding as authored (the renderer never flips the front face for a
                    // negative scale), so the mirror goes into the mesh instead: its vertices are flipped in X
                    // (mirrorGeometryX), the transform keeps a positive scale, and world * F is what the flipped
                    // vertices need to land where the file put them. Skinned meshes ignore the node transform.
                    const mirror = node.skin === undefined && s[0] < 0;
                    if (mirror) s[0] = -s[0];
                    const placed = mirror ? mat4.scale(mat4.create(), world, [-1, 1, 1]) : world;
                    instances.push({
                        meshIndex: node.mesh,
                        name: typeof node.name === 'string' && node.name ? node.name : undefined,
                        // Skinned vertices are posed by the skeleton, not the node's transform.
                        transform: node.skin === undefined ? {
                            translation: [t[0], t[1], t[2]],
                            rotation: [r[0], r[1], r[2], r[3]],
                            scale: [s[0], s[1], s[2]],
                        } : undefined,
                        ...(mirror ? { mirror: true } : {}),
                        ...(Array.isArray(node.weights) ? { weights: node.weights } : {}),
                        ...(node.extras && typeof node.extras === 'object' && !Array.isArray(node.extras) ? { extras: node.extras } : {}),
                        skinIndex: node.skin,
                        ...(node.skin === undefined && bone ? {
                            bone: { node: bone.node, name: nodes[bone.node]?.name, offset: Array.from(mat4.multiply(mat4.create(), mat4.invert(mat4.create(), bone.world) ?? mat4.create(), placed)) },
                        } : {}),
                    });
                }
                const under = jointNodes.has(nodeIndex) ? { node: nodeIndex, world } : bone;
                for (const c of node.children ?? []) visit(c, world, under);
            };
            for (const r of roots) visit(r, mat4.create());
        }
        if (!instances.length && this.gltf.meshes) {
            for (let i = 0; i < this.gltf.meshes.length; i++) instances.push({ meshIndex: i });
        }
        return instances;
    }

    private async parseMeshes(): Promise<{name: string, geometry: Geometry, material: Material, transform?: ImportTransform}[]> {
        const result: {name: string, geometry: Geometry, material: Material, transform?: ImportTransform}[] = [];

        if (!this.gltf.meshes) return result;

        for (const instance of this.getMeshInstances()) {
            const mesh = this.gltf.meshes[instance.meshIndex];
            if (!mesh) continue;
            for (const primitive of mesh.primitives) {
                const geometry = await this.createGeometry(primitive, instance.mirror);
                const material = await this.createMaterial(primitive.material);

                result.push({
                    name: instance.name || mesh.name || 'Mesh',
                    geometry,
                    material,
                    transform: instance.transform
                });
            }
        }

        return result;
    }

    // Eager-path geometry, delegating to `describeGeometry` so attribute decoding has one implementation.
    private async createGeometry(primitive: GLTFMesh['primitives'][0], mirror = false): Promise<Geometry> {
        const g = this.describeGeometry(primitive, mirror);
        return new Geometry(g.positions, g.normals, g.uvs, g.tangents, g.bitangents, g.indices).setLightmapUVs(g.lightmapUVs);
    }

    private async createMaterial(materialIndex?: number): Promise<Material> {
        if (materialIndex === undefined || !this.gltf.materials) {
            return Material.PBR({});
        }

        const cached = this.materialCache.get(materialIndex);
        if (cached) return cached;

        // The descriptor path's material, through the same import rules (on what the images' headers say: nothing
        // decodes here) and the same builder, so a model loaded at runtime matches one imported in Studio.
        const d = this.describeMaterial(materialIndex);
        const parsed: GltfParseResult = { meshes: [], materials: [d], images: this.imageSources, imageNames: this.imageNames,
                                          skins: [], animations: [] };
        applyImportRules(parsed, headerFacts(parsed), { route: 'gltf' });
        const textures: Record<string, string | undefined> = {};
        for (const [slot, index] of Object.entries(d.textures) as [string, number | undefined][])
            if (index !== undefined) textures[slot] = this.textureForImage(index);
        const material = materialFromDescriptor(d, textures);
        this.materialCache.set(materialIndex, material);
        return material;
    }

    /** The texture id of `imageSources[index]`, loaded once per underlying image (as `loadTexture`). */
    private textureForImage(index: number): string | undefined {
        const image = this.imageRefs[index];
        if (!image) return undefined;
        const cacheKey = image.uri !== undefined ? `uri:${image.uri}` : `bv:${image.bufferView}`;
        if (this.textureIdCache.has(cacheKey)) return this.textureIdCache.get(cacheKey);
        const id = this.resolveTexture(image);
        this.textureIdCache.set(cacheKey, id);
        return id;
    }

    // Parse meshes with their animation and skinning data.
    private async parseAnimatedMeshes(): Promise<{name: string, model: AnimatedModel, transform?: ImportTransform}[]> {
        const result: {name: string, model: AnimatedModel, transform?: ImportTransform}[] = [];

        if (!this.gltf.meshes) return result;

        // Parse all skins first
        let standIn: Skin | undefined;
        const skins: (Skin | null)[] = [];
        if (this.gltf.skins) {
            for (const gltfSkin of this.gltf.skins) {
                skins.push(this.parseSkin(gltfSkin));
            }
        }

        // Parse all animations
        let animations: Animation[] = [];
        if (this.gltf.animations) {
            for (const gltfAnim of this.gltf.animations) {
                animations.push(this.parseAnimation(gltfAnim));
            }
        }
        // Same pivot fold as the descriptor path, so the eager loader cannot drift from it.
        animations = this.collapsePivots(skins, animations);

        // Parse meshes (one entry per scene-node reference, so node names/transforms are preserved)
        for (const instance of this.getMeshInstances()) {
            const mesh = this.gltf.meshes[instance.meshIndex];
            if (!mesh) continue;

            for (const primitive of mesh.primitives) {
                const geometry = await this.createGeometry(primitive, instance.mirror);
                const material = await this.createMaterial(primitive.material);
                
                // Extract skinning data if present
                let skin: Skin | undefined = undefined;
                let jointIndices: Float32Array | undefined = undefined;
                let jointWeights: Float32Array | undefined = undefined;
                
                // Check if this mesh has skinning attributes
                if (primitive.attributes.JOINTS_0 !== undefined && primitive.attributes.WEIGHTS_0 !== undefined) {
                    // As the descriptor path: a Float32Array of ids, a vertex's four strongest influences.
                    ({ jointIndices, jointWeights } = this.jointInfluences(primitive.attributes));
                    
                    // Skins are referenced by the glTF node that instantiates the mesh; use that
                    // node's skin when known, otherwise fall back to the first available skin.
                    const skinIndex = instance.skinIndex !== undefined ? instance.skinIndex : 0;
                    if (skins.length > skinIndex && skins[skinIndex]) {
                        skin = skins[skinIndex]!;
                    }
                }
                
                const morph = this.describeMorphs(primitive, instance.meshIndex, instance.weights, instance.mirror, geometry.vertexCount);
                if (morph && !jointIndices) {
                    standIn ??= morphOnlySkin();
                    skin = standIn;
                    ({ jointIndices, jointWeights } = morphOnlyJoints(geometry.vertexCount));
                }
                const animatedModel = new AnimatedModel(
                    geometry,
                    material,
                    skin,
                    jointIndices,
                    jointWeights,
                    animations
                );
                if (morph) { animatedModel.morphTargets = morph.targets; animatedModel.morphDefaults = morph.defaults; }
                
                result.push({
                    name: instance.name || mesh.name || 'AnimatedMesh',
                    model: animatedModel,
                    transform: instance.transform
                });
            }
        }

        return result;
    }

    // Convert a glTF skin into the engine's Skin.
    private parseSkin(gltfSkin: GLTFSkin): Skin {
        const joints: Skin['joints'] = [];
        
        // Build node parent map and extract node transforms from GLTF node hierarchy
        const nodeParents = new Map<number, number>();
        const nodeTransforms = new Map<number, mat4>();
        const nodeNames = new Map<number, string>();

        if (this.gltf.nodes) {
            for (let nodeIndex = 0; nodeIndex < this.gltf.nodes.length; nodeIndex++) {
                const node = this.gltf.nodes[nodeIndex];

                // Capture the node/bone name (used to retarget imported clips across files by name)
                if (typeof node.name === 'string' && node.name.length > 0) {
                    nodeNames.set(nodeIndex, node.name);
                }

                // Build parent map
                if (node.children) {
                    for (const childIndex of node.children) {
                        nodeParents.set(childIndex, nodeIndex);
                    }
                }
                
                // Extract node's initial transform
                const transform = mat4.create();
                
                if (node.matrix) {
                    // Node has a direct matrix
                    for (let i = 0; i < 16; i++) {
                        transform[i] = node.matrix[i];
                    }
                } else {
                    // Build from TRS (translation, rotation, scale)
                    const translation = node.translation ? 
                        [node.translation[0], node.translation[1], node.translation[2]] : 
                        [0, 0, 0];
                    const rotation = node.rotation ? 
                        [node.rotation[0], node.rotation[1], node.rotation[2], node.rotation[3]] : 
                        [0, 0, 0, 1];
                    const scale = node.scale ? 
                        [node.scale[0], node.scale[1], node.scale[2]] : 
                        [1, 1, 1];
                    
                    mat4.fromRotationTranslationScale(transform, rotation as any, translation as any, scale as any);
                }
                
                nodeTransforms.set(nodeIndex, transform);
            }
        }
        
        // Load inverse bind matrices if present
        let inverseBindMatrices: mat4[] = [];
        if (gltfSkin.inverseBindMatrices !== undefined) {
            const data = this.getFloatAccessor(gltfSkin.inverseBindMatrices);
            
            // Each matrix is 16 floats (4x4 matrix)
            for (let i = 0; i < data.length; i += 16) {
                const matrix = mat4.create();
                for (let j = 0; j < 16; j++) {
                    matrix[j] = data[i + j];
                }
                inverseBindMatrices.push(matrix);
            }
        } else {
            // If no inverse bind matrices provided, use identity matrices
            for (let i = 0; i < gltfSkin.joints.length; i++) {
                inverseBindMatrices.push(mat4.create());
            }
        }
        
        // Create joint objects with parent information
        for (let i = 0; i < gltfSkin.joints.length; i++) {
            const nodeIndex = gltfSkin.joints[i];
            joints.push({
                nodeIndex,
                inverseBindMatrix: inverseBindMatrices[i],
                parentIndex: nodeParents.get(nodeIndex)
            });
        }
        
        return {
            name: gltfSkin.name,
            joints,
            skeleton: gltfSkin.skeleton,
            nodeParents,
            nodeTransforms,
            nodeNames
        };
    }

    // Convert a glTF animation into the engine's Animation.
    private parseAnimation(gltfAnim: GLTFAnimation): Animation {
        const samplers: AnimationSampler[] = [];
        
        // Parse all samplers
        for (const gltfSampler of gltfAnim.samplers) {
            // Load input times
            const inputData = this.getFloatAccessor(gltfSampler.input);
            const input = Array.from(inputData);
            
            // Load output values
            const outputData = this.getFloatAccessor(gltfSampler.output);
            const output = Array.from(outputData);
            
            samplers.push({
                input,
                output,
                interpolation: gltfSampler.interpolation || 'LINEAR'
            });
        }
        
        // Parse all channels
        const channels: AnimationChannel[] = [];
        for (const gltfChannel of gltfAnim.channels) {
            if (gltfChannel.target.node !== undefined) {
                channels.push({
                    samplerIndex: gltfChannel.sampler,
                    targetNodeIndex: gltfChannel.target.node,
                    targetPath: gltfChannel.target.path
                });
            }
        }
        
        // CUBICSPLINE keys carry tangents; resolve them now so every consumer reads one value per key.
        const baked = bakeClipCubicSplines({
            name: gltfAnim.name || 'Animation',
            samplers,
            channels
        });
        return this.weightsToCurves(baked);
    }

    /**
     * A clip's `weights` channels as named curves (Animation.curves): one per morph, named like the morphs of the
     * mesh the channel's node draws, so the clip plays on any mesh whose morphs share the names. The channels and
     * the samplers only they used are removed. A morph animated twice (two nodes drawing one mesh) keeps the first.
     */
    private weightsToCurves(clip: Animation): Animation {
        if (!clip.channels.some(c => c.targetPath === 'weights')) return clip;
        const curves: AnimationCurve[] = [];
        const named = new Set<string>();
        for (const ch of clip.channels) {
            if (ch.targetPath !== 'weights') continue;
            const meshIndex = this.gltf.nodes?.[ch.targetNodeIndex]?.mesh;
            const sampler = clip.samplers[ch.samplerIndex];
            if (typeof meshIndex !== 'number' || !sampler || !sampler.input.length) continue;
            const names = this.morphNamesOf(meshIndex);
            const keys = sampler.input.length;
            const stride = Math.round(sampler.output.length / keys);
            if (!names.length || stride < 1) continue;
            for (let k = 0; k < Math.min(stride, names.length); k++) {
                if (named.has(names[k])) continue;
                named.add(names[k]);
                curves.push({
                    name: names[k],
                    input: sampler.input.slice(),
                    output: Array.from({ length: keys }, (_, i) => sampler.output[i * stride + k] ?? 0),
                    interpolation: sampler.interpolation === 'STEP' ? 'STEP' : 'LINEAR',
                });
            }
        }
        // Keep only the samplers the remaining channels use, renumbered.
        const kept = clip.channels.filter(c => c.targetPath !== 'weights');
        const remap = new Map<number, number>();
        const samplers: AnimationSampler[] = [];
        const channels = kept.map(c => {
            let index = remap.get(c.samplerIndex);
            if (index === undefined) { index = samplers.length; remap.set(c.samplerIndex, index); samplers.push(clip.samplers[c.samplerIndex]); }
            return { ...c, samplerIndex: index };
        });
        return { ...clip, samplers, channels, ...(curves.length ? { curves } : {}) };
    }
}
