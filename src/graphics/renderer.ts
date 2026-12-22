import { mat4, vec3 } from 'gl-matrix';
import { engineEventBus } from '../core/eventBus';
import { ShaderManager } from './systems/shaderManager';
import { Camera } from '../core/camera';
import { Scene } from '../core/scene/scene';
import { LightNode } from '../core/scene/nodes/lightNode';
import type { LightProbeNode } from '../core/scene/nodes/lightProbeNode';
import type { SkyboxNode } from '../core/scene/nodes/skyboxNode';
import type { Node } from '../core/scene/nodes/node';
import type { CameraNode } from '../core/scene/nodes/cameraNode';
import { type ExposureCurveKey, REFERENCE_ILLUMINANCE } from './lighting';
import { lightFlickerClock } from './lightFlicker';
import { Mesh } from './mesh';
import type { ShaderProgram, ShaderProgramDescriptor } from './rhi/shaderProgram';
import { Framebuffer } from './framebuffer';
import { createGBuffer } from './render/gBufferLayout';
import { LayeredDepthFramebuffer } from './layeredDepthFramebuffer';
import { RenderGraphBuilder } from './renderGraph/graph';
import type { CompiledGraph, ResourceId } from './renderGraph/graph';
import { FramebufferPool } from './renderGraph/pool';
import { materialIndexOf, resolvePostChain, splitPostChain, type PostChainEntry } from './renderGraph/chain';
import type { ResourceDesc } from './renderGraph/resources';
import { MAX_CASCADES, MAX_POINT_SHADOWS, SHADOW_BIAS_VERSION, migrateShadowBiases } from './shadowMath';


import { Texture } from './texture';
import { CustomMaterial } from './material';
import type { Material } from './material';
import { ensureCustomShader, customShaderReady, pendingCustomCompiles } from './systems/customShaders';
import { shaderActivity } from './shaderActivity';
import { awaitShaders, type SweepFrames, type ShaderWaitResult } from './render/shaderSweep';
import { TexturePacker } from './systems/texturePacker';
import { Logger } from '../core/logger';
import { frameStats, resetFrameStats } from './renderStats';
import { shaderStats } from './shaderStats';
import { parseRecipes, resetShaderOptimizerFrame } from './shaderOptimizer';
import type { PipelineRecipe } from './shaderOptimizer';
import { OcclusionBuffer } from './occlusion/occlusionBuffer';
import type { OcclusionVolumeNode } from '../core/scene/nodes/occlusionVolumeNode';
import { EXTRA_LOGICAL_NAMES, FILTER_DEPENDENT, physicalFor, type ShadowFilter } from './programVariants';
import { EffectPrefetch } from './render/effectPrefetch';
import { formatShaderReport, type ShaderReportBuild } from './render/shaderReport';
import { effectsShippedIn, SWITCHABLE_EFFECTS, type SwitchableEffect } from './render/switchableEffects';
import { gpuProfiler, initializeGpuProfiler, releaseGpuProfiler, RENDER_PASSES, RenderPass } from './gpuProfiler';
import { cpuProfiler } from './cpuProfiler';
import { TERRAIN_LAYER_TEXTURE_SIZES, DEFAULT_TERRAIN_LAYER_TEXTURE_SIZE } from '../terrain/terrainLayerSizes';

import { ScreenProgram } from './render/programs';
import { createFrameView, type FrameView } from './render/frameView';
import { resolveSkySun, resolveViewSun } from './render/viewSun';
import type { NodeQualityOverride } from './render/nodeQuality';
import { FrameTargets } from './render/frameTargets';
import { PassEncoder } from './render/passEncoder';
import { PipelineCache, type PipelineReflection } from './render/pipelineCache';
import { BindGroupCache } from './render/bindGroups';
import { FullscreenPasses } from './render/fullscreenPasses';
import { MaterialBinder } from './render/materialBinder';
import { ViewProjection } from './render/viewProjection';
import { QUALITY_TIERS, FXAA_SEARCH_STEPS, clampFinite } from './render/settingsTypes';
import type { DebugView, OcclusionMode, QualityPreset, ToneMapper, RenderSettings, TaaHistoryFilter, FxaaQuality, SkeletonOverlay, Pipeline2D, ReferenceBackdrop } from './render/settingsTypes';
import { TemporalPasses } from './render/temporal';
import { AutoExposure, ExposureViewState } from './render/autoExposure';
import { cameraPreviewShadowSphere, cameraPreviewSize2D, cameraPreviewTargetSize, type CameraPreviewSpec } from './render/cameraPreview';
import { CameraOutputs } from './render/cameraOutputs';
import { WideView } from './render/wideView';
import { PostEffects, type PostStage } from './render/postEffects';
import type { VolumetricCloudPasses } from './render/clouds';
import type { DecalPasses } from './render/decals';
import { createNullClouds, createNullDecals, createNullFluids, createNullFog, createNullFoliage, createNullGi, createNullParticles, createNullWater, createNullPointClouds, createNullSplats, RENDER_FACTORY } from './render/featureSubsystems';
import type { PointCloudPasses } from './render/pointClouds';
import type { SplatPasses } from './render/splats';
import type { VolumeScanPasses } from './render/volumeScans';
import type { MapTilesPasses } from './render/mapTiles';
import { createNullVolumeScans, createNullMapTiles, createNullElementEdges, createNullRibbons } from './render/featureSubsystems';
import type { ElementEdgePasses } from './render/elementEdges';
import type { RibbonPasses } from './render/ribbons';
import type { CloudSubsystem, DecalSubsystem, FluidSubsystem, FogSubsystem, FoliageSubsystem, GiSubsystem, ParticleSubsystem } from './render/featureSubsystems';
import { featureFactory } from '../core/features/registry';
import type { FluidVolumePasses } from './render/fluids';
import type { WaterPasses } from './render/water';
import type { ParticlePasses } from './render/particlePasses';
import { Sprite2DPasses } from './render/sprites2d';
import type { FoliagePasses } from './render/foliage';
import { WindClock } from './render/windClock';
import { ShadowPasses } from './render/shadows';
import { tintResolutionOf } from './render/translucentShadows';
import { Visibility } from './render/visibility';
import { SsilPasses } from './render/ssil';
import { SsrPasses } from './render/ssr';
import { SubsurfacePasses } from './render/subsurface';
import { clampSubsurfaceSamples } from './subsurface';
import { SceneRadianceCopy } from './render/sceneRadiance';
import { ssrStepCount } from './ssrSettings';
import { LightingPasses } from './render/lighting';
import type { VolumetricFogPasses } from './render/volumetricFog';
import { TransparentFogPasses } from './render/transparentFog';
import { WeatherPasses } from './render/weather';
import { snowForLandscape } from './render/weatherPack';
import type { VolumetricFogNode } from '../core/scene/nodes/volumetricFogNode';
import type { WeatherNode } from '../core/scene/nodes/weatherNode';
import { SkyPasses } from './render/sky';
import { ModelDraw } from './render/modelDraw';
import { ObjectTable } from './objectTable';
import { MorphPasses } from './render/morphs';
import { WrinkleMaps } from './systems/wrinkleMaps';
import { GeometryPass } from './render/geometryPass';
import { ForwardPass } from './render/forwardPass';
import { Frame2DPasses } from './render/frame2d';
import { EditorOverlays, gridHoverOf, gridShapeOf, type SelectedPart } from './render/editorOverlays';
import { DebugViews } from './render/debugViews';
import { Capture } from './render/capture';
import { MovieCapture } from './render/movieCapture';
import { TextureManager } from './systems/textureManager';
import { measureTextureDemand } from './render/textureDemand';
import type { GiSystem } from './render/gi/giSystem';
import { GI_TIERS, clampGiFillDrawsPerFrame, clampGiRaysPerFrame, clampGiResolutionScale } from './render/gi/giSettings';
import { RenderStats } from './render/stats';
import type { RenderSubsystems } from './render/subsystems';
import { ProgramRegistry } from './render/programRegistry';
import { renderNow, renderClockOverridden } from './render/renderClock';
import { anyPaneCulling, isSplitLayout, mainPaneOf, paneRects, paneViewport, type PaneCulling, type PaneRect, type ViewLayout } from './render/viewLayout';
import type { RenderPassEncoder } from './rhi/device';
export { QUALITY_TIERS, RENDER_2D_DEFAULTS, RENDER_3D_DEFAULTS } from './render/settingsTypes';
export type { DebugView, OcclusionMode, QualityPreset, ToneMapper, RenderSettings, QualityTier, TaaHistoryFilter, FxaaQuality, SkeletonOverlay, Pipeline2D, ReferenceBackdrop } from './render/settingsTypes';
import { describeCapabilities } from './rhi/device';
import type { BackendKind, DeviceCapabilities, Device } from './rhi/device';
import { createDevice } from './rhi/createDevice';
// Imported unconditionally: it pulls in no naga or wasm, and a dynamic import would make acquisition
// failure and chunk-load failure the same observable event.
import { device } from './rhi/deviceHandle';
import { RenderDeviceOwner } from './renderDeviceOwner';
import { collectFoliageLayers } from './render/foliageLayers';
import type { FoliageLayer } from '../terrain/foliage';
import { isCamera2D } from "../core/scene/nodes/nodeType";

/** What {@link Renderer.prepareShaders} waited for. */
export interface ShaderPreparation {
    /** Builds that finished while it waited: pipelines built off the main thread, programs compiled in the background. */
    readonly built: number;
    /** Still building when it stopped early (its time limit, or the signal). 0 when everything is in. */
    readonly remaining: number;
    /** Frames it drew the scene in, culled by nothing. 0 when none could be drawn (a hidden viewport). */
    readonly frames: number;
    /** Whether it stopped at its time limit rather than with everything built. */
    readonly timedOut: boolean;
    readonly seconds: number;
    /** Copies of what the scene can spawn that were drawn with it ({@link PrepareShadersOptions.warmup}). */
    readonly spawnables: number;
}

/**
 * Drawn with the scene while its shaders are prepared, then taken away: copies of what it can spawn
 * (core/scene/spawnWarmup.ts), mounted by the caller. Stepped before each sweep frame.
 */
export interface SweepWarmup {
    readonly count: number;
    beforeFrame(dt: number): void;
}

/** Options of {@link Renderer.prepareShaders}. */
export interface PrepareShadersOptions {
    /** Builds finished of builds started so far, a warm-up of recorded recipes included. Both grow. */
    onProgress?: (done: number, total: number) => void;
    /** Stop waiting (the project closing). Resolves with what was still building. */
    signal?: AbortSignal;
    /** Stop waiting after this long, in ms (default 5 minutes): a driver that never answers must not hold a load. */
    timeoutMs?: number;
    /** What the scene can spawn, mounted in it for the sweep (spawnWarmup.ts's mountSpawnWarmup). */
    warmup?: SweepWarmup;
    /**
     * The switchable effects the project can turn on in play (render/switchableEffects.ts: those its scripts
     * name), prepared whatever their settings, with those on now. Absent: a published application prepares what its
     * program list ships, anything else every switchable effect.
     */
    switchable?: ReadonlySet<SwitchableEffect>;
}

/** A shader sweep in progress (Renderer.prepareShaders): the scene its frames draw, and how many it still wants. */
interface ShaderSweep extends SweepFrames {
    readonly scene: Scene;
    readonly warmup?: SweepWarmup;
    /**
     * Every frame drawn while it waits, sweep or not: when the last began, and the gaps over 100 ms between
     * them, summed and the longest. On WebGPU a pipeline built at once freezes the window after its call
     * returns, so these are what show it.
     */
    lastFrameAt: number;
    stalledMs: number;
    longestStallMs: number;
    /** The switchable effects its frames run whatever their settings; null for every one. */
    readonly forced: ReadonlySet<SwitchableEffect> | null;
}

/** A frame began at `t` while `sweep` waits: a gap over 100 ms since the last one counts as held up. */
function noteSweepFrame(sweep: ShaderSweep, t: number): void {
    if (sweep.lastFrameAt > 0) {
        const gap = t - sweep.lastFrameAt;
        if (gap > 100) {
            sweep.stalledMs += gap;
            sweep.longestStallMs = Math.max(sweep.longestStallMs, gap);
        }
    }
    sweep.lastFrameAt = t;
}

/** Every custom material `scene` can draw with: on its models, its landscapes, and every 3D camera's screen materials. */
function customMaterialsOf(scene: Scene): CustomMaterial[] {
    const found = new Set<CustomMaterial>();
    for (const node of scene.modelsExceptTerrain)
        for (const mat of node.model.materials) if (mat instanceof CustomMaterial) found.add(mat);
    for (const landscape of scene.landscapes) {
        const mat = landscape.terrain.material;
        if (mat instanceof CustomMaterial) found.add(mat);
    }
    // Every camera's, not the active one's: the application camera's effects are what Play looks through first.
    for (const camera of scene.cameras)
        for (const mat of camera.screenMaterials)
            if (mat instanceof CustomMaterial && mat.renderMode === 'screen') found.add(mat);
    return [...found];
}

interface RendererConfig {
    clearColor?: number[];
    shadowMapResolution?: number;
    bloom?: boolean;
    /** Use the deferred shading pipeline for opaque geometry (default true). */
    deferred?: boolean;
    /** Max distance covered by the directional cascaded shadow maps (default 100). */
    shadowDistance?: number;
    /** Number of shadow cascades, 1..4 (default 3). */
    shadowCascades?: number;
    /** Screen-space ambient occlusion (deferred path only, default true). */
    ssao?: boolean;
    /**
     * Which graphics API to ask for. A REQUEST: `initialize` resolves it and may fall back to WebGL2,
     * recording why in {@link backendFallbackReason}. Only read at device acquisition.
     */
    backend?: BackendKind;
    /** Programs to build at boot (a published application's list). Absent: every program. */
    programs?: readonly string[];
    /** Use build-time program variants (implied by `programs`). See programVariants.ts. */
    shaderVariants?: boolean;
    /**
     * Build only the core and editor programs at boot; a project's own are built by `ensurePrograms`, the rest
     * on first use. Studio's. Ignored with `programs`. See ProgramRegistry.lazy.
     */
    lazyPrograms?: boolean;
    /**
     * Pipeline recipes to build ahead of use, recorded in Studio and shipped by publish
     * (`config.graphics.pipelines`). See shaderOptimizer/pipelineRecipes.ts. WebGPU only.
     */
    pipelines?: readonly unknown[];
}


export class Renderer {
    private _config: RendererConfig;
    private _canvas: HTMLCanvasElement;
    private readonly _deviceOwner = new RenderDeviceOwner(() => this._releaseDeviceResources());
    private _backendFallbackReason: string | null = null;
    // Definite-assignment: written by initialize(), which every host awaits before using the renderer.
    private _capabilities!: DeviceCapabilities;
    // Definite-assignment: set by the `viewport` setter during engine initialization, before any render.
    private _viewport!: HTMLElement;

    /**
     * This frame's view: camera, frame index, capture flags, the matrices every pass reads. One object,
     * shared by reference with the subsystems split out of this class (render/frameView.ts), so a
     * capture that swaps the camera is seen by all of them at once.
     */
    private readonly _view: FrameView = createFrameView();
    /** The effects clock (`windTime`) and the frame's wind field (render/windClock.ts). */
    private readonly _wind = new WindClock(this._view);
    /** The frame's shared render targets (render/frameTargets.ts), held by reference like `_view`. */
    private readonly _targets = new FrameTargets();
    /** Pass and encoder plumbing (render/passEncoder.ts): opens and closes passes, owns the frame encoder. */
    private readonly _passes: PassEncoder;
    /** Render pipelines and shader modules, built once per state (render/pipelineCache.ts). */
    private readonly _pipelines: PipelineCache;
    /** Bind groups over textures and materials, cached by what they bind (render/bindGroups.ts). */
    private readonly _bindGroups: BindGroupCache;
    /** The common body of a fullscreen pass: pipeline plus group-0 textures (render/fullscreenPasses.ts). */
    private readonly _fullscreen: FullscreenPasses;
    /** Material uniforms, the despawn dissolve and the camera hole, per draw (render/materialBinder.ts). */
    private readonly _materials: MaterialBinder;
    /** Clip-space Z, the TAA jitter, the coplanar depth nudge and the uv flips (render/viewProjection.ts). */
    private readonly _projection: ViewProjection;
    /** TAA, the velocity buffer, per-object motion and motion blur (render/temporal.ts). */
    private readonly _temporal: TemporalPasses;
    /** The authored exposure, the metering pass and its adaptation, exposure volumes (render/autoExposure.ts). */
    private readonly _autoExposure: AutoExposure;
    /** The post chain's effect passes and the display transform: bloom, DOF, lens, grading, present (render/postEffects.ts). */
    private readonly _post: PostEffects;
    /** Volumetric clouds: noise bake, raymarch, temporal reconstruction and composite (render/clouds.ts). */
    private readonly _clouds: CloudSubsystem;
    /** Decal volumes: collection, the landscape receiver depth, DBuffer, emissive and overlay passes (render/decals.ts). */
    private readonly _decals: DecalSubsystem;
    /** Smoke-and-fire volumes: the raymarch, its temporal history and the composite (render/fluids.ts). */
    private readonly _fluids: FluidSubsystem;
    /** GPU particle simulation, sorting and drawing, and the per-frame data they are handed (render/particlePasses.ts). */
    private readonly _particlePasses: ParticleSubsystem;
    /** Froxel volumetric fog for VolumetricFogNode volumes (render/volumetricFog.ts). */
    private readonly _fog: FogSubsystem;
    /** The fog the transparents and particles are seen through (render/transparentFog.ts). */
    private readonly _transparentFog: TransparentFogPasses;
    private readonly _weather: WeatherPasses;
    /** Sprites, tilemap chunks and the Y-sorted 2D pass (render/sprites2d.ts). */
    private readonly _sprites: Sprite2DPasses;
    /** Landscape foliage: upload, culling (CPU and GPU), wind, impostors, shadows and the colour pass (render/foliage.ts). */
    private readonly _foliage: FoliageSubsystem;
    /** Shadow maps: casters, cascades and the far cascade, spot and point shadows, their uniforms (render/shadows.ts). */
    private readonly _shadows: ShadowPasses;
    /** What the view can see: frustum, CPU occluders and GPU occlusion queries, terrain and model LOD (render/visibility.ts). */
    private readonly _visibility: Visibility;
    /** Screen-space indirect light and ambient occlusion: trace, temporal accumulation, blur, radiance copy (render/ssil.ts). */
    private readonly _ssil: SsilPasses;
    /** Screen-space reflections: trace, ray-sharing resolve, temporal accumulation (render/ssr.ts). */
    private readonly _ssr: SsrPasses;
    /** The Subsurface extra's screen-space scattering: its source, blur and composite (render/subsurface.ts). */
    private readonly _subsurface: SubsurfacePasses;
    /** Last frame's lit opaque image, which SSIL bounces and SSR reflects (render/sceneRadiance.ts). */
    private readonly _radiance: SceneRadianceCopy;
    /** The frame's lights: key light, clustered light grid, cloud grade, forward uploads, deferred lighting (render/lighting.ts). */
    private readonly _lighting: LightingPasses;
    /** The sky: IBL baking, light probes, the sky light's SH, atmosphere and cloud-sky bakes, sky draw and fog (render/sky.ts). */
    private readonly _sky: SkyPasses;
    /** What every model draw shares: submesh ranges, the skinning palette, cull mapping, object ids (render/modelDraw.ts). */
    private readonly _modelDraw: ModelDraw;
    /** The per-object table (graphics/objectTable.ts). Allocates its texture on first use. */
    private readonly _objects = new ObjectTable();
    /** Morphs: each frame's weights summed into the meshes' morph result buffers, before anything draws (render/morphs.ts). */
    private readonly _morphs = new MorphPasses();
    private readonly _wrinkles = new WrinkleMaps();
    /** The deferred geometry pass: G-buffer membership, the opaque draw sort, instanced groups (render/geometryPass.ts). */
    private readonly _geometry: GeometryPass;
    /** Forward drawing: the deferred overlay, the forward pipeline's scene, queues and the per-model draw (render/forwardPass.ts). */
    private readonly _forward: ForwardPass;
    /**
     * @experimental Draw the forward pipeline's opaque models, and the deferred pipeline's forward-lit opaques,
     * grouped by program and material and near to far, as the geometry pass already orders the G-buffer. Off
     * until measurements on WebGL2 and WebGPU show a repeatable gain (docs/design/engine-architecture-plan.md,
     * forward draw experiment). Selected models still draw after the regular opaques.
     */
    public forwardOpaqueSort = false;

    /**
     * @experimental Draw the geometry pass's instance groups (singletons too) nearest group first, instead of in
     * the order they were first seen. Groups stay whole. Off until measured, like {@link forwardOpaqueSort}.
     */
    public get instanceGroupDepthSort(): boolean { return this._geometry.sortGroupsByDepth; }
    public set instanceGroupDepthSort(on: boolean) { this._geometry.sortGroupsByDepth = on; }
    /** The flat 2D frame's scene half: background, the sorted 2D pass, editor chrome (render/frame2d.ts). */
    private readonly _frame2D: Frame2DPasses;
    /** How a 2D scene is drawn (RenderSettings.pipeline2D). */
    private _pipeline2D: Pipeline2D = 'flat';
    /** The 2D ambient, as authored (RenderSettings.ambient2D). */
    private _ambient2D: [number, number, number] = [1, 1, 1];
    /** Editor chrome: the overlay layer, grid, helpers, gizmos, skeleton overlay and selection mask (render/editorOverlays.ts). */
    private readonly _overlays: EditorOverlays;
    /** The debug channels: G-buffer, lighting and shadow views, overdraw heat map, validity overlay (render/debugViews.ts). */
    private readonly _debugViews: DebugViews;
    /** Captures: offscreen screenshots and thumbnails, light-probe capture and IBL bake, probe previews (render/capture.ts). */
    private readonly _capture: Capture;
    /** A movie render's frames: the movie's size, its own target, the samples averaged (render/movieCapture.ts). */
    private readonly _movie: MovieCapture;
    /** Bumped by every temporal invalidation (a camera cut among them); see {@link cutEpoch}. */
    private _cutEpoch = 0;
    /** What {@link beginMovie} changed, put back by {@link endMovie}. */
    private _movieRestore: { readInterval: number; admit: number; blocking: boolean } | null = null;
    /** GI Volumes: their capture, relight and per-pixel apply (render/gi/giSystem.ts). */
    private readonly _gi: GiSubsystem & { dispose?(): void };
    /** Frame statistics for the performance HUD, the GPU memory estimate and the opt-in GL error check (render/stats.ts). */
    private readonly _stats: RenderStats;
    /** The subsystems, for the ones that reach each other while drawing (render/subsystems.ts). Filled at the end of the constructor. */
    private readonly _subsystems = {} as { -readonly [K in keyof RenderSubsystems]: RenderSubsystems[K] };
    /** Shader programs: the boot build, variants, on-demand builds with stand-ins, filter swaps (render/programRegistry.ts). */
    private readonly _programs: ProgramRegistry;

    /**
     * Whether the post-process chain runs at all for this host.
     *
     * OFF for a preview surface — a material sphere, a model or template tab, an animation preview —
     * which renders the ASSET rather than the project's look. Bloom, depth of field, a vignette or a
     * grain the scene happens to be authored with are all reasons a material would not look like
     * itself, and someone judging a roughness value against a bloomed, defocused sphere is judging the
     * wrong thing. It is the same argument `Capture.presentThumbnail` already makes for asset thumbnails.
     *
     * Antialiasing is deliberately NOT part of this: TAA resolves inside the scene render rather than
     * in the chain, so it keeps running and a preview stays free of crawling edges.
     *
     * A host property, like `_autoExposure.exposureMeteringAllowed` and `debugView` — never a `RenderSettings`
     * field. It is a way of LOOKING at a scene, not part of one, so it must not ride through save,
     * publish or the standalone player, where every viewport is the scene.
     */
    private _postProcessingAllowed: boolean = true;
    private _selectedNodeId: string | null = null;
    /** Every node Studio has selected, the primary (`_selectedNodeId`) among them: all are outlined and kept from culling. */
    private _selectedNodeIds: ReadonlySet<string> = new Set();
    /** The selection as parts (setSelectedParts), or null when it is plain nodes. */
    private _selectedParts: { parts: readonly SelectedPart[]; primary: SelectedPart | null } | null = null;
    /** The part under Studio's pointer (setHoveredPart). */
    private _hoveredPart: SelectedPart | null = null;

    // Per-pass kill switches for the profiler's A/B bisection, for when GPU timer queries are
    // unavailable. Editor tooling only; a published build never flips these.
    private _passEnabled: Record<RenderPass, boolean> =
        Object.fromEntries(RENDER_PASSES.map(p => [p, true])) as Record<RenderPass, boolean>;

    // Storage for the post chain's intermediate buffers. Which physical framebuffer backs which stage
    // is decided per frame by `_buildPostGraph`, and a stage that is switched off never asks for one —
    // which is what replaced the pair of permanently-resident compose buffers this used to index into.
    private readonly _postPool = new FramebufferPool();

    // Internal render resolution as a fraction of the canvas. Every screen-space buffer is allocated
    // at `canvas * renderScale` while the canvas stays native, so the present upscales.
    private _renderScale: number = 1.0;

    // ---------------------------------------------------------------------------------------------
    // Volumetric cloud noise volumes + temporal reprojection state
    // ---------------------------------------------------------------------------------------------

    /** cos of the largest view-direction change treated as motion rather than a cut (~60 degrees). */
    private static readonly TEMPORAL_CUT_COS_ANGLE = 0.5;
    /** Fraction of the distance-to-cloud-layer a camera may move in one frame before it counts as a cut. */
    private static readonly TEMPORAL_CUT_MOVE_FRACTION = 0.5;
    /** The camera the temporal history belongs to; a different one is a cut by definition. */
    private _lastTemporalCamera: Camera | null = null;
    private _prevTemporalCamPos: vec3 = vec3.create();
    private _prevTemporalCamFwd: vec3 = vec3.create();

    /** `_projection.jitterMatrix * camera.projectionMatrix` — the projection SSAO reconstructs against. */
    private readonly _jitteredCameraProj: mat4 = mat4.create();
    /** The view-projection actually rasterized this frame. `_view.invViewProj` is inverted from this. */
    private readonly _jitteredViewProj: mat4 = mat4.create();

    /** Active quality tier; 'custom' once any individual knob has been changed by hand. */
    private _quality: QualityPreset = 'high';

    private _shaderManager: ShaderManager;

    // Deferred pipeline state
    private _deferred: boolean;

    private _terrainLayerTextureSize: number = DEFAULT_TERRAIN_LAYER_TEXTURE_SIZE;
    /** Scratch for the foliage layers `_ensurePackedTextures` syncs (render/foliageLayers.ts). */
    private readonly _foliageLayerScratch: FoliageLayer[] = [];

    constructor(config: RendererConfig) {
        this._config = config;
        this._deferred = config.deferred !== false; // default: deferred on
        // The canvas ELEMENT exists from construction, deliberately: Studio re-parents it on every
        // mode switch and InputSystem binds its listeners to it, both of which can happen before a
        // device has been acquired. Only the context is deferred — see initialize().
        this._canvas = document.createElement('canvas');

        // Create material system
        this._shaderManager = ShaderManager.Instance;

        // Hosts read and call members that still live here, through this alias (getters cannot be arrows).
        const renderer = this;
        this._passes = new PassEncoder({
            clearColor: () => this.clearColor,
            passEnabled: name => this._passEnabled[name],
        });
        this._programs = new ProgramRegistry({
            get capabilities() { return renderer._capabilities; },
            get deviceReady() { return renderer.deviceReady; },
            get device() { return renderer.device; },
        }, config.programs, !!config.shaderVariants, this._subsystems, !!config.lazyPrograms);
        this._pipelines = new PipelineCache(this._programs, this._view, this._passes, parseRecipes(config.pipelines));
        this._bindGroups = new BindGroupCache({
            // The frame's cascades, or a light-probe capture's own map while one is being baked.
            shadowCascades: () => this._shadows.cascadeTexture,
            // The camera's spot and point atlases, or a light-probe capture's own while it reads them.
            spotShadows: () => this._shadows.spotShadowTexture,
            pointShadows: () => this._shadows.pointShadowTexture,
            lightGrid: () => this._lighting.activeLightGrid.texture,
            weatherShelter: () => this._shadows.shelterFBO.texture,
            bakedOcclusion: () => this._gi.occlusionTexture,
            bakedLighting: () => this._gi.bakedLightingTexture,
            occluders2D: () => this._lighting.occluders2D.texture,
            fogVolume: () => this._transparentFog.texture,
            // Translucent Shadow's tint atlas (render/translucentShadows.ts), or its 1x1 white stand-in.
            shadowTint: () => this._shadows.tint.bindable(),
        }, this._targets);
        this._fullscreen = new FullscreenPasses(this._pipelines, this._bindGroups);
        this._materials = new MaterialBinder({
            specularAa: () => this._modelDraw.specularAaEnabled,
            renderWidth: () => this._renderWidth,
            renderHeight: () => this._renderHeight,
            sceneBuffersLive: () => this._forward.sceneBuffersLive,
            thumbnailMode: () => this._thumbnailMode,
            ssrForward: () => this._ssrForwardParams(),
        }, this._view, this._targets, this._bindGroups);
        this._projection = new ViewProjection({
            renderWidth: () => this._renderWidth,
            renderHeight: () => this._renderHeight,
        }, this._view);
        this._temporal = new TemporalPasses({
            get renderHeight() { return renderer._renderHeight; },
            get renderWidth() { return renderer._renderWidth; },
            get thumbnailMode() { return renderer._thumbnailMode; },
        }, this._view, this._targets, this._passes, this._pipelines, this._bindGroups, this._projection, this._fullscreen, this._subsystems);
        this._autoExposure = new AutoExposure({
            get ev100() { return renderer.ev100; },
        }, this._view, this._targets, this._passes, this._pipelines, this._bindGroups, this._fullscreen, this._subsystems);
        this._post = new PostEffects({
            get passEnabled() { return renderer._passEnabled; },
            get renderHeight() { return renderer._renderHeight; },
            get renderWidth() { return renderer._renderWidth; },
        }, this._view, this._targets, this._passes, this._pipelines, this._bindGroups, this._materials, this._temporal, this._fullscreen, this._subsystems);
        // Optional features' subsystems come from their factories (src/core/features/registry.ts), else a stand-in
        // that draws nothing (render/featureSubsystems.ts).
        this._clouds = featureFactory<(...a: ConstructorParameters<typeof VolumetricCloudPasses>) => VolumetricCloudPasses>(RENDER_FACTORY.clouds)?.({
            get quality() { return renderer._quality; },
            get renderHeight() { return renderer._renderHeight; },
            get renderWidth() { return renderer._renderWidth; },
            get thumbnailMode() { return renderer._thumbnailMode; },
        }, this._view, this._targets, this._passes, this._pipelines, this._bindGroups, this._projection, this._fullscreen, this._subsystems)
            ?? createNullClouds();
        this._decals = featureFactory<(...a: ConstructorParameters<typeof DecalPasses>) => DecalPasses>(RENDER_FACTORY.decals)?.({
            get deferred() { return renderer._deferred; },
            get renderHeight() { return renderer._renderHeight; },
            get renderWidth() { return renderer._renderWidth; },
            get thumbnailMode() { return renderer._thumbnailMode; },
        }, this._view, this._targets, this._passes, this._pipelines, this._bindGroups, this._materials, this._projection, this._subsystems)
            ?? createNullDecals();
        this._fluids = featureFactory<(...a: ConstructorParameters<typeof FluidVolumePasses>) => FluidVolumePasses>(RENDER_FACTORY.fluids)?.({
            get renderHeight() { return renderer._renderHeight; },
            get renderWidth() { return renderer._renderWidth; },
        }, this._view, this._targets, this._passes, this._pipelines, this._bindGroups, this._projection, this._fullscreen, this._subsystems)
            ?? createNullFluids();
        this._particlePasses = featureFactory<(...a: ConstructorParameters<typeof ParticlePasses>) => ParticlePasses>(RENDER_FACTORY.particles)?.({
            get renderHeight() { return renderer._renderHeight; },
            get renderWidth() { return renderer._renderWidth; },
            get thumbnailMode() { return renderer._thumbnailMode; },
            get deferPipelines() { return renderer._pipelines.deferring; },
        }, this._view, this._targets, this._passes, this._bindGroups, this._projection, this._temporal, this._subsystems)
            ?? createNullParticles();
        // The particle renderer builds its own pipelines, and warms its own recorded ones (pipelineRecipes).
        this._pipelines.particleWarmer = recipe => this._particlePasses.warmPipelineRecipe(recipe);
        this._fog = featureFactory<(...a: ConstructorParameters<typeof VolumetricFogPasses>) => VolumetricFogPasses>(RENDER_FACTORY.volumetricFog)?.({
            get renderHeight() { return renderer._renderHeight; },
            get renderWidth() { return renderer._renderWidth; },
            get thumbnailMode() { return renderer._thumbnailMode; },
        }, this._view, this._targets, this._passes, this._bindGroups, this._fullscreen, this._projection, this._subsystems)
            ?? createNullFog();
        this._transparentFog = new TransparentFogPasses({
            get renderHeight() { return renderer._renderHeight; },
            get renderWidth() { return renderer._renderWidth; },
        }, this._view, this._passes, this._bindGroups, this._fullscreen);
        this._sprites = new Sprite2DPasses({
            get viewCssHeight() { return renderer._viewCssHeight; },
            get thumbnailMode() { return renderer._thumbnailMode; },
        }, this._view, this._targets, this._passes, this._pipelines, this._bindGroups, this._materials, this._projection, this._particlePasses, this._subsystems);
        this._foliage = featureFactory<(...a: ConstructorParameters<typeof FoliagePasses>) => FoliagePasses>(RENDER_FACTORY.foliage)?.({
            get thumbnailMode() { return renderer._thumbnailMode; },
        }, this._view, this._passes, this._pipelines, this._bindGroups, this._materials, this._projection, this._subsystems)
            ?? createNullFoliage();
        this._shadows = new ShadowPasses({
            get deviceReady() { return renderer.deviceReady; },
            get renderHeight() { return renderer._renderHeight; },
            get renderWidth() { return renderer._renderWidth; },
            get thumbnailMode() { return renderer._thumbnailMode; },
        }, this._view, this._targets, this._passes, this._pipelines, this._bindGroups, this._projection, this._clouds, this._foliage, this._subsystems);
        this._weather = new WeatherPasses(this._view, this._projection, this._shadows, this._foliage);
        this._visibility = new Visibility({
            get selectedNodeId() { return renderer._selectedNodeId; },
            get selectedNodeIds() { return renderer._selectedNodeIds; },
            get thumbnailMode() { return renderer._thumbnailMode; },
        }, this._view, this._targets, this._passes, this._pipelines, this._bindGroups, this._projection, this._subsystems);
        this._radiance = new SceneRadianceCopy({
            get jitteredCameraProj() { return renderer._jitteredCameraProj; },
            get renderHeight() { return renderer._renderHeight; },
            get renderWidth() { return renderer._renderWidth; },
            get thumbnailMode() { return renderer._thumbnailMode; },
            get radianceScale() { return renderer._radianceScale; },
        }, this._view, this._targets, this._passes, this._projection, this._temporal, this._fullscreen);
        this._ssil = new SsilPasses({
            get jitteredCameraProj() { return renderer._jitteredCameraProj; },
            get renderHeight() { return renderer._renderHeight; },
            get renderWidth() { return renderer._renderWidth; },
        }, this._view, this._targets, this._passes, this._pipelines, this._bindGroups, this._projection, this._radiance, this._fullscreen);
        this._ssr = new SsrPasses({
            get jitteredCameraProj() { return renderer._jitteredCameraProj; },
            get renderHeight() { return renderer._renderHeight; },
            get renderWidth() { return renderer._renderWidth; },
        }, this._view, this._targets, this._passes, this._pipelines, this._bindGroups, this._projection, this._radiance, this._fullscreen);
        this._wideView = new WideView(this._view, this._targets, this._passes, this._pipelines, this._bindGroups);
        this._subsurface = new SubsurfacePasses({
            get jitteredCameraProj() { return renderer._jitteredCameraProj; },
        }, this._view, this._targets, this._passes, this._fullscreen, this._subsystems);
        this._lighting = new LightingPasses({
            get renderHeight() { return renderer._renderHeight; },
            get renderWidth() { return renderer._renderWidth; },
            get thumbnailMode() { return renderer._thumbnailMode; },
            get clearColor() { return renderer.clearColor; },
        }, this._view, this._targets, this._passes, this._pipelines, this._bindGroups, this._shadows, this._visibility, this._ssil, this._subsystems);
        this._sky = new SkyPasses({
            get renderHeight() { return renderer._renderHeight; },
            get renderWidth() { return renderer._renderWidth; },
            get thumbnailMode() { return renderer._thumbnailMode; },
        }, this._view, this._targets, this._passes, this._pipelines, this._bindGroups, this._projection, this._clouds, this._lighting, this._fullscreen, this._subsystems);
        this._modelDraw = new ModelDraw(this._view, this._passes, this._pipelines, this._bindGroups, this._materials,
                                        this._projection, this._objects);
        this._geometry = new GeometryPass(this._view, this._targets, this._passes, this._pipelines, this._bindGroups, this._materials, this._projection, this._foliage, this._visibility, this._lighting, this._modelDraw);
        this._forward = new ForwardPass({
            get passEnabled() { return renderer._passEnabled; },
            get renderHeight() { return renderer._renderHeight; },
            get renderWidth() { return renderer._renderWidth; },
            get selectedNodeId() { return renderer._selectedNodeId; },
            get selectedNodeIds() { return renderer._selectedNodeIds; },
            get thumbnailMode() { return renderer._thumbnailMode; },
            get sortOpaque() { return renderer.forwardOpaqueSort; },
            meterScene: () => renderer._meterScene(),
            renderVolumetricFog: (scene: Scene) => {
                // Not in a preview pane: the froxels ping-pong a history the editing view owns.
                if (!renderer._view.preview && renderer._passes.beginPass('volumetricFog')) return renderer._fog.render(scene);
                return false;
            },
            frameFroxels: () => renderer._fog.frameFroxels,
        }, this._view, this._targets, this._passes, this._pipelines, this._bindGroups, this._materials, this._projection, this._temporal, this._clouds, this._decals, this._fluids, this._particlePasses, this._sprites, this._visibility, this._radiance, this._lighting, this._sky, this._modelDraw, this._subsystems);
        this._overlays = new EditorOverlays({
            get thumbnailMode() { return renderer._thumbnailMode; },
            get selectedNodeId() { return renderer._selectedNodeId; },
            get selectedNodeIds() { return renderer._selectedNodeIds; },
            get selectedParts() { return renderer._selectedParts; },
            get hoveredPart() { return renderer._hoveredPart; },
            get gi() { return renderer._gi; },
        }, this._view, this._targets, this._passes, this._pipelines, this._bindGroups, this._materials, this._projection, this._post, this._decals, this._sprites, this._fullscreen, this._modelDraw, this._subsystems);
        this._frame2D = new Frame2DPasses({
            get thumbnailMode() { return renderer._thumbnailMode; },
            get selectedNodeId() { return renderer._selectedNodeId; },
            get selectedNodeIds() { return renderer._selectedNodeIds; },
            get clearColor() { return renderer.clearColor; },
            ownPasses: (scene) => renderer._ownPasses2D(scene),
        }, this._view, this._targets, this._passes, this._fullscreen, this._projection, this._lighting, this._shadows, this._decals, this._sprites, this._overlays, this._post);
        this._debugViews = new DebugViews({
            get renderHeight() { return renderer._renderHeight; },
            get renderWidth() { return renderer._renderWidth; },
            get giTexture() { return renderer._gi.texture; },
        }, this._view, this._targets, this._passes, this._pipelines, this._bindGroups, this._projection, this._temporal, this._post, this._foliage, this._shadows, this._ssil, this._ssr, this._fullscreen);
        this._capture = new Capture({
            get renderHeight() { return renderer._renderHeight; },
            get renderWidth() { return renderer._renderWidth; },
            resizeBuffers: (width, height) => renderer._resizeBuffers(width, height),
            get clearColor() { return renderer.clearColor; },
            render: (scene) => renderer.render(scene),
        }, this._view, this._targets, this._passes, this._pipelines, this._bindGroups, this._temporal, this._post, this._shadows, this._lighting, this._sky, this._forward, this._fullscreen, this._subsystems);
        this._movie = new MovieCapture({
            get cutEpoch() { return renderer._cutEpoch; },
            present: (source, target) => renderer._post.presentPass(source, target),
        }, this._view, this._passes, this._fullscreen);
        this._gi = featureFactory<(...a: ConstructorParameters<typeof GiSystem>) => GiSystem>(RENDER_FACTORY.gi)?.({
            get renderHeight() { return renderer._renderHeight; },
            get renderWidth() { return renderer._renderWidth; },
        }, this._view, this._targets, this._passes, this._pipelines, this._bindGroups, this._projection, this._shadows, this._lighting, this._fullscreen, this._subsystems)
            ?? createNullGi();
        this._stats = new RenderStats({
            get canvas() { return renderer._canvas; },
            get deferred() { return renderer._deferred; },
            get postPool() { return renderer._postPool; },
            get renderHeight() { return renderer._renderHeight; },
            get renderScale() { return renderer._renderScale; },
            get renderWidth() { return renderer._renderWidth; },
            get objectTableBytes() { return renderer._objects.gpuBytes; },
            get viewBytes() { return renderer._viewBytes(); },
        }, this._targets, this._temporal, this._post, this._clouds, this._decals, this._shadows, this._ssil, this._sky, this._debugViews,
           this._fluids, this._ssr, this._radiance);
        Object.assign(this._subsystems, {
            lighting: this._lighting,
            ssr: this._ssr,
            sky: this._sky,
            shadows: this._shadows,
            visibility: this._visibility,
            modelDraw: this._modelDraw,
            geometry: this._geometry,
            debugViews: this._debugViews,
            overlays: this._overlays,
            capture: this._capture,
            programs: this._programs,
            objects: this._objects,
            gi: this._gi,
            foliage: this._foliage,
            wind: this._wind,
            transparentFog: this._transparentFog,
            subsurface: this._subsurface,
            water: featureFactory<(...a: ConstructorParameters<typeof WaterPasses>) => WaterPasses>(RENDER_FACTORY.water)?.({
                get renderHeight() { return renderer._renderHeight; },
                get renderWidth() { return renderer._renderWidth; },
                ssrForward: () => this._ssrForwardParams(),
            }, this._view, this._targets, this._passes, this._pipelines, this._bindGroups, this._projection, this._fullscreen, this._subsystems)
                ?? createNullWater(),
            pointClouds: featureFactory<(...a: ConstructorParameters<typeof PointCloudPasses>) => PointCloudPasses>(RENDER_FACTORY.pointClouds)?.({
                get renderHeight() { return renderer._renderHeight; },
                get renderWidth() { return renderer._renderWidth; },
                get deferred() { return renderer._deferred; },
                get thumbnailMode() { return renderer._thumbnailMode; },
                get deferPipelines() { return renderer._pipelines.deferring; },
            }, this._view, this._targets, this._passes, this._pipelines, this._bindGroups, this._projection, this._subsystems)
                ?? createNullPointClouds(),
            splats: featureFactory<(...a: ConstructorParameters<typeof SplatPasses>) => SplatPasses>(RENDER_FACTORY.splats)?.({
                get renderHeight() { return renderer._renderHeight; },
                get renderWidth() { return renderer._renderWidth; },
                get thumbnailMode() { return renderer._thumbnailMode; },
                get deferPipelines() { return renderer._pipelines.deferring; },
                get movieActive() { return renderer._movie.active; },
            }, this._view, this._targets, this._passes, this._projection, this._subsystems, this._fullscreen)
                ?? createNullSplats(),
            volumeScans: featureFactory<(...a: ConstructorParameters<typeof VolumeScanPasses>) => VolumeScanPasses>(RENDER_FACTORY.volumeScans)?.({
                get renderHeight() { return renderer._renderHeight; },
                get renderWidth() { return renderer._renderWidth; },
                get thumbnailMode() { return renderer._thumbnailMode; },
                get deferPipelines() { return renderer._pipelines.deferring; },
                get movieActive() { return renderer._movie.active; },
            }, this._view, this._targets, this._passes, this._projection, this._fullscreen, this._subsystems)
                ?? createNullVolumeScans(),
            mapTiles: featureFactory<(...a: ConstructorParameters<typeof MapTilesPasses>) => MapTilesPasses>(RENDER_FACTORY.mapTiles)?.({
                get renderHeight() { return renderer._renderHeight; },
                get renderWidth() { return renderer._renderWidth; },
                get deferred() { return renderer._deferred; },
                get thumbnailMode() { return renderer._thumbnailMode; },
                get deferPipelines() { return renderer._pipelines.deferring; },
                get movieActive() { return renderer._movie.active; },
                get canvasParent() { return renderer._canvas.parentElement; },
                cameraMoved: () => renderer._temporal.cameraMoved(),
            }, this._view, this._targets, this._passes, this._bindGroups, this._projection, this._fullscreen, this._subsystems)
                ?? createNullMapTiles(),
            elementEdges: featureFactory<(...a: ConstructorParameters<typeof ElementEdgePasses>) => ElementEdgePasses>(RENDER_FACTORY.elementEdges)?.({
                get renderHeight() { return renderer._renderHeight; },
                get renderWidth() { return renderer._renderWidth; },
                get thumbnailMode() { return renderer._thumbnailMode; },
            }, this._view, this._targets, this._passes, this._pipelines, this._projection, this._fullscreen, this._visibility)
                ?? createNullElementEdges(),
            ribbons: featureFactory<(...a: ConstructorParameters<typeof RibbonPasses>) => RibbonPasses>(RENDER_FACTORY.ribbons)?.({
                get viewCssHeight() { return renderer._viewCssHeight; },
            }, this._view, this._targets, this._passes, this._pipelines, this._bindGroups, this._projection, this._subsystems)
                ?? createNullRibbons(),
        } satisfies RenderSubsystems);
        this._ssil.ssaoEnabled = config.ssao !== false; // default: SSAO on
        this._shadows.shadowDistance = config.shadowDistance ?? 100;
        this._shadows.cascadeCount = Math.min(MAX_CASCADES, Math.max(1, Math.round(config.shadowCascades ?? this._shadows.cascadeCount)));

        // Plain mat4s and numbers — CPU scratch for the shadow passes, no GPU resource — so these stay
        // in the constructor while the framebuffers they feed move into initialize().
        for (let i = 0; i < ShadowPasses.MAX_SPOT_SHADOWS; i++) this._shadows.spotShadowMatrices.push(mat4.create());
        for (let i = 0; i < MAX_POINT_SHADOWS * 6; i++) this._shadows.pointShadowMatrices.push(mat4.create());
        for (let i = 0; i < MAX_CASCADES; i++) {
            this._shadows.cascadeMatrices.push(mat4.create());
            this._shadows.cascadeSplits.push(0);
            this._shadows.cascadeDepthScales.push(0);
            this._shadows.cascadeTexelSizes.push(0);
        }
    }

    /** @internal Fresh passes and caches for a failed boot, keeping the host's canvas and viewport. */
    public forRetry(): Renderer {
        const next = new Renderer(this._config);
        next._canvas = this._canvas;
        next._viewport = this._viewport;
        return next;
    }

    /** @internal Final release. The RHI tracks and destroys outstanding targets, buffers and textures. */
    public dispose(): void {
        this._deviceOwner.dispose();
    }

    private _releaseDeviceResources(): void {
        for (const release of [
            () => this.releaseSceneWork(),
            () => this._gi.dispose?.(),
            () => shaderActivity.setWarm(null),
            () => this._shaderManager.releasePrograms(),
            () => TextureManager.Instance.clearExcept(new Set()),
            () => releaseGpuProfiler(),
        ]) {
            try { release(); } catch (error) { Logger.error(error); }
        }
    }

    /**
     * Acquire the GPU device and allocate every render target. Idempotent, and must complete before any
     * Texture, Mesh or Shader is constructed.
     */
    public initialize(): Promise<void> {
        return this._deviceOwner.initialize(() => this._acquireDevice(), gpu => this._prepareDevice(gpu));
    }

    private _prepareDevice(gpu: Device): void {
        this._capabilities = gpu.capabilities;

        // Install the profiler backend for whichever device we got.
        initializeGpuProfiler(gpu);

        this._passes.screenQuad = new Mesh();
        this._allocateTargets();

        Logger.info(`Graphics device ready — ${describeCapabilities(this._capabilities)}`, 'Runtime');
    }

    // Pick a device for the requested backend, falling back to WebGL2 with a stated reason. The only
    // part of startup that differs per backend — and it happens in rhi/createDevice.ts, so the renderer
    // never names one; everything after is allocation against the `Device` interface.
    private async _acquireDevice(): Promise<Device> {
        this._backendFallbackReason = null;
        return createDevice(this._canvas, this._config.backend, {
            signal: this._deviceOwner.signal,
            clearColor: this._config.clearColor,
            onFallback: reason => { this._backendFallbackReason = reason; },
        });
    }


    // Allocate every render target. Nothing here is backend-aware and nothing should become so — the
    // porting work belongs inside `Framebuffer`, not in this list.
    private _allocateTargets(): void {
        this._targets.scene = new Framebuffer({ colorTextureOptions: { mipMap: false, precision: 'high' } });
        this._targets.sceneDepth = new Framebuffer({ usage: 'depth' });
        this._shadows.shadowCascadeFBO = new LayeredDepthFramebuffer();
        this._shadows.spotShadowFBO = new LayeredDepthFramebuffer();
        this._shadows.pointShadowFBO = new LayeredDepthFramebuffer();
        this._shadows.pointStaticFBO = new LayeredDepthFramebuffer();
        this._shadows.spotStaticFBO = new LayeredDepthFramebuffer();
        this._shadows.shelterFBO = new LayeredDepthFramebuffer();
        this._targets.gBuffer = createGBuffer();
        // Bloom carries linear HDR (bright pixels can far exceed 1.0), so both the bright buffer and the
        // ping-pong blur targets are float — an RGBA8 bloom would clamp and defeat the HDR bright-pass.
        for (let i = 0; i < PostEffects.BLOOM_MIP_COUNT; i++)
            this._post.bloomMips.push(new Framebuffer({ colorTextureOptions: { mipMap: false, precision: 'high' } }));
        // `mipMap: false` matters here more than anywhere else in this list, and it was the ONE
        // render target missing it.
        //
        // `Texture` defaults `mipMap` to true, which sets `minFilter: 'linear-mipmap-linear'` over a
        // chain that nothing ever generates. Present samples the compose buffer 1:1, so it takes LOD 0
        // and the frame looked perfect. The BLOOM BRIGHT PASS halves the resolution, so its implicit
        // LOD lands on level 1 — unwritten memory — and bloom has been extracting its highlights from
        // that instead of from the scene for as long as the pyramid has existed. It read as "bloom does
        // not respond to any setting": the threshold, knee and intensity all worked perfectly, on an
        // image that was not the frame.
        // Motion blur velocity buffers (signed velocity -> float precision).
        // `depth: false`: the fullscreen reprojection tests no depth, and the object pass that does
        // borrows the opaque buffer through `TemporalPasses._velocityObjectsTarget` rather than owning one. The
        // default would allocate a full-res depth texture nothing ever reads.
        this._targets.velocity = new Framebuffer({ colorTextureOptions: { mipMap: false, precision: 'high' }, depth: false });
        this._temporal.velocityTileFBO = new Framebuffer({ colorTextureOptions: { mipMap: false, precision: 'high' } });
        this._temporal.velocityNeighborFBO = new Framebuffer({ colorTextureOptions: { mipMap: false, precision: 'high' } });
        // SSIL: bounce light in rgb (HDR, so float) and visibility in a. No depth attachment — every
        // stage is fullscreen with depth testing off.
        const aoOptions = { colorTextureOptions: { mipMap: false, precision: 'high' as const }, depth: false };
        // Metering targets: 1x1, and 8-BIT rather than float because `readPixels` refuses anything
        // else on WebGL2. Two of them, ping-ponged — see `_autoExposure.exposurePass`.
        this._autoExposure.exposureFBOs = [new Framebuffer({ colorTextureOptions: { mipMap: false } }),
                              new Framebuffer({ colorTextureOptions: { mipMap: false } })];
        this._ssil.ssaoFBO = new Framebuffer(aoOptions);
        this._ssil.ssaoBlurFBO = new Framebuffer(aoOptions);
        // BRDF integration LUT (computed once) — high precision, no mipmaps.
        this._sky.brdfFBO = new Framebuffer({ colorTextureOptions: { mipMap: false, precision: 'high' } });
        // 8-BIT ON PURPOSE, and RGBM-encoded by the shader. WebGL2's readback refuses anything but a
        // 4-byte colour format, so a float target here could be rendered but never read.
        this._sky.skyProjectFBO = new Framebuffer({ colorTextureOptions: { mipMap: false }, depth: false });
        this._sky.probeProjectFBO = new Framebuffer({ colorTextureOptions: { mipMap: false }, depth: false });
        // Selection outline silhouette mask (low precision, no mipmaps).
        this._post.outlineMaskFBO = new Framebuffer({ colorTextureOptions: { mipMap: false } });
        // Editor overlay layer. `precision: 'high'` matches `_targets.scene`'s rgba16float, so the gizmo,
        // grid and sprite pipelines keep the same colour format in `_pipelines.get`'s cache key and are
        // not duplicated there. No depth of its own: `EditorOverlays._overlayTarget` borrows the scene's, which is
        // what keeps helper wireframes occluded by real geometry.
        this._targets.overlay = new Framebuffer({ colorTextureOptions: { mipMap: false, precision: 'high' },
                                             depth: false });
    }

    /** Whether {@link initialize} has completed and GPU resources may be created. */
    public get deviceReady(): boolean { return this._deviceOwner.ready; }

    /** Which graphics API is driving this renderer. */
    public get backend(): BackendKind { return this._capabilities?.backend ?? 'webgl2'; }

    /** Which graphics API was ASKED for. Differs from {@link backend} when the request could not be met. */
    public get requestedBackend(): BackendKind { return this._config.backend ?? 'webgl2'; }

    /** Why {@link backend} is not {@link requestedBackend}, or null when the request was met. */
    public get backendFallbackReason(): string | null { return this._backendFallbackReason; }

    /**
     * The running device's real limits — passes branch on these, never on hardcoded minimums. Throws
     * before {@link initialize} resolves: there is no device to describe.
     */
    public get capabilities(): DeviceCapabilities {
        if (!this._capabilities) throw new Error('Renderer.capabilities read before initialize() completed');
        return this._capabilities;
    }

    /** Bring the acquired device to the state every pass assumes, then build every program. */
    public preInitialize(): void {
        if (!this.deviceReady)
            throw new Error('Renderer.preInitialize() called before initialize() — await the device first');
        this._configureDefaultState();
        const programs = this._programs.programsToBuild();
        const built = new Map<Omit<ShaderProgramDescriptor, 'label'>, ShaderProgram>();
        const bootStart = performance.now(); // wall-clock: how long the boot build took, for the shader report
        shaderStats.phase = 'init';
        try {
            // Submitting everything first still pays even here: while the first finish blocks, the
            // driver compiles the rest on its own threads.
            this._programs.prefetchPrograms(programs);
            for (const entry of programs) this._programs.buildProgram(entry, built);
        } finally {
            shaderStats.phase = 'lazy';
        }
        shaderStats.boot = { programs: programs.length, ms: performance.now() - bootStart }; // wall-clock: as above
        this._shaderManager.setResolver(name => this._programs.buildOnDemand(name));
        this._createTargets();
    }

    /**
     * {@link preInitialize}, reporting each program as it is built and yielding to the browser between
     * them, so a loading screen can show the compile. The same programs, in the same order.
     *
     * Every program is submitted up front ({@link _programs.prefetchPrograms}); with KHR_parallel_shader_compile
     * the driver builds them on worker threads while this waits — polling, never blocking — for each in
     * table order. Without the extension each build blocks in turn, as it always has.
     */
    public async preInitializeAsync(onProgress?: (done: number, total: number) => void): Promise<void> {
        if (!this.deviceReady)
            throw new Error('Renderer.preInitializeAsync() called before initialize() — await the device first');
        this._configureDefaultState();
        const programs = this._programs.programsToBuild();
        const built = new Map<Omit<ShaderProgramDescriptor, 'label'>, ShaderProgram>();
        const yieldToBrowser = () => new Promise<void>(resolve => setTimeout(resolve, 0));
        onProgress?.(0, programs.length);
        this._deviceOwner.signal.throwIfAborted();
        const bootStart = performance.now(); // wall-clock: how long the boot build took, for the shader report
        try {
            shaderStats.phase = 'init';
            this._programs.prefetchPrograms(programs);
            let sliceStart = performance.now();
            for (let i = 0; i < programs.length; i++) {
                while (!this._programs.programReady(programs[i])) {
                    await yieldToBrowser();
                    this._deviceOwner.signal.throwIfAborted();
                    sliceStart = performance.now();
                }
                // Re-set after every yield: a lazy build (an editor compile check) can run in the gap.
                shaderStats.phase = 'init';
                this._programs.buildProgram(programs[i], built);
                shaderStats.phase = 'lazy';
                onProgress?.(i + 1, programs.length);
                this._deviceOwner.signal.throwIfAborted();
                if (performance.now() - sliceStart > 12) {
                    await yieldToBrowser();
                    this._deviceOwner.signal.throwIfAborted();
                    sliceStart = performance.now();
                }
            }
        } finally {
            shaderStats.phase = 'lazy';
        }
        shaderStats.boot = { programs: programs.length, ms: performance.now() - bootStart }; // wall-clock: as above
        this._shaderManager.setResolver(name => this._programs.buildOnDemand(name));
        this._createTargets();
        // The recorded pipelines (config.graphics.pipelines), while the loading screen is still up: on
        // WebGPU each would otherwise compile on the first frame that draws it.
        await this.warmPipelines();
    }

    // What the device must offer before any target is allocated. (A WebGL2 context's standing state is
    // the backend's own business — set once in rhi/webgl2/createWebGL2Device.ts.)
    private _configureDefaultState(): void {
        // Ask through the DEVICE, never a second `getExtension` — one fact, one source. The pipeline
        // allocates HDR targets unconditionally, so a device without them is still fatal.
        if (!this._capabilities?.floatRenderable) {
            const msg = 'Rendering to floating point textures is not supported on this platform';
            Logger.error(msg);
            throw new Error(msg);
        }
    }

    // The allocations and one-shot bakes that depend on the programs. Separate from `preInitialize` so
    // the boot probe can name the two halves.
    private _createTargets(): void {
        // Create framebuffers at the internal render size (canvas x renderScale), not the canvas size.
        const rw = this._renderWidth, rh = this._renderHeight;
        this._targets.scene.create(rw, rh);
        this._targets.gBuffer.create(rw, rh);
        this._autoExposure.exposureFBOs[0].create(1, 1);
        this._autoExposure.exposureFBOs[1].create(1, 1);
        this._ssil.ssaoFBO.create(this._ssil.ssaoWidth, this._ssil.ssaoHeight);
        this._ssil.ssaoBlurFBO.create(this._ssil.ssaoWidth, this._ssil.ssaoHeight);
        this._post.outlineMaskFBO.create(rw, rh);
        // Must match `_targets.scene` exactly: `EditorOverlays._overlayTarget` attaches that buffer's depth alongside this
        // one's colour, and a mismatched extent is an incomplete framebuffer on WebGL2.
        this._targets.overlay.create(rw, rh);

        // Shared instance-matrix buffer for GPU instancing in the geometry pass
        // VERTEX | COPY_DST: rewritten every frame with the batch's world matrices, which is what
        // earns it a DYNAMIC_DRAW hint.

        // Config wins if given; otherwise the quality tier's value (2048 at the 'high' default).
        const SHADOW_MAP_SIZE = this._config?.shadowMapResolution || this._shadows.shadowMapResolution;
        this._shadows.shadowMapResolution = SHADOW_MAP_SIZE;
        this._shadows.shadowCascadeFBO.create(SHADOW_MAP_SIZE, this._shadows.shadowLayerCount);
        this._shadows.spotShadowFBO.create(this._shadows.spotShadowResolution, ShadowPasses.MAX_SPOT_SHADOWS);
        this._shadows.pointShadowFBO.create(this._shadows.pointShadowResolution, MAX_POINT_SHADOWS * 6);
        // 1x1 and open sky until the weather draws a shelter map: bound for every program that reads it.
        this._shadows.shelterFBO.create(1, 1, true);
        this._shadows.shelterFBO.clearAll();

        this._post.createBloomMips(rw, rh);

        const mbK = TemporalPasses.MOTION_BLUR_TILE;
        this._targets.velocity.create(rw, rh);
        this._temporal.velocityTileFBO.create(Math.ceil(rw / mbK), Math.ceil(rh / mbK));
        this._temporal.velocityNeighborFBO.create(Math.ceil(rw / mbK), Math.ceil(rh / mbK));
        
        // The shared screen quad. Its V pairing differs by BACKEND, and this is the ONLY place that
        // difference exists: a GL texture's v=0 is its bottom row, a WebGPU texture's its top, while
        // clip space agrees. Settling it here means no pass anywhere else needs a flip.
        const v0 = device.capabilities.conventions.originTopLeft ? 1 : 0;   // the V that belongs with clip-space y = -1
        const v1 = 1 - v0;
        this._passes.screenQuad.create([-1, -1, 0, 0, v0,  1, -1, 0, 1, v0,
                                  1,  1, 0, 1, v1, -1,  1, 0, 0, v1], 12, [0, 1, 2, 0, 2, 3]);
        this._passes.imageQuad = v0 === 0 ? this._passes.screenQuad : new Mesh().create(
            [-1, -1, 0, 0, 0,  1, -1, 0, 1, 0,  1, 1, 0, 1, 1,  -1, 1, 0, 0, 1], 12, [0, 1, 2, 0, 2, 3]);

        // IBL setup (BRDF LUT is rendered on the screen quad, so this must run after it exists).
        this._sky.initializeIBL();

        this.resize();

        Logger.info('Renderer ready')
    }

    /** Draw one frame. */
    /**
     * Let streamed textures take or give back levels (graphics/streaming/textureStreamer.ts), and stamp this frame on
     * the textures bound from here on. Part of every render; the engine calls it alone on a frame with no scene to
     * draw, so a player loading its textures before its first scene is not waiting on a frame that never comes.
     * Only where no pass is open.
     */
    public pumpTextures(): void {
        this._bindGroups.drawFrame = this._view.frameIndex;
        TextureManager.Instance.streamer.update(this._view.frameIndex);
        // Pictures written from outside the draws (a Video node's newest frame), once, before any view binds them.
        TextureManager.Instance.pumpLiveSources(this._view.frameIndex);
    }

    public render(scene: Scene): void {
        // A shader sweep (prepareShaders) draws ITS scene on the frames it asks for, whichever scene is showing:
        // Studio sweeps the open scene while a restored asset tab is in front.
        // Never a kept frame (a thumbnail or cover capture, a movie frame): those draw the scene they were given.
        const sweep = this._shaderSweep && this._shaderSweep.wanted > 0 && !this._capture.presentTarget && !this._movie.active
            ? this._shaderSweep : null;
        // wall-clock: frames held up while a sweep waits, for its report
        if (this._shaderSweep && !this._capture.presentTarget && !this._movie.active) noteSweepFrame(this._shaderSweep, performance.now()); // wall-clock: as above
        if (sweep) scene = sweep.scene;
        // Set active camera
        if (!scene.activeCamera) return;
        // A canvas with no area — the viewport panel hidden behind another tab, collapsed, or not laid
        // out yet — has no swap-chain image to draw into. WebGL2 shrugs that off; on WebGPU
        // `getCurrentTexture()` fails, and every pass recorded into the frame's command buffer goes
        // down with it, once per frame for as long as the panel stays hidden. Nothing is visible, so
        // there is nothing to render. An offscreen capture brings its own target and still renders.
        if (!this._capture.presentTarget && !this._movie.active
            && (this._viewportEmpty || this._canvas.width === 0 || this._canvas.height === 0)) return;
        this._programs.pollVariantFilter();
        // A frame shown on screen may draw a material without its first pipeline while that is built off the
        // main thread (PipelineCache.deferMisses); a frame that is kept (an offscreen capture, a movie frame, a
        // thumbnail) builds what it draws first, as the probe captures inside a frame do.
        this._pipelines.deferMisses = !this._capture.presentTarget && !this._movie.active && !this._thumbnailMode;
        // The shader optimizer's frame: counters zeroed, material memos expired (a material may have been
        // edited since the last frame), and any background compile that finished swapped in.
        resetShaderOptimizerFrame();
        this._materials.sync.beginFrame();
        this._programs.compileQueue.poll();
        this._passes.frameEncoder = device.createCommandEncoder('frame');
        // A 2D scene draws through the flat 2D frame unless its settings ask for the 3D one. Leaving it for
        // the 3D frame drops every temporal history: none of it was kept up while the 2D frames ran.
        const flat = scene.dimension === '2D' && this._pipeline2D === 'flat';
        // A split layout applies to the 3D frame only; the flat 2D one always fills the canvas. Entering or
        // leaving the split, or reshaping it, changes the internal size every view renders at.
        const panesLive = this._layout !== null && !flat;
        if (panesLive !== this._panesLive) {
            this._panesLive = panesLive;
            this._paneSizeDirty = true;
        }
        if (this._paneSizeDirty && !this._capture.presentTarget && !this._movie.active) {
            this._paneSizeDirty = false;
            this._resizeBuffers(this._renderWidth, this._renderHeight);
        }
        this._passes.beginScreenFrame(this._panesLive && this._layout ? this._paneRects[this._layout.primary] : null);
        // The editing view is the main pane unless another pane is flagged main (ViewPane.main).
        this._view.mainPane = !(this._panesLive && this._layout) || mainPaneOf(this._layout) === this._layout.primary;
        // A 2D camera sizes its projection from the screen, in art pixels: fitted before either frame
        // builds its matrices from it.
        const active = scene.activeCamera;
        if (isCamera2D(active)) active.fitView(this._renderWidth, this._renderHeight);
        if (this._view.flat2D && !flat) this.invalidateTemporalHistory();
        this._view.flat2D = flat;
        // Lit 2D content is the flat frame's alone (render/frame2d.ts decides, per frame).
        this._view.lit2D = false;
        if (flat) for (let i = 0; i < 3; i++) this._view.ambient2D[i] = Math.pow(this._ambient2D[i], 2.2);
        // A sweep frame culls nothing, so every material the scene can draw asks for its pipeline. What the scene
        // can spawn steps first, so its particle systems have something to simulate and draw.
        const culling = this._visibility.frustumCulling;
        if (sweep) {
            this._visibility.frustumCulling = false;
            this._visibility.sweeping = true;
            sweep.warmup?.beforeFrame(1 / 60);
        }
        let drawn = false;
        try {
            if (flat) this._renderFrame2D(scene);
            else this._renderFrame(scene);
            drawn = true;
        } finally {
            if (sweep) {
                this._visibility.frustumCulling = culling;
                this._visibility.endSweepFrame(scene);
                sweep.wanted--;
                sweep.rendered++;
            }
            // `finally`, because `_renderFrame` can throw: an encoder left open would leak every pass
            // recorded into it and the next frame would start on a stale one. A frame that threw is dropped, not
            // submitted: the throw can leave a pass open, and submitting an encoder with an open pass invalidates
            // everything in it ("Command buffer recording ended before ... was ended").
            if (drawn) this._passes.flushFrameEncoder();
            else this._passes.discardFrameEncoder();
        }
    }

    /** The shader sweep in progress, if any (see `prepareShaders`). */
    private _shaderSweep: ShaderSweep | null = null;

    /**
     * Build every shader `scene` can draw with before it is shown, and resolve once all of it is in: Studio
     * holds its loading screen on this, so nothing pops in or stalls the first time it is seen.
     *
     *  - Every custom material on its models and landscapes, and EVERY 3D camera's screen materials (the application
     *    camera's, which nothing looks through until Play), compiled in the background where the device can.
     *  - The screen materials' pipelines, started at once: no frame would ask for them yet.
     *  - A few frames of the scene drawn with nothing culled (no frustum or occlusion test, every LOD level,
     *    nothing a draw distance hides), so every material, water body and particle system off screen asks for
     *    its pipeline too. On WebGPU those are built off the main thread (PipelineCache.getOrDefer).
     *  - Any warm-up of a published application's recorded pipelines still under way (`warmPipelines`).
     *  - With `warmup`, copies of what the scene can spawn (a muzzle flash, a bullet hole) drawn with it, their
     *    particle systems emitting: a template only a script instantiates otherwise met its pipelines the frame
     *    it first appeared, and a GPU particle system or a decal compiles on the spot.
     *  - In these frames, the switchable effects the project can use (`switchable`: those its scripts can turn on,
     *    and those on now; render/switchableEffects.ts) run whatever their settings, so turning one on in play
     *    builds nothing. Another, switched on later, is built off the main thread then (PostEffects.stageReady).
     *
     * It resolves when nothing is building and one more such frame, drawn with all of it in, starts nothing
     * new. Builds that compile on the spot are done when their frame is. A viewport that draws no frame for a
     * few seconds (hidden) leaves the frames out and waits for the rest.
     */
    public async prepareShaders(scene: Scene, options: PrepareShadersOptions = {}): Promise<ShaderPreparation> {
        const t0 = performance.now(); // wall-clock: how long the build took, for the log
        const customs = customMaterialsOf(scene);
        const screens = customs.filter(m => m.renderMode === 'screen');
        const forced = this._sweepEffects(options.switchable);
        const sweep: ShaderSweep = { scene, wanted: 0, rendered: 0, warmup: options.warmup,
                                     lastFrameAt: 0, stalledMs: 0, longestStallMs: 0, forced };
        this._shaderSweep = sweep;
        // The effects a script can switch on that keep history (reflections, indirect light, TAA, fog, clouds,
        // exposure, the other shadow filter): their pipelines asked for by key, once, without running them.
        const prefetch = new EffectPrefetch(this._pipelines);
        let prefetched = false;
        let result: ShaderWaitResult;
        try {
            result = await awaitShaders({
                poll: () => {
                    if (!prefetched) { prefetched = true; this._prefetchEffects(scene, prefetch, forced); }
                    // Each call starts a custom program's compile or, once it is in, registers it.
                    for (const mat of customs) ensureCustomShader(mat, { background: true });
                    for (const mat of screens) if (customShaderReady(mat)) this._post.screenMaterialPipeline(mat, 'prefetch');
                },
                // Programs compiling in the background while a stand-in draws (a particle variant) count too.
                building: () => this._pipelines.pendingBuilds + pendingCustomCompiles() + this._programs.compileQueue.pendingCount
                    + this._particlePasses.pendingPipelines + this._subsystems.pointClouds.pendingPipelines
                    + this._subsystems.splats.pendingPipelines + this._subsystems.mapTiles.pendingPipelines > 0 || this._pipelines.warming,
                counts: () => shaderActivity.counts(),
                warm: () => shaderActivity.snapshot().warm,
            }, sweep, { onProgress: options.onProgress, signal: options.signal, timeoutMs: options.timeoutMs });
        } finally {
            if (this._shaderSweep === sweep) this._shaderSweep = null;
            prefetch.dispose();
        }
        // The sweep's frames ran effects the scene does not (motion blur on every model, the post chain whatever its
        // settings) and drew the copies of what it can spawn: the first frame after must remember none of them.
        if (sweep.rendered > 0) this.invalidateTemporalHistory();
        if (options.warmup?.count) this.snapExposure();
        const remaining = this._pipelines.pendingBuilds + pendingCustomCompiles() + this._programs.compileQueue.pendingCount
            + this._particlePasses.pendingPipelines + this._subsystems.pointClouds.pendingPipelines + this._subsystems.splats.pendingPipelines
            + this._subsystems.mapTiles.pendingPipelines;
        const seconds = (performance.now() - t0) / 1000; // wall-clock: as above
        this._reportShaders(t0, seconds, result, remaining, sweep, customs.length, options.warmup?.count ?? 0);
        return { built: result.built, remaining, frames: sweep.rendered, timedOut: result.timedOut, seconds,
                 spawnables: options.warmup?.count ?? 0 };
    }

    /**
     * The switchable effects a sweep runs whatever their settings: `switchable` (what the project's scripts can
     * turn on) or, without it, what a published application's program list ships, each with the effects on right now
     * (motion blur runs only while something moves, so the sweep has to ask for it). Null, every effect, when
     * neither is known.
     */
    private _sweepEffects(switchable: ReadonlySet<SwitchableEffect> | undefined): ReadonlySet<SwitchableEffect> | null {
        const list = switchable ?? (this._programs.programList ? effectsShippedIn(this._programs.programList) : null);
        if (!list) return null;
        const out = new Set<SwitchableEffect>(list);
        for (const effect of this._effectsOn()) out.add(effect);
        return out;
    }

    /** The switchable effects the current settings have on. */
    private _effectsOn(): SwitchableEffect[] {
        const post = this._post, temporal = this._temporal;
        const on: [SwitchableEffect, boolean][] = [
            ['bloom', post.bloomIntensity > 0],
            ['chromatic', post.chromaticAberrationStrength > 0],
            ['depthOfField', post.dofEnabled && post.dofMaxBlur > 0],
            ['lensFlare', post.lensFlareIntensity > 0],
            ['vignette', post.vignetteStrength > 0],
            ['filmGrain', post.filmGrainIntensity > 0],
            ['fxaa', post.fxaaEnabled],
            ['motionBlur', temporal.motionBlurEnabled && temporal.motionBlurIntensity > 0],
            ['taa', temporal.taaEnabled],
            ['ssr', this._ssr.ssrEnabled],
            ['ssil', this._ssil.ssaoEnabled || this._ssil.ssilEnabled],
            ['autoExposure', this._autoExposure.autoExposureEnabled],
        ];
        return on.filter(([, yes]) => yes).map(([effect]) => effect);
    }

    /** Whether this frame is a sweep frame that runs `effect` whatever its settings (see {@link _sweepEffects}). */
    private _sweepForces(effect: SwitchableEffect): boolean {
        if (!this._visibility.sweeping) return false;
        const forced = this._shaderSweep?.forced;
        return !forced || forced.has(effect);
    }

    /** Count of {@link prepareShaders} reports written, so the engine's boot is reported with the first only. */
    private _shaderReports = 0;

    /** Write the one log line about a finished {@link prepareShaders} (render/shaderReport.ts). */
    private _reportShaders(t0: number, seconds: number, result: ShaderWaitResult, remaining: number,
                           sweep: ShaderSweep, customs: number, spawnables: number): void {
        const first = this._shaderReports++ === 0;
        const pipelines = { sync: 0, async: 0, warm: 0 };
        for (const r of shaderStats.pipelines) if (r.at >= t0) pipelines[r.mode]++;
        const webgpu = this.backend === 'webgpu';
        const slowest: ShaderReportBuild[] = webgpu
            ? shaderStats.slowestPipelines(Infinity, t0).filter(r => r.mode !== 'sync').slice(0, 5)
                .map(r => ({ name: r.program, ms: r.ms }))
            : shaderStats.records.filter(r => first || r.at >= t0).sort((a, b) => b.ms - a.ms).slice(0, 5)
                .map(r => ({ name: r.label, ms: r.ms }));
        const warm = this._pipelines.lastWarm;
        const forced = sweep.forced;
        const line = formatShaderReport({
            backend: this.backend, seconds, built: result.built, remaining, timedOut: result.timedOut, pipelines,
            stalledMs: sweep.stalledMs, longestStallMs: sweep.longestStallMs,
            effects: forced ? SWITCHABLE_EFFECTS.filter(e => forced.has(e)) : null,
            spawnables, customs, slowest,
            boot: first ? shaderStats.boot : null,
            warm: warm && pipelines.warm > 0 ? warm : null,
        });
        if (result.timedOut) Logger.warn(line, 'Renderer');
        else Logger.info(line, 'Renderer');
    }

    /**
     * Ask for the pipelines of the effects a script can switch on that keep history (render/effectPrefetch.ts),
     * each subsystem by the shapes its passes draw in; and, where the programs are built per shadow filter (a
     * published application), the deferred lighting of the other filter, which switching it builds on the spot. Only
     * those in `forced` (null: all), the sweep's switchable effects; fog and clouds when the scene has them. A
     * failure here only means that effect builds when it first runs, as before.
     */
    private _prefetchEffects(scene: Scene, prefetch: EffectPrefetch, forced: ReadonlySet<SwitchableEffect> | null): void {
        const wants = (...effects: SwitchableEffect[]) => !forced || effects.some(e => forced.has(e));
        const each: [string, boolean, () => void][] = [
            ['TAA', wants('taa'), () => this._temporal.prefetchPipelines(prefetch)],
            ['reflections', wants('ssr'), () => this._ssr.prefetchPipelines(prefetch)],
            ['indirect light', wants('ssil'), () => this._ssil.prefetchPipelines(prefetch)],
            ['scene radiance', wants('ssr', 'ssil'), () => this._radiance.prefetchPipelines(prefetch)],
            ['volumetric fog', true, () => this._fog.prefetchPipelines(prefetch, scene)],
            // The same fogs, baked again for the transparents seen through them.
            ['transparent fog', true, () => {
                if (scene.volumetricFogs.size > 0 || scene.precipitation.haze || scene.skyAtmosphere?.fogEnabled)
                    this._transparentFog.prefetchPipelines(prefetch);
            }],
            ['clouds', true, () => this._clouds.prefetchPipelines(prefetch, scene)],
            ['auto exposure', wants('autoExposure'), () => this._autoExposure.prefetchPipelines(prefetch)],
            // Not script-switchable: what a scene with a Subsurface material runs the first frame it is on screen.
            ['subsurface scattering', true, () => {
                if (SubsurfacePasses.sceneUses(scene)) this._subsurface.prefetchPipelines(prefetch);
            }],
            ['shadow filter', wants('shadowFilter'), () => {
                if (!this._programs.variants) return;
                const other: ShadowFilter = this._programs.filter() === 1 ? 0 : 1;
                const physical = physicalFor('deferredLighting', other);
                const descriptor = this._programs.descriptorFor(physical);
                // `builtFor` stays the logical name: the key the lighting pass's `fullscreen('deferredLighting')` makes.
                if (physical !== 'deferredLighting' && descriptor)
                    prefetch.pipeline(physical, descriptor as unknown as PipelineReflection,
                                      { vertex: 'model', builtFor: 'deferredLighting' }, this._targets.scene.renderTarget);
            }],
        ];
        for (const [name, wanted, run] of each) {
            if (!wanted) continue;
            try { run(); }
            catch (e) { Logger.warn(`[shaders] could not prepare ${name}: ${(e as Error)?.message ?? e}`, 'Renderer'); }
        }
    }

    private _renderFrame(scene: Scene): void {
        // `_render` already returned when there is no active camera; this repeats the test only so the
        // compiler can narrow it across the function boundary the frame encoder introduced.
        if (!scene.activeCamera) return;
        this._view.camera = scene.activeCamera.camera;
        this._view.camera.resize(this._renderWidth, this._renderHeight);
        // What this view draws and is lit by, and its sun; the sky's sun, once for every view of the frame.
        this._view.skySun = resolveSkySun(scene.lights);
        this._applyViewLayers(scene, this._view.camera);
        this._updateLodEye();
        // A Wide Camera's picture is joined from views of its own (`_renderWideView`); this frame only prepares for them.
        const wide = !!this._view.camera.wide && !this._thumbnailMode;
        this._materials.updateCameraHole(scene);
        // Kept for per-draw lookups (forward light-probe selection) that don't receive the scene.
        this._view.scene = scene;
        // This frame's pre-exposure, before ANY light, sky or emissive is uploaded — they are all stored
        // multiplied by it. A preview (thumbnail, offscreen capture, non-scene tab) renders at k = 1.
        this._autoExposure.beginFrame(this._thumbnailMode || !!this._subsystems.capture.presentTarget
                                      || !this._autoExposure.exposureMeteringAllowed);
        this._wind.advanceWindTime();
        // The scene's wind field (core/wind/windField.ts) on that clock: foliage and particles share it.
        this._wind.prepareWindField(scene);
        // The clouds' drift, on the same clock, before the sky bake and the cloud shadows read it.
        this._clouds.advanceCloudWind(scene, this._view.windDelta);
        // One clock for every flickering light and everything that follows one (graphics/lightFlicker.ts).
        lightFlickerClock.time = this._view.windTime;
        // What is pushing foliage aside this frame (characters, moving bodies, blasts): stamps for the
        // instanced foliage programs, aged against the same clock as the wind.
        this._foliage.updateInteraction(scene);

        // Everything from here to the sky bake runs BEFORE `_statsT0`, so none of it is inside the
        // `Render (CPU)` figure the HUD shows — it lands in "Unattributed" instead. That exclusion is
        // deliberate (an occasional probe bake must not spike the frame stat), but it also means a
        // per-frame full-scene walk here is invisible. The CPU profiler scopes it so it is not: one flat
        // `prepare.*` row per stage, so the Performance page says WHICH walk a slow prepare is.
        this._passes.scope('prepare.shaders');

        // Compile+register any custom-material programs before any pass calls initializeModel/getShader.
        this._ensureCustomShaders(scene);

        // Combine each material's separate metallic/roughness/occlusion (and specular/reflectivity) maps
        // into the single packed texture the shaders sample. Before any pass binds a material.
        this._passes.scope('prepare.textures');
        // Wrinkled faces first: a model's material copy is made there, and must be packed like any other this frame.
        this._wrinkles.update(scene.modelsExceptTerrain, this._view.frameIndex);
        // Streamed textures take their finer levels, or give them back, before anything binds them this frame; the
        // packer then rebakes from a source whose levels changed.
        this.pumpTextures();
        this._ensurePackedTextures(scene);

        this._passes.scope('prepare.view');

        // A teleport or a camera switch makes every temporal history an invalid predecessor. Once per
        // frame, before any pass reads one — see `_detectTemporalCut` for why it is not two tests.
        this._detectTemporalCut(scene);

        // This frame's TAA phase, decided before anything rasterizes. `velocity` is in the condition
        // because the resolve reprojects through that buffer: switching that pass off in the profiler
        // would otherwise leave the frame jittered with nothing to resolve it, which is strictly worse
        // than no TAA at all.
        this._view.taaJitterActive = this._temporal.taaEnabled && this._temporal.taaSupported && !this._thumbnailMode && !wide
                                && this._passEnabled['taa'] && this._passEnabled['velocity'];
        this._projection.updateJitter();

        // Cache view/projection/inverse and update the culling frustum for this frame
        const view = this._view.camera.viewMatrix;
        const proj = this._view.camera.projectionMatrix;
        // UNJITTERED, and it must stay that way for two separate reasons. The culling frustum below is
        // built from it — CPU-side geometry with no screen-space convention in it at all, and one that
        // breathed by half a pixel every frame would pop objects in and out along its edges. And it is
        // both sides of every motion-vector subtraction, where a jitter present on one side and absent
        // on the other is indistinguishable from real motion.
        mat4.multiply(this._view.viewProj, proj, view);
        this._visibility.frustum.setFromViewProjection(wide ? this._everywhere(this._view.camera) : this._view.viewProj);
        if (!this._thumbnailMode) this._visibility.stampAnimationView(scene);
        // Before the shadows: every pass this frame draws the same morphed vertices.
        this._morphs.update(scene);

        // The matrix actually RASTERIZED this frame, and its inverse. Every pass that unprojects the
        // depth buffer wants this one: the depth was written through the jittered projection, so the
        // unjittered inverse would place each pixel's world point half a texel off its own geometry.
        // Only the inverse, which exists solely so a fullscreen pass can turn a uv back into a world
        // position, carries the flip.
        if (this._view.taaJitterActive || this._view.movieJitter) mat4.multiply(this._jitteredCameraProj, this._projection.jitterMatrix, proj);
        else mat4.copy(this._jitteredCameraProj, proj);
        mat4.multiply(this._jitteredViewProj, this._jitteredCameraProj, view);
        mat4.invert(this._view.invViewProj, this._jitteredViewProj);
        this._projection.uvConsuming(this._view.invViewProj, this._view.invViewProj);

        // The UNJITTERED inverse, for the one consumer that SYNTHESISES geometry from a uv instead of
        // reading the depth buffer — see `EditorOverlays._renderGrid`.
        mat4.invert(this._view.invViewProjStable, this._view.viewProj);
        this._projection.uvConsuming(this._view.invViewProjStable, this._view.invViewProjStable);

        // Pick each terrain chunk's detail level for this camera. Before the shadow passes, so the
        // cascades/shadow map rasterize the same reduced terrain the color passes will.
        this._passes.scope('prepare.lod');
        this._visibility.updateTerrainLOD(scene);

        // Same for per-mesh LOD groups: each picks its active level (or distance-culls) before shadows.
        this._visibility.updateModelLOD(scene);

        // How large each streamed texture is drawn, for the levels the streamer reads next (render/textureDemand.ts).
        if (!this._thumbnailMode && !this._view.preview)
            measureTextureDemand(scene.modelsExceptTerrain, {
                frustum: this._visibility.frustum, eye: this._view.lodEye, projection: proj,
                heightPx: this._renderHeight, frame: this._view.frameIndex,
            });

        // The occluders, rasterized for this view before anything asks what is visible: the foliage
        // prepare, the geometry pass, the forward overlay and the velocity pass all consult it.
        this._passes.scope('prepare.occlusion');
        this._visibility.buildOcclusion(scene);
        this._visibility.beginGpuOcclusion();
        // Then the occlusion volumes, which read both: which boxes the camera cannot see, so every pass
        // below (shadows, particles, the light grid, decals, the geometry and forward passes) skips
        // what is inside them.
        this._visibility.updateOcclusionVolumes(scene);

        // Which models moved since last frame. AFTER LOD selection, so a level that was just swapped in
        // is already flagged not-visible-last-frame rather than reading as a teleport, and BEFORE post
        // processing, which is where the answer is needed — see `_temporal.detectObjectMotion`.
        this._passes.scope('prepare.motion');
        this._temporal.detectObjectMotion(scene);

        // Decide the motion-blur gate here rather than in `_applyPostProcessing`: the velocity buffer
        // it reads is produced inside the scene render now, so `_temporal.produceVelocity` has to know the
        // answer before post-processing would have supplied it.
        // `|| _temporal.anyObjectMoved`: asking only whether the CAMERA moved is what made an object crossing
        // the view of a parked camera produce no blur at all — the chain was never even run.
        // A shader sweep frame (prepareShaders) runs it whatever its settings: a script switching it on later
        // finds its pipelines built, and the velocity pass it needs runs too (every model's draw, see _selectMover).
        // Its tile buffers are made at boot, so this allocates nothing.
        // Last, once it would run: its pipelines, built off the main thread the first time it does (WebGPU); the
        // chain keeps its plain head until they are in.
        this._temporal.motionBlurWillRun = this._view.hasPrevViewProj && this._passEnabled['motionBlur'] && !this._thumbnailMode && !wide
                                  && (this._sweepForces('motionBlur')
                                      || (this._temporal.motionBlurEnabled && this._temporal.shutterIntensity() > 0.0
                                          && (this._temporal.cameraMoved() || this._temporal.anyObjectMoved)))
                                  && this._temporal.motionBlurReady(this._post.chainTarget());
        this._temporal.velocityProducedThisFrame = false;
        // Cleared here rather than after the composite: `_buildPostGraph` reads it to decide whether
        // to add the composite node at all, and that runs after the whole scene render.
        this._overlays.overlayDrawn = false;

        // Re-bake the sky atmosphere cubemap when the sun moves (before IBL, so probes capture the sky).
        // The key light first: the cloud-sky bake below lights its clouds with it.
        this._lighting.updateKeyLight(scene);
        // The Translucent Shadow atlas sized for this frame from the last one's demand -- before anything binds
        // the frame's lighting (the IBL and GI below do), since a reallocation destroys the texture those hold.
        // A fresh atlas holds nothing: every cascade redraws, so the staggered ones draw their tint layers too.
        if (this._shadows.tint.prepare()) this._shadows.requestFullUpdate();
        this._passes.scope('sky.bake');
        this._sky.updateSkyAtmosphere(scene);
        this._sky.updateCloudSky(scene);

        // Re-derive the sky light from the cubemap the bake above just refreshed. Before the probe
        // capture below, so a probe baked this frame sees the same sky the scene is lit by.
        this._sky.updateSkyLight(scene);

        // Bake/refresh IBL (light probes + scene environment) before the main passes, and the sky
        // reflection — the sky light's cube, prefiltered — that glossy surfaces fall back to.
        this._passes.scope('ibl.bake');
        this._sky.updateSkyReflection(scene);
        this._sky.updateIBL(scene);
        // A probe captured last frame or earlier gets the spherical harmonics its lighting is applied in.
        this._sky.updateProbeLighting(scene);
        this._passes.endScope();
        // GI Volumes: a capture batch and the relight the light calls for, before anything shades.
        this._passes.scope('gi.update');
        this._gi.update(scene);
        this._passes.endScope();

        // Reset per-frame perf counters AFTER the (occasional) IBL bake so bakes don't spike the RenderStats.stats.
        resetFrameStats();
        frameStats.occluderTriangles = this._visibility.occlusionFrameStats.triangles;
        frameStats.occlusionMs = this._visibility.occlusionFrameStats.ms;
        frameStats.occlusionVolumes = this._visibility.volumeFrameStats.tested;
        frameStats.occlusionVolumesHidden = this._visibility.volumeFrameStats.hidden;
        frameStats.volumeCulledNodes = this._visibility.volumeFrameStats.culledNodes;
        const _statsT0 = performance.now();

        // Shadow map depth pass, shared by both pipelines. The caster is the view's sun when it casts
        // (render/viewSun.ts): the light it shades with, so shading and shadows can never follow two lights.
        const shadowLight = this._viewShadowLight();
        this._shadows.shadowLight = shadowLight; // post passes (volumetric god rays) need the sun
        this._shadows.prepareCloudShadow(scene);

        // The weather volumes, before the shadows: the foliage shadows bow by them. A preview draws none.
        const weatherPreview = this._thumbnailMode || !!this._subsystems.capture.presentTarget;
        this._weather.prepare(scene, weatherPreview);

        // Foliage GPU state must be current BEFORE the shadow pass, which can now draw it. Timed under
        // its own scope: a layer whose prototypes were just re-derived re-uploads every cell here, and
        // that cost is invisible if it is charged to whichever pass happens to open next.
        this._passes.scope('foliage.upload');
        this._foliage.ensureFoliageUploaded(scene);
        this._passes.endScope();
        // Point clouds choose and upload this view's octree nodes, and splat captures their parts, order and colours,
        // while no pass is open (render/pointClouds.ts, render/splats.ts).
        this._passes.scope('pointClouds.upload');
        this._subsystems.pointClouds.prepare(scene);
        this._subsystems.splats.prepare(scene);
        this._subsystems.volumeScans.prepare(scene);
        this._subsystems.mapTiles.prepare(scene);
        this._subsystems.ribbons.prepare(scene);
        this._passes.endScope();
        this._stats.checkGLErrors('framePrologue');

        this._shadows.shadowsActive = false;
        if (shadowLight && this._shadows.shadowsEnabled && !wide) {
            if (this._passes.beginPass('shadows.cascades')) {
                this._shadows.renderCascades(scene, shadowLight!);
                this._shadows.shadowsActive = true;
                this._shadows.shadowMapsDirty = true;
            }
        }
        this._stats.checkGLErrors('cascades');
        this._shadows.renderSpotShadows(scene);
        this._stats.checkGLErrors('spotShadows');
        this._shadows.renderPointShadows(scene);
        this._stats.checkGLErrors('pointShadows');
        // What keeps the ground under a roof dry: drawn by the caster pipelines, only when it changed.
        if (this._passes.beginPass('weather.shelter')) this._weather.renderShelter(scene, weatherPreview);

        if (!this._shadows.shadowsActive) {
            // No caster: the pass above is skipped, so the layers still hold the LAST scene's depth and
            // every lighting shader samples them regardless. Clear to the far plane, once.
            this._shadows.clearShadowMaps();
        }

        // Particle simulation steps. Here because no pass is open and every pass that READS the state
        // textures comes later; on WebGPU the dispatches go into the frame encoder ahead of those draws.
        // After the weather and its shelter map: rain and snow (the `weather` module) live by this frame's
        // volumes and die under its shelter. Collision still reads the PREVIOUS frame's depth.
        this._particlePasses.simulateParticles(scene, weatherPreview ? null : this._weather.particleWeather());

        if (wide) {
            this._renderWideFrame(scene);
        } else {
            // AFTER the shadow passes and before anything shades: the passes above are what hand out the
            // spot atlas layers and point cube slots, and each light's slot travels inside its record.
            this._passes.scope('lightGrid');
            this._lighting.buildLightGrid(scene);
            this._passes.endScope();

            // Decals, once per frame for both pipelines: which ones draw where, and — inside the jittered
            // phase, so it matches the depth it is compared against — the landscape-only receiver depth.
            this._decals.collectDecals(scene);
            this._decals.decalReceiverPass(scene);

            if (this._deferred) this._renderDeferred(scene, shadowLight);
            else this._renderForward(scene, shadowLight);
            this._subsystems.mapTiles.exactPass();
            this._stats.checkGLErrors('scene');

            // Apply post processing
            this._applyPostProcessing(scene);
        }
        this._stats.checkGLErrors('post');

        // Remember this frame's camera transform so next frame's motion blur can reproject against it.
        mat4.copy(this._view.prevViewProj, this._view.viewProj);
        mat4.copy(this._view.prevView, this._view.camera.viewMatrix);
        this._view.hasPrevViewProj = !wide;

        // And the camera behind this frame's depth snapshot, for next frame's particle collision. Not
        // from an offscreen capture: those resize the depth buffer and render from somewhere else.
        if (!this._thumbnailMode && !this._view.capturing) {
            if (wide) this._particlePasses.invalidateCollision();
            else this._particlePasses.rememberCollisionCamera(this._view);
        }

        // Same for every model's world matrix and bone pose. Here rather than in `updateTransforms`:
        // `Scene.update` runs that pass TWICE on frames with camera rigs, and the second run would
        // overwrite the snapshot with this frame's value.
        this._temporal.capturePrevTransforms(scene);

        // The preview panes of a split viewport, after everything the editing view stamps for its next frame
        // and before the frame counter moves, so every "written last frame" check it makes still sees its own.
        this._renderPreviews(scene);
        // Studio's camera preview card, the same way, and over the panes.
        this._renderCameraPreview(scene);
        // The cameras drawing into Render Textures, for the next frame's screens to show.
        this._renderCameraOutputs(scene);

        // Sacrificial trailing scope: whichever query is LAST in a frame absorbs the driver's
        // end-of-frame drain, which would otherwise be charged to `present`.
        this._passes.scope('frameEnd');

        this._autoExposure.readExposureSample();
        // The camera preview card's meter, into its own exposure.
        if (this._cameraPreviewDrawn)
            this._autoExposure.withViewState(this._cameraPreviewExposure, () => this._autoExposure.readExposureSample());
        for (const output of this._outputs.drawn)
            this._autoExposure.withViewState(output.exposure, () => this._autoExposure.readExposureSample());
        this._servePictureReads();

        // Close the last open GPU scope and read back whichever earlier frames have resolved. Must be
        // the final thing in the frame: results are collected from frames already retired, never waited
        // on, so this never blocks on the GPU.
        gpuProfiler.endFrame();
        cpuProfiler.endFrame();

        this._view.frameIndex++;
        frameStats.frameMs = performance.now() - _statsT0;
    }

    /**
     * The flat 2D frame: a 2D scene (`Scene.dimension`) with none of the 3D frame. No shadows, light grid,
     * G-buffer, deferred lighting, sky, clouds, fog, decals, TAA, velocity, motion blur, exposure meter,
     * screen-space passes, probes, GI or occlusion: the background, one sorted and batched 2D pass (tiles,
     * sprites, particles; render/sprites2d.ts), Studio's chrome, and the post chain at exposure 1.
     *
     * The matrices are set up exactly as the 3D frame sets them, unjittered (nothing resolves a TAA
     * jitter here; a movie's sample jitter still applies), so every pass that reads them -- the grid, the
     * sprite rectangles, the particles -- sees what it sees in 3D.
     */
    private _renderFrame2D(scene: Scene): void {
        if (!scene.activeCamera) return;
        this._view.camera = scene.activeCamera.camera;
        this._view.camera.resize(this._renderWidth, this._renderHeight);
        // What this view draws and is lit by, and its sun; the sky's sun, once for every view of the frame.
        this._view.skySun = resolveSkySun(scene.lights);
        this._applyViewLayers(scene, this._view.camera);
        this._view.scene = scene;
        // Display-referred: pre-exposure 1 (and the exposure 1, `AutoExposure.resolveExposure`).
        this._autoExposure.beginFrame(true);
        // The render clock, for what runs on it in 2D: light flicker, particle wind, custom materials' time.
        this._wind.advanceWindTime();
        this._wind.prepareWindField(scene);
        lightFlickerClock.time = this._view.windTime;
        // Streamed levels and live pictures (a video on a sprite), as the 3D frame takes them, before anything binds one.
        this.pumpTextures();
        this._ensureScreenPanoramas(scene);
        this._sky.panoramas.sweep(this._view.frameIndex);

        this._passes.scope('prepare.view');
        this._view.taaJitterActive = false;
        this._projection.updateJitter();
        const view = this._view.camera.viewMatrix;
        const proj = this._view.camera.projectionMatrix;
        mat4.multiply(this._view.viewProj, proj, view);
        this._visibility.frustum.setFromViewProjection(this._view.viewProj);
        if (this._view.movieJitter) mat4.multiply(this._jitteredCameraProj, this._projection.jitterMatrix, proj);
        else mat4.copy(this._jitteredCameraProj, proj);
        mat4.multiply(this._jitteredViewProj, this._jitteredCameraProj, view);
        mat4.invert(this._view.invViewProj, this._jitteredViewProj);
        this._projection.uvConsuming(this._view.invViewProj, this._view.invViewProj);
        mat4.invert(this._view.invViewProjStable, this._view.viewProj);
        this._projection.uvConsuming(this._view.invViewProjStable, this._view.invViewProjStable);
        // No occlusion is decided here; clearing the volumes keeps a 3D frame's verdicts from hiding sprites.
        this._visibility.updateOcclusionVolumes(scene);
        this._temporal.motionBlurWillRun = false;
        this._temporal.velocityProducedThisFrame = false;
        this._overlays.overlayDrawn = false;
        this._passes.endScope();

        resetFrameStats();
        const _statsT0 = performance.now();

        // Particles step with no weather and no depth to collide against (no snapshot is taken in 2D).
        this._particlePasses.invalidateCollision();
        this._particlePasses.simulateParticles(scene, null);
        this._subsystems.ribbons.prepare(scene);
        // Pixel-perfect when the application's 2D camera asks for it, and never for a capture, a thumbnail or a movie,
        // which draw at their own size.
        const camera2D = isCamera2D(scene.activeCamera) ? scene.activeCamera : null;
        const pixel = camera2D && camera2D.pixelPerfect && !this._thumbnailMode && !this._subsystems.capture.presentTarget
            && !this._movie.active && !this._view.capturing ? camera2D : null;
        this._frame2D.render(scene, pixel);
        this._stats.checkGLErrors('scene2D');

        this._applyPostProcessing(scene);
        this._stats.checkGLErrors('post');

        // No previous view a 3D pass could reproject through: the next 3D frame starts its histories afresh.
        this._view.hasPrevViewProj = false;

        this._renderCameraPreview(scene);
        this._renderCameraOutputs(scene);

        this._passes.scope('frameEnd');
        this._servePictureReads();
        gpuProfiler.endFrame();
        cpuProfiler.endFrame();
        this._view.frameIndex++;
        frameStats.frameMs = performance.now() - _statsT0;
    }

    /** @deprecated Kept for compatibility — delegates to {@link screenshotOffscreen}. */
    public screenshot(scene: Scene, size: number = 256): Promise<string> {
        return this._capture.screenshotOffscreen(scene, size);
    }

    /**
     * Render `scene` offscreen at `size`x`size` as a base64 PNG with a TRANSPARENT background; the
     * visible canvas is never bound. See {@link Capture.screenshotOffscreen}.
     */
    public screenshotOffscreen(scene: Scene, size: number = 256): Promise<string> {
        // Not mid-movie: the square retarget would reallocate the movie's buffers and drop its histories.
        if (this._movie.active) return Promise.resolve('');
        return this._capture.screenshotOffscreen(scene, size);
    }

    /**
     * An equirectangular unwrap of a light probe's cubemap as a base64 PNG, for Studio's probe
     * inspector; '' if the probe is not baked yet. See {@link Capture.renderProbePreview}.
     */
    public renderProbePreview(probe: LightProbeNode, width: number = 256): Promise<string> {
        return this._capture.renderProbePreview(probe, width);
    }

    /**
     * Stop the work a scene left running in the renderer: its GI volumes (captures, bakes loading) and its light-probe
     * job. For a host that releases a scene to open another project in the same engine (CleoEngine.releaseScene);
     * without it the old scene's volumes and probe job stay registered, and a host showing their progress keeps
     * showing it.
     */
    public releaseSceneWork(): void {
        this._gi.releaseAll();
        this._capture.probes.releaseAll();
        this._subsystems.pointClouds.releaseAll();
        this._subsystems.splats.releaseAll();
        this._subsystems.volumeScans.releaseAll();
        this._subsystems.mapTiles.releaseAll();
        this._subsystems.elementEdges.releaseAll();
        this._subsystems.ribbons.releaseAll();
        this._outputs.releaseAll();
    }

    /**
     * The light-probe bake in progress, if any (render/probeBaker.ts): which probe, whether a full bake,
     * a relight or a filter, and how far through its steps (0..1). One runs at a time, a step a frame.
     */
    public get probeBakeProgress(): { probe: LightProbeNode; kind: 'bake' | 'relight' | 'filter'; fraction: number } | null {
        return this._capture.probes.progress;
    }



    /** Original forward pipeline: light all four material shaders and draw everything in one pass. */
    private _renderForward(scene: Scene, shadowLight: LightNode | null): void {
        this._lighting.resetForwardLighting(scene);
        this._lighting.setSunOnForward(this._view.sun);
        this._lighting.bindShadowsToForwardShaders();
        this._lighting.bindEnvToForwardShaders(scene);
        this._forward.renderScene(scene);
    }

    // Compile and register the runtime program for every custom material in the scene. Must run before
    // any pass, so `getShader(material.type)` never throws; a failure registers a magenta fallback.
    private _ensureCustomShaders(scene: Scene): void {
        // Not the landscape chunks one by one: they all wear their terrain's one material, checked once.
        for (const node of scene.modelsExceptTerrain) {
            // Every submesh material, not just the first: a merged model can carry a custom material on
            // one range, and a missing program makes getShader throw during the VAO/bind that follows.
            for (const mat of node.model.materials)
                if (mat instanceof CustomMaterial) ensureCustomShader(mat);
        }
        for (const landscape of scene.landscapes) {
            const mat = landscape.terrain.material;
            if (mat instanceof CustomMaterial) ensureCustomShader(mat);
        }
        // Screen-space post-process materials live on the active camera, not on meshes; and on the camera Studio's
        // preview card shows.
        const screenMats = scene.activeCamera?.screenMaterials;
        if (screenMats) for (const mat of screenMats) ensureCustomShader(mat);
        const cardMats = this._cameraPreview?.camera.screenMaterials;
        if (cardMats) for (const mat of cardMats) ensureCustomShader(mat);
        for (const camera of scene.cameras) if (camera.output) for (const mat of camera.screenMaterials) ensureCustomShader(mat);
    }

    /** The cubes read by the screen passes a frame can run: the view's camera's, the preview card's, every output camera's. */
    private _ensureScreenPanoramas(scene: Scene): void {
        const screenMats = scene.activeCamera?.screenMaterials;
        if (screenMats) for (const mat of screenMats) this._ensurePanoramaCubes(mat);
        const cardMats = this._cameraPreview?.camera.screenMaterials;
        if (cardMats) for (const mat of cardMats) this._ensurePanoramaCubes(mat);
        for (const camera of scene.cameras) if (camera.output) for (const mat of camera.screenMaterials) this._ensurePanoramaCubes(mat);
    }

    private _ensurePackedTextures(scene: Scene): void {
        const packer = TexturePacker.Instance;
        // Per submesh material — a merged model's second range has its own maps to channel-pack. Not the
        // landscape chunks: their terrain material's layers are synced per landscape just below
        // (`sync` has nothing to do for a 'terrain' material).
        for (const node of scene.modelsExceptTerrain)
            for (const mat of node.model.materials) { packer.sync(mat, this._view.frameIndex); this._ensurePanoramaCubes(mat); }
        // Each landscape draws its snow with the snowing weather volume's material that reaches it, baked
        // as one more layer of its surface arrays (render/weatherPack.ts `snowForLandscape`).
        for (const node of scene.landscapes) {
            const snow = this._thumbnailMode || scene.weatherVolumes.size === 0 ? null
                : snowForLandscape(scene.weatherVolumes, node.getBoundingBox());
            node.terrain.syncPackedLayers(this._view.frameIndex, this._terrainLayerTextureSize,
                snow?.snowMaterial ? { material: snow.snowMaterial, metresPerRepeat: snow.snowTiling } : null);
        }
        // Foliage prototypes (a landscape's plants, an Instanced Model's props) are not scene models, so they were
        // never synced: a foliage tree never got its ORM pack, nor its cutout's edge-padded colour. Every level of
        // every mesh layer, so a LOD switch never meets an unbaked material.
        const foliageLayers = collectFoliageLayers(scene, this._foliageLayerScratch);
        for (const layer of foliageLayers) {
            if (layer.kind !== 'mesh') continue;
            for (const level of layer.levels)
                for (const model of level.models)
                    for (const mat of model.materials) { packer.sync(mat, this._view.frameIndex); this._ensurePanoramaCubes(mat); }
        }
        // Billboard cards and baked impostors are bound by texture, not material, so their edge padding
        // is requested here, where no pass is open. Their alpha IS the cutout (0.5 in the shader), and
        // the background a capture leaves under it is black: unpadded, every mip averages that black
        // into the card's edge — the dark rim that made distant impostors look cut out with scissors.
        for (const layer of foliageLayers) {
            const card = layer.kind === 'billboard' ? layer.textureId : layer.billboardModel ? layer.billboardTextureId : null;
            // Not an octahedral atlas: the baker already dilated every frame inside its own tile, and
            // padding the whole sheet would bleed each view into its neighbours.
            if (card && card !== 'Null' && !layer.billboardOctahedral) packer.ensureDilated(card, 0.5, this._view.frameIndex);
        }
        // Decals sample the same packed ORM map a mesh wearing their material would.
        for (const decal of scene.decals) if (decal.material) packer.sync(decal.material, this._view.frameIndex);
        packer.sweep(this._view.frameIndex);
        // The other custom materials a frame can draw: a landscape's own, and the active camera's screen passes.
        for (const node of scene.landscapes) this._ensurePanoramaCubes(node.terrain.material);
        this._ensureScreenPanoramas(scene);
        // A Skybox showing a panorama (its own, or a Data Binding's): its cube, wrapped before the sky draws.
        const sky = (scene.skybox as SkyboxNode | null)?.shownPanoramaId;
        if (sky) this._sky.panoramas.ensure(sky, this._view.frameIndex);
        this._sky.panoramas.sweep(this._view.frameIndex);
    }

    /**
     * Wrap the panorama each of a custom material's cubemap uniforms names onto its cube, before any
     * pass binds the material (render/panoramaCubes.ts). Nothing to do for any other material.
     */
    private _ensurePanoramaCubes(mat: Material): void {
        if (!(mat instanceof CustomMaterial)) return;
        for (const u of mat.uniforms) {
            if (u.type !== 'samplerCube') continue;
            const id = mat.textures.get(u.name);
            if (id) this._sky.panoramas.ensure(id, this._view.frameIndex);
        }
    }

    // ---------------------------------------------------------------------------------------------
    // Deferred pipeline
    // ---------------------------------------------------------------------------------------------

    private _renderDeferred(scene: Scene, shadowLight: LightNode | null): void {
        // 1. Rasterize all opaque lit geometry into the G-buffer.
        this._passes.scope('geometry');
        this._geometry.geometryPass(scene);
        this._stats.checkGLErrors('geometry');
        // 1'. Point clouds, into the same G-buffer, then their eye-dome lighting over it (render/pointClouds.ts).
        const points = this._subsystems.pointClouds;
        if (points.hasPoints && this._passes.beginPass('pointClouds')) {
            points.gBufferPass();
            if (this._passes.beginPass('pointClouds.edl')) points.edlPass();
            this._stats.checkGLErrors('pointClouds');
        }
        // 1''. Maps' ground, likewise (render/mapTiles.ts): lit with everything else below.
        if (this._subsystems.mapTiles.hasTiles && this._passes.beginPass('mapTiles')) {
            this._subsystems.mapTiles.gBufferPass();
            this._stats.checkGLErrors('mapTiles');
        }
        // BOTH counters, not just `objects`: instanced foliage bumps only `instances`, and a landscape
        // whose only deferred geometry is grass would otherwise lose its AO.
        const gBufferHasGeometry = frameStats.objects > 0 || frameStats.instances > 0 || frameStats.pointsDrawn > 0 || frameStats.mapTilesDrawn > 0;
        // 1a. Surface decals, resolved into the G-buffer before anything reads it — SSIL occludes the
        // decal's normal and the lighting pass shades its albedo like the surface's own.
        if (this._decals.surfaceDecals.length > 0 && gBufferHasGeometry && this._passes.beginPass('decals')) {
            this._decals.surfaceDecalPass();
            this._stats.checkGLErrors('decals');
        }
        // 1b. Screen-space ambient occlusion and bounce light from the G-buffer and last frame's light.
        this._ssil.ssaoProducedThisFrame = false;
        if (this._ssil.ssaoEnabled && !this._view.wide && gBufferHasGeometry && this._passes.beginPass('ssao')) {
            this._ssil.ssilPass();
            this._ssil.ssaoProducedThisFrame = true;
        }
        // 1c. Screen-space reflections from the same G-buffer and the same copy of last frame's light.
        //     Perspective cameras only: an orthographic view reflects along parallel rays the march does
        //     not model, and the 2D scenes that use one have nothing glossy to reflect in.
        this._ssr.ssrProducedThisFrame = false;
        //     Nor in a preview pane: it reflects last frame's light, which a preview does not have.
        if (this._ssr.ssrEnabled && gBufferHasGeometry && this._view.camera.type !== 'orthographic'
            && !this._view.preview && this._passes.beginPass('ssr'))
            this._ssr.ssrProducedThisFrame = this._ssr.ssrPass();
        // 1d. GI Volumes: the volumes' irradiance at every pixel, the most specific indirect diffuse.
        this._gi.producedThisFrame = false;
        if (gBufferHasGeometry && this._passes.beginPass('gi')) this._gi.resolve(scene);
        // 2. Light the G-buffer in a single fullscreen pass into the scene FBO.
        this._passes.scope('lighting');
        this._lighting.deferredLightingPass(scene, shadowLight);
        this._stats.checkGLErrors('deferredLighting');
        // 2a. The Subsurface extra's screen-space scattering, over the lit image before anything forward draws on
        //     it: only when the lighting pass handed it the Subsurface pixels' diffuse light (render/subsurface.ts).
        if (this._subsurface.activeThisFrame) {
            if (this._passes.beginPass('subsurface')) {
                this._subsurface.apply();
                this._stats.checkGLErrors('subsurface');
            }
            this._subsurface.activeThisFrame = false;
            this._passes.scope('lighting');
        }
        // 3. Forward passes (skybox, transparent, sprites, outlines, gizmos) into the scene FBO.
        this._forward.renderForwardOverlay(scene, shadowLight);
        this._stats.checkGLErrors('forwardOverlay');
        this._passes.endScope();
    }

    /**
     * The sky light's current coefficients, or null before the first projection lands. Read-only, for
     * inspection: Studio's sky-light panel and the landscape builder's finite/non-zero gate.
     */
    public get skyLightSH(): Float32Array | null {
        return this._sky.skySHValid ? this._sky.skySH : null;
    }

    /**
     * Drop any accumulated temporal history. Call on a camera cut, scene change, or anything else
     * that makes last frame's image meaningless — otherwise the accumulation buffer smears the old
     * view across the new one, for the ~16 frames it takes the clouds to refresh every Bayer slot and
     * for as long as TAA, or the smoke-and-fire volumes, keep finding history to blend.
     */
    public invalidateTemporalHistory(): void {
        this._cutEpoch++;
        // Motion blur reprojects through LAST frame's view-projection, so after a cut it would streak the
        // whole first frame by the jump between the two cameras. Without a previous frame it simply skips.
        this._view.hasPrevViewProj = false;
        this._clouds.cloudHistory.invalidate();
        this._temporal.taaHistory.invalidate();
        this._fluids.fluidHistory.invalidate();
        this._fluids.invalidateBatches();
        this._ssil.ssilHistoryFrame = -1;
        this._ssr.invalidate();
        this._radiance.invalidate();
        this._fog.invalidate();
    }

    /**
     * Declare a camera cut: the next frame shares nothing with this one, so every temporal effect (TAA,
     * motion blur, clouds, SSR, SSIL, fog) starts fresh instead of smearing across it. Switching the active
     * camera, or a large jump, is detected by itself; call this for a cut the detector cannot see (a small
     * jump on the same camera).
     */
    public cut(): void {
        this.invalidateTemporalHistory();
    }

    // --- Movie render (src/sequencer/movie/) -----------------------------------------------------

    /**
     * Bumped by every temporal invalidation: a camera cut, a teleport, a resize. A movie frame's mean
     * restarts on a change between its samples (render/movieCapture.ts).
     */
    public get cutEpoch(): number { return this._cutEpoch; }

    /** The largest movie side this device can draw (its texture limit). */
    public get maxMovieSize(): number { return device.capabilities.maxTextureSize; }

    /** True between {@link beginMovie} and {@link endMovie}. */
    public get movieActive(): boolean { return this._movie.active; }
    /**
     * Raises of the quality settings that live on scene nodes (render/nodeQuality.ts: the clouds' march, the god
     * rays, the fluid volumes), read at render time so the nodes are never edited; null for their own. A
     * high-fidelity still (captureStill, quality 'max') sets it for its renders and puts it back.
     */
    public get nodeQuality(): NodeQualityOverride | null { return this._view.nodeQuality; }
    public set nodeQuality(o: NodeQualityOverride | null) { this._view.nodeQuality = o; }

    /**
     * Start drawing a movie: every frame at `width` x `height` into a target of its own (the canvas is
     * left alone), averaged over the samples {@link setMovieSample} declares. For the duration every
     * program builds before the frame that needs it (no stand-ins), the exposure meter is read every
     * frame, and foliage admits every cell it should at once. {@link endMovie} puts it all back.
     */
    public beginMovie(width: number, height: number): void {
        if (this._movie.active) this.endMovie();
        const max = this.maxMovieSize;
        if (!(width >= 1 && height >= 1) || width > max || height > max)
            throw new Error(`A movie frame of ${width}x${height} is outside what this device can draw (1..${max})`);
        this._movieRestore = {
            readInterval: this._autoExposure.readInterval,
            admit: this._foliage.foliageAdmitPerFrame,
            blocking: shaderStats.blockingCompiles,
        };
        this._autoExposure.readInterval = 1;
        this._foliage.foliageAdmitPerFrame = 0;
        shaderStats.blockingCompiles = true;
        this._programs.compileQueue.drain();
        this._movie.begin(width, height);
        if (this.deviceReady) this._resizeBuffers(this._renderWidth, this._renderHeight);
    }

    /** Back to the canvas, with everything {@link beginMovie} changed restored. */
    public endMovie(): void {
        if (!this._movie.active) return;
        this._movie.end();
        this._view.movieJitter = null;
        const restore = this._movieRestore;
        this._movieRestore = null;
        if (restore) {
            this._autoExposure.readInterval = restore.readInterval;
            this._foliage.foliageAdmitPerFrame = restore.admit;
            shaderStats.blockingCompiles = restore.blocking;
        }
        if (this.deviceReady) this._resizeBuffers(this._renderWidth, this._renderHeight);
        this.resize();
    }

    /**
     * Which sample of how many the next render is, and its sub-pixel offset in pixels (null: none). A
     * one-sample frame resolves straight into the movie's target; a longer one on its last sample.
     */
    public setMovieSample(sample: number, samples: number, jitter: [number, number] | null): void {
        this._movie.samples = Math.max(1, Math.floor(samples));
        this._movie.sample = Math.min(this._movie.samples - 1, Math.max(0, Math.floor(sample)));
        this._view.movieJitter = jitter ? [jitter[0], jitter[1]] : null;
    }

    /** Auto exposure jumps to its last reading instead of easing there (a movie's warm-up). */
    public snapExposure(): void { this._autoExposure.snap(); }

    /** True when the last render resolved a finished movie frame, ready for {@link readMovieFrame}. */
    public get movieFramePresented(): boolean { return this._movie.framePresented; }

    /** The finished movie frame: tightly packed RGBA, top row first. */
    public readMovieFrame(): Promise<Uint8Array> { return this._movie.readFrame(); }

    /**
     * Resolves when nothing a frame shows is still on its way: every pending program compiled, every
     * texture decoded, the exposure meter's reading landed. Gives up after `timeoutMs` (false), so a
     * texture that never arrives cannot hang a movie.
     */
    public async whenAssetsReady(timeoutMs = 30000): Promise<boolean> {
        this._programs.compileQueue.drain();
        let timer: ReturnType<typeof setTimeout> | null = null;
        const timeout = new Promise<false>(resolve => { timer = setTimeout(() => resolve(false), timeoutMs); });
        const ready = (async () => {
            await TextureManager.Instance.whenLoaded();
            await this._autoExposure.pendingRead;
            return true as const;
        })();
        try {
            return await Promise.race([ready, timeout]);
        } finally {
            if (timer) clearTimeout(timer);
        }
    }

    /**
     * True when no lighting work is half done: GI volumes loaded and their sweeps finished, no light-probe
     * job in flight, and no sky bake, prefilter or projection between steps. A movie renders the same
     * moment again until this holds, so each frame shows its light converged rather than catching up.
     */
    public get lightingSettled(): boolean {
        return this._gi.settled && this._capture.probes.progress === null && this._sky.settled;
    }

    private readonly _ssrForward: number[] = [0, 0, 0, 0];

    /** What a forward material's `cleoScreenReflection` marches with: [steps, thickness, max distance, on]. */
    private _ssrForwardParams(): readonly number[] {
        const p = this._ssrForward, ssr = this._ssr;
        p[0] = ssrStepCount(ssr.ssrSteps);
        p[1] = Math.max(0.001, ssr.ssrThickness);
        p[2] = Math.max(0.01, ssr.ssrMaxDistance);
        p[3] = ssr.ssrEnabled && ssr.supported ? 1 : 0;
        return p;
    }

    /**
     * The resolution the copy of last frame's light is kept at: the largest any of its readers wants, or
     * 0 when neither SSIL nor SSR runs (and the copy is then not taken at all).
     */
    private get _radianceScale(): number {
        const ssil = this._ssil.ssaoEnabled ? this._ssil.ssaoResolutionScale : 0;
        const ssr = this._ssr.ssrEnabled && this._ssr.supported && this._deferred ? this._ssr.ssrResolutionScale : 0;
        return Math.max(ssil, ssr);
    }

    // --- Shared helpers ---------------------------------------------------------------------------

    // Size the render path is currently targeting: the offscreen square while capturing a thumbnail,
    // the canvas otherwise. Everything in the frame (camera aspect, texel sizes) must read these rather
    // than the canvas, or a capture would be framed for the viewport it is deliberately bypassing.
    // In a split layout, one pane: every view of the frame renders at the pane's size.
    private get _renderWidth(): number {
        if (this._outputSize) return this._outputSize[0];
        if (this._capture.presentTarget) return this._capture.presentTarget.width;
        if (this._movie.active) return this._movie.width;
        if (this._panesLive) return Math.max(1, Math.round(this._paneRects[0].w * this._renderScale));
        return Math.max(1, Math.round(this._canvas.width * this._renderScale));
    }
    private get _renderHeight(): number {
        if (this._outputSize) return this._outputSize[1];
        if (this._capture.presentTarget) return this._capture.presentTarget.height;
        if (this._movie.active) return this._movie.height;
        if (this._panesLive) return Math.max(1, Math.round(this._paneRects[0].h * this._renderScale));
        return Math.max(1, Math.round(this._canvas.height * this._renderScale));
    }

    /**
     * The CSS height of the view being drawn — the pane in a split layout, else the canvas — which sprite
     * size caps (Studio's icons) measure against. Canvas pixels are CSS pixels (`resize`).
     */
    private get _viewCssHeight(): number {
        if (this._outputSize) return this._outputSize[1];
        return this._panesLive ? this._paneRects[0].h : this._canvas.clientHeight;
    }

    // --- Studio's camera preview card (render/cameraPreview.ts) -------------------------------------

    /** The card Studio asked for, or null. */
    private _cameraPreview: CameraPreviewSpec | null = null;
    /** Its picture, larger than it shows and with a mip chain (`cameraPreviewTargetSize`). Null until first drawn. */
    private _cameraPreviewTarget: Framebuffer | null = null;
    /** Its post chain's buffers: its camera's chain, not the panes' or the editing view's. */
    private readonly _cameraPreviewPostPool = new FramebufferPool();
    /**
     * Its exposure: metered and adapted to what its camera sees, apart from the editing view's. Replaced, not reset,
     * for another camera: a readback still in flight lands in the old one.
     */
    private _cameraPreviewExposure = new ExposureViewState();
    /** The sphere its sun shadow is fit round, reused. */
    private readonly _cameraPreviewSphere = { center: vec3.create(), radius: 0 };
    /** Whether the card was drawn this frame: its meter is read at the end of it. */
    private _cameraPreviewDrawn = false;

    /**
     * Show `spec.camera`'s picture on Studio's camera preview card, or nothing (`null`). Each frame, after the editing
     * view and any split panes, the renderer asks `spec.place` where the card goes, draws the camera there as the
     * application will draw it (its aspect, render and light layers, post chain and screen materials, its own exposure
     * and sun shadow; no editor-owned node or Studio chrome), and puts the picture on the canvas. It leaves out what
     * keeps history (TAA, motion blur, clouds, volumetric fog, SSR and SSIL accumulation, fluids) as the panes do, and
     * takes the editing view's model and terrain detail, texture streaming and spot and point shadows.
     * @experimental
     */
    public setCameraPreview(spec: CameraPreviewSpec | null): void {
        const was = this._cameraPreview;
        this._cameraPreview = spec;
        if (spec && was && spec.camera === was.camera) return;
        // Another camera, or none: its exposure starts over, and a closed card frees what it held.
        for (const fbo of this._cameraPreviewExposure.exposureFBOs) fbo.destroy();
        this._cameraPreviewExposure = new ExposureViewState();
        if (!spec) {
            this._cameraPreviewTarget?.destroy();
            this._cameraPreviewTarget = null;
            this._cameraPreviewPostPool.destroy();
            this._shadows.releaseViewShadows();
        }
    }

    /**
     * The camera the card shows, or null.
     * @experimental
     */
    public get cameraPreviewCamera(): CameraNode | null { return this._cameraPreview?.camera ?? null; }

    /**
     * The camera preview card (`setCameraPreview`), after the panes: placed by Studio in the editing view, drawn through
     * the preview path as its camera's application view (FrameView.feed), and put on the canvas there.
     */
    private _renderCameraPreview(scene: Scene): void {
        this._cameraPreviewDrawn = false;
        const spec = this._cameraPreview;
        if (!spec || this._thumbnailMode || this._movie.active || this._view.capturing || this._capture.presentTarget) return;
        const node = spec.camera;
        // Not a camera of another scene, nor the one the editing view already looks through.
        if (node.scene !== scene || node.markForRemoval || node === scene.activeCamera) return;
        const width = Math.round(spec.width), height = Math.round(spec.height);
        if (!(width > 0 && height > 0)) return;
        // Where it goes, with the matrices the editing view was drawn with this frame (restored after any pane).
        const view = this._panesLive && this._layout ? this._paneRects[this._layout.primary]
            : { x: 0, y: 0, w: this._canvas.width, h: this._canvas.height };
        if (!view) return;
        let at: { x: number; y: number } | null = null;
        try {
            at = spec.place({ width: view.w, height: view.h, viewProj: this._view.viewProj });
        } catch (e) {
            Logger.error(e, 'Renderer');
        }
        if (!at || width > view.w || height > view.h) return;

        // A flat 2D scene's camera is drawn at a size of its own, a whole multiple of its reference resolution, as a
        // camera output is; a 3D one through the frame's buffers.
        const camera2D = this._view.flat2D && isCamera2D(node) ? node : null;
        const [tw, th] = camera2D ? cameraPreviewSize2D(width, height, camera2D.referenceResolution, camera2D.viewZoom)
            : cameraPreviewTargetSize(width, height, this._renderWidth, this._renderHeight);
        let target = this._cameraPreviewTarget;
        if (!target) target = this._cameraPreviewTarget = new Framebuffer({ colorTextureOptions: { mipMap: true }, depth: false });
        if (target.width !== tw || target.height !== th) target.create(tw, th);

        // As before a pane: what the frame recorded goes first, so this view's queue writes land after its draws.
        this._passes.flushFrameEncoder(true);
        this._passes.setViewScope('cameraPreview');
        try {
            if (this._view.flat2D) this._renderAtSize(scene, node, tw, th, this._cameraPreviewExposure, target);
            else {
                this._feedView = { width: spec.width, height: spec.height, exposure: this._cameraPreviewExposure, pool: this._cameraPreviewPostPool };
                if (isCamera2D(node)) node.fitView(spec.width, spec.height);
                this._withPreviewState(scene, node.camera, target, null, false, () => this._renderPreviewView(scene), node);
            }
        } finally {
            this._feedView = null;
            this._passes.endScope();
            this._passes.setViewScope(null);
        }
        this._cameraPreviewDrawn = true;
        this._passes.generateMipsAfterRender(target.colors[0]);

        // Onto the canvas at its place in the editing view, kept inside it.
        const x = Math.round(view.x + Math.min(Math.max(at.x, 0), view.w - width));
        const y = Math.round(view.y + Math.min(Math.max(at.y, 0), view.h - height));
        const screen = this._passes.screenTarget();
        const pass = this._passes.beginFullscreenPass(screen, 'paneBlit', false);
        pass.setViewport(...paneViewport({ x, y, w: width, h: height }, screen.height, device.capabilities.conventions.originTopLeft));
        this._fullscreen.bind(pass, 'screen', ScreenProgram, [target.colors[0]]);
        this._passes.drawFullscreen(pass);
        this._passes.endFullscreenPass(pass);
    }

    // --- Split viewport (render/viewLayout.ts) ----------------------------------------------------

    /** The split Studio asked for, or null for one view filling the canvas. */
    private _layout: ViewLayout | null = null;
    /** Its panes in canvas pixels, recomputed with the canvas size. */
    private _paneRects: PaneRect[] = [];
    /**
     * Whether the split applies to the frame being drawn: a layout is set and the frame is not the flat
     * 2D one, which always fills the canvas. Decided at the top of `render()`.
     */
    private _panesLive = false;
    /** The internal size must follow a split change: re-check it at the next `render()`. */
    private _paneSizeDirty = false;

    /**
     * Split the canvas into panes (see render/viewLayout.ts), or `null` for one view filling it. The
     * primary pane always shows `scene.activeCamera` with the full frame; Studio moves focus by
     * pinning another camera and naming its pane primary. A layout of one pane is the same as null.
     */
    public setViewLayout(layout: ViewLayout | null): void {
        const next = isSplitLayout(layout)
            ? { ...layout, panes: layout.panes.map(p => ({
                camera: p.camera, realtime: p.realtime, ...(p.culling ? { culling: { ...p.culling } } : {}), ...(p.main ? { main: true } : {}),
            })) }
            : null;
        // The culling view's ghost meshes are only kept while some pane shows it.
        if (!next?.panes.some(p => anyPaneCulling(p.culling))) this._overlays.releaseCullGhosts();
        const prev = this._layout;
        if (!prev !== !next || (prev && next && (prev.cols !== next.cols || prev.rows !== next.rows)))
            this._paneSizeDirty = true;
        this._layout = next;
        this._layoutPaneRects();
        const count = next ? next.panes.length : 0;
        for (let i = count; i < this._paneTargets.length; i++) this._paneTargets[i]?.destroy();
        this._paneTargets.length = Math.min(this._paneTargets.length, count);
        this._paneHasImage.length = this._paneTargets.length;
        this._paneDrawnAt.length = Math.min(this._paneDrawnAt.length, count);
        this._paneDirty.length = count;
        this.markViewsDirty();
    }

    /**
     * Redraw preview pane `index` (every pane when omitted) soon. Studio calls this when the scene
     * changes; a pane that redraws only on change also redraws when its own camera moves or its size
     * changes, and once a second regardless (`PANE_TRICKLE_MS`), which catches what nothing signals: a
     * shader that finished compiling, a texture that streamed in. At most one such pane redraws per frame
     * (see `_renderPreviews`).
     */
    public markViewsDirty(index?: number): void {
        if (index === undefined) this._paneDirty.fill(true);
        else if (index >= 0 && index < this._paneDirty.length) this._paneDirty[index] = true;
    }

    /** Each preview pane's last image, in its own 8-bit target at the pane's size (see `_blitPanes`). */
    private readonly _paneTargets: (Framebuffer | null)[] = [];
    /** Whether each pane target holds an image yet: a fresh one is uninitialized memory. */
    private readonly _paneHasImage: boolean[] = [];
    /** Which preview panes redraw at their next chance. */
    private readonly _paneDirty: boolean[] = [];
    /** Each preview pane's camera matrix as last drawn, to tell when it moved. */
    private readonly _paneViewProj: mat4[] = [];
    private readonly _paneScratch = mat4.create();
    /** When each preview pane last redrew (render clock), for the trickle and the round-robin. */
    private readonly _paneDrawnAt: number[] = [];
    private static readonly PANE_TRICKLE_MS = 1000;
    /** The pane target the preview being drawn resolves into; null outside a preview. */
    private _previewTarget: Framebuffer | null = null;
    /** A preview's own post chain buffers (see `_applyPostProcessing`). */
    private readonly _previewPostPool = new FramebufferPool();
    /** The editing view's culling matrix as last seen, and how many frames it has held still since. */
    private readonly _editingCullSeen = mat4.create();
    private _editingStillFrames = 0;
    /**
     * Frames a culling view keeps redrawing after the editing camera stops: GPU occlusion verdicts come
     * back a frame or more after the view that asked for them.
     */
    private static readonly CULL_SETTLE_FRAMES = 3;
    /** The editing view's detail eye, kept across the camera preview card, which draws from its own. */
    private readonly _previewSavedEye = vec3.create();
    /** The editing view's matrices, kept across a preview. */
    private readonly _previewSaved = {
        viewProj: mat4.create(), invViewProj: mat4.create(), invStable: mat4.create(),
        jitteredCam: mat4.create(), jitteredView: mat4.create(),
    };

    /**
     * What the split viewport's own buffers hold, for the memory estimate: the pane images and the previews' post pool;
     * the camera preview card's image, post pool and shadow map; and the camera outputs' buffers.
     */
    private _viewBytes(): number {
        let bytes = this._previewPostPool.byteSize + this._cameraPreviewPostPool.byteSize + this._outputs.byteSize;
        if (this._cameraPreviewTarget) for (const c of this._cameraPreviewTarget.colors) bytes += c.byteSize;
        const cardShadow = this._shadows.viewShadowFBO;
        if (cardShadow) bytes += cardShadow.texture.byteSize;
        for (const fbo of this._paneTargets) {
            if (!fbo) continue;
            for (const c of fbo.colors) bytes += c.byteSize;
            if (fbo.depth) bytes += fbo.depth.byteSize;
        }
        return bytes;
    }

    private _ensurePaneTarget(index: number, width: number, height: number): Framebuffer {
        let fbo = this._paneTargets[index];
        if (!fbo) {
            fbo = new Framebuffer({ colorTextureOptions: { mipMap: false }, depth: false });
            this._paneTargets[index] = fbo;
        }
        if (fbo.width !== width || fbo.height !== height) {
            fbo.create(width, height);
            this._paneHasImage[index] = false;
            this._paneDirty[index] = true;
        }
        return fbo;
    }

    /**
     * The preview panes of a split layout (render/viewLayout.ts): the scene again through each pane's own
     * camera, in the same frame, after the editing view has drawn and presented. A preview reuses the
     * frame's screen-sized targets (every pane renders at the same size) and resolves into its pane's own
     * image, which `_blitPanes` puts on the canvas every frame — so a pane that redraws only on change
     * keeps showing its last image in between.
     *
     * A preview keeps no temporal history and touches none: it runs with `FrameView.preview` set, which
     * every subsystem with per-camera state checks (no TAA phase, motion blur, clouds, volumetric fog,
     * fluids, SSR or SSIL accumulation; no metering; the editing view's exposure, LOD and foliage choices).
     * The cascades are refit for each preview camera and redrawn whole at the editing view's next frame.
     */
    private _renderPreviews(scene: Scene): void {
        const layout = this._layout;
        if (!this._panesLive || !layout || this._thumbnailMode || this._movie.active || this._view.capturing) return;
        const now = renderNow();
        // The editing view's frustum, kept for the culling view: each preview builds its own into
        // `visibility.frustum`. `viewProj` is still the editing view's (unjittered) here.
        this._visibility.editingFrustum.setFromViewProjection(this._view.viewProj);
        this._visibility.editingCamera = this._view.camera;
        // A pane showing the editing view's culling changes whenever the editing camera moves, and for a
        // few frames after it stops, while the occlusion queries it asked for come back.
        if (!mat4.exactEquals(this._editingCullSeen, this._view.viewProj)) {
            mat4.copy(this._editingCullSeen, this._view.viewProj);
            this._editingStillFrames = 0;
        } else if (this._editingStillFrames < Renderer.CULL_SETTLE_FRAMES) {
            this._editingStillFrames++;
        }
        const cullingMoves = this._editingStillFrames < Renderer.CULL_SETTLE_FRAMES;
        // Realtime panes redraw every frame. Of the others, at most ONE a frame: the one that has waited
        // longest of those that are dirty or past the trickle. So a gizmo drag that dirties every preview
        // each frame costs the editing view plus one preview, the previews taking turns, rather than all of
        // them at once; and the trickle never lands three previews on one frame.
        let onChange = -1, onChangeAge = -1;
        const draw: number[] = [];
        for (let i = 0; i < layout.panes.length; i++) {
            if (i === layout.primary) continue;
            const node = layout.panes[i].camera;
            const rect = this._paneRects[i];
            if (!node || !rect) continue;
            this._ensurePaneTarget(i, rect.w, rect.h);
            const camera = node.camera;
            camera.resize(this._renderWidth, this._renderHeight);
            mat4.multiply(this._paneScratch, camera.projectionMatrix, camera.viewMatrix);
            const seen = this._paneViewProj[i] ??= mat4.create();
            if (!mat4.exactEquals(seen, this._paneScratch)) {
                mat4.copy(seen, this._paneScratch);
                this._paneDirty[i] = true;
            }
            if (cullingMoves && anyPaneCulling(layout.panes[i].culling)) this._paneDirty[i] = true;
            if (layout.panes[i].realtime) { draw.push(i); continue; }
            const age = now - (this._paneDrawnAt[i] ?? -Infinity);
            const due = this._paneDirty[i] || !this._paneHasImage[i] || age >= Renderer.PANE_TRICKLE_MS;
            if (due && age > onChangeAge) { onChange = i; onChangeAge = age; }
        }
        if (onChange >= 0) draw.push(onChange);
        for (const i of draw) {
            const camera = layout.panes[i].camera!.camera;
            const target = this._paneTargets[i]!;
            this._paneDirty[i] = false;
            // Submit what the frame recorded so far before the preview writes a single buffer. On WebGPU
            // `writeBuffer`/`writeTexture` land on the queue when called, ahead of every draw still in the
            // encoder: the preview's light grid, instance buffers and overlay instances would replace the
            // editing view's under its own recorded draws, and a buffer grown here would be destroyed
            // while those draws still reference it.
            this._passes.flushFrameEncoder(true);
            // Its cost on rows of its own (`preview.*` in the profiler), apart from the editing view's.
            this._passes.setViewScope('preview');
            try {
                this._withPreviewState(scene, camera, target, layout.panes[i].culling ?? null, i === mainPaneOf(layout),
                    () => this._renderPreviewView(scene));
            } finally {
                this._passes.endScope();
                this._passes.setViewScope(null);
            }
            this._paneHasImage[i] = true;
            this._paneDrawnAt[i] = now;
        }
        const refit = draw.length > 0;
        // The cascades now hold the last preview's fit: the editing view redraws every layer next frame.
        if (refit) this._shadows.requestFullUpdate();
        this._blitPanes(layout);
    }

    /**
     * Where this frame measures detail from (FrameView.lodEye): the camera, or for an orthographic camera
     * `Camera.detailDistance` ahead of it, the depth of what it frames.
     */
    private _updateLodEye(): void {
        const camera = this._view.camera, eye = this._view.lodEye, p = camera.position;
        vec3.copy(eye, p);
        const ahead = camera.type === 'orthographic' ? camera.detailDistance : 0;
        if (!(ahead > 0)) return;
        // Forward is the negated third row of the view matrix (it is the inverse rotation).
        const v = camera.viewMatrix;
        eye[0] = p[0] - v[2] * ahead;
        eye[1] = p[1] - v[6] * ahead;
        eye[2] = p[2] - v[10] * ahead;
    }

    /**
     * Swap the frame view to a preview camera for `body`, and back, with everything it must not keep.
     * `culling` is what of the editing view's culling the preview shows (FrameView.previewCulling). `feed` is the camera
     * node Studio's camera preview card shows (FrameView.feed), drawn as the application will draw it: its own exposure
     * (`_cameraPreviewExposure`, metered and adapted apart from the editing view's), its detail eye, its sun shadow.
     */
    private _withPreviewState(scene: Scene, camera: Camera, target: Framebuffer | null, culling: PaneCulling | null, main: boolean, body: () => void,
                              feed: CameraNode | null = null): void {
        const view = this._view, saved = this._previewSaved;
        const editingCamera = view.camera, editingMain = view.mainPane;
        const hadPrev = view.hasPrevViewProj, jitter = view.taaJitterActive;
        // The editing view's layers and sun, and its sun's shadow state: a preview draws and lights by its own camera's.
        const renderMask = view.renderMask, lightMask = view.lightMask, sun = view.sun;
        const baked = view.bakedLighting, sky = view.skyLighting;
        const shadowLight = this._shadows.shadowLight, shadowsActive = this._shadows.shadowsActive;
        // The card's: the editing view's exposure and detail eye, which it replaces with its own.
        const exposure = view.exposure;
        vec3.copy(this._previewSavedEye, view.lodEye);
        mat4.copy(saved.viewProj, view.viewProj);
        mat4.copy(saved.invViewProj, view.invViewProj);
        mat4.copy(saved.invStable, view.invViewProjStable);
        mat4.copy(saved.jitteredCam, this._jitteredCameraProj);
        mat4.copy(saved.jitteredView, this._jitteredViewProj);
        view.preview = true;
        view.mainPane = main;
        view.previewCulling = anyPaneCulling(culling) ? culling : null;
        view.camera = camera;
        view.hasPrevViewProj = false;
        view.taaJitterActive = false;
        view.feed = feed;
        this._applyViewLayers(scene, camera);
        this._previewTarget = target;
        try {
            const state = this._feedView?.exposure;
            if (feed && state) {
                // Its exposure: where it last stood, or the editing view's the first time, until its own meter reads.
                if (state.exposureFBOs.length === 0) {
                    state.exposureFBOs = [new Framebuffer({ colorTextureOptions: { mipMap: false } }),
                                          new Framebuffer({ colorTextureOptions: { mipMap: false } })];
                    for (const fbo of state.exposureFBOs) fbo.create(1, 1);
                    state.lastSceneExposure = exposure;
                }
                view.exposure = state.lastSceneExposure;
                this._autoExposure.withViewState(state, body);
            } else {
                body();
            }
        } finally {
            if (feed) this._shadows.endViewShadows();
            view.exposure = exposure;
            vec3.copy(view.lodEye, this._previewSavedEye);
            view.feed = null;
            view.renderMask = renderMask;
            view.lightMask = lightMask;
            view.sun = sun;
            view.bakedLighting = baked;
            view.skyLighting = sky;
            this._shadows.shadowLight = shadowLight;
            this._shadows.shadowsActive = shadowsActive;
            view.preview = false;
            view.mainPane = editingMain;
            view.previewCulling = null;
            view.camera = editingCamera;
            view.hasPrevViewProj = hadPrev;
            view.taaJitterActive = jitter;
            mat4.copy(view.viewProj, saved.viewProj);
            mat4.copy(view.invViewProj, saved.invViewProj);
            mat4.copy(view.invViewProjStable, saved.invStable);
            mat4.copy(this._jitteredCameraProj, saved.jitteredCam);
            mat4.copy(this._jitteredViewProj, saved.jitteredView);
            this._previewTarget = null;
            this._projection.updateJitter();
        }
    }

    /**
     * One preview pane, or the camera preview card, under `_withPreviewState`: the 3D frame's per-camera half, with
     * nothing temporal.
     */
    private _renderPreviewView(scene: Scene): void {
        const camera = this._view.camera;
        if (this._view.feed && camera.wide) { this._renderWideView(scene); return; }
        // The card is drawn at its own aspect (the application's), into the frame's buffers: its present resizes it.
        const card = this._view.feed ? this._feedView : null;
        if (card) camera.resize(card.width, card.height);
        else camera.resize(this._renderWidth, this._renderHeight);
        // No TAA phase (`taaJitterActive` is off), so the jitter is the identity and the raster matrices
        // are the camera's own.
        this._projection.updateJitter();
        this._setPreviewMatrices(camera);
        this._subsystems.splats.beginView();
        this._subsystems.volumeScans.beginView();
        this._subsystems.mapTiles.beginView();

        // The editing view's per-pass flags, reset for this view: no camera hole, no velocity or blur, and
        // an overlay buffer this view clears on its own first draw.
        this._materials.updateCameraHole(scene);
        this._temporal.motionBlurWillRun = false;
        this._temporal.velocityProducedThisFrame = false;
        this._overlays.overlayDrawn = false;

        // The card measures detail (foliage admission, its dissolves) from its own camera.
        if (card) this._updateLodEye();
        // The plants the editing view admitted, as this frustum sees them, packed before any pass opens. The card's:
        // the ones its own camera admits.
        this._foliage.preparePreview(scene);
        // The cascades, refit around this camera for ITS sun (its Lit by layers may pick another light than the
        // editing view's): the lighting pass picks a layer by THIS view's depth.
        const shadowLight = this._viewShadowLight();
        this._shadows.shadowLight = shadowLight;
        this._shadows.shadowsActive = false;
        if (card) {
            // The card's sun shadow: one map of its own, round the part of its view shadows reach (ShadowPasses
            // beginViewShadows), so the editing view keeps its staggered cascades.
            if (shadowLight && this._shadows.shadowsEnabled && this._passes.beginPass('shadows.cascades')) {
                const sphere = cameraPreviewShadowSphere(camera, camera.ratio, this._shadows.shadowDistance, this._cameraPreviewSphere);
                this._shadows.beginViewShadows(scene, shadowLight, sphere.center, sphere.radius);
            }
        } else if (shadowLight && this._shadows.shadowsEnabled && this._passes.beginPass('shadows.cascades')) {
            this._shadows.requestFullUpdate();
            this._shadows.renderCascades(scene, shadowLight);
            this._shadows.shadowsActive = true;
            this._shadows.shadowMapsDirty = true;
        }
        this._passes.scope('lightGrid');
        this._lighting.buildLightGrid(scene);
        this._passes.endScope();
        this._decals.collectDecals(scene);
        this._decals.decalReceiverPass(scene);
        if (this._deferred) this._renderDeferred(scene, shadowLight);
        else this._renderForward(scene, shadowLight);
        this._subsystems.mapTiles.exactPass();
        this._applyPostProcessing(scene);
    }

    /** The frame view's matrices and culling frustum for `camera`, unjittered: a view drawn beside the frame's own. */
    private _setPreviewMatrices(camera: Camera): void {
        const view = camera.viewMatrix, proj = camera.projectionMatrix;
        mat4.multiply(this._view.viewProj, proj, view);
        this._visibility.frustum.setFromViewProjection(this._view.viewProj);
        mat4.copy(this._jitteredCameraProj, proj);
        mat4.multiply(this._jitteredViewProj, this._jitteredCameraProj, view);
        mat4.invert(this._view.invViewProj, this._jitteredViewProj);
        this._projection.uvConsuming(this._view.invViewProj, this._view.invViewProj);
        mat4.invert(this._view.invViewProjStable, this._view.viewProj);
        this._projection.uvConsuming(this._view.invViewProjStable, this._view.invViewProjStable);
    }

    // --- Wide Cameras (render/wideView.ts) -----------------------------------------------------------

    private readonly _wideView: WideView;
    /** Which of a Wide Camera's views is being drawn, counting from the one ahead. */
    private _wideIndex = 0;
    private readonly _everywhereView = mat4.create();

    /** A view-projection holding everything within `camera`'s reach, whichever way it lies: what a Wide Camera's frame prepares. */
    private _everywhere(camera: Camera): mat4 {
        const r = camera.far, p = camera.position, m = this._everywhereView;
        mat4.ortho(m, -r, r, -r, r, -r, r);
        return mat4.translate(m, m, [-p[0], -p[1], -p[2]]);
    }

    /** The screen's picture while the active camera is a Wide Camera, in place of the flat view's scene and post chain. */
    private _renderWideFrame(scene: Scene): void {
        const node = scene.activeCamera!, movieJitter = this._view.movieJitter;
        this._view.movieJitter = null;
        this._feedView = { width: this._renderWidth, height: this._renderHeight, exposure: null, pool: this._postPool };
        try {
            this._withPreviewState(scene, node.camera, null, null, true, () => this._renderWideView(scene), node);
        } finally {
            this._feedView = null;
            this._view.movieJitter = movieJitter;
        }
    }

    /**
     * A Wide Camera's picture, under `_withPreviewState`: the scene once for each direction the picture needs, each
     * through buffers of the camera's Face Size, joined into the live scene buffer, and one post chain over the whole.
     * The views share an exposure (metered ahead) and one sun shadow map round the camera, so no seam shows between them.
     */
    private _renderWideView(scene: Scene): void {
        const view = this._view, camera = view.camera, feed = this._feedView!;
        const lens = camera.wide!, size = Math.min(lens.faceSize, device.capabilities.maxTextureSize);
        const outer = this._outputSize, width = this._renderWidth, height = this._renderHeight;
        camera.resize(feed.width, feed.height);
        this._projection.updateJitter();
        this._setPreviewMatrices(camera);
        this._temporal.motionBlurWillRun = false;
        this._temporal.velocityProducedThisFrame = false;
        this._overlays.overlayDrawn = false;
        this._updateLodEye();

        const shadowLight = this._viewShadowLight();
        this._shadows.shadowLight = shadowLight;
        this._shadows.shadowsActive = false;
        if (shadowLight && this._shadows.shadowsEnabled && this._passes.beginPass('shadows.cascades'))
            this._shadows.beginViewShadows(scene, shadowLight, camera.position, Math.min(camera.far, this._shadows.shadowDistance));

        const buffers = this._outputs.buffers(size, size, view.frameIndex, true);
        view.wide = 'face';
        try {
            this._wideView.faces(lens, feed.width / feed.height).forEach((face, index) => {
                // As before a pane: this view's queue writes land after the draws of the one before.
                this._passes.flushFrameEncoder(true);
                const live = this._viewTargets();
                let color: Texture, depth: Texture;
                buffers.exchange(live);
                this._outputSize = [size, size];
                this._wideIndex = index;
                try {
                    this._passes.setViewport(size, size);
                    if (!buffers.sized) { this._sizeTargets(size, size); buffers.sized = true; }
                    view.camera = this._wideView.faceCamera(camera, face, size);
                    this._projection.updateJitter();
                    this._setPreviewMatrices(view.camera);
                    this._subsystems.splats.beginView();
                    this._subsystems.volumeScans.beginView();
                    this._subsystems.mapTiles.beginView();
                    this._materials.updateCameraHole(scene);
                    this._foliage.preparePreview(scene);
                    this._passes.scope('lightGrid');
                    this._lighting.buildLightGrid(scene);
                    this._passes.endScope();
                    this._decals.collectDecals(scene);
                    this._decals.decalReceiverPass(scene);
                    if (this._deferred) this._renderDeferred(scene, shadowLight);
                    else this._renderForward(scene, shadowLight);
                    color = this._targets.scene.colors[0];
                    depth = this._targets.scene.depth;
                } finally {
                    view.camera = camera;
                    this._outputSize = outer;
                    buffers.exchange(live);
                    this._passes.setViewport(width, height);
                }
                this._wideView.join(camera, face, size, color, depth, index === 0);
            });
            view.wide = 'joined';
            this._projection.updateJitter();
            this._setPreviewMatrices(camera);
            this._forward.copySceneDepth();
            this._applyPostProcessing(scene);
        } finally {
            view.wide = null;
        }
    }

    // --- Cameras that draw into Render Textures (render/cameraOutputs.ts) ----------------------------

    private readonly _outputs = new CameraOutputs();
    /** The size of the picture being drawn into a Render Texture, or null: what every pass then draws at. */
    private _outputSize: readonly [number, number] | null = null;
    /** The view `FrameView.feed` is drawn as: its aspect, its exposure (null: the frame's own) and its post chain's buffers. */
    private _feedView: { width: number; height: number; exposure: ExposureViewState | null; pool: FramebufferPool } | null = null;

    /**
     * Draw the cameras whose Render Texture is due a picture (CameraNode.output), each as the application would show it
     * on screen (FrameView.feed): its layers, post chain, own exposure and own sun shadow, without what keeps history
     * (TAA, motion blur, volumetric clouds and fog, screen-space reflections). After every view of the frame, at the
     * texture's size, through buffers of that size, so what it costs is what the picture's size costs; and through an
     * image of its own, so a camera may see the screen that shows it, a frame late.
     */
    private _renderCameraOutputs(scene: Scene): void {
        this._outputs.drawn.length = 0;
        if (this._thumbnailMode || this._view.capturing || this._capture.presentTarget) return;
        const frame = this._view.frameIndex;
        // Read for the page (a UI image showing it): seen as much as anything drawn with it.
        for (const id of TextureManager.Instance.pictureReads()) {
            const read = TextureManager.Instance.renderTexture(id);
            if (read) read.lastDrawn = frame;
        }
        const due = this._outputs.choose(scene, frame, this._movie.active);
        if (due.length === 0) { this._outputs.sweep(frame); return; }
        const movieJitter = this._view.movieJitter;
        this._view.movieJitter = null;
        this._passes.setViewScope('cameraOutput');
        try {
            for (const { node, texture, state } of due) {
                const width = texture.width, height = texture.height;
                // As before a pane: what was recorded goes first, so this view's queue writes land after its draws.
                this._passes.flushFrameEncoder(true);
                // Drawn into itself: that is not something on screen showing it.
                const seen = texture.lastDrawn;
                const picture = this._renderAtSize(scene, node, width, height, state.exposure);
                const target = device.createRenderTarget({ label: 'cameraOutput', colorViews: [texture.attachmentView] });
                const pass = this._passes.beginFullscreenPass(target, 'present', true, undefined, false);
                this._fullscreen.bind(pass, 'screen', ScreenProgram, [picture.colors[0]]);
                this._passes.drawImageAndEnd(pass);
                this._passes.generateMipsAfterRender(texture);
                texture.lastDrawn = seen;
                node.captured();
                state.drawnAt = frame;
                this._outputs.drawn.push(state);
            }
        } finally {
            this._passes.endScope();
            this._passes.setViewScope(null);
            this._view.movieJitter = movieJitter;
        }
        this._outputs.sweep(frame);
    }

    /**
     * Draw `node`'s view as the application would show it, at `width` x `height`, through buffers of that size: into
     * `into`, or into those buffers' own picture. Returns the one drawn. What the frame recorded has to have gone first.
     */
    private _renderAtSize(scene: Scene, node: CameraNode, width: number, height: number, exposure: ExposureViewState,
                          into: Framebuffer | null = null): Framebuffer {
        const buffers = this._outputs.buffers(width, height, this._view.frameIndex);
        const picture = into ?? buffers.picture;
        const live = this._viewTargets();
        buffers.exchange(live);
        this._outputSize = [width, height];
        this._feedView = { width, height, exposure, pool: buffers.postPool };
        try {
            this._passes.setViewport(width, height);
            if (!buffers.sized) { this._sizeTargets(width, height); buffers.sized = true; }
            node.aim();
            if (isCamera2D(node)) node.fitView(width, height);
            this._withPreviewState(scene, node.camera, picture, null, false,
                () => this._view.flat2D ? this._renderFlatOutput(scene, node) : this._renderPreviewView(scene), node);
        } finally {
            this._outputSize = null;
            this._feedView = null;
            buffers.exchange(live);
            this._passes.setViewport(this._renderWidth, this._renderHeight);
        }
        return picture;
    }

    /** The Render Textures the page asked for (TextureManager.readRenderTexture), read back once their pictures are submitted. */
    private _servePictureReads(): void {
        if (this._thumbnailMode || [...TextureManager.Instance.pictureReads()].length === 0) return;
        this._passes.flushFrameEncoder(true);
        TextureManager.Instance.servePictureReads();
    }

    /** One output of a flat 2D scene, under `_withPreviewState`: the 2D frame's per-camera half (`_renderFrame2D`). */
    private _renderFlatOutput(scene: Scene, node: CameraNode): void {
        const camera = this._view.camera;
        camera.resize(this._renderWidth, this._renderHeight);
        this._projection.updateJitter();
        this._setPreviewMatrices(camera);
        this._temporal.motionBlurWillRun = false;
        this._overlays.overlayDrawn = false;
        this._frame2D.render(scene, isCamera2D(node) && node.pixelPerfect ? node : null);
        this._applyPostProcessing(scene);
    }

    /**
     * Every buffer of the view's size a view beside the frame's writes, for it to swap for its own (`ViewBuffers`).
     * Not those only the frame's own view writes: the temporal histories, the velocity, reflection, cloud and fluid
     * buffers.
     */
    private _viewTargets(): Framebuffer[] {
        const t = this._targets, d = this._decals, s = this._subsystems;
        const each = [t.scene, t.sceneDepth, t.gBuffer, t.overlay, t.refraction, this._ssil.ssaoFBO, this._ssil.ssaoBlurFBO,
            ...this._post.bloomMips, this._post.outlineMaskFBO, this._post.outlineRowsFBO, ...this._post.localExposure.targets,
            d.dBufferFBO, d.gBufferCopyFBO, d.decalReceiverFBO, d.decalExclusionFBO, this._subsurface.split, this._subsurface.temp,
            ...s.transparentFog.targets, ...s.splats.viewTargets, ...s.volumeScans.viewTargets, ...s.mapTiles.viewTargets, ...s.elementEdges.viewTargets,
            ...this._gi.viewTargets, ...this._frame2D.viewTargets];
        return each.filter((fbo): fbo is Framebuffer => !!fbo);
    }

    /**
     * Every preview pane's last image onto its rectangle of the canvas, every frame, after the editing
     * view's present (which cleared the canvas). The swap chain keeps nothing from the frame before, so a
     * pane that did not redraw is put back from its own target.
     */
    private _blitPanes(layout: ViewLayout): void {
        let pass: RenderPassEncoder | null = null;
        let height = 0;
        for (let i = 0; i < layout.panes.length; i++) {
            if (i === layout.primary || !this._paneHasImage[i]) continue;
            const target = this._paneTargets[i], rect = this._paneRects[i];
            if (!target || !rect) continue;
            if (!pass) {
                const screen = this._passes.screenTarget();
                height = screen.height;
                pass = this._passes.beginFullscreenPass(screen, 'paneBlit', false);
            }
            pass.setViewport(...paneViewport(rect, height, device.capabilities.conventions.originTopLeft));
            this._fullscreen.bind(pass, 'screen', ScreenProgram, [target.colors[0]]);
            this._passes.drawFullscreen(pass);
        }
        if (pass) this._passes.endFullscreenPass(pass);
    }

    /** The current split, or null. A copy. */
    public get viewLayout(): ViewLayout | null {
        return this._layout ? { ...this._layout, panes: this._layout.panes.map(p => ({ ...p })) } : null;
    }

    /** The primary (editing) pane of the current split, in canvas pixels; null without a split. */
    public get editingPaneRect(): PaneRect | null {
        const rect = this._layout ? this._paneRects[this._layout.primary] : undefined;
        return rect ? { ...rect } : null;
    }

    /** Pane `index` of the current split, in canvas (= CSS) pixels from the canvas's top left; null without one. */
    public paneRect(index: number): PaneRect | null {
        const rect = this._layout ? this._paneRects[index] : undefined;
        return rect ? { ...rect } : null;
    }

    private _layoutPaneRects(): void {
        this._paneRects = this._layout
            ? paneRects(this._canvas.width, this._canvas.height, this._layout.cols, this._layout.rows)
            : [];
    }

    /** The viewport element had no area at the last `resize()`; see there and in `render`. */
    private _viewportEmpty = false;

    /** True while capturing an offscreen thumbnail: backgrounds are skipped and the present writes coverage alpha. */
    private get _thumbnailMode(): boolean { return this._capture.presentTarget !== null; }

    /**
     * Every pipeline this session has built, as recipes (shaderOptimizer/pipelineRecipes.ts). Studio
     * hands them to publish, which writes them into `config.graphics.pipelines` for the player to warm.
     */
    public pipelineRecipes(): PipelineRecipe[] {
        // The particle renderer's own pipelines too, which it warms itself (PipelineCache.particleWarmer).
        return [...this._pipelines.recipes(), ...this._particlePasses.pipelineRecipes()];
    }

    /**
     * Build the programs `names` asks for (logical names, programUsage.ts: what a scene uses) that the boot left
     * out, linked side by side, before the frames that draw with them: a lazy boot's ({@link RendererConfig.lazyPrograms})
     * catching up with the project it opens. Anything it misses still builds on first use. Resolves with how many
     * it built; on WebGPU, where building a program compiles nothing, that costs nothing either.
     */
    public ensurePrograms(names: Iterable<string>, onProgress?: (done: number, total: number) => void,
                          signal?: AbortSignal): Promise<number> {
        if (!this.deviceReady) return Promise.resolve(0);
        return this._programs.ensurePrograms(names, onProgress, signal);
    }

    /** Whether the boot built only the core and editor programs ({@link RendererConfig.lazyPrograms}). */
    public get lazyPrograms(): boolean { return this._programs.lazy; }

    /**
     * Build the config's recorded pipelines ahead of use (or `recipes`, as `pipelineRecipes` gives them:
     * a publish recorded from a Studio session), off the main thread (WebGPU's
     * `createRenderPipelineAsync`), so the first frame that draws each one finds it ready. Resolves when
     * all are done; a no-op on WebGL2. See PipelineCache.warm.
     */
    public warmPipelines(onProgress?: (done: number, total: number) => void, recipes?: unknown): Promise<number> {
        return this._pipelines.warm(onProgress, recipes === undefined ? undefined : parseRecipes(recipes), this._deviceOwner.signal);
    }

    /**
     * Detect a camera CUT — a teleport or a switch to a different camera node — and drop EVERY
     * temporal history, each of which would otherwise reproject from a dead view.
     *
     * Called once per frame, from `_renderFrame`. It used to hang off the cloud pass, which meant it
     * never ran at all in a scene with no cloud node — fine while clouds were the only temporal
     * effect, and not fine now. The two cannot simply be stacked either: this ends by capturing the
     * camera state, so a second caller would leave the first comparing against a state recorded
     * microseconds earlier, which always passes.
     *
     * Deliberately NOT a comparison of view-projection elements: those scale with world position, so
     * no threshold separates a teleport from a fast dolly far from the origin. Both tests are
     * scale-free — a view-direction jump, and camera movement as a fraction of a reference distance.
     */
    /**
     * The view being drawn takes `camera`'s render layers: what it draws (`FrameView.renderMask`), what lights it
     * (`lightMask`), the sun it shades with (render/viewSun.ts) and how much baked and sky light it sees.
     */
    private _applyViewLayers(scene: Scene, camera: Camera): void {
        const view = this._view;
        // A shader sweep draws everything the scene can, on every layer, so each material asks for its pipeline.
        view.renderMask = this._visibility.sweeping ? -1 : camera.renderMask;
        view.lightMask = camera.lightMask;
        view.sun = resolveViewSun(scene.lights, view.lightMask);
        view.bakedLighting = camera.bakedLighting;
        view.skyLighting = camera.skyLighting;
    }

    /** The view's sun when it casts and shadows are on, else null: what the cascades are rendered for. */
    private _viewShadowLight(): LightNode | null {
        const sun = this._view.sun;
        return sun && sun.castShadows ? sun : null;
    }

    private _detectTemporalCut(scene: Scene): void {
        if (this._view.camera !== this._lastTemporalCamera) {
            // The commonest cut there is: switching cameras in Studio, or to a cutscene camera.
            this._lastTemporalCamera = this._view.camera;
            this._lastTemporalLayers[0] = this._view.renderMask;
            this._lastTemporalLayers[1] = this._view.lightMask;
            this.invalidateTemporalHistory();
            this._captureTemporalCameraState();
            return;
        }
        // So is the same camera changing what it draws or is lit by: night-vision goggles going on relight the whole
        // picture, and every history would ghost the old one into it.
        const layers = this._lastTemporalLayers;
        if (layers[0] !== this._view.renderMask || layers[1] !== this._view.lightMask) {
            layers[0] = this._view.renderMask;
            layers[1] = this._view.lightMask;
            this.invalidateTemporalHistory();
            this._captureTemporalCameraState();
            return;
        }

        const pos = this._view.camera.position;
        const view = this._view.camera.viewMatrix;
        // Camera forward is the negated third row of the view matrix (it is the inverse rotation).
        const fx = -view[2], fy = -view[6], fz = -view[10];

        const prev = this._prevTemporalCamPos;
        const prevF = this._prevTemporalCamFwd;
        const moved = Math.hypot(pos[0] - prev[0], pos[1] - prev[1], pos[2] - prev[2]);
        const facing = fx * prevF[0] + fy * prevF[1] + fz * prevF[2];

        // The reference scale for "did we move a lot". The shadowed range bounded by the far plane —
        // roughly the distance at which a screen-space displacement stops being reprojectable at all —
        // because the cloud layer this used to measure against does not exist in most scenes. When
        // there IS a cloud layer it can only TIGHTEN the bound, so the old behaviour is preserved
        // exactly rather than approximated.
        let reference = Math.max(1, Math.min(this._view.camera.far, this._shadows.shadowDistance));
        const clouds = scene.volumetricClouds;
        if (clouds) {
            const slabMid = clouds.baseAltitude + clouds.thickness * 0.5;
            reference = Math.min(reference, Math.max(1, Math.abs(slabMid - pos[1])));
        }

        if (facing < Renderer.TEMPORAL_CUT_COS_ANGLE ||
            moved > reference * Renderer.TEMPORAL_CUT_MOVE_FRACTION)
            this.invalidateTemporalHistory();

        this._captureTemporalCameraState();
    }

    /** The render and light masks the temporal cut last saw (see `_detectTemporalCut`). */
    private readonly _lastTemporalLayers: [number, number] = [-1, -1];

    private _captureTemporalCameraState(): void {
        const pos = this._view.camera.position;
        const view = this._view.camera.viewMatrix;
        vec3.set(this._prevTemporalCamPos, pos[0], pos[1], pos[2]);
        vec3.set(this._prevTemporalCamFwd, -view[2], -view[6], -view[10]);
    }

    public resize(): void {
        if (!this._viewport) return;
        const width = this._viewport.clientWidth, height = this._viewport.clientHeight;
        // A viewport with no area — a panel hidden behind another tab, or collapsed — leaves the canvas
        // as it was. Shrinking the canvas to 0x0 makes the browser rebuild the WebGPU swap chain at an
        // empty size, which Dawn reports as an error by itself; `render` skips frames meanwhile.
        this._viewportEmpty = width === 0 || height === 0;
        if (this._viewportEmpty) return;
        this._canvas.width = width;
        this._canvas.height = height;
        this._layoutPaneRects();

        if (!this.deviceReady) return;
        // Re-establish the surface configuration. Not needed for the resize itself — the swap chain
        // tracks the canvas — but this method also runs after Studio re-parents the canvas.
        device.reconfigureSurface();
        // A movie draws at its own size, whatever the viewport does meanwhile: reallocating would only
        // throw its temporal histories away. `endMovie` resizes to the canvas again.
        if (this._movie.active) return;
        // Internal buffers follow renderScale; the canvas stays native so the present pass upscales.
        this._resizeBuffers(this._renderWidth, this._renderHeight);

        Logger.info(`Resized to ${this._canvas.width}x${this._canvas.height} (internal ${this._renderWidth}x${this._renderHeight})`, 'Runtime', { flush: true });
    }

    /**
     * Resize every screen-space buffer to `width`x`height`, WITHOUT touching `_canvas.width/height` —
     * reassigning those clears the visible canvas. Shadow-map, IBL and BRDF buffers are sized
     * independently of the viewport and left alone.
     */
    private _resizeBuffers(width: number, height: number): void {
        this._passes.setViewport(width, height);

        this._sizeTargets(width, height);
        // Only once allocated; `_decals.decalTarget` sizes them on first use.
        this._decals.dBufferFBO?.resize(width, height);
        this._decals.gBufferCopyFBO?.resize(width, height);
        this._decals.decalReceiverFBO?.resize(width, height);
        this._decals.decalExclusionFBO?.resize(width, height);
        this._targets.refraction?.resize(width, height);
        const mbK = TemporalPasses.MOTION_BLUR_TILE;
        this._targets.velocity.resize(width, height);
        this._temporal.velocityTileFBO.resize(Math.ceil(width / mbK), Math.ceil(height / mbK));
        this._temporal.velocityNeighborFBO.resize(Math.ceil(width / mbK), Math.ceil(height / mbK));
        // A resize invalidates the previous-frame camera transform; skip blur for one frame. It also
        // reallocates every attachment (Framebuffer.create deletes and recreates), so every temporal
        // history now points at uninitialized memory — not merely a stale image.
        this._view.hasPrevViewProj = false;
        this.invalidateTemporalHistory();
        // The pool has no resize of its own: every slot it holds was built for the OLD extent, and the
        // next compile asks for the new one. Releasing here rather than reallocating keeps the "a
        // resize hands back uninitialized memory" contract above true of the chain buffers too.
        this._postPool.destroy();
        this._previewPostPool.destroy();
        this._cameraPreviewPostPool.destroy();
        // A quality change comes through here too, and resizes the ambient occlusion's buffers against the view's.
        if (!this._capture.presentTarget) this._outputs.dropBuffers();
        // Every pane's image is now framed for the old size; redraw them all.
        this.markViewsDirty();
    }

    /** The buffers every view of the scene needs, at `width` x `height`: the frame's, or a camera output's own set. */
    private _sizeTargets(width: number, height: number): void {
        this._targets.scene.resize(width, height);
        this._targets.sceneDepth.resize(width, height);
        this._targets.gBuffer.resize(width, height);
        const aw = Math.max(1, Math.round(width * this._ssil.ssaoResolutionScale));
        const ah = Math.max(1, Math.round(height * this._ssil.ssaoResolutionScale));
        this._ssil.ssaoFBO.resize(aw, ah);
        this._ssil.ssaoBlurFBO.resize(aw, ah);
        this._post.createBloomMips(width, height);
        this._post.outlineMaskFBO.resize(width, height);
        this._targets.overlay.resize(width, height);   // in lockstep with the scene target; see EditorOverlays._overlayTarget
    }

    public set viewport(viewport: HTMLElement) {
        // Off whatever holds it now: the old host, or nothing (its host was taken out of the page, as when
        // Studio closes a project and mounts the next one's viewport).
        if (this._canvas.parentElement) this._canvas.remove();
        this._viewport = viewport
        this._viewport.appendChild(this._canvas);
        // Size to the new host immediately: `preInitialize`'s `resize()` no-ops when there is no
        // viewport yet, and both hosts await `initialize()` before calling this. Without it the
        // screen-space framebuffers stay 0x0 with no attachments until some later window resize.
        if (this.deviceReady) this.resize();
    }

    /**
     * The graphics device, as the RHI describes it. An escape hatch for tooling, not for engine code.
     */
    public get device(): Device { return this._deviceOwner.current ?? device; }

    /** One selected node, or none: {@link setSelectedNodes} with that node alone. */
    public setSelectedNode(nodeId: string | null): void {
        this.setSelectedNodes(nodeId ? [nodeId] : [], nodeId);
    }

    /**
     * The nodes Studio has selected. Each is outlined (with everything under it) and exempt from culling, like a
     * single selection; `primary`, the one the inspector and gizmo act on, is outlined brighter than the rest.
     * `primary` defaults to the last id, and is added to the set when missing from it.
     */
    public setSelectedNodes(nodeIds: readonly string[], primary?: string | null): void {
        const main = primary === undefined ? (nodeIds.length ? nodeIds[nodeIds.length - 1] : null) : primary;
        const ids = new Set(nodeIds);
        if (main) ids.add(main);
        this._selectedNodeId = main;
        this._selectedNodeIds = ids;
        this._selectedParts = null;
    }

    /**
     * Parts of models Studio has selected (a model tab's Parts): each outlined as {@link setSelectedNodes} would
     * outline its node, except that a part listing `submeshes` is outlined in those sub-meshes (index ranges)
     * of that model alone. `primary` is outlined brighter, and may be one sub-mesh of a model whose others are
     * selected too. The parts' nodes are the selected nodes, so they stay exempt from culling.
     */
    public setSelectedParts(parts: readonly SelectedPart[], primary?: SelectedPart | null): void {
        const main = primary === undefined ? (parts.length ? parts[parts.length - 1] : null) : primary;
        const same = (a: SelectedPart, b: SelectedPart) => a.nodeId === b.nodeId && (a.submeshes ?? []).join(',') === (b.submeshes ?? []).join(',');
        const list = main && !parts.some(p => same(p, main)) ? [...parts, main] : [...parts];
        this._selectedNodeId = main?.nodeId ?? null;
        this._selectedNodeIds = new Set(list.map(p => p.nodeId));
        this._selectedParts = list.length ? { parts: list, primary: main } : null;
    }

    /** The selected parts (see {@link setSelectedParts}), or null when the selection is plain nodes. */
    public get selectedParts(): { parts: readonly SelectedPart[]; primary: SelectedPart | null } | null { return this._selectedParts; }

    /**
     * The part under Studio's pointer, outlined thin with a faint fill (the part a click would select), or null.
     * Kept apart from the selection: setting one never changes the other.
     */
    public setHoveredPart(part: SelectedPart | null): void {
        this._hoveredPart = part;
    }

    /** The hovered part (see {@link setHoveredPart}). */
    public get hoveredPart(): SelectedPart | null { return this._hoveredPart; }

    /** The selected nodes (see {@link setSelectedNodes}). */
    public get selectedNodeIds(): ReadonlySet<string> { return this._selectedNodeIds; }

    /**
     * Studio's viewport icon (SpriteNode.editorIcon) under a point of the view `camera` last drew, in CSS pixels
     * from that view's top-left, as it was drawn: its clamped size, fanned out from icons on the same spot. The
     * nearest when several overlap, with its view depth so a caller can tell whether geometry hides it; null when
     * none is there. A collapsed stack of icons (the "+n" badge, {@link setEditorIconPointer}) has no owner and
     * `count` icons; a single icon's count is 1.
     */
    public editorIconAt(x: number, y: number, camera: Camera): { owner: Node | null; depth: number; count: number } | null {
        const hit = this._sprites.editorIconAt(x, y, camera);
        return hit ? { owner: hit.owner, depth: hit.depth, count: hit.count } : null;
    }

    /**
     * Where the pointer is over the view `camera` draws, in CSS pixels from its top-left, or null when it is over
     * none: viewport icons crowded on one spot collapse into a "+n" badge, which fans out while the pointer is on
     * it (and on the block it fanned out into).
     */
    public setEditorIconPointer(camera: Camera | null, x = 0, y = 0): void {
        this._sprites.setEditorIconPointer(camera, x, y);
    }

    /**
     * The texture of the "+n" badge a crowd of `count` viewport icons collapses into, or null while there is none
     * yet (the crowd is then fanned out). Unset, crowds always fan out.
     */
    public setEditorIconStackTexture(texture: ((count: number) => string | null) | null): void {
        this._sprites.editorIconStackTexture = texture;
    }

    /** Whether a crowd of viewport icons glides as it fans out and folds back into its "+n" badge (on), or jumps. */
    public setEditorIconMotion(on: boolean): void {
        this._sprites.editorIconMotion = on;
    }

    /** Show/hide Studio infinite grid overlay. Off by default (published builds never draw it). */
    public setGridVisible(visible: boolean): void {
        this._overlays.gridEnabled = visible;
    }

    /** Orient the grid: 'xz' = ground plane (3D perspective), 'xy' = front plane (2D orthographic). */
    public setGridPlane(plane: 'xz' | 'xy'): void {
        this._overlays.gridPlane = plane === 'xy' ? 1 : 0;
    }

    /**
     * Space the grid: its primary `cell` (per in-plane axis, starting at `origin`), the `fine` step it shows close up
     * and the `coarse` one far out, and the cells' `kind`: square (the default), isometric diamonds, or hexagons laid
     * as a tilemap lays them (`hexOrientation`, `hexOffset`, `hexSide`: cellMath's GridSpec). No argument puts back the
     * default 1 unit squares, 0.1 fine and 10 coarse; Studio's 2D view spaces it by the active tilemap's cells and the
     * art pixel.
     */
    public setGridSpacing(spacing?: {
        cell: [number, number]; origin?: [number, number]; fine?: [number, number]; coarse?: [number, number];
        kind?: 'orthogonal' | 'isometric' | 'hexagonal'; hexOrientation?: 'pointy' | 'flat';
        hexOffset?: 'odd-r' | 'even-r' | 'odd-q' | 'even-q'; hexSide?: number;
    }): void {
        const o = this._overlays;
        if (!spacing) { o.gridCell = [1, 1, 0, 0]; o.gridFine = [0.1, 0.1, 10, 10]; o.gridShape = [0, 0, 0, 0]; return; }
        const pos = (v: number, d: number) => (Number.isFinite(v) && v > 0 ? v : d);
        const cx = pos(spacing.cell[0], 1), cy = pos(spacing.cell[1], 1);
        const org = spacing.origin ?? [0, 0];
        o.gridCell = [cx, cy, Number.isFinite(org[0]) ? org[0] : 0, Number.isFinite(org[1]) ? org[1] : 0];
        const fine = spacing.fine ?? [cx / 10, cy / 10];
        const coarse = spacing.coarse ?? [cx * 10, cy * 10];
        o.gridFine = [pos(fine[0], cx / 10), pos(fine[1], cy / 10), pos(coarse[0], cx * 10), pos(coarse[1], cy * 10)];
        o.gridShape = gridShapeOf(spacing, cx, cy);
    }

    /**
     * Tilemap mode's hover glow on the grid: the cells within `radiusCells` of the cell centred at `point` glow in
     * `color` (rgb, a: strength), fading out by the distance in cells. Null turns it off.
     */
    public setGridHover(point: [number, number] | null, radiusCells: number = 3, color?: [number, number, number, number]): void {
        const o = this._overlays;
        o.gridHover = gridHoverOf(point, radiusCells);
        if (point && color) o.gridHoverColor = [color[0], color[1], color[2], color[3]];
    }

    private _applyPostProcessing(scene: Scene): void {
        // BEFORE the thumbnail branch below, so an offscreen capture gets the authored exposure rather
        // than the scene's last metered one. See `_autoExposure.resolveExposure`. Not for a preview pane:
        // it shows the editing view's exposure, and resolving at its eye would re-read the exposure
        // volumes there and could re-seed the adaptation. The camera preview card resolves its own, into its own
        // view state (`_withPreviewState`).
        if (!this._view.preview || this._view.feed) this._autoExposure.resolveExposure();

        // Thumbnail capture resolves straight into the offscreen target and stops — no post chain at
        // all. Those passes hard-write alpha=1, which would destroy the transparency below.
        if (this._capture.presentTarget) {
            // The coverage snapshot, taken HERE and nowhere earlier. Two reasons, and both are the
            // reason the capture path gets its own copy rather than reusing the one at the end of the
            // opaque draw:
            //
            //   * it has to include the TRANSPARENTS. They write depth in thumbnail mode precisely so
            //     they can be covered (`_forward.renderForwardOverlay`), and an alpha-cutout canopy is drawn
            //     in that queue -- a snapshot taken before it would cut a tree back to its trunk.
            //   * `Capture.presentThumbnail` was the ONLY place in the engine that sampled `_targets.scene.depth`
            //     directly. Every other depth consumer -- god rays, sky fog, the velocity chain --
            //     reads this snapshot instead, because sampling a texture that is still a live depth
            //     ATTACHMENT is the shape WebGL2 calls a feedback loop and leaves undefined.
            this._forward.copySceneDepth();
            this._capture.presentThumbnail();
            return;
        }

        const graph = this._buildPostGraph(scene);
        // Every node opens its own profiler scope, on both sides, exactly as `_passes.beginPass` did at each
        // call site before the chain became data. Without this the whole chain reports under whichever
        // scope happened to be open when it started — which is what the WebGL2 profiler times, so its
        // per-effect rows would all read zero while `present` absorbed the lot.
        //
        // `_passes.beginPass` can also REFUSE, and no node here may be refused: each one was already gated on
        // its own `_passEnabled` entry in `_buildPostGraph`, because skipping a pass that was going to
        // write the next chain buffer leaves the stage after it reading one nothing filled. The two
        // gates agree by construction; `tests/postEffectDefaults` is what keeps them agreeing.
        // A preview pane runs its chain from a pool of its own: sharing the editing view's would reshape
        // its slots every frame, and trimming it could destroy buffers that view's commands still use.
        // The camera preview card has one of its own too: its chain is its camera's, unlike the panes'.
        const pool = this._view.feed ? this._feedView!.pool : this._view.preview ? this._previewPostPool : this._postPool;
        graph.execute(pool, scope => this._passes.beginPass(scope as RenderPass));
        // Whatever the chain stopped asking for is released rather than left resident — the point of
        // pooling these instead of allocating one buffer per effect up front.
        pool.trim(graph.slots.length);
    }

    /**
     * The chain this view runs, resolved, with the camera it is the chain of and the materials its `material:N` entries
     * name: the active camera's, or the one a camera preview card or a camera output shows. Empty in a preview pane,
     * whose chain would be the active camera's (and its depth of field keeps a focus memo), and on a preview surface.
     */
    private _viewChain(scene: Scene): { camera: CameraNode | null; materials: readonly CustomMaterial[]; chain: PostChainEntry[] } {
        const camera = this._view.feed ?? (this._view.preview ? null : scene.activeCamera);
        if (!this._postProcessingAllowed || !camera) return { camera: null, materials: [], chain: [] };
        const materials = camera.screenMaterials ?? [];
        return { camera, materials, chain: resolvePostChain(camera.postChain, materials.length) };
    }

    /** What the flat 2D frame asks of the view's camera's own passes (Frame2DHost.ownPasses). */
    private _ownPasses2D(scene: Scene): { art: CustomMaterial[]; readsDepth: boolean } {
        const { materials, chain } = this._viewChain(scene);
        const art: CustomMaterial[] = [];
        let readsDepth = false;
        for (const entry of this._thumbnailMode ? [] : chain) {
            const index = entry.enabled ? materialIndexOf(entry.effect) : null;
            const material = index !== null ? materials[index] : null;
            if (!material) continue;
            if (/\bu_depth\b/.test(material.fragmentSource)) readsDepth = true;
            if (entry.resolution === 'art' && this._post.screenMaterialReady(material)) art.push(material);
        }
        return { art, readsDepth };
    }

    /**
     * Build this frame's post chain as a render graph.
     *
     * The ORDER comes from the active camera (`resolvePostChain`), not from the order these statements
     * happen to be written in — that is the whole change. What has NOT moved is the set of steps that
     * cannot be reordered, and they are not chain entries at all:
     *
     *   compose   the scene enters the chain. Motion blur IS this step when it runs, reconstructing
     *             the image out of `_targets.scene` and the velocity buffer while copying it in.
     *   exposure  meters `_targets.scene` BEFORE god rays or bloom put light into the chain. Metering after
     *             them makes exposure and bloom chase each other: bloom brightens the frame, the meter
     *             darkens the exposure, which moves bloom's display-referred threshold, and round again.
     *   present   the single display resolve. Last by definition.
     *
     * Every effect that PING-PONGS is gated here, at build time, rather than inside its own body. It
     * has to be: skipping a pass that was going to write the next buffer leaves the stage after it
     * reading one nothing has filled, and a framebuffer keeps its contents — so the frame would come
     * back holding the previous one rather than failing.
     */
    private _buildPostGraph(scene: Scene): CompiledGraph<Framebuffer> {
        const graph = new RenderGraphBuilder<Framebuffer>();

        // The chain's working format, and it has to stay `rgba16float`: these buffers carry linear HDR
        // radiance all the way to the present resolve, and their alpha channel is the bloom MASK rather
        // than coverage. `precision: 'high'` resolved to exactly this, float fallback included.
        const hdr: Omit<ResourceDesc, 'name' | 'lifetime'> = {
            size: { kind: 'render' }, format: 'rgba16float', colorAttachments: 1, depth: false,
        };

        // Two buffers to ping-pong between. Declared rather than owned: a frame whose chain is a single
        // in-place effect asks for one of them and never allocates the second.
        const composeA = graph.declare({ ...hdr, name: 'compose.a', lifetime: 'transient' });
        const composeB = graph.declare({ ...hdr, name: 'compose.b', lifetime: 'transient' });
        let src = composeA;
        const flip = (): ResourceId => (src === composeA ? composeB : composeA);

        // --- head: the scene enters the chain ----------------------------------------------------
        // The gate was decided at the top of the frame (`_temporal.motionBlurWillRun`) because the velocity
        // buffer is produced during the scene render. The second term is not redundant: the chain must
        // not run against a buffer that pass declined to fill.
        const blur = this._postProcessingAllowed
                     && this._temporal.motionBlurWillRun && this._temporal.velocityProducedThisFrame;
        // Captured, never `src` itself: `src` walks along the chain as the loop below adds stages, and
        // a closure over it would resolve to whichever buffer the chain ENDED on by the time the graph
        // runs — which is the last stage's output, not the head this pass is supposed to fill.
        const head = src;
        graph.addPass({
            id: 'compose', scope: blur ? 'motionBlur' : 'present', writes: [head],
            execute: ctx => {
                if (blur) { this._temporal.motionBlurPass(ctx.target(head)); return; }
                // The only `compose` label: the plain scene copy. PASS_LABEL_TO_SCOPE files it under
                // `present`, which is the scope this node already opened.
                const pass = this._passes.beginFullscreenPass(ctx.target(head).renderTarget, 'compose', true);
                this._fullscreen.bind(pass, 'screen', ScreenProgram, [this._targets.scene.colors[0]]);
                this._passes.drawFullscreenAndEnd(pass);
            },
        });

        // --- anchor: auto-exposure meters the scene, not the chain --------------------------------
        // Clamped: a backgrounded tab or a shader compile can produce a multi-second gap, and letting
        // that through would snap the exposure in one frame instead of easing. Not under a movie's clock,
        // whose step is exact (renderClock.ts).
        // Not in a preview pane, which shows the editing view's exposure: easing again would advance the
        // adaptation twice a frame, and its clock would hand the editing view's next ease a zero step. The camera
        // preview card eases its own (its own clock, in its own view state).
        if (!this._view.preview || this._view.feed) {
            const nowMs = renderNow();
            const exposureCap = renderClockOverridden() ? Infinity : 0.25;
            const dt = Math.min(exposureCap, Math.max(0, (nowMs - this._autoExposure.lastExposureMs) / 1000));
            this._autoExposure.lastExposureMs = nowMs;
            // The meter itself ran during the scene render (`_meterScene`, before the transparents); this node
            // only eases the exposure toward its last reading, so it touches no chain resource at all.
            if (this._autoExposure.adaptationActive() && this._passEnabled['exposure'])
                graph.addPass({ id: 'exposure', scope: 'exposure', execute: () => this._autoExposure.exposurePass(dt) });
        }

        // --- the reorderable middle ---------------------------------------------------------------
        // Skipped whole on a preview surface: `src` never advances, so the head the scene was composed
        // into is what `present` resolves, and no effect buffer is ever asked for — the pool allocates
        // nothing rather than allocating and then not drawing into it.
        // Skipped in a preview pane too. The camera preview card runs ITS camera's chain, as the application will (its
        // DoF focuses at once, PostEffects). See `_viewChain`.
        const { camera: postCamera, materials, chain: authored } = this._viewChain(scene);
        // A 2D camera's passes at its art resolution come first. A pixel-perfect frame has run them already, on its
        // small picture; in any other (the option off, a movie, the full 3D pipeline) they run here, counting in the
        // art pixels the view is fitted to, so a pattern sized by `u_resolution` is as coarse as the art either way.
        const camera2D = isCamera2D(postCamera) ? postCamera : null;
        const split = camera2D ? splitPostChain(authored) : null;
        const artDone = this._view.flat2D && this._frame2D.pixelPerfect;
        const chain = split ? [...(artDone ? [] : split.art), ...split.screen] : authored;
        const artSize = camera2D ? { resolution: [camera2D.layout.virtualWidth, camera2D.layout.virtualHeight] as [number, number] } : undefined;
        // A shader sweep frame (prepareShaders) runs the effects the project can switch on whatever their settings,
        // so their pipelines are built before the scene opens: one turned on in play (depth of field when aiming)
        // would otherwise compile on the spot. Any other effect, switched on later, has its pipelines built off the
        // main thread (PostEffects.stageReady): the chain passes it by until they are in, as a screen material's.
        const forced = (effect: SwitchableEffect) => this._sweepForces(effect);
        const ready = (stage: PostStage) => this._post.stageReady(stage);
        for (const entry of chain) {
            if (!entry.enabled) continue;
            const materialIndex = materialIndexOf(entry.effect);

            if (materialIndex !== null) {
                const material = materials[materialIndex];
                // Gated here rather than by the profiler switch at execute time, for the reason the
                // header gives: a skipped material pass would leave the next stage reading a buffer
                // nothing had written.
                if (!this._passEnabled['screenMaterials']) continue;
                // Not adding the pass leaves the chain's source buffer as this stage's result, so the passes
                // that follow still compose (a program that did not build, a pipeline still being built).
                if (!this._post.screenMaterialReady(material)) continue;
                const art = entry.resolution === 'art' ? artSize : undefined;
                const from = src, to = flip();
                graph.addPass({
                    id: entry.effect, scope: 'screenMaterials', reads: [from], writes: [to],
                    execute: ctx => this._post.screenMaterialPass(
                        scene, material, ctx.read(from), ctx.target(to), art),
                });
                src = to;
                continue;
            }

            if (entry.effect === 'godRays') {
                // In place: the shafts are composited ADDITIVELY into the buffer they are read against,
                // so this neither consumes nor produces a chain stage. `readWrites` is what tells the
                // pool it may not lend that buffer to anything live at the same moment.
                if (this._view.wide || !this._passEnabled['godRays'] || !scene.skyAtmosphere?.godRaysEnabled || this._view.flat2D) continue;
                const inPlace = src;
                // Half res, and its own resource rather than a standing buffer. It used to borrow
                // `_blur_FBOs[0]` under the argument that bloom "runs after god rays and overwrites
                // it" — an argument that stopped being checkable the moment the chain became
                // reorderable, and that had already gone stale: bloom moved onto its own pyramid and
                // left both blur buffers to this one pass, the second of them entirely unread.
                const scratch = graph.declare({
                    ...hdr, name: 'godRays.scratch', size: { kind: 'scaled', scale: 0.5 },
                    lifetime: 'transient',
                });
                graph.addPass({
                    id: 'godRays', scope: 'godRays', readWrites: [inPlace], writes: [scratch],
                    execute: ctx => this._shadows.renderGodRays(scene, ctx.target(scratch), ctx.target(inPlace)),
                });
                continue;
            }

            if (entry.effect === 'bloom') {
                // Two nodes rather than one, because the pyramid and the composite are separately
                // switchable in the profiler and only the composite consumes a chain stage. Fused,
                // switching the composite off would advance the ping-pong onto an unwritten buffer.
                if ((this._post.bloomIntensity <= 0 && !forced('bloom')) || !this._passEnabled['bloom.bright'] || !ready('bloom')) continue;
                const from = src;
                graph.addPass({
                    id: 'bloom.generate', scope: 'bloom.bright', reads: [from],
                    execute: ctx => this._post.bloomGenerate(ctx.read(from)),
                });
                if (!this._passEnabled['bloom.composite']) continue;
                const to = flip();
                graph.addPass({
                    id: 'bloom.composite', scope: 'bloom.composite', reads: [from], writes: [to],
                    execute: ctx => this._post.bloomComposite(ctx.read(from), ctx.target(to)),
                });
                src = to;
                continue;
            }

            if (entry.effect === 'chromatic') {
                if ((this._post.chromaticAberrationStrength <= 0 && !forced('chromatic')) || !this._passEnabled['chromatic']
                    || !ready('chromatic')) continue;
                const from = src, to = flip();
                graph.addPass({
                    id: 'chromatic', scope: 'chromatic', reads: [from], writes: [to],
                    execute: ctx => this._post.chromaticAberrationPass(ctx.read(from), ctx.target(to)),
                });
                src = to;
                continue;
            }

            if (entry.effect === 'depthOfField') {
                // `_temporal.depthSource()` is only filled outside thumbnail mode, but the whole chain is
                // bypassed for `_capture.presentTarget` before this runs, so there is no stale-depth path here.
                // Not in a flat 2D frame, which takes no depth snapshot to focus by. A physical camera's lens has its
                // depth of field whatever the scene's switch (PostEffects.depthOfFieldWanted).
                if (this._view.wide) continue;
                if ((!this._post.depthOfFieldWanted(scene) && !forced('depthOfField')) || !this._passEnabled['dof.coc'] || this._view.flat2D) continue;
                if (!ready('depthOfField')) continue;
                const from = src, to = flip();
                const half = { kind: 'scaled' as const, scale: 0.5 };
                const coc = graph.declare({ ...hdr, name: 'dof.coc', size: half, lifetime: 'transient' });
                const bokeh = graph.declare({ ...hdr, name: 'dof.bokeh', size: half, lifetime: 'transient' });
                graph.addPass({
                    id: 'depthOfField', scope: 'dof.coc', reads: [from], writes: [to, coc, bokeh],
                    execute: ctx => this._post.dofPass(scene, ctx.target(coc), ctx.target(bokeh),
                                                  ctx.read(from), ctx.target(to)),
                });
                src = to;
                continue;
            }

            if (entry.effect === 'lensFlare') {
                // The god-rays shape: composited additively INTO the stage it reads, so it consumes no
                // chain stage. `readWrites` is what tells the pool it may not lend that buffer out.
                if ((this._post.lensFlareIntensity <= 0 && !forced('lensFlare')) || !this._passEnabled['lensFlare'] || this._view.wide || !ready('lensFlare')) continue;
                const inPlace = src;
                const scratch = graph.declare({
                    ...hdr, name: 'lensFlare.scratch', size: { kind: 'scaled', scale: 0.5 },
                    lifetime: 'transient',
                });
                graph.addPass({
                    id: 'lensFlare', scope: 'lensFlare', readWrites: [inPlace], writes: [scratch],
                    execute: ctx => this._post.lensFlarePass(ctx.target(scratch), ctx.target(inPlace)),
                });
                continue;
            }

            if (entry.effect === 'vignette') {
                if ((!this._post.vignetteWanted() && !forced('vignette')) || !this._passEnabled['vignette'] || !ready('vignette')) continue;
                const from = src, to = flip();
                graph.addPass({
                    id: 'vignette', scope: 'vignette', reads: [from], writes: [to],
                    execute: ctx => this._post.vignettePass(ctx.read(from), ctx.target(to)),
                });
                src = to;
                continue;
            }

            if (entry.effect === 'filmGrain') {
                if ((!this._post.filmGrainWanted() && !forced('filmGrain')) || !this._passEnabled['filmGrain'] || !ready('filmGrain')) continue;
                const from = src, to = flip();
                graph.addPass({
                    id: 'filmGrain', scope: 'filmGrain', reads: [from], writes: [to],
                    execute: ctx => this._post.filmGrainPass(ctx.read(from), ctx.target(to)),
                });
                src = to;
            }
        }

        // --- FXAA: a fixed slot after the reorderable chain, not an effect in it -------------------
        // Last, so it smooths the edges whatever the chain did to them (DoF, bloom, grain), and on the
        // final scene image only: the overlay is composited after the present, so the grid and gizmos
        // keep their crisp lines.
        // Always in a preview pane, which has no TAA to antialias it, and never a debug channel.
        if ((this._post.fxaaEnabled || this._view.preview || forced('fxaa')) && this._passEnabled['fxaa']
            && (this._debugViews.debugView === 'final' || this._view.preview) && ready('fxaa')) {
            const from = src, to = flip();
            graph.addPass({
                id: 'fxaa', scope: 'fxaa', reads: [from], writes: [to],
                execute: ctx => this._post.fxaaPass(ctx.read(from), ctx.target(to)),
            });
            src = to;
        }

        // --- local exposure: the regions the display resolve shifts, from the chain's final image ---
        // After FXAA and everything else, so the shift is measured on exactly what the resolve shows.
        this._post.localExposure.beginFrame();
        if (this._post.localExposure.enabled && this._post.localExposure.strength > 0 && this._passEnabled['localExposure']
            && (this._debugViews.debugView === 'final' || this._view.preview)
            && this._view.camera.type !== 'orthographic' && !this._view.flat2D) {
            const from = src;
            graph.addPass({
                id: 'localExposure', scope: 'localExposure', reads: [from],
                execute: ctx => this._post.localExposure.generate(ctx.read(from), this._renderWidth, this._renderHeight),
            });
        }

        // --- tail: the single display resolve -----------------------------------------------------
        const result = src;
        // A preview pane resolves into its own image, which `_blitPanes` puts on the canvas.
        const paneTarget = this._previewTarget?.renderTarget;
        graph.addPass({
            id: 'present', scope: 'present', reads: [result],
            execute: ctx => {
                // A movie folds the frame into its sample mean and resolves into its own target.
                if (this._movie.active && !paneTarget) { this._movie.present(ctx.read(result)); return; }
                // A flat 2D frame fills none of the internal buffers a debug channel shows: always the image.
                // A preview pane always shows the image too: the channels are the editing view's tool.
                if (!paneTarget && this._debugViews.debugView !== 'final' && !this._view.flat2D) {
                    // Editor Renderer-mode: blit one internal buffer instead of the composited image.
                    // Overdraw has no buffer of its own until it is asked for, so accumulate it first.
                    if (this._debugViews.debugView === 'overdraw') this._debugViews.overdrawPass(scene);
                    this._debugViews.blitDebugView();
                    return;
                }
                // Composite the selection outline over the final image on the way to the screen. Not on the camera
                // preview card, which shows the application's picture.
                if (this._post.outlineActive && !this._view.feed) { this._post.outlinePass(ctx.read(result), paneTarget); return; }
                this._post.presentPass(ctx.read(result), paneTarget);
            },
        });

        // --- past the tail: the Studio overlay ----------------------------------------------------
        // Chrome — the grid, gizmos, helper wireframes and helper icons — was drawn into its own
        // buffer during the scene render, so not one pass above this line has seen it. It joins the
        // image HERE, after the display resolve, because it is display-referred: exposure, the tone
        // curve and the LUT describe the SCENE, and a gizmo that changed colour because the artist
        // hung a grade on the project would be a bug. `outlinePost` already treats its border colour
        // the same way.
        //
        // The node touches no chain resource, exactly like the `exposure` anchor, and passes keep the
        // order they were added in.
        //
        // NOT over a debug-view blit. Those channels exist to show one internal buffer as it actually
        // is, and painting the grid over the `bloom` channel would assert the exact thing this feature
        // removed — that the grid is in the bloom buffer. The selection outline is a present variant
        // rather than a channel, so it still gets the overlay.
        //
        // Gated on the flag rather than on being in Studio: `_overlays.overlayDrawn` is set by the scene
        // render, which has already finished by the time this graph is built, and a published build
        // leaves it false because a build has no editor nodes to draw.
        //
        // NOT on `_passEnabled['overlay']`, deliberately. That switch turns off the helper DRAWS; the
        // composite is the only way anything already in the buffer reaches the screen, so gating it
        // there would make one profiler toggle silently hide the grid and the gizmos too.
        // Maps in Exact colours, then the scans over them: each its own display-referred layer (render/mapTiles.ts).
        if (this._subsystems.mapTiles.exactDrawn && (this._debugViews.debugView === 'final' || paneTarget) && !this._movie.active)
            graph.addPass({ id: 'mapTiles.exact', scope: 'overlay',
                            execute: () => this._subsystems.mapTiles.compositeExact(paneTarget) });
        // Volume Scans drawn in Exact colours: their own display-referred layer, under the chrome (render/volumeScans.ts).
        if (this._subsystems.volumeScans.exactDrawn && (this._debugViews.debugView === 'final' || paneTarget) && !this._movie.active)
            graph.addPass({ id: 'volumeScans.exact', scope: 'overlay',
                            execute: () => this._subsystems.volumeScans.compositeExact(paneTarget) });
        // Gaussian Splats drawn in Exact colours (their default): their own display-referred layer, as the scans' is.
        if (this._subsystems.splats.exactDrawn && (this._debugViews.debugView === 'final' || paneTarget) && !this._movie.active)
            graph.addPass({ id: 'splats.exact', scope: 'overlay',
                            execute: () => this._subsystems.splats.compositeExact(paneTarget) });
        if (this._overlays.overlayDrawn && (this._debugViews.debugView === 'final' || paneTarget) && !this._movie.active)
            graph.addPass({ id: 'overlay', scope: 'overlay',
                            execute: () => this._overlays.overlayCompositePass(paneTarget) });

        return graph.compile(this._renderWidth, this._renderHeight);
    }

    /**
     * The exposure settings in force this frame — the scene's, with the exposure volumes around the
     * camera blended over them — and the volumes that contributed, with their weights.
     */
    public get effectiveExposureSettings(): {
        autoExposureEnabled: boolean, ev100: number, exposureCompensation: number, exposureMinEV: number,
        exposureMaxEV: number, exposureSpeedUp: number, exposureSpeedDown: number, volumes: { id: string, weight: number }[],
    } {
        const e = this._autoExposure.effExposure;
        return {
            autoExposureEnabled: e.autoExposureEnabled, ev100: e.ev100, exposureCompensation: e.exposureCompensation,
            exposureMinEV: e.exposureMinEV, exposureMaxEV: e.exposureMaxEV, exposureSpeedUp: e.exposureSpeedUp,
            exposureSpeedDown: e.exposureSpeedDown, volumes: this._autoExposure.effExposureVolumes.map(v => ({ ...v })),
        };
    }

    public get canvas(): HTMLCanvasElement { return this._canvas; }

    /** Per-frame render statistics for Studio's performance HUD (last completed frame). See {@link RenderStats}. */
    public get stats(): RenderStats['stats'] { return this._stats.stats; }

    /**
     * Check `gl.getError()` after each frame stage and count what it reports. OFF by default — `getError`
     * forces a synchronous round trip that stalls the pipeline.
     */
    public get debugGLErrors(): boolean { return this._stats.debugGLErrors; }
    public set debugGLErrors(on: boolean) { this._stats.debugGLErrors = on; }

    // ---------------------------------------------------------------------------------------------
    // Profiling / debug controls (editor tooling)
    // ---------------------------------------------------------------------------------------------

    /** Per-pass GPU timings. Enable with `renderer.gpuProfilingEnabled = true`. */
    public get gpuProfiler() { return gpuProfiler; }

    /**
     * Density scaling for distant foliage: the fraction of a detail level's instances that survives, per
     * level away from the base. 1 draws every instance (the behaviour before this existed).
     */
    public get foliageDensityFalloff(): number { return this._foliage.foliageDensityFalloff; }
    public set foliageDensityFalloff(v: number) { this._foliage.foliageDensityFalloff = Math.min(1, Math.max(0.1, v)); }

    public get gpuProfilingEnabled(): boolean { return gpuProfiler.enabled; }
    public set gpuProfilingEnabled(v: boolean) { gpuProfiler.enabled = v; }

    /**
     * True when this device can actually time passes — `EXT_disjoint_timer_query_webgl2` on WebGL2,
     * the `timestamp-query` feature on WebGPU. `gpuProfiler.unavailableReason` says which is missing.
     */
    public get gpuProfilingAvailable(): boolean { return gpuProfiler.available; }

    /** Live view of the per-pass kill switches. Mutate through `setPassEnabled`. */
    public get passEnabled(): Readonly<Record<RenderPass, boolean>> { return this._passEnabled; }

    public setPassEnabled(pass: RenderPass, enabled: boolean): void {
        if (pass in this._passEnabled) this._passEnabled[pass] = enabled;
    }

    /** Turn every pass back on (the profiler panel's "reset" button). */
    public resetPasses(): void {
        for (const p of RENDER_PASSES) this._passEnabled[p] = true;
    }

    public get renderScale(): number { return this._renderScale; }
    /**
     * Set the internal render resolution as a fraction of the canvas. Reallocates every screen-space
     * buffer, so this is a settings-change operation, not something to animate per frame.
     */
    public set renderScale(scale: number) {
        const clamped = Math.min(1, Math.max(0.25, scale));
        if (clamped === this._renderScale) return;
        this._renderScale = clamped;
        if (this.deviceReady) this._resizeBuffers(this._renderWidth, this._renderHeight);
    }

    /**
     * Background/clear color (RGBA 0..1). Every pass that clears to it names it explicitly
     * (`PassEncoder.beginFullscreenPass`), so the setter only records it.
     */
    public get clearColor(): number[] { return this._config.clearColor ? [...this._config.clearColor] : [0, 0, 0, 1]; }
    public set clearColor(color: number[]) {
        this._config.clearColor = [...color];
    }

    /** The EFFECTIVE exposure — metered when metering is live, authored otherwise. */
    public get exposure(): number { return this._view.exposure; }
    /**
     * Set the AUTHORED exposure. Applied to the effective value immediately as well, so a manual change
     * shows at once; the next frame's `_autoExposure.resolveExposure` re-decides which of the two is in force.
     */
    public set exposure(exposure: number) {
        this._autoExposure.baseExposure = Math.max(0, exposure);
        this._view.exposure = this._autoExposure.baseExposure;
    }

    /**
     * Exposure as a photographic EV100, which is the same setting written the way a light meter writes
     * it: `exposure = REFERENCE_ILLUMINANCE / (1.2 * 2^EV100)`.
     *
     * A re-parameterisation, not a new control — `_view.exposure` remains the storage, and EV100 15 is
     * exactly the default 2.0, so nothing moves by adding this. It exists because photometric lights
     * make exposure LOAD-BEARING PER SCENE: at EV100 15 (a sunny exterior) a 1500 lm bulb two metres
     * away is invisible, and that is physics rather than a bug — the sun really is about three decades
     * brighter than a lamp, and one global exposure can only meter one of them. An interior wants
     * roughly EV100 5. Metering it automatically is a later change; this is the manual escape hatch,
     * and without it the lux and lumen numbers in the inspector mean nothing to the eye.
     *
     * Exposure is already per-scene state (Studio stores `config.render` in each scene's blob), so
     * a cave and a hillside in one project can each carry their own.
     */
    public get ev100(): number {
        return Math.log2(REFERENCE_ILLUMINANCE / (1.2 * Math.max(1e-6, this._view.exposure)));
    }
    public set ev100(ev: number) {
        this.exposure = REFERENCE_ILLUMINANCE / (1.2 * Math.pow(2, ev));
    }

    public get bloomThreshold(): number { return this._post.bloomThreshold; }
    public set bloomThreshold(v: number) { this._post.bloomThreshold = Math.max(0, v); }

    public get bloomKnee(): number { return this._post.bloomKnee; }
    public set bloomKnee(v: number) { this._post.bloomKnee = Math.max(0, v); }

    public get bloomIntensity(): number { return this._post.bloomIntensity; }
    public set bloomIntensity(v: number) {
        this._post.bloomIntensity = Math.max(0, v);
        this._post.bloomIntensityUser = this._post.bloomIntensity;
    }

    /** See {@link RenderSettings.bloomMode}. */
    public get bloomMode(): 'physical' | 'threshold' { return this._post.bloomMode; }
    public set bloomMode(v: 'physical' | 'threshold') { this._post.bloomMode = v === 'threshold' ? 'threshold' : 'physical'; }
    /** See {@link RenderSettings.purkinjeStrength}. */
    public get purkinjeStrength(): number { return this._post.purkinjeStrength; }
    public set purkinjeStrength(v: number) { this._post.purkinjeStrength = Math.min(1, Math.max(0, Number.isFinite(+v) ? +v : 1)); }
    /** See {@link RenderSettings.bloomMix}. */
    public get bloomMix(): number { return this._post.bloomMix; }
    public set bloomMix(v: number) { this._post.bloomMix = Math.min(1, Math.max(0, Number.isFinite(+v) ? +v : 0.04)); }
    public get bloomMaskEnabled(): boolean { return this._post.bloomMaskEnabled; }
    public set bloomMaskEnabled(v: boolean) { this._post.bloomMaskEnabled = v; }

    public get saturation(): number { return this._post.saturation; }
    public set saturation(v: number) { this._post.saturation = Math.max(0, v); }

    /** How a 2D scene is drawn: the flat 2D frame, or the full 3D one under it (RenderSettings.pipeline2D). */
    public get pipeline2D(): Pipeline2D { return this._pipeline2D; }
    public set pipeline2D(mode: Pipeline2D) { this._pipeline2D = mode === 'full' ? 'full' : 'flat'; }

    /**
     * What a 2D scene's lit sprites and lit tilemap layers take where no light reaches (RenderSettings.ambient2D): a
     * colour, white showing them as drawn. A copy; a Sequencer property track keys it as a vector.
     */
    public get ambient2D(): [number, number, number] { return [this._ambient2D[0], this._ambient2D[1], this._ambient2D[2]]; }
    public set ambient2D(c: ArrayLike<number>) {
        for (let i = 0; i < 3; i++) {
            const v = Number(c?.[i]);
            this._ambient2D[i] = Number.isFinite(v) ? Math.max(0, v) : 1;
        }
    }

    public get toneMapper(): ToneMapper { return this._post.toneMapper; }
    public set toneMapper(m: ToneMapper) { this._post.toneMapper = m; }

    public get colorGradingLut(): string | null { return this._post.colorGradingLut; }
    // Empty string folds to null: it is what an editor `<select>` reports for "(none)", and a texture
    // lookup on '' would be a miss every frame rather than an explicit absence.
    public set colorGradingLut(id: string | null) { this._post.colorGradingLut = id || null; }

    public get colorGradingIntensity(): number { return this._post.colorGradingIntensity; }
    public set colorGradingIntensity(v: number) { this._post.colorGradingIntensity = Math.min(1, Math.max(0, v)); }

    public get chromaticAberrationStrength(): number { return this._post.chromaticAberrationStrength; }
    public set chromaticAberrationStrength(strength: number) { this._post.chromaticAberrationStrength = Math.max(0, strength); }

    public get dofEnabled(): boolean { return this._post.dofEnabled; }
    public set dofEnabled(v: boolean) { this._post.dofEnabled = v; }
    public get dofFocusDistance(): number { return this._post.dofFocusDistance; }
    public set dofFocusDistance(v: number) { this._post.dofFocusDistance = Math.max(0.01, v); }
    public get dofFocusRange(): number { return this._post.dofFocusRange; }
    public set dofFocusRange(v: number) { this._post.dofFocusRange = Math.max(0, v); }
    // f/0.7 is about the fastest lens ever built; the ceiling just keeps the slider honest.
    public get dofAperture(): number { return this._post.dofAperture; }
    public set dofAperture(v: number) { this._post.dofAperture = Math.min(32, Math.max(0.7, v)); }
    // Capped at the radius the 48-tap gather can still cover without the disc beading.
    public get dofMaxBlur(): number { return this._post.dofMaxBlur; }
    public set dofMaxBlur(v: number) { this._post.dofMaxBlur = Math.min(64, Math.max(0, v)); }
    public get dofNearCutoff(): number { return this._post.dofNearCutoff; }
    public set dofNearCutoff(v: number) { this._post.dofNearCutoff = Math.max(0, v); }

    public get lensFlareIntensity(): number { return this._post.lensFlareIntensity; }
    public set lensFlareIntensity(v: number) { this._post.lensFlareIntensity = Math.max(0, v); }
    public get lensFlareThreshold(): number { return this._post.lensFlareThreshold; }
    public set lensFlareThreshold(v: number) { this._post.lensFlareThreshold = Math.max(0, v); }
    // Clamped to the shader's GHOST_LIMIT: the loop is compiled with a fixed bound so it can unroll,
    // and asking for more would silently give you eight rather than what the panel said.
    public get lensFlareGhosts(): number { return this._post.lensFlareGhosts; }
    public set lensFlareGhosts(v: number) { this._post.lensFlareGhosts = Math.min(8, Math.max(0, Math.round(v))); }
    public get lensFlareHaloWidth(): number { return this._post.lensFlareHaloWidth; }
    public set lensFlareHaloWidth(v: number) { this._post.lensFlareHaloWidth = Math.min(1, Math.max(0, v)); }

    public get lensDirtTexture(): string | null { return this._post.lensDirtTexture; }
    // Empty string folds to null, as `colorGradingLut` does: it is what an editor <select> reports for
    // its first option, and here null additionally MEANS the built-in rather than "none".
    public set lensDirtTexture(id: string | null) { this._post.lensDirtTexture = id || null; }
    public get lensDirtIntensity(): number { return this._post.lensDirtIntensity; }
    public set lensDirtIntensity(v: number) { this._post.lensDirtIntensity = Math.max(0, v); }

    public get vignetteStrength(): number { return this._post.vignetteStrength; }
    public set vignetteStrength(v: number) { this._post.vignetteStrength = Math.min(1, Math.max(0, v)); }
    public get vignetteRoundness(): number { return this._post.vignetteRoundness; }
    public set vignetteRoundness(v: number) { this._post.vignetteRoundness = Math.min(1, Math.max(0, v)); }
    // Never 0: the shader smoothsteps across +/- this, and a zero band is a hard aliased ring.
    public get vignetteSmoothness(): number { return this._post.vignetteSmoothness; }
    public set vignetteSmoothness(v: number) { this._post.vignetteSmoothness = Math.min(1, Math.max(0.01, v)); }

    public get filmGrainIntensity(): number { return this._post.filmGrainIntensity; }
    public set filmGrainIntensity(v: number) { this._post.filmGrainIntensity = Math.max(0, v); }
    // Floored at 1: a sub-pixel cell cannot be resolved and only aliases against the pixel grid.
    public get filmGrainSize(): number { return this._post.filmGrainSize; }
    public set filmGrainSize(v: number) { this._post.filmGrainSize = Math.max(1, v); }
    public get filmGrainColored(): boolean { return this._post.filmGrainColored; }
    public set filmGrainColored(v: boolean) { this._post.filmGrainColored = v; }

    public get motionBlurEnabled(): boolean { return this._temporal.motionBlurEnabled; }
    public set motionBlurEnabled(enabled: boolean) { this._temporal.motionBlurEnabled = enabled; }

    public get taaEnabled(): boolean { return this._temporal.taaEnabled; }
    public set taaEnabled(enabled: boolean) {
        if (enabled === this._temporal.taaEnabled) return;
        this._temporal.taaEnabled = enabled;
        // Whatever is in the history buffer describes a frame this camera may never have rendered.
        // Blending against it would smear the moment TAA is switched back on.
        this.invalidateTemporalHistory();
    }
    /**
     * False once the float-format guard has fired. Read-only: it is a property of the DEVICE, not a
     * setting, so Studio's toggle keeps reading back what the user chose.
     */
    public get taaSupported(): boolean { return this._temporal.taaSupported; }
    public get motionBlurIntensity(): number { return this._temporal.motionBlurIntensity; }
    public set motionBlurIntensity(intensity: number) { this._temporal.motionBlurIntensity = Math.max(0, intensity); }
    public get motionBlurSamples(): number { return this._temporal.motionBlurSamples; }
    public set motionBlurSamples(samples: number) { this._temporal.motionBlurSamples = Math.min(32, Math.max(4, Math.round(samples))); }
    public get motionBlurJitter(): number { return this._temporal.motionBlurJitter; }
    public set motionBlurJitter(v: number) { this._temporal.motionBlurJitter = clampFinite(v, 0, 1, 0.5); }
    public get motionBlurMaxLength(): number { return this._temporal.motionBlurMaxLength; }
    public set motionBlurMaxLength(px: number) {
        this._temporal.motionBlurMaxLength = clampFinite(px, 4, TemporalPasses.MOTION_BLUR_TILE, TemporalPasses.MOTION_BLUR_TILE);
    }

    // The TAA tuning knobs. A change to how the history is weighted or fetched leaves the history
    // itself valid — it is still last frame's image — so none of these invalidate it.
    public get taaFeedback(): number { return this._temporal.taaFeedback; }
    public set taaFeedback(v: number) { this._temporal.taaFeedback = clampFinite(v, 0.8, 0.98, 0.97); }
    public get taaMotionFeedback(): number { return this._temporal.taaMotionFeedback; }
    public set taaMotionFeedback(v: number) { this._temporal.taaMotionFeedback = clampFinite(v, 0.5, 0.95, 0.88); }
    public get taaClipStrength(): number { return this._temporal.taaClipStrength; }
    public set taaClipStrength(v: number) { this._temporal.taaClipStrength = clampFinite(v, 0.5, 2, 1); }
    public get taaHistoryFilter(): TaaHistoryFilter { return this._temporal.taaHistoryFilter; }
    public set taaHistoryFilter(f: TaaHistoryFilter) { this._temporal.taaHistoryFilter = f === 'bilinear' ? 'bilinear' : 'catmullRom'; }
    public get taaSharpness(): number { return this._temporal.taaSharpness; }
    public set taaSharpness(v: number) { this._temporal.taaSharpness = clampFinite(v, 0, 1, 0.25); }

    public get fxaaEnabled(): boolean { return this._post.fxaaEnabled; }
    public set fxaaEnabled(enabled: boolean) { this._post.fxaaEnabled = !!enabled; }
    public get fxaaQuality(): FxaaQuality { return this._post.fxaaQuality; }
    public set fxaaQuality(q: FxaaQuality) { this._post.fxaaQuality = q in FXAA_SEARCH_STEPS ? q : 'medium'; }
    public get fxaaSubpixel(): number { return this._post.fxaaSubpixel; }
    public set fxaaSubpixel(v: number) { this._post.fxaaSubpixel = clampFinite(v, 0, 1, 0.75); }
    public get fxaaEdgeThreshold(): number { return this._post.fxaaEdgeThreshold; }
    public set fxaaEdgeThreshold(v: number) { this._post.fxaaEdgeThreshold = clampFinite(v, 0.063, 0.333, 0.125); }

    // Selection outline appearance (used by the post-process outline pass).
    public get outlineColor(): [number, number, number] { return this._post.outlineColor; }
    public set outlineColor(color: [number, number, number]) { this._post.outlineColor = color; }
    public get outlineWidth(): number { return this._post.outlineWidth; }
    public set outlineWidth(width: number) { this._post.outlineWidth = Math.max(0, width); }

    public get ssaoEnabled(): boolean { return this._ssil.ssaoEnabled; }
    public set ssaoEnabled(enabled: boolean) { this._ssil.ssaoEnabled = enabled; }
    public get ssaoRadius(): number { return this._ssil.ssaoRadius; }
    public set ssaoRadius(radius: number) { this._ssil.ssaoRadius = Math.max(0, radius); }
    public get ssaoPower(): number { return this._ssil.ssaoPower; }
    public set ssaoPower(power: number) { this._ssil.ssaoPower = Math.max(0, power); }
    public get ssaoThickness(): number { return this._ssil.ssaoThickness; }
    public set ssaoThickness(thickness: number) { this._ssil.ssaoThickness = Math.max(0, thickness); }
    public get ssilEnabled(): boolean { return this._ssil.ssilEnabled; }
    public set ssilEnabled(enabled: boolean) { this._ssil.ssilEnabled = enabled; }
    public get ssilIntensity(): number { return this._ssil.ssilIntensity; }
    public set ssilIntensity(intensity: number) { this._ssil.ssilIntensity = Math.max(0, intensity); }
    public get ssaoBias(): number { return this._ssil.ssaoBias; }
    public set ssaoBias(bias: number) { this._ssil.ssaoBias = Math.max(0, bias); }

    /** See {@link RenderSettings.volumetricFogEnabled}. A quality-tier field. */
    public get volumetricFogEnabled(): boolean { return this._fog.enabled; }
    public set volumetricFogEnabled(on: boolean) { this._fog.enabled = !!on; }
    public get volumetricFogTileSize(): number { return this._fog.tileSize; }
    public set volumetricFogTileSize(v: number) { this._fog.tileSize = Math.min(64, Math.max(4, Math.round(Number.isFinite(+v) ? +v : 16))); this._fog.invalidate(); }
    public get volumetricFogSlices(): number { return this._fog.slices; }
    public set volumetricFogSlices(v: number) { this._fog.slices = Math.min(128, Math.max(8, Math.round(Number.isFinite(+v) ? +v : 64))); this._fog.invalidate(); }
    public get volumetricFogDistance(): number { return this._fog.distance; }
    public set volumetricFogDistance(v: number) { this._fog.distance = Math.min(500, Math.max(5, Number.isFinite(+v) ? +v : 128)); this._fog.invalidate(); }
    public get volumetricFogTemporal(): boolean { return this._fog.temporal; }
    public set volumetricFogTemporal(on: boolean) { this._fog.temporal = !!on; }
    public get volumetricFogLocalLights(): boolean { return this._fog.localLights; }
    public set volumetricFogLocalLights(on: boolean) { this._fog.localLights = !!on; }
    /** See {@link RenderSettings.weatherShelterEnabled}. A quality-tier field. */
    public get weatherShelterEnabled(): boolean { return this._shadows.shelterEnabled; }
    public set weatherShelterEnabled(on: boolean) { this._shadows.shelterEnabled = !!on; this._shadows.invalidateShelter(); }
    /** See {@link RenderSettings.weatherShelterResolution}. A quality-tier field. */
    public get weatherShelterResolution(): number { return this._shadows.shelterResolution; }
    public set weatherShelterResolution(v: number) {
        const n = Math.round(Number.isFinite(+v) ? +v : 1024);
        this._shadows.shelterResolution = Math.min(4096, Math.max(256, n));
        this._shadows.invalidateShelter();
    }
    /** See {@link RenderSettings.precipitationDensity}. A quality-tier field. */
    public get precipitationDensity(): number { return this._particlePasses.precipitationDensity; }
    public set precipitationDensity(v: number) {
        this._particlePasses.precipitationDensity = Number.isFinite(+v) ? Math.min(1, Math.max(0, +v)) : 1;
    }
    /** The frame's weather volumes, packed (the inspector's status line, tests). */
    public get weatherFrameVolumes(): readonly WeatherNode[] { return this._weather.pack.volumes; }
    /** Whether a shelter map is in use this frame. */
    public get weatherShelterActive(): boolean { return this._shadows.shelterValid; }

    /** See {@link RenderSettings.volumetricFogLocalShadows}. A quality-tier field. */
    public get volumetricFogLocalShadows(): boolean { return this._fog.localShadows; }
    public set volumetricFogLocalShadows(on: boolean) { this._fog.localShadows = !!on; }
    /** The fog volumes that drew last frame (the inspector's status). */
    public get volumetricFogFrameVolumes(): readonly VolumetricFogNode[] { return this._fog.frameVolumes; }

    /** See {@link RenderSettings.localExposureEnabled}. A quality-tier field. */
    public get localExposureEnabled(): boolean { return this._post.localExposure.enabled; }
    public set localExposureEnabled(on: boolean) { this._post.localExposure.enabled = !!on; }
    public get localExposureStrength(): number { return this._post.localExposure.strength; }
    public set localExposureStrength(v: number) { this._post.localExposure.strength = Math.min(1, Math.max(0, Number.isFinite(+v) ? +v : 0.6)); }
    public get localExposureShadows(): number { return this._post.localExposure.shadowStops; }
    public set localExposureShadows(v: number) { this._post.localExposure.shadowStops = Math.min(4, Math.max(0, Number.isFinite(+v) ? +v : 1.5)); }
    public get localExposureHighlights(): number { return this._post.localExposure.highlightStops; }
    public set localExposureHighlights(v: number) { this._post.localExposure.highlightStops = Math.min(4, Math.max(0, Number.isFinite(+v) ? +v : 1.5)); }

    /** See {@link RenderSettings.ssrEnabled}. A quality-tier field, like `ssaoEnabled`. */
    /** GI Volumes: state, counters and settings (render/gi/giSystem.ts). */
    public get gi(): GiSubsystem { return this._gi; }

    /** See {@link RenderSettings.giEnabled}. A quality-tier field. */
    public get giEnabled(): boolean { return this._gi.enabled; }
    public set giEnabled(enabled: boolean) { this._gi.enabled = !!enabled; }
    /** See {@link RenderSettings.giResolutionScale}. A quality-tier field. */
    public get giResolutionScale(): number { return this._gi.resolutionScale; }
    public set giResolutionScale(v: number) { this._gi.resolutionScale = clampGiResolutionScale(v); }
    /** See {@link RenderSettings.giRaysPerFrame}. A quality-tier field. */
    public get giRaysPerFrame(): number { return this._gi.raysPerFrame; }
    public set giRaysPerFrame(v: number) { this._gi.raysPerFrame = clampGiRaysPerFrame(v); }
    /** See {@link RenderSettings.giFillDrawsPerFrame}. A quality-tier field. */
    public get giFillDrawsPerFrame(): number { return this._gi.fillDrawsPerFrame; }
    public set giFillDrawsPerFrame(v: number) { this._gi.fillDrawsPerFrame = clampGiFillDrawsPerFrame(v); }
    /** See {@link RenderSettings.giMultiBounce}. */
    public get giMultiBounce(): boolean { return this._gi.multiBounce; }
    public set giMultiBounce(v: boolean) { this._gi.multiBounce = !!v; }

    public get ssrEnabled(): boolean { return this._ssr.ssrEnabled; }
    public set ssrEnabled(enabled: boolean) { this._ssr.ssrEnabled = !!enabled; }
    /**
     * False once the float-format guard has fired. Read-only: a property of the DEVICE, not a setting,
     * so Studio's toggle keeps reading back what the user chose.
     */
    public get ssrSupported(): boolean { return this._ssr.supported; }
    /** Trace resolution as a fraction of the render size. The targets size themselves on the next frame. */
    public get ssrResolutionScale(): number { return this._ssr.ssrResolutionScale; }
    public set ssrResolutionScale(scale: number) {
        const clamped = clampFinite(scale, 0.25, 1, 0.5);
        if (clamped === this._ssr.ssrResolutionScale) return;
        this._ssr.ssrResolutionScale = clamped;
        this._quality = 'custom';
    }
    public get ssrSteps(): number { return this._ssr.ssrSteps; }
    public set ssrSteps(steps: number) {
        const n = ssrStepCount(steps);
        if (n === this._ssr.ssrSteps) return;
        this._ssr.ssrSteps = n;
        this._quality = 'custom';
    }
    public get ssrMaxRoughness(): number { return this._ssr.ssrMaxRoughness; }
    public set ssrMaxRoughness(v: number) { this._ssr.ssrMaxRoughness = clampFinite(v, 0, 1, 0.6); }
    public get ssrMaxDistance(): number { return this._ssr.ssrMaxDistance; }
    public set ssrMaxDistance(v: number) { this._ssr.ssrMaxDistance = clampFinite(v, 0.5, 10000, 50); }
    public get ssrThickness(): number { return this._ssr.ssrThickness; }
    public set ssrThickness(v: number) { this._ssr.ssrThickness = clampFinite(v, 0.01, 10, 0.3); }

    /** See {@link RenderSettings.subsurfaceEnabled}. A quality-tier field. */
    public get subsurfaceEnabled(): boolean { return this._subsurface.subsurfaceEnabled; }
    public set subsurfaceEnabled(enabled: boolean) { this._subsurface.subsurfaceEnabled = !!enabled; }
    /**
     * False once the float-format guard has fired: the device cannot hold the scattering's light, and Subsurface
     * materials scatter in their own shaders. Read-only, a property of the device, as {@link ssrSupported}.
     */
    public get subsurfaceSupported(): boolean { return this._subsurface.supported; }
    /** See {@link RenderSettings.subsurfaceSamples}. A quality-tier field. */
    public get subsurfaceSamples(): number { return this._subsurface.subsurfaceSamples; }
    public set subsurfaceSamples(samples: number) {
        const n = clampSubsurfaceSamples(samples);
        if (n === this._subsurface.subsurfaceSamples) return;
        this._subsurface.subsurfaceSamples = n;
        this._quality = 'custom';
    }

    /** See {@link RenderSettings.specularOcclusionEnabled}. */
    public get specularOcclusionEnabled(): boolean { return this._lighting.specularOcclusionEnabled; }
    public set specularOcclusionEnabled(on: boolean) { this._lighting.specularOcclusionEnabled = on; }

    /** See {@link RenderSettings.specularAaEnabled}. */
    public get specularAaEnabled(): boolean { return this._modelDraw.specularAaEnabled; }
    public set specularAaEnabled(on: boolean) { this._modelDraw.specularAaEnabled = on; }

    /** See {@link RenderSettings.horizonOcclusionEnabled}. */
    public get horizonOcclusionEnabled(): boolean { return this._lighting.horizonOcclusionEnabled; }
    public set horizonOcclusionEnabled(on: boolean) { this._lighting.horizonOcclusionEnabled = on; }

    /** See {@link RenderSettings.preExposure}. */
    public get preExposureEnabled(): boolean { return this._autoExposure.preExposureEnabled; }
    public set preExposureEnabled(on: boolean) { this._autoExposure.preExposureEnabled = !!on; }
    /** This frame's pre-exposure factor (1 when off, and for previews). */
    public get preExposure(): number { return this._view.preExposure; }

    /** See {@link RenderSettings.autoExposureEnabled}. */
    public get autoExposureEnabled(): boolean { return this._autoExposure.autoExposureEnabled; }
    /**
     * Allow or suppress metering for this host. See `_autoExposure.exposureMeteringAllowed`.
     *
     * Re-allowing picks the adaptation up where it was left: the meter never ran on the other tabs and
     * never overwrote `exposureEV`, so returning to the scene tab continues from the scene's own adapted
     * exposure — neither a snap nor a fade from the preview's fixed one.
     */
    public setExposureMeteringAllowed(allowed: boolean): void {
        this._autoExposure.exposureMeteringAllowed = allowed;
    }
    public get exposureMeteringAllowed(): boolean { return this._autoExposure.exposureMeteringAllowed; }

    /**
     * Run or suppress the post-process chain for this host. See `_postProcessingAllowed`.
     *
     * Nothing to re-seed on the way back, unlike metering: the chain holds no adaptation state, and the
     * temporal history that DOES persist belongs to TAA, which never stopped running.
     */
    public setPostProcessingAllowed(allowed: boolean): void { this._postProcessingAllowed = allowed; }

    /**
     * Meter the resolved opaque scene for auto exposure (`ForwardPassHost.meterScene`): at the temporal
     * boundary, before the transparents, particles and sprites, so flames and glints never pump the camera.
     * Not for a thumbnail or an offscreen capture, which render another view — metered, it would adapt the
     * scene's camera to whatever the capture was looking at.
     */
    private _meterScene(): void {
        // Nor a preview pane, which borrows the editing view's exposure. The camera preview card meters, into its own.
        if (this._thumbnailMode || this._subsystems.capture.presentTarget || (this._view.preview && !this._view.feed)) return;
        // One view of a Wide Camera's meters for them all: the one ahead.
        if (this._view.wide && this._wideIndex > 0) return;
        if (!this._autoExposure.meteringActive()) return;
        if (!this._passes.beginPass('exposure')) return;
        this._autoExposure.meterPass();
    }
    public get postProcessingAllowed(): boolean { return this._postProcessingAllowed; }

    public set autoExposureEnabled(on: boolean) {
        // Seed the adaptation from wherever the manual value stands, so switching it on eases away
        // from the current picture instead of snapping to the metered one.
        if (on && !this._autoExposure.autoExposureEnabled) this._autoExposure.seedAdaptation(this.ev100);
        this._autoExposure.autoExposureEnabled = on;
    }
    public get exposureCompensation(): number { return this._autoExposure.exposureCompensation; }
    public set exposureCompensation(v: number) { this._autoExposure.exposureCompensation = v; }
    public get exposureCompensationCurve(): ExposureCurveKey[] { return this._autoExposure.exposureCompensationCurve; }
    public set exposureCompensationCurve(curve: ExposureCurveKey[]) {
        this._autoExposure.exposureCompensationCurve = (curve ?? [])
            .filter(k => Array.isArray(k) && Number.isFinite(k[0]) && Number.isFinite(k[1]))
            .map(k => [k[0], k[1]] as ExposureCurveKey);
    }
    public get exposureMinEV(): number { return this._autoExposure.exposureMinEV; }
    public set exposureMinEV(v: number) { this._autoExposure.exposureMinEV = v; }
    public get exposureMaxEV(): number { return this._autoExposure.exposureMaxEV; }
    public set exposureMaxEV(v: number) { this._autoExposure.exposureMaxEV = v; }
    public get exposureSpeedUp(): number { return this._autoExposure.exposureSpeedUp; }
    public set exposureSpeedUp(v: number) { this._autoExposure.exposureSpeedUp = Math.max(0, v); }
    public get exposureSpeedDown(): number { return this._autoExposure.exposureSpeedDown; }
    public set exposureSpeedDown(v: number) { this._autoExposure.exposureSpeedDown = Math.max(0, v); }

    /** Per-object camera frustum culling for the main color passes (on by default). */
    public get frustumCulling(): boolean { return this._visibility.frustumCulling; }
    public set frustumCulling(enabled: boolean) { this._visibility.frustumCulling = enabled; }
    /** See RenderSettings.occlusionCulling. */
    public get occlusionCulling(): OcclusionMode { return this._visibility.occlusionMode; }
    public set occlusionCulling(mode: OcclusionMode) {
        this._visibility.occlusionMode = mode === 'off' || mode === 'terrain' ? mode : 'all';
    }
    /** See RenderSettings.foliagePrepass. */
    public get foliagePrepass(): boolean { return this._foliage.foliagePrepass; }
    public set foliagePrepass(on: boolean) { this._foliage.foliagePrepass = !!on; }
    /** See RenderSettings.occlusionQueries. */
    public get occlusionQueries(): boolean { return this._visibility.occlusionQueriesEnabled; }
    public set occlusionQueries(on: boolean) { this._visibility.occlusionQueriesEnabled = !!on; }
    /** See RenderSettings.lightOcclusionCulling. */
    public get lightOcclusionCulling(): boolean { return this._visibility.lightOcclusionCulling; }
    public set lightOcclusionCulling(on: boolean) { this._visibility.lightOcclusionCulling = !!on; }
    /** See RenderSettings.cameraOutputsPerFrame. */
    public get cameraOutputsPerFrame(): number { return this._outputs.perFrame; }
    public set cameraOutputsPerFrame(n: number) { this._outputs.perFrame = Number.isFinite(n) ? Math.min(16, Math.max(0, Math.round(n))) : 2; }
    /** Point and spot lights left out last frame because their whole reach was hidden. */
    public get occludedLights(): number { return this._visibility.gpuOcclusion.hiddenLightsThisFrame; }
    /** See RenderSettings.foliageGpuCulling. */
    public get foliageGpuCulling(): boolean { return this._foliage.foliageGpuCulling; }
    public set foliageGpuCulling(on: boolean) { this._foliage.foliageGpuCulling = !!on; }
    /** Whether this device can cull foliage on the GPU at all (compute and indirect draws). */
    public get foliageGpuCullingSupported(): boolean { return this._foliage.gpuCullingSupported; }
    /** See RenderSettings.foliageShadowDistance. */
    public get foliageShadowDistance(): number { return this._foliage.foliageShadowDistance; }
    public set foliageShadowDistance(metres: number) {
        this._foliage.foliageShadowDistance = Number.isFinite(metres) ? Math.max(0, metres) : 0;
    }
    /** See RenderSettings.effectsFollowTimeScale. */
    public get effectsFollowTimeScale(): boolean { return this._wind.effectsFollowTimeScale; }
    public set effectsFollowTimeScale(on: boolean) { this._wind.effectsFollowTimeScale = !!on; }
    /**
     * The application's time scale for the coming frame, which the render clock runs at while
     * `effectsFollowTimeScale` is on. The engine passes it before every render (1 while paused).
     */
    public setEffectsTimeScale(scale: number): void {
        this._wind.effectsTimeScale = Number.isFinite(scale) ? Math.max(0, scale) : 1;
    }
    /** The render clock, seconds: what wind, clouds, fog, flicker and custom materials' `u_time` run on. */
    public get effectsTime(): number { return this._view.windTime; }
    /** This frame's CPU occlusion buffer, for a debug view. Its contents are only meaningful mid-frame. */
    public get occlusionBuffer(): OcclusionBuffer { return this._visibility.occlusion; }
    /**
     * What the last frame decided for an occlusion volume (graphics/occlusion/occlusionVolumes.ts): how
     * many nodes lie inside it, and whether the camera could not see it (so they were skipped). Null when
     * volumes did not act (occlusion culling not `'all'`, frustum culling off) or the volume took no part
     * (disabled, hidden, no size).
     */
    public occlusionVolumeStatus(volume: OcclusionVolumeNode): { inside: number; hidden: boolean } | null {
        return this._visibility.volumes.status(volume);
    }

    /** Distance (world units) beyond which foliage cells are culled; 0 disables distance culling. */
    /** Levels added to every streamed texture's detail (see RenderSettings.textureDetailBias): -2..4. */
    public get textureDetailBias(): number { return TextureManager.Instance.streamer.detailBias; }
    public set textureDetailBias(v: number) {
        TextureManager.Instance.streamer.detailBias = Number.isFinite(v) ? Math.round(Math.min(4, Math.max(-2, v))) : 0;
    }

    /** Megabytes streamed textures may hold (see RenderSettings.textureBudgetMB); 0: the device's default. */
    public get textureBudgetMB(): number { return this._textureBudgetMB; }
    public set textureBudgetMB(v: number) {
        this._textureBudgetMB = Number.isFinite(v) && v > 0 ? Math.round(Math.max(32, v)) : 0;
        TextureManager.Instance.streamer.budget = this._textureBudgetMB ? this._textureBudgetMB * 1024 * 1024
            : TextureManager.Instance.streamer.defaultBudget;
    }
    private _textureBudgetMB = 0;

    public get particleLodDistanceScale(): number { return this._particlePasses.particleLodDistanceScale; }
    public set particleLodDistanceScale(v: number) {
        this._particlePasses.particleLodDistanceScale = Number.isFinite(v) ? Math.min(4, Math.max(0.25, v)) : 1;
    }

    public get foliageCullDistance(): number { return this._foliage.foliageCullDistance; }
    public set foliageCullDistance(d: number) { this._foliage.foliageCullDistance = Math.max(0, d); }

    /** Foliage spatial-grid cell size (world units); layers re-bucket to match on the next frame. */
    public get foliageCellSize(): number { return this._foliage.foliageCellSize; }
    public set foliageCellSize(s: number) { this._foliage.foliageCellSize = Math.max(1, s); }

    /** Distance-based terrain LOD (3 levels: full detail, step1-decimated, step2-decimated). */
    public get terrainLodEnabled(): boolean { return this._visibility.terrainLodEnabled; }
    public set terrainLodEnabled(enabled: boolean) { this._visibility.terrainLodEnabled = enabled; }

    /** Camera distance (world units) past which a terrain chunk drops to level 1 / level 2. */
    public get terrainLodDistance1(): number { return this._visibility.terrainLodDistance1; }
    public set terrainLodDistance1(d: number) { this._visibility.terrainLodDistance1 = Math.max(0, d); }
    public get terrainLodDistance2(): number { return this._visibility.terrainLodDistance2; }
    public set terrainLodDistance2(d: number) { this._visibility.terrainLodDistance2 = Math.max(0, d); }

    /** Vertex step of terrain LOD level 1 / level 2 (2, 4 or 8): triangles scale by 1/step². */
    public get terrainLodStep1(): number { return this._visibility.terrainLodStep1; }
    public set terrainLodStep1(s: number) { this._visibility.terrainLodStep1 = Renderer._clampLodStep(s); }
    public get terrainLodStep2(): number { return this._visibility.terrainLodStep2; }
    public set terrainLodStep2(s: number) { this._visibility.terrainLodStep2 = Renderer._clampLodStep(s); }

    /** Side of the landscape layer arrays; snapped to a supported size. Changing it re-bakes every surface. */
    public get terrainLayerTextureSize(): number { return this._terrainLayerTextureSize; }
    public set terrainLayerTextureSize(size: number) {
        const sizes: readonly number[] = TERRAIN_LAYER_TEXTURE_SIZES;
        this._terrainLayerTextureSize = sizes.includes(size) ? size : DEFAULT_TERRAIN_LAYER_TEXTURE_SIZE;
    }

    private static _clampLodStep(s: number): number {
        return [2, 4, 8].includes(Math.round(s)) ? Math.round(s) : 2;
    }

    // ---------------------------------------------------------------------------------------------
    // Quality presets
    // ---------------------------------------------------------------------------------------------

    public get quality(): QualityPreset { return this._quality; }

    /**
     * Apply a quality tier; see QUALITY_TIERS. `custom` is a no-op — it exists so the UI can report
     * that the settings no longer match any preset. Cloud settings live on the scene's
     * VolumetricCloudsNode, so they are applied through `_activeCloudsNode` on the next frame with one.
     */
    public set quality(preset: QualityPreset) {
        this._quality = preset;
        // Re-arm the one-shot cloud push so the new tier's cloud settings actually land.
        this._clouds.cloudsTierApplied = null;
        if (preset === 'custom') return;
        const t = QUALITY_TIERS[preset];
        this._ssil.ssaoEnabled = t.ssaoEnabled;
        this._ssil.ssaoSamples = t.ssaoSamples;
        this._ssil.ssilEnabled = t.ssilEnabled;
        this._ssr.ssrEnabled = t.ssrEnabled;
        this._gi.enabled = t.giEnabled;
        this._gi.resolutionScale = t.giResolutionScale;
        this._gi.raysPerFrame = t.giRaysPerFrame;
        this._gi.fillDrawsPerFrame = t.giFillDrawsPerFrame;
        this._gi.sunThreshold = GI_TIERS[preset].giSunThreshold;
        this._gi.shadowTexel = GI_TIERS[preset].giShadowTexel;
        this._gi.shadowMaxSize = GI_TIERS[preset].giShadowMaxSize;
        this._post.localExposure.enabled = t.localExposureEnabled;
        this._fog.enabled = t.volumetricFogEnabled;
        this._fog.tileSize = t.volumetricFogTileSize;
        this._fog.slices = t.volumetricFogSlices;
        this._fog.localShadows = t.volumetricFogLocalShadows;
        this._fog.invalidate();
        this._shadows.shelterEnabled = t.weatherShelterEnabled;
        this._shadows.shelterResolution = t.weatherShelterResolution;
        this._shadows.invalidateShelter();
        this._particlePasses.precipitationDensity = t.precipitationDensity;
        this._ssr.ssrResolutionScale = t.ssrResolutionScale;
        this._ssr.ssrSteps = t.ssrSteps;
        this._subsurface.subsurfaceEnabled = t.subsurfaceEnabled;
        this._subsurface.subsurfaceSamples = t.subsurfaceSamples;
        this._temporal.motionBlurEnabled = t.motionBlurEnabled;
        if (this._temporal.taaEnabled !== t.taaEnabled) {
            this._temporal.taaEnabled = t.taaEnabled;
            // Turning it on mid-session must not blend against whatever the buffer last held.
            this.invalidateTemporalHistory();
        }
        this._post.fxaaEnabled = t.fxaaEnabled;
        // Restore what the user authored rather than a hardcoded default: a tier without bloom has to
        // zero the live value, and re-selecting a tier with bloom must give back the same setting.
        this._post.bloomIntensity = t.bloomEnabled ? this._post.bloomIntensityUser : 0;
        if (this._ssil.ssaoResolutionScale !== t.ssaoResolutionScale || this._renderScale !== t.renderScale) {
            this._ssil.ssaoResolutionScale = t.ssaoResolutionScale;
            this._renderScale = t.renderScale;
            if (this.deviceReady) this._resizeBuffers(this._renderWidth, this._renderHeight);
        }
        this._shadows.recreateShadowTargets(t.shadowMapResolution, t.shadowCascades);
        this.shadowFilterMode = t.shadowFilterMode;
        this._shadows.shadowFilterRadius = t.shadowFilterRadius;
        this._particlePasses.particleLodDistanceScale = t.particleLodDistanceScale;
        this.textureDetailBias = t.textureDetailBias;
        // Re-applying the tier must not leave the label saying "custom" from an earlier manual tweak.
        this._quality = preset;
        // A preset moves a dozen knobs at once; tell any panel mirroring them to re-read.
        engineEventBus.emit('RENDER_SETTINGS_CHANGED');
    }

    public get shadowMapResolution(): number { return this._shadows.shadowMapResolution; }
    public set shadowMapResolution(size: number) {
        this._shadows.recreateShadowTargets(size, this._shadows.cascadeCount);
    }

    public get shadowsEnabled(): boolean { return this._shadows.shadowsEnabled; }
    public set shadowsEnabled(v: boolean) {
        if (this._shadows.shadowsEnabled === v) return;
        this._shadows.shadowsEnabled = v;
        // Switching off leaves the layers holding the last render; mark them so the next frame clears.
        if (!v) this._shadows.shadowMapsDirty = true;
    }

    /** How far the clustered light grid reaches. See {@link LightingPasses.clusterDistance}. */
    public get clusterDistance(): number { return this._lighting.clusterDistance; }
    public set clusterDistance(d: number) { this._lighting.clusterDistance = Math.max(1, d); }

    /** Lights in the grid this frame, index entries they generated, and per-cluster overflow. */
    public get lightGridStats(): { lights: number; indices: number; overflowed: number; uploadBytes: number } {
        return {
            lights: this._lighting.lightGrid.lightCount,
            indices: this._lighting.lightGrid.indexCount,
            overflowed: this._lighting.lightGrid.overflowed,
            uploadBytes: this._lighting.lightGrid.uploadBytes,
        };
    }

    /** Max view distance the cascades cover. Beyond it nothing is shadowed. */
    public get shadowDistance(): number { return this._shadows.shadowDistance; }
    public set shadowDistance(d: number) { this._shadows.shadowDistance = Math.max(1, d); }

    /** Split scheme blend: 0 = uniform slabs, 1 = logarithmic (more resolution up close). */
    public get shadowSplitLambda(): number { return this._shadows.shadowSplitLambda; }
    public set shadowSplitLambda(v: number) { this._shadows.shadowSplitLambda = Math.min(1, Math.max(0, v)); }

    /**
     * Constant bias along the light, in WORLD units — converted per cascade, so one value means the
     * same thing in all of them. Too small gives acne, too large detaches shadows from their casters.
     */
    public get shadowDepthBias(): number { return this._shadows.shadowDepthBias; }
    public set shadowDepthBias(v: number) { this._shadows.shadowDepthBias = Math.max(0, v); }

    /**
     * Offset along the surface normal before the lookup, in shadow texels. This is the knob that
     * clears acne on steeply lit surfaces without the peter-panning a larger depth bias causes.
     */
    public get shadowNormalBias(): number { return this._shadows.shadowNormalBias; }
    public set shadowNormalBias(v: number) { this._shadows.shadowNormalBias = Math.max(0, v); }

    /** PCF kernel radius in shadow texels; 0 collapses to a single (hard-edged) tap. */
    public get shadowFilterRadius(): number { return this._shadows.shadowFilterRadius; }
    public set shadowFilterRadius(v: number) {
        this._shadows.shadowFilterRadius = Math.min(16, Math.max(0, v));
        // The point-shadow face fov is derived from this — a wider kernel needs a wider overlap
        // border to reach into — and the cube cache keys on the light and its casters, neither of
        // which moved. Without this the maps keep the old projection while the shader assumes the new.
        this._shadows.pointShadowFullUpdate = true;
    }

    /** 0 = 3x3 tap grid (9 taps), 1 = 16-tap rotated Poisson disk (softer, ~2x the cost). */
    public get shadowFilterMode(): number { return this._shadows.shadowFilterMode; }
    public set shadowFilterMode(v: number) {
        this._shadows.shadowFilterMode = v === 1 ? 1 : 0;
        // With variants the filter is compiled into the lit programs: switch those over too.
        this._programs.requestVariantFilter(this._shadows.shadowFilterMode as ShadowFilter);
        // Without them, only the forward parallax names are filter-bound (see `_programs.physicalOf`). Drop their
        // aliases so the next bind resolves them to the other filter's variant.
        if (!this._programs.variants && this.deviceReady)
            for (const name of FILTER_DEPENDENT)
                if (name in EXTRA_LOGICAL_NAMES) this._shaderManager.removeShader(name);
    }

    /** How dark a fully shadowed pixel gets. 1 = full occlusion, lower lifts shadows artistically. */
    public get shadowStrength(): number { return this._shadows.shadowStrength; }
    public set shadowStrength(v: number) { this._shadows.shadowStrength = Math.min(1, Math.max(0, v)); }

    /** Fraction of each cascade's range used to cross-fade into the next; 0 leaves a hard seam. */
    public get shadowCascadeBlend(): number { return this._shadows.cascadeBlend; }
    public set shadowCascadeBlend(v: number) { this._shadows.cascadeBlend = Math.min(0.5, Math.max(0, v)); }

    /** Snap each cascade to a texel grid so shadow edges stop crawling as the camera moves. */
    public get shadowStabilize(): boolean { return this._shadows.shadowStabilize; }
    public set shadowStabilize(v: boolean) { this._shadows.shadowStabilize = v; }

    /** Re-rasterize distant cascades only every 2nd/4th frame. Large saving, invisible at distance. */
    public get shadowStagger(): boolean { return this._shadows.shadowStagger; }
    public set shadowStagger(v: boolean) { this._shadows.shadowStagger = v; }

    /** How far behind a cascade's slice the near plane reaches, so off-slice occluders still cast. */
    public get shadowCasterPad(): number { return this._shadows.shadowCasterPad; }
    public set shadowCasterPad(v: number) { this._shadows.shadowCasterPad = Math.max(0, v); }

    /**
     * Spot-light shadows, one perspective map per flagged spot light (capped at _shadows.MAX_SPOT_SHADOWS).
     * Independent of the directional cascades, but gated by the global `shadowsEnabled`.
     */
    public get spotShadowsEnabled(): boolean { return this._shadows.spotShadowsEnabled; }
    public set spotShadowsEnabled(v: boolean) {
        if (this._shadows.spotShadowsEnabled === v) return;
        this._shadows.spotShadowsEnabled = v;
        if (!v) this._shadows.spotShadowsDirty = true;
    }

    public get spotShadowResolution(): number { return this._shadows.spotShadowResolution; }
    public set spotShadowResolution(size: number) {
        const clamped = Math.min(2048, Math.max(256, 1 << Math.round(Math.log2(size))));
        if (clamped === this._shadows.spotShadowResolution) return;
        this._shadows.spotShadowResolution = clamped;
        if (!this.deviceReady) return;
        this._shadows.spotShadowFBO.create(clamped, ShadowPasses.MAX_SPOT_SHADOWS);
        this._shadows.spotShadowsDirty = true;
        this._shadows.spotShadowsActive = false;
    }

    /** Cap on a spot's far plane, derived otherwise from its attenuation coefficients. */
    public get spotShadowDistance(): number { return this._shadows.spotShadowDistance; }
    public set spotShadowDistance(d: number) { this._shadows.spotShadowDistance = Math.max(1, d); }

    /** Constant bias in DEPTH units — perspective depth does not convert from world units linearly. */
    public get spotShadowBias(): number { return this._shadows.spotShadowBias; }
    public set spotShadowBias(v: number) { this._shadows.spotShadowBias = Math.max(0, v); }

    /** How many spot lights can cast at once; extra casters go unshadowed rather than stealing a map. */
    public get maxSpotShadows(): number { return ShadowPasses.MAX_SPOT_SHADOWS; }

    /**
     * Translucent Shadow (graphics/translucentShadow.ts): materials with that option let light through their
     * shadow from the sun and spot lights. Off, they cast the plain shadow and the tint atlas is let go.
     */
    public get translucentShadowsEnabled(): boolean { return this._shadows.tint.enabled; }
    public set translucentShadowsEnabled(v: boolean) {
        if (this._shadows.tint.enabled === v) return;
        this._shadows.tint.enabled = v;
        this._shadows.requestFullUpdate();
    }

    /** Texels on a side of one tint-atlas layer: 512, 1024 or 2048. Applied from the next frame. */
    public get translucentShadowResolution(): number { return this._shadows.tint.resolution; }
    public set translucentShadowResolution(size: number) { this._shadows.tint.resolution = tintResolutionOf(size); }

    /** Whether a refracting solid's translucent shadow focuses its light into caustics. */
    public get translucentShadowCaustics(): boolean { return this._shadows.tint.caustics; }
    public set translucentShadowCaustics(v: boolean) { this._shadows.tint.caustics = v; }

    public get pointShadowsEnabled(): boolean { return this._shadows.pointShadowsEnabled; }
    public set pointShadowsEnabled(v: boolean) {
        if (this._shadows.pointShadowsEnabled === v) return;
        this._shadows.pointShadowsEnabled = v;
        if (!v) this._shadows.pointShadowsDirty = true;
        else this._shadows.pointShadowFullUpdate = true;
    }

    public get pointShadowResolution(): number { return this._shadows.pointShadowResolution; }
    public set pointShadowResolution(size: number) {
        // Capped at 1024 where spot allows 2048: this atlas is SIX layers per light, so 2K would be
        // 24 layers of 16 MB — more depth storage than every other target in the renderer combined.
        const clamped = Math.min(1024, Math.max(256, 1 << Math.round(Math.log2(size))));
        if (clamped === this._shadows.pointShadowResolution) return;
        this._shadows.pointShadowResolution = clamped;
        if (!this.deviceReady) return;
        this._shadows.pointShadowFBO.create(clamped, MAX_POINT_SHADOWS * 6);
        this._shadows.pointShadowsDirty = true;
        this._shadows.pointShadowsActive = false;
        // Fresh texStorage3D storage holds undefined depth, and the face fov moved with the
        // resolution besides — neither is something the cache key can see.
        this._shadows.pointShadowFullUpdate = true;
        this._shadows.pointShadowCache.invalidateAll();
        this._shadows.pointStaticCache.invalidateAll();
    }

    public get pointShadowDistance(): number { return this._shadows.pointShadowDistance; }
    public set pointShadowDistance(d: number) {
        this._shadows.pointShadowDistance = Math.max(1, d);
    }

    public get pointShadowBias(): number { return this._shadows.pointShadowBias; }
    public set pointShadowBias(v: number) { this._shadows.pointShadowBias = Math.max(0, v); }

    public get maxPointShadows(): number { return MAX_POINT_SHADOWS; }

    /** Editor debug: which cascade layer the 'shadow' channel shows. */
    public get shadowDebugLayer(): number { return this._shadows.shadowDebugLayer; }
    // Up to MAX_CASCADES: the far cascade's layer, when on, sits one past the last near cascade.
    public set shadowDebugLayer(n: number) { this._shadows.shadowDebugLayer = Math.min(MAX_CASCADES, Math.max(0, Math.round(n))); }

    public get shadowCascades(): number { return this._shadows.cascadeCount; }
    public set shadowCascades(n: number) {
        this._shadows.recreateShadowTargets(this._shadows.shadowMapResolution, n);
    }

    /**
     * How far the FAR cascade carries directional shadows, in view distance; 0 turns it off. Past
     * `shadowDistance` only the landscape and large casters (bounding radius ≥ 4 m) shadow, from one
     * extra layer that is re-rasterized only as the camera travels or something in it changes — a big
     * terrain's ridges and hills keep their shadows to the horizon for a terrain depth pass now and then.
     */
    public get shadowFarDistance(): number { return this._shadows.shadowFarDistance; }
    public set shadowFarDistance(d: number) {
        const next = Math.max(0, Number.isFinite(d) ? d : 0);
        const wasOn = this._shadows.shadowFarDistance > 0;
        this._shadows.shadowFarDistance = next;
        // Turning it on or off changes the layer count, and array storage is immutable.
        if ((next > 0) !== wasOn) this._shadows.recreateShadowTargets(this._shadows.shadowMapResolution, this._shadows.cascadeCount, true);
        this._shadows.farCascadeValid = false;
    }

    public get ssaoSamples(): number { return this._ssil.ssaoSamples; }
    public set ssaoSamples(n: number) {
        this._ssil.ssaoSamples = Math.min(64, Math.max(4, Math.round(n)));
        this._quality = 'custom';
    }

    public get ssaoResolutionScale(): number { return this._ssil.ssaoResolutionScale; }
    public set ssaoResolutionScale(scale: number) {
        const clamped = Math.min(1, Math.max(0.25, scale));
        if (clamped === this._ssil.ssaoResolutionScale) return;
        this._ssil.ssaoResolutionScale = clamped;
        this._quality = 'custom';
        if (this.deviceReady) this._resizeBuffers(this._renderWidth, this._renderHeight);
    }

    /** Snapshot every runtime-tunable render setting (for persisting a scene's look / publishing). */
    public getRenderSettings(): RenderSettings {
        return {
            quality: this._quality,
            renderScale: this._renderScale,
            ssaoSamples: this._ssil.ssaoSamples,
            ssaoResolutionScale: this._ssil.ssaoResolutionScale,
            shadowMapResolution: this._shadows.shadowMapResolution,
            shadowsEnabled: this._shadows.shadowsEnabled,
            shadowCascades: this._shadows.cascadeCount,
            shadowDistance: this._shadows.shadowDistance,
            shadowSplitLambda: this._shadows.shadowSplitLambda,
            shadowDepthBias: this._shadows.shadowDepthBias,
            shadowNormalBias: this._shadows.shadowNormalBias,
            shadowBiasVersion: SHADOW_BIAS_VERSION,
            shadowFilterRadius: this._shadows.shadowFilterRadius,
            shadowFilterMode: this._shadows.shadowFilterMode,
            shadowStrength: this._shadows.shadowStrength,
            shadowCascadeBlend: this._shadows.cascadeBlend,
            shadowStabilize: this._shadows.shadowStabilize,
            shadowStagger: this._shadows.shadowStagger,
            shadowCasterPad: this._shadows.shadowCasterPad,
            shadowFarDistance: this._shadows.shadowFarDistance,
            spotShadowsEnabled: this._shadows.spotShadowsEnabled,
            spotShadowResolution: this._shadows.spotShadowResolution,
            spotShadowDistance: this._shadows.spotShadowDistance,
            spotShadowBias: this._shadows.spotShadowBias,
            pointShadowsEnabled: this._shadows.pointShadowsEnabled,
            pointShadowResolution: this._shadows.pointShadowResolution,
            pointShadowDistance: this._shadows.pointShadowDistance,
            pointShadowBias: this._shadows.pointShadowBias,
            translucentShadowsEnabled: this._shadows.tint.enabled,
            translucentShadowResolution: this._shadows.tint.resolution,
            translucentShadowCaustics: this._shadows.tint.caustics,
            bloomEnabled: this._post.bloomIntensity > 0,
            clearColor: this.clearColor,
            // The AUTHORED value. Serializing `_view.exposure` saved whatever the meter was at when the
            // save happened, which made a scene's stored exposure depend on where the camera pointed.
            exposure: this._autoExposure.baseExposure,
            bloomThreshold: this._post.bloomThreshold,
            bloomKnee: this._post.bloomKnee,
            bloomIntensity: this._post.bloomIntensity,
            bloomMode: this._post.bloomMode,
            bloomMix: this._post.bloomMix,
            purkinjeStrength: this._post.purkinjeStrength,
            bloomMaskEnabled: this._post.bloomMaskEnabled,
            chromaticAberrationStrength: this._post.chromaticAberrationStrength,
            dofEnabled: this._post.dofEnabled,
            dofFocusDistance: this._post.dofFocusDistance,
            dofFocusRange: this._post.dofFocusRange,
            dofAperture: this._post.dofAperture,
            dofMaxBlur: this._post.dofMaxBlur,
            dofNearCutoff: this._post.dofNearCutoff,
            lensFlareIntensity: this._post.lensFlareIntensity,
            lensFlareThreshold: this._post.lensFlareThreshold,
            lensFlareGhosts: this._post.lensFlareGhosts,
            lensFlareHaloWidth: this._post.lensFlareHaloWidth,
            lensDirtTexture: this._post.lensDirtTexture,
            lensDirtIntensity: this._post.lensDirtIntensity,
            vignetteStrength: this._post.vignetteStrength,
            vignetteRoundness: this._post.vignetteRoundness,
            vignetteSmoothness: this._post.vignetteSmoothness,
            filmGrainIntensity: this._post.filmGrainIntensity,
            filmGrainSize: this._post.filmGrainSize,
            filmGrainColored: this._post.filmGrainColored,
            saturation: this._post.saturation,
            toneMapper: this._post.toneMapper,
            pipeline2D: this._pipeline2D,
            ambient2D: this.ambient2D,
            colorGradingLut: this._post.colorGradingLut,
            colorGradingIntensity: this._post.colorGradingIntensity,
            ssaoEnabled: this._ssil.ssaoEnabled,
            specularOcclusionEnabled: this._lighting.specularOcclusionEnabled,
            specularAaEnabled: this._modelDraw.specularAaEnabled,
            horizonOcclusionEnabled: this._lighting.horizonOcclusionEnabled,
            autoExposureEnabled: this._autoExposure.autoExposureEnabled,
            preExposure: this._autoExposure.preExposureEnabled,
            exposureCompensation: this._autoExposure.exposureCompensation,
            exposureCompensationCurve: this._autoExposure.exposureCompensationCurve.map(k => [k[0], k[1]] as ExposureCurveKey),
            exposureMinEV: this._autoExposure.exposureMinEV,
            exposureMaxEV: this._autoExposure.exposureMaxEV,
            exposureSpeedUp: this._autoExposure.exposureSpeedUp,
            exposureSpeedDown: this._autoExposure.exposureSpeedDown,
            ssaoRadius: this._ssil.ssaoRadius,
            ssaoPower: this._ssil.ssaoPower,
            ssaoBias: this._ssil.ssaoBias,
            ssaoThickness: this._ssil.ssaoThickness,
            ssilEnabled: this._ssil.ssilEnabled,
            ssilIntensity: this._ssil.ssilIntensity,
            ssrEnabled: this._ssr.ssrEnabled,
            giEnabled: this._gi.enabled,
            giResolutionScale: this._gi.resolutionScale,
            giRaysPerFrame: this._gi.raysPerFrame,
            giFillDrawsPerFrame: this._gi.fillDrawsPerFrame,
            giMultiBounce: this._gi.multiBounce,
            localExposureEnabled: this._post.localExposure.enabled,
            localExposureStrength: this._post.localExposure.strength,
            localExposureShadows: this._post.localExposure.shadowStops,
            localExposureHighlights: this._post.localExposure.highlightStops,
            volumetricFogEnabled: this._fog.enabled,
            volumetricFogTileSize: this._fog.tileSize,
            volumetricFogSlices: this._fog.slices,
            volumetricFogDistance: this._fog.distance,
            volumetricFogTemporal: this._fog.temporal,
            volumetricFogLocalLights: this._fog.localLights,
            volumetricFogLocalShadows: this._fog.localShadows,
            weatherShelterEnabled: this._shadows.shelterEnabled,
            weatherShelterResolution: this._shadows.shelterResolution,
            precipitationDensity: this._particlePasses.precipitationDensity,
            ssrResolutionScale: this._ssr.ssrResolutionScale,
            ssrSteps: this._ssr.ssrSteps,
            ssrMaxRoughness: this._ssr.ssrMaxRoughness,
            ssrMaxDistance: this._ssr.ssrMaxDistance,
            ssrThickness: this._ssr.ssrThickness,
            subsurfaceEnabled: this._subsurface.subsurfaceEnabled,
            subsurfaceSamples: this._subsurface.subsurfaceSamples,
            motionBlurEnabled: this._temporal.motionBlurEnabled,
            motionBlurIntensity: this._temporal.motionBlurIntensity,
            motionBlurSamples: this._temporal.motionBlurSamples,
            motionBlurJitter: this._temporal.motionBlurJitter,
            motionBlurMaxLength: this._temporal.motionBlurMaxLength,
            taaEnabled: this._temporal.taaEnabled,
            taaFeedback: this._temporal.taaFeedback,
            taaMotionFeedback: this._temporal.taaMotionFeedback,
            taaClipStrength: this._temporal.taaClipStrength,
            taaHistoryFilter: this._temporal.taaHistoryFilter,
            taaSharpness: this._temporal.taaSharpness,
            fxaaEnabled: this._post.fxaaEnabled,
            fxaaQuality: this._post.fxaaQuality,
            fxaaSubpixel: this._post.fxaaSubpixel,
            fxaaEdgeThreshold: this._post.fxaaEdgeThreshold,
            frustumCulling: this._visibility.frustumCulling,
            occlusionCulling: this._visibility.occlusionMode,
            foliageShadowDistance: this._foliage.foliageShadowDistance,
            foliagePrepass: this._foliage.foliagePrepass,
            foliageGpuCulling: this._foliage.foliageGpuCulling,
            effectsFollowTimeScale: this._wind.effectsFollowTimeScale,
            occlusionQueries: this._visibility.occlusionQueriesEnabled,
            lightOcclusionCulling: this._visibility.lightOcclusionCulling,
            cameraOutputsPerFrame: this._outputs.perFrame,
            foliageCullDistance: this._foliage.foliageCullDistance,
            particleLodDistanceScale: this._particlePasses.particleLodDistanceScale,
            textureDetailBias: this.textureDetailBias,
            textureBudgetMB: this._textureBudgetMB,
            foliageDensityFalloff: this._foliage.foliageDensityFalloff,
            foliageCellSize: this._foliage.foliageCellSize,
            terrainLodEnabled: this._visibility.terrainLodEnabled,
            terrainLodDistance1: this._visibility.terrainLodDistance1,
            terrainLodDistance2: this._visibility.terrainLodDistance2,
            terrainLodStep1: this._visibility.terrainLodStep1,
            terrainLodStep2: this._visibility.terrainLodStep2,
            terrainLayerTextureSize: this._terrainLayerTextureSize,
        };
    }

    /**
     * Restore settings captured by getRenderSettings. Partial-safe: missing keys keep their current
     * value. Values pass through the individual setters, so their clamping still applies.
     */
    public applyRenderSettings(s: Partial<RenderSettings> | null | undefined): void {
        if (!s) return;
        // Saved before the bias model changed and on its old defaults: today's instead (the old ones made shadows
        // start away from their casters). Anything saved since carries the version and is applied as it is.
        if (s.shadowBiasVersion === undefined) s = migrateShadowBiases(s);
        // Preset first: it is the coarse default that the individual keys below then refine, so
        // applying it afterwards would silently overwrite settings the caller explicitly saved.
        if (s.quality !== undefined) this.quality = s.quality;
        if (s.renderScale !== undefined) this.renderScale = s.renderScale;
        // Resolution and cascade count share one immutable-storage reallocation, so apply them in
        // a single call rather than letting the first setter rebuild an array the second discards.
        if (s.shadowMapResolution !== undefined || s.shadowCascades !== undefined)
            this._shadows.recreateShadowTargets(s.shadowMapResolution ?? this._shadows.shadowMapResolution,
                                        s.shadowCascades ?? this._shadows.cascadeCount);
        if (s.shadowsEnabled !== undefined) this.shadowsEnabled = s.shadowsEnabled;
        if (s.shadowDistance !== undefined) this.shadowDistance = s.shadowDistance;
        if (s.shadowSplitLambda !== undefined) this.shadowSplitLambda = s.shadowSplitLambda;
        if (s.shadowDepthBias !== undefined) this.shadowDepthBias = s.shadowDepthBias;
        if (s.shadowNormalBias !== undefined) this.shadowNormalBias = s.shadowNormalBias;
        if (s.shadowFilterRadius !== undefined) this.shadowFilterRadius = s.shadowFilterRadius;
        if (s.shadowFilterMode !== undefined) this.shadowFilterMode = s.shadowFilterMode;
        if (s.shadowStrength !== undefined) this.shadowStrength = s.shadowStrength;
        if (s.shadowCascadeBlend !== undefined) this.shadowCascadeBlend = s.shadowCascadeBlend;
        if (s.shadowStabilize !== undefined) this.shadowStabilize = s.shadowStabilize;
        if (s.shadowStagger !== undefined) this.shadowStagger = s.shadowStagger;
        if (s.shadowCasterPad !== undefined) this.shadowCasterPad = s.shadowCasterPad;
        if (s.shadowFarDistance !== undefined) this.shadowFarDistance = s.shadowFarDistance;
        if (s.spotShadowsEnabled !== undefined) this.spotShadowsEnabled = s.spotShadowsEnabled;
        if (s.spotShadowResolution !== undefined) this.spotShadowResolution = s.spotShadowResolution;
        if (s.spotShadowDistance !== undefined) this.spotShadowDistance = s.spotShadowDistance;
        if (s.spotShadowBias !== undefined) this.spotShadowBias = s.spotShadowBias;
        if (s.pointShadowsEnabled !== undefined) this.pointShadowsEnabled = s.pointShadowsEnabled;
        if (s.pointShadowResolution !== undefined) this.pointShadowResolution = s.pointShadowResolution;
        if (s.pointShadowDistance !== undefined) this.pointShadowDistance = s.pointShadowDistance;
        if (s.pointShadowBias !== undefined) this.pointShadowBias = s.pointShadowBias;
        if (s.translucentShadowsEnabled !== undefined) this.translucentShadowsEnabled = s.translucentShadowsEnabled;
        if (s.translucentShadowResolution !== undefined) this.translucentShadowResolution = s.translucentShadowResolution;
        if (s.translucentShadowCaustics !== undefined) this.translucentShadowCaustics = s.translucentShadowCaustics;
        if (s.ssaoSamples !== undefined) this.ssaoSamples = s.ssaoSamples;
        if (s.ssaoResolutionScale !== undefined) this.ssaoResolutionScale = s.ssaoResolutionScale;
        if (s.clearColor) this.clearColor = s.clearColor;
        if (s.exposure !== undefined) this.exposure = s.exposure;
        if (s.bloomThreshold !== undefined) this.bloomThreshold = s.bloomThreshold;
        if (s.bloomKnee !== undefined) this.bloomKnee = s.bloomKnee;
        if (s.bloomIntensity !== undefined) this.bloomIntensity = s.bloomIntensity;
        if (s.bloomMaskEnabled !== undefined) this._post.bloomMaskEnabled = s.bloomMaskEnabled;
        // Absent = physical, deliberately: a scene saved under threshold bloom re-grades to it, as every
        // scene re-graded to AgX. `bloomMode: 'threshold'` pins the old look back.
        this.bloomMode = s.bloomMode ?? 'physical';
        if (s.bloomMix !== undefined) this.bloomMix = s.bloomMix;
        // Absent = on: rod vision is how a night looks, and it never touches a lit pixel.
        this.purkinjeStrength = s.purkinjeStrength ?? 1;
        if (s.chromaticAberrationStrength !== undefined) this.chromaticAberrationStrength = s.chromaticAberrationStrength;
        if (s.dofEnabled !== undefined) this.dofEnabled = s.dofEnabled;
        if (s.dofFocusDistance !== undefined) this.dofFocusDistance = s.dofFocusDistance;
        if (s.dofFocusRange !== undefined) this.dofFocusRange = s.dofFocusRange;
        if (s.dofAperture !== undefined) this.dofAperture = s.dofAperture;
        if (s.dofMaxBlur !== undefined) this.dofMaxBlur = s.dofMaxBlur;
        if (s.dofNearCutoff !== undefined) this.dofNearCutoff = s.dofNearCutoff;
        if (s.lensFlareIntensity !== undefined) this.lensFlareIntensity = s.lensFlareIntensity;
        if (s.lensFlareThreshold !== undefined) this.lensFlareThreshold = s.lensFlareThreshold;
        if (s.lensFlareGhosts !== undefined) this.lensFlareGhosts = s.lensFlareGhosts;
        if (s.lensFlareHaloWidth !== undefined) this.lensFlareHaloWidth = s.lensFlareHaloWidth;
        if (s.lensDirtTexture !== undefined) this.lensDirtTexture = s.lensDirtTexture;
        if (s.lensDirtIntensity !== undefined) this.lensDirtIntensity = s.lensDirtIntensity;
        if (s.vignetteStrength !== undefined) this.vignetteStrength = s.vignetteStrength;
        if (s.vignetteRoundness !== undefined) this.vignetteRoundness = s.vignetteRoundness;
        if (s.vignetteSmoothness !== undefined) this.vignetteSmoothness = s.vignetteSmoothness;
        if (s.filmGrainIntensity !== undefined) this.filmGrainIntensity = s.filmGrainIntensity;
        if (s.filmGrainSize !== undefined) this.filmGrainSize = s.filmGrainSize;
        if (s.filmGrainColored !== undefined) this.filmGrainColored = s.filmGrainColored;
        if (s.saturation !== undefined) this.saturation = s.saturation;
        // Unconditional, unlike its neighbours: absent means "a scene from before the setting
        // existed", and it has to resolve to the same curve every time rather than inheriting
        // whatever the previous scene left on the renderer. Safe because every caller
        // (`App.setRenderSettings`, the player's boot, `applyAppData`) hands over a whole
        // `config.render` blob rather than a patch.
        this.toneMapper = s.toneMapper ?? 'agx';
        if (s.pipeline2D !== undefined) this.pipeline2D = s.pipeline2D;
        // Unconditional, as the tone mapper: a blob from before the setting means white, not the last scene's.
        this.ambient2D = s.ambient2D ?? [1, 1, 1];
        if (s.colorGradingLut !== undefined) this.colorGradingLut = s.colorGradingLut;
        if (s.colorGradingIntensity !== undefined) this.colorGradingIntensity = s.colorGradingIntensity;
        if (s.ssaoEnabled !== undefined) this.ssaoEnabled = s.ssaoEnabled;
        if (s.specularOcclusionEnabled !== undefined)
            this.specularOcclusionEnabled = s.specularOcclusionEnabled;
        if (s.specularAaEnabled !== undefined) this.specularAaEnabled = s.specularAaEnabled;
        if (s.horizonOcclusionEnabled !== undefined)
            this.horizonOcclusionEnabled = s.horizonOcclusionEnabled;
        if (s.autoExposureEnabled !== undefined) this.autoExposureEnabled = s.autoExposureEnabled;
        if (s.preExposure !== undefined) this.preExposureEnabled = s.preExposure;
        if (s.exposureCompensation !== undefined) this._autoExposure.exposureCompensation = s.exposureCompensation;
        // Whole-blob semantics like the tone mapper: a scene without a curve must not inherit the last one.
        this.exposureCompensationCurve = s.exposureCompensationCurve ?? [];
        if (s.exposureMinEV !== undefined) this._autoExposure.exposureMinEV = s.exposureMinEV;
        if (s.exposureMaxEV !== undefined) this._autoExposure.exposureMaxEV = s.exposureMaxEV;
        if (s.exposureSpeedUp !== undefined) this._autoExposure.exposureSpeedUp = Math.max(0, s.exposureSpeedUp);
        if (s.exposureSpeedDown !== undefined) this._autoExposure.exposureSpeedDown = Math.max(0, s.exposureSpeedDown);
        if (s.ssaoRadius !== undefined) this.ssaoRadius = s.ssaoRadius;
        if (s.ssaoPower !== undefined) this.ssaoPower = s.ssaoPower;
        if (s.ssaoBias !== undefined) this.ssaoBias = s.ssaoBias;
        if (s.ssaoThickness !== undefined) this.ssaoThickness = s.ssaoThickness;
        if (s.ssilEnabled !== undefined) this.ssilEnabled = s.ssilEnabled;
        if (s.ssilIntensity !== undefined) this.ssilIntensity = s.ssilIntensity;
        if (s.ssrEnabled !== undefined) this.ssrEnabled = s.ssrEnabled;
        if (s.giEnabled !== undefined) this.giEnabled = s.giEnabled;
        if (s.giResolutionScale !== undefined) this.giResolutionScale = s.giResolutionScale;
        if (s.giRaysPerFrame !== undefined) this.giRaysPerFrame = s.giRaysPerFrame;
        if (s.giFillDrawsPerFrame !== undefined) this.giFillDrawsPerFrame = s.giFillDrawsPerFrame;
        if (s.giMultiBounce !== undefined) this.giMultiBounce = s.giMultiBounce;
        if (s.localExposureEnabled !== undefined) this.localExposureEnabled = s.localExposureEnabled;
        if (s.localExposureStrength !== undefined) this.localExposureStrength = s.localExposureStrength;
        if (s.localExposureShadows !== undefined) this.localExposureShadows = s.localExposureShadows;
        if (s.localExposureHighlights !== undefined) this.localExposureHighlights = s.localExposureHighlights;
        if (s.volumetricFogEnabled !== undefined) this.volumetricFogEnabled = s.volumetricFogEnabled;
        if (s.volumetricFogTileSize !== undefined) this.volumetricFogTileSize = s.volumetricFogTileSize;
        if (s.volumetricFogSlices !== undefined) this.volumetricFogSlices = s.volumetricFogSlices;
        if (s.volumetricFogDistance !== undefined) this.volumetricFogDistance = s.volumetricFogDistance;
        if (s.volumetricFogTemporal !== undefined) this.volumetricFogTemporal = s.volumetricFogTemporal;
        if (s.volumetricFogLocalLights !== undefined) this.volumetricFogLocalLights = s.volumetricFogLocalLights;
        if (s.volumetricFogLocalShadows !== undefined) this.volumetricFogLocalShadows = s.volumetricFogLocalShadows;
        if (s.weatherShelterEnabled !== undefined) this.weatherShelterEnabled = s.weatherShelterEnabled;
        if (s.weatherShelterResolution !== undefined) this.weatherShelterResolution = s.weatherShelterResolution;
        if (s.precipitationDensity !== undefined) this.precipitationDensity = s.precipitationDensity;
        if (s.ssrResolutionScale !== undefined) this.ssrResolutionScale = s.ssrResolutionScale;
        if (s.ssrSteps !== undefined) this.ssrSteps = s.ssrSteps;
        if (s.ssrMaxRoughness !== undefined) this.ssrMaxRoughness = s.ssrMaxRoughness;
        if (s.ssrMaxDistance !== undefined) this.ssrMaxDistance = s.ssrMaxDistance;
        if (s.ssrThickness !== undefined) this.ssrThickness = s.ssrThickness;
        if (s.subsurfaceEnabled !== undefined) this.subsurfaceEnabled = s.subsurfaceEnabled;
        if (s.subsurfaceSamples !== undefined) this.subsurfaceSamples = s.subsurfaceSamples;
        if (s.motionBlurEnabled !== undefined) this.motionBlurEnabled = s.motionBlurEnabled;
        if (s.motionBlurIntensity !== undefined) this.motionBlurIntensity = s.motionBlurIntensity;
        if (s.motionBlurSamples !== undefined) this.motionBlurSamples = s.motionBlurSamples;
        if (s.taaEnabled !== undefined) this.taaEnabled = s.taaEnabled;
        if (s.motionBlurJitter !== undefined) this.motionBlurJitter = s.motionBlurJitter;
        if (s.motionBlurMaxLength !== undefined) this.motionBlurMaxLength = s.motionBlurMaxLength;
        if (s.taaFeedback !== undefined) this.taaFeedback = s.taaFeedback;
        if (s.taaMotionFeedback !== undefined) this.taaMotionFeedback = s.taaMotionFeedback;
        if (s.taaClipStrength !== undefined) this.taaClipStrength = s.taaClipStrength;
        if (s.taaHistoryFilter !== undefined) this.taaHistoryFilter = s.taaHistoryFilter;
        if (s.taaSharpness !== undefined) this.taaSharpness = s.taaSharpness;
        if (s.fxaaEnabled !== undefined) this.fxaaEnabled = s.fxaaEnabled;
        if (s.fxaaQuality !== undefined) this.fxaaQuality = s.fxaaQuality;
        if (s.fxaaSubpixel !== undefined) this.fxaaSubpixel = s.fxaaSubpixel;
        if (s.fxaaEdgeThreshold !== undefined) this.fxaaEdgeThreshold = s.fxaaEdgeThreshold;
        if (s.frustumCulling !== undefined) this.frustumCulling = s.frustumCulling;
        if (s.occlusionCulling !== undefined) this.occlusionCulling = s.occlusionCulling;
        if (s.foliageShadowDistance !== undefined) this.foliageShadowDistance = s.foliageShadowDistance;
        if (s.foliagePrepass !== undefined) this.foliagePrepass = s.foliagePrepass;
        if (s.foliageGpuCulling !== undefined) this.foliageGpuCulling = s.foliageGpuCulling;
        if (s.effectsFollowTimeScale !== undefined) this.effectsFollowTimeScale = s.effectsFollowTimeScale;
        if (s.occlusionQueries !== undefined) this.occlusionQueries = s.occlusionQueries;
        if (s.lightOcclusionCulling !== undefined) this.lightOcclusionCulling = s.lightOcclusionCulling;
        if (s.cameraOutputsPerFrame !== undefined) this.cameraOutputsPerFrame = s.cameraOutputsPerFrame;
        if (s.foliageCullDistance !== undefined) this.foliageCullDistance = s.foliageCullDistance;
        if (s.particleLodDistanceScale !== undefined) this.particleLodDistanceScale = s.particleLodDistanceScale;
        if (s.textureDetailBias !== undefined) this.textureDetailBias = s.textureDetailBias;
        if (s.textureBudgetMB !== undefined) this.textureBudgetMB = s.textureBudgetMB;
        if (s.foliageDensityFalloff !== undefined) this.foliageDensityFalloff = s.foliageDensityFalloff;
        if (s.foliageCellSize !== undefined) this.foliageCellSize = s.foliageCellSize;
        if (s.terrainLodEnabled !== undefined) this.terrainLodEnabled = s.terrainLodEnabled;
        if (s.terrainLodDistance1 !== undefined) this.terrainLodDistance1 = s.terrainLodDistance1;
        if (s.terrainLodDistance2 !== undefined) this.terrainLodDistance2 = s.terrainLodDistance2;
        if (s.terrainLodStep1 !== undefined) this.terrainLodStep1 = s.terrainLodStep1;
        if (s.terrainLodStep2 !== undefined) this.terrainLodStep2 = s.terrainLodStep2;
        if (s.terrainLayerTextureSize !== undefined) this.terrainLayerTextureSize = s.terrainLayerTextureSize;
    }

    // Editor "Renderer" debug channel currently blitted to screen ('final' = normal image).
    public get debugView(): DebugView { return this._debugViews.debugView; }
    public set debugView(view: DebugView) {
        this._debugViews.debugView = view;
        // 'cascades' is not a blit: the tint is produced inside the lighting shader itself, so the
        // flag has to reach a uniform rather than the present pass.
        this._shadows.debugCascades = view === 'cascades';
    }

    // Value-validity overlay for the selected debug channel. See `DebugViews.debugValidity`.
    public get debugValidity(): boolean { return this._debugViews.debugValidity; }
    public set debugValidity(on: boolean) { this._debugViews.debugValidity = on; }

    // Read-only mirrors of the grid state (set via setGridVisible / setGridPlane) for editor UIs.
    public get gridVisible(): boolean { return this._overlays.gridEnabled; }
    public get gridPlane(): 'xz' | 'xy' { return this._overlays.gridPlane === 1 ? 'xy' : 'xz'; }

    /** Editor: set (or clear) the instanced skeleton overlay drawn in the gizmo pass. */
    public setSkeletonOverlay(overlay: SkeletonOverlay | null): void {
        this._overlays.skeletonOverlay = overlay;
    }

    // The reference picture's texture, kept between pictures (a video uploads into it every frame).
    private _backdropTexture: Texture | null = null;
    private _backdropVersion = -1;

    /**
     * Editor: set (or clear) a reference picture drawn BEHIND the scene -- where no geometry is -- in the
     * overlay layer: an animator's video frame under the character. Uploaded at once whenever `version`
     * changes (the caller may then reuse its canvas), placed by `rect`, display-referred.
     */
    public setReferenceBackdrop(backdrop: ReferenceBackdrop | null): void {
        if (!backdrop || !backdrop.source || backdrop.width < 1 || backdrop.height < 1) {
            this._overlays.referenceBackdrop = null;
            return;
        }
        // Not load-only: copyExternalImageToTexture (how a canvas or video frame uploads) needs the
        // render-attachment usage on its destination as well as copy-dst.
        // Kept as the frame arrives, its top row first (TextureConfig.flipY's inverted sense: no flip on upload),
        // which is the orientation the backdrop shader samples: v = 0 at the picture's top, on both backends.
        this._backdropTexture ??= new Texture({ mipMap: false, wrapping: 'clamp', flipY: true });
        if (backdrop.version !== this._backdropVersion) {
            this._backdropTexture.uploadSource(backdrop.source, backdrop.width, backdrop.height);
            this._backdropVersion = backdrop.version;
        }
        this._overlays.referenceBackdrop = {
            texture: this._backdropTexture, rect: backdrop.rect, opacity: backdrop.opacity, flipX: !!backdrop.flipX,
        };
    }

}
