import { AnimatedModel, type Skin } from "../../../animation/animatedModel";
import { MorphState, MorphWeights } from "../../../animation/morphState";
import { morphBoundsGrowth } from "../../../animation/morphTargets";
import { AnimationMapping, AnimationStateMachine, Animator } from "../../../animation/animator";
import { Model, submeshOfTriangle, type Submesh } from "../../../graphics/model";
import type { Mesh } from "../../../graphics/mesh";
import { drawRanges, rangeBounds } from "../../../graphics/modelSplit";
import { ShaderManager } from "../../../graphics/systems/shaderManager";
import { geometryAttributesFor } from '../../../graphics/rhi/vertexLayouts';
import type { RagdollOptions } from "../../../physics/ragdoll";
import type { ReactionController } from "../../../physics/reactive/reactionController";
import type { BVH } from "../../bvh";
import { sceneStats, sceneStatsDetail } from "../sceneStats";
import { mat4, vec3 } from "gl-matrix";
import { socketModelMatrix, socketNames } from "../../../animation/sockets";
import { v4 as uuidv4 } from 'uuid';
import { Node } from "./node";
import type { SkinnedCloth } from "../../../physics/cloth/skinnedCloth";
import { featureFactory } from "../../features/registry";
import type { NodeType } from "./nodeType";
import type { ContentAuth } from "../../assets/httpRanges";
import { parseUrlKey, urlContentKey } from "../../assets/remotePayloads";
import { ContentReveal, readContentSource, writeContentSource, type ContentSourceFields, type ContentSourceKind } from "./contentSource";
import type { BoundAssetAccess, BoundAssetRequest, BoundAssetState, BoundAssetTarget, BoundModelOptions } from "../boundAsset";

/** What the parts of a model read from a URL are named (runtime children: never saved, not listed in Studio's tree). */
export const URL_PART_PREFIX = '__content_part__';

/** Where a Model node's URL load is. */
export interface UrlModelLoad {
    phase: 'downloading' | 'building' | 'ready' | 'failed';
    /** Bytes downloaded (or files, for a .gltf's own), or the parse's share done (0..1) while building. */
    done: number;
    total: number;
    /** Why it failed, or (ready) which images it names could not be read. */
    message: string | null;
}

/**
 * How far a skinned model's bind-pose bounds are inflated, as a CULLING margin: the mesh deforms on the
 * GPU, so its bind-pose extent understates where it can reach. It is an allowance, not a measurement —
 * anything asking how big a model actually is must divide it back out.
 */
export const SKINNED_BOUNDS_MARGIN = 1.75;

/** A hit on a model's own geometry (ModelNode.raycastGeometry). */
export interface ModelGeometryHit {
    /** World units along the ray. */
    distance: number;
    /** World-space point. */
    point: vec3;
    /** The triangle hit: its index-buffer offset / 3. */
    triangle: number;
    /** The sub-mesh (index range) the triangle lies in; 0 for a model drawn in one range. */
    submesh: number;
}

/** Per skin, per joint: where its mesh's raw vertices are DRAWN at rest, or null when that is where they sit. */
const bindToModel = new WeakMap<Skin, Map<number, mat4 | null>>();

/**
 * The transform a skin applies to its mesh at rest through joint `jointIndex`: that joint's rest global (its node
 * transforms multiplied down from the top of the hierarchy, as the animator accumulates them) times its inverse
 * bind matrix. Identity for most models; not for an export whose mesh sits in other units than its skeleton -- a
 * file converted between formats can keep centimetre vertices under a 0.01 armature node -- whose raw vertex
 * bounds would otherwise cull the drawn mesh from where it is not.
 *
 * Every joint a vertex follows holds the same matrix at rest, but a joint none follows need not: pass the
 * mesh's {@link AnimatedModel.restJoint}, never a fixed 0. A skeleton rooted at an unweighted joint with an
 * identity inverse bind keeps the armature's 0.01 in joint 0's matrix, which measured the mesh a hundred times
 * smaller than it is drawn.
 */
export function skinRestTransform(skin: Skin | null | undefined, jointIndex = 0): mat4 | null {
    if (!skin?.joints.length) return null;
    const joint = skin.joints[jointIndex] ?? skin.joints[0];
    const key = skin.joints[jointIndex] ? jointIndex : 0;
    let perJoint = bindToModel.get(skin);
    if (!perJoint) bindToModel.set(skin, perJoint = new Map());
    if (perJoint.has(key)) return perJoint.get(key)!;
    const chain: number[] = [];
    for (let n: number | undefined = joint.nodeIndex; n !== undefined && chain.length < 256; n = skin.nodeParents?.get(n)) chain.unshift(n);
    const m = mat4.create();
    for (const n of chain) {
        const t = skin.nodeTransforms?.get(n);
        if (t) mat4.multiply(m, m, t);
    }
    mat4.multiply(m, m, joint.inverseBindMatrix);
    let identity = true;
    for (let i = 0; i < 16; i++) if (Math.abs(m[i] - (i % 5 === 0 ? 1 : 0)) > 1e-4) { identity = false; break; }
    // A loop, not `m.every`: gl-matrix types a mat4 as a tuple OR an IndexedCollection, which has no `every`.
    let valid = true;
    for (let i = 0; i < 16; i++) if (!Number.isFinite(m[i])) { valid = false; break; }
    const out = identity || !valid ? null : m;
    perJoint.set(key, out);
    return out;
}

/**
 * The renderable node: a `Model` or `AnimatedModel` plus its animator, physics bounds and BVH.
 */

export class ModelNode extends Node implements ContentSourceFields, BoundAssetTarget {
    private _model: Model | AnimatedModel;
    // Where its model comes from: its own (saved with it), or a .glb/.gltf read from a URL while the application runs
    // (src/remote/urlModelContent.ts), shown as runtime parts under it. See contentSource.ts.
    private _contentSource: ContentSourceKind = 'asset';
    private _contentUrl = '';
    private _contentAuth: ContentAuth = 'none';
    /** Show each part of a URL model as soon as it is made (true), or the whole model once its images are in (false). */
    public showWhileStreaming = false;
    /** When the URL model first showed, and its events. */
    public readonly contentReveal = new ContentReveal();
    private _urlKey = '';
    private _urlGeneration = 0;
    private _urlParts: ModelNode[] = [];
    private _urlLoad: UrlModelLoad | null = null;
    /** What a Data Binding child shows in it (src/remote/boundModelContent.ts): runtime parts, never saved. */
    private _boundParts: Node[] = [];
    private _boundState: BoundAssetState | null = null;
    /** A Data Binding in asset mode loads models into it. */
    public readonly boundAssetKind = 'model' as const;
    private _initialized: boolean;
    // Material type the mesh VAO/vertex data were last built for. basic and default/pbr use different
    // vertex attribute layouts, so a type change forces a rebuild — see the `initialized` getter.
    private _initializedType: string | null = null;
    // The geometry the current upload came from. `_initializedType` alone cannot see a geometry swap —
    // the material type has not changed — and a terrain chunk changing density changes its vertex COUNT,
    // which `Mesh.updateVertexData` cannot express. Companion key, checked in the same place.
    private _initializedGeometry: number = -1;
    /** The geometry attributes the uploaded vertex buffer interleaves, in order (see initializeModel). */
    private _vertexAttributes: string[] = [];
    /** The simulation of the model's cloth parts (AnimatedModel.skinnedCloth), built on first use. */
    private _skinnedCloth: SkinnedCloth | null = null;
    private _skinnedClothSource: unknown = null;
    private _animator: Animator | null;
    private _movementDirection: vec3;
    /**
     * Whether the camera saw this model last frame, and how far it was from it (to the surface of its
     * bounding sphere). Written by the renderer for animated models only; they pick the animation LOD.
     */
    public cameraVisible = true;
    public cameraDistance = 0;
    /**
     * The wrinkle maps a face fades in on this model now (its Face node's controller writes it each frame; null
     * when none): graphics/systems/wrinkleMaps.ts blends them into a normal map of this model's own. Runtime only.
     */
    public wrinkle: { normal: string; mask?: string; base?: string; weights: number[] } | null = null;
    /**
     * Set by `LandscapeNode` on the chunk nodes it generates. The shadow caster gather takes those per
     * landscape, from a cache, rather than one node at a time: a large terrain is a thousand of them.
     */
    public isTerrainChunk = false;
    /** Optional per-node ragdoll simulation config (skinned meshes). Persisted with the scene; read by Ragdoll. */
    private _ragdollConfig: RagdollOptions | null = null;

    /** `type` is for subclasses that are drawn as a model but saved as their own kind (ClothNode). */
    constructor(name: string, model: Model | AnimatedModel, id: string = uuidv4(), type: NodeType = 'model') {
        super(name, type, id);
        this._model = model;
        this._initialized = false;
        this._movementDirection = vec3.create();
        
        if (model instanceof AnimatedModel && model.hasSkin) {
            this._animator = new Animator(model, this);
        } else {
            this._animator = null;
        }
    }

    public initializeModel(): void {
        const shader = ShaderManager.Instance.getShader(this._model.material.type);
        // Extracted rather than inline so the packing rule has one home: the stride is not constant —
        // a position-and-uv program packs to 20 bytes and a full PBR one to 56.
        const attributes = geometryAttributesFor(shader.attributes);

        const geometry = this._model.geometry;
        this._vertexAttributes = attributes;
        const upload = (mesh: Mesh) => {
            mesh.create(geometry.getData(attributes), geometry.vertexCount, geometry.indices);
            // The lightmap uvs in a buffer of their own (Mesh.lightmapBuffer): read by the static G-buffer only.
            mesh.setLightmapUVs(geometry.hasLightmapUVs ? geometry.lightmapUVs : null);
        };
        // A shared geometry (SharedGeometry) is uploaded once per vertex layout, by the first model to draw it.
        const model = this._model;
        if (!(model instanceof Model && model.bindSharedMesh(attributes.join(','), upload))) upload(model.mesh);
        this._initialized = true;
        this._initializedType = this._model.material.type;
        this._initializedGeometry = this._model.geometryVersion;
    }

    protected _serializePayload(): any {
            const model = this._model.serialize()
            let animationMappings: AnimationMapping[] | null = null;
            let stateMachine: AnimationStateMachine | null = null;
            if (this._animator) {
                animationMappings = this._animator.getAnimationMappings();
                stateMachine = this._animator.getStateMachine();
            }
        const morphs = this._morphState?.overrides.size ? Object.fromEntries(this._morphState.overrides) : null;
        return {
                    model: model,
                    animationMappings: animationMappings,
                    stateMachine: stateMachine,
                    ragdoll: this._ragdollConfig,
                    ...writeContentSource(this),
                    // This placement's own morph values (setMorph, the inspector), only when it has any.
                    ...(morphs ? { morphOverrides: morphs } : {}),
        };
    }

    public static parse(parent: Node, json: any) {
        const isAnimated = json.model.skin || json.model.animations || json.model.jointIndices;
        const model = isAnimated ? AnimatedModel.parse(json.model) : Model.parse(json.model);
        const node = new ModelNode(json.name, model, json.id);
        
        if (json.animationMappings && node.animator) {
            node.animator.setAnimationMappings(json.animationMappings);
        }

        // A serialized state machine takes precedence over plain animation mappings.
        if (json.stateMachine && node.animator) {
            node.animator.setStateMachine(json.stateMachine);
        }

        if (json.ragdoll) node.ragdollConfig = json.ragdoll;
        readContentSource(node, json);
        if (json.morphOverrides && typeof json.morphOverrides === 'object')
            for (const [name, w] of Object.entries(json.morphOverrides)) if (typeof w === 'number') node.setMorph(name, w);

        Node.finishParse(node, parent, json);
    }

    public get model(): Model | AnimatedModel { return this._model; }

    // ---- Morphs ------------------------------------------------------------------------------------------------
    // Weights by NAME (see animation/morphState.ts for what wins over what). Drawn by the renderer's morph pass,
    // which calls resolveMorphs() once a frame.

    private _morphState: MorphState | null = null;
    private _morphWeights: MorphWeights | null = null;
    /** How far (model space) the resolved morphs can move a vertex: the bounds grow by it. */
    private _morphGrowth = 0;
    /** This model's update count: what a frame write to its morphs is stamped with (see MorphState.resolve). */
    private _morphTick = 0;

    /** This model's morph state, or null when its mesh has no morphs. */
    public get morphState(): MorphState | null {
        const morphs = this._model instanceof AnimatedModel ? this._model.morphTargets : null;
        if (!morphs && !this._morphState) return null;
        (this._morphState ??= new MorphState()).sync(morphs);
        return morphs ? this._morphState : null;
    }

    /** The names of this model's morphs (empty when it has none). */
    public get morphNames(): readonly string[] { return this.morphState?.names ?? []; }

    /**
     * Hold morph `name` at `weight` (usually 0..1) until cleared — over the asset's default and whatever the
     * animation does. `null` (or a non-finite number) clears it. A name the mesh lacks is kept and does nothing.
     *
     *   face.setMorph('smile', 0.8)
     *   face.setMorph('smile', null)   // back to the animation
     */
    public setMorph(name: string, weight: number | null): void {
        if (weight === null || !Number.isFinite(weight)) { this._morphState?.overrides.delete(name); return; }
        (this._morphState ??= new MorphState()).overrides.set(name, weight);
    }

    /** Morph `name`'s weight as it will be drawn: this frame's write, else the held value, else the last resolved one. */
    public getMorph(name: string): number {
        const s = this.morphState;
        if (!s) return 0;
        return s.frameWeight(name, this._morphTick) ?? s.preview.get(name) ?? s.overrides.get(name) ?? s.weightOf(name);
    }

    /**
     * Show morph `name` at `weight` for an editor's preview (Studio's Model tab): over the held values, never
     * saved. `null` ends it.
     */
    public previewMorph(name: string, weight: number | null): void {
        if (weight === null || !Number.isFinite(weight)) { this._morphState?.preview.delete(name); return; }
        (this._morphState ??= new MorphState()).preview.set(name, weight);
    }

    /** End every preview ({@link previewMorph}). */
    public clearMorphPreview(): void { this._morphState?.preview.clear(); }

    /** Let go of one held morph, or of every one. */
    public clearMorph(name?: string): void {
        if (name === undefined) this._morphState?.overrides.clear();
        else this._morphState?.overrides.delete(name);
    }

    /** The held values by name (what {@link setMorph} set). */
    public get morphOverrides(): ReadonlyMap<string, number> { return this._morphState?.overrides ?? EMPTY_MORPHS; }

    /**
     * The morph weights as a Map by name: `get` is the weight drawn now, `set` writes THIS FRAME's value (what a
     * Sequencer track keying `morphs.jawOpen` does). Use {@link setMorph} for a value that stays.
     */
    public get morphs(): MorphWeights {
        return this._morphWeights ??= new MorphWeights(() => this.morphState, () => this._morphTick);
    }

    /**
     * Resolve this frame's morph weights (defaults, the Animator's curves, held values, this frame's writes).
     * True when any changed. The renderer's morph pass calls it once a frame; calling it again is harmless.
     */
    public resolveMorphs(): boolean {
        const s = this.morphState;
        if (!s) return false;
        const model = this._model as AnimatedModel;
        // The skeleton's corrective shapes, as the last pose measured them.
        s.correctives = this._animator && this._animator.correctiveValues.size ? this._animator.correctiveValues : null;
        const changed = s.resolve(model.morphDefaults, this._animator ? this._animator.curveValues : null, this._morphTick);
        if (changed) {
            const g = morphBoundsGrowth(model.morphMaxLengths, s.drawnWeights);
            // Grow at once, shrink only once well inside: a talking face must not re-dirty its bounds every frame.
            if (g > this._morphGrowth || g < this._morphGrowth * 0.5) {
                this._morphGrowth = g > this._morphGrowth ? g * 1.25 : g;
                this.markDirty('bounds');
            }
        }
        return changed;
    }
    // Reports uninitialized when the material type changed since the mesh was built, so the renderer
    // rebuilds the VAO for the new material's attribute layout.
    public get initialized(): boolean {
        return this._initialized && this._initializedType === this._model.material.type
            && this._initializedGeometry === this._model.geometryVersion;
    }
    public get animator(): Animator | null { return this._animator; }
    /** The attributes the vertex buffer holds, in order — what a partial re-upload must pack. Empty before the first upload. */
    public get vertexAttributes(): readonly string[] { return this._vertexAttributes; }

    /** Whether this model has cloth parts to simulate (AnimatedModel.skinnedCloth). */
    public get hasSkinnedCloth(): boolean {
        return this._model instanceof AnimatedModel && !!this._model.skinnedCloth && !!this._animator;
    }

    /** The running cloth simulation, if any (for tools and tests). */
    public get skinnedCloth(): SkinnedCloth | null { return this._skinnedCloth; }

    /**
     * Step the model's cloth parts (the scene calls this after animation and sockets). `playing` false
     * puts them back on the skin.
     */
    public stepSkinnedCloth(delta: number, playing: boolean): void {
        const data = this._model instanceof AnimatedModel ? this._model.skinnedCloth : null;
        if (!data) { this._skinnedCloth?.step(delta, false); this._skinnedCloth = null; return; }
        // Rebuilt when the data is replaced (an edit, a model rebuilt in place).
        if (!this._skinnedCloth || this._skinnedClothSource !== data) {
            this._skinnedCloth?.step(delta, false);
            // The Cloth feature simulates them (src/modules/cloth); an application built without it leaves them at
            // rest.
            const make = featureFactory<(model: ModelNode, data: unknown) => SkinnedCloth>('skinnedCloth');
            if (!make) return;
            this._skinnedCloth = make(this, data);
            this._skinnedClothSource = data;
        }
        this._skinnedCloth.step(delta, playing);
    }

    /** Sockets this model's skeleton can resolve. Empty for a static mesh or a skin without any. */
    public get socketNames(): string[] {
        return this._model instanceof AnimatedModel ? socketNames(this._model.skin) : [];
    }

    /**
     * A socket's WORLD transform in the current pose — `worldTransform x jointModel x offset` — or null
     * when this model has no such socket. Written into `out` when given.
     */
    public getSocketWorldMatrix(name: string, out: mat4 = mat4.create()): mat4 | null {
        const animator = this._animator;
        if (!animator || !(this._model instanceof AnimatedModel) || !this._model.skin) return null;
        const model = socketModelMatrix(out, this._model.skin, name, j => animator.getJointModelMatrix(j));
        return model ? mat4.multiply(out, this.worldTransform, model) : null;
    }
    public get ragdollConfig(): RagdollOptions | null { return this._ragdollConfig; }

    /**
     * How this model reacts when it is hit, pushed, falls or is thrown (physics/reactive/): its
     * ReactionController — `model.reactions?.hit({ point, direction, impulse })`. Null outside Play, for a model
     * with no skeleton a ragdoll fits, or with reactions turned off.
     */
    public get reactions(): ReactionController | null {
        return (this.scene?.physics as { reactionsOf?(m: ModelNode): ReactionController | null } | undefined)?.reactionsOf?.(this) ?? null;
    }
    public set ragdollConfig(config: RagdollOptions | null) { this._ragdollConfig = config; }
    public get movementDirection(): vec3 { return this._movementDirection; }
    public set movementDirection(direction: vec3) { 
        vec3.copy(this._movementDirection, direction);
    }
    public get visible(): boolean { return super.visible; }
    public set visible(value: boolean) {
      super.visible = value;
      // Every submesh, not just slot 0, or a merged model's other index ranges keep casting shadows.
      for (const material of this._model.materials) material.config.castShadow = value;
      for (const child of this._children)
        child.visible = value;
    }

    /**
     * World-space AABB of the model's geometry: the cached object-space box transformed by the world
     * matrix, so it is looser than the exact vertex hull for a rotated mesh. Cached against
     * `_worldBoxDirty`; the returned object is a live reference (see {@link Node.getBoundingBox}).
     */
    public getBoundingBox(): { min: vec3, max: vec3 } {
        if (!this._worldBoxDirty) return this._worldBox;

        const geometry = this._model.geometry;
        // No geometry → fall back to the base unit cube (which fills and un-dirties the same cache).
        if (geometry.positions.length === 0) return super.getBoundingBox();

        const local = geometry.boundingBox;
        const transform = this._boundsTransform();
        const corner = ModelNode._boxScratch;

        const min = this._worldBox.min;
        const max = this._worldBox.max;
        vec3.set(min, Infinity, Infinity, Infinity);
        vec3.set(max, -Infinity, -Infinity, -Infinity);

        for (let i = 0; i < 8; i++) {
            vec3.set(corner,
                (i & 1) ? local.max[0] : local.min[0],
                (i & 2) ? local.max[1] : local.min[1],
                (i & 4) ? local.max[2] : local.min[2]);
            vec3.transformMat4(corner, corner, transform);

            for (let a = 0; a < 3; a++) {
                if (corner[a] < min[a]) min[a] = corner[a];
                if (corner[a] > max[a]) max[a] = corner[a];
            }
        }

        // Skinned meshes deform on the GPU, so inflate the bind-pose box about its centre by the same
        // factor getBoundingSphere uses, or a limb reaches outside it.
        if (this._model instanceof AnimatedModel) {
            // Morphs move vertices too: by at most their growth, scaled like the mesh.
            const grow = this._morphGrowth > 0 ? this._morphGrowth * maxAxisScale(transform) : 0;
            for (let a = 0; a < 3; a++) {
                const centre = (min[a] + max[a]) * 0.5;
                const half = (max[a] - min[a]) * 0.5 * 1.75 + grow;
                min[a] = centre - half;
                max[a] = centre + half;
            }
        }

        this._worldBoxDirty = false;
        return this._worldBox;
    }

    // Reused across the 8 corners so the whole path stays allocation-free.
    private static readonly _boxScratch: vec3 = vec3.create();
    private static readonly _boundsScratch: mat4 = mat4.create();

    /**
     * What the object-space bounds are carried to the world by: the world matrix, and for a skinned mesh
     * whose vertices are not in its skeleton's space, the skin's rest transform first (see
     * {@link skinRestTransform}).
     */
    private _boundsTransform(): mat4 {
        const model = this._model;
        const rest = model instanceof AnimatedModel ? skinRestTransform(model.skin, model.restJoint) : null;
        return rest ? mat4.multiply(ModelNode._boundsScratch, this.worldTransform, rest) : this.worldTransform;
    }

    /**
     * Static meshes expose their geometry's cached BVH for exact picking. Skinned meshes deform on the
     * GPU, so an object-space BVH would not match the pose — those return `null` and pick by AABB.
     */
    public getBVH(): BVH | null {
        if (this._model instanceof AnimatedModel) return null;
        const bvh = this._model.geometry.bvh;
        // Geometry with no triangles → fall back to AABB picking.
        return bvh.triangleCount > 0 ? bvh : null;
    }

    // ---- Studio's hidden sub-meshes (a model tab's Hide / Isolate on a part) ----

    private _hiddenSubmeshes: Set<number> | null = null;
    private _hiddenSubmeshesVersion = 0;

    /**
     * The sub-meshes (index ranges of a multi-material model) the editor has hidden: they are not drawn, cast
     * no shadow and are not picked. Null when none is. Studio-only, like {@link Node.editorHidden}: no event,
     * never saved. A model drawn in one range is hidden whole with `editorHidden` instead.
     */
    public get hiddenSubmeshes(): ReadonlySet<number> | null { return this._hiddenSubmeshes; }
    /** Goes up on every change of {@link hiddenSubmeshes}, so a cache keyed on what is drawn (shadows) notices. */
    public get hiddenSubmeshesVersion(): number { return this._hiddenSubmeshesVersion; }
    /** Hide exactly `indices` (an empty or null list shows them all). */
    public setHiddenSubmeshes(indices: Iterable<number> | null): void {
        const next = indices ? new Set([...indices].filter(i => Number.isInteger(i) && i >= 0)) : null;
        const same = (next?.size ?? 0) === (this._hiddenSubmeshes?.size ?? 0)
            && (!next || [...next].every(i => this._hiddenSubmeshes!.has(i)));
        if (same) return;
        this._hiddenSubmeshes = next && next.size ? next : null;
        this._hiddenSubmeshesVersion++;
    }
    /** Whether sub-mesh `i` is hidden by the editor. */
    public isSubmeshHidden(i: number): boolean {
        return this._hiddenSubmeshes !== null && this._hiddenSubmeshes.has(i);
    }
    /**
     * A test that keeps the triangles a pick may hit -- those outside every hidden sub-mesh -- or undefined
     * when none is hidden (every triangle counts). Raycaster.raycast and {@link raycastGeometry} pass it to
     * BVH.raycast, so a click goes through a hidden part to what is behind it.
     */
    public triangleFilter(): ((triangle: number) => boolean) | undefined {
        const hidden = this._hiddenSubmeshes;
        if (!hidden || !this._model.submeshes.length) return undefined;
        const ranges = this._model.submeshes;
        return (triangle: number) => !hidden.has(submeshOfTriangle(ranges, triangle));
    }

    /**
     * The transform the GPU carries this model's raw vertices by: the world matrix, and for a skinned model the
     * skin's matrix as the animator holds it -- that of the joint carrying most of the mesh
     * ({@link AnimatedModel.restJoint}; at rest every joint a vertex follows holds the same one, an unweighted
     * root need not). Exact for a static model and for a skinned one at rest or unposed -- the pose a model tab
     * shows -- and a rigid approximation of a posed one.
     */
    public drawnTransform(out: mat4 = mat4.create()): mat4 {
        const model = this._model;
        const bone = model instanceof AnimatedModel ? this._animator?.getFinalBoneMatrices()[model.restJoint] : undefined;
        return bone ? mat4.multiply(out, this.worldTransform, bone) : mat4.copy(out, this.worldTransform);
    }

    /**
     * The nearest triangle of this model's OWN geometry under a world-space ray, skinned models included (see
     * {@link drawnTransform}), with the sub-mesh it lies in. Hidden sub-meshes are passed through unless
     * `includeHidden`; a node the editor hid, or one not drawn, is never hit. `distance` is world units.
     */
    public raycastGeometry(ray: { origin: vec3; direction: vec3 }, options: { includeHidden?: boolean } = {}): ModelGeometryHit | null {
        if (!this.visible || this._model.geometry.indices.length === 0) return null;
        const transform = this.drawnTransform(ModelNode._raycastScratch);
        const inv = mat4.invert(mat4.create(), transform);
        if (!inv) return null;
        // As Raycaster.raycastBVH: the origin as a point, the direction as a vector with its scale kept and never
        // renormalized, so the hit's `t` is already a world distance.
        const origin = vec3.transformMat4(vec3.create(), ray.origin, inv);
        const linear = mat4.clone(inv);
        linear[12] = 0; linear[13] = 0; linear[14] = 0;
        const direction = vec3.transformMat4(vec3.create(), ray.direction, linear);
        const hit = this._model.geometry.bvh.raycast(origin, direction, options.includeHidden ? undefined : this.triangleFilter());
        if (!hit) return null;
        const point = vec3.scaleAndAdd(vec3.create(), ray.origin, ray.direction, hit.t);
        return { distance: hit.t, point, triangle: hit.triangle, submesh: submeshOfTriangle(this._model.submeshes, hit.triangle) };
    }

    /**
     * The world-space box of sub-meshes `indices` (every range when absent) as drawn (see
     * {@link drawnTransform}): the corners of their own-space box carried to the world. Null when they hold
     * no triangle.
     */
    public getSubmeshBounds(indices?: readonly number[]): { min: vec3; max: vec3 } | null {
        const all = drawRanges(this._model);
        const ranges = indices ? indices.map(i => all[i]).filter((r): r is Submesh => !!r) : all;
        const local = rangeBounds(this._model.geometry, ranges);
        if (!local) return null;
        const transform = this.drawnTransform(ModelNode._raycastScratch);
        const min = vec3.fromValues(Infinity, Infinity, Infinity);
        const max = vec3.fromValues(-Infinity, -Infinity, -Infinity);
        const corner = vec3.create();
        for (let i = 0; i < 8; i++) {
            vec3.set(corner, (i & 1) ? local.max[0] : local.min[0], (i & 2) ? local.max[1] : local.min[1], (i & 4) ? local.max[2] : local.min[2]);
            vec3.transformMat4(corner, corner, transform);
            vec3.min(min, min, corner);
            vec3.max(max, max, corner);
        }
        return { min, max };
    }

    private static readonly _raycastScratch: mat4 = mat4.create();

    /** What `_worldSphere` was last computed from: the transform version and the object-space bounds. */
    private _sphereVersion = -1;
    private readonly _sphereSource: { local: object | null; radius: number; center: vec3; skinned: boolean; growth: number } =
        { local: null, radius: NaN, center: vec3.create(), skinned: false, growth: 0 };

    /** The factor the culling sphere's radius is inflated by; see {@link SKINNED_BOUNDS_MARGIN}. */
    public get boundsMargin(): number { return this._model instanceof AnimatedModel ? SKINNED_BOUNDS_MARGIN : 1; }

    public getBoundingSphere(): { center: vec3; radius: number } {
        if (!this._worldSphereDirty) return this._worldSphere;

        const local = this._model.geometry.boundingSphere;
        // `updateTransforms` dirties the cache every frame whether or not anything moved, and this runs for
        // every model every frame (the shadow caster gather alone walks them all). Unmoved, over the same
        // object-space bounds, the sphere is the one already here.
        const lc = local.center, seen = this._sphereSource;
        if (this._sphereVersion === this.transformVersion && seen.local === local && seen.radius === local.radius
            && seen.center[0] === lc[0] && seen.center[1] === lc[1] && seen.center[2] === lc[2]
            && seen.skinned === (this._model instanceof AnimatedModel) && seen.growth === this._morphGrowth) {
            this._worldSphereDirty = false;
            return this._worldSphere;
        }
        this._sphereVersion = this.transformVersion;
        seen.local = local; seen.radius = local.radius; vec3.copy(seen.center, lc);
        seen.skinned = this._model instanceof AnimatedModel;
        seen.growth = this._morphGrowth;

        const m = this._boundsTransform();
        vec3.transformMat4(this._worldSphere.center, local.center, m);

        // The largest axis scale, straight from the basis columns: `worldScale` would decompose the whole
        // rotation to get there, and this runs for every model every frame (the shadow caster gather).
        const sx = m[0] * m[0] + m[1] * m[1] + m[2] * m[2];
        const sy = m[4] * m[4] + m[5] * m[5] + m[6] * m[6];
        const sz = m[8] * m[8] + m[9] * m[9] + m[10] * m[10];
        let radius = local.radius * Math.sqrt(Math.max(sx, sy, sz));
        if (this._model instanceof AnimatedModel) radius = radius * SKINNED_BOUNDS_MARGIN + this._morphGrowth * Math.sqrt(Math.max(sx, sy, sz));

        this._worldSphere.radius = radius;
        this._worldSphereDirty = false;
        return this._worldSphere;
    }

    /**
     * Release this node's GPU buffers. For a whole subtree use {@link disposeModelSubtree}.
     *
     * `Node.removeChild` only detaches; the VBO/IBO/VAO behind a model are driver objects the GC cannot
     * reach, so without this every rebuild orphaned a full mesh set until the page reloaded. Safe to
     * call twice.
     */
    public dispose(): void {
        this._model.dispose();
        this._dropUrlParts();
        this.replaceBoundParts([]);
    }

    // ---- A model read from a URL --------------------------------------------------------------------------------

    /** Its own model (`asset`), or one read from {@link contentUrl}. */
    public get contentSource(): ContentSourceKind { return this._contentSource; }
    public set contentSource(v: ContentSourceKind) { this._contentSource = v === 'url' ? 'url' : 'asset'; this._syncUrlContent(); }
    /** The address of the .glb (or .gltf) read while the application runs. */
    public get contentUrl(): string { return this._contentUrl; }
    public set contentUrl(v: string) { this._contentUrl = typeof v === 'string' ? v : ''; this._syncUrlContent(); }
    public get contentAuth(): ContentAuth { return this._contentAuth; }
    public set contentAuth(v: ContentAuth) { this._contentAuth = v === 'cookies' ? 'cookies' : 'none'; this._syncUrlContent(); }

    /** Bumped by each new URL load: a load that finds it moved is stale. */
    public get urlGeneration(): number { return this._urlGeneration; }
    /** The URL load's state (null when the node shows its own model). */
    public get urlLoad(): UrlModelLoad | null { return this._urlLoad; }
    public setUrlLoad(state: UrlModelLoad | null): void { this._urlLoad = state; }
    /** The parts of the model read from the URL. */
    public get urlParts(): readonly ModelNode[] { return this._urlParts; }

    /** Put a part of the URL model under this node (src/remote/urlModelContent.ts). */
    public attachUrlPart(part: ModelNode): void {
        if (!part.name.startsWith(URL_PART_PREFIX)) part.name = URL_PART_PREFIX + part.name;
        // The address's, not the author's: adding it is no edit (no unsaved mark, no undo step), and it is never saved.
        part.editorOwned = true;
        this._urlParts.push(part);
        this.addChild(part);
    }

    private _dropUrlParts(): void {
        const parts = this._urlParts;
        if (!parts.length) return;
        this._urlParts = [];
        for (const part of parts) {
            this.removeChild(part);
            disposeModelSubtree(part);
        }
    }

    /**
     * Start (or stop) reading the URL model: a node in a scene whose source is a URL reads it, once per address; a
     * node taken out of its scene lets go of what it read.
     */
    private _syncUrlContent(): void {
        const key = this._contentSource === 'url' && this._scene ? urlContentKey(this._contentUrl, this._contentAuth) : '';
        if (key === this._urlKey) return;
        this._urlKey = key;
        this.contentReveal.follow(key);
        const generation = ++this._urlGeneration;
        this._dropUrlParts();
        this._urlLoad = null;
        const parsed = key ? parseUrlKey(key) : null;
        if (!parsed) return;
        const show = this.showWhileStreaming;
        this._urlLoad = { phase: 'downloading', done: 0, total: 0, message: null };
        void import('../../../remote/urlModelContent').then(
            m => m.loadUrlModelInto(this, generation, parsed.url, parsed.auth, show),
            error => { if (generation === this._urlGeneration) this._urlLoad = { phase: 'failed', done: 0, total: 0, message: String(error?.message ?? error) }; });
    }

    public override get scene() { return super.scene; }
    public override set scene(scene) {
        super.scene = scene;
        this._syncUrlContent();
    }

    // ---- What a Data Binding shows in it ------------------------------------------------------------------------

    /** Where the content a binding asked for is (null: none asked for). */
    public get boundAssetState(): BoundAssetState | null { return this._boundState; }
    /** The parts showing what a binding asked for. */
    public get boundParts(): readonly Node[] { return this._boundParts; }

    /** Load the model a binding asked for and show it (see BoundAssetTarget). Loaded on demand. */
    public applyBoundAsset(request: BoundAssetRequest<unknown>, signal: AbortSignal, access?: BoundAssetAccess): Promise<void> {
        return import('../../../remote/boundModelContent').then(m => m.applyBoundModel(this, request as BoundAssetRequest<BoundModelOptions>, signal, access));
    }

    public clearBoundAsset(): void {
        this._boundState = null;
        this.replaceBoundParts([]);
    }

    /** @internal Its bound content's state (src/remote/boundModelContent.ts). */
    public setBoundState(state: BoundAssetState | null): void { this._boundState = state; }

    /** @internal Show `parts` as its bound content, in place of what showed. */
    public replaceBoundParts(parts: Node[]): void {
        const old = this._boundParts;
        this._boundParts = [];
        for (const part of old) {
            this.removeChild(part);
            disposeModelSubtree(part);
        }
        for (const part of parts) this.addBoundPart(part);
    }

    /** @internal Add one part to its bound content (a progressive reveal). */
    public addBoundPart(part: Node): void {
        if (!part.name.startsWith(URL_PART_PREFIX)) part.name = URL_PART_PREFIX + part.name;
        // The data's, not the author's: adding it is no edit, and it is never saved.
        part.editorOwned = true;
        this._boundParts.push(part);
        if (part.parent !== this) this.addChild(part);
    }

    /** The parts read from a URL or shown by a binding are runtime content, not the node's: never saved. */
    protected override _serializableChildren(): Node[] {
        const children = super._serializableChildren();
        if (!this._urlParts.length && !this._boundParts.length) return children;
        return children.filter(c => !this._urlParts.includes(c as ModelNode) && !this._boundParts.includes(c));
    }

    public update(delta: number, time: number): void {
        this._morphTick++;
        super.update(delta, time);
        // Skip animator playback when the scene has animations disabled (editor scenes), so skinned
        // meshes hold their bind pose.
        if (this._animator && this._scene?.animationsEnabled !== false) {
            const start = sceneStatsDetail.enabled ? performance.now() : 0;
            this._animator.setLod(this.cameraVisible, this.cameraDistance, this.drawCulled);
            this._animator.checkTriggers();
            this._animator.update(delta);
            if (sceneStatsDetail.enabled) sceneStats.animatorMs += performance.now() - start;
        }
    }
}

/**
 * Release the GPU buffers of every model in a subtree that is being discarded for good — a replaced
 * model instance, a removed LOD level, a resync rebuild.
 *
 * Walks EVERY node, not just ModelNodes: an instantiated asset is a holder `Node` with the models
 * beneath it, so stopping at the first non-model would free nothing at all.
 *
 * Deliberately NOT wired into `Node.removeChild` — re-parenting goes through that too, and a mesh shared
 * with a foliage prototype or a terrain chunk would go invisible with nothing logged. Call it only where
 * the caller provably owns the subtree and is throwing it away.
 */
export function disposeModelSubtree(root: Node | null | undefined): void {
    if (!root) return;
    if (root instanceof ModelNode) root.dispose();
    for (const child of root.children) disposeModelSubtree(child);
}

const EMPTY_MORPHS: ReadonlyMap<string, number> = new Map();

/** The largest axis scale of a matrix, from its basis columns. */
function maxAxisScale(m: mat4): number {
    return Math.sqrt(Math.max(m[0] * m[0] + m[1] * m[1] + m[2] * m[2], m[4] * m[4] + m[5] * m[5] + m[6] * m[6], m[8] * m[8] + m[9] * m[9] + m[10] * m[10]));
}

/**
 * Hold morph `name` at `weight` on every model at or under `root` (a placed character: its head, teeth and
 * lashes are often separate models sharing the morph names). `null` lets go. Returns how many models have it.
 */
export function setMorphs(root: Node, name: string, weight: number | null): number {
    let count = 0;
    const visit = (n: Node) => {
        if (n instanceof ModelNode) {
            n.setMorph(name, weight);
            if (n.morphState?.has(name)) count++;
        }
        for (const c of n.children) visit(c);
    };
    visit(root);
    return count;
}
