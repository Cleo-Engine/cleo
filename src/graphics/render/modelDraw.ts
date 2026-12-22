import { AnimatedModel } from '../../animation/animatedModel';
import { ModelNode } from '../../core/scene/nodes/modelNode';
import { Material, CustomMaterial } from '../material';
import type { RenderPassEncoder } from '../rhi/device';
import type { RenderPipeline } from '../rhi/resources';
import type { ShaderProgram } from '../rhi/shaderProgram';
import type { BlendState, CullMode, DepthStencilState } from '../rhi/types';
import { customPipelineReflection, customShaderReady } from '../systems/customShaders';
import type { Texture } from '../texture';
import type { FrameView } from './frameView';
import type { PassEncoder } from './passEncoder';
import { DEPTH_TEST, DEPTH_WRITE, type PipelineCache, type PipelineMemo, type PipelineReflection } from './pipelineCache';
import type { BindGroupCache } from './bindGroups';
import type { MaterialBinder } from './materialBinder';
import type { ViewProjection } from './viewProjection';
import { ShaderManager } from '../systems/shaderManager';
import type { ObjectTable } from '../objectTable';
import { dissolveOf, MAX_SKIN_JOINTS, PALETTE_BONES } from '../objectData';
import { GBUFFER_SURFACE_TARGETS } from './gBufferLayout';
import { drawsBackFacesFirst } from '../materialExtras';
import { LIGHTMAP_UV_ATTRIBUTE } from '../rhi/vertexLayouts';
import { bindElementStates } from './elementStateBinding';
import { BakedOcclusion } from '../bake/occlusionAssignments';
import { device } from '../rhi/deviceHandle';
import { BufferUsage } from '../rhi/types';
import type { Buffer as GpuBuffer } from '../rhi/resources';

/**
 * Which of `beginModel`'s per-draw names a program declares. A program that reads the per-object table
 * has none of them, and writing them anyway cost a route lookup each. Resolved once per program. (Bone
 * palettes are never a uniform: every skinned program reads its palette from the table.)
 */
interface ModelProgramProfile {
    readonly model: boolean;
    readonly uv: boolean;
    readonly dissolve: boolean;
    readonly camHolePivot: boolean;
}

/** `count` identity matrices, packed. */
function identityPalette(count: number): Float32Array {
    const out = new Float32Array(count * 16);
    for (let i = 0; i < count; i++) out[i * 16] = out[i * 16 + 5] = out[i * 16 + 10] = out[i * 16 + 15] = 1;
    return out;
}

/**
 * How one call site draws a model's materials: the pipeline state its pass needs and how it binds the
 * frame's lighting. Persistent per call site and updated per draw, so a draw allocates nothing.
 */
export interface MaterialDrawState {
    /** Colour attachments of the pass: GBUFFER_TARGETS for the G-buffer, 1 otherwise. */
    targets: number;
    /** A shared constant (DEPTH_WRITE, DEPTH_TEST): the pipeline memo compares it by identity. */
    depthStencil: DepthStencilState;
    blend: BlendState | undefined;
    /** Which prelude a custom material's resources come from; `forward` keeps only what its WGSL uses. */
    customMode: 'deferred' | 'forward';
    /** Bind group 3 — shadow maps and light grid — wherever the program declares it. */
    frameLighting: boolean;
    /**
     * Terrain writes the view position and sun direction into its OWN uniform block (TerrainUniforms) for
     * parallax and self-shadow. The G-buffer pass; the forward terrain twin reads the sun from its light list.
     */
    terrainSelfShadow: boolean;
    /** False draws through the legacy immediate path: nothing is recorded, materials bind by hand. */
    /** The reflection cube group 0 carries (forward only), or null. */
    envCube: Texture | null;
    readonly memo: PipelineMemo;
    /**
     * Which faces of a Back-faces-first material (graphics/materialExtras.ts) this draw takes: `back`, its far
     * side alone (and nothing of the node's other materials), `front` its near side, `both` as it is. Absent:
     * `both`. A material without the extra draws as it is in `front` and `both`, not at all in `back`.
     */
    faces?: 'both' | 'back' | 'front';
}

/**
 * The pieces every model draw shares, whichever pass it is in: the submesh loop that binds each
 * range's material, the skinning palette upload, the material-side to cull-mode mapping, and the
 * stable object ids the draw sort and instancing keys are built from. Split out of Renderer.
 */
export class ModelDraw {
    private readonly _shaderManager = ShaderManager.Instance;

    constructor(private readonly _view: FrameView,
                private readonly _passes: PassEncoder,
                private readonly _pipelines: PipelineCache,
                private readonly _bindGroups: BindGroupCache,
                private readonly _materials: MaterialBinder,
                private readonly _projection: ViewProjection,
                private readonly _objects: ObjectTable) {}

    /**
     * `node`'s record in the per-object table — the same one whichever pass asks (shadows, G-buffer,
     * forward, velocity), appended on first use this submission, uploaded if pending.
     */
    public rowForNode(node: ModelNode): number {
        const palette = this._paletteOf(node);
        const t = this._vertexSpaceOf(node);
        return this._objects.rowFor(node, node.vertexTransform, dissolveOf(node.effectiveFade), this._materials.holeOptIn(node), palette,
                                    t[0], t[1], t[2], t[3], BakedOcclusion.get(node));
    }

    /**
     * What a record's t5 holds for `node`: a Basic material's UV transform, which a model leaves at one repeat, or for an
     * Element Model batch where its vertices' space starts, in vertex units (modelVertex.wgsl adds it before the
     * object-space projection, so a texture runs on from batch to batch): zero for one drawn from floats.
     */
    private _vertexSpaceOf(node: ModelNode): readonly number[] {
        if (!node.model.elementDraw) return ModelDraw._ONE_REPEAT;
        const frame = node.model.geometry.quantizedFrame, out = this._vertexSpace;
        for (let i = 0; i < 3; i++) out[i] = frame ? frame.origin[i] / frame.size : 0;
        return out;
    }
    private static readonly _ONE_REPEAT: readonly number[] = [1, 1, 0, 0];
    private readonly _vertexSpace = [0, 0, 0, 0];

    /** A skinned node's bone palette in the table (its first texel), 0 for a static one. */
    private _paletteOf(node: ModelNode): number {
        if (!(node.model instanceof AnimatedModel)) return 0;
        const bones = this._bonesOf(node);
        return this._objects.palette(node, bones, this._boneCount);
    }

    /**
     * The skinning palette a draw of `node` uses: this frame's pose in the bone scratch, as many matrices as
     * the skeleton has ({@link _boneCount}), or the identity palette for an animated model with no animator.
     */
    private _bonesOf(node: ModelNode): Float32Array {
        const animatedModel = node.model as AnimatedModel;
        if (!animatedModel.hasSkin || !node.animator) { this._boneCount = PALETTE_BONES; return this._boneIdentity; }
        const boneMatrices = node.animator.getFinalBoneMatrices();
        const n = Math.min(MAX_SKIN_JOINTS, boneMatrices.length);
        if (this._boneScratch.length < n * 16) this._boneScratch = new Float32Array(n * 16);
        const scratch = this._boneScratch;
        for (let i = 0; i < n; i++) scratch.set(boneMatrices[i], i * 16);
        this._boneCount = n;
        return scratch;
    }

    /**
     * A skinned velocity draw's two palettes in the per-object table, uploaded, with the table's group bound to
     * `pipeline` (call it after `setPipeline`): this frame's pose, and `previous` — last frame's skinning matrices
     * (render/temporal.ts keeps them, and is their palette's owner), or null (or no bones) when there is no
     * history, and this frame's pose stands in. The
     * texels they start at, as `u_palettes` takes them; the array is reused.
     */
    public bindVelocityPalettes(pass: RenderPassEncoder, pipeline: RenderPipeline, node: ModelNode,
                                previous: { readonly bones: Float32Array | null; readonly boneCount: number } | null): readonly number[] {
        const current = this._paletteOf(node);
        const before = previous?.bones ? this._objects.palette(previous, previous.bones, previous.boneCount) : current;
        this._objects.flush();
        pass.setBindGroup(2, this._bindGroups.objectDataGroup(pipeline, this._objects.texture));
        this._velocityPalettes[0] = current;
        this._velocityPalettes[1] = before;
        return this._velocityPalettes;
    }
    private readonly _velocityPalettes = [0, 0];

    /** Append every node's record, then upload them in one go — before a pass records its draws. */
    public prepareRows(nodes: Iterable<ModelNode>): void {
        for (const node of nodes) this.ensureRow(node);
        this._objects.flush();
    }

    /** `node`'s record, appended if needed but NOT uploaded — see {@link flushRows}. */
    public ensureRow(node: ModelNode): number {
        const palette = this._paletteOf(node);
        const t = this._vertexSpaceOf(node);
        return this._objects.ensure(node, node.vertexTransform, dissolveOf(node.effectiveFade), this._materials.holeOptIn(node), palette,
                                    t[0], t[1], t[2], t[3], BakedOcclusion.get(node));
    }

    /** Upload the records {@link ensureRow} appended. */
    public flushRows(): void { this._objects.flush(); }

    /**
     * The record the next draw of {@link drawSubmeshes} starts `instance_index` at: set by the bind
     * callback when the pipeline it set reads the per-object table, 0 otherwise.
     */
    private _firstInstance = 0;

    /**
     * After `setPipeline`: the per-object table's group, and the record this draw reads, for a pipeline
     * that declares the table. The record first: appending one may replace the table texture.
     */
    private _bindObjectData(pass: RenderPassEncoder, pipeline: RenderPipeline, node: ModelNode): void {
        this._bindLightmapUvs(pass, pipeline, node);
        if (node.model.elementDraw) bindElementStates(pass, pipeline, node.model);
        if (!this._bindGroups.declaresObjectData(pipeline)) return;
        this._firstInstance = this.rowForNode(node);
        pass.setBindGroup(2, this._bindGroups.objectDataGroup(pipeline, this._objects.texture));
    }

    /**
     * Slot 1 of a pipeline that reads lightmap uvs (the static G-buffer, rhi/vertexLayouts.ts LIGHTMAP_UV_ATTRIBUTE):
     * the mesh's own, or a buffer of zeros for a mesh with none (its record says it has no map, so they are never
     * read for anything). Every draw through such a pipeline must have the slot filled.
     */
    private _bindLightmapUvs(pass: RenderPassEncoder, pipeline: RenderPipeline, node: ModelNode): void {
        const layout = pipeline.vertexLayouts[1];
        if (!layout || layout.attributes[0]?.name !== LIGHTMAP_UV_ATTRIBUTE) return;
        const mesh = node.model.mesh;
        pass.setVertexBuffer(1, mesh.lightmapBuffer ?? this._zeroLightmapUvs(mesh.vertexCount));
    }

    private _zeroUvs: GpuBuffer | null = null;
    private _zeroUvVertices = 0;
    /** Outgrown zero buffers, kept a while: draws recorded earlier this frame still read them until it submits. */
    private readonly _retiredZeroUvs: GpuBuffer[] = [];

    /** One buffer of zeros, at least `vertices` lightmap uvs long, shared by every mesh without its own. */
    private _zeroLightmapUvs(vertices: number): GpuBuffer {
        if (!this._zeroUvs || vertices > this._zeroUvVertices) {
            // A NEW buffer, never the old one reallocated: a reallocation destroys the old buffer at once, and the
            // draws this frame recorded with it would then submit a destroyed buffer.
            const count = Math.max(65536, vertices, this._zeroUvVertices * 2);
            const fresh = device.reallocateBuffer(
                device.createBuffer({ label: 'zeroLightmapUVs', size: 0, usage: BufferUsage.VERTEX | BufferUsage.COPY_DST }),
                new Float32Array(count * 2));
            if (this._zeroUvs) this._retiredZeroUvs.push(this._zeroUvs);
            while (this._retiredZeroUvs.length > 3) this._retiredZeroUvs.shift()!.destroy();
            this._zeroUvs = fresh;
            this._zeroUvVertices = count;
        }
        return this._zeroUvs;
    }

    // The draw `_bindMaterial` serves, set by `drawMaterials` around its submesh loop: one callback bound
    // for the object's life instead of a closure built per draw.
    private _drawPass: RenderPassEncoder | null = null;
    private _drawNode: ModelNode | null = null;
    private _drawShader = '';
    private _drawReflection: PipelineReflection | undefined = undefined;
    private _drawAnimated = false;
    private _drawState: MaterialDrawState | null = null;
    private readonly _bindMaterial = (mat: Material): boolean => this._bindModelMaterial(mat);

    public specularAaEnabled: boolean = true;

    private static readonly _UV_OFFSET = [0, 0];
    private static readonly _UV_SCALE = [1, 1];

    /** A skinned draw's pose, as many matrices as its skeleton has: grows to the largest seen. */
    private _boneScratch: Float32Array = new Float32Array(PALETTE_BONES * 16);
    /** Matrices in the palette {@link _bonesOf} last returned. */
    private _boneCount = PALETTE_BONES;
    /** Identity bone matrices, the palette of an animated model that has no animator. */
    private readonly _boneIdentity: Float32Array = identityPalette(PALETTE_BONES);

    // Object -> stable id (for grouping identical mesh+material into instanced draws)
    private _objIds: WeakMap<object, number> = new WeakMap();
    private _objIdCounter: number = 0;

    /**
     * `Material.config.side` as a cull mode. The mapping INVERTS: `side: 'front'` means show the front
     * faces, so the BACK ones are culled.
     */
    public static cullFor(side: 'front' | 'back' | 'double' | undefined): CullMode {
        if (side === 'double') return 'none';
        const cull: CullMode = side === 'back' ? 'front' : 'back';
        if (!ModelDraw.invertCull) return cull;
        return cull === 'back' ? 'front' : 'back';
    }

    /**
     * Draw the faces single-sided materials normally hide, and hide the ones they show: a GI capture's
     * back-face pass (render/gi/giSystem.ts), which finds what encloses a probe. Set only around that pass.
     */
    public static invertCull = false;

    // Whether this material has a program behind it at all.
    private static _drawable(mat: Material): boolean {
        return !(mat instanceof CustomMaterial) || customShaderReady(mat);
    }

    // Draw a model's index buffer, applying `bindMaterial` before each range. The single-material case
    // takes the same path with one range. `bindMaterial` sets the range's pipeline and groups; a range it
    // could set none for (no program behind the material) is not drawn.
    public drawSubmeshes(node: ModelNode, bindMaterial: (material: Material) => boolean, pass: RenderPassEncoder): void {
        const model = node.model;
        if (!model.hasSubmeshes) {
            const mat = model.material;
            if (!ModelDraw._drawable(mat)) return;
            this._firstInstance = 0;
            if (bindMaterial(mat)) this._passes.recordDraw(pass, model.mesh, 0, 0, -1, this._firstInstance);
            return;
        }
        const submeshes = model.submeshes;
        for (let i = 0; i < submeshes.length; i++) {
            // A part Studio hid in a model tab (ModelNode.hiddenSubmeshes).
            if (node.isSubmeshHidden(i)) continue;
            // `materials` is parallel to `submeshes` by construction, but indexing it unguarded turns any
            // future disagreement into a mid-frame TypeError rather than a wrong colour. Slot 0 always exists.
            const mat = model.materials[i] ?? model.materials[0];
            if (!ModelDraw._drawable(mat)) continue;
            this._firstInstance = 0;
            if (bindMaterial(mat))
                this._passes.recordDraw(pass, model.mesh, submeshes[i].start, submeshes[i].count, -1, this._firstInstance);
        }
    }

    /**
     * Everything a model draw sets before its materials: the skinned VAO, the program, the camera and
     * world transforms, the despawn dissolve and the camera's see-through hole, and the bone palette.
     * The projection goes through `rasterProjection`, so it jitters exactly while TAA is collecting;
     * a `depthNudge` (a Studio helper coplanar with the surface it describes) pulls it toward the
     * camera through `nudgedProjection`. Returns whether the model is animated.
     */
    public beginModel(node: ModelNode, shaderType: string, depthNudge: number = 0): boolean {
        const animated = node.model instanceof AnimatedModel;
        this._shaderManager.bind(shaderType);
        const declares = this._profileOf(this._shaderManager.bound!);
        this._shaderManager.setUniform('u_view', this._view.camera.viewMatrix);
        this._shaderManager.setUniform('u_projection', depthNudge
            ? this._projection.nudgedProjection(this._view.camera.projectionMatrix, depthNudge)
            : node.viewmodel && !this._view.cubeFace
                ? this._projection.viewmodelProjection(this._view.camera)
                : this._projection.rasterProjection(this._view.camera.projectionMatrix));
        if (declares.model) this._shaderManager.setUniform('u_model', node.vertexTransform);
        // A model shows its whole texture: the Basic family's UV transform is a sprite-sheet tile, and
        // a uniform keeps the last sprite's. This used to be written only in the forward pass, and only
        // where `hasUniform` saw it — which on WebGL2 never saw a block member — so a Basic model there,
        // and in the G-buffer on both backends, drew with whatever the block held. (A table program
        // takes the UV transform from its record instead.)
        if (declares.uv) {
            this._shaderManager.setUniform('u_uvOffset', ModelDraw._UV_OFFSET);
            this._shaderManager.setUniform('u_uvScale', ModelDraw._UV_SCALE);
        }
        this._materials.setDissolve(node.effectiveFade, declares.dissolve);
        this._materials.setCameraHole(this._materials.holeOptIn(node), declares.camHolePivot);
        return animated;
    }

    private readonly _profiles = new WeakMap<ShaderProgram, ModelProgramProfile>();

    private _profileOf(program: ShaderProgram): ModelProgramProfile {
        let profile = this._profiles.get(program);
        if (!profile) {
            profile = {
                model: program.hasUniform('u_model'),
                uv: program.hasUniform('u_uvOffset') || program.hasUniform('u_uvScale'),
                dissolve: program.hasUniform('u_dissolve'),
                camHolePivot: program.hasUniform('u_camHolePivot'),
            };
            this._profiles.set(program, profile);
        }
        return profile;
    }

    /**
     * Draw `node`'s index buffer, one range per submesh, sharing everything `beginModel` set: a merged
     * model has one vertex buffer, one world transform and one bone upload, and differs only in which
     * material each range uses (submeshes share one material type, so the program stays right). Each
     * range's material goes through ONE binder — terrain, custom or standard — with the pipeline state
     * `state` describes, or the legacy immediate path when the draw is not recorded.
     */
    public drawMaterials(pass: RenderPassEncoder, node: ModelNode, shaderType: string,
                         reflection: PipelineReflection | undefined, animated: boolean,
                         state: MaterialDrawState): void {
        this._drawPass = pass;
        this._drawNode = node;
        this._drawShader = shaderType;
        this._drawReflection = reflection;
        this._drawAnimated = animated;
        this._drawState = state;
        this.drawSubmeshes(node, this._bindMaterial, pass);
        this._drawPass = null;
        this._drawNode = null;
        this._drawState = null;
    }

    /** Bind one submesh range's material for `drawMaterials`, whose inputs are in the `_draw*` fields. */
    private _bindModelMaterial(mat: Material): boolean {
        const pass = this._drawPass!, node = this._drawNode!, shaderType = this._drawShader;
        const reflection = this._drawReflection, animated = this._drawAnimated, state = this._drawState!;
        const topology = mat.config.wireframe ? 'line-list' : 'triangle-list';
        // Terrain and custom materials bind only the textures they have; a bind group must fill every
        // binding the shader declares, so each has a group builder of its own.
        if (mat.type === 'terrain') {
            if (state.terrainSelfShadow) {
                // u_viewPos again, and deliberately: terrain reads it from its OWN uniform block, not the
                // transform block `beginModel` wrote. Two blocks, two writes. Outside the material memo
                // below: whether they are written at all depends on the pass, not the material.
                this._shaderManager.setUniform('u_viewPos', this._view.camera.position); // parallax V + specular V
                this._shaderManager.setUniform('u_sunDirection', this._view.sunDirection); // self-shadow
            }
            // The surface arrays, and the roughness filter (in both passes: a probe capture must shade
            // terrain with the same NDF width as the frame it is a probe for) — once per landscape per
            // frame, not per chunk.
            this._materials.applyTerrainProperties(mat);
            if (!reflection) return false;
            const pipeline = this._pipelines.memoizedOrDefer(state.memo, mat, shaderType, reflection, {
                cullMode: ModelDraw.cullFor(mat.config.side),
                depthStencil: state.depthStencil,
                blend: state.blend,
                targets: state.targets,
                topology,
                vertex: 'model',
                // The buffer was written for the `terrain` program, which is registered as an alias
                // of this one precisely so ModelNode.initializeModel could reflect its attributes.
                builtFor: 'terrain',
            });
            // Still being built off the main thread (PipelineCache.getOrDefer): this range waits for it.
            if (!pipeline) return false;
            pass.setPipeline(pipeline);
            pass.setBindGroup(0, this._bindGroups.terrainGroup(pipeline, mat));
            this._bindFrameLighting(pass, pipeline, state);
            this._bindObjectData(pass, pipeline, node);
            return true;
        }
        if (mat instanceof CustomMaterial) {
            this._materials.applyCustom(mat);   // u_time, u_viewPos + user VALUE uniforms
            // See `PostEffects.screenMaterialPass` for what the WGSL is and why the vertex stage is a
            // separate module (absent on WebGL2 and for a material that could not translate). The
            // reflection is kept per material, so the same object comes back and the memo hits.
            const pipeline = this._pipelines.memoizedOrDefer(state.memo, mat, shaderType,
                                                             customPipelineReflection(mat, state.customMode), {
                cullMode: ModelDraw.cullFor(mat.config.side),
                depthStencil: state.depthStencil,
                blend: state.blend,
                targets: state.targets,
                // A deferred one writes the three surface targets and not the extras one: see
                // GeometryPass._customFirst and render/gBufferLayout.ts.
                shaderTargets: state.customMode === 'deferred' && state.targets > GBUFFER_SURFACE_TARGETS
                    ? GBUFFER_SURFACE_TARGETS : undefined,
                topology,
                vertex: animated ? 'model+skin' : 'model',
                // The model's vertex program (its material's, even when the mesh is SKINNED; an Element Model batch's
                // own): `initializeModel` packs every mesh to that program's attributes, so a Basic skinned model is
                // 20 bytes and an Element Model batch 24 (Model.vertexProgram).
                builtFor: node.model.vertexProgram,
            });
            if (!pipeline) return false;
            pass.setPipeline(pipeline);
            pass.setBindGroup(0, this._bindGroups.customGroup(pipeline, mat, state.envCube));
            this._bindFrameLighting(pass, pipeline, state);
            this._bindObjectData(pass, pipeline, node);
            return true;
        }
        if (!reflection) return false;
        // Back faces first: the far side in one draw, the near side in the next (render/forwardPass.ts).
        let cullMode = ModelDraw.cullFor(mat.config.side);
        const faces = state.faces ?? 'both';
        if (faces !== 'both') {
            if (drawsBackFacesFirst(mat)) cullMode = ModelDraw.cullFor(faces === 'back' ? 'back' : 'front');
            else if (faces === 'back') return false;
        }
        // A material's first pipeline on WebGPU is built off the main thread (PipelineCache.getOrDefer): its
        // shader compiles as the pipeline is made, which for the big PBR programs takes seconds. Until then
        // this range is not drawn: the object shows up a moment late instead of the window freezing.
        const pipeline = this._pipelines.memoizedOrDefer(state.memo, mat, shaderType, reflection, {
            cullMode,
            // Depth writes follow the CALLER's state, not the material's, and come in rather than from
            // GLState — the descriptor must be a pure function of its arguments or the cache key is wrong.
            // The one exception is the material's own `depthWrite` (graphics/material.ts): a transparent surface
            // that occludes like an opaque one in the transparent queue. Shared constants, so the memo's
            // identity compare still holds.
            depthStencil: ModelDraw.depthFor(state.depthStencil, mat),
            blend: state.blend,
            targets: state.targets,
            topology,
            vertex: animated ? 'model+skin' : 'model',
            builtFor: node.model.vertexProgram,   // skinned too — see the custom branch
        });
        if (!pipeline) return false;
        pass.setPipeline(pipeline);
        this._materials.applyProperties(mat);
        this._materials.applyExtrasDraw(mat, node);
        pass.setBindGroup(0, this._bindGroups.materialGroup(pipeline, mat, state.envCube));
        this._bindFrameLighting(pass, pipeline, state);
        this._bindObjectData(pass, pipeline, node);
        return true;
    }

    /**
     * The depth state `mat` draws with under the caller's `depth`: the transparent queue's test-only state becomes a
     * writing one for a transparent material with `config.depthWrite`. Everything else is the caller's.
     */
    public static depthFor(depth: DepthStencilState | undefined, mat: Material): DepthStencilState | undefined {
        return depth === DEPTH_TEST && mat.config.transparent === true && mat.config.depthWrite === true ? DEPTH_WRITE : depth;
    }

    /**
     * Group 3 when the call site wants it and the program declares it. The unlit Basic family samples no
     * shadows at all, so asking for a group it never declared is an error rather than an empty bind — the
     * same rule WebGPU enforces through `layout: 'auto'`.
     */
    private _bindFrameLighting(pass: RenderPassEncoder, pipeline: RenderPipeline, state: MaterialDrawState): void {
        // The deferred landscape lights nothing in the geometry pass (`frameLighting` off) but reads the
        // weather's shelter map from group 3, so a program that declares it gets the group regardless.
        if ((state.frameLighting || this._bindGroups.declaresWeatherShelter(pipeline))
            && this._bindGroups.declaresFrameLighting(pipeline))
            pass.setBindGroup(3, this._bindGroups.frameLightingGroup(pipeline));
    }

    public objectId(obj: object): number {
        let id = this._objIds.get(obj);
        if (id === undefined) { id = this._objIdCounter++; this._objIds.set(obj, id); }
        return id;
    }
}
