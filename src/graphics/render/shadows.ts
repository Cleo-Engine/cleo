import { bindElementStates } from './elementStateBinding';
import { enclosingFrustum } from '../../core/physicalCamera';
import { mat4, vec3 } from 'gl-matrix';
import { AnimatedModel } from '../../animation/animatedModel';
import { Frustum } from '../../core/frustum';
import { isEditorOnlyNode } from '../../core/scene/editorNodes';
import type { LandscapeNode } from '../../core/scene/nodes/landscapeNode';
import { LightNode } from '../../core/scene/nodes/lightNode';
import { ModelNode } from '../../core/scene/nodes/modelNode';
import { Scene } from '../../core/scene/scene';
import { shadowBlockSpans, buildShadowBlock } from '../../terrain/terrainShadowBlocks';
import { spotBoundingSphere } from '../clusters';
import { Framebuffer } from '../framebuffer';
import { LayeredDepthFramebuffer } from '../layeredDepthFramebuffer';
import { AreaLight, DirectionalLight, DEFAULT_ANGULAR_RADIUS, Spotlight, PointLight } from '../lighting';
import { Material, isFoliageMaterial } from '../material';
import { dissolves } from '../materialExtras';
import { masksCutout } from '../materialCoverage';
import { Mesh } from '../mesh';
import { Model } from '../model';
import { frameStats } from '../renderStats';
import type { RenderPassEncoder } from '../rhi/device';
import { device } from '../rhi/deviceHandle';
import type { RenderPipeline } from '../rhi/resources';
import { ADDITIVE_BLEND } from '../rhi/types';
import type { DepthStencilState, CullMode } from '../rhi/types';
import { TerrainFloorGrid, ShadowLayerCache, shadowReach, sliceCornerFactor, cascadeSphereAroundEye, staggeredCascadeDue, EYE_FIT_MARGIN, receiverInnerRadius, isFreeShadowSlot, shadowTouchesSphere } from '../shadowCasters';
import { AREA_SHADOW_HALF_FOV, MAX_CASCADES, CascadeSphere, ShadowCasterBounds, SpotShadowSlots, MAX_POINT_SHADOWS, PointShadowCache, CasterMotion, lightViewMatrix, mixNumber, HASH_SEED, pushCasterBounds, mixTransform, spotShadowFar, pointShadowFov, POINT_SHADOW_FACES, assignProbeShadowSlots, type ProbeShadowCandidate, mixString, computeCascadeSplits, staleCascadeCovers, STAGGER_MARGIN, quantizeRadius, cascadeDepthScale, cascadeSphereFromPerspective, cascadeSphereFromCorners, buildCascadeMatrix, SHADOW_DEPTH_BIAS_DEFAULT, SHADOW_NORMAL_BIAS_DEFAULT } from '../shadowMath';
import { godRaySamples } from './nodeQuality';
import { TextureManager } from '../systems/textureManager';
import { Texture } from '../texture';
import { VolumetricGodRaysProgram, ScreenProgram, SHADOW_PROGRAMS, TINT_PROGRAMS, ShadowMapCardProgram } from './programs';
import { castsShadowCards, makeShadowCard, type ShadowCard } from '../shadowCard';
import { Geometry } from '../../core/geometry';
import { ShadowTintAtlas, TINT_CAUSTIC_BLEND, TINT_MULTIPLY_BLEND } from './translucentShadows';
import { castsTranslucentShadow, shadowTintOf, tintAnimates, TINT_SPOT_VIEW, type ShadowTintInputs } from '../translucentShadow';
import type { FrameView } from './frameView';
import type { FrameTargets } from './frameTargets';
import type { PassEncoder } from './passEncoder';
import type { PipelineCache } from './pipelineCache';
import type { BindGroupCache } from './bindGroups';
import type { ViewProjection } from './viewProjection';
import type { CloudSubsystem } from './featureSubsystems';
import { ShaderManager } from '../systems/shaderManager';
import { DEPTH_WRITE, shadowCasterDepth } from './pipelineCache';
import type { RenderSubsystems } from './subsystems';
import { shelterMatrix, footprintKey, type ShelterFootprint } from './weatherPack';
import { unitDirection } from '../../core/math';
import { lightBakes, lightInView, resolveBakeSun } from './viewSun';
import type { FoliageSubsystem } from './featureSubsystems';

/**
 * One punctual-light shadow atlas, spot or point, as the shared layer routine sees it. The FBOs are read
 * through functions because they are allocated in `initialize()`, after this object is built.
 */
interface PunctualAtlas {
    /** The depth passes' label — on its own line, where the profiler-label test finds it. */
    readonly label: string;
    live(): LayeredDepthFramebuffer;
    statics(): LayeredDepthFramebuffer;
    readonly liveCache: PointShadowCache;
    readonly staticCache: PointShadowCache;
    /** Edge of one layer, in texels: what a layer copy covers. */
    resolution(): number;
}

/** The casters standing in one shadow layer's frustum, split static/dynamic, with a hash of each (`_frustumCasters`). */
export interface FrustumCasters {
    statics: ShadowCasterRecord[];
    dynamics: ShadowCasterRecord[];
    staticCount: number;
    dynamicCount: number;
    staticHash: number;
    dynamicHash: number;
}

/**
 * One shadow caster, gathered once per frame and shared by every shadow layer that frame: the cascades,
 * the far cascade, spot slots and point faces. See `ShadowPasses._ensureShadowCasters`.
 */
export interface ShadowCasterRecord {
    node: ModelNode;
    /** The node's world bounding sphere: a live reference, valid for this frame. */
    sphere: { center: vec3; radius: number };
    state: ShadowCasterState;
    /** How far its shadow can travel along the sun this frame (`shadowReach`). */
    reach: number;
    /** The owning terrain's heights version when this is a landscape chunk, else -1. */
    terrainVersion: number;
    /** A mesh drawn in place of the node's own — a terrain shadow block (terrain/terrainShadowBlocks.ts). */
    mesh: Mesh | null;
    /**
     * The node's per-object record and the table epoch it belongs to: found once per epoch, then reused by
     * every layer of every light (a node's matrix cannot change between them). -1: not yet this epoch.
     */
    row: number;
    rowEpoch: number;
}

/** One landscape's chunk casters, and their spheres and reaches packed `x, y, z, r, reach` for the layer test. */
export interface TerrainCasterSet {
    key: number;
    records: ShadowCasterRecord[];
    packed: Float32Array;
}

/** One landscape's far-cascade terrain blocks: meshes, their records, and what they were built from. */
export interface TerrainBlockSet {
    terrain: object | null;
    version: number;
    step: number;
    /** Positions each block's mesh was last uploaded from, so an unchanged block re-uploads nothing. */
    positions: Float32Array[];
    meshes: Mesh[];
    bounds: { min: [number, number, number]; max: [number, number, number] }[];
    records: ShadowCasterRecord[];
    recordsKey: number;
    lastUsed: number;
}

/**
 * What a caster draws with — program, pipeline, cutout — kept per node across frames and rebuilt only
 * when an input it was resolved from changes.
 */
export interface ShadowCasterState {
    model: Model | AnimatedModel;
    material: Material;
    /** `_pipelines.epoch` (and the cube-capture winding) the pipeline was built under. */
    epoch: number;
    shaderType: string;
    cullMode: CullMode;
    /** The vertex buffer the pipeline reads (Model.vertexProgram). */
    builtFor: string;
    pipeline: RenderPipeline;
    skinned: boolean;
    anyCutout: boolean;
    /** One draw over the whole index buffer, rather than one per casting submesh. */
    wholeBuffer: boolean;
    /**
     * Translucent Shadow (graphics/translucentShadow.ts): some casting submesh casts one, every casting submesh
     * does. Such submeshes leave the sun's near cascades and the spot maps for the tint atlas.
     */
    tintAny: boolean;
    tintAll: boolean;
    /** The pipeline drawing it into a tint layer's receiver depth: nothing culled, so its lit side is kept. Lazy. */
    receiverPipeline: RenderPipeline | null;
    /** The node's identity, for the layer hashes. */
    id: number;
    /** The draw state — pipeline, cutout textures and thresholds — as one number, for the layer hashes. */
    key: number;
    pipelineId: number;
    /** The shadow reach, and the sphere, sun and ground it was found for (see `_ensureShadowCasters`). */
    reach: number;
    reachKey: number;
    reachX: number; reachY: number; reachZ: number; reachR: number;
}

export type ShadowCutout = {
    texture: Texture, cutoff: number, useRed: boolean,
    /** The material's Dissolve extra for the cutout programs' `u_dissolve` (amount, size, edge, 1), or absent. */
    dissolve?: Float32Array,
};

/** What ShadowPasses reads from the renderer that owns it: its own state, not another subsystem's. */
export interface ShadowPassesHost {
    readonly deviceReady: boolean;
    readonly renderHeight: number;
    readonly renderWidth: number;
    readonly thumbnailMode: boolean;
}

/**
 * The frame's shadow maps: the caster set gathered once per frame and shared by every layer, the
 * directional cascades (fit, staggered, kept when unchanged) and the landscape-scale far cascade, the
 * spot atlas and point cubes with their static caches, the packed uniforms the lit programs read,
 * and the volumetric god rays that march them. Split out of Renderer.
 */
/**
 * A sun shadow map fit round ONE place — a light probe, a GI volume — that a bake lights with in the
 * cascades' place (one layer whose split reaches past everything it sees). Each owner keeps its own, so a
 * bake drawn one frame and relit the next is not clobbered by another's in between.
 */
export class ProbeShadowMap {
    public fbo: LayeredDepthFramebuffer | null = null;
    /** Texels on a side of the map last drawn. */
    public size = 1;
    /** Whether the last `renderProbeShadows` drew it. */
    public ready = false;
    /** The key light's direction (its travel) when it was drawn. */
    public readonly lightDir: vec3 = vec3.create();
    public readonly matrix: mat4 = mat4.create();
    public readonly matPacked: Float32Array = new Float32Array(MAX_CASCADES * 16);
    public readonly splitPacked: Float32Array = new Float32Array(MAX_CASCADES);
    public readonly depthScalePacked: Float32Array = new Float32Array(MAX_CASCADES);
    public readonly texelPacked: Float32Array = new Float32Array(MAX_CASCADES);
    /** Times drawn (tests, the profiler). */
    public draws = 0;

    public delete(): void {
        this.fbo?.delete();
        this.fbo = null;
        this.ready = false;
    }
}

/**
 * The spot and point shadow maps of a light-probe capture's own (ShadowPasses.renderProbePunctualShadows): one map
 * per spot light and an unwrapped cube per point light that reaches the probe, nearest first, in the main atlases'
 * layout but apart from them. The main atlases belong to the lights the CAMERA is among; a probe in the next room
 * needs its own lamps' shadows, and drawing them into the camera's layers would throw away those layers' caches.
 */
export class ProbePunctualShadows {
    public spotFbo: LayeredDepthFramebuffer | null = null;
    public pointFbo: LayeredDepthFramebuffer | null = null;
    /** Layer (spot) or slot (point, six layers each) per light id. */
    public readonly spotSlots = new Map<string, number>();
    public readonly pointSlots = new Map<string, number>();
    public readonly spotMatPacked: Float32Array;
    public readonly spotTexelScalePacked: Float32Array;
    public readonly pointMatPacked: Float32Array;
    public pointTexelScale = 0;
    /** Texels on a side of each atlas as last drawn. */
    public spotSize = 1;
    public pointSize = 1;
    /** Whether the last `renderProbePunctualShadows` drew them (with no light to shadow, it drew none). */
    public ready = false;
    /** Times drawn (tests, the profiler). */
    public draws = 0;

    constructor(public readonly maxSpot: number, public readonly maxPoint: number) {
        this.spotMatPacked = new Float32Array(maxSpot * 16);
        this.spotTexelScalePacked = new Float32Array(maxSpot);
        this.pointMatPacked = new Float32Array(maxPoint * 6 * 16);
    }

    public get spotCount(): number { return this.spotSlots.size; }
    public get pointCount(): number { return this.pointSlots.size; }

    public get byteSize(): number { return (this.spotFbo?.texture.byteSize ?? 0) + (this.pointFbo?.texture.byteSize ?? 0); }

    public delete(): void {
        this.spotFbo?.delete();
        this.pointFbo?.delete();
        this.spotFbo = this.pointFbo = null;
        this.spotSlots.clear();
        this.pointSlots.clear();
        this.ready = false;
    }
}

export class ShadowPasses {
    private readonly _shaderManager = ShaderManager.Instance;

    constructor(private readonly _host: ShadowPassesHost,
                private readonly _view: FrameView,
                private readonly _targets: FrameTargets,
                private readonly _passes: PassEncoder,
                private readonly _pipelines: PipelineCache,
                private readonly _bindGroups: BindGroupCache,
                private readonly _projection: ViewProjection,
                private readonly _clouds: CloudSubsystem,
                private readonly _foliage: FoliageSubsystem,
                private readonly _sys: RenderSubsystems) {}

    // ---- Cascaded shadow maps --------------------------------------------------------------
    // ONE depth TEXTURE_2D_ARRAY, a layer per cascade, sampled by every lighting path through
    // shaders/environment/shadows.glsl.
    public shadowCascadeFBO!: LayeredDepthFramebuffer;
    public cascadeCount: number = 3;

    // The matrices the layers were last RASTERIZED with, not this frame's fit: a staggered cascade is
    // re-rendered every 2nd or 4th frame, and the matrix must follow the pixels or the shadows slide.
    public cascadeMatrices: mat4[] = [];
    public cascadeSplits: number[] = [];

    /** Per cascade: 1 / world depth range, converting the world-unit depth bias into depth units. */
    public cascadeDepthScales: number[] = [];

    /** Per cascade: world size of one shadow texel, scaling the normal-offset bias. */
    public cascadeTexelSizes: number[] = [];

    /** True for the frame when the cascades hold a valid render (a caster exists and shadows are on). */
    public shadowsActive: boolean = false;

    // True once something has been rendered into the shadow maps. A scene with no casting light must
    // clear them once — they are several 4096² layers, so not every frame.
    public shadowMapsDirty: boolean = false;

    // Force every cascade to re-rasterize next frame, bypassing the stagger. Required after a
    // reallocation: fresh `texStorage3D` storage holds undefined depth, which reads as false shadow.
    private _shadowFullUpdate: boolean = true;

    // Whole-array upload buffers plus cached `[0]` locations for the cascade uniforms — a basic-type
    // uniform array is only reachable through its [0] location. Sized to MAX_CASCADES, never the live count.
    private _cascadeMatPacked: Float32Array = new Float32Array(MAX_CASCADES * 16);
    private _cascadeSplitPacked: Float32Array = new Float32Array(MAX_CASCADES);
    private _cascadeDepthScalePacked: Float32Array = new Float32Array(MAX_CASCADES);
    private _cascadeTexelPacked: Float32Array = new Float32Array(MAX_CASCADES);

    /**
     * Per cascade: the sphere its layer was last rasterized around. A staggered cascade is skipped only
     * while that sphere still contains this frame's slice — see `staleCascadeCovers`.
     */
    private _cascadeFitSpheres: CascadeSphere[] = Array.from({ length: MAX_CASCADES }, () => ({ center: vec3.create(), radius: 0 }));
    private _cascadeFitLightDirs: vec3[] = Array.from({ length: MAX_CASCADES }, () => vec3.create());

    /** One layer's shadow casters in light view space, for fitting its near plane. */
    private _casterBounds: ShadowCasterBounds = { data: new Float32Array(256), count: 0 };
    private _casterLightView: mat4 = mat4.create();

    // ---- Shadow casters, shared by every shadow layer (graphics/shadowCasters.ts) --------------
    /**
     * This frame's casters, gathered once by `_ensureShadowCasters`; valid up to `_casterCount`. Each node
     * keeps its record object across frames (`_casterRecordOf`), and a landscape its chunks' (`_terrainCasters`).
     */
    private readonly _casterRecords: ShadowCasterRecord[] = [];
    private readonly _casterRecordByNode = new WeakMap<ModelNode, ShadowCasterRecord>();
    private readonly _terrainCasterCache = new WeakMap<LandscapeNode, TerrainCasterSet>();

    /** This frame's terrain caster sets, one per visible landscape; their records follow the others'. */
    private readonly _terrainSets: TerrainCasterSet[] = [];

    /** How many of `_casterRecords` are not terrain: those come first. */
    private _nonTerrainCount: number = 0;
    private _casterCount: number = 0;

    /** The frame and scene `_casterRecords` were gathered for. */
    private _castersFrame: number = -1;
    private _castersScene: Scene | null = null;
    /** The render mask the casters were gathered for (FrameView.renderMask): a view on other layers gathers again. */
    private _castersMask: number = -1;
    /** And the sun they were gathered along (`shadowLight`). */
    private _castersLight: LightNode | null = null;

    /** The casters one layer draws, picked from `_casterRecords` by `_selectLayerCasters`. */
    private readonly _layerCasters: ShadowCasterRecord[] = [];
    private _layerCasterCount: number = 0;

    // ---- Shadow cards (graphics/shadowCard.ts): a sprite effect casts its frame on a card turned to the sun ----------
    /** This frame's cards, gathered once by `_gatherShadowCards`; valid up to `_cardCount`, each with its reach. */
    private readonly _cards: ShadowCard[] = [];
    private _cardReach: Float32Array = new Float32Array(8);
    private _cardCount: number = 0;
    /** The cards one cascade draws, picked by `_selectLayerCards`. */
    private readonly _layerCards: ShadowCard[] = [];
    private _layerCardCount: number = 0;
    /** The unit quad a card is drawn on (position + uv, as a sprite's), built outside any pass. */
    private _cardQuad: Mesh | null = null;
    private readonly _toSun: vec3 = vec3.create();
    private readonly _cardVec: number[][] = [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]];

    /** The unit direction the sun's light travels this frame. */
    public readonly shadowLightUnit: vec3 = vec3.fromValues(0, -1, 0);

    /** The lowest point anything visible can be shaded at this frame — where a shadow volume ends. */
    private _receiverFloorY: number = 0;

    /** Each visible landscape's ground grid, for shadow volumes that end on the terrain under them. */
    private readonly _floorGrids: TerrainFloorGrid[] = [];

    private readonly _terrainFloors = new WeakMap<LandscapeNode, {
        grid: TerrainFloorGrid; terrain: object | null; version: number; x: number; y: number; z: number;
    }>();

    private _floorScratch: Float32Array = new Float32Array(0);
    private readonly _shadowCasterStates = new WeakMap<ModelNode, ShadowCasterState>();

    private readonly _shadowCutoutMemo = new WeakMap<Material, { frame: number; cut: ShadowCutout | null }>();

    /** Per cascade-array layer: the content hash it was last drawn with, so an unchanged layer is kept. */
    private readonly _shadowLayerCache = new ShadowLayerCache(MAX_CASCADES + 1);
    private readonly _shadowLayerDrawn = new Float64Array(MAX_CASCADES + 1).fill(-Infinity);

    /** How the layer being drawn picks a terrain chunk's level — see `_shadowLodFor`. */
    private _layerLodMode: 'camera' | 'beyond' | 'coarse' | 'finest' = 'camera';
    private _layerLodRadius: number = 0;
    private readonly _farReachSphere: CascadeSphere = { center: vec3.create(), radius: 0 };

    /**
     * A kept layer is still redrawn this often, so an edit no hash input sees — vertices rewritten in
     * place, a texture's pixels replaced under the same object — catches up within half a second.
     */
    private static readonly SHADOW_LAYER_MAX_AGE = 32;
    private static readonly FAR_LAYER_MAX_AGE = 120;

    /**
     * The depth state of every shadow pipeline, foliage casters included: the shared DEPTH_WRITE object,
     * so the key memo hits and the casters' pipeline memo compares one identity.
     */
    public static readonly SHADOW_DEPTH: DepthStencilState = DEPTH_WRITE;

    /** The depth state for a caster pipeline culling `cullMode`: see SHADOW_DEPTH_TWO_SIDED (pipelineCache.ts). */
    public static shadowDepthFor(cullMode: CullMode): DepthStencilState {
        return shadowCasterDepth(cullMode);
    }

    // ---- Far cascade: landscape-scale shadows past the near cascades ------------------------
    // One extra layer of the cascade array (index `cascadeCount`), fit around the CAMERA rather than
    // its view so turning costs nothing, holding only terrain and large casters, and re-rasterized only
    // when the camera has moved a fraction of its reach, the sun turned, or something it holds changed.
    /** View distance the far cascade reaches; 0 = off (no extra layer is even allocated). */
    public shadowFarDistance: number = 0;
    private _farCascadeMatrix: mat4 = mat4.create();
    private _farCascadeMatPacked: Float32Array = new Float32Array(16);
    private _farCascadeDepthScale: number = 0;
    private _farCascadeTexelSize: number = 0;

    /** The reach the shader is told this frame: 0 while the far layer is off or holds nothing yet. */
    private _farCascadeActiveDistance: number = 0;
    private _farCascadeFit: CascadeSphere = { center: vec3.create(), radius: 0 };
    private _farCascadeLightDir: vec3 = vec3.create();
    public farCascadeValid: boolean = false;

    /** Fraction of its reach the camera may travel before the far cascade is re-fit. */
    private static readonly FAR_MOVE_FRACTION = 0.125;

    /** A model this large casts into the far cascade alongside the terrain; anything smaller is lost in a texel. */
    private static readonly FAR_CASTER_MIN_RADIUS = 4;

    // ---- Shadow tunables (all authored in Studio's Renderer mode) -----------------------
    public shadowsEnabled: boolean = true;
    public shadowDistance!: number;

    /** Split scheme blend: 0 = uniform slabs, 1 = logarithmic. */
    public shadowSplitLambda: number = 0.5;

    /**
     * Constant bias along the light, in WORLD units (converted per cascade — see cascadeDepthScales), for the
     * sun and, as a step toward the light, for spot and point lights. Small, because the casters are drawn
     * front-face culled (the map holds their far side) and the two-sided ones carry a slope bias of their
     * own (SHADOW_DEPTH_TWO_SIDED): 3 cm, the old default, kept anything thinner than that from casting at
     * all, so shadows started a few centimetres from the toes and the edges of things standing on the ground.
     */
    public shadowDepthBias: number = SHADOW_DEPTH_BIAS_DEFAULT;

    /**
     * Offset along the surface normal before the lookup, in shadow texels, shaped by the light's angle
     * (shadows.wgsl `cleoNormalOffsetShare`): all of it edge-on to the light, none facing it.
     */
    public shadowNormalBias: number = SHADOW_NORMAL_BIAS_DEFAULT;

    /** PCF kernel radius in shadow texels; 0 collapses to a single (hard-edged) tap. */
    public shadowFilterRadius: number = 1.0;

    /** 0 = 3x3 tap grid, 1 = 16-tap rotated Poisson. */
    public shadowFilterMode: number = 0;
    public shadowStrength: number = 1.0;

    /** Fraction of a cascade's range used to cross-fade into the next one; 0 = a hard seam. */
    public cascadeBlend: number = 0.1;
    public shadowStabilize: boolean = true;
    public shadowStagger: boolean = true;

    /** How far behind a cascade's slice the near plane reaches, so off-slice occluders still cast. */
    public shadowCasterPad: number = 50;

    /** Editor debug: tint each pixel by the cascade it selected. */
    public debugCascades: boolean = false;

    /** Editor debug: which cascade layer the 'shadow' channel blits. */
    public shadowDebugLayer: number = 0;

    // Suppress the SUN's shadow lookups for the current draw. Set while capturing a light probe: the
    // cascades are fit to the MAIN camera, so a probe elsewhere samples outside all of them. Point and spot
    // maps are world-space (a cube or a frustum around the light), so a capture keeps those: a torch the
    // probe sees through a wall must not light its bake as if the wall were not there.
    public shadowsSuppressed: boolean = false;

    // Suppress point and spot shadow lookups as well. Nothing sets it today; it is the switch a caller
    // that cannot trust this frame's punctual maps would use.
    public punctualShadowsSuppressed: boolean = false;

    // The frame's shadow-casting light so post passes (volumetric god rays) know the sun.
    public shadowLight: LightNode | null = null;

    // ---- Translucent Shadow --------------------------------------------------------------------
    /**
     * The tint atlas (render/translucentShadows.ts): a layer per near cascade or spot map that sees a material
     * with Translucent shadow on, holding the light that gets past it. Those casters leave that view's depth map.
     */
    public readonly tint = new ShadowTintAtlas();
    /** Per cascade layer and per spot layer: bumped whenever it is redrawn, for the caustics marched against it. */
    private readonly _cascadeDepthVersion = new Float64Array(MAX_CASCADES + 1);
    private readonly _spotDepthVersion = new Float64Array(4);
    private readonly _tintMemo = new WeakMap<Material, { frame: number; inputs: ShadowTintInputs | null }>();
    private readonly _tintRecords: ShadowCasterRecord[] = [];
    private readonly _tintView = new Float32Array(4);
    private readonly _tintLight = new Float32Array(4);
    private readonly _tintVec = new Float32Array(4);
    private readonly _tintBase = new Float32Array(4);
    private readonly _tintTranslucency = new Float32Array(4);
    private readonly _tintParams = new Float32Array(4);
    private readonly _tintFlags = new Float32Array(4);
    private readonly _tintFresnel = new Float32Array(4);
    private readonly _tintAbsorb = new Float32Array(4);
    private readonly _tintRipple = new Float32Array(4);
    private readonly _tintBound = new Float32Array(4);
    private readonly _tintTarget = new Float32Array(4);
    /** How far a caustic's march reaches, metres: light bent further than this is too spread to show. */
    private static readonly CAUSTIC_REACH = 25;
    /** The caustic march's widening steps, and the halvings that refine where it crossed. */
    private static readonly CAUSTIC_STEPS = 16;
    private static readonly CAUSTIC_HALVINGS = 5;

    // ---- Spot-light shadows ------------------------------------------------------------------
    // A second depth array, one PERSPECTIVE map per casting spot light. Capped low: each caster is a
    // full extra depth rasterization, sampled inside the shader's per-light loop.
    public static readonly MAX_SPOT_SHADOWS = 4;
    public spotShadowFBO!: LayeredDepthFramebuffer;

    // Atlas layer per light id. Keyed by NODE ID, never `LightNode.index`, which Scene recomputes
    // from traversal order whenever any node is added or removed.
    public spotSlots: SpotShadowSlots = new SpotShadowSlots(ShadowPasses.MAX_SPOT_SHADOWS);
    public spotShadowMatrices: mat4[] = [];
    private _spotShadowMatPacked: Float32Array = new Float32Array(ShadowPasses.MAX_SPOT_SHADOWS * 16);
    private _spotShadowTexelScalePacked: Float32Array = new Float32Array(ShadowPasses.MAX_SPOT_SHADOWS);

    public spotShadowsEnabled: boolean = true;
    public spotShadowResolution: number = 1024;

    /** Cap on a spot's derived far plane, so a barely-attenuating light cannot stretch its map flat. */
    public spotShadowDistance: number = 100;
    /** Extra constant bias in DEPTH units, on top of the world-unit `shadowDepthBias`; 0 by default. */
    public spotShadowBias: number = 0;
    public spotShadowsActive: boolean = false;
    public spotShadowsDirty: boolean = false;
    private _spotView: mat4 = mat4.create();
    private _spotProj: mat4 = mat4.create();
    private _spotTarget: vec3 = vec3.create();
    private _spotUp: vec3 = vec3.create();

    // ---- Point-light shadows -----------------------------------------------------------------
    // A third depth array, holding an UNWRAPPED cube map per casting point light: six consecutive
    // layers, one per face, `slot * 6 + face`. Not a hardware cubemap — WebGL2 has no cubemap arrays
    // and cannot attach a cube face as a depth target at all; see chunks/shadows.wgsl and shadowMath.
    //
    // Capped low for a reason a spot light does not share: a caster here is SIX depth rasterizations,
    // where a spot light is one. The cull-and-cache below is what makes that affordable.
    public pointShadowFBO!: LayeredDepthFramebuffer;

    // Slot per light id. Keyed by NODE ID, never `LightNode.index` — same reason as the spot atlas,
    // and the class is not spot-specific despite its name.
    public pointSlots: SpotShadowSlots = new SpotShadowSlots(MAX_POINT_SHADOWS);
    public pointShadowMatrices: mat4[] = [];
    private _pointShadowMatPacked: Float32Array = new Float32Array(MAX_POINT_SHADOWS * 6 * 16);

    /** 2*tan(halfFov)/resolution. ONE value: every face and every slot shares the widened fov. */
    private _pointShadowTexelScale: number = 0;

    /** Per point-shadow FACE (atlas layer): what the live layer was last drawn with. */
    public readonly pointShadowCache: PointShadowCache = new PointShadowCache(MAX_POINT_SHADOWS * 6);

    /** Per face: what the static-only copy was last drawn with. */
    public readonly pointStaticCache: PointShadowCache = new PointShadowCache(MAX_POINT_SHADOWS * 6);

    /** The static-only copy of every point-shadow face (see `_frustumCasters`). */
    public pointStaticFBO!: LayeredDepthFramebuffer;

    /** The same pair for the spot maps, one layer per light. */
    private readonly _spotShadowCache: PointShadowCache = new PointShadowCache(ShadowPasses.MAX_SPOT_SHADOWS);
    private readonly _spotStaticCache: PointShadowCache = new PointShadowCache(ShadowPasses.MAX_SPOT_SHADOWS);
    public spotStaticFBO!: LayeredDepthFramebuffer;

    /** The two punctual atlases for `_prepareStaticAtlas` and `_drawCachedLayer`. */
    private readonly _spotAtlas: PunctualAtlas = {
        label: 'spotShadow',
        live: () => this.spotShadowFBO,
        statics: () => this.spotStaticFBO,
        liveCache: this._spotShadowCache,
        staticCache: this._spotStaticCache,
        resolution: () => this.spotShadowResolution,
    };
    private readonly _pointAtlas: PunctualAtlas = {
        label: 'pointShadow',
        live: () => this.pointShadowFBO,
        statics: () => this.pointStaticFBO,
        liveCache: this.pointShadowCache,
        staticCache: this.pointStaticCache,
        resolution: () => this.pointShadowResolution,
    };
    private readonly _casterMotion = new CasterMotion();
    private readonly _layerFrustum = new Frustum();

    private readonly _frustumCasterLists: FrustumCasters = {
        statics: [], dynamics: [], staticCount: 0, dynamicCount: 0, staticHash: 0, dynamicHash: 0,
    };

    public pointShadowsEnabled: boolean = true;
    public pointShadowResolution: number = 512;

    /** Cap on a point light's derived far plane, mirroring `spotShadowDistance`. */
    public pointShadowDistance: number = 50;
    /** Extra constant bias in DEPTH units, as `spotShadowBias`; 0 by default. */
    public pointShadowBias: number = 0;
    public pointShadowsActive: boolean = false;
    public pointShadowsDirty: boolean = false;

    // Force every slot to re-rasterize next frame, bypassing the cache. Required after a
    // reallocation (fresh texStorage3D holds undefined depth) and after anything that moves the face
    // projection, which the cache key deliberately does not carry.
    public pointShadowFullUpdate: boolean = true;
    private _pointView: mat4 = mat4.create();
    private _pointProj: mat4 = mat4.create();
    private _pointTarget: vec3 = vec3.create();
    public shadowMapResolution: number = 2048;

    // Culls shadow casters against a cascade's light-space volume. Separate from `_frustum`, the
    // camera's — both are live during the shadow pass.
    public shadowFrustum: Frustum = new Frustum();

    // Preallocated scratch for _computeCascadeMatrix, which runs once per cascade per frame. None of
    // it outlives the call.
    private _csmProj: mat4 = mat4.create();
    private _csmInvVP: mat4 = mat4.create();
    private _csmCorners: vec3[] = Array.from({ length: 8 }, () => vec3.create());
    private _csmSplits: number[] = new Array(MAX_CASCADES).fill(0);
    private _csmSphere: CascadeSphere = { center: vec3.create(), radius: 0 };
    private _csmScratch = { view: mat4.create(), proj: mat4.create(), up: vec3.create(), center: vec3.create() };
    private _csmForward: vec3 = vec3.create();

    /**
     * The texture and threshold a material's shadow should be cut out with, or null for a solid caster.
     *
     * Mirrors the surface shaders' precedence exactly — a dedicated mask first, then a PBR base
     * colour's alpha — because a shadow that disagreed with the surface about which texels exist is
     * worse than no cutout at all. `useRed` says which channel the chosen texture carries it in. A mask
     * that is a transparent material's opacity map does not cut (graphics/materialCoverage.ts).
     *
     * Returning null is the common case and is what keeps this free: the caster pass then takes its
     * original path, one draw for a whole merged model with no material bound at all.
     */
    public shadowCutoutOf(material: Material): { texture: Texture, cutoff: number, useRed: boolean } | null {
        const cutoff = material.properties.get('alphaCutoff');
        if (!cutoff || cutoff <= 0) return null;

        if (masksCutout(material)) {
            const id = material.textures.get('maskMap');
            const texture = id ? TextureManager.Instance.getTexture(id) : null;
            if (texture) return { texture, cutoff, useRed: true };
        }
        // No mask: only the PBR family falls back to the base colour's alpha, matching its shader.
        if (material.type === 'pbr' && material.properties.get('hasBaseColorTexture')) {
            const id = material.textures.get('baseColorTexture');
            const texture = id ? TextureManager.Instance.getTexture(id) : null;
            if (texture) return { texture, cutoff, useRed: false };
        }
        return null;
    }

    /**
     * `shadowCutoutOf` for a placed caster, which also dissolves with its material's Dissolve extra
     * (graphics/materialExtras.ts): such a caster takes the cutout program even with no texture to cut by
     * (the fallback texture, threshold 0), and `u_dissolve` carries the extra so its shadow loses the
     * texels its surface does. Instanced foliage keeps `shadowCutoutOf`: extras do not reach those layers.
     */
    private _casterCutoutOf(material: Material): ShadowCutout | null {
        const cut = this.shadowCutoutOf(material);
        if (!dissolves(material)) return cut;
        const p = material.properties;
        const dissolve = Float32Array.of(Number(p.get('dissolveAmount')) || 0, Number(p.get('dissolveScale')) || 0.25,
                                         Number(p.get('dissolveEdgeWidth')) || 0, 1);
        return cut ? { ...cut, dissolve }
                   : { texture: this._bindGroups.fallbackTexture, cutoff: 0, useRed: false, dissolve };
    }
    private static readonly _NO_DISSOLVE = new Float32Array(4);
    /**
     * The translucent casters' texture bindings (chunks/translucentShadowCaster.wgsl): colour, cutout, then the opacity
     * map and the ORM at 6 and 8. The caustic programs also bind the view's depth at 4; the multiply ones leave a hole.
     */
    private static readonly _TINT_BINDINGS: readonly number[] = [0, 2, 6, 8];
    private static readonly _TINT_CAUSTIC_BINDINGS: readonly number[] = [0, 2, 4, 6, 8];

    /**
     * How much wider this scene's sun makes the shadow filter, relative to the real sun.
     *
     * The specular half of "a light has a size" is exact — see `sphereLightSample` / `discLightSample`.
     * The shadow half is not, and cannot be without a blocker search: this scales a CONSTANT penumbra
     * by the source's angular size, so a bigger sun gets a proportionally softer edge, but the penumbra
     * still does not grow with distance from the caster the way a real one does. It exists so the two
     * systems stop flatly contradicting each other.
     *
     * A real PCSS blocker search was attempted and BACKED OUT — see DIRECT_LIGHTING_ROADMAP.md. It needs
     * the cascade array bound a second time with a plain sampler, and that combination makes naga keep
     * `#extension GL_EXT_texture_shadow_lod : require`, which this driver rejects outright.
     *
     * Anchored on the REAL sun, so the default reproduces the previous shadows exactly and no baseline
     * moves unless a scene authors a different one. Capped, because the filter is a fixed tap count and
     * a very wide radius turns a smooth penumbra into visible banding rather than a softer edge.
     */
    private _sunPenumbraScale(): number {
        const light = this.shadowLight?.light;
        if (!(light instanceof DirectionalLight)) return 1;
        const ratio = light.angularRadius / DEFAULT_ANGULAR_RADIUS;
        return Math.min(ShadowPasses.MAX_SUN_PENUMBRA_SCALE, Math.max(1, ratio));
    }

    /** Beyond this the fixed tap count bands rather than softens. Measured, not principled. */
    private static readonly MAX_SUN_PENUMBRA_SCALE = 8;

    /** `u_cloudShadowSun` with no strength: no cloud shadow (a view whose sun is not the sky's). */
    private static readonly _NO_CLOUD_SHADOW = [0, 0, 0, 0];

    // Cloud-shadow uniforms (chunks/shadows.wgsl `cleoCloudShadow`), refreshed once per frame.
    private readonly _cloudShadowSun = [0, 0, 0, 0];
    private readonly _cloudShadowSlab = [0, 0, 0, 0];
    private readonly _cloudShadowShape = [0, 0, 0, 0];
    private readonly _cloudShadowWind = [0, 0, 0, 0];

    /** Scratch for `VolumetricCloudsNode.resolveWind` — the cloud pass and the cloud shadows read the same drift. */
    public readonly cloudWindDir: [number, number, number] = [0, 0, 0];

    /** Optical depth a cloud of unit absorption casts per unit of column density. Tuned by eye. */
    private static readonly CLOUD_SHADOW_EXTINCTION = 6;

    /**
     * Cloud shadows are on while the Sky Light asks for them and the scene has visible clouds. They
     * follow the scene's sun, not the clouds' own light override: the ground is lit by the scene sun.
     * Strength 0 (in `.w`) is what turns the shader's evaluation off entirely.
     */
    public prepareCloudShadow(scene: Scene): void {
        const sun = this._cloudShadowSun;
        sun[3] = 0;
        const skyLight = scene.skyLight;
        const clouds = scene.volumetricClouds;
        if (this._host.thumbnailMode || !skyLight || !skyLight.cloudShadows || skyLight.cloudShadowStrength <= 0
            || !clouds || !clouds.enabled || clouds.opacity <= 0 || clouds.coverage <= 0) return;
        // The sky's sun (render/viewSun.ts): the clouds are the sky's, and shadow the light the sky is lit by.
        const light = this._sys.lighting.skySunOf(scene);
        if (!light) return;
        // The key light's direction: at night the clouds shadow the moonlight.
        const f = this._sys.lighting.dirOf(light);
        const len = Math.hypot(f[0], f[1], f[2]) || 1;
        sun[0] = -f[0] / len; sun[1] = -f[1] / len; sun[2] = -f[2] / len;
        sun[3] = skyLight.cloudShadowStrength;

        const slab = this._cloudShadowSlab;
        slab[0] = clouds.baseAltitude; slab[1] = clouds.thickness; slab[2] = clouds.baseScale; slab[3] = clouds.coverage;
        const shape = this._cloudShadowShape;
        shape[0] = clouds.cloudType; shape[1] = clouds.anvilBias;
        // The raymarch's own density scale, times the composite opacity: a faded-out layer casts less.
        shape[2] = Math.min(1, Math.max(0, clouds.density / 2.5)) * clouds.opacity;
        shape[3] = clouds.absorption * ShadowPasses.CLOUD_SHADOW_EXTINCTION;
        // The same drift the cloud pass draws (clouds.ts `windOffset`), frozen at the bake while the
        // clouds are drawn from it — so the shadows stay under the clouds whatever the wind did since.
        const drift = this._clouds.cloudWindOffset(scene, clouds);
        const wind = this._cloudShadowWind;
        wind[0] = drift[0]; wind[1] = drift[1]; wind[2] = drift[2];
    }

    /**
     * Upload every shadow uniform to the CURRENTLY BOUND program and bind the cascade array. A basic
     * uniform array is only reachable through its `[0]` location, so those are cached per program.
     * A program that declares none of them gets null locations and no-op writes, as intended.
     */
    public uploadShadowUniforms(shaderKey: string): void {
        const shader = this._shaderManager.getShader(shaderKey);
        if (!shader) return;

        // Every uniform here goes through `setUniform`, arrays included. Never a raw
        // `getUniformLocation`: that returns null for a std140 block member — indistinguishable from an
        // unused uniform — so an `if (loc)` guard silently drops every write on a WGSL program.
        // A light-probe capture reads its own map in the cascades' place: one layer fit round the probe,
        // whose split reaches past everything the probe sees (see `beginProbeShadows`).
        const map = this._activeProbeMap;
        const probe = map !== null;
        const active = probe || (this.shadowsActive && !this.shadowsSuppressed);
        this._shaderManager.setUniform('u_shadowsEnabled', active);
        this._shaderManager.setUniform('u_cascadeCount', probe ? 1 : this.cascadeCount);

        const texel = 1 / (map ? map.size : this.shadowMapResolution);
        this._shaderManager.setUniform('u_shadowTexel', [texel, texel]);
        this._shaderManager.setUniform('u_shadowDepthBias', this.shadowDepthBias);
        this._shaderManager.setUniform('u_shadowNormalBias', this.shadowNormalBias);
        this._shaderManager.setUniform('u_shadowFilterRadius',
                                       this.shadowFilterRadius * this._sunPenumbraScale());
        this._shaderManager.setUniform('u_shadowFilterMode', this.shadowFilterMode);
        this._shaderManager.setUniform('u_shadowStrength', this.shadowStrength);
        this._shaderManager.setUniform('u_cascadeBlend', this.cascadeBlend);
        this._shaderManager.setUniform('u_debugCascades', this.debugCascades && active);

        this._shaderManager.setUniform('u_cascadeMatrices', map ? map.matPacked : this._cascadeMatPacked);
        this._shaderManager.setUniform('u_cascadeSplits', map ? map.splitPacked : this._cascadeSplitPacked);
        this._shaderManager.setUniform('u_cascadeDepthScale', map ? map.depthScalePacked : this._cascadeDepthScalePacked);
        this._shaderManager.setUniform('u_cascadeTexelSize', map ? map.texelPacked : this._cascadeTexelPacked);
        this._shaderManager.setUniform('u_farCascadeMatrix', this._farCascadeMatPacked);
        this._shaderManager.setUniform('u_farCascadeDistance', probe ? 0 : this._farCascadeActiveDistance);
        this._shaderManager.setUniform('u_farCascadeDepthScale', this._farCascadeDepthScale);
        this._shaderManager.setUniform('u_farCascadeTexelSize', this._farCascadeTexelSize);

        // Cloud shadows ride the directional term, so every program that shades with the sun gets them. Only when
        // that is the sky's sun: the clouds shadow the light they are lit by, not a view's IR flood.
        this._shaderManager.setUniform('u_cloudShadowSun',
                                       (probe && !this._view.feed) || this._view.sun === this._view.skySun
                                           ? this._cloudShadowSun : ShadowPasses._NO_CLOUD_SHADOW);
        this._shaderManager.setUniform('u_cloudShadowSlab', this._cloudShadowSlab);
        this._shaderManager.setUniform('u_cloudShadowShape', this._cloudShadowShape);
        this._shaderManager.setUniform('u_cloudShadowWind', this._cloudShadowWind);

        // The sampler must point at a COMPLETE texture on every frame, shadows on or off — an
        // incomplete sampler is a draw-time error, not merely a wrong colour.
        // On the RHI path the bind group does both halves and the backend picks the unit, so binding
        // here as well would put the array on two units.


        // --- spot shadows --- (a probe capture's own maps while one reads them: `activateProbePunctualShadows`)
        const pp = this._activePunctual;
        const spotOn = !this.punctualShadowsSuppressed && (pp ? pp.spotCount > 0 : this.spotShadowsActive);
        this._shaderManager.setUniform('u_spotShadowsEnabled', spotOn);

        const spotTexel = 1 / (pp ? pp.spotSize : this.spotShadowResolution);
        this._shaderManager.setUniform('u_spotShadowTexel', [spotTexel, spotTexel]);
        this._shaderManager.setUniform('u_spotShadowBias', this.spotShadowBias);
        this._shaderManager.setUniform('u_spotShadowMatrices', pp ? pp.spotMatPacked : this._spotShadowMatPacked);
        this._shaderManager.setUniform('u_spotShadowTexelScale', pp ? pp.spotTexelScalePacked : this._spotShadowTexelScalePacked);

        // --- point shadows ---
        const pointOn = !this.punctualShadowsSuppressed && (pp ? pp.pointCount > 0 : this.pointShadowsActive);
        this._shaderManager.setUniform('u_pointShadowsEnabled', pointOn);

        const pointTexel = 1 / (pp ? pp.pointSize : this.pointShadowResolution);
        this._shaderManager.setUniform('u_pointShadowTexel', [pointTexel, pointTexel]);
        this._shaderManager.setUniform('u_pointShadowBias', this.pointShadowBias);
        this._shaderManager.setUniform('u_pointShadowTexelScale', pp ? pp.pointTexelScale : this._pointShadowTexelScale);
        this._shaderManager.setUniform('u_pointShadowMatrices', pp ? pp.pointMatPacked : this._pointShadowMatPacked);

        // --- translucent shadows (chunks/shadowTint.wgsl): none while a probe reads its own map; the spot
        // tint layers belong to the camera's spot maps, so none while a probe reads its own spot maps either ---
        this.tint.upload(this._shaderManager, !probe && active, !pp && spotOn);
    }

    /**
     * Repack the per-cascade arrays into the upload buffers, once, after the cascade pass. The matrix
     * goes through `_projection.uvProducing`: the lighting shader turns a world position into a shadow-map TEXTURE
     * COORDINATE, so it takes the same clip-to-uv flip every fullscreen reconstruction does.
     * The depth half is untouched — `_projection.uvProducing` negates only Y.
     */
    private _packCascadeUniforms(): void {
        for (let i = 0; i < MAX_CASCADES; i++) {
            this._cascadeMatPacked.set(this._projection.uvProducing(this.cascadeMatrices[i]), i * 16);
            this._cascadeSplitPacked[i] = this.cascadeSplits[i];
            this._cascadeDepthScalePacked[i] = this.cascadeDepthScales[i];
            this._cascadeTexelPacked[i] = this.cascadeTexelSizes[i];
        }
        this._farCascadeMatPacked.set(this._projection.uvProducing(this._farCascadeMatrix));
    }

    /**
     * The direction a point light is given so it can ride the spot path.
     *
     * Any unit vector does: with `coneScale = 0` the cone factor is 1.0 whatever `dot(L, -direction)`
     * comes to. It must not be ZERO, though — `evaluateSpotLight` normalizes it, and `normalize(0)` is
     * NaN, which would blacken every pixel the light touches.
     */
    public static readonly POINT_DIRECTION = [0, 0, -1];

    // Volumetric god rays for the SkyAtmosphere sun: a half-res raymarch bounded by scene depth,
    // shadow-tested per step, additively upsampled into the pre-bloom scene buffer.
    // No shadow-casting directional light -> uniform (unoccluded) haze.
    /**
     * Volumetric light shafts, raymarched at half resolution and composited additively INTO `target` —
     * before bloom by default, so the shafts bloom and tonemap like any other light. In place, which is
     * why the graph declares this a `readWrites` rather than a stage of the chain.
     */
    public renderGodRays(scene: Scene, scratch: Framebuffer, target: Framebuffer): void {
        const node = scene.skyAtmosphere;
        if (!node || !node.godRaysEnabled) return;
        // The shafts are the sky sun's light through the air: a view lit by another sun (night vision under an IR
        // flood) has none of it to show.
        if (this._view.sun !== this._view.skySun) return;

        // The key light: the sun by day, the moon at night.
        const key = this._sys.lighting.keyLight;
        const s: [number, number, number] = key
            ? [-this._sys.lighting.keyLightDir[0], -this._sys.lighting.keyLightDir[1], -this._sys.lighting.keyLightDir[2]]
            : this._sys.sky.atmosphereSunDir(scene, node);
        // Light color: the scene directional light's diffuse when the atmosphere tracks it, else the
        // node's own sun color.
        let lightColor: [number, number, number] = [node.sunColor[0], node.sunColor[1], node.sunColor[2]];
        if (key) {
            lightColor = [key.color[0], key.color[1], key.color[2]];
        } else if (node.useSceneSun) {
            const light = this._sys.lighting.skySunOf(scene);
            if (light) lightColor = [light.light.diffuse[0], light.light.diffuse[1], light.light.diffuse[2]];
        }
        // Pass A: raymarch at half resolution into the scratch buffer the graph handed us. Blend off:
        // plain write. Who else may use that storage is the pool's question now, not a comment's.
        const rayPass = this._passes.beginFullscreenPass(scratch.renderTarget, 'godRays', false,
                                                  undefined, false);
        const rayPipeline = this._pipelines.fullscreen('godRays', VolumetricGodRaysProgram);
        rayPass.setPipeline(rayPipeline);

        this._shaderManager.bind('godRays');
        rayPass.setBindGroup(0, this._bindGroups.textureGroup(rayPipeline, 0, [this._targets.sceneDepth.depth]));
        this._shaderManager.setUniform('u_invViewProj', this._view.invViewProj);
        this._shaderManager.setUniform('u_viewPos', this._view.camera.position);
        this._shaderManager.setUniform('u_sunDir', s);
        this._shaderManager.setUniform('u_lightColor', lightColor);
        this._shaderManager.setUniform('u_tint', node.godRayTint);
        // In-scattered light is proportional to the light doing the scattering: times the key light's
        // internal intensity (1 = REFERENCE_ILLUMINANCE, the level the shafts were tuned at under the
        // sun), so a 2 lux moon draws shafts 40,000 times fainter than the sun's, and the sun's fade at
        // the horizon fades them with it. Without the term the moon's haze was the sun's, and once
        // lights kept real values it was the brightest thing in a night scene.
        // Pre-exposed like every source: the shafts are added to the chain's pre-exposed image.
        this._shaderManager.setUniform('u_intensity', node.godRayExposure * (key ? key.intensity : 1) * this._view.preExposure);
        this._shaderManager.setUniform('u_density', node.godRayDensity);
        this._shaderManager.setUniform('u_anisotropy', node.godRayAnisotropy);
        this._shaderManager.setUniform('u_maxDistance', node.godRayMaxDistance);
        this._shaderManager.setUniform('u_steps', godRaySamples(node.godRaySamples, this._view.nodeQuality));
        this._shaderManager.setUniform('u_view', this._view.camera.viewMatrix);
        // With no caster the cascade lookups all return "lit" and the shafts degrade to uniform haze,
        // which is why this pass needs no shadow-present branch of its own any more.
        this.uploadShadowUniforms('godRays');
        // Sun cascades only — see `_bindGroups.frameLightingGroup`. The shafts come from the directional light.
        rayPass.setBindGroup(3, this._bindGroups.frameLightingGroup(rayPipeline, false));
        this._passes.drawFullscreen(rayPass);
        this._passes.endFullscreenPass(rayPass);

        // Pass B: additively upsample into the chain buffer the graph handed us. In place — which
        // stage that is depends on where the user put this effect, and is not this method's business.
        const upPass = this._passes.beginFullscreenPass(target.renderTarget,
                                                 'godRaysUpsample', false, undefined, false);
        const upPipeline = this._pipelines.fullscreen('screen', ScreenProgram, ADDITIVE_BLEND);
        upPass.setPipeline(upPipeline);
        upPass.setBindGroup(0, this._bindGroups.textureGroup(upPipeline, 0, [scratch.colors[0]]));
        this._passes.drawFullscreen(upPass);
        this._passes.endFullscreenPass(upPass);
    }

    /**
     * Reset every cascade layer to the far plane, so every shadow lookup passes and nothing is
     * occluded. Idempotent: the dirty flag keeps it to one pass rather than clearing 4096² layers
     * every frame.
     */
    /**
     * Redraw every cascade layer at the next `renderCascades`, whatever the stagger and the layer cache
     * remember. A preview pane (Renderer `_renderPreviews`) refits the cascades for its own camera; the
     * editing view's next frame must not keep a layer judged against that fit.
     */
    public requestFullUpdate(): void {
        this._shadowFullUpdate = true;
    }

    public clearShadowMaps(): void {
        if (!this.shadowMapsDirty) return;
        this.shadowCascadeFBO.clearAll();
        this.shadowMapsDirty = false;
        // Every layer now holds the far plane, whatever the stagger and the layer cache remember drawing.
        this._shadowLayerCache.invalidateAll();
        this._shadowFullUpdate = true;
        this.farCascadeValid = false;
    }

    /**
     * Draw `count` of `casters` into the bound depth target for one light-space matrix. The records come
     * from `_ensureShadowCasters` with program, pipeline and cutout already resolved, so per caster this is
     * a frustum test, the model matrix and the draw. Skinned meshes take the skinned depth shader so the
     * shadow follows the animated pose.
     */
    private _renderShadowCasters(pass: RenderPassEncoder, casters: readonly ShadowCasterRecord[], count: number,
                                 lightSpace: mat4, skipTint: boolean = false, receivers: boolean = false): void {
        let bound: string | null = null;
        // The pipeline last SET, not merely last built. Most scenes use two, so re-setting an identical
        // one per caster was several undeduped raw `gl` calls plus a state-array allocation, for nothing.
        let boundPipeline: RenderPipeline | null = null;
        // Cull against the LIGHT's frustum, not the camera's.
        this.shadowFrustum.setFromViewProjection(lightSpace);
        let modelSet = false;
        const lastModel = this._shadowLastModel;

        // Every caster's per-object record, appended and uploaded once — by the first layer of the
        // epoch; every later layer of every light finds them on its records. A landscape's chunks share
        // one matrix, so they collapse to one record.
        const objects = this._sys.objects, modelDraw = this._sys.modelDraw;
        const epoch = objects.epoch;
        for (let k = 0; k < count; k++) {
            const record = casters[k];
            if (record.rowEpoch !== epoch) { record.row = modelDraw.ensureRow(record.node); record.rowEpoch = epoch; }
        }
        objects.flush();
        let objectData = false;

        for (let k = 0; k < count; k++) {
            const record = casters[k];
            const node = record.node, state = record.state;
            // A caster whose every casting part has a Translucent shadow is the tint atlas's in this view.
            if (skipTint && state.tintAll) continue;
            if (this._sys.visibility.frustumCulling) {
                const s = record.sphere;
                if (!this.shadowFrustum.intersectsSphere(s.center[0], s.center[1], s.center[2], s.radius)) continue;
            }

            // The pipeline carries depth on, depth writes on, and the cull mode `_shadowCasterStateOf`
            // picked. Uniforms live per-program, so (re)set u_lightSpace whenever the program changes.
            // A tint layer's receiver depth keeps every face, nearest wins: the side the light lands on.
            const pipeline = receivers ? this._receiverPipelineOf(state) : state.pipeline;
            if (pipeline !== boundPipeline) {
                pass.setPipeline(pipeline);
                boundPipeline = pipeline;
                // The object table's group right after the pipeline (WebGL2 hands units out again).
                objectData = this._bindGroups.declaresObjectData(pipeline);
                if (objectData) pass.setBindGroup(2, this._bindGroups.objectDataGroup(pipeline, objects.texture));
            }
            if (state.shaderType !== bound) {
                this._shaderManager.setUniform('u_lightSpace', this._projection.clipProjection(lightSpace));
                bound = state.shaderType;
                modelSet = false;
            }

            // A program reading the object table takes the matrix from the record; the others (skinned)
            // get u_model, only when it differs from the last draw's.
            const row = objectData ? record.row : 0;
            const world = node.vertexTransform;
            if (!objectData && (!modelSet || !ShadowPasses._sameMatrix(lastModel, world))) {
                this._shaderManager.setUniform('u_model', world);
                lastModel.set(world);
                modelSet = true;
            }

            // A skinned caster's palette rides in the object table (the caster's record): every skinned program reads it.

            // Depth-only, so no material is bound — a merged model normally casts its whole buffer in
            // ONE call. Only when some submesh opts out of shadows, or needs its own cutout texture,
            // does this fall back to ranges.
            const model = node.model;
            const materials = model.materials;
            if (model.elementDraw) bindElementStates(pass, pipeline, model);
            if (state.anyCutout) {
                // Per submesh, because the mask texture and threshold are per material. A merged model
                // is rare here and a cut-out one rarer still, so the extra binds are not on any hot
                // path — and a model with no cutout never reaches this branch at all.
                const submeshes = model.hasSubmeshes ? model.submeshes : null;
                const n = submeshes ? submeshes.length : 1;
                for (let i = 0; i < n; i++) {
                    if (submeshes && node.isSubmeshHidden(i)) continue;   // a part Studio hid (ModelNode.hiddenSubmeshes)
                    const caster = materials[i] ?? materials[0];
                    if (!caster.config.castShadow || caster.config.wireframe) continue;
                    if (skipTint && this._castsTint(caster)) continue;
                    const cut = this._shadowCutoutCached(caster);
                    // A solid submesh inside an otherwise cut-out model still has to be drawn, and the
                    // cutout program is what is bound — so give it a threshold nothing can fall below.
                    this._shaderManager.setUniform('u_cutoff', cut ? cut.cutoff : 0.0);
                    this._shaderManager.setUniform('u_useRed', cut ? cut.useRed : false);
                    this._shaderManager.setUniform('u_dissolve', cut?.dissolve ?? ShadowPasses._NO_DISSOLVE);
                    pass.setBindGroup(0, this._bindGroups.textureGroup(pipeline, 0,
                        [cut ? cut.texture : this._bindGroups.fallbackTexture]));
                    const start = submeshes ? submeshes[i].start : 0;
                    const drawCount = submeshes ? submeshes[i].count : 0;
                    this._passes.recordDraw(pass, model.mesh, start, drawCount, -1, row);
                }
            } else if (record.mesh) {
                this._passes.recordDraw(pass, record.mesh, 0, 0, -1, row);
            } else if (state.wholeBuffer && !(skipTint && state.tintAny)) {
                this._passes.recordDraw(pass, model.mesh, 0, 0, this._shadowLodFor(record), row);
            } else {
                const submeshes = model.submeshes;
                for (let i = 0; i < submeshes.length; i++) {
                    if (node.isSubmeshHidden(i)) continue;   // a part Studio hid (ModelNode.hiddenSubmeshes)
                    const caster = materials[i] ?? materials[0];   // see ModelDraw.drawSubmeshes: never index past the array
                    if (!caster.config.castShadow || caster.config.wireframe) continue;
                    if (skipTint && this._castsTint(caster)) continue;
                    this._passes.recordDraw(pass, model.mesh, submeshes[i].start, submeshes[i].count, -1, row);
                }
            }
        }
    }

    /**
     * Gather this frame's shadow casters ONCE, for every shadow layer to share. Each layer used to walk
     * all of `scene.models` itself — a landscape alone is a thousand chunk nodes — re-deciding per node
     * which program, cutout and pipeline it draws with. Also finds the receiver floor that ends every
     * caster's shadow volume (see `shadowReach`).
     */
    private _ensureShadowCasters(scene: Scene): void {
        // A probe capture sees every layer; a view casts what it draws (FrameView.renderMask): an object it does not
        // show casts no shadow into it either. `shadowOnly` nodes, which no view draws, cast into every view. A capture
        // drawing for a view (the camera preview card's map) casts what that view draws.
        const mask = this._captureCasters ? this._captureMask : this._view.renderMask;
        // And per sun: each caster's reach is along it (a view lit by other layers can have another).
        if (this._castersFrame === this._view.frameIndex && this._castersScene === scene && this._castersMask === mask
            && this._castersLight === this.shadowLight) return;
        this._castersFrame = this._view.frameIndex;
        this._castersScene = scene;
        this._castersMask = mask;
        this._castersLight = this.shadowLight;

        const sun = this.shadowLight;
        const d = sun ? unitDirection(this._sys.lighting.dirOf(sun), this.shadowLightUnit)
                      : vec3.set(this.shadowLightUnit, 0, -1, 0);
        lightViewMatrix(d, this._casterLightView, this._csmScratch);

        const records = this._casterRecords;
        const landscapes = scene.landscapes;
        let count = 0;
        // The lowest receiver that is not terrain; the terrain's own come from its ground grid below,
        // because a chunk's bounding sphere reaches tens of metres under the ground it holds.
        let floor = Infinity;
        for (const node of scene.models) {
            // Terrain chunks come per landscape, below.
            if (node.isTerrainChunk) continue;
            // LOD-hidden levels and user-hidden nodes neither cast nor receive; editor chrome never casts.
            // A node added this frame has no mesh yet: shadows render BEFORE the geometry pass that calls
            // `initializeModel`, so its `Mesh` is still the empty one the constructor made.
            if (!node.visible || !node.initialized || isEditorOnlyNode(node)) continue;
            if ((node.renderLayers & mask) === 0 && !node.shadowOnly) continue;
            // A viewmodel is drawn at its own depth under the player's eye: neither a shadow of its real place in the
            // world nor part of the floor the shadow volume is fitted to. (A material's castShadow cannot be the switch:
            // the ModelNode.visible setter rewrites it.)
            if (node.viewmodel) continue;
            const s = node.getBoundingSphere();
            // Casting or not, anything visible receives: a ground plane that casts nothing still ends the
            // shadow volume of the cube floating over it. Not a model its occlusion volume hides from the
            // camera this frame: nothing sees it receive.
            if (s.center[1] - s.radius < floor && (this._captureCasters || !this._sys.visibility.volumeCulled(node))) floor = s.center[1] - s.radius;
            // Inside an occlusion volume the camera cannot see, whose Shadows switch is on: casts nothing.
            // Except for a probe capture: what the main camera cannot see, a probe elsewhere may.
            if (!this._captureCasters && this._sys.visibility.volumeShadowCulled(node)) continue;
            // A despawn dissolve drops its shadow halfway through: depth has no screen-door to share.
            if (node.effectiveFade < 0.5) continue;
            // A merged model can have a non-casting submesh among casting ones, so the test is "any
            // submesh casts" and the draw restricts itself to those ranges.
            // A sub-mesh Studio hid casts nothing either (ModelNode.hiddenSubmeshes).
            let casts = false;
            const casterMaterials = node.model.materials;
            for (let i = 0; i < casterMaterials.length; i++) {
                const m = casterMaterials[i];
                if (m.config.castShadow && !m.config.wireframe && !node.isSubmeshHidden(i)) { casts = true; break; }
            }
            if (!casts) continue;
            records[count++] = this._casterRecordOf(node, s, -1);
        }

        const grids = this._floorGrids;
        grids.length = 0;
        for (const landscape of landscapes) {
            if (!landscape.visible) continue;
            const grid = this._terrainFloorOf(landscape);
            grids.push(grid);
            if (grid.lowest < floor) floor = grid.lowest;
        }
        // Floored to the metre, so a crate bobbing at the bottom of the scene does not re-derive every
        // caster's reach each frame; lower is the safe direction (a longer path, a lower ground).
        this._receiverFloorY = Number.isFinite(floor) ? Math.floor(floor) : 0;
        const key = mixNumber(mixNumber(mixNumber(mixNumber(mixNumber(HASH_SEED, d[0]), d[1]), d[2]),
                                        this._receiverFloorY), this._floorEpoch);
        this._reachKey = key;
        for (let i = 0; i < count; i++) this._updateReach(records[i], key);
        this._nonTerrainCount = count;

        this._terrainSets.length = 0;
        for (const landscape of landscapes) {
            if (!landscape.visible || (landscape.renderLayers & mask) === 0) continue;
            const set = this._terrainCasters(landscape, key);
            this._terrainSets.push(set);
            for (const record of set.records) records[count++] = record;
        }
        records.length = count;
        this._casterCount = count;
    }

    /** The record `node` is gathered into, kept across frames; refreshed for this frame. */
    private _casterRecordOf(node: ModelNode, sphere: { center: vec3; radius: number },
                            terrainVersion: number): ShadowCasterRecord {
        let record = this._casterRecordByNode.get(node);
        const state = this._shadowCasterStateOf(node);
        if (!record) {
            record = { node, sphere, state, reach: 0, terrainVersion, mesh: null, row: 0, rowEpoch: -1 };
            this._casterRecordByNode.set(node, record);
        }
        record.sphere = sphere;
        record.state = state;
        record.terrainVersion = terrainVersion;
        return record;
    }

    /** Refresh a record's shadow reach, kept on its state while neither it, the sun nor the ground moved. */
    private _updateReach(r: ShadowCasterRecord, key: number): void {
        const c = r.sphere.center, state = r.state;
        if (state.reachKey !== key || state.reachX !== c[0] || state.reachY !== c[1] || state.reachZ !== c[2]
            || state.reachR !== r.sphere.radius) {
            state.reach = this.shadowReachOf(c[0], c[1], c[2], r.sphere.radius);
            state.reachKey = key;
            state.reachX = c[0]; state.reachY = c[1]; state.reachZ = c[2]; state.reachR = r.sphere.radius;
        }
        r.reach = state.reach;
    }

    /**
     * One landscape's chunk casters, rebuilt only when something they depend on changes: its heights, its
     * transform, its material and how that casts, the pipelines, the sun or the ground grid. Walking a
     * thousand chunk nodes every frame to find them exactly as they were was most of the gather.
     */
    private _terrainCasters(landscape: LandscapeNode, reachKey: number): TerrainCasterSet {
        const terrain = landscape.terrain;
        const material = terrain.material;
        const cut = this._shadowCutoutCached(material);
        const casts = landscape.effectiveFade >= 0.5 && material.config.castShadow && !material.config.wireframe;
        let key = mixNumber(mixNumber(mixNumber(HASH_SEED, terrain.heightsVersion), landscape.transformVersion),
                            this._sys.modelDraw.objectId(terrain));
        key = mixNumber(mixNumber(mixNumber(key, this._sys.modelDraw.objectId(material)), casts ? 1 : 0),
                        material.config.side === 'double' ? 1 : 0);
        key = mixNumber(mixNumber(mixNumber(key, cut ? this._sys.modelDraw.objectId(cut.texture) : 0), cut ? cut.cutoff : 0),
                        this._pipelines.epoch * 2 + (this._view.cubeFace && device.capabilities.conventions.originTopLeft ? 1 : 0));
        key = mixNumber(mixNumber(key, reachKey), landscape.chunkNodes.length);
        // A density change swaps every chunk's geometry, and a chunk waits for its new mesh.
        const first = landscape.chunkNodes[0];
        key = mixNumber(key, first ? first.model.geometryVersion : -1);

        let entry = this._terrainCasterCache.get(landscape);
        if (entry && entry.key === key) return entry;
        if (!entry) { entry = { key: 0, records: [], packed: new Float32Array(0) }; this._terrainCasterCache.set(landscape, entry); }
        entry.records.length = 0;
        let complete = true;
        if (casts) {
            for (const node of landscape.chunkNodes) {
                // A chunk without its mesh yet is skipped, and the list rebuilt next frame.
                if (!node.initialized) { complete = false; continue; }
                const record = this._casterRecordOf(node, node.getBoundingSphere(), terrain.heightsVersion);
                this._updateReach(record, reachKey);
                entry.records.push(record);
            }
        }
        if (entry.packed.length !== entry.records.length * 5) entry.packed = new Float32Array(entry.records.length * 5);
        for (let i = 0; i < entry.records.length; i++) {
            const r = entry.records[i], c = r.sphere.center, o = i * 5;
            entry.packed[o] = c[0]; entry.packed[o + 1] = c[1]; entry.packed[o + 2] = c[2];
            entry.packed[o + 3] = r.sphere.radius; entry.packed[o + 4] = r.reach;
        }
        entry.key = complete ? key : NaN;
        return entry;
    }

    /** Bumped whenever a landscape's ground grid is rebuilt, invalidating every cached reach. */
    private _floorEpoch: number = 0;

    /** This frame's sun + ground key, which every cached reach was found for. */
    private _reachKey: number = 0;

    /**
     * How far along the sun a shadow cast from the sphere (`x`, `y`, `z`, `r`) can travel before it meets
     * the ground: over a landscape, the lowest terrain under its path, else the scene's lowest receiver.
     */
    public shadowReachOf(x: number, y: number, z: number, r: number): number {
        const d = this.shadowLightUnit;
        let floor = this._receiverFloorY;
        if (this._floorGrids.length > 0 && d[1] < -1e-3) {
            // The path as far as the scene's floor would let it run, then the ground actually under it.
            const longest = shadowReach(y, r, floor, d[1]);
            for (const grid of this._floorGrids) {
                const ground = grid.floorAlong(x, z, x + d[0] * longest, z + d[2] * longest, r);
                if (!Number.isNaN(ground)) { floor = ground; break; }
            }
        }
        return shadowReach(y, r, floor, d[1]);
    }

    /** One landscape's ground grid (a cell per chunk, holding its lowest point), rebuilt when it changes. */
    private _terrainFloorOf(landscape: LandscapeNode): TerrainFloorGrid {
        const terrain = landscape.terrain;
        const o = terrain.origin;
        let entry = this._terrainFloors.get(landscape);
        if (!entry) {
            entry = { grid: new TerrainFloorGrid(), terrain: null, version: -1, x: NaN, y: NaN, z: NaN };
            this._terrainFloors.set(landscape, entry);
        }
        if (entry.terrain !== terrain || entry.version !== terrain.heightsVersion
            || entry.x !== o[0] || entry.y !== o[1] || entry.z !== o[2]) {
            // Chunks are cut row-major from the grid's corner, `chunkQuads` cells a side (Terrain._buildChunks).
            const step = terrain.config.chunkQuads;
            const chunks = terrain.chunks;
            const cols = Math.max(1, Math.ceil((terrain.resolution - 1) / step));
            const rows = Math.max(1, Math.ceil(chunks.length / cols));
            if (this._floorScratch.length < cols * rows) this._floorScratch = new Float32Array(cols * rows);
            const minY = this._floorScratch;
            for (let i = 0; i < cols * rows; i++) minY[i] = i < chunks.length ? chunks[i].minY + o[1] : o[1];
            const half = terrain.size / 2;
            entry.grid.set(o[0] - half, o[2] - half, step * terrain.elementSize, cols, rows, minY);
            entry.terrain = terrain;
            entry.version = terrain.heightsVersion;
            entry.x = o[0]; entry.y = o[1]; entry.z = o[2];
            this._floorEpoch++;
        }
        return entry.grid;
    }

    /**
     * Program, pipeline and cutout for one caster, kept per node across frames. Its inputs are re-read
     * every frame (materials are edited in place, so nothing here can be versioned) but they are a few
     * field reads; the pipeline, whose key is a dozen-part string, is only looked up again when one of
     * them changed.
     */
    private _shadowCasterStateOf(node: ModelNode): ShadowCasterState {
        const model = node.model;
        const material = model.material;
        const skinned = model instanceof AnimatedModel && model.hasSkin && !!node.animator;

        let anyCutout = false;
        let wholeBuffer = true;
        let tintAny = false, tintAll = true;
        let key = HASH_SEED;
        for (const m of model.materials) {
            if (m.config.castShadow && !m.config.wireframe) {
                if (this._castsTint(m)) tintAny = true; else tintAll = false;
            }
            const cut = this._shadowCutoutCached(m);
            if (cut) {
                anyCutout = true;
                key = mixNumber(mixNumber(mixNumber(key, this._sys.modelDraw.objectId(cut.texture)), cut.cutoff), cut.useRed ? 1 : 0);
                // A dissolve animates: its amount is part of what a cached shadow was drawn with.
                if (cut.dissolve) key = mixNumber(mixNumber(key, cut.dissolve[0]), cut.dissolve[1] + cut.dissolve[2]);
            }
            if (!m.config.castShadow || m.config.wireframe) wholeBuffer = false;
        }
        if (!model.hasSubmeshes) wholeBuffer = true;
        // An Element Model batch: which elements cast is part of what a cached shadow was drawn with.
        if (model.elementDraw) key = mixNumber(key, model.elementDraw.states.castVersion);
        // A part Studio hid (ModelNode.hiddenSubmeshes) is left out of the ranges drawn, and which ones are
        // hidden is part of what a cached shadow was drawn with.
        else if (node.hiddenSubmeshes) {
            wholeBuffer = false;
            key = mixNumber(key, node.hiddenSubmeshesVersion);
        }

        // Unlit casters use the Basic vertex layout, which puts texCoord at location 1 where every
        // lit family puts it at 2 — so the cutout variant is chosen by family as well as by skin.
        const basicFamily = material.type === 'basic' || material.type === 'basicSkinned';
        // An Element Model batch casts its solid elements alone (graphics/elementStates.ts).
        const shaderType = model.elementDraw && !skinned && !anyCutout ? 'shadowMapElement'
            : !anyCutout ? (skinned ? 'shadowMapSkinned' : 'shadowMap')
            : basicFamily ? (skinned ? 'shadowMapBasicSkinnedCutout' : 'shadowMapBasicCutout')
            : (skinned ? 'shadowMapSkinnedCutout' : 'shadowMapCutout');
        // A cut-out caster culls nothing: its shape is in the texture and it is usually a two-sided card,
        // so front-face culling would erase half of it. A solid caster keeps the FRONT-face culling that
        // pushes shadow acne onto surfaces the camera cannot see.
        const cullMode: CullMode = anyCutout || material.config.side === 'double' ? 'none' : 'front';
        const epoch = this._pipelines.epoch * 2 + (this._view.cubeFace && device.capabilities.conventions.originTopLeft ? 1 : 0);

        let state = this._shadowCasterStates.get(node);
        if (!state || state.model !== model || state.material !== material || state.shaderType !== shaderType
            || state.cullMode !== cullMode || state.epoch !== epoch || state.builtFor !== model.vertexProgram) {
            const pipeline = this._pipelines.get(shaderType, SHADOW_PROGRAMS[shaderType], {
                cullMode,
                depthStencil: ShadowPasses.shadowDepthFor(cullMode),
                targets: 0,
                vertex: skinned ? 'model+skin' : 'model',
                // The shadow programs declare only position, but the buffer under them was written for
                // whatever material the node wears — 20 bytes for an unlit caster, 56 for a lit one, 24 for an
                // Element Model batch (Model.vertexProgram).
                builtFor: model.vertexProgram,   // skinned too — see `GeometryPass._drawGeometryNode`
                // Resolved outside any pass. A depth-only pipeline takes no colour formats from it.
                target: this.shadowCascadeFBO.renderTarget,
            });
            state = { model, material, epoch, shaderType, cullMode, pipeline, skinned, anyCutout, wholeBuffer,
                      builtFor: model.vertexProgram, tintAny: false, tintAll: false, receiverPipeline: null, id: this._sys.modelDraw.objectId(node), key: 0, pipelineId: this._sys.modelDraw.objectId(pipeline),
                      reach: 0, reachKey: -1, reachX: NaN, reachY: NaN, reachZ: NaN, reachR: NaN };
            this._shadowCasterStates.set(node, state);
        }
        state.skinned = skinned;
        state.anyCutout = anyCutout;
        state.wholeBuffer = wholeBuffer;
        state.tintAny = tintAny;
        state.tintAll = tintAny && tintAll;
        state.key = mixNumber(mixNumber(mixNumber(key, state.pipelineId), wholeBuffer ? 1 : 0), tintAny ? (tintAll ? 2 : 1) : 0);
        return state;
    }

    private readonly _shadowLastModel = new Float32Array(16);

    private static _sameMatrix(a: ArrayLike<number>, b: ArrayLike<number>): boolean {
        for (let i = 0; i < 16; i++) if (a[i] !== b[i]) return false;
        return true;
    }

    /** `shadowCutoutOf`, once per material per frame: a landscape's thousand chunks share one material. */
    private _shadowCutoutCached(material: Material): ShadowCutout | null {
        const entry = this._shadowCutoutMemo.get(material);
        if (entry && entry.frame === this._view.frameIndex) return entry.cut;
        const cut = this._casterCutoutOf(material);
        if (entry) { entry.frame = this._view.frameIndex; entry.cut = cut; }
        else this._shadowCutoutMemo.set(material, { frame: this._view.frameIndex, cut });
        return cut;
    }

    /**
     * This frame's shadow cards (graphics/shadowCard.ts): each particle system that casts one -- a sprite effect playing
     * with Cast Shadow on -- asked for its card, turned to the sun, once for every cascade. Only those whose atlas is
     * loaded, as the colour pass draws nothing without it.
     */
    private _gatherShadowCards(scene: Scene): void {
        vec3.negate(this._toSun, this.shadowLightUnit);
        let n = 0;
        for (const node of scene.particleSystems) {
            if (!castsShadowCards(node) || isEditorOnlyNode(node)) continue;
            const card = this._cards[n] ?? (this._cards[n] = makeShadowCard());
            if (!node.shadowCard(this._toSun, card) || !TextureManager.Instance.getTexture(card.textureId)) continue;
            if (this._cardReach.length <= n) {
                const grown = new Float32Array(this._cardReach.length * 2);
                grown.set(this._cardReach);
                this._cardReach = grown;
            }
            const c = card.centre;
            this._cardReach[n] = this.shadowReachOf(c[0], c[1], c[2], card.radius);
            n++;
        }
        this._cardCount = n;
        // Built here, outside any pass, the first time a card is cast.
        if (n > 0 && !this._cardQuad) {
            const quad = Geometry.Quad();
            this._cardQuad = new Mesh().create(quad.getData(['position', 'uv']), quad.vertexCount, quad.indices);
        }
    }

    /**
     * The cards whose shadow reaches a cascade's `sphere`, into `_layerCards`, their bounds into the near plane's;
     * returns what they are now (frame, place, turn), so a layer is redrawn when a card in it changes.
     */
    private _selectLayerCards(sphere: CascadeSphere): number {
        let n = 0, hash = 0;
        const d = this.shadowLightUnit;
        for (let i = 0; i < this._cardCount; i++) {
            const card = this._cards[i], c = card.centre;
            if (!shadowTouchesSphere(c[0], c[1], c[2], card.radius, d, this._cardReach[i], sphere)) continue;
            this._layerCards[n++] = card;
            pushCasterBounds(this._casterBounds, this._casterLightView, c[0], c[1], c[2], card.radius);
            hash = mixString(hash || HASH_SEED, card.textureId);
            for (let k = 0; k < 3; k++) hash = mixNumber(mixNumber(mixNumber(hash, c[k]), card.right[k]), card.up[k]);
            // The cross-fade in eighths: a layer redrawn for each would be redrawn every frame for nothing anyone sees.
            hash = mixNumber(mixNumber(mixNumber(hash, card.cellA), card.cellB), Math.round(card.blend * 8));
            hash = mixNumber(hash, card.coverage);
        }
        this._layerCardCount = n;
        return hash;
    }

    /**
     * Draw the layer's cards into the open cascade pass: each one quad, its frame's coverage cut by an ordered dither
     * (shadowMapCard.wgsl), so a thin plume casts a thin shadow.
     */
    private _drawShadowCards(pass: RenderPassEncoder, lightSpace: mat4): void {
        if (this._layerCardCount === 0 || !this._cardQuad) return;
        const pipeline = this._pipelines.get('shadowMapCard', ShadowMapCardProgram, {
            // Turned to the light in the vertex stage: never seen from behind.
            cullMode: 'none',
            depthStencil: DEPTH_WRITE,
            targets: 0,
            vertex: 'model',
            builtFor: 'shadowMapCard',
        });
        pass.setPipeline(pipeline);
        this._shaderManager.setUniform('u_lightSpace', this._projection.clipProjection(lightSpace));
        const v = this._cardVec;
        for (let i = 0; i < this._layerCardCount; i++) {
            const card = this._layerCards[i];
            const texture = TextureManager.Instance.getTexture(card.textureId);
            if (!texture) continue;
            const c = card.centre, r = card.right, u = card.up;
            v[0][0] = c[0]; v[0][1] = c[1]; v[0][2] = c[2]; v[0][3] = card.coverage;
            v[1][0] = r[0]; v[1][1] = r[1]; v[1][2] = r[2]; v[1][3] = 0;
            v[2][0] = u[0]; v[2][1] = u[1]; v[2][2] = u[2]; v[2][3] = card.blend;
            v[3][0] = card.columns; v[3][1] = card.rows; v[3][2] = card.cellA; v[3][3] = card.cellB;
            this._shaderManager.setUniform('u_cardCentre', v[0]);
            this._shaderManager.setUniform('u_cardRight', v[1]);
            this._shaderManager.setUniform('u_cardUp', v[2]);
            this._shaderManager.setUniform('u_cardCells', v[3]);
            pass.setBindGroup(0, this._bindGroups.textureGroup(pipeline, 0, [texture]));
            this._passes.recordDraw(pass, this._cardQuad, 0, 0);
        }
    }

    /**
     * Pick the casters one layer draws into `_layerCasters`, and their light-view bounds into
     * `_casterBounds` for its near plane: those whose shadow volume reaches the layer's `sphere` and, when
     * `inner` > 0, the receiver shell around `eye` (see graphics/shadowCasters.ts). With `minRadius`, only
     * terrain chunks and casters at least that large — the far cascade's contents.
     */
    private _selectLayerCasters(sphere: CascadeSphere, eye: ArrayLike<number> | null, inner: number,
                                minRadius: number = 0, blocks: readonly ShadowCasterRecord[] | null = null): void {
        const d = this.shadowLightUnit, dx = d[0], dy = d[1], dz = d[2];
        const bounds = this._casterBounds;
        const lightView = this._casterLightView;
        const sx = sphere.center[0], sy = sphere.center[1], sz = sphere.center[2], sr = sphere.radius;
        const shell = inner > 0 && eye !== null;
        const ex = eye ? eye[0] : 0, ey = eye ? eye[1] : 0, ez = eye ? eye[2] : 0;
        bounds.count = 0;
        let n = 0;
        // `shadowTouchesSphere` then `shadowFarthestFrom` (graphics/shadowCasters.ts), over this layer's
        // numbers held in locals: this runs for every caster of every layer, a thousand chunks among them.
        const reaches = (cx: number, cy: number, cz: number, cr: number, reach: number): boolean => {
            // The swept segment against the layer's sphere.
            const px = sx - cx, py = sy - cy, pz = sz - cz;
            let t = px * dx + py * dy + pz * dz;
            if (t < 0) t = 0; else if (t > reach) t = reach;
            const qx = px - dx * t, qy = py - dy * t, qz = pz - dz * t, R = cr + sr;
            if (qx * qx + qy * qy + qz * qz > R * R) return false;
            if (!shell) return true;
            // Its farthest point from the eye: an end of the segment, plus the radius.
            const reachIn = inner - cr;
            if (reachIn <= 0) return true;
            const ax = cx - ex, ay = cy - ey, az = cz - ez;
            const bx = ax + dx * reach, by = ay + dy * reach, bz = az + dz * reach;
            return Math.max(ax * ax + ay * ay + az * az, bx * bx + by * by + bz * bz) >= reachIn * reachIn;
        };
        for (let i = 0; i < this._nonTerrainCount; i++) {
            const r = this._casterRecords[i];
            const s = r.sphere, cx = s.center[0], cy = s.center[1], cz = s.center[2], cr = s.radius;
            if (minRadius > 0 && cr < minRadius) continue;
            if (!reaches(cx, cy, cz, cr, r.reach)) continue;
            this._layerCasters[n++] = r;
            pushCasterBounds(bounds, lightView, cx, cy, cz, cr);
        }
        if (blocks) {
            // The far cascade: the terrain as its coarse blocks instead of chunk by chunk.
            for (const r of blocks) {
                const s = r.sphere, cx = s.center[0], cy = s.center[1], cz = s.center[2], cr = s.radius;
                if (!reaches(cx, cy, cz, cr, r.reach)) continue;
                this._layerCasters[n++] = r;
                pushCasterBounds(bounds, lightView, cx, cy, cz, cr);
            }
        } else {
            for (const set of this._terrainSets) {
                const p = set.packed, records = set.records;
                for (let k = 0, o = 0; k < records.length; k++, o += 5) {
                    const cx = p[o], cy = p[o + 1], cz = p[o + 2], cr = p[o + 3];
                    if (!reaches(cx, cy, cz, cr, p[o + 4])) continue;
                    this._layerCasters[n++] = records[k];
                    pushCasterBounds(bounds, lightView, cx, cy, cz, cr);
                }
            }
        }
        // Entries past the count are left from an earlier layer and never read.
        this._layerCasterCount = n;
    }

    /**
     * The index level a caster draws with in the layer being drawn; -1 = the camera's own. Only terrain
     * chunks are re-levelled. In an outer cascade a chunk wholly beyond every pixel the cascade shades
     * only CASTS there, and casts from its coarsest level; a chunk the cascade's pixels can land on keeps
     * the camera's level, so terrain never self-shadows against a surface it is not drawn as. A GI
     * Volume's map ('finest') draws a chunk that reaches the map's sphere at full detail, the level its
     * capture saw, and one wholly outside it, which only casts there, at its coarsest.
     */
    private _shadowLodFor(record: ShadowCasterRecord): number {
        if (record.terrainVersion < 0 || this._layerLodMode === 'camera') return -1;
        const mesh = record.node.model.mesh;
        if (!mesh.hasLods) return -1;
        if (this._layerLodMode === 'finest') {
            const c = record.sphere.center, s = this._csmSphere;
            const dx = c[0] - s.center[0], dy = c[1] - s.center[1], dz = c[2] - s.center[2];
            if (Math.sqrt(dx * dx + dy * dy + dz * dz) - record.sphere.radius <= s.radius) return 0;
            return mesh.lodLevels - 1;
        }
        if (this._layerLodMode === 'beyond') {
            const c = record.sphere.center, e = this._view.camera.position;
            const dx = c[0] - e[0], dy = c[1] - e[1], dz = c[2] - e[2];
            if (Math.sqrt(dx * dx + dy * dy + dz * dz) - record.sphere.radius <= this._layerLodRadius) return -1;
        }
        return mesh.lodLevels - 1;
    }

    /**
     * Everything one layer's depth depends on, as a number: its matrix, the light, and each caster it
     * draws — which node, whether it moved (its transform version, and its sphere, which also catches a
     * matrix written in place), what it draws with, a chunk's level and heights, and for a skinned caster
     * the frame, since a pose has no version and an animated character is never quite still.
     */
    private _layerHash(matrix: mat4, coarseMotion: number = 0, motionFrom: number = 0): number {
        let h = mixTransform(HASH_SEED, matrix);
        const d = this.shadowLightUnit;
        h = mixNumber(mixNumber(mixNumber(h, d[0]), d[1]), d[2]);
        h = mixNumber(h, this._sys.visibility.frustumCulling ? 1 : 0);
        for (let k = 0; k < this._layerCasterCount; k++) {
            const r = this._layerCasters[k];
            const state = r.state, c = r.sphere.center;
            h = mixNumber(h, state.id);
            if (coarseMotion > 0 && r.terrainVersion < 0) {
                // Only movement this layer could show: a crate bobbing on the pond is a fraction of a texel
                // of it, and a sail turning in the wind beside the camera is shaded by the near cascades,
                // not by this. Redrawing the whole landscape to follow either cost more than anything else
                // in the frame. Its age limit catches the rest.
                const e = this._view.camera.position;
                const dx = c[0] - e[0], dy = c[1] - e[1], dz = c[2] - e[2];
                if (Math.sqrt(dx * dx + dy * dy + dz * dz) + r.sphere.radius + r.reach > motionFrom)
                    h = mixNumber(mixNumber(mixNumber(h, Math.round(c[0] / coarseMotion)), Math.round(c[1] / coarseMotion)),
                                  Math.round(c[2] / coarseMotion));
            } else {
                h = mixNumber(h, r.node.transformVersion);
                h = mixNumber(mixNumber(mixNumber(mixNumber(h, c[0]), c[1]), c[2]), r.sphere.radius);
            }
            h = mixNumber(h, state.key);
            if (r.terrainVersion >= 0) {
                const lod = this._shadowLodFor(r);
                h = mixNumber(mixNumber(h, r.terrainVersion), lod >= 0 ? lod : r.node.model.mesh.activeLod);
            }
            if (state.skinned && coarseMotion <= 0) h = mixNumber(h, this._view.frameIndex);
        }
        return h;
    }

    /**
     * Render one perspective depth map per shadow-casting spot light into the spot atlas. The frustum
     * comes from the light's own cone — fov = 2 * outerCutOff — and the far plane from the attenuation
     * coefficients, a spot light having no authored range. Foliage deliberately does NOT cast into these.
     */
    public renderSpotShadows(scene: Scene): void {
        this.spotShadowsActive = false;

        const casters: LightNode[] = [];
        if (this.shadowsEnabled && this.spotShadowsEnabled) {
            for (const node of scene.lights) {
                if (!castsSpotShadow(node) || !node.castShadows || node.index < 0) continue;
                // A light the view is not lit by (Camera.lightMask) lights nothing in it: its map would go unread.
                if (!lightInView(node, this._view.lightMask)) continue;
                // As the point lights are filtered: a spot whose cone is off screen, or whose whole reach
                // is hidden behind what is on screen, shadows nothing anyone can see.
                const spot = node.light as Spotlight | AreaLight;
                spotBoundingSphere(node.worldPosition, node.worldForward, spot.range,
                                   spotShadowHalfAngle(node), this._sys.lighting.coneSphere);
                const c = this._sys.lighting.coneSphere.center, r = this._sys.lighting.coneSphere.radius;
                if (this._sys.visibility.frustumCulling && !this._sys.visibility.frustum.intersectsSphere(c[0], c[1], c[2], r)) continue;
                casters.push(node);
            }
        }
        // Nearest first, hidden ones last, then truncated, as the point lights are (see there): the slots
        // go to the lights the camera is among, and `SpotShadowSlots.update` lets an incumbent keep its own.
        if (casters.length > ShadowPasses.MAX_SPOT_SHADOWS) {
            const cam = this._view.camera.position;
            const rank = (n: LightNode) => {
                const spot = n.light as Spotlight | AreaLight;
                spotBoundingSphere(n.worldPosition, n.worldForward, spot.range,
                                   spotShadowHalfAngle(n), this._sys.lighting.coneSphere);
                return vec3.squaredDistance(n.worldPosition, cam)
                    + (this._sys.visibility.volumeCulled(n)
                       || this._sys.visibility.lightOccluded(n, this._sys.lighting.coneSphere.center, this._sys.lighting.coneSphere.radius) ? 1e12 : 0);
            };
            casters.sort((a, b) => rank(a) - rank(b));
            casters.length = ShadowPasses.MAX_SPOT_SHADOWS;
        }

        // Reconcile first, THEN read layers back: an id that already held a layer keeps it, so a light
        // that merely moved in the traversal order keeps rendering into the same map.
        this.spotSlots.update(casters.map(n => n.id));

        if (casters.length === 0) {
            if (this.spotShadowsDirty) { this.spotShadowFBO.clearAll(); this.spotShadowsDirty = false; }
            this._spotShadowCache.invalidateAll();
            this._spotStaticCache.invalidateAll();
            return;
        }
        if (!this._passes.beginPass('shadows.spot')) return;
        this._ensureShadowCasters(scene);
        // The static copy, as for the point faces (see `renderPointShadows`).
        this._prepareStaticAtlas(this._spotAtlas);

        for (const node of casters) {
            const layer = this.spotSlots.layerOf(node.id);
            if (layer < 0) continue; // past MAX_SPOT_SHADOWS — this light simply goes unshadowed
            // Inside an occlusion volume the camera cannot see: it lights nothing this frame, so its map
            // is not redrawn. It keeps its slot (a hand-over redraws from scratch), and the layer cache
            // catches up on whatever changed the frame it is seen again.
            if (this._sys.visibility.volumeCulled(node)) continue;

            const pos = node.worldPosition;
            const { halfFov, far } = this._spotLightMatrix(node, this.spotShadowMatrices[layer]);

            // `_projection.uvProducing` for the same reason the cascade matrices take it: the spot lookup in
            // `chunks/shadows.wgsl` turns this into a texture coordinate, and that step is mirrored on
            // WebGPU.
            this._spotShadowMatPacked.set(this._projection.uvProducing(this.spotShadowMatrices[layer]), layer * 16);
            // One texel's world size PER UNIT of distance — the shader multiplies by the actual
            // distance, because a perspective map's texel grows as it goes.
            this._spotShadowTexelScalePacked[layer] = (2 * Math.tan(halfFov)) / this.spotShadowResolution;

            // Cached as a point face is: redrawn only when what stands in its frustum changed, and then
            // from its static copy plus what moves. Keyed on the light matrix itself, which carries
            // position, direction, cone and range.
            const matrix = this.spotShadowMatrices[layer];
            // Translucent Shadow, as for a cascade: a tint layer when a see-through caster stands in its frustum.
            const lists = this._frustumCasters(matrix);
            const tintLayer = this._tintLayerForLists(TINT_SPOT_VIEW + layer, lists);
            const skipTint = tintLayer >= 0;
            if (this._drawCachedLayer(this._spotAtlas, layer, matrix, pos, far,
                                      mixNumber(mixTransform(HASH_SEED, matrix), skipTint ? this._tintListSignature : 0),
                                      false, lists, skipTint))
                this._spotDepthVersion[layer]++;
            if (skipTint) {
                this._gatherListRecords(lists);
                this._drawTintLayer(TINT_SPOT_VIEW + layer, tintLayer, matrix, this._spotDepthVersion[layer], { pos, far },
                                    this._tintRecords, this._tintRecords.length,
                                    Math.min(far, ShadowPasses.CAUSTIC_REACH));
                this.tint.spotFar[layer] = far;
            }
        }

        this.spotShadowsActive = true;
        this.spotShadowsDirty = true;

    }

    /** Scratch result of `_spotLightMatrix`. */
    private readonly _spotFit = { halfFov: 0, far: 0 };

    /**
     * A spot-mapped light's shadow matrix (projection times view) into `out`: the camera's spot maps and a light
     * probe's own (`renderProbePunctualShadows`) both build it here, so the two cannot drift apart.
     */
    private _spotLightMatrix(node: LightNode, out: mat4): { halfFov: number; far: number } {
        const light = node.light as Spotlight | AreaLight;
        const pos = node.worldPosition;
        const fwd = node.worldForward;
        // A cone pointing straight down is parallel to the default up; lookAt would go NaN.
        const up = Math.abs(fwd[1]) > 0.99 ? vec3.set(this._spotUp, 0, 0, 1) : vec3.set(this._spotUp, 0, 1, 0);
        vec3.add(this._spotTarget, pos, fwd);
        mat4.lookAt(this._spotView, pos, this._spotTarget, up);

        // Widen slightly past the outer cone so the falloff's last degree is not clipped by the
        // map's own edge (which the shader treats as "unshadowed").
        // A one-sided area light lights its whole half-space; a perspective map holds AREA_SHADOW_HALF_FOV
        // of it, and the grazing rest goes unshadowed.
        const halfFov = light instanceof AreaLight ? AREA_SHADOW_HALF_FOV * Math.PI / 180
            : Math.min(89, light.outerCutOff * 1.05) * Math.PI / 180;
        const far = spotShadowFar(light.range, this.spotShadowDistance);
        mat4.perspective(this._spotProj, halfFov * 2, 1, 0.1, far);
        mat4.multiply(out, this._spotProj, this._spotView);
        this._spotFit.halfFov = halfFov;
        this._spotFit.far = far;
        return this._spotFit;
    }

    /**
     * A point-mapped light's face projection into `out` (`fov` the widened face angle): the near plane kept off the
     * bulb, the far plane from its range. Returns the far plane. Shared by the camera's maps and a probe's own.
     */
    private _pointLightProjection(node: LightNode, fov: number, out: mat4): number {
        const light = node.light as PointLight;
        const far = spotShadowFar(light.range, this.pointShadowDistance);
        // Nothing inside the bulb casts, and a near plane kept well under `far` is what buys the
        // depth precision a constant bias depends on.
        const near = Math.max(0.05, Math.min(0.5, light.sourceRadius));
        mat4.perspective(out, fov, 1, near, far);
        return far;
    }

    /** Face `f` of a point-mapped light's unwrapped cube: its projection `proj` times the face's view, into `out`. */
    private _pointFaceMatrix(pos: ArrayLike<number>, f: number, proj: mat4, out: mat4): mat4 {
        const face = POINT_SHADOW_FACES[f];
        vec3.add(this._pointTarget, pos as vec3, face.dir);
        mat4.lookAt(this._pointView, pos as vec3, this._pointTarget, face.up);
        return mat4.multiply(out, proj, this._pointView);
    }

    /**
     * Render six perspective depth maps per shadow-casting point light — an unwrapped cube map, six
     * consecutive atlas layers per slot. Foliage deliberately does NOT cast into these, as it does not
     * into the spot maps.
     *
     * Six passes per light is the entire cost of this feature, so casters are filtered before any of
     * them opens: a light whose whole range sphere is off screen is dropped outright, what survives is
     * ordered nearest-first so the slots go to the lights the camera is among, and a slot whose light
     * and casters have not moved since it was last drawn is left exactly as it is. A lamp bolted to a
     * ceiling over static geometry therefore costs nothing after the first frame.
     */
    public renderPointShadows(scene: Scene): void {
        this.pointShadowsActive = false;

        const casters: LightNode[] = [];
        if (this.shadowsEnabled && this.pointShadowsEnabled) {
            for (const node of scene.lights) {
                if (!castsPointShadow(node) || !node.castShadows) continue;
                if (!lightInView(node, this._view.lightMask)) continue;
                // Index -1 is a light past `MAX_LIGHTS`, which has no record in the light grid and so
                // cannot be addressed at all. Six shadow passes for it would be six nothing reads.
                if (node.index < 0) continue;
                const pos = node.worldPosition;
                const far = spotShadowFar((node.light as PointLight).range, this.pointShadowDistance);
                // A light can only shadow what it lights, and it lights nothing past its own range.
                // The cheapest cull there is, and it removes a whole SIX-PASS light rather than a draw.
                if (this._sys.visibility.frustumCulling
                    && !this._sys.visibility.frustum.intersectsSphere(pos[0], pos[1], pos[2], far)) continue;
                casters.push(node);
            }
        }

        // Nearest first, then truncated, so a light walking up to the camera can claim a free slot
        // ahead of one further away. `SpotShadowSlots.update` still lets an incumbent keep its slot —
        // that is what stops a light sitting on the capacity boundary from strobing.
        // A light whose whole reach is hidden behind what is on screen (the torch in the next room) goes
        // to the back of the queue rather than out of it: it gets a map only when there are slots to
        // spare. Dropping it outright made a light at the edge of visibility trade its slot back and
        // forth as its query verdict aged, and every hand-over redraws all six faces from scratch.
        if (casters.length > MAX_POINT_SHADOWS) {
            const cam = this._view.camera.position;
            const rank = (n: LightNode) => vec3.squaredDistance(n.worldPosition, cam)
                + (this._sys.visibility.volumeCulled(n)
                   || this._sys.visibility.lightOccluded(n, n.worldPosition, (n.light as PointLight).range) ? 1e12 : 0);
            casters.sort((a, b) => rank(a) - rank(b));
            casters.length = MAX_POINT_SHADOWS;
        }

        // Reconcile first, THEN read slots back — an id that already held one keeps it.
        this.pointSlots.update(casters.map(n => n.id));

        if (casters.length === 0) {
            if (this.pointShadowsDirty) { this.pointShadowFBO.clearAll(); this.pointShadowsDirty = false; }
            this.pointShadowCache.invalidateAll();
            this.pointStaticCache.invalidateAll();
            return;
        }
        if (!this._passes.beginPass('shadows.point')) return;
        this._ensureShadowCasters(scene);
        // The static copy, the live atlas's twin: allocated with the first casting point light, and
        // reallocated with the live one (fresh storage holds undefined depth, so every face redraws).
        this._prepareStaticAtlas(this._pointAtlas);

        // The caster pipelines cull FRONT faces here as in the cascade and spot passes (see
        // `cullMode` where the caster state is built): rasterizing back faces puts the recorded occluder
        // depth behind the lit surface, which is what lets the bias stay small. Safe here only because
        // POINT_SHADOW_FACES are proper rotations — see that table's comment.

        // The border, and so the fov, follows the filter radius: the kernel must not reach past what
        // the map holds. One texel over the radius covers the hardware's own 2x2 comparison filter.
        const border = Math.ceil(Math.max(0, this.shadowFilterRadius)) + 1;
        const fov = pointShadowFov(this.pointShadowResolution, border);
        this._pointShadowTexelScale = (2 * Math.tan(fov * 0.5)) / this.pointShadowResolution;

        for (const node of casters) {
            const slot = this.pointSlots.layerOf(node.id);
            if (slot < 0) continue;   // past MAX_POINT_SHADOWS — this light simply goes unshadowed
            // Inside an occlusion volume the camera cannot see: as the spot lights (see there). Not on a
            // full update, which nothing would repeat for it later.
            if (!this.pointShadowFullUpdate && this._sys.visibility.volumeCulled(node)) continue;

            const pos = node.worldPosition;
            const far = this._pointLightProjection(node, fov, this._pointProj);

            const full = this.pointShadowFullUpdate;

            for (let f = 0; f < 6; f++) {
                const layer = slot * 6 + f;
                this._pointFaceMatrix(pos, f, this._pointProj, this.pointShadowMatrices[layer]);

                // Rebuilt even for a cached face, and identically so: the cache key covers everything
                // that moves this matrix, so the recomputed value is the one the layer was drawn with.
                // `_projection.uvProducing` for the reason the spot matrices take it — the lookup in
                // chunks/shadows.wgsl turns this into a texture coordinate, and that step is mirrored
                // on WebGPU. NOT the cube-face capture treatment: this writes a plain 2D array layer.
                this._pointShadowMatPacked.set(this._projection.uvProducing(this.pointShadowMatrices[layer]), layer * 16);

                // PER FACE, and static apart from dynamic. A face is redrawn only when what stands in
                // ITS frustum changed, and then from the face's static copy plus the casters that move:
                // the player walking past a torch costs the one or two faces they are in, a depth copy
                // and a character, not six passes over every wall of the dungeon.
                this._drawCachedLayer(this._pointAtlas, layer, this.pointShadowMatrices[layer], pos, far, null, full);
            }
        }

        this.pointShadowsActive = true;
        this.pointShadowsDirty = true;
        this.pointShadowFullUpdate = false;

    }

    /**
     * Keep a punctual atlas's static copy the size of the live atlas: allocated with the first casting
     * light, reallocated with the live one. Fresh storage holds undefined depth, so a reallocation drops
     * both caches and every layer redraws.
     */
    private _prepareStaticAtlas(atlas: PunctualAtlas): void {
        const live = atlas.live(), statics = atlas.statics();
        if (statics.size !== live.size || statics.layers !== live.layers) {
            statics.create(live.size, live.layers);
            atlas.staticCache.invalidateAll();
            atlas.liveCache.invalidateAll();
        }
    }

    /**
     * One atlas layer — a spot map, or one face of a point cube — cached: redrawn only when what stands
     * in its frustum changed, and then from its static copy plus the casters that move. `seed`, when
     * given, is mixed into both cache keys (a spot light's matrix: the cache does not otherwise key on the
     * projection); `forceStatic` redraws the static copy regardless (a point-light full update).
     * Each `needsUpdate` call stays the LEFT operand of its `||`: the call records the key it is asked
     * about, and a short-circuit ahead of it would skip the record.
     */
    private _drawCachedLayer(atlas: PunctualAtlas, layer: number, matrix: mat4, pos: ArrayLike<number>, far: number,
                             seed: number | null, forceStatic: boolean,
                             lists: FrustumCasters = this._frustumCasters(matrix), skipTint: boolean = false): boolean {
        const staticKey = seed === null ? lists.staticHash : mixNumber(seed, lists.staticHash);
        const staticStale = atlas.staticCache.needsUpdate(layer, pos, far, staticKey) || forceStatic;
        const liveStale = atlas.liveCache.needsUpdate(layer, pos, far, mixNumber(staticKey, lists.dynamicHash))
            || staticStale;
        if (staticStale) {
            const pass = this._passes.beginDepthPass(atlas.statics().renderTarget, atlas.label, layer);
            this._renderShadowCasters(pass, lists.statics, lists.staticCount, matrix, skipTint);
            this._passes.endDepthPass(pass);
        }
        if (!liveStale) return false;
        this._passes.copyDepthLayer(atlas.statics().texture, atlas.live().texture, layer, atlas.resolution());
        if (lists.dynamicCount > 0) {
            const pass = this._passes.beginDepthPass(atlas.live().renderTarget, atlas.label, layer, 'load');
            this._renderShadowCasters(pass, lists.dynamics, lists.dynamicCount, matrix, skipTint);
            this._passes.endDepthPass(pass);
        }
        return true;
    }

    /**
     * The shadow casters standing in one shadow layer's frustum (`lightSpace`: a spot map or a point
     * face), split into static and dynamic (see `CasterMotion`), with a hash of each half so the layer
     * caches can tell "nothing moved" from "something did". A sphere test and a few multiplies per caster per face, against a
     * rasterization of the face — the trade is not close. A skinned caster mixes in the frame, because
     * one animating in place moves no transform and would otherwise keep a stale pose in the map.
     */
    private _frustumCasters(lightSpace: mat4): FrustumCasters {
        const out = this._frustumCasterLists;
        out.staticCount = 0; out.dynamicCount = 0;
        let sh = HASH_SEED, dh = HASH_SEED;
        const frustum = this._layerFrustum;
        frustum.setFromViewProjection(lightSpace);
        for (let k = 0; k < this._casterCount; k++) {
            const r = this._casterRecords[k];
            const c = r.sphere.center;
            if (!frustum.intersectsSphere(c[0], c[1], c[2], r.sphere.radius)) continue;
            const node = r.node;
            const dynamic = r.terrainVersion < 0
                && this._casterMotion.isDynamic(node, node.transformVersion, this._view.frameIndex, r.state.skinned);
            let h = mixTransform(mixString(dynamic ? dh : sh, node.id), node.worldTransform);
            if (r.terrainVersion >= 0) h = mixNumber(h, r.terrainVersion);
            if (dynamic) {
                if (r.state.skinned) h = mixNumber(h, this._view.frameIndex);
                dh = h;
                out.dynamics[out.dynamicCount++] = r;
            } else {
                sh = h;
                out.statics[out.staticCount++] = r;
            }
        }
        out.staticHash = sh; out.dynamicHash = dh;
        return out;
    }

    // ---- Translucent Shadow: the tint layers -----------------------------------------------------

    /** Whether material `m` casts a translucent shadow this frame (graphics/translucentShadow.ts). */
    private _castsTint(m: Material): boolean {
        return this.tint.enabled && castsTranslucentShadow(m);
    }

    /** `shadowTintOf`, once per material per frame. */
    private _tintInputsCached(m: Material): ShadowTintInputs | null {
        const entry = this._tintMemo.get(m);
        if (entry && entry.frame === this._view.frameIndex) return entry.inputs;
        const inputs = this._castsTint(m) ? shadowTintOf(m) : null;
        if (entry) { entry.frame = this._view.frameIndex; entry.inputs = inputs; }
        else this._tintMemo.set(m, { frame: this._view.frameIndex, inputs });
        return inputs;
    }

    /**
     * The tint layer `view` draws into this frame, given the casters that stand in it: one when any casts a
     * translucent shadow and the atlas has a layer free, else -1 (it then grows by the next frame). Recorded in
     * the table the receivers read.
     */
    private _tintLayerFor(view: number, casters: readonly ShadowCasterRecord[], count: number): number {
        if (!this.tint.enabled) return -1;
        let wants = false;
        for (let k = 0; k < count; k++) if (casters[k].state.tintAny) { wants = true; break; }
        const layer = this.tint.allocator.assign(view, wants);
        const drawn = this.tint.active ? layer : -1;
        this.tint.setView(view, drawn);
        return drawn;
    }

    /**
     * `_tintLayerFor` over a punctual layer's static and dynamic casters. Leaves in `_tintListSignature` which of
     * them cast a translucent shadow, wholly or in part: the layer's depth caches key on it, since those casters
     * leave its depth (a material switched over changes the depth with nothing else moving).
     */
    private _tintLayerForLists(view: number, lists: FrustumCasters): number {
        this._tintListSignature = HASH_SEED;
        if (!this.tint.enabled) return -1;
        let wants = false;
        const sign = (r: ShadowCasterRecord) => {
            if (!r.state.tintAny) return;
            wants = true;
            this._tintListSignature = mixNumber(mixNumber(this._tintListSignature, r.state.id), r.state.tintAll ? 2 : 1);
        };
        for (let k = 0; k < lists.staticCount; k++) sign(lists.statics[k]);
        for (let k = 0; k < lists.dynamicCount; k++) sign(lists.dynamics[k]);
        const layer = this.tint.allocator.assign(view, wants);
        const drawn = this.tint.active ? layer : -1;
        this.tint.setView(view, drawn);
        return drawn;
    }

    /** A punctual layer's casters, static and dynamic, into `_tintRecords`. */
    private _gatherListRecords(lists: FrustumCasters): void {
        const out = this._tintRecords;
        out.length = 0;
        for (let k = 0; k < lists.staticCount; k++) out.push(lists.statics[k]);
        for (let k = 0; k < lists.dynamicCount; k++) out.push(lists.dynamics[k]);
    }

    /** `state`'s caster program with nothing culled, for a tint layer's receiver depth (built once per state). */
    private _receiverPipelineOf(state: ShadowCasterState): RenderPipeline {
        if (!state.receiverPipeline) {
            state.receiverPipeline = this._pipelines.get(state.shaderType, SHADOW_PROGRAMS[state.shaderType], {
                cullMode: 'none',
                depthStencil: ShadowPasses.shadowDepthFor('none'),
                targets: 0,
                vertex: state.skinned ? 'model+skin' : 'model',
                builtFor: state.model.vertexProgram,
                target: this.shadowCascadeFBO.renderTarget,
            });
        }
        return state.receiverPipeline;
    }

    private readonly _tintDraw: ShadowCasterRecord[] = [];
    private _tintListSignature: number = HASH_SEED;
    private readonly _tintClip = mat4.create();
    private readonly _tintUv = mat4.create();
    private static readonly _TINT_CLEAR: [number, number, number, number] = [1, 1, 1, 1];

    /**
     * Draw tint layer `layer` for one view (`matrix`): the see-through casters among `casters`, the multiply pass
     * and then, for refracting solids, the caustics (chunks/translucentShadowCaster.wgsl), marched against the
     * layer's receiver depth -- the nearest face of every other caster in `casters`, drawn first. Kept while
     * nothing it was drawn from changed: the view, the casters and their materials, the view's depth map
     * (`depthVersion`, standing in for what a caustic lands on), the clock an unfrozen ripple runs on.
     */
    private _drawTintLayer(view: number, layer: number, matrix: mat4, depthVersion: number,
                           spot: { pos: ArrayLike<number>; far: number } | null,
                           casters: readonly ShadowCasterRecord[], count: number, reach: number): void {
        const atlas = this.tint;
        const caustics = atlas.caustics;
        const frustum = this._layerFrustum;
        frustum.setFromViewProjection(matrix);
        const list = this._tintDraw;
        list.length = 0;
        let h = mixNumber(mixTransform(HASH_SEED, matrix), view);
        h = mixNumber(mixNumber(mixNumber(h, atlas.resolution), caustics ? 1 : 0), atlas.generation);
        let lens = false, animates = false;
        for (let k = 0; k < count; k++) {
            const r = casters[k];
            if (!r.state.tintAny) continue;
            const c = r.sphere.center;
            if (!frustum.intersectsSphere(c[0], c[1], c[2], r.sphere.radius)) continue;
            list.push(r);
            h = mixNumber(mixNumber(h, r.state.id), r.node.transformVersion);
            h = mixNumber(mixNumber(mixNumber(mixNumber(h, c[0]), c[1]), c[2]), r.sphere.radius);
            if (r.state.skinned) h = mixNumber(h, this._view.frameIndex);
            for (const m of r.node.model.materials) {
                const t = this._tintInputsCached(m);
                if (!t) continue;
                h = mixNumber(h, t.key);
                if (caustics && t.refraction?.lens) lens = true;
                if (tintAnimates(t, caustics)) animates = true;
            }
        }
        if (lens) h = mixNumber(h, depthVersion);
        if (animates) h = mixNumber(h, this._view.windTime);
        if (atlas.hashes[layer] === h && this._view.frameIndex - atlas.drawn[layer] < ShadowPasses.SHADOW_LAYER_MAX_AGE) {
            frameStats.shadowLayersSkipped++;
            return;
        }
        atlas.hashes[layer] = h;
        atlas.drawn[layer] = this._view.frameIndex;

        // What the caustics land on: every opaque caster's nearest face along the light (the view's own map holds
        // back faces only, and no floor that faces the light).
        const receiverDepth = atlas.depth;
        if (lens && receiverDepth) {
            const depthPass = this._passes.beginDepthPass(receiverDepth.renderTarget, 'shadowTintDepth', layer);
            this._renderShadowCasters(depthPass, casters, count, matrix, true, true);
            this._passes.endDepthPass(depthPass);
        }

        const target = atlas.targetFor(layer);
        const pass = this._passes.beginColorLayerPass(target, 'shadowTint', ShadowPasses._TINT_CLEAR);
        const objects = this._sys.objects, modelDraw = this._sys.modelDraw;
        const epoch = objects.epoch;
        for (const r of list) if (r.rowEpoch !== epoch) { r.row = modelDraw.ensureRow(r.node); r.rowEpoch = epoch; }
        objects.flush();

        mat4.copy(this._tintClip, this._projection.clipProjection(matrix));
        mat4.copy(this._tintUv, this._projection.uvProducing(matrix));
        const light = this._tintLight;
        if (spot) { light[0] = spot.pos[0]; light[1] = spot.pos[1]; light[2] = spot.pos[2]; light[3] = 1; }
        else { light[0] = this.shadowLightUnit[0]; light[1] = this.shadowLightUnit[1]; light[2] = this.shadowLightUnit[2]; light[3] = 0; }
        const viewParams = this._tintView;
        viewParams[0] = spot ? spot.far : 0; viewParams[1] = layer; viewParams[2] = reach;
        viewParams[3] = ShadowPasses.CAUSTIC_STEPS;
        this._tintTarget[0] = atlas.resolution;
        const sm = this._shaderManager;
        const fallback = this._bindGroups.fallbackTexture;

        // The multiply pass over every see-through part, then the caustics of the refracting solids.
        for (let phase = 0; phase < (lens ? 2 : 1); phase++) {
            let bound: RenderPipeline | null = null;
            let objectData = false;
            for (const r of list) {
                const node = r.node, model = node.model, materials = model.materials;
                const skinned = r.state.skinned;
                const submeshes = model.hasSubmeshes ? model.submeshes : null;
                const n = submeshes ? submeshes.length : 1;
                for (let i = 0; i < n; i++) {
                    if (submeshes && node.isSubmeshHidden(i)) continue;   // a part Studio hid
                    const m = materials[i] ?? materials[0];
                    if (!m.config.castShadow || m.config.wireframe) continue;
                    const t = this._tintInputsCached(m);
                    if (!t) continue;
                    const r2 = t.refraction;
                    if (phase === 1 && !(r2 && r2.lens && receiverDepth)) continue;
                    const program = phase === 1 ? (skinned ? 'shadowCaustic' + 'Skinned' : 'shadowCaustic')
                        : t.family === 'basic' ? (skinned ? 'translucentShadowBasicSkinned' : 'translucentShadowBasic')
                        : (skinned ? 'translucentShadowSkinned' : 'translucentShadow');
                    // The faces toward the light, as the surface shows its front: light crosses it once. A
                    // two-sided surface both; the caustics every face, discarding those turned away.
                    const cullMode: CullMode = phase === 1 || m.config.side === 'double' ? 'none'
                        : m.config.side === 'back' ? 'front' : 'back';
                    const pipeline = this._pipelines.get(program, TINT_PROGRAMS[program], {
                        cullMode, blend: phase === 1 ? TINT_CAUSTIC_BLEND : TINT_MULTIPLY_BLEND, targets: 1,
                        vertex: skinned ? 'model+skin' : 'model', builtFor: model.vertexProgram, target,
                    });
                    if (pipeline !== bound) {
                        pass.setPipeline(pipeline);
                        bound = pipeline;
                        objectData = this._bindGroups.declaresObjectData(pipeline);
                        if (objectData) pass.setBindGroup(2, this._bindGroups.objectDataGroup(pipeline, objects.texture));
                        sm.setUniform('u_tintLightSpace', this._tintClip);
                        sm.setUniform('u_tintLightUv', this._tintUv);
                        sm.setUniform('u_tintLight', light);
                        sm.setUniform('u_tintViewParams', viewParams);
                        sm.setUniform('u_tintTarget', this._tintTarget);
                    }
                    const cut = this._shadowCutoutCached(m);
                    const color = t.colorTexture ? TextureManager.Instance.getTexture(t.colorTexture) : null;
                    // The opacity map and the packed ORM (for a mapped metallic): white when unused, which
                    // the shader reads as "nothing to scale" either way.
                    const opacity = t.opacityMap ? TextureManager.Instance.getTexture(t.opacityMap) : null;
                    const ormId = t.metallicFromMap !== 'none' ? m.textures.get('ormTexture') : undefined;
                    const orm = ormId ? TextureManager.Instance.getTexture(ormId) : null;
                    const textures = phase === 1
                        ? [color ?? fallback, cut ? cut.texture : fallback, receiverDepth!.texture, opacity ?? fallback, orm ?? fallback]
                        : [color ?? fallback, cut ? cut.texture : fallback, opacity ?? fallback, orm ?? fallback];
                    pass.setBindGroup(0, this._bindGroups.textureGroup(pipeline, 0, textures,
                        phase === 1 ? ShadowPasses._TINT_CAUSTIC_BINDINGS : ShadowPasses._TINT_BINDINGS));
                    this._uploadTintCaster(t, cut, color !== null, r.sphere, phase === 1 && caustics);

                    const start = submeshes ? submeshes[i].start : 0;
                    const drawCount = submeshes ? submeshes[i].count : 0;
                    const row = objectData ? r.row : 0;
                    if (phase === 1 && r2 && r2.spread > 0) {
                        // Dispersion: a draw per channel, red bent least and blue most.
                        for (let ch = 0; ch < 3; ch++) {
                            this._tintVec[0] = r2.ior + (ch - 1) * r2.spread;
                            this._tintVec[1] = ShadowPasses.CAUSTIC_HALVINGS;
                            sm.setUniform('u_tintLens', this._tintVec);
                            this._tintAbsorb[3] = ch;
                            sm.setUniform('u_tintAbsorb', this._tintAbsorb);
                            this._passes.recordDraw(pass, model.mesh, start, drawCount, -1, row);
                        }
                    } else {
                        this._passes.recordDraw(pass, model.mesh, start, drawCount, -1, row);
                    }
                }
            }
        }
        this._passes.endDepthPass(pass);
    }

    /** One see-through part's uniforms (chunks/translucentShadowCaster.wgsl `TintCasterUniforms`, and the lens's). */
    private _uploadTintCaster(t: ShadowTintInputs, cut: ShadowCutout | null, hasColor: boolean,
                              sphere: { center: ArrayLike<number>; radius: number }, lensing: boolean): void {
        const sm = this._shaderManager;
        const r = t.refraction;
        const base = this._tintBase;
        base[0] = t.baseColor[0]; base[1] = t.baseColor[1]; base[2] = t.baseColor[2]; base[3] = t.coverage;
        sm.setUniform('u_tintBase', base);
        const tr = this._tintTranslucency;
        tr[0] = t.translucencyTint[0]; tr[1] = t.translucencyTint[1]; tr[2] = t.translucencyTint[2]; tr[3] = t.translucencyTint[3];
        sm.setUniform('u_tintTranslucency', tr);
        const params = this._tintParams;
        params[0] = t.translucency; params[1] = t.metallic; params[2] = cut ? cut.cutoff : 0; params[3] = cut?.useRed ? 1 : 0;
        sm.setUniform('u_tintParams', params);
        const flags = this._tintFlags;
        // y: which textures scale the coverage, as the surface's `coverageMaps` bits (graphics/materialCoverage.ts).
        flags[0] = hasColor ? 1 : 0; flags[1] = (t.textureAlpha ? 1 : 0) + (t.opacityMap ? 2 : 0);
        flags[2] = t.fresnel ? 1 : 0; flags[3] = r ? 1 : 0;
        sm.setUniform('u_tintFlags', flags);
        // y: where metallic comes from (0 the scalar, 1 the map, 2 the map times the scalar); z: the base-colour tint.
        const target = this._tintTarget;
        target[1] = t.metallicFromMap === 'scale' ? 2 : t.metallicFromMap === 'replace' ? 1 : 0;
        target[2] = r ? r.baseTint : 1;
        sm.setUniform('u_tintTarget', target);
        const fr = this._tintFresnel;
        fr[0] = t.fresnel?.edge ?? 1; fr[1] = t.fresnel?.power ?? 1; fr[2] = r ? r.ior : 1;
        fr[3] = r && r.lens && this.tint.caustics ? 1 : 0;
        sm.setUniform('u_tintFresnel', fr);
        const ab = this._tintAbsorb;
        ab[0] = r ? r.absorb[0] : 1; ab[1] = r ? r.absorb[1] : 1; ab[2] = r ? r.absorb[2] : 1; ab[3] = -1;
        sm.setUniform('u_tintAbsorb', ab);
        sm.setUniform('u_tintDissolve', cut?.dissolve ?? ShadowPasses._NO_DISSOLVE);
        if (!lensing || !r) return;
        this._tintVec[0] = r.ior; this._tintVec[1] = ShadowPasses.CAUSTIC_HALVINGS; this._tintVec[2] = 0; this._tintVec[3] = 0;
        sm.setUniform('u_tintLens', this._tintVec);
        const rip = this._tintRipple;
        rip[0] = r.ripple; rip[1] = r.rippleScale; rip[2] = r.rippleStatic ? 0 : this._view.windTime * r.rippleSpeed; rip[3] = 0;
        sm.setUniform('u_tintRipple', rip);
        const b = this._tintBound;
        b[0] = sphere.center[0]; b[1] = sphere.center[1]; b[2] = sphere.center[2]; b[3] = sphere.radius;
        sm.setUniform('u_tintBound', b);
    }

    // ---- Weather shelter ----------------------------------------------------------------------
    // The depth, seen from straight above, of everything solid over the weather's footprint: what keeps
    // the ground under a roof dry (chunks/terrainWeather.wgsl, foliage per plant). One layer, drawn by the
    // sun's caster pipelines through the same caster records, and only again when the footprint moves or
    // a static caster in it does.

    /** The shelter map; 1x1 until the weather needs it. */
    public shelterFBO!: LayeredDepthFramebuffer;
    /** RenderSettings.weatherShelterEnabled / weatherShelterResolution. */
    public shelterEnabled: boolean = true;
    public shelterResolution: number = 1024;
    /** This frame's world -> clip (GL convention) matrix of the map, valid while `shelterValid`. */
    public readonly shelterMatrix: mat4 = mat4.create();
    public shelterValid: boolean = false;
    /** The footprint the map was last drawn over. */
    public shelterFootprint: ShelterFootprint | null = null;
    /** Times the map has been redrawn (tests, the profiler). */
    public shelterDraws: number = 0;
    private _shelterKey: string = '';
    private readonly _shelterCasters: ShadowCasterRecord[] = [];

    /**
     * Size the shelter map for the weather (1x1 until a volume keeps shelter). BEFORE the frame's first pass:
     * the shadow casters bind the map (the foliage bows and stays dry by it), and reallocating it after they
     * have destroys the texture they recorded, which WebGPU refuses at the frame's submit ("Destroyed texture
     * used in a submit": the whole frame dropped, the first time a scene with weather drew). Returns the size.
     */
    public ensureShelterTarget(): number {
        const res = Math.max(64, Math.min(4096, Math.round(this.shelterResolution)));
        this.shelterFBO.create(res, 1, true);
        return res;
    }

    /** Below this bounding radius (metres) a model shelters nothing: a stone, a barrel's hoop, a cup. */
    public static readonly SHELTER_MIN_RADIUS = 0.5;

    /**
     * Whether a gathered caster shelters what is under it: static, not foliage (plants do not keep the
     * rain off the ground under them here), not wholly transparent, and big enough. Cut-outs count: a
     * thatch roof is one. Pure in its inputs, so it is tested directly.
     */
    public static isShelterCaster(materials: readonly Material[], radius: number, dynamic: boolean): boolean {
        if (dynamic || radius < ShadowPasses.SHELTER_MIN_RADIUS) return false;
        let solid = false;
        for (const m of materials) {
            if (isFoliageMaterial(m)) return false;
            if (m.config.castShadow && !m.config.transparent && !m.config.wireframe) solid = true;
        }
        return solid;
    }

    /**
     * Draw the shelter map over `footprint` (render/weatherPack.ts `shelterFootprint`), or mark it absent
     * with none. Redrawn only when the footprint or a static caster in it changed: a still scene draws it
     * once. Never during a capture or a thumbnail (their caster states are keyed on another view).
     */
    public renderShelter(scene: Scene, footprint: ShelterFootprint | null): void {
        if (!footprint || !this.shelterEnabled) {
            this.shelterValid = false;
            this.shelterFootprint = null;
            return;
        }
        const res = this.ensureShelterTarget();
        shelterMatrix(this.shelterMatrix, footprint);

        this._ensureShadowCasters(scene);
        const casters = this._shelterCasters;
        casters.length = 0;
        let h = HASH_SEED;
        const frame = this._view.frameIndex;
        for (let k = 0; k < this._nonTerrainCount; k++) {
            const r = this._casterRecords[k];
            const node = r.node;
            const dynamic = this._casterMotion.isDynamic(node, node.transformVersion, frame, r.state.skinned);
            if (!ShadowPasses.isShelterCaster(node.model.materials, r.sphere.radius, dynamic)) continue;
            const c = r.sphere.center, half = footprint.size / 2 + r.sphere.radius;
            if (Math.abs(c[0] - footprint.centre[0]) > half || Math.abs(c[2] - footprint.centre[1]) > half) continue;
            casters.push(r);
            h = mixTransform(mixString(h, node.id), node.worldTransform);
        }
        const key = `${footprintKey(footprint, res)}|${h}|${casters.length}`;
        this.shelterValid = true;
        this.shelterFootprint = footprint;
        if (key === this._shelterKey) return;
        this._shelterKey = key;
        this.shelterDraws++;

        const pass = this._passes.beginDepthPass(this.shelterFBO.renderTarget, 'shelter', 0);
        if (casters.length > 0) this._renderShadowCasters(pass, casters, casters.length, this.shelterMatrix);
        this._passes.endDepthPass(pass);
    }

    /** Forget the drawn shelter map, so the next frame redraws it (a resolution change, a scene switch). */
    public invalidateShelter(): void { this._shelterKey = ''; }

    // ---- Light-probe capture shadows ----------------------------------------------------------
    // A probe's six faces look out from somewhere the cascades were never fit to: they follow the MAIN
    // camera's frustum, and a probe a hundred metres off, or behind it, falls outside them. So a capture
    // draws one map of its own, fit round the probe: the key light's casters, every one of them (an
    // occlusion volume the main camera cannot see still shadows what a probe sees), with the landscape as
    // its coarse blocks, as the far cascade draws it. The forward lighting reads it in the cascades' place,
    // one layer whose split reaches past everything the probe sees, until `endProbeShadows`. Without it a
    // probe saw every slope lit, shaded cliffs reflected a sunlit valley, and a room lit itself through its
    // own roof.

    /** The light probes' sun shadow map (one probe job runs at a time); a GI volume keeps its own. */
    private readonly _probeMap = new ProbeShadowMap();
    /** The map the lighting reads in the cascades' place, between `activateProbeShadows` and `endProbeShadows`. */
    private _activeProbeMap: ProbeShadowMap | null = null;
    /** The light probes' map, once a shadowed capture has drawn it. */
    public get probeShadowFBO(): LayeredDepthFramebuffer | null { return this._probeMap.fbo; }
    /** Texels on a side of the probe capture's map (a power of two, 256..4096). */
    public probeShadowResolution: number = 2048;
    /** True between `activateProbeShadows` and `endProbeShadows`: the lighting reads a probe or volume map. */
    public get probeShadowsActive(): boolean { return this._activeProbeMap !== null; }
    /** Shadow maps probe captures have drawn (tests, the profiler). */
    public probeShadowDraws: number = 0;
    /** The split the probe's one layer is given: past anything a capture can see, so it never fades. */
    public static readonly PROBE_SHADOW_SPLIT = 1e7;
    /** The probe map's reach round an UNBOUNDED probe (a bounded one is fit to its volume). */
    public static readonly PROBE_SHADOW_UNBOUNDED_RADIUS = 300;
    /** Metres added round a bounded probe's volume: what stands just outside still shadows what it sees. */
    public static readonly PROBE_SHADOW_MARGIN = 20;
    /** Gathering casters for a probe capture: none are dropped for the main camera's occlusion volumes. */
    private _captureCasters: boolean = false;
    /** The render layers a capture's casters are gathered on: every one for a probe, a view's for the preview card. */
    private _captureMask: number = -1;

    /** The cascade array the lighting binds: the probe's own map while a capture reads it. */
    public get cascadeTexture(): Texture {
        const map = this._activeProbeMap;
        return map && map.fbo ? map.fbo.texture : this.shadowCascadeFBO.texture;
    }

    /**
     * Draw the key light's shadow map round `centre` (`radius` metres) for a light-probe capture and make
     * the lighting read it, until `endProbeShadows`. False, and nothing changed, when there is no
     * shadow-casting directional light set to bake, or shadows are off: the capture is then unshadowed.
     * Call it BEFORE the capture swaps the camera or sets its cube-face state: the casters draw from the
     * light, with the frame's own pipelines.
     */
    public beginProbeShadows(scene: Scene, centre: ArrayLike<number>, radius: number): boolean {
        const drawn = this.renderProbeShadows(scene, centre, radius);
        if (drawn) this.activateProbeShadows();
        return drawn;
    }

    /**
     * Draw the probe's sun shadow map and keep it, without the lighting reading it yet: a time-sliced bake
     * draws it one frame (`ProbeJobStep` 'shadow') and lights with it the next (`activateProbeShadows`).
     * The map stays valid until the next call; one probe job runs at a time.
     *
     * `terrain` 'blocks' casts the landscape as the far cascade's coarse blocks (cheap, and a probe sees the
     * ground from a distance); 'finest' casts every chunk at full detail. A GI Volume needs the latter: its
     * rays land on the ground at full detail, and coarse blocks standing over it shadow the ground itself.
     */
    public renderProbeShadows(scene: Scene, centre: ArrayLike<number>, radius: number,
                              map: ProbeShadowMap = this._probeMap, resolution: number = this.probeShadowResolution,
                              terrain: 'blocks' | 'finest' = 'blocks', light?: LightNode | null, casterMask: number = -1): boolean {
        if (this._activeProbeMap === map) this._activeProbeMap = null;
        map.ready = false;
        if (!this.shadowsEnabled || this.shadowsSuppressed || !this._host.deviceReady) return false;
        // Only a light that bakes is captured into probes (LightNode.bake, on the Default layer), its shadow with
        // it: the bake's sun (render/viewSun.ts), when it casts. A view's map is drawn for the sun it names.
        const sun = light === undefined ? resolveBakeSun(scene.lights) : light;
        if (!sun || !sun.castShadows) return false;
        const size = Math.max(256, Math.min(4096, 1 << Math.round(Math.log2(Math.max(1, resolution)))));
        map.fbo ??= new LayeredDepthFramebuffer();
        if (map.fbo.size !== size) map.fbo.create(size, 1, true);

        const previous = this.shadowLight;
        this.shadowLight = sun;
        this._captureCasters = true;
        this._captureMask = casterMask;
        this._castersFrame = -1;
        try {
            this._ensureShadowCasters(scene);
            const sphere = this._csmSphere;
            vec3.set(sphere.center, centre[0], centre[1], centre[2]);
            sphere.radius = Math.max(1, radius);
            this._layerLodMode = terrain === 'finest' ? 'finest' : 'coarse';
            this._selectLayerCasters(sphere, null, 0, 0, terrain === 'finest' ? null : this._farTerrainBlocks(scene));
            const lightDir = this._sys.lighting.dirOf(sun);
            const fit = buildCascadeMatrix(sphere, lightDir, size, this.shadowCasterPad,
                                           map.matrix, this._csmScratch, false, this._casterBounds);
            const pass = this._passes.beginDepthPass(map.fbo.renderTarget, 'cascade', 0);
            this._renderShadowCasters(pass, this._layerCasters, this._layerCasterCount, map.matrix);
            this._passes.endDepthPass(pass);
            this.probeShadowDraws++;
            map.draws++;

            map.matPacked.fill(0);
            map.matPacked.set(this._projection.uvProducing(map.matrix), 0);
            map.splitPacked.fill(ShadowPasses.PROBE_SHADOW_SPLIT);
            map.depthScalePacked.fill(cascadeDepthScale(fit.depthRange));
            map.texelPacked.fill(fit.texelWorldSize);
            map.size = size;
            vec3.set(map.lightDir, lightDir[0], lightDir[1], lightDir[2]);
            map.ready = true;
        } finally {
            this._layerLodMode = 'camera';
            this._captureCasters = false;
            this._captureMask = -1;
            // The frame's cascades gather their own casters again, through the camera's occlusion volumes.
            this._castersFrame = -1;
            this.shadowLight = previous;
        }
        return true;
    }

    // ---- The camera preview card's sun shadow ---------------------------------------------------
    // Studio's camera preview card (Renderer.setCameraPreview) looks from somewhere the cascades were not fit to, and
    // refitting them for it would cost the editing view its staggered cascades every frame (they would all have to be
    // drawn again for it). So the card draws one map of its own, the probe captures' way: one layer fit round the part
    // of its view the shadows reach, for its own sun, of what it draws. Coarser than the cascades Play draws.

    /** The camera preview card's sun shadow map. */
    private readonly _viewMap = new ProbeShadowMap();
    /** Texels on a side of the camera preview card's map. */
    public viewShadowResolution: number = 2048;

    /**
     * Draw the camera preview card's sun shadow, `sun` round `centre` (`radius` metres), of the casters on its render
     * layers (FrameView.renderMask), and make the lighting read it until {@link endViewShadows}. False, and nothing
     * read, when there is nothing to draw: no casting sun, or shadows off.
     */
    public beginViewShadows(scene: Scene, sun: LightNode, centre: ArrayLike<number>, radius: number): boolean {
        this._viewMapPrevious = this._activeProbeMap;
        const drawn = this.renderProbeShadows(scene, centre, radius, this._viewMap, this.viewShadowResolution, 'finest', sun,
                                              this._view.renderMask);
        if (!drawn) return false;
        this._activeProbeMap = this._viewMap;
        return true;
    }

    /** The lighting reads what it read before {@link beginViewShadows} again: the card is drawn. */
    public endViewShadows(): void {
        if (this._activeProbeMap === this._viewMap) this._activeProbeMap = this._viewMapPrevious;
        this._viewMapPrevious = null;
    }
    /** The map the lighting read when the card began, put back by {@link endViewShadows}. */
    private _viewMapPrevious: ProbeShadowMap | null = null;

    /** Free the camera preview card's map: the card is closed. */
    public releaseViewShadows(): void {
        if (this._activeProbeMap === this._viewMap) this._activeProbeMap = null;
        this._viewMap.delete();
    }

    /** The camera preview card's map, once drawn (tests, the memory estimate). */
    public get viewShadowFBO(): LayeredDepthFramebuffer | null { return this._viewMap.fbo; }

    /** Read `map` (the light probes' by default), as its last `renderProbeShadows` drew it. True when it did. */
    public activateProbeShadows(map: ProbeShadowMap = this._probeMap): boolean {
        this._activeProbeMap = map.ready && map.fbo !== null ? map : null;
        return this._activeProbeMap !== null;
    }

    /** Stop reading the probe's maps: the lighting goes back to the frame's cascades and punctual atlases. */
    public endProbeShadows(): void { this._activeProbeMap = null; this._activePunctual = null; }

    // ---- Light-probe capture: the spot and point lights' own maps ------------------------------------
    // The camera's spot and point atlases hold the lights the CAMERA is among, nearest first: a probe in the
    // next room, or one the camera has walked away from, finds its own lamps holding no slot and lit its
    // capture unshadowed — walls lit through, a room brighter in a mirror than it is. So a capture draws maps of
    // its own for the lights set to bake that reach it, nearest the probe first, into a small atlas pair that
    // nothing else draws into; the lighting reads them in the main atlases' place between
    // `activateProbePunctualShadows` and `endProbeShadows`.

    /** The light probes' own spot and point maps (one probe job runs at a time). */
    private readonly _probePunctual = new ProbePunctualShadows(ShadowPasses.MAX_SPOT_SHADOWS, MAX_POINT_SHADOWS);
    /** The maps the lighting reads in the main spot and point atlases' place, while a capture reads them. */
    private _activePunctual: ProbePunctualShadows | null = null;
    /** Texels on a side of a probe capture's spot maps (capped at the camera's own). */
    public probeSpotShadowResolution: number = 512;
    /** Texels on a side of a probe capture's point-map faces (capped at the camera's own). */
    public probePointShadowResolution: number = 256;
    private readonly _probeLightMatrix = mat4.create();
    private readonly _probePointProj = mat4.create();

    /** The probe captures' own spot and point maps (tests, the profiler, the memory count). */
    public get probePunctualShadows(): ProbePunctualShadows { return this._probePunctual; }
    /** True between `activateProbePunctualShadows` and `endProbeShadows`. */
    public get probePunctualShadowsActive(): boolean { return this._activePunctual !== null; }

    /** The spot atlas the lighting binds: a probe capture's own while it reads them, else the camera's. */
    public get spotShadowTexture(): Texture {
        const pp = this._activePunctual;
        return pp && pp.spotFbo ? pp.spotFbo.texture : this.spotShadowFBO.texture;
    }

    /** The point atlas the lighting binds: a probe capture's own while it reads them, else the camera's. */
    public get pointShadowTexture(): Texture {
        const pp = this._activePunctual;
        return pp && pp.pointFbo ? pp.pointFbo.texture : this.pointShadowFBO.texture;
    }

    /** The spot-map layer light `id` is shadowed from now (-1: none), in whichever atlas the lighting reads. */
    public spotLayerOf(id: string): number {
        const pp = this._activePunctual;
        return pp ? (pp.spotSlots.get(id) ?? -1) : this.spotSlots.layerOf(id);
    }

    /** The point-map slot light `id` is shadowed from now (-1: none), in whichever atlas the lighting reads. */
    public pointLayerOf(id: string): number {
        const pp = this._activePunctual;
        return pp ? (pp.pointSlots.get(id) ?? -1) : this.pointSlots.layerOf(id);
    }

    /**
     * Draw the shadow maps of the spot and point lights set to bake that cast shadows and `reach` a light probe at
     * `centre`, nearest first, up to the camera atlases' counts, into the probes' own atlas pair; a time-sliced bake
     * draws them one frame (`ProbeJobStep` 'punctualShadow') and lights with them the next. Every caster, as for the
     * probe's sun map (no occlusion volume of the camera's drops one). Call it OUTSIDE the capture state: the casters
     * draw from the lights with the frame's own pipelines. True when the maps were drawn (none needed counts);
     * false, and nothing to read, with shadows off.
     */
    public renderProbePunctualShadows(scene: Scene, centre: ArrayLike<number>, reaches: (light: LightNode) => boolean): boolean {
        const pp = this._probePunctual;
        if (this._activePunctual === pp) this._activePunctual = null;
        pp.ready = false;
        pp.spotSlots.clear();
        pp.pointSlots.clear();
        if (!this.shadowsEnabled || !this._host.deviceReady) return false;

        const candidates: ProbeShadowCandidate[] = [];
        const byId = new Map<string, LightNode>();
        for (const node of scene.lights) {
            // Only what the bake lights with (render/viewSun.ts): set to bake, on the Default layer.
            if (!lightBakes(node) || !node.castShadows || node.index < 0) continue;
            const spot = castsSpotShadow(node), point = castsPointShadow(node);
            if (!(spot && this.spotShadowsEnabled) && !(point && this.pointShadowsEnabled)) continue;
            if (!reaches(node)) continue;
            const p = node.worldPosition;
            candidates.push({ id: node.id, kind: spot ? 'spot' : 'point', distance: Math.hypot(p[0] - centre[0], p[1] - centre[1], p[2] - centre[2]) });
            byId.set(node.id, node);
        }
        const slots = assignProbeShadowSlots(candidates, pp.maxSpot, pp.maxPoint);
        for (const [id, slot] of slots.spot) pp.spotSlots.set(id, slot);
        for (const [id, slot] of slots.point) pp.pointSlots.set(id, slot);
        if (pp.spotCount === 0 && pp.pointCount === 0) { pp.ready = true; return true; }

        const pow2 = (n: number) => Math.max(64, 1 << Math.round(Math.log2(Math.max(1, n))));
        this._captureCasters = true;
        this._castersFrame = -1;
        try {
            this._ensureShadowCasters(scene);
            const m = this._probeLightMatrix;
            if (pp.spotCount > 0) {
                const size = Math.min(pow2(this.probeSpotShadowResolution), pow2(this.spotShadowResolution));
                pp.spotFbo ??= new LayeredDepthFramebuffer();
                pp.spotFbo.create(size, pp.maxSpot);
                pp.spotSize = size;
                for (const [id, layer] of pp.spotSlots) {
                    const { halfFov } = this._spotLightMatrix(byId.get(id)!, m);
                    this._drawProbeLayer(pp.spotFbo, 'spotShadow', layer, m);
                    pp.spotMatPacked.set(this._projection.uvProducing(m), layer * 16);
                    pp.spotTexelScalePacked[layer] = (2 * Math.tan(halfFov)) / size;
                }
            }
            if (pp.pointCount > 0) {
                const size = Math.min(pow2(this.probePointShadowResolution), pow2(this.pointShadowResolution));
                pp.pointFbo ??= new LayeredDepthFramebuffer();
                pp.pointFbo.create(size, pp.maxPoint * 6);
                pp.pointSize = size;
                // The camera's border rule (see `renderPointShadows`): the filter kernel must not reach past the face.
                const border = Math.ceil(Math.max(0, this.shadowFilterRadius)) + 1;
                const fov = pointShadowFov(size, border);
                pp.pointTexelScale = (2 * Math.tan(fov * 0.5)) / size;
                for (const [id, slot] of pp.pointSlots) {
                    const node = byId.get(id)!;
                    this._pointLightProjection(node, fov, this._probePointProj);
                    for (let f = 0; f < 6; f++) {
                        const layer = slot * 6 + f;
                        this._pointFaceMatrix(node.worldPosition, f, this._probePointProj, m);
                        this._drawProbeLayer(pp.pointFbo, 'pointShadow', layer, m);
                        pp.pointMatPacked.set(this._projection.uvProducing(m), layer * 16);
                    }
                }
            }
            pp.ready = true;
            pp.draws++;
        } finally {
            this._captureCasters = false;
            // The frame's own passes gather their casters again, through the camera's occlusion volumes.
            this._castersFrame = -1;
        }
        return true;
    }

    /** One layer of a probe capture's own atlas: every caster in its frustum, still and moving, uncached. */
    private _drawProbeLayer(fbo: LayeredDepthFramebuffer, label: string, layer: number, matrix: mat4): void {
        const lists = this._frustumCasters(matrix);
        const pass = this._passes.beginDepthPass(fbo.renderTarget, label, layer);
        this._renderShadowCasters(pass, lists.statics, lists.staticCount, matrix);
        this._renderShadowCasters(pass, lists.dynamics, lists.dynamicCount, matrix);
        this._passes.endDepthPass(pass);
    }

    /** Read the probe captures' own spot and point maps, as the last `renderProbePunctualShadows` drew them. */
    public activateProbePunctualShadows(): boolean {
        this._activePunctual = this._probePunctual.ready ? this._probePunctual : null;
        return this._activePunctual !== null;
    }

    /** The probe map's reach: a bounded probe's volume half-diagonal and a margin, or a wide disc unbounded. */
    public probeShadowRadius(bounded: boolean, size: ArrayLike<number>, scale: ArrayLike<number>): number {
        if (!bounded) return ShadowPasses.PROBE_SHADOW_UNBOUNDED_RADIUS;
        const x = size[0] * Math.abs(scale[0]), y = size[1] * Math.abs(scale[1]), z = size[2] * Math.abs(scale[2]);
        return 0.5 * Math.hypot(x, y, z) + ShadowPasses.PROBE_SHADOW_MARGIN;
    }

    /** Render the directional light's cascaded shadow maps (one array layer per view-frustum slice). */
    public renderCascades(scene: Scene, light: LightNode): void {
        // The key light's direction — the moon's at night (see `_updateKeyLight`).
        const lightDir = this._sys.lighting.dirOf(light);
        const cam = this._view.camera;
        // Cap the shadowed range so cascades stay tight regardless of the camera far plane
        // (the Studio camera uses far=10000, which otherwise stretches the cascades → jagged).
        const shadowFar = Math.min(cam.far, this.shadowDistance);
        const splits = computeCascadeSplits(cam.near, shadowFar, this.cascadeCount,
                                            this.shadowSplitLambda, this._csmSplits);

        // The caster pipelines cull FRONT faces (see `cullMode` where the caster state is built):
        // rasterizing back faces puts the recorded occluder depth behind the lit surface, which is what
        // keeps a small bias from producing acne.

        this._ensureShadowCasters(scene);
        this._gatherShadowCards(scene);

        // The camera-centred fit and the receiver shell are perspective geometry. An orthographic (2D)
        // camera keeps the corner fit, and its cascades draw every caster that reaches them.
        const perspective = cam.type === 'perspective';
        // A lens shift's frustum is fit as the centred one that holds it (core/physicalCamera.ts enclosingFrustum).
        const [shiftX, shiftY] = cam.projectionShift;
        const fitted = enclosingFrustum(cam.fov, this._host.renderWidth / this._host.renderHeight, shiftX, shiftY);
        const fovY = fitted.fovY * Math.PI / 180;
        const aspect = fitted.aspect;
        const corner = perspective ? sliceCornerFactor(fovY, aspect) : 0;
        const eye = cam.position;

        for (let i = 0; i < this.cascadeCount; i++) {
            const nearD = i === 0 ? cam.near : splits[i - 1];
            const farD = splits[i];
            // The split ALWAYS updates, even for a cascade that is not re-rasterized this frame: the
            // lighting pass picks a layer by view-space depth, so a stale split sends pixels to the
            // wrong map. The matrix is the opposite — see below.
            this.cascadeSplits[i] = farD;

            // Stagger the distant cascades: cascade i every 2^i frames, on phases that never coincide
            // (`staggeredCascadeDue`). A lag of a few frames is invisible at the distances they shade —
            // PROVIDED the box drawn back then still contains this frame's slice. A staggered cascade is
            // fit around the EYE, so turning never moves it, with a margin for travel; it is re-rendered
            // off its turn the moment the camera outruns that margin (or the sun turns). Cascade 0 keeps
            // the tight forward fit: it is drawn every frame anyway, and it is the one that shows.
            const staggered = this.shadowStagger && i > 0;
            const eyeFit = staggered && perspective;
            if (eyeFit) cascadeSphereAroundEye(farD, fovY, aspect, eye, this._csmSphere);
            else this._fitCascadeSphere(nearD, farD);
            if (staggered && !this._shadowFullUpdate && !staggeredCascadeDue(i, this._view.frameIndex)
                && vec3.dot(this._cascadeFitLightDirs[i], lightDir) > 0.99999
                && staleCascadeCovers(this._cascadeFitSpheres[i], this._csmSphere)) {
                // Not redrawn this frame: its tint layer, drawn with the same matrix, stays as it is.
                const held = this.tint.enabled ? this.tint.allocator.hold(i) : -1;
                this.tint.setView(i, this.tint.active ? held : -1);
                continue;
            }

            // Only cascades that are actually re-rendered get a new matrix. Recomputing it every
            // frame while the depth behind it is several frames old means the lighting pass projects
            // pixels with a matrix the map was never drawn with, and distant shadows visibly swim.
            const base = this._csmSphere.radius;
            if (staggered) this._csmSphere.radius *= 1 + (eyeFit ? EYE_FIT_MARGIN : STAGGER_MARGIN);
            if (this.shadowStabilize) this._csmSphere.radius = quantizeRadius(this._csmSphere.radius);
            // How far the camera can travel before this layer is redrawn off its turn: the pixels it shades
            // are judged from where the camera is NOW, and the answer must hold until then.
            const travel = staggered ? this._csmSphere.radius - base : 0;

            // Only what can shadow a pixel this cascade shades (graphics/shadowCasters.ts), and terrain
            // past those pixels at its coarsest level.
            const inner = perspective ? receiverInnerRadius(splits, i, this.cascadeBlend, travel) : 0;
            this._selectLayerCasters(this._csmSphere, eye, inner);
            // The sprite effects' cards too (after the casters: they add to the bounds the near plane is fit to).
            const cards = this._selectLayerCards(this._csmSphere);
            this._layerLodMode = perspective && i > 0 ? 'beyond' : 'camera';
            this._layerLodRadius = farD * corner + travel;

            const fit = this._buildCascadeFromSphere(lightDir, this.cascadeMatrices[i]);
            this.cascadeDepthScales[i] = cascadeDepthScale(fit.depthRange);
            this.cascadeTexelSizes[i] = fit.texelWorldSize;
            vec3.copy(this._cascadeFitSpheres[i].center, this._csmSphere.center);
            this._cascadeFitSpheres[i].radius = this._csmSphere.radius;
            vec3.copy(this._cascadeFitLightDirs[i], lightDir);

            // BEFORE the pass opens: `_foliage.prepareFoliageShadow` uploads this cascade's merged instance
            // buffer, and re-specifying a vertex buffer inside a live pass is what removes a device.
            const foliage = this._foliage.prepareFoliageShadow(scene, this.cascadeMatrices[i], i, this._csmSphere, eye, inner);

            // Translucent Shadow: a layer of the tint atlas when a see-through caster stands in this one. Those
            // casters then leave its depth (`skipTint`); with no tint layer to draw into they cast as before.
            const tintLayer = this._tintLayerFor(i, this._layerCasters, this._layerCasterCount);
            const skipTint = tintLayer >= 0;

            // A layer that would come out exactly as it is — same matrix, same casters where they were,
            // same foliage — is kept. Shadows from a still sun over still things cost nothing.
            const hash = mixNumber(mixNumber(mixNumber(this._layerHash(this.cascadeMatrices[i]), foliage), skipTint ? 1 : 0), cards);
            const changed = this._shadowLayerCache.changed(i, hash);
            if (!changed && !this._shadowFullUpdate
                && this._view.frameIndex - this._shadowLayerDrawn[i] < ShadowPasses.SHADOW_LAYER_MAX_AGE) {
                frameStats.shadowLayersSkipped++;
            } else {
                this._shadowLayerDrawn[i] = this._view.frameIndex;
                this._cascadeDepthVersion[i]++;

                const pass = this._passes.beginDepthPass(this.shadowCascadeFBO.renderTarget, 'cascade', i);
                this._renderShadowCasters(pass, this._layerCasters, this._layerCasterCount, this.cascadeMatrices[i], skipTint);
                // Inside the cascade pass, not after it: a caster recorded after the encoder closed is not
                // recorded at all on a deferred backend.
                this._foliage.foliageShadowPass(scene, this.cascadeMatrices[i], i, pass);
                this._drawShadowCards(pass, this.cascadeMatrices[i]);
                this._passes.endDepthPass(pass);
            }
            if (skipTint) {
                this._drawTintLayer(i, tintLayer, this.cascadeMatrices[i], this._cascadeDepthVersion[i], null,
                                    this._layerCasters, this._layerCasterCount,
                                    Math.min(1 / Math.max(this.cascadeDepthScales[i], 1e-6), ShadowPasses.CAUSTIC_REACH));
            }
        }
        this._layerLodMode = 'camera';

        this._renderFarCascade(scene, light, shadowFar);

        this._packCascadeUniforms();
        this._shadowFullUpdate = false;
    }

    /**
     * The far cascade: one layer past the near cascades, covering out to `shadowFarDistance` with the
     * landscape and large casters. Fit around the camera POSITION, with a margin, so turning never
     * invalidates it and walking only does once the camera has crossed `FAR_MOVE_FRACTION` of its reach.
     * Between re-fits it is redrawn only when something it holds changed, asked on the frames no
     * staggered cascade takes.
     */
    private _renderFarCascade(scene: Scene, light: LightNode, nearShadowEnd: number): void {
        const lightDir = this._sys.lighting.dirOf(light);
        const cam = this._view.camera;
        const reach = Math.min(cam.far, this.shadowFarDistance);
        // Off, or not reaching past the near cascades: the shader is told 0 and never samples the layer.
        if (this.shadowFarDistance <= 0 || reach <= nearShadowEnd || this.shadowCascadeFBO.layers <= this.cascadeCount) {
            this._farCascadeActiveDistance = 0;
            return;
        }
        const layer = this.cascadeCount;

        const fit = this._csmSphere;
        vec3.copy(fit.center, cam.position);
        fit.radius = quantizeRadius(reach * (1 + ShadowPasses.FAR_MOVE_FRACTION), 1);
        vec3.copy(this._farReachSphere.center, cam.position);
        this._farReachSphere.radius = reach;

        // Terrain and large casters only, and every chunk at its coarsest level: a texel here is most of
        // a metre. No foliage: a tree at a kilometre is a fraction of a texel.
        this._layerLodMode = 'coarse';
        let due = this._shadowFullUpdate || !this.farCascadeValid
            || vec3.dot(this._farCascadeLightDir, lightDir) < 0.99999
            || !staleCascadeCovers(this._farCascadeFit, this._farReachSphere);
        // The landscape as a few dozen coarse blocks rather than a thousand chunks, where it can be.
        const blocks = this._farTerrainBlocks(scene);
        // Pixels nearer than this are shaded by the near cascades: movement there does not show here.
        const motionFrom = nearShadowEnd * (1 - this.cascadeBlend);
        if (!due && (!this.shadowStagger || isFreeShadowSlot(this._view.frameIndex, this.cascadeCount))) {
            // Judged against the fit it was DRAWN with: re-fitting just to ask would change the matrix,
            // and so the answer, whenever the camera moved at all.
            this._selectLayerCasters(this._farCascadeFit, null, 0, ShadowPasses.FAR_CASTER_MIN_RADIUS, blocks);
            due = this._shadowLayerCache.changed(layer, this._layerHash(this._farCascadeMatrix, this._farMotionStep(), motionFrom))
                || this._view.frameIndex - this._shadowLayerDrawn[layer] >= ShadowPasses.FAR_LAYER_MAX_AGE;
            if (!due) frameStats.shadowLayersSkipped++;
        }
        if (due) {
            this._selectLayerCasters(fit, null, 0, ShadowPasses.FAR_CASTER_MIN_RADIUS, blocks);
            const built = this._buildCascadeFromSphere(lightDir, this._farCascadeMatrix);
            this._farCascadeDepthScale = cascadeDepthScale(built.depthRange);
            this._farCascadeTexelSize = built.texelWorldSize;
            vec3.copy(this._farCascadeFit.center, fit.center);
            this._farCascadeFit.radius = fit.radius;
            vec3.copy(this._farCascadeLightDir, lightDir);
            this.farCascadeValid = true;
            // Remember what it is drawn with, for the next free frame's question.
            this._shadowLayerCache.changed(layer, this._layerHash(this._farCascadeMatrix, this._farMotionStep(), motionFrom));
            this._shadowLayerDrawn[layer] = this._view.frameIndex;

            const pass = this._passes.beginDepthPass(this.shadowCascadeFBO.renderTarget, 'cascade', layer);
            this._renderShadowCasters(pass, this._layerCasters, this._layerCasterCount, this._farCascadeMatrix);
            this._passes.endDepthPass(pass);
        }
        this._layerLodMode = 'camera';
        this._farCascadeActiveDistance = this.farCascadeValid ? reach : 0;
    }

    /**
     * Every visible landscape's far-cascade blocks, or null when any of them cannot cast that way (a cut-out
     * or skinned terrain material, a chunk without its mesh yet) and the chunks must draw instead.
     */
    private _farTerrainBlocks(scene: Scene): readonly ShadowCasterRecord[] | null {
        const out = this._farBlockScratch;
        out.length = 0;
        for (const landscape of scene.landscapes) {
            if (!landscape.visible) continue;
            const records = this._terrainBlockRecords(landscape);
            if (!records) return null;
            for (const r of records) out.push(r);
        }
        // Blocks of landscapes no longer drawn: freed once unused for a while (a play session's scene
        // comes and goes; its editor twin's blocks are rebuilt in a few milliseconds if it returns).
        for (const [landscape, set] of this._terrainBlocks) {
            if (scene.landscapes.has(landscape) || this._view.frameIndex - set.lastUsed < 600) continue;
            for (const mesh of set.meshes) mesh.dispose();
            this._terrainBlocks.delete(landscape);
        }
        return out;
    }

    private readonly _farBlockScratch: ShadowCasterRecord[] = [];
    private readonly _terrainBlocks = new Map<LandscapeNode, TerrainBlockSet>();

    /** Chunks a side per far-cascade terrain block: 4 x 4 of the Valley's 64 m chunks is 256 m. */
    private static readonly TERRAIN_BLOCK_CHUNKS = 4;

    /**
     * One landscape's far-cascade blocks (terrain/terrainShadowBlocks.ts), as caster records drawn with
     * the landscape's transform: rebuilt from the heights when they change — re-uploading only blocks
     * whose positions did — and re-derived when the landscape, its material or the sun moved.
     */
    private _terrainBlockRecords(landscape: LandscapeNode): readonly ShadowCasterRecord[] | null {
        const chunk0 = landscape.chunkNodes[0];
        if (!chunk0 || !chunk0.initialized) return null;
        const record0 = this._casterRecordByNode.get(chunk0);
        // The chunks' own state decides: a plain solid caster can be drawn as positions only.
        const chunkState = record0?.state ?? this._shadowCasterStateOf(chunk0);
        if (chunkState.shaderType !== 'shadowMap' || chunkState.anyCutout) return null;

        const terrain = landscape.terrain;
        const step = Math.max(1, this._sys.visibility.terrainLodStep2 | 0);
        let set = this._terrainBlocks.get(landscape);
        if (!set) {
            set = { terrain: null, version: -1, step: 0, positions: [], meshes: [], bounds: [], records: [],
                    recordsKey: NaN, lastUsed: 0 };
            this._terrainBlocks.set(landscape, set);
        }
        set.lastUsed = this._view.frameIndex;
        let rebuilt = false;
        if (set.terrain !== terrain || set.version !== terrain.heightsVersion || set.step !== step) {
            const spans = shadowBlockSpans(terrain.resolution, terrain.config.chunkQuads, ShadowPasses.TERRAIN_BLOCK_CHUNKS);
            for (let i = spans.length; i < set.meshes.length; i++) set.meshes[i].dispose();
            set.meshes.length = Math.min(set.meshes.length, spans.length);
            for (let i = 0; i < spans.length; i++) {
                const data = buildShadowBlock(terrain.heights, terrain.resolution, terrain.elementSize, terrain.size,
                                              spans[i], step);
                const old = set.positions[i];
                let same = !!old && old.length === data.positions.length;
                for (let k = 0; same && k < data.positions.length; k++) same = old[k] === data.positions[k];
                if (!same) {
                    const mesh = set.meshes[i] ?? (set.meshes[i] = new Mesh());
                    mesh.create(data.positions, data.positions.length / 3, data.indices);
                    set.positions[i] = data.positions;
                }
                set.bounds[i] = { min: data.min, max: data.max };
            }
            set.positions.length = spans.length;
            set.bounds.length = spans.length;
            set.terrain = terrain;
            set.version = terrain.heightsVersion;
            set.step = step;
            rebuilt = true;
        }

        const key = mixNumber(mixNumber(mixNumber(mixNumber(HASH_SEED, chunk0.transformVersion), chunkState.pipelineId),
                                        this._reachKey), this._pipelines.epoch);
        if (rebuilt || set.recordsKey !== key || set.records.length !== set.meshes.length) {
            const pipeline = this._pipelines.get('shadowMap', SHADOW_PROGRAMS.shadowMap, {
                cullMode: chunkState.cullMode,
                depthStencil: ShadowPasses.shadowDepthFor(chunkState.cullMode),
                targets: 0,
                vertex: 'model',
                // Positions only: the buffer is packed for the shadow program's own single attribute.
                builtFor: 'shadowMap',
                target: this.shadowCascadeFBO.renderTarget,
            });
            const world = chunk0.worldTransform;
            const sx = Math.hypot(world[0], world[1], world[2]), sy = Math.hypot(world[4], world[5], world[6]);
            const sz = Math.hypot(world[8], world[9], world[10]);
            const scale = Math.max(sx, sy, sz);
            set.records.length = 0;
            for (let i = 0; i < set.meshes.length; i++) {
                const { min, max } = set.bounds[i];
                const center = vec3.fromValues((min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2);
                vec3.transformMat4(center, center, world);
                const radius = 0.5 * Math.hypot(max[0] - min[0], max[1] - min[1], max[2] - min[2]) * scale;
                const state: ShadowCasterState = {
                    ...chunkState, shaderType: 'shadowMap', pipeline, pipelineId: this._sys.modelDraw.objectId(pipeline),
                    skinned: false, anyCutout: false, wholeBuffer: true, id: this._sys.modelDraw.objectId(set.meshes[i]),
                    reach: 0, reachKey: -1, reachX: NaN, reachY: NaN, reachZ: NaN, reachR: NaN, key: 0,
                };
                state.key = mixNumber(HASH_SEED, state.pipelineId);
                const record: ShadowCasterRecord = { node: chunk0, sphere: { center, radius }, state, reach: 0,
                                                     terrainVersion: terrain.heightsVersion, mesh: set.meshes[i],
                                                     row: 0, rowEpoch: -1 };
                this._updateReach(record, this._reachKey);
                set.records.push(record);
            }
            set.recordsKey = key;
        }
        return set.records;
    }

    /** How far a non-terrain caster must move to redraw the far layer: four of its texels. */
    private _farMotionStep(): number {
        return Math.max(0.5, 4 * this._farCascadeTexelSize);
    }

    /**
     * Fit one cascade's bounding sphere (into `_csmSphere`) around the camera sub-frustum [nearD, farD].
     * The bound is a SPHERE, never a light-space box: its radius depends only on (near, far, fov,
     * aspect), so camera rotation moves the fit rigidly and the footprint can be snapped to a stable
     * texel grid.
     */
    private _fitCascadeSphere(nearD: number, farD: number): void {
        const cam = this._view.camera;

        if (cam.type === 'perspective') {
            // Camera forward = -Z of the view matrix's rotation, read straight out of the columns.
            const v = cam.viewMatrix;
            vec3.set(this._csmForward, -v[2], -v[6], -v[10]);
            const [shiftX, shiftY] = cam.projectionShift;
            const fitted = enclosingFrustum(cam.fov, this._host.renderWidth / this._host.renderHeight, shiftX, shiftY);
            cascadeSphereFromPerspective(nearD, farD, fitted.fovY * Math.PI / 180, fitted.aspect,
                                         cam.position, this._csmForward, this._csmSphere);
        } else {
            // Orthographic (2D mode): the slice is a box, so take the corners. Still rotation
            // invariant — the corners transform rigidly with the camera.
            // Left and right times the aspect, as the camera's own projection has them (camera.ts):
            // without it the shadowed slice was the square box of a 1:1 view, narrower than a wide one.
            mat4.ortho(this._csmProj, cam.left * cam.ratio, cam.right * cam.ratio, cam.bottom, cam.top, nearD, farD);
            mat4.multiply(this._csmInvVP, this._csmProj, cam.viewMatrix);
            mat4.invert(this._csmInvVP, this._csmInvVP);
            let ci = 0;
            for (let x = 0; x < 2; x++)
                for (let y = 0; y < 2; y++)
                    for (let z = 0; z < 2; z++) {
                        const corner = vec3.set(this._csmCorners[ci++], 2 * x - 1, 2 * y - 1, 2 * z - 1);
                        vec3.transformMat4(corner, corner, this._csmInvVP); // gl-matrix divides by w
                    }
            cascadeSphereFromCorners(this._csmCorners, this._csmSphere);
        }
    }

    /**
     * Build a cascade's light-space matrix around `_csmSphere` (as fit, plus any margin the caller
     * added). The near plane reaches back over the layer's casters — see `_selectLayerCasters`.
     */
    private _buildCascadeFromSphere(lightForward: vec3, out: mat4): { depthRange: number; texelWorldSize: number } {
        // Quantize the radius before it reaches the snap: it is invariant under camera ROTATION but
        // not under a viewport resize or an fov change, and the texel grid is derived from it — a
        // radius that drifts by a hair every frame is a grid that drifts with it.
        if (this.shadowStabilize) this._csmSphere.radius = quantizeRadius(this._csmSphere.radius);

        return buildCascadeMatrix(this._csmSphere, lightForward, this.shadowMapResolution,
                                  this.shadowCasterPad, out, this._csmScratch, this.shadowStabilize,
                                  this._casterBounds);
    }

    /**
     * Reallocate the cascade array at `size` x `size` x `layers`. Resolution and cascade count share
     * one path — `texStorage3D` storage is immutable, so either change means a new texture.
     */
    public recreateShadowTargets(size: number, layers: number, force: boolean = false): void {
        const clampedSize = Math.min(4096, Math.max(512, 1 << Math.round(Math.log2(size))));
        const clampedLayers = Math.min(MAX_CASCADES, Math.max(1, Math.round(layers)));
        if (!force && clampedSize === this.shadowMapResolution && clampedLayers === this.cascadeCount) return;
        this.shadowMapResolution = clampedSize;
        this.cascadeCount = clampedLayers;
        if (!this._host.deviceReady) return;
        this.shadowCascadeFBO.create(clampedSize, this.shadowLayerCount);
        // The fresh storage holds undefined depth until the next shadow pass writes or clears it.
        this.shadowMapsDirty = true;
        this.shadowsActive = false;
        this._shadowFullUpdate = true;
        this.farCascadeValid = false;
        this._shadowLayerCache.invalidateAll();
    }

    /** Layers in the cascade array: one per near cascade, plus the far cascade's when it is on. */
    public get shadowLayerCount(): number {
        return this.cascadeCount + (this.shadowFarDistance > 0 ? 1 : 0);
    }
}

/** Lights that take a SPOT map: spots, and one-sided area lights (facing their emitting side). */
function castsSpotShadow(node: LightNode): boolean {
    return node.type === 'spotlight' || (node.type === 'area' && !(node.light as AreaLight).twoSided);
}

/** Lights that take a CUBE: points, and two-sided area lights (from their centre). */
function castsPointShadow(node: LightNode): boolean {
    return node.type === 'point' || (node.type === 'area' && (node.light as AreaLight).twoSided);
}

/** The half-angle (radians) a spot-mapped light lights: its outer cone, or a one-sided panel's hemisphere. */
function spotShadowHalfAngle(node: LightNode): number {
    return node.light instanceof AreaLight ? Math.PI / 2 : (node.light as Spotlight).outerCutOff * Math.PI / 180;
}
