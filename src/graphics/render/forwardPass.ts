import { vec3 } from 'gl-matrix';
import { AnimatedModel } from '../../animation/animatedModel';
import { Logger } from '../../core/logger';
import { isEditorOnlyNode } from '../../core/scene/editorNodes';
import { LightNode } from '../../core/scene/nodes/lightNode';
import { ModelNode } from '../../core/scene/nodes/modelNode';
import { Scene } from '../../core/scene/scene';
import { RenderPass } from '../gpuProfiler';
import { CustomMaterial } from '../material';
import { usesExtras, usesParallax } from '../programVariants';
import { drawsBackFacesFirst, refracts, refractionBlurs } from '../materialExtras';
import { frameStats } from '../renderStats';
import type { RenderPassEncoder } from '../rhi/device';
import { DEFAULT_BLEND } from '../rhi/types';
import { Texture } from '../texture';
import { ModelDraw } from './modelDraw';
import type { MaterialDrawState } from './modelDraw';
import { FORWARD_PROGRAMS } from './programs';
import type { FrameView } from './frameView';
import type { FrameTargets } from './frameTargets';
import type { PassEncoder } from './passEncoder';
import { DEPTH_TEST, DEPTH_WRITE, PipelineMemo } from './pipelineCache';
import type { PipelineCache } from './pipelineCache';
import type { BindGroupCache } from './bindGroups';
import type { MaterialBinder } from './materialBinder';
import type { ViewProjection } from './viewProjection';
import type { TemporalPasses } from './temporal';
import type { CloudSubsystem, DecalSubsystem, FluidSubsystem, ParticleSubsystem } from './featureSubsystems';
import type { Sprite2DPasses } from './sprites2d';
import type { Visibility } from './visibility';
import type { SceneRadianceCopy } from './sceneRadiance';
import type { LightingPasses } from './lighting';
import type { SkyPasses } from './sky';
import { ShaderManager } from '../systems/shaderManager';
import type { RenderSubsystems } from './subsystems';
import type { FrameFog } from './transparentFog';
import { MAX_SCENE_SNAPSHOTS, planTransparentSteps, type PlanFaces, type PlanItem, type PlanVolume } from './transparentPlan';
import type { FluidVolumeNode } from '../../core/scene/nodes/fluidVolumeNode';
import type { SplatNode } from '../../core/scene/nodes/splatNode';
import type { VolumeScanNode } from '../../core/scene/nodes/volumeScanNode';
import type { RibbonSceneNode } from './ribbons';
import { ForwardOpaqueSort } from './forwardSort';
import type { FrameFroxels } from './volumetricFog';
import type { UnderwaterFog } from './water';

/** Which kind of transparency extra an entry is (a smoke volume, a splat capture, a volume scan, a line): a run draws one kind. */
function extraKind(e: { volume?: unknown; splats?: unknown; volumeScan?: unknown }): number {
    return e.volume ? 0 : e.splats ? 1 : e.volumeScan ? 2 : 3;
}

/** The skinned twin of each forward program that has one. */
const FORWARD_SKINNED: Readonly<Record<string, string>> = {
    basic: 'basicSkinned', blinn_phong: 'blinn_phongSkinned', pbr: 'pbrSkinned', cel: 'celSkinned',
};
/** The parallax variant of each forward program that has one. */
const FORWARD_POM: Readonly<Record<string, string>> = { pbr: 'pbrPom', pbrSkinned: 'pbrSkinnedPom' };
/** The material-extras variant of each forward program that has one (graphics/materialExtras.ts). */
const FORWARD_EXTRAS: Readonly<Record<string, string>> = {
    pbr: 'pbrExtras', pbrPom: 'pbrPomExtras', pbrSkinned: 'pbrSkinnedExtras', pbrSkinnedPom: 'pbrSkinnedPomExtras',
    blinn_phong: 'blinn_phongExtras', blinn_phongSkinned: 'blinn_phongSkinnedExtras',
    cel: 'celExtras', celSkinned: 'celSkinnedExtras',
    // Basic's transparency extras (Refraction, Depth fade, Distance fade).
    basic: 'basicExtras', basicSkinned: 'basicSkinnedExtras',
};
/** The forward programs lit by the light probes per draw (`u_probeSH` / `u_probeShare` in their chunks). */
const PROBE_LIT_FORWARD: ReadonlySet<string> = new Set([
    'pbr', 'pbrSkinned', 'pbrPom', 'pbrSkinnedPom', 'blinn_phong', 'blinn_phongSkinned', 'cel', 'celSkinned',
    ...Object.values(FORWARD_EXTRAS).filter(n => !n.startsWith('basic')),
    'pbrElement', 'pbrElementGhost',
]);
/** The forward programs that take a reflection cube from the probe holding them, extras variants included. */
const ENV_REFLECTING: ReadonlySet<string> = new Set([
    'blinn_phong', 'blinn_phongSkinned', 'pbr', 'pbrSkinned',
    'blinn_phongExtras', 'blinn_phongSkinnedExtras', 'pbrExtras', 'pbrSkinnedExtras',
    'pbrElement', 'pbrElementGhost',
]);

/** What ForwardPass reads from the renderer that owns it: its own state, not another subsystem's. */
/**
 * The program a forward draw of `node` binds: the material's, swapped for its skinned, parallax and material-extras
 * variants as the model needs. The draw (`ForwardPass.renderModel`) and the opaque sort both call this, so a model
 * is sorted by the program it is actually drawn with.
 */
export function forwardShaderType(node: ModelNode): string {
    // An Element Model batch: its glass, or its ghosts (graphics/elementStates.ts).
    const element = node.model.elementDraw;
    if (element && node.model.material.type === 'pbr') return element.pass === 'ghost' ? 'pbrElementGhost' : 'pbrElement';
    let shaderType: string = node.model.material.type === 'terrain' ? 'terrainForward' : node.model.material.type;
    if (node.model instanceof AnimatedModel) shaderType = FORWARD_SKINNED[shaderType] ?? shaderType;
    // A constant, not `shaderType + 'Pom'`: a string built per draw is hashed afresh by every
    // name-keyed lookup after it.
    const pom = FORWARD_POM[shaderType];
    if (pom && usesParallax(node.model.materials)) shaderType = pom;
    // A material EXTRA on any submesh: the variant with them compiled in (chunks/materialExtras.wgsl).
    const extras = FORWARD_EXTRAS[shaderType];
    if (extras && usesExtras(node.model.materials)) shaderType = extras;
    return shaderType;
}

/** The sort's view of a model: initialized first, as the draw would, then keyed by its program. */
const sortShader = (node: ModelNode): string => {
    if (!node.initialized) node.initializeModel();
    return forwardShaderType(node);
};

export interface ForwardPassHost {
    readonly passEnabled: Record<RenderPass, boolean>;
    readonly renderHeight: number;
    readonly renderWidth: number;
    readonly selectedNodeId: string | null;
    /** Every selected node, the primary among them (Renderer.setSelectedNodes). */
    readonly selectedNodeIds: ReadonlySet<string>;
    readonly thumbnailMode: boolean;
    /** Sort the regular opaque forward draws by program, material and depth (Renderer.forwardOpaqueSort). */
    readonly sortOpaque: boolean;
    /**
     * Meter the resolved opaque scene for auto exposure, if metering is live this frame. Called at the
     * temporal boundary, before any transparent, particle or sprite is drawn — see `AutoExposure.meterPass`.
     */
    meterScene(): void;
    /** Light, integrate and composite the froxel fog over the opaque scene (render/volumetricFog.ts): whether it drew. */
    renderVolumetricFog(scene: Scene): boolean;
    /** The froxel fog's integrated atlas, after a `renderVolumetricFog` that drew. */
    frameFroxels(): FrameFroxels | null;
}

/**
 * Forward drawing: the forward pipeline's whole scene, the deferred pipeline's forward overlay
 * (sky, clouds, fog, transparents, particles, sprites, editor chrome), the queues both split the
 * scene into, the refraction snapshot, and the forward-lit draw of one model. Split out of Renderer.
 */
export class ForwardPass {
    private readonly _shaderManager = ShaderManager.Instance;

    constructor(private readonly _host: ForwardPassHost,
                private readonly _view: FrameView,
                private readonly _targets: FrameTargets,
                private readonly _passes: PassEncoder,
                _pipelines: PipelineCache,
                _bindGroups: BindGroupCache,
                _materials: MaterialBinder,
                private readonly _projection: ViewProjection,
                private readonly _temporal: TemporalPasses,
                private readonly _clouds: CloudSubsystem,
                private readonly _decals: DecalSubsystem,
                private readonly _fluids: FluidSubsystem,
                private readonly _particlePasses: ParticleSubsystem,
                private readonly _sprites: Sprite2DPasses,
                private readonly _visibility: Visibility,
                private readonly _radiance: SceneRadianceCopy,
                private readonly _lighting: LightingPasses,
                private readonly _sky: SkyPasses,
                private readonly _modelDraw: ModelDraw,
                private readonly _sys: RenderSubsystems) {}

    /** True while the transparent queue runs after this frame's depth/colour snapshots. */
    public sceneBuffersLive = false;

    /** The opaque queues' order when `sortOpaque` is on; its records are reused frame to frame. */
    private readonly _opaqueSort = new ForwardOpaqueSort<ModelNode>();
    /** Scratch for the per-draw probe lighting (`_renderModel`). */
    private readonly _probeSH = new Float32Array(36);
    private readonly _probeCentre = vec3.create();

    // Depth writes for the forward model pipelines, set by whichever queue is drawing: opaque writes,
    // transparent does not. Thumbnails are the exception — their coverage alpha comes from scene depth.
    public forwardDepthWrite = true;

    /** The forward draw's last pipeline per material. See PipelineMemo. */
    private readonly _pipelineMemo = new PipelineMemo();

    /** How the forward draw binds materials; the depth, blend, path and reflection cube change per draw. */
    private readonly _drawState: MaterialDrawState = {
        targets: 1, depthStencil: DEPTH_WRITE, blend: undefined, customMode: 'forward', frameLighting: true,
        terrainSelfShadow: false, envCube: null, memo: this._pipelineMemo,
    };

    // Node ids already warned about carrying a screen-space custom material on a mesh (once per node).
    private _warnedScreenMaterialMeshes: Set<string> = new Set();

    /** Forward passes drawn on top of the deferred-lit scene: skybox, transparent models, sprites, editor overlays. */
    public renderForwardOverlay(scene: Scene, shadowLight: LightNode | null): void {
        // Collect the forward-rendered models: transparent (any material), opaque Blinn-Phong
        // (rendered forward so their full material — specular/ambient/reflectivity + maps — works),
        // plus the selected models (for the outline mask) and the two overlay queues.
        const transparentQueue: ModelNode[] = [];
        const opaqueForwardQueue: ModelNode[] = [];
        const selectedNodes: ModelNode[] = [];
        const gizmoNodes: ModelNode[] = [];
        const helperNodes: ModelNode[] = [];
        for (const node of scene.models) {
            // A shadow-only node (Node.shadowOnly) casts in the shadow passes and is seen by no camera.
            if (!node.visible || node.shadowOnly) continue;
            // Editor chrome leaves the scene here, before anything else looks at it. Two queues, and
            // the split is depth state rather than content: a gizmo is drawn through geometry (compare
            // 'always'), a helper wireframe is occluded by it. Both land in the overlay buffer, which
            // no post pass reads. Helpers were never in this loop before — being unlit `basic` they
            // went through the G-buffer, which is exactly the leak `_geometry.inGBuffer` now closes.
            if (isEditorOnlyNode(node)) {
                ((node as any).isGizmo ? gizmoNodes : helperNodes).push(node);
                continue;
            }
            // On render layers this view does not draw: not in it, selected or not (Visibility.layerHidden).
            if (this._visibility.layerHidden(node)) continue;
            // A selected node bypasses the frustum test below, as `_forwardPass` also does: the
            // outline mask re-draws it, and its silhouette must not vanish off-screen.
            const selected = this._host.selectedNodeIds.has(node.id);
            if (selected) selectedNodes.push(node);

            const mat = node.model.material;
            if (mat.config.transparent) {
                if (!selected && this._visibility.culled(node)) continue;
                transparentQueue.push(node);
            } else if (mat.type === 'blinn_phong' || mat.type === 'blinn_phongSkinned'
                       || mat.type === 'cel' || mat.type === 'celSkinned'
                       || mat.type.startsWith('custom:')) {
                // `_visibility.outsideFrustum`, not `_visibility.culled`: the geometry pass already tested and counted these
                // (it culls before it skips forward-rendered material types), so counting again here
                // would report every off-screen Blinn-Phong model twice.
                if (!selected && this._visibility.outsideFrustum(node)) continue;
                opaqueForwardQueue.push(node);
            }
        }

        // A landscape's Cel foliage, drawn forward after the opaque queue (render/foliage.ts forwardFoliagePass).
        const forwardFoliage = this._host.passEnabled['foliage'] !== false && this._sys.foliage.hasForwardFoliage(scene);
        // Forward lighting is only needed if something is drawn through the material shaders.
        const needForward = transparentQueue.length > 0 || opaqueForwardQueue.length > 0 || scene.sprites.size > 0
                            || gizmoNodes.length > 0 || helperNodes.length > 0 || forwardFoliage;
        if (needForward) {
            this._lighting.resetForwardLighting(scene);
            this._lighting.setSunOnForward(this._view.sun);
            this._lighting.bindShadowsToForwardShaders();
            this._lighting.bindEnvToForwardShaders(scene);
        }

        // Sky fills the background; a baked atmosphere cubemap takes precedence over a static skybox.
        // Thumbnails skip every background draw — they want a transparent one. The sky pipelines write
        // no depth: the sky must stay at the clear depth for the depth-reading passes.
        this._passes.scope('sky');
        if (!this._host.thumbnailMode && this._host.passEnabled['sky']) {
            const skyPass = this._passes.beginFullscreenPass(this._targets.scene.renderTarget, 'sky', false,
                                                      undefined, false);
            this._sky.renderSky(skyPass, scene, this._view.camera);
            this._passes.endFullscreenPass(skyPass);
        }

        // Volumetric clouds: raymarched fullscreen, composited over the sky and occluded by opaque
        // geometry (the shader reads the G-buffer depth to bound each ray — this runs before
        // copySceneDepth below, so the blitted copy does not exist yet).
        // Not while the clouds are drawn from the sky bake: they are already in the sky above.
        // Nor in a preview pane: the raymarch reconstructs over frames, and a preview keeps no history.
        if (!this._host.thumbnailMode && !this._view.preview && !this._sky.cloudSkyActive(scene) && this._passes.beginPass('clouds'))
            this._clouds.renderVolumetricClouds(scene);

        // Opaque Blinn-Phong models: forward-lit and depth-written, so they occlude correctly
        // against the deferred opaque geometry (whose depth was blitted into the scene FBO).
        this._passes.scope('forwardOpaque');
        this.forwardDepthWrite = true;
        // Every entry is a regular opaque: a selected transparent model went to the transparent queue.
        this._sortOpaque(opaqueForwardQueue, opaqueForwardQueue.length);
        this._runForwardQueue('forwardOpaque', opaqueForwardQueue);
        if (forwardFoliage) {
            const foliagePass = this._passes.beginFullscreenPass(this._targets.scene.renderTarget, 'foliage.forward', false,
                                                                 undefined, false);
            this._sys.foliage.forwardFoliagePass(scene, foliagePass);
            this._passes.endFullscreenPass(foliagePass);
        }

        // Snapshot the complete opaque depth (deferred + forward) for the fullscreen passes below
        // and the later post-processing passes (god rays, screen-space materials).
        if (!this._host.thumbnailMode) this.copySceneDepth();

        // Decal emissive, onto every opaque surface in that snapshot. Before the fog, which should veil
        // a glowing decal exactly as it veils the surface under it.
        if (this._decals.emissiveDecals.length > 0 && this._passes.beginPass('decals.emissive')) this._decals.emissiveDecalPass();

        // Water surfaces: part of the scene, not drawn over it. They refract the opaque scene (the colour
        // and the depth snapshot just taken) and write depth, so the snapshot is taken again after them:
        // the fog then veils the sea as it veils the land and the sky beyond it, the volumetric fog hangs
        // over a lake, and the temporal resolve smooths the glints with the depth the surface really has.
        // Glass, particles and sprites still draw over (and under) the water, testing against that depth.
        let underwater: UnderwaterFog | null = null;
        if (!this._host.thumbnailMode && scene.waterVolumes.size > 0 && this._passes.beginPass('water')) {
            this._sys.water.renderWater(scene);
            underwater = this._sys.water.underwaterFog;
            this.copySceneDepth();
        }

        // Atmospheric fog over the opaque scene (aerial perspective from the SkyAtmosphere node).
        // Drawn before the grid/transparents so editor overlays stay crisp.
        const skyFog = !this._host.thumbnailMode && this._passes.beginPass('skyFog') ? this._sky.renderSkyFog(scene) : null;

        // Volumetric fog volumes, over the opaque scene and the height fog: local fog is usually nearer than
        // the distance haze. Before the temporal resolve, which smooths its per-frame jitter.
        const froxels = this._host.renderVolumetricFog(scene) ? this._host.frameFroxels() : null;

        // --- The temporal boundary. ---------------------------------------------------------------
        // Everything ABOVE is the scene: sky, clouds, opaques, water, fog. It is full render resolution,
        // linear HDR, pre-tonemap, and matched by the depth snapshot taken a few lines up — the only
        // point in the frame where all four are true at once.
        // Everything BELOW — transparents, sprites, the selection mask — is drawn ON TOP of the
        // resolved image and never enters history. That is why TAA resolves here rather than in
        // post-processing: the alternative is smearing the Studio grid across the viewport every time
        // the camera moves, which is the first thing anyone notices. The Studio chrome that used to be
        // in this list has gone further still — into its own buffer, past the end of the post chain.
        this._temporal.produceVelocity();
        this._temporal.taaResolvePass();
        this._projection.endJitterPhase();
        // And the same image, reduced, as next frame's bounce light and reflections — before anything
        // above is drawn.
        this._radiance.capture();
        // The meter reads the same image: the world's light, without the flames and glints drawn next.
        this._host.meterScene();

        // Smoke-and-fire volumes, over the resolved image like the transparents (a volume has no velocity
        // and animates every frame, so TAA history would only smear it), occluded by the depth snapshot,
        // and drawn AMONG the transparents in depth order, below: glass behind smoke is under it.
        const fluidVolumes = !this._host.thumbnailMode && scene.fluidVolumes.size > 0 && !this._view.preview
            && this._host.passEnabled['fluidVolumes'] !== false ? this._fluids.visibleVolumes(scene) : [];

        // The fog every transparent and particle drawn from here on is seen through: the fog passes above put
        // it over the opaque scene only (render/transparentFog.ts).
        this._buildTransparentFog({ sky: skyFog, froxels, underwater });

        // Transparent models: back-to-front, depth-tested against opaque, no depth writes. Thumbnails
        // are the exception — their coverage alpha comes from the scene depth, so they must write it.
        this.forwardDepthWrite = this._host.thumbnailMode;
        // Gaussian Splats among them, far to near with the glass and the smoke (render/splats.ts).
        const splats = this._host.passEnabled['splats'] !== false ? this._sys.splats.visibleNodes(scene) : [];
        // Volume Scans among them too (render/volumeScans.ts).
        const volumeScans = this._host.passEnabled['volumeScans'] !== false ? this._sys.volumeScans.visibleNodes(scene) : [];
        this._runTransparents(scene, this._host.passEnabled['transparent'] !== false ? transparentQueue : [], fluidVolumes, splats, volumeScans, this._visibleRibbons(scene));
        this.forwardDepthWrite = true;
        this.sceneBuffersLive = false;

        // Element Models' edges: their ghosts' outlines and the Flat with edges look, one pixel wide, over the
        // transparents (a ghost's faint fill is among them) and under the particles (render/elementEdges.ts).
        if (this._passes.beginPass('elementEdges')) this._sys.elementEdges.render(scene);

        // GPU particles: after the transparents (and so after TAA — they never enter history), depth
        // tested against the opaque scene, soft-faded against its depth snapshot. Alpha and cut-out
        // emitters here; the additive ones after the sprites, below.
        if (this._passes.beginPass('particles')) this._particlePasses.renderParticles(scene, 'nonAdditive');

        // Tiles + sprites, depth-sorted together (always transparent, forward). Scene content only —
        // Studio's icon billboards are filtered out and drawn in the overlay below.
        if (this._passes.beginPass('2d')) this._sprites.render2DPass(scene);

        // Additive emitters last: embers and sparks are light added on top, so drawn after a smoke sprite
        // they show through it where they are in front of it instead of being painted over.
        if (this._passes.beginPass('particles')) this._particlePasses.renderParticles(scene, 'additive');

        // Editor chrome, into the overlay buffer. Last of the scene render and first thing after the
        // post chain, which is the whole point: nothing between those two moments can see it.
        this._sys.overlays.renderEditorOverlay(scene, helperNodes, gizmoNodes);

        // Selection silhouette mask (consumed by the post-process outline pass): each selected node's whole subtree,
        // or the parts Studio selected, and the part under its pointer. Not in the camera preview card, which shows
        // the application's picture (FrameView.feed).
        if (this._view.feed) return;
        const selection = this._sys.overlays.selectionToDraw(scene);
        this._passes.scope('outlineMask');
        this._sys.overlays.renderSelectionMask(selection.primary, selection.others, selection.hover);
    }

    /** Whether a transparent node carries a material that reads the scene colour: Refraction, or a custom one. */
    private static _readsSceneColor(node: ModelNode): boolean {
        const materials = node.model?.materials ?? [];
        for (const m of materials) {
            if (refracts(m)) return true;
            if (m instanceof CustomMaterial && m.renderMode === 'forward' && /\b(u_sceneColor|cleoSceneColor|cleoScreenReflection)\b/.test(m.fragmentSource))
                return true;
        }
        return false;
    }

    /**
     * Copy the scene's depth (deferred blit + forward opaques) into `_targets.sceneDepth`, so fullscreen
     * passes can sample the complete opaque depth without a read/write feedback on `_targets.scene`, then
     * re-bind `_targets.scene` (restores the overlay pass's render target and viewport).
     */
    public copySceneDepth(): void {
        this._passes.copyDepth(this._targets.scene.depth, this._targets.sceneDepth.depth,
                               this._host.renderWidth, this._host.renderHeight);
    }

    /**
     * Copy the scene's colour for refraction, where the transparent plan says (render/transparentPlan.ts): just
     * before a draw that reads it. A copy rather than a read of `_targets.scene`: that is the target the
     * transparents draw INTO, and a pass cannot sample its own attachment. Never allocated unless something
     * visible actually reads it.
     */
    private _snapshotSceneColor(mips: boolean): void {
        if (this._host.thumbnailMode) return;
        const fbo = this._targets.refractionTarget(this._host.renderWidth, this._host.renderHeight);
        this._passes.copyColors([this._targets.scene.colors[0]], [fbo.colors[0]], this._host.renderWidth, this._host.renderHeight);
        // Frost and rough glass read it blurred, from its mips (chunks/materialExtrasTransparency.wgsl).
        if (mips) this._passes.generateMipsAfterRender(fbo.colors[0]);
    }

    public renderScene(scene: Scene): void {
        this._passes.setViewport(this._host.renderWidth, this._host.renderHeight);
        // The frame's clear, as a PASS of its own: the sky below deliberately LOADS, and a thumbnail
        // skips the sky entirely while still needing the buffer cleared.
        // Thumbnails clear to transparent black so only geometry ends up opaque.
        const scenePass = this._passes.beginFullscreenPass(
            this._targets.scene.renderTarget, 'sceneClear', true,
            this._host.thumbnailMode ? [0, 0, 0, 0] : undefined, true);
        this._passes.endFullscreenPass(scenePass);

        // Sky background, written with no depth: the sky renders at NDC z = w and interpolation error
        // would write some pixels a hair below 1.0, breaking the "depth == 1.0 means sky" contract
        // of the depth-reading passes (god rays, screen materials).
        if (!this._host.thumbnailMode) {
            const skyPass = this._passes.beginFullscreenPass(this._targets.scene.renderTarget, 'sky', false,
                                                      undefined, false);
            this._sky.renderSky(skyPass, scene, this._view.camera);
            this._passes.endFullscreenPass(skyPass);
        }

        const transparentDrawQueue: ModelNode[] = [];
        const opaqueDrawQueue: ModelNode[] = [];
        const selectedNodes: ModelNode[] = [];
        const gizmoNodes: ModelNode[] = [];
        const helperNodes: ModelNode[] = [];

        // First pass: sort every visible model into a queue, so the whole batch can go through one RHI
        // render pass. The queue is appended to in traversal order, which is the draw order.
        for (const node of scene.models) {
            // A shadow-only node (Node.shadowOnly) casts in the shadow passes and is seen by no camera.
            if (!node.visible || node.shadowOnly) continue;

            // Editor chrome first, and before the selection branch — the same split the deferred
            // pipeline makes in `renderForwardOverlay`. It leaves the scene here for the overlay
            // layer; the two queues differ only in depth state.
            if (isEditorOnlyNode(node)) {
                ((node as any).isGizmo ? gizmoNodes : helperNodes).push(node);
            }
            // On render layers this view does not draw: not in it, selected or not (Visibility.layerHidden).
            else if (this._visibility.layerHidden(node)) continue;
            // Check if this node is selected
            else if (this._host.selectedNodeIds.has(node.id)) {
                selectedNodes.push(node);
            } else if (!this._visibility.culled(node)) {
                // Add to transparent draw queue if transparent so that it is drawn last
                if (node.model.material.config.transparent === true)
                    transparentDrawQueue.push(node);
                else
                    opaqueDrawQueue.push(node);
            }
        }

        // The selected objects draw normally, right after the opaque ones and regardless of culling or
        // transparency (the outline itself is drawn by the mask pass below). Appended to the same queue
        // rather than run as a second pass, which is what they were: same order, one pass.
        // Only the regular opaques are sorted: the selected tail keeps its place after them.
        this._sortOpaque(opaqueDrawQueue, opaqueDrawQueue.length);
        for (const node of selectedNodes) if (node.visible && !node.shadowOnly) opaqueDrawQueue.push(node);

        this.forwardDepthWrite = true;
        this._runForwardQueue('forwardOpaque', opaqueDrawQueue);
        // Point clouds, unlit and depth-written like the opaques (no G-buffer here, so no eye-dome lighting).
        if (this._sys.pointClouds.hasPoints && this._passes.beginPass('pointClouds')) this._sys.pointClouds.forwardPass();
        // Maps' ground, unlit too.
        if (this._sys.mapTiles.hasTiles && this._passes.beginPass('mapTiles')) this._sys.mapTiles.forwardPass();

        // Snapshot the opaque depth for the post-processing passes (god rays, screen materials)
        // that sample it after this pipeline finishes.
        if (!this._host.thumbnailMode) this.copySceneDepth();

        // Decal emissive over that snapshot. The only decal output this pipeline has: with no G-buffer
        // there is nothing for a surface decal to write into.
        if (this._decals.emissiveDecals.length > 0 && this._passes.beginPass('decals.emissive')) this._decals.emissiveDecalPass();

        // Volumetric fog volumes over the opaque scene, before the temporal resolve (as the deferred path).
        const froxels = this._host.renderVolumetricFog(scene) ? this._host.frameFroxels() : null;

        // The temporal boundary — see the matching block in `renderForwardOverlay`. This pipeline has
        // no clouds, no fog and no grid, so the opaque snapshot above is the whole scene and the
        // transparents below are the first thing that must stay out of history.
        this._temporal.produceVelocity();
        this._temporal.taaResolvePass();
        this._projection.endJitterPhase();
        this._host.meterScene();

        // Depth writes stay ON here, unlike the deferred overlay's transparent queue: leaving
        // `forwardDepthWrite` alone is deliberate, not an omission. This pipeline has no height fog, water or
        // smoke volumes.
        this._buildTransparentFog({ sky: null, froxels, underwater: null });
        this._runTransparents(scene, transparentDrawQueue, [], this._host.passEnabled['splats'] !== false ? this._sys.splats.visibleNodes(scene) : [],
                              this._host.passEnabled['volumeScans'] !== false ? this._sys.volumeScans.visibleNodes(scene) : [], this._visibleRibbons(scene));
        this.sceneBuffersLive = false;

        // GPU particles, as in the deferred overlay.
        if (this._passes.beginPass('particles')) this._particlePasses.renderParticles(scene);

        // Tiles + sprites, depth-sorted together. A selected sprite draws in its own depth order — its
        // outline comes from the mask pass below.
        this._sprites.render2DPass(scene);

        // Editor chrome, into the overlay layer. This pipeline gains a grid it never had, for free:
        // `EditorOverlays._renderGrid` was only ever reached from the deferred path.
        this._sys.overlays.renderEditorOverlay(scene, helperNodes, gizmoNodes);

        // Selection silhouette mask (consumed by the post-process outline pass): each selected node's whole subtree,
        // or the parts Studio selected, and the part under its pointer. Not in the camera preview card (FrameView.feed).
        if (this._view.feed) return;
        const selection = this._sys.overlays.selectionToDraw(scene);
        this._sys.overlays.renderSelectionMask(selection.primary, selection.others, selection.hover);
    }

    /**
     * Bake the fog this frame's fog passes drew, for the transparents and particles drawn after them
     * (render/transparentFog.ts). None in a thumbnail or a capture, which draw no fog.
     */
    private _buildTransparentFog(fog: FrameFog): void {
        const transparentFog = this._sys.transparentFog;
        if (this._host.thumbnailMode || this._view.capturing) { transparentFog.reset(); return; }
        transparentFog.build(fog);
    }

    /** The Lines and Trails a 3D view draws among its transparents. */
    private _visibleRibbons(scene: Scene): readonly RibbonSceneNode[] {
        return this._host.passEnabled['ribbons'] !== false ? this._sys.ribbons.visibleNodes(scene) : [];
    }

    /** How far off a line or a trail sorts: its box's middle (squared). One drawn over everything goes last. */
    private static _ribbonDistance(eye: vec3, node: RibbonSceneNode): number {
        if (node.ribbonParts().some(p => p.onTop)) return -1;
        const b = node.getBoundingBox();
        const x = (b.min[0] + b.max[0]) / 2 - eye[0], y = (b.min[1] + b.max[1]) / 2 - eye[1], z = (b.min[2] + b.max[2]) / 2 - eye[2];
        return x * x + y * y + z * z;
    }

    /**
     * The transparent models and the smoke volumes among them, back to front, with the scene-colour copies the
     * refracting ones read (render/transparentPlan.ts). Each model fogs itself with this frame's fog
     * (render/transparentFog.ts). `queue` is sorted here; `volumes` come far to near (FluidVolumePasses.visibleVolumes).
     */
    private _runTransparents(scene: Scene, queue: ModelNode[], volumes: readonly FluidVolumeNode[],
                             splats: readonly SplatNode[] = [], volumeScans: readonly VolumeScanNode[] = [],
                             ribbons: readonly RibbonSceneNode[] = []): void {
        const camPos = this._view.camera.position;
        const depthKey = new Map<ModelNode, number>();
        // By the centre of what each one draws, as the opaque G-buffer sorts (GeometryPass), not by its origin: an
        // imported model's parts routinely share one origin far from their geometry (every part of a glTF scene
        // exported with its transforms applied sits at 0,0,0), and then sort in no particular order.
        for (const node of queue) depthKey.set(node, vec3.squaredDistance(camPos, node.getBoundingSphere().center));
        queue.sort((a, b) => depthKey.get(b)! - depthKey.get(a)!);
        const items: PlanItem[] = queue.map(node => {
            const materials = node.model?.materials ?? [];
            return {
                distance: depthKey.get(node)!,
                readsSceneColor: ForwardPass._readsSceneColor(node),
                blurs: materials.some(refractionBlurs),
                backFacesFirst: materials.some(drawsBackFacesFirst),
            };
        });
        // The smoke volumes and the splat captures are one list for the plan, far to near: each is drawn whole, between
        // the transparent models in front of it and behind it.
        const extras: { distance: number; volume?: FluidVolumeNode; splats?: SplatNode; volumeScan?: VolumeScanNode; ribbon?: RibbonSceneNode }[] = [
            ...volumes.map(v => ({ distance: vec3.squaredDistance(camPos, v.worldPosition), volume: v })),
            ...splats.map(s => ({ distance: vec3.squaredDistance(camPos, s.getBoundingSphere().center), splats: s })),
            ...volumeScans.map(s => ({ distance: vec3.squaredDistance(camPos, s.getBoundingSphere().center), volumeScan: s })),
            ...ribbons.map(r => ({ distance: ForwardPass._ribbonDistance(camPos, r), ribbon: r })),
        ];
        // Stable: two volumes at one distance keep the order FluidVolumePasses gave them.
        if (splats.length > 0 || volumeScans.length > 0 || ribbons.length > 0) extras.sort((a, b) => b.distance - a.distance);
        const volumeItems: PlanVolume[] = extras.map(e => ({ distance: e.distance }));
        const steps = planTransparentSteps(items, volumeItems, this._host.thumbnailMode ? 0 : MAX_SCENE_SNAPSHOTS);

        this.sceneBuffersLive = !this._host.thumbnailMode;
        // The transparent frame: the fog, the snapshots and the depth copy the transparency extras read.
        const frame = this._sys.transparentFog;
        const live = queue.length > 0;
        if (live) frame.setForPrograms(true, { snapshot: steps.some(s => s.kind === 'snapshot'), depth: !this._host.thumbnailMode });
        for (const step of steps) {
            if (step.kind === 'draw') {
                this._passes.scope('transparent');
                this._runForwardQueue('transparent', step.from === 0 && step.to === queue.length ? queue : queue.slice(step.from, step.to), step.faces);
            } else if (step.kind === 'fluids') {
                // Runs of one kind: smoke volumes batch together, splat captures draw in one pass.
                let run: number[] = [];
                const flush = () => {
                    if (run.length === 0) return;
                    if (extras[run[0]].volume) {
                        this._passes.scope('fluidVolumes');
                        this._fluids.renderFluidVolumes(scene, run.map(i => extras[i].volume!));
                    } else if (extras[run[0]].volumeScan) {
                        this._passes.scope('volumeScans');
                        this._sys.volumeScans.drawNodes(run.map(i => extras[i].volumeScan!));
                    } else if (extras[run[0]].ribbon) {
                        this._passes.scope('ribbons');
                        this._sys.ribbons.drawNodes(run.map(i => extras[i].ribbon!));
                    } else {
                        this._passes.scope('splats');
                        this._sys.splats.drawNodes(run.map(i => extras[i].splats!));
                    }
                    run = [];
                };
                for (const i of step.volumes) {
                    if (run.length > 0 && extraKind(extras[run[0]]) !== extraKind(extras[i])) flush();
                    run.push(i);
                }
                flush();
            } else {
                this._snapshotSceneColor(step.mips);
            }
        }
        // Off again: Studio's helpers and gizmos draw through the same programs after this, and must stay crisp.
        if (live) frame.setForPrograms(false);
    }

    /**
     * Draw a queue of forward models inside one RHI render pass. The pass loads and stores — it draws
     * INTO the scene buffer deferred lighting already filled, so a clear here erases the frame. Empty
     * queues open nothing. Terrain and custom materials still draw immediately inside this pass.
     */
    /** Order `queue[0 .. count)` by program, material and depth, when the host asks for it. */
    private _sortOpaque(queue: ModelNode[], count: number): void {
        if (!this._host.sortOpaque) return;
        const camera = this._view.camera;
        this._opaqueSort.sort(queue, count, camera.position, camera.far, sortShader);
    }

    private _runForwardQueue(label: string, queue: ModelNode[], faces: PlanFaces = 'both'): void {
        if (queue.length === 0) return;
        const pass = this._passes.beginFullscreenPass(this._targets.scene.renderTarget, label, false, undefined, false);
        this._modelDraw.prepareRows(queue);
        for (const node of queue) this.renderModel(node, pass, faces);
        this._passes.endFullscreenPass(pass);
    }

    /**
     * Draw one model with a forward-lit program. `pass` decides whether the draw goes through the RHI:
     * with one open, a program in {@link _FORWARD_PROGRAMS} and a plain material, it is recorded as a
     * pipeline + bind group; anything else stays immediate-mode. `frameStats.rhiDrawCalls` counts which.
     */
    /** Append and upload the per-object records of `nodes` before a pass draws them (see ModelDraw.prepareRows). */
    public prepareRows(nodes: Iterable<ModelNode>): void { this._modelDraw.prepareRows(nodes); }

    public renderModel(node: ModelNode, pass?: RenderPassEncoder, faces: PlanFaces = 'both'): void {
        // Screen-mode custom materials are fullscreen camera passes (their program is linked against
        // screen.vs); drawing a mesh with one would bind mismatched attributes. Skip with a warning.
        if (node.model.material.type.startsWith('customScreen:')) {
            if (!this._warnedScreenMaterialMeshes.has(node.id)) {
                this._warnedScreenMaterialMeshes.add(node.id);
                Logger.warn(`Model '${node.name}' uses a screen-space custom material; assign it to a camera's Screen-Space Materials list instead. The mesh is skipped.`);
            }
            return;
        }
        // A DEFERRED custom material cannot draw here: its prelude writes three G-buffer outputs and
        // this path draws into the one-attachment scene buffer. Reached from the forward pipeline,
        // which has no geometry pass, and from the light-probe capture. Skipped, with one warning.
        if (node.model.material.type.startsWith('customGeom:')) {
            if (!this._warnedScreenMaterialMeshes.has(node.id)) {
                this._warnedScreenMaterialMeshes.add(node.id);
                Logger.warn(`Model '${node.name}' uses a DEFERRED custom material, which writes a ` +
                            `G-buffer and cannot be drawn by a forward pass (forward pipeline, or a ` +
                            `light-probe capture). The mesh is skipped; give it a forward custom ` +
                            `material to draw it here.`);
            }
            return;
        }
        if (!node.initialized)
            node.initializeModel();

        // Check if this is an animated model
        const isAnimatedModel = node.model instanceof AnimatedModel;
        
        // Use appropriate shader based on model type and material. Terrain is deferred-only in the main
        // pipeline; in this forward path (light-probe capture) it uses the forward-lit terrain variant.
        const shaderType = forwardShaderType(node);

        // Decided BEFORE the program is bound, because the pipeline binds it: on the RHI path
        // `pipeline.apply()` is what calls into ShaderManager, and binding here as well would just be
        // the same call twice.
        const reflection = FORWARD_PROGRAMS[shaderType];
        // A custom material has no entry in the static table — its program is compiled at runtime —
        // but it does have a bind-group layout, derived from the same interface its prelude is
        // generated from. So it qualifies too, and builds its own pipeline in the callback below.
        if (!pass || (!reflection && !shaderType.startsWith('custom:'))) return;
        let envCube: Texture | null = null;
        // The program is bound here on BOTH paths: every setUniform below writes into whatever program is
        // current, and letting the pipeline do it would send the per-draw uniforms to the previous draw's.
        this._modelDraw.beginModel(node, shaderType);

        this._shaderManager.setUniform('u_viewPos', this._view.camera.position);

        // Per-draw light-probe selection: the probe containing THIS mesh supplies the env reflection
        // cube (unit 7). Always re-set — a previous draw may have bound a different cube.
        // Skipped during probe capture, to avoid feedback.
        if (!this._view.capturing && this._view.scene &&
            (ENV_REFLECTING.has(shaderType) || shaderType.startsWith('custom:'))) {
            // Reflections are all the forward path takes from a probe; its lighting is the sky and ambient.
            // Without a probe or an environment map, the sky light's prefiltered sky — linear, like a probe's.
            const probe = this._view.scene.probeForPoint(node.worldPosition, true);
            const probeCube = probe ? probe.envMap : null;
            const linearCube = probeCube ?? (this._view.scene.environmentMap ? null : this._sky.skyReflectionCube);
            const cube = linearCube ?? this._view.scene.environmentMap;
            this._shaderManager.setUniform('u_useEnvMap', cube ? true : false);
            this._shaderManager.setUniform('u_envMapLinear', linearCube ? true : false);
            // A group 0 entry: the material's bind group carries it.
            envCube = cube ?? null;
        }

        // Per-draw light probe LIGHTING, at the centre of the object's bounds: the probes that hold that
        // point, blended as the deferred pass blends them per pixel, in their share of the ambient and sky
        // light. Zero share during a capture, which is never lit by probes (LightingPasses.lightingProbes).
        // Custom materials and the forward terrain do not take it: the one has no slot for it, the other is
        // one draw across the whole landscape.
        if (this._view.scene && PROBE_LIT_FORWARD.has(shaderType)) {
            const box = node.getBoundingBox();
            const centre = vec3.set(this._probeCentre, (box.min[0] + box.max[0]) * 0.5,
                                    (box.min[1] + box.max[1]) * 0.5, (box.min[2] + box.max[2]) * 0.5);
            const share = this._lighting.probeLightingAt(this._view.scene, centre, this._probeSH);
            this._shaderManager.setUniform('u_probeShare', share);
            if (share > 0) this._shaderManager.setUniform('u_probeSH', this._probeSH);
        }

        frameStats.objects++;

        // Submeshes share this node's transparency state: they are constrained to agree on `transparent`
        // precisely so a merged model cannot need to be in the opaque and the transparent pass at once.
        const materialConfig = node.model.material.config;

        // Inform shaders about transparency state (only used by PBR shaders)
        this._shaderManager.setUniform('u_isTransparent', materialConfig.transparent);

        // Set material uniforms + bind textures, once per submesh. Depth writes follow the caller's
        // state (opaque or transparent queue), not the material's.
        const state = this._drawState;
        state.depthStencil = this.forwardDepthWrite ? DEPTH_WRITE : DEPTH_TEST;
        state.blend = materialConfig.transparent === true ? DEFAULT_BLEND : undefined;
        state.envCube = envCube;
        // Back faces first (graphics/materialExtras.ts): a closed transparent mesh's far side, then its near
        // side over it. `faces` is one half alone when the transparent plan puts a scene copy between them.
        const backFirst = materialConfig.transparent === true && node.model.materials.some(drawsBackFacesFirst);
        if (backFirst && faces !== 'front') {
            state.faces = 'back';
            this._modelDraw.drawMaterials(pass, node, shaderType, reflection, isAnimatedModel, state);
        }
        if (!backFirst || faces !== 'back') {
            state.faces = backFirst ? 'front' : 'both';
            this._modelDraw.drawMaterials(pass, node, shaderType, reflection, isAnimatedModel, state);
        }
        state.faces = 'both';
        state.envCube = null;
    }

}
