import { parseCorrectives, type MorphCorrective } from './correctives';
import { Mesh } from '../graphics/mesh';
import type { ElementDraw } from '../graphics/elementStates';
import { Material, optInConfig } from '../graphics/material';
import { extrasJson, parseExtras } from '../graphics/materialExtras';
import { parseGeometry, requireModelFileImporter, serializeGeometry, type ImportedAnimatedModel, type Submesh } from '../graphics/model';
import { Geometry } from '../core/geometry';
import { Logger } from '../core/logger';
import { mat4 } from 'gl-matrix';
import type { IkRig } from './ik';
import type { RagdollProfile } from '../physics/ragdollProfile';
import type { ReactionSets } from '../physics/reactive/reactionSet';
import { parseSkinnedCloth, type SkinnedClothData } from '../physics/cloth/skinnedClothData';
import { maskMorphVertices, morphMaxLengths, parseMorphTargets, serializeMorphTargets, type MorphTargets } from './morphTargets';

// Animation data structures based on GLTF specification
export interface AnimationSampler {
    input: number[];  // Time values (keyframes)
    output: number[]; // Animation values (positions, rotations, scales)
    interpolation: 'LINEAR' | 'STEP' | 'CUBICSPLINE';
}

export interface AnimationChannel {
    samplerIndex: number;
    targetNodeIndex: number;
    targetPath: 'translation' | 'rotation' | 'scale' | 'weights';
}

/**
 * A named float over a clip's time: what a morph's weight does (`jawOpen` from 0 to 1 and back). Addressed by
 * NAME, never by an index into one mesh's morphs, so a clip plays on every character whose morphs share the
 * names. Times in seconds; cubic keys are baked to linear when read.
 */
export interface AnimationCurve {
    name: string;
    input: number[];
    output: number[];
    interpolation: 'LINEAR' | 'STEP';
}

export interface Animation {
    name: string;
    samplers: AnimationSampler[];
    channels: AnimationChannel[];
    /** Named float curves — morph weights by morph name (see {@link AnimationCurve}). */
    curves?: AnimationCurve[];
    /**
     * Extract this clip's root bone translation/rotation and apply it to the character — the nearest
     * bodied ancestor, else the model node — instead of posing it in place.
     */
    rootMotion?: boolean;
    /**
     * Set when this clip came from a SHARED animation asset rather than being embedded in the model.
     * Such a clip is not serialized — {@link AnimatedModel.serialize} filters it out and `parse` re-resolves it.
     */
    assetId?: string;
    /**
     * Event markers that belong to the CLIP, so they fire wherever it plays — a state, a layer, or an
     * action slot. Times in seconds. (A state machine's own `events` list is the older form, keyed by clip
     * name; both fire.)
     */
    events?: { time: number; name: string }[];
    /**
     * Foot-lock windows: per foot, the spans of this clip's time (seconds, as it plays) in which that foot is
     * planted and foot locking may hold it. Keyed by the foot's humanoid slot (`foot.L`), else its bone name
     * (see footLockWindows.ts). An empty list never locks that foot; a foot with no entry is detected by the
     * Animator as it plays.
     */
    footLocks?: Record<string, [number, number][]>;
}

// Skinning data structures
export interface Joint {
    nodeIndex: number;
    inverseBindMatrix: mat4;
    parentIndex?: number; // Parent node index for hierarchy traversal
}

export interface Skin {
    name?: string;
    joints: Joint[];
    skeleton?: number; // Root joint index
    nodeParents?: Map<number, number>; // Map of node index to parent node index
    nodeTransforms?: Map<number, mat4>; // Initial transforms for each node from GLTF
    nodeNames?: Map<number, string>; // Map of node index to bone/node name (for cross-file retargeting)
    /**
     * Inverse-kinematics setup for this skeleton: which joints are the legs, and how foot placement is
     * tuned. Lives on the skin because its fields are joint indices into this skeleton.
     */
    ikRig?: IkRig;
    /**
     * Named attach points on bones — where a held weapon, a torch or a hat goes. Authored on the rig and
     * carried here, like {@link ikRig}, so they travel with the model into templates, bundles and the
     * published application. Bones are named, never indexed: see `sockets.ts`.
     */
    sockets?: SkinSocket[];
    /**
     * How this skeleton falls: the authored ragdoll profile, from the rig (see `ragdollProfile.ts`).
     * Absent: a humanoid skeleton gets the automatic profile, anything else the generic ragdoll.
     */
    ragdollProfile?: RagdollProfile;
    /**
     * How this skeleton reacts when it is hit, pushed, falls or is thrown (physics/reactive/reactionSet.ts):
     * the reaction sets authored on the rig, poses resolved. Absent: the built-in default set.
     */
    reactionSets?: ReactionSets;
    /**
     * Corrective shapes: morphs this skeleton drives from how far a bone has turned (correctives.ts), authored on
     * the rig. By bone and morph name.
     */
    correctives?: MorphCorrective[];
    /**
     * A stand-in skeleton (one identity joint) given to a mesh that has morphs but no skin, so it draws and
     * animates like every other animated model. Studio hides the rig tools for it.
     */
    morphOnly?: boolean;
}

/**
 * The node index of a stand-in skeleton's one joint (see {@link morphOnlySkin}): far above any file's node
 * count, so no clip channel ever targets it and it stays at rest. Below 2^30, where curve nodes start.
 */
export const MORPH_ONLY_NODE = 0x3ffffffe;

/**
 * A stand-in skeleton for a mesh that has morphs but no skin: one identity joint, flagged `morphOnly`. It lets
 * the mesh draw and animate (its morph curves) exactly like every other animated model. One per imported file,
 * so that file's morph-only parts stay mergeable.
 */
export function morphOnlySkin(): Skin {
    return {
        name: 'Morphs',
        joints: [{ nodeIndex: MORPH_ONLY_NODE, inverseBindMatrix: mat4.create() }],
        skeleton: MORPH_ONLY_NODE,
        nodeParents: new Map(),
        nodeTransforms: new Map([[MORPH_ONLY_NODE, mat4.create()]]),
        nodeNames: new Map([[MORPH_ONLY_NODE, 'Morphs']]),
        morphOnly: true,
    };
}

/** Joint attributes binding all `vertexCount` vertices fully to joint 0 (a {@link morphOnlySkin}'s). */
export function morphOnlyJoints(vertexCount: number): { jointIndices: Float32Array; jointWeights: Float32Array } {
    const jointWeights = new Float32Array(vertexCount * 4);
    for (let v = 0; v < vertexCount; v++) jointWeights[v * 4] = 1;
    return { jointIndices: new Float32Array(vertexCount * 4), jointWeights };
}

/** One attach point: a bone (by NAME) plus a local offset from it. */
export interface SkinSocket {
    name: string;
    /** The bone's name in `Skin.nodeNames`. */
    bone: string;
    /** Offset in the BONE's local space. Each part optional: identity when absent. */
    offset?: { t?: number[]; r?: number[]; s?: number[] };
}

// Options for loading animated models
interface FromPathOptions {
    filePath: string;
    material?: Material;
}

interface FromFileOptions {
    files: File[];
    material?: Material;
}

/**
 * The GPU bone streams of vertices `first .. first + count - 1`: joint indices floored to integers and the
 * weights normalised to sum to 1, 4 per vertex. A vertex whose data is missing (the arrays too short) or
 * whose weights sum to 0 takes joint 0 at full weight, which is identity at rest.
 */
export function packBoneStreams(jointIndices: ArrayLike<number> | null, jointWeights: ArrayLike<number> | null,
                                first: number, count: number): { indices: Int32Array; weights: Float32Array } {
    const indices = new Int32Array(count * 4);
    const weights = new Float32Array(count * 4);
    for (let i = 0; i < count; i++) {
        const src = (first + i) * 4, dst = i * 4;
        if (jointIndices && src + 3 < jointIndices.length)
            for (let k = 0; k < 4; k++) indices[dst + k] = Math.floor(jointIndices[src + k]);
        if (jointWeights && src + 3 < jointWeights.length) {
            const a = jointWeights[src], b = jointWeights[src + 1], c = jointWeights[src + 2], d = jointWeights[src + 3];
            const sum = a + b + c + d;
            if (sum > 0) { weights[dst] = a / sum; weights[dst + 1] = b / sum; weights[dst + 2] = c / sum; weights[dst + 3] = d / sum; }
            else weights[dst] = 1;
        } else weights[dst] = 1;
    }
    return { indices, weights };
}

/**
 * A model with skeletal animation: joints, inverse bind matrices and animation clips, read by an
 * {@link Animator} to pose the mesh.
 */
export class AnimatedModel {
    /** Never an Element Model batch (graphics/elementStates.ts): those are static. */
    public readonly elementDraw: ElementDraw | null = null;
    private readonly _geometry: Geometry;
    private readonly _mesh: Mesh;
    /** One per submesh; `material` aliases `[0]`. See {@link Model} for why the alias exists. */
    private _materials: Material[];
    /** Index ranges parallel to `_materials`, empty when the whole index buffer is one draw. */
    private _submeshes: Submesh[];

    // Skinning data
    private readonly _skin: Skin | null = null;
    private readonly _jointIndices: Float32Array | null = null;  // JOINTS_0 attribute
    private readonly _jointWeights: Float32Array | null = null;  // WEIGHTS_0 attribute
    
    // Animation data
    private readonly _animations: Animation[] = [];
    private _clipsVersion = 0;
    
    /**
     * The parts of this mesh that are cloth (physics/cloth/skinnedCloth.ts): which vertices, and how
     * free each is of the skin. Plain JSON, carried through serialize/parse. Null: none.
     */
    public skinnedCloth: SkinnedClothData | null = null;

    /** This mesh's morphs (src/animation/morphTargets.ts), or null. */
    private _morphs: MorphTargets | null = null;
    private _morphMaxLengths: Float32Array | null = null;
    /**
     * The weight each morph rests at, by morph NAME (the asset's own look: a body shape, a resting smile). Absent
     * names rest at 0. Plain JSON, carried through serialize/parse.
     */
    public morphDefaults: Record<string, number> = {};

    /** {@link restJoint}, worked out on first use; -1 until then and after the weights change. */
    private _restJoint = -1;
    
    constructor(
        geometry: Geometry,
        material: Material | Material[],
        skin?: Skin,
        jointIndices?: Float32Array,
        jointWeights?: Float32Array,
        animations?: Animation[],
        submeshes: Submesh[] = []
    ) {
        this._geometry = geometry;
        this._materials = Array.isArray(material) ? (material.length ? material : [Material.Default({})]) : [material];
        // A submesh list that does not line up with the materials is dropped, and the model falls back
        // to one whole-buffer draw with materials[0].
        this._submeshes = submeshes.length === this._materials.length ? submeshes : [];
        if (submeshes.length && submeshes.length !== this._materials.length)
            Logger.warn(`Model: ${submeshes.length} submeshes vs ${this._materials.length} materials — submeshes dropped`, 'Model');
        this._mesh = new Mesh();

        if (skin) {
            this._skin = skin;
        }
        
        if (jointIndices) {
            this._jointIndices = jointIndices;
        }
        
        if (jointWeights) {
            this._jointWeights = jointWeights;
        }
        
        if (animations) {
            this._animations = animations;
        }
        
        // Initialize the mesh with bone data if available
        this._initializeMesh();
    }
    
    /**
     * Load the skinned, animated models a glTF file holds. Needs the model importer the full engine installs; a
     * published application, which loads its models packed, rejects. `material` replaces every model's materials.
     */
    public static async fromPath(config: FromPathOptions): Promise<ImportedAnimatedModel[]> {
        const importer = requireModelFileImporter();
        if (!importer.loadAnimatedModelsFromPath) throw new Error('AnimatedModel.fromPath: the installed model importer reads no animated models');
        return AnimatedModel._withMaterial(await importer.loadAnimatedModelsFromPath(config.filePath), config.material);
    }

    /** As {@link fromPath}, from uploaded files: the .gltf or .glb and the buffers and images it names. */
    public static async fromFile(config: FromFileOptions): Promise<ImportedAnimatedModel[]> {
        const importer = requireModelFileImporter();
        if (!importer.loadAnimatedModelsFromFile) throw new Error('AnimatedModel.fromFile: the installed model importer reads no animated models');
        return AnimatedModel._withMaterial(await importer.loadAnimatedModelsFromFile(config.files), config.material);
    }

    private static _withMaterial(models: ImportedAnimatedModel[], material: Material | undefined): ImportedAnimatedModel[] {
        if (material) for (const { model } of models) model.materials = model.materials.map(() => material);
        return models;
    }

    /** Reconstruct an animated model from {@link serialize} output. */
    public static parse(data: any): AnimatedModel {
        const geometry = parseGeometry(data.geometry);
        
        // Both shapes must read: `materials` is the multi-material form, `material` the single one.
        const parseMaterial = (m: any): Material => {
        m = m || {};
        const config = {
            side: m.config?.side,
            wireframe: m.config?.wireframe,
            transparent: m.config?.transparent,
            castShadow: m.config?.castShadow,
            probeable: m.config?.probeable,
            receiveDecals: m.config?.receiveDecals,
            ...optInConfig(m.config),
        };

        let material: Material;
        const type: string = m.type || 'blinn_phong';
        if (type === 'basic') {
            material = Material.Basic({
                color: m.color || [1,1,1],
                opacity: m.opacity ?? 1.0,
                texture: m.textures?.texture
            }, config);
        } else if (type === 'pbr') {
            material = Material.PBR({
                baseColor: m.baseColor || [1,1,1],
                metallic: m.metallic ?? 0.0,
                roughness: m.roughness ?? 1.0,
                // Absent on everything written before these were (0.5, off): see Material.PBR.
                reflectance: m.reflectance ?? 0.5,
                factorsScaleMaps: m.factorsScaleMaps === true,
                opacity: m.opacity ?? 1.0,
                // Undefined when absent, never 0, exactly as Material.parse: a mask with no stated threshold is 0.5.
                alphaCutoff: m.alphaCutoff,
                emissiveFactor: m.emissiveFactor || [0,0,0],
                // `metallicRoughnessTexture` is the pre-split key; Material.PBR fans it out to both slots.
                textures: {
                    baseColorTexture: m.textures?.baseColorTexture,
                    metallicMap: m.textures?.metallicMap,
                    roughnessMap: m.textures?.roughnessMap,
                    metallicRoughnessTexture: m.textures?.metallicRoughnessTexture,
                    normalMap: m.textures?.normalMap,
                    occlusionMap: m.textures?.occlusionMap,
                    emissiveMap: m.textures?.emissiveMap,
                    // Serialize below writes both; reading them back keeps a skinned cutout (and a
                    // skinned opacity or specular map) on reload.
                    mask: m.textures?.mask,
                    specularMap: m.textures?.specularMap
                }
            }, config);
        } else if (type === 'cel') {
            const texData = m.textures || {};
            // Written COMPLETE, unlike the Blinn-Phong arm below, which drops the height slot and the
            // cutout that `Material.serialize` writes. That gap is pre-existing; do not copy it forward.
            material = Material.Cel({
                diffuse: m.diffuse,
                ambient: m.ambient,
                specular: m.specular,
                emissive: m.emissive,
                emissiveIntensity: m.emissiveIntensity,
                shininess: m.shininess,
                opacity: m.opacity,
                alphaCutoff: m.alphaCutoff,
                bands: m.bands,
                bandSoftness: m.bandSoftness,
                specularThreshold: m.specularThreshold,
                rimColor: m.rimColor,
                rimPower: m.rimPower,
                rimStrength: m.rimStrength,
                displacementScale: m.displacementScale ?? 0.05,
                invertHeight: !!m.invertHeight,
                clipSilhouette: !!m.clipSilhouette,
                textures: {
                    base: texData.base,
                    ramp: texData.ramp,
                    normal: texData.normal,
                    emissive: texData.emissive,
                    mask: texData.mask,
                    displacementMap: texData.displacementMap
                }
            }, config);
        } else { // 'blinn_phong', or no type at all: saved content keeps its look
            const texData = m.textures || {};
            material = Material.BlinnPhong({
                diffuse: m.diffuse,
                specular: m.specular,
                ambient: m.ambient,
                emissive: m.emissive,
                shininess: m.shininess,
                opacity: m.opacity,
                textures: {
                    base: texData.base,
                    specular: texData.specular,
                    normal: texData.normal,
                    emissive: texData.emissive,
                    mask: texData.mask,
                    reflectivity: texData.reflectivity
                }
            }, config);
        }
        // The material EXTRAS (graphics/materialExtras.ts), which Material.parse reads the same way.
        parseExtras(material, m.extras);
        return material;
        };

        const materials: Material[] = Array.isArray(data.materials) && data.materials.length
            ? data.materials.map(parseMaterial)
            : [parseMaterial(data.material)];
        const submeshes: Submesh[] = Array.isArray(data.submeshes) ? data.submeshes : [];

        // Parse skin data
        let skin: Skin | undefined = undefined;
        if (data.skin) {
            // Parse nodeParents map
            const nodeParents = new Map<number, number>();
            if (data.skin.nodeParents) {
                for (const [key, value] of data.skin.nodeParents) {
                    nodeParents.set(Number(key), value);
                }
            }
            
            // Parse nodeTransforms map
            const nodeTransforms = new Map<number, mat4>();
            if (data.skin.nodeTransforms) {
                for (const [key, value] of data.skin.nodeTransforms) {
                    const matrix = mat4.create();
                    for (let i = 0; i < 16; i++) {
                        matrix[i] = value[i];
                    }
                    nodeTransforms.set(Number(key), matrix);
                }
            }

            // Parse nodeNames map
            const nodeNames = new Map<number, string>();
            if (data.skin.nodeNames) {
                for (const [key, value] of data.skin.nodeNames) {
                    nodeNames.set(Number(key), value);
                }
            }

            skin = {
                name: data.skin.name,
                joints: data.skin.joints.map((j: any) => {
                    const matrix = mat4.create();
                    for (let i = 0; i < 16; i++) {
                        matrix[i] = j.inverseBindMatrix[i];
                    }
                    return {
                        nodeIndex: j.nodeIndex,
                        inverseBindMatrix: matrix,
                        parentIndex: j.parentIndex
                    };
                }),
                skeleton: data.skin.skeleton,
                nodeParents,
                nodeTransforms,
                nodeNames,
                // Plain JSON — joint indices and numbers — so it needs no reconstruction, only carrying.
                ikRig: data.skin.ikRig ?? undefined,
                sockets: Array.isArray(data.skin.sockets) ? data.skin.sockets : undefined,
                // Carried as plain JSON; the ragdoll validates it when it builds (parseRagdollProfile).
                ragdollProfile: data.skin.ragdollProfile && Array.isArray(data.skin.ragdollProfile.parts) ? data.skin.ragdollProfile : undefined,
                // Plain JSON too; the reactions read it through parseReactionSets.
                reactionSets: data.skin.reactionSets && Array.isArray(data.skin.reactionSets.sets) ? data.skin.reactionSets : undefined,
                ...(Array.isArray(data.skin.correctives) && data.skin.correctives.length ? { correctives: parseCorrectives(data.skin.correctives) } : {}),
                ...(data.skin.morphOnly ? { morphOnly: true } : {}),
            };
        }
        
        // Parse joint attributes
        let jointIndices: Float32Array | undefined = undefined;
        if (data.jointIndices) {
            jointIndices = new Float32Array(data.jointIndices);
        }
        
        let jointWeights: Float32Array | undefined = undefined;
        if (data.jointWeights) {
            jointWeights = new Float32Array(data.jointWeights);
        }
        
        // Parse animations
        let animations: Animation[] | undefined = undefined;
        if (data.animations) {
            // Copied, never adopted by reference — see the note in serialize().
            animations = (data.animations as Animation[]).map(a => ({ ...a }));
        }
        
        const model = new AnimatedModel(geometry, materials, skin, jointIndices, jointWeights, animations, submeshes);
        model.skinnedCloth = parseSkinnedCloth(data.skinnedCloth);
        model.morphTargets = parseMorphTargets(data.morphs);
        model.morphDefaults = parseMorphDefaults(data.morphDefaults);
        return model;
    }

    /** Flatten the model to plain JSON. Clips backed by a shared animation asset are omitted. */
    public serialize(): any {
        // Typed arrays, copied — see serializeGeometry in model.ts for why this is not Array.from.
        const geometry = serializeGeometry(this._geometry);
        
        // Skinned type variants normalize back to their base type: the renderer picks the skinned
        // program from the model, not from the saved material.
        const serializeMaterial = (mat: Material): any => {
        const cfg = {
            side: mat.config.side,
            wireframe: mat.config.wireframe,
            transparent: mat.config.transparent,
            castShadow: mat.config.castShadow,
            probeable: mat.config.probeable,
            ...(mat.config.receiveDecals === false ? { receiveDecals: false } : {}),
            ...optInConfig(mat.config),
        };
        const normalizeType = (t: string) => t === 'basicSkinned' ? 'basic'
            : t === 'blinn_phongSkinned' ? 'blinn_phong'
            : t === 'celSkinned' ? 'cel' : t;
        const type = normalizeType(mat.type as any);

        let material: any;
        if (type === 'basic') {
            material = {
                type,
                color: mat.properties.get('color'),
                opacity: mat.properties.get('opacity'),
                textures: {
                    texture: mat.textures.get('texture')
                },
                config: cfg
            };
        } else if (type === 'pbr') {
            material = {
                type,
                baseColor: mat.properties.get('baseColor'),
                metallic: mat.properties.get('metallic'),
                roughness: mat.properties.get('roughness'),
                // Each only when it differs from what a material without it reads (0.5, off), so older skinned
                // models keep their bytes.
                ...(mat.properties.get('reflectance') !== undefined && mat.properties.get('reflectance') !== 0.5
                    ? { reflectance: mat.properties.get('reflectance') } : {}),
                ...(mat.properties.get('factorsScaleMaps') === true ? { factorsScaleMaps: true } : {}),
                opacity: mat.properties.get('opacity'),
                emissiveFactor: mat.properties.get('emissiveFactor'),
                // Source maps only — the engine's derived (channel-packed) slots are never serialized.
                // These were missing, and a skinned material silently lost them on every save: the
                // cutout threshold, the parallax depth and its height map. A masked skinned mesh
                // reloaded solid.
                alphaCutoff: mat.properties.get('alphaCutoff'),
                displacementScale: mat.properties.get('dispScale'),
                textures: {
                    baseColorTexture: mat.textures.get('baseColorTexture'),
                    metallicMap: mat.textures.get('metallicMap'),
                    roughnessMap: mat.textures.get('roughnessMap'),
                    normalMap: mat.textures.get('normalMap'),
                    occlusionMap: mat.textures.get('occlusionMap'),
                    emissiveMap: mat.textures.get('emissiveMap'),
                    displacementMap: mat.textures.get('displacementMap'),
                    mask: mat.textures.get('maskMap'),
                    specularMap: mat.textures.get('specularMap')
                },
                config: cfg
            };
        } else if (type === 'cel') {
            // Complete, including the height slot and the cutout the Blinn-Phong arm below still drops.
            material = {
                type,
                diffuse: mat.properties.get('diffuse'),
                ambient: mat.properties.get('ambient'),
                specular: mat.properties.get('specular'),
                emissive: mat.properties.get('emissive'),
                emissiveIntensity: mat.properties.get('emissiveIntensity'),
                shininess: mat.properties.get('shininess'),
                opacity: mat.properties.get('opacity'),
                alphaCutoff: mat.properties.get('alphaCutoff'),
                bands: mat.properties.get('bands'),
                bandSoftness: mat.properties.get('bandSoftness'),
                specularThreshold: mat.properties.get('specularThreshold'),
                rimColor: mat.properties.get('rimColor'),
                rimPower: mat.properties.get('rimPower'),
                rimStrength: mat.properties.get('rimStrength'),
                displacementScale: mat.properties.get('dispScale'),
                invertHeight: mat.properties.get('invertHeight'),
                clipSilhouette: mat.properties.get('clipSilhouette'),
                textures: {
                    base: mat.textures.get('baseTexture'),
                    ramp: mat.textures.get('rampMap'),
                    normal: mat.textures.get('normalMap'),
                    emissive: mat.textures.get('emissiveMap'),
                    mask: mat.textures.get('maskMap'),
                    displacementMap: mat.textures.get('displacementMap')
                },
                config: cfg
            };
        } else {
            material = {
                type: 'blinn_phong',
                diffuse: mat.properties.get('diffuse'),
                specular: mat.properties.get('specular'),
                ambient: mat.properties.get('ambient'),
                emissive: mat.properties.get('emissive'),
                shininess: mat.properties.get('shininess'),
                opacity: mat.properties.get('opacity'),
                textures: {
                    base: mat.textures.get('baseTexture'),
                    specular: mat.textures.get('specularMap'),
                    normal: mat.textures.get('normalMap'),
                    emissive: mat.textures.get('emissiveMap'),
                    mask: mat.textures.get('maskMap'),
                    reflectivity: mat.textures.get('reflectivityMap')
                },
                alphaCutoff: mat.properties.get('alphaCutoff'),
                config: cfg
            };
        }
        // The material EXTRAS, exactly as Material.serialize writes them (nothing when none is on).
        Object.assign(material, extrasJson(mat));
        return material;
        };

        const materials = this._materials.map(serializeMaterial);

        // Serialize skin data
        let skin: any = null;
        if (this._skin) {
            // Serialize nodeParents map
            const nodeParents: [number, number][] = [];
            if (this._skin.nodeParents) {
                for (const [key, value] of this._skin.nodeParents.entries()) {
                    nodeParents.push([key, value]);
                }
            }
            
            // Serialize nodeTransforms map
            const nodeTransforms: [number, Float32Array][] = [];
            if (this._skin.nodeTransforms) {
                for (const [key, value] of this._skin.nodeTransforms.entries()) {
                    nodeTransforms.push([key, new Float32Array(value)]);
                }
            }

            // Serialize nodeNames map (bone names for cross-file retargeting)
            const nodeNames: [number, string][] = [];
            if (this._skin.nodeNames) {
                for (const [key, value] of this._skin.nodeNames.entries()) {
                    nodeNames.push([key, value]);
                }
            }

            skin = {
                name: this._skin.name,
                joints: this._skin.joints.map(j => ({
                    nodeIndex: j.nodeIndex,
                    inverseBindMatrix: new Float32Array(j.inverseBindMatrix),
                    parentIndex: j.parentIndex
                })),
                skeleton: this._skin.skeleton,
                nodeParents,
                nodeTransforms,
                nodeNames,
                ikRig: this._skin.ikRig ?? null,
                ...(this._skin.sockets?.length ? { sockets: this._skin.sockets } : {}),
                ...(this._skin.ragdollProfile?.parts?.length ? { ragdollProfile: this._skin.ragdollProfile } : {}),
                ...(this._skin.reactionSets?.sets?.length ? { reactionSets: this._skin.reactionSets } : {}),
                ...(this._skin.correctives?.length ? { correctives: this._skin.correctives } : {}),
                ...(this._skin.morphOnly ? { morphOnly: true } : {}),
            };
        }
        
        // Serialize joint attributes
        let jointIndices = this._jointIndices ? new Float32Array(this._jointIndices) : null;
        let jointWeights = this._jointWeights ? new Float32Array(this._jointWeights) : null;
        
        // Must emit a COPY, never the live array: `parse` adopts what it is given by reference, so two
        // models round-tripped through one payload would share `_animations`.
        // Asset-backed clips are filtered out — they are restored by re-resolving `animationIds`.
        const own = this._animations.filter(a => !a.assetId);
        let animations = own.length > 0 ? own.map(a => ({ ...a })) : null;
        
        // `material` is written for every model so single-material readers keep working.
        const out: any = {
            geometry,
            material: materials[0],
            skin,
            jointIndices,
            jointWeights,
            animations,
            ...(this.skinnedCloth ? { skinnedCloth: { ...this.skinnedCloth, vertices: [...this.skinnedCloth.vertices], weights: [...this.skinnedCloth.weights] } } : {}),
        };
        if (this._submeshes.length > 1) {
            out.materials = materials;
            out.submeshes = this._submeshes.map(s => ({ start: s.start, count: s.count }));
        }
        // Last and only when present, so a model without morphs serializes (and hashes) exactly as before.
        if (this._morphs) out.morphs = serializeMorphTargets(this._morphs);
        const defaults = parseMorphDefaults(this.morphDefaults);
        if (Object.keys(defaults).length) out.morphDefaults = defaults;
        return out;
    }
    
    private _initializeMesh(): void {
        // `vertexCount`, not `positions.length` — the latter is flat, so 3x too large.
        const vertexCount = this._geometry.vertexCount;

        if (this.hasSkin && this._jointIndices && this._jointWeights) {
            // Bone data needs its own buffers: the indices are integers, not floats.
            const vertices = this._geometry.getData(['position', 'normal', 'uv', 'tangent', 'bitangent']);

            // Joint data must describe exactly these vertices. A mismatch used to be absorbed silently (the
            // loop below reads whatever is there), and it is what an import that welded the mesh without
            // carrying the skin through produced: a model that looks right in the bind pose and tears
            // apart as soon as a clip plays. Warn rather than throw — a project saved before the fix
            // still has to open — and say what fixes it.
            const expected = vertexCount * 4;
            if ((this._jointIndices && this._jointIndices.length !== expected) || (this._jointWeights && this._jointWeights.length !== expected))
                Logger.warn(`Skinned mesh has joint data for ${(this._jointIndices?.length ?? 0) / 4} vertices but ${vertexCount} vertices: `
                    + `its skinning will be wrong when animated. Re-import the model.`, 'Animation');

            const { indices: boneIndices, weights: boneWeights } = packBoneStreams(this._jointIndices, this._jointWeights, 0, vertexCount);
            this._mesh.createAnimated(vertices, vertexCount, boneIndices, boneWeights, this._geometry.indices);
        } else {
            // For regular meshes, create normal mesh
            const vertices = this._geometry.getData(['position', 'normal', 'uv', 'tangent', 'bitangent']);
            this._mesh.create(vertices, vertexCount, this._geometry.indices);
        }
    }

    /**
     * Replace the skin weights of whole vertices from `firstVertex` on, CPU arrays and GPU streams alike:
     * `jointIndices`/`jointWeights` hold 4 values per vertex for `jointIndices.length / 4` vertices, raw like
     * the constructor's (normalised on upload, as there). The model's own arrays are written too, since CPU
     * readers (skinned cloth, merge and split, serialize) read them. For weights edited live.
     */
    public setJointWeights(jointIndices: ArrayLike<number>, jointWeights: ArrayLike<number>, firstVertex = 0): void {
        if (!this._jointIndices || !this._jointWeights) throw new Error('AnimatedModel.setJointWeights: the model has no joint data');
        const count = jointIndices.length / 4;
        if (jointWeights.length !== jointIndices.length || !Number.isInteger(count) || firstVertex < 0
            || (firstVertex + count) * 4 > this._jointIndices.length)
            throw new RangeError(`AnimatedModel.setJointWeights: ${count} vertices from ${firstVertex} do not fit`);
        this._jointIndices.set(jointIndices, firstVertex * 4);
        this._jointWeights.set(jointWeights, firstVertex * 4);
        this._restJoint = -1;
        const packed = packBoneStreams(this._jointIndices, this._jointWeights, firstVertex, count);
        this._mesh.updateBoneData(firstVertex, packed.indices, packed.weights);
    }

    /** Record which skinned shader this model wants. */
    public initializeForSkinning(shaderType: 'basicSkinned' | 'blinn_phongSkinned' = 'blinn_phongSkinned'): void {
        if (!this.hasSkin) {
            throw new Error('Cannot initialize for skinning: model has no skin data');
        }
        
        Logger.info(`AnimatedModel needs to be initialized with shader: ${shaderType}`, 'Animation');
    }

    // Getters
    public get geometry(): Geometry { return this._geometry; }
    /** Never swapped — a skinned mesh uploads through `createAnimated` and has no density to vary. */
    public get geometryVersion(): number { return 0; }
    /** Release this model's GPU buffers. @see Model.dispose for when it is safe to call. */
    public dispose(): void {
        this._mesh.dispose();
    }

    public get mesh(): Mesh { return this._mesh; }
    /** The first material. Assigning replaces it, leaving any further submesh materials alone. */
    public get material(): Material { return this._materials[0]; }

    /** The program its vertex buffer is written for (Model.vertexProgram): its material's, skinned or not. */
    public get vertexProgram(): string { return this.material.type; }
    public set material(material: Material) { this._materials[0] = material; }
    public get materials(): Material[] { return this._materials; }
    public set materials(materials: Material[]) { if (materials.length) this._materials = materials; }
    /** Index ranges parallel to {@link materials}; empty when the whole index buffer is one draw. */
    public get submeshes(): Submesh[] { return this._submeshes; }
    /** True when this model needs one draw call per material rather than a single whole-buffer draw. */
    public get hasSubmeshes(): boolean { return this._submeshes.length > 1; }
    
    public get skin(): Skin | null { return this._skin; }
    public get jointIndices(): Float32Array | null { return this._jointIndices; }
    public get jointWeights(): Float32Array | null { return this._jointWeights; }

    /**
     * The joint that carries the most of this mesh's vertex weight: the one whose skinning matrix stands for the
     * whole mesh at rest (bounds, picking, the selection outline). Not simply joint 0: an exporter can root the
     * skeleton at a joint no vertex follows, whose identity inverse bind leaves the armature's scale in its matrix
     * (0.01 for a skeleton in centimetres) where every weighted joint cancels it. Ties go to the lower index; 0 when
     * the mesh has no weights.
     */
    public get restJoint(): number {
        if (this._restJoint >= 0) return this._restJoint;
        const indices = this._jointIndices, weights = this._jointWeights;
        let best = 0;
        if (indices && weights && this._skin?.joints.length) {
            const totals = new Float64Array(this._skin.joints.length);
            const n = Math.min(indices.length, weights.length);
            for (let i = 0; i < n; i++) {
                const w = weights[i], j = indices[i];
                if (w > 0 && j >= 0 && j < totals.length) totals[j] += w;
            }
            for (let j = 1; j < totals.length; j++) if (totals[j] > totals[best]) best = j;
        }
        this._restJoint = best;
        return best;
    }
    public get animations(): Animation[] { return this._animations; }

    /**
     * Counts every clip added, removed or renamed. A state that looked its clips up before they were all there (a
     * scene parsed first, its model's clips added after) compares it to know when to look again.
     */
    public get clipsVersion(): number { return this._clipsVersion; }

    /** This mesh's morphs, or null. Set to replace them; entries naming a vertex the mesh lacks are dropped. */
    public get morphTargets(): MorphTargets | null { return this._morphs; }
    public set morphTargets(morphs: MorphTargets | null) {
        this._morphMaxLengths = null;
        if (!morphs || !morphs.names.length) { this._morphs = null; return; }
        const vertexCount = this._geometry.vertexCount;
        let bad = 0;
        for (const v of morphs.vertices) if (v >= vertexCount) bad++;
        if (bad) {
            Logger.warn(`Morphs name ${bad} vertices past this mesh's ${vertexCount}: those entries are dropped`, 'Model');
            morphs = maskMorphOutside(morphs, vertexCount);
        }
        this._morphs = morphs;
    }
    /** True when this mesh has morphs. */
    public get hasMorphs(): boolean { return !!this._morphs; }
    /** Per morph, the longest position delta (cached): how far its full weight moves any vertex. */
    public get morphMaxLengths(): Float32Array {
        if (!this._morphMaxLengths) this._morphMaxLengths = this._morphs ? morphMaxLengths(this._morphs) : new Float32Array(0);
        return this._morphMaxLengths;
    }

    /**
     * Add an animation clip at runtime, de-duplicating its name so it stays selectable by name. The
     * clip is immediately playable.
     */
    public addAnimation(clip: Animation): Animation {
        const taken = new Set(this._animations.map(a => a.name));
        let name = clip.name || 'clip';
        if (taken.has(name)) {
            let n = 2;
            while (taken.has(`${name} (${n})`)) n++;
            name = `${name} (${n})`;
        }
        const stored: Animation = { ...clip, name };
        this._animations.push(stored);
        this._clipsVersion++;
        return stored;
    }

    /** Toggle root-motion extraction on a clip by name. Returns true if the clip exists. */
    public setAnimationRootMotion(name: string, on: boolean): boolean {
        const clip = this._animations.find(a => a.name === name);
        if (!clip) return false;
        clip.rootMotion = on;
        return true;
    }

    /** Remove an animation clip by name. Returns true if one was removed. */
    public removeAnimation(name: string): boolean {
        const i = this._animations.findIndex(a => a.name === name);
        if (i < 0) return false;
        this._animations.splice(i, 1);
        this._clipsVersion++;
        return true;
    }

    /** Rename a clip (de-duping the new name). Returns the final applied name, or null if not found. */
    public renameAnimation(oldName: string, newName: string): string | null {
        const clip = this._animations.find(a => a.name === oldName);
        if (!clip) return null;
        let name = (newName || '').trim() || oldName;
        if (name !== oldName) {
            const taken = new Set(this._animations.filter(a => a !== clip).map(a => a.name));
            if (taken.has(name)) {
                let n = 2;
                while (taken.has(`${name} (${n})`)) n++;
                name = `${name} (${n})`;
            }
        }
        if (clip.name !== name) this._clipsVersion++;
        clip.name = name;
        return name;
    }

    public get hasSkin(): boolean { return this._skin !== null; }
    public get hasAnimations(): boolean { return this._animations.length > 0; }
    
    /** Look up an animation clip by name. */
    public getAnimation(name: string): Animation | undefined {
        return this._animations.find(anim => anim.name === name);
    }
    
    /** Look up an animation clip by index. */
    public getAnimationByIndex(index: number): Animation | undefined {
        return this._animations[index];
    }
}

/** Morph default weights read tolerantly: finite numbers by name, zeros left out. */
export function parseMorphDefaults(data: unknown): Record<string, number> {
    const out: Record<string, number> = {};
    if (!data || typeof data !== 'object') return out;
    for (const [name, w] of Object.entries(data as Record<string, unknown>))
        if (typeof w === 'number' && Number.isFinite(w) && w !== 0) out[name] = w;
    return out;
}

function maskMorphOutside(m: MorphTargets, vertexCount: number): MorphTargets {
    return maskMorphVertices(m, v => v < vertexCount);
}
