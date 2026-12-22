import { pickOcclusionTests, type OcclusionCandidate } from "../../audio/occlusion";
import { audioNow } from "../../audio/sound";
import { CleoEngine } from "../engine";
import type { FoliageInteractor } from "../../graphics/foliageInteraction";
import { Texture } from "../../graphics/texture";
import { TextureManager } from "../../graphics/systems/textureManager";
import { Node, type ProcessMode } from "./nodes/node";
import { SceneIndex } from './sceneIndex';
import { SceneScheduler } from './sceneScheduler';
import { ResourceScope } from '../resourceScope';
import { ModelNode, disposeModelSubtree } from "./nodes/modelNode";
import { LodGroupNode } from "./nodes/lodGroupNode";
import { CameraRigNode } from "./nodes/cameraRigNode";
import { SoundNode } from "./nodes/soundNode";
import { AudioManager } from "../../audio/audioManager";
import type { LandscapeNode } from "./nodes/landscapeNode";
import type { InstancedModelNode } from "./nodes/instancedModelNode";
import type { PointCloudNode } from "./nodes/pointCloudNode";
import type { SplatNode } from "./nodes/splatNode";
import type { VolumeScanNode } from "./nodes/volumeScanNode";
import type { MapTilesNode } from "./nodes/mapTilesNode";
import type { TilemapNode } from "./nodes/tilemapNode";
import { LightNode } from "./nodes/lightNode";
import { LightProbeNode } from "./nodes/lightProbeNode";
import type { DecalNode } from "./nodes/decalNode";
import type { FluidVolumeNode } from "./nodes/fluidVolumeNode";
import type { ParticleSystemNode } from "./nodes/particleSystemNode";
import type { ForceFieldNode } from "./nodes/forceFieldNode";
import type { ClothNode } from "./nodes/clothNode";
import type { WaterVolumeNode } from "./nodes/waterVolumeNode";
import { ExposureVolumeNode } from "./nodes/exposureVolumeNode";
import type { GIVolumeNode } from "./nodes/giVolumeNode";
import type { VolumetricFogNode } from "./nodes/volumetricFogNode";
import { OcclusionVolumeNode } from "./nodes/occlusionVolumeNode";
import { SkyboxNode } from "./nodes/skyboxNode";
import type { VolumetricCloudsNode } from "./nodes/volumetricCloudsNode";
import { SkyAtmosphereNode } from "./nodes/skyAtmosphereNode";
import { SkyLightNode } from "./nodes/skyLightNode";
import { WindNode } from "./nodes/windNode";
import { sampleSceneWind, windFieldClock } from "../wind/windField";
import type { WeatherNode } from "./nodes/weatherNode";
import { CameraNode } from "./nodes/cameraNode";
import { SpriteNode } from "./nodes/spriteNode";
import type { UINode } from "./nodes/ui/uiNode";
import type { UIRootNode } from "./nodes/ui/uiRoot";
import { parseNodeJson } from "./nodes/parseNodeJson";
import { hasLegacyPhysics } from "./nodes/physicsLegacy";
import { collectParseWork, nextParseFrame, type ParseJob } from "./parseWork";
import { parseChild } from "./nodes/childParser";
import { spawnScenePlayers } from "./nodes/startPointNode";
import { InputSystem } from "../../input/inputSystem";
import { CharacterNode } from "./nodes/characterNode";
import { ControllerNode } from "./nodes/controllerNode";
import type { NavMeshNode } from './nodes/navMeshNode';
import type { ActionChange } from "../../input/resolveActions";
import type { ActionState } from "../../input/actionMap";
import { mat4, vec3 } from "gl-matrix";
import { DEFAULT_SCENE_AMBIENT_LUX, legacyAmbientFromSceneJson, MAX_LIGHTS } from "../../graphics/lighting";
import { Logger } from '../logger'
import { logScriptError } from '../scripting/scriptErrors'
import { membersOfNode, type ScriptMember } from '../scripting/decorators'
import type { SceneNet } from '../net/sceneNet'
import type { RaycastQuery } from '../../physics/ports';
import type { PhysicsSystem } from "../../physics/physicsSystem";
import { sceneStats, resetSceneStats, SceneStats } from "./sceneStats";
import { resetAIStats } from "../../ai/aiStats";
import type { AISystem } from "../../ai/aiSystem";
import type { SceneChange } from "../eventBus";
import { authoring } from "../eventBus";
import { discardQueuedFor, flushChannels } from "../events/hub";
import { releaseNodeEvents, unwrapScriptNode } from "./nodes/nodeScripting";
import { cloneNodeJson, regenerateNodeIds } from "./nodeJson";
import { v4 as uuidv4 } from 'uuid';
import { getTemplate, templateNames } from "./templates";
import { followSocket, resolveSocketOwner } from "./socketFollow";
import { createNullPrecipitation, type ScenePrecipitation } from "./scenePrecipitation";
import { createNullWaterSpray, type SceneWaterSpray } from "./sceneWaterSpray";
import type { SequenceNode } from "./nodes/sequenceNode";
import type { ReverbZoneNode } from "./nodes/reverbZoneNode";
import type { ListenerNode } from "./nodes/listenerNode";
import type { TrailNode } from "./nodes/trailNode";
import type { DrawnShape2DNode } from "./nodes/drawnShape2DNode";
import type { RibbonDrawable } from "../ribbon";
import type { MusicNode } from "./nodes/musicNode";
import type { DialogueNode } from "./nodes/dialogueNode";
import type { Camera2DNode } from "./nodes/camera2DNode";
import type { Room2DNode } from "./nodes/room2DNode";
import type { LightOccluder2DNode } from "./nodes/lightOccluder2DNode";
import type { CharacterBody2DNode } from "./nodes/characterBody2DNode";
import type { Body2DNode } from "./nodes/body2DNode";
import type { TriggerNode } from "./nodes/triggerNode";
import type { World2D } from "../../physics2d/world2d";
import { K } from "./sceneKinds";
import { featureFactory, featureNodeKinds, featuresVersion, featureCache } from "../features/registry";
import { isBoundAssetTarget } from "./boundAsset";

/** Object-space up, rotated by the camera's world orientation to give the audio listener its up axis. */
const UP_AXIS: vec3 = vec3.fromValues(0, 1, 0);

const EMPTY_ACTIONS: readonly ActionChange[] = [];

type ActionRoute = Extract<ScriptMember, { kind: 'action' }>;
const NO_ROUTES: readonly ActionRoute[] = [];
/** A script's `@onAction` methods, per decorated-members list (which is itself cached per class). */
const routesOf = new WeakMap<readonly ScriptMember[], readonly ActionRoute[]>();

function actionRoutes(node: Node): readonly ActionRoute[] {
    const members = membersOfNode(node);
    if (!members.length) return NO_ROUTES;
    let routes = routesOf.get(members);
    if (!routes) {
        routes = members.filter((m): m is ActionRoute => m.kind === 'action');
        routesOf.set(members, routes);
    }
    return routes;
}

/** Whether an `@onAction` route wants this change: the action by name (bare or map-qualified), then `when`. */
function routeWants(route: ActionRoute, change: ActionChange): boolean {
    if (route.action !== change.action && route.action !== `${change.map}/${change.action}`) return false;
    switch (route.when) {
        case 'started': return change.state.started;
        case 'released': return change.state.released;
        case 'performed': return change.state.phase === 'performed';
        default: return true;
    }
}

/** Where each node stands in its holds and taps: when a press began, and whether a hold already fired. */
interface PressState { elapsed: number; down: number; fired: boolean }
const pressStates = new WeakMap<Node, Map<string, PressState>>();

/**
 * `@onHold` and `@onTap` for one node. A hold fires once, on the frame a press reaches its seconds. A tap fires
 * on the release of a press no longer than its max. Both read the press from the action's state, and keep
 * their own clock (the frame's deltas), because `heldSeconds` is already 0 on the release frame.
 */
function runTimedInput(node: Node, actions: readonly ActionChange[], delta: number): void {
    const members = membersOfNode(node);
    let states = pressStates.get(node);
    if (!states) { states = new Map(); pressStates.set(node, states); }
    const input = InputSystem.instance;
    for (const m of members) {
        if (m.kind !== 'hold' && m.kind !== 'tap') continue;
        const key = `${m.kind}:${m.method}:${m.action}`;
        let st = states.get(key);
        if (!st) { st = { elapsed: 0, down: -1, fired: false }; states.set(key, st); }
        st.elapsed += delta;
        const call = (state: ActionState) => {
            try {
                const result = (node as any)[m.method]?.(state);
                if (result && typeof result.then === 'function')
                    result.catch((e: any) => logScriptError(`Error in ${m.method} (@on${m.kind === 'hold' ? 'Hold' : 'Tap'} '${m.action}') for node ${node.name}`, e, 'Script'));
            }
            catch (error) { logScriptError(`Error in ${m.method} (@on${m.kind === 'hold' ? 'Hold' : 'Tap'} '${m.action}') for node ${node.name}`, error, 'Script'); }
        };
        const mine = (c: ActionChange) => c.action === m.action || `${c.map}/${c.action}` === m.action;
        if (m.kind === 'hold') {
            const state = input.state(m.action);
            if (!state.pressed) st.fired = false;
            else if (!st.fired && state.heldSeconds >= m.seconds) { st.fired = true; call(state); }
        } else {
            for (const c of actions) {
                if (!mine(c)) continue;
                if (c.state.started) st.down = st.elapsed;
                else if (c.state.released && st.down >= 0) {
                    const held = st.elapsed - st.down;
                    st.down = -1;
                    if (held <= m.maxSeconds) call(c.state);
                }
            }
        }
    }
}

/**
 * Deliver this frame's action changes to one node: to its `@onAction` methods, then to its `onAction`.
 *
 * Only nodes that have either are called: the base `onAction` stub is a no-op, and skipping it keeps a
 * scene of hundreds of nodes from paying hundreds of empty calls on every frame an action fires. The throw
 * guard matches the one around `onUpdate` — a script handler must not escape the loop.
 */
function dispatchActions(node: Node, actions: readonly ActionChange[]): void {
    if (!actions.length) return;
    const routes = actionRoutes(node);
    const handles = node.onAction !== Node.prototype.onAction;
    if (!routes.length && !handles) return;
    for (const change of actions) {
        for (const route of routes) {
            if (!routeWants(route, change)) continue;
            try {
                const result = (node as any)[route.method]?.(change.state);
                if (result && typeof result.then === 'function')
                    result.catch((e: any) => logScriptError(`Error in ${route.method} (@onAction '${route.action}') for node ${node.name}`, e, 'Script'));
            }
            catch (error) { logScriptError(`Error in ${route.method} (@onAction '${route.action}') for node ${node.name}`, error, 'Script'); }
        }
        if (!handles) continue;
        try { node.onAction(change.action, change.state); }
        catch (error) { logScriptError(`Error in onAction function for node ${node.name}`, error, 'Script'); }
    }
}

/** Overrides applied to a freshly instantiated template root. See {@link Scene.instantiate}. */
export interface InstantiateOptions {
    /** Parent for the new node. Defaults to the scene root. */
    parent?: Node;
    /**
     * Id for the new root, instead of a fresh one; ignored (with a warning) when a node already has it. A save
     * restores an instantiated node under the id it had, so references to it keep working.
     */
    id?: string;
    /** Name for the new node. Defaults to the template's own. */
    name?: string;
    /** Local position, rotation (Euler DEGREES) and scale, each defaulting to the template's. */
    position?: number[];
    rotation?: number[];
    scale?: number[];
    /**
     * @internal Every node's id from its id in the template, instead of fresh ones (`id` still wins for the root):
     * what a Start Point uses, so the copy it makes at start has the same ids on every machine that loads the
     * scene and in every run of it, like a placed node.
     */
    idFrom?: (templateNodeId: string) => string;
}

/** @internal What the save system (src/core/save) keeps on a scene. */
export interface SceneSaveState {
    /** The scene's key in the application's scene table (its id) when a save host built it; null otherwise. */
    key: string | null;
    /** Every node taking part in saves (see Node.refreshSaveParticipation): what a capture visits. */
    participants: Set<Node>;
    /** The authored participants' ids, with their name paths, recorded as the scene was entered. */
    authored: Map<string, string | null>;
    /** The scene memory applied when it was entered, which a capture carries forward. */
    memoryIn: unknown;
    /** Restored nodes waiting for their onRestore, with what their onSave returned. */
    pendingRestore: Map<Node, unknown>;
}

/** How long a despawn dissolves by default during play, in seconds. See `Scene.despawnFadeSeconds`. */
export const DEFAULT_DESPAWN_FADE_SECONDS = 0.8;

/** What a scene is authored as. See `Scene.dimension`. */
export type SceneDimension = '2D' | '3D';

/** The dimension a serialized scene root (`json.scene`) records: '2D' only when it says so. */
export function sceneDimensionOf(sceneJson: { dimension?: unknown } | null | undefined): SceneDimension {
    return sceneJson?.dimension === '2D' ? '2D' : '3D';
}

const kindCache = Symbol('scene node kinds');

/**
 * Which typed lists a node of this class belongs to, as a bitmask, worked out once per class. The class tests
 * are `instanceof` ones (a subclass of a ModelNode is a model), so they are evaluated against the prototype chain
 * the first time a constructor is seen and remembered.
 */
function buildKindCache() {
    const kindTable: [number, Function][] = [
        [K.LIGHT, LightNode], [K.MODEL, ModelNode], [K.SPRITE, SpriteNode], [K.CAMERA, CameraNode],
        [K.LOD_GROUP, LodGroupNode], [K.CAMERA_RIG, CameraRigNode], [K.CHARACTER, CharacterNode], [K.CONTROLLER, ControllerNode],
        [K.EXPOSURE, ExposureVolumeNode], [K.OCCLUSION, OcclusionVolumeNode], [K.SOUND, SoundNode],
        [K.PROBE, LightProbeNode], [K.SKYBOX, SkyboxNode],
        [K.ATMOSPHERE, SkyAtmosphereNode], [K.SKY_LIGHT, SkyLightNode], [K.WIND, WindNode],
        // The optional features' node classes, each in the list of its kind (src/core/features/registry.ts).
        ...featureNodeKinds().map(([cls, bit]) => [bit, cls] as [number, Function]),
    ];
    return { kindTable, kindsByConstructor: new Map<Function, number>() };
}

function kindsOf(ctor: Function): number {
    const { kindTable, kindsByConstructor } = featureCache(kindCache, buildKindCache);
    let mask = kindsByConstructor.get(ctor);
    if (mask !== undefined) return mask;
    mask = 0;
    for (const [bit, cls] of kindTable) if (ctor === cls || ctor.prototype instanceof cls) mask |= bit;
    kindsByConstructor.set(ctor, mask);
    return mask;
}

export class Scene {
    private readonly _resources = new ResourceScope();
    private _root: Node = new Node('root');
    private _nodes: Set<Node>;
    private _cameras: Set<CameraNode> = new Set();
    // The camera a host has claimed for its viewport, or null to let the scan below pick one. Order
    // in `_cameras` is breadth-first, so without a pin whichever camera happens to sit earliest in
    // the tree wins — which is how Studio's viewport camera lost to an application camera loaded ahead of it.
    private _pinnedCamera: CameraNode | null = null;
    // What a script outlines (setHighlight): node ids, so a node that leaves the scene simply stops being drawn.
    private _highlighted: string[] = [];
    private _highlightedHover: string | null = null;
    private _highlightColor: [number, number, number] | null = null;
    private _lights: Set<LightNode>;
    private _models: Set<ModelNode>;
    /** `_models` minus the landscapes' generated chunks (see {@link modelsExceptTerrain}). */
    private _modelsExceptTerrain: Set<ModelNode>;
    private _sprites: Set<SpriteNode>;
    private _landscapes: Set<LandscapeNode>;
    private _instancedModels: Set<InstancedModelNode> = new Set();
    private _pointClouds: Set<PointCloudNode> = new Set();
    private _splatNodes: Set<SplatNode> = new Set();
    private _volumeScanNodes: Set<VolumeScanNode> = new Set();
    private _mapTilesNodes: Set<MapTilesNode> = new Set();
    private _tilemaps: Set<TilemapNode> = new Set();
    private _lodGroups: Set<LodGroupNode> = new Set();
    private _drawDistanceNodes: Set<Node> = new Set();
    private _cameraRigs: Set<CameraRigNode> = new Set();
    // Nodes pinned to a skeleton socket, in traversal order (a follower under a follower comes after it),
    // with the model each one resolved to. Rebuilt with the other derived lists; null owner = unresolved.
    private _socketFollowers: Map<Node, ModelNode | null> = new Map();
    private _characters: Set<CharacterNode> = new Set();
    private _controllers: Set<ControllerNode> = new Set();
    private _navMeshes: Set<NavMeshNode> = new Set();
    private _decals: Set<DecalNode> = new Set();
    private _fluidVolumes: Set<FluidVolumeNode> = new Set();
    private _cloths: Set<ClothNode> = new Set();
    /** Skinned models with cloth parts (AnimatedModel.skinnedCloth), stepped with the cloths. */
    private _skinnedCloths: Set<ModelNode> = new Set();
    /** Callbacks run after everything has moved this frame; see {@link addLateUpdate}. */
    private _lateUpdates: Set<(delta: number, unscaledDelta: number) => void> = new Set();
    private _particleSystems: Set<ParticleSystemNode> = new Set();
    // Sequence players, found by node type (not by the `kindsOf` mask, whose 31 bits are all taken).
    private _sequences: Set<SequenceNode> = new Set();
    /** Reverb zones, kept by `nodeType` (the kind mask is full): see reverbZonesAt. */
    private _reverbZones: Set<ReverbZoneNode> = new Set();
    private _listeners: Set<ListenerNode> = new Set();
    /** Lines, trails and 2D shapes (render/ribbons.ts), and the trails among them. */
    private _ribbons: Set<Node & RibbonDrawable> = new Set();
    private _trails: Set<TrailNode> = new Set();
    private _shapes2D: Set<DrawnShape2DNode> = new Set();
    private _musics: Set<MusicNode> = new Set();
    private _dialogues: Set<DialogueNode> = new Set();
    // The 2D cameras (a CameraNode kind, told apart by node type) and the rooms they confine to, likewise.
    private _cameras2D: Set<Camera2DNode> = new Set();
    private _rooms2D: Set<Room2DNode> = new Set();
    // The shapes that block 2D lights (the 2D frame's shadows), likewise.
    private _lightOccluders2D: Set<LightOccluder2DNode> = new Set();
    // The 2D physics' bodies, colliders and areas, by node type too; and the world that moves them.
    private _bodies2D: Set<CharacterBody2DNode> = new Set();
    private _colliders2D: Set<Body2DNode> = new Set();
    // A 2D scene's Trigger nodes (a 3D scene's are sensors in the 3D physics world).
    private _areas2D: Set<TriggerNode> = new Set();
    private _physics2D: World2D | null = null;
    private _forceFields: Set<ForceFieldNode> = new Set();
    private _waterVolumes: Set<WaterVolumeNode> = new Set();
    private _exposureVolumes: Set<ExposureVolumeNode> = new Set();
    private _giVolumes: Set<GIVolumeNode> = new Set();
    private _volumetricFogs: Set<VolumetricFogNode> = new Set();
    private _occlusionVolumes: Set<OcclusionVolumeNode> = new Set();
    private _sounds: Set<SoundNode> = new Set();
    private _lightProbes: Set<LightProbeNode>;
    private _uiRoots: Set<UIRootNode> = new Set();
    private _uiNodes: Set<UINode> = new Set();
    // Container size for the UI layout pass, in CSS pixels; pushed in via setUIViewport.
    private _uiViewport: { width: number, height: number, dpr: number } = { width: 1920, height: 1080, dpr: 1 };
    // Reused across frames: the audio pass must not allocate a vector per frame.
    private readonly _listenerUp: vec3 = vec3.create();
    // Reused across frames: the UI pass must not allocate a matrix per world-space root per frame.
    private readonly _uiViewProj: mat4 = mat4.create();
    private readonly _index = new SceneIndex();
    private _skybox: SkyboxNode | null;
    private _volumetricClouds: VolumetricCloudsNode | null = null;
    private _skyAtmosphere: SkyAtmosphereNode | null = null;
    private _skyLight: SkyLightNode | null = null;
    private _wind: WindNode | null = null;
    private _weather: WeatherNode | null = null;
    private _weatherVolumes: Set<WeatherNode> = new Set();
    private _environmentMap: Texture | null = null;
    /**
     * Scene-wide indirect fill, in LUX. What every surface receives from nothing in particular.
     *
     * This was `light.ambient`, a per-light property that behaved as though it were not: every shading
     * path added the DIRECTIONAL light's copy to every pixel, whether or not that light could reach it.
     * So it was always scene state, and moving it here is what let the light structs drop it. A scene
     * with a sky light or a light probe wants this near zero; one with neither needs it, or unlit
     * surfaces go to black.
     */
    private _ambientLight: vec3 = vec3.fromValues(DEFAULT_SCENE_AMBIENT_LUX, DEFAULT_SCENE_AMBIENT_LUX,
                                                  DEFAULT_SCENE_AMBIENT_LUX);
    private _dirty: boolean = true;
    // Whether any node has a processMode of its own: without one, the frame runs on `paused` alone.
    private _hasProcessModes = false;
    private _hasStarted: boolean = false;
    // When false, ModelNode animators are NOT driven by scene.update (skinned meshes hold their bind
    // pose). Studio sets it false on editing scenes; default true is normal playback.
    private _animationsEnabled: boolean = true;
    private _soundsEnabled: boolean = true;
    private _physics2DEnabled: boolean = true;
    // When false, Node.spawnOnStart is ignored and every node starts spawned. Studio sets it false on
    // editing scenes: spawnOnStart is a RUNTIME rule, honoured only in Play mode and a published application.
    private _spawnRulesEnabled: boolean = true;
    // Nodes present in the tree but asleep (see Node.despawn). Kept out of _nodes and every type-filtered
    // list, so they reach no consumer; held here only so the removal sweep can still free one.
    private _dormant: Set<Node> = new Set();

    /** @internal Save-system bookkeeping, see {@link SceneSaveState}. */
    public readonly saveState: SceneSaveState = {
        key: null, participants: new Set(), authored: new Map(), memoryIn: null, pendingRestore: new Map(),
    };

    /** The physics system driving this scene (set by PhysicsSystem.set scene). Reachable from a script
     *  as `scene.physics`. */
    public physics?: PhysicsSystem;

    /**
     * Whether particle systems simulate while Studio is AUTHORING this scene (play mode and a
     * published application always simulate). The viewport's "Preview particles" toggle; on by default.
     */
    public particlePreview: boolean = true;

    /**
     * The network this scene runs on: set by NetSync on a host or a peer (docs/design/netsync.md §6.9); null in a
     * single-player application. What `this.net` and `@netcall` read.
     */
    public net: SceneNet | null = null;

    /**
     * How often AI controllers do their expensive parts, in frames: `perceiveEvery` (senses: a raycast per
     * candidate) and `probeEvery` (obstacle whiskers: a raycast each). 1 — every frame — by default. A NetSync
     * host with many agents spreads them out (each agent on its own frame of the cycle, with the time since it
     * last ran), docs/design/netsync.md §7.
     */
    public aiDetail: {
        perceiveEvery: number; probeEvery: number; pathsPerFrame?: number;
        /** Agents farther than this (m) from the active camera perceive and probe `farFactor` times less often. 0: off. */
        farDistance?: number; farFactor?: number;
    } = { perceiveEvery: 1, probeEvery: 1 };

    /** Path searches left this frame (see `aiDetail.pathsPerFrame`). */
    private _pathsLeft = Infinity;

    /**
     * @internal Whether a controller may search for a new path this frame. With `aiDetail.pathsPerFrame` set (a
     * NetSync host), searches are rationed: one that is refused keeps following its current path and asks again
     * next frame. A search over a large navmesh costs milliseconds; fifty agents re-planning on the same frame
     * cost a frame.
     */
    public takePathSearch(): boolean {
        if (this._pathsLeft <= 0) return false;
        this._pathsLeft--;
        this._pathsTaken++;
        return true;
    }

    /** Path searches made this frame through {@link takePathSearch} (controllers' replans, and scripts that ask). */
    public get pathSearchesThisFrame(): number { return this._pathsTaken; }
    private _pathsTaken = 0;

    /**
     * The rain and snow falling from this scene's weather volumes (WeatherNode `precipitation`): one
     * particle system per kind round the camera, outside the tree. See PrecipitationRig (feature `weather`); in a
     * application built without weather, a stand-in where nothing falls (scenePrecipitation.ts).
     */
    public readonly precipitation: ScenePrecipitation =
        featureFactory('precipitation')?.(this) ?? createNullPrecipitation();

    /**
     * The spray this scene's flowing water throws (water/spray/waterSprayRig.ts): droplets, mist and foam off its
     * rapids, falls and what stands in it; or, in an application built without water, a stand-in that throws none.
     */
    public readonly waterSpray: SceneWaterSpray =
        featureFactory<(scene: Scene) => SceneWaterSpray>('waterSpray')?.(this) ?? createNullWaterSpray();

    /**
     * The navigation system serving this scene (set by `CleoEngine.setScene`). Reachable from a script
     * as `scene.ai`.
     *
     * Optional, and every reader must treat it so: like `physics`, it is genuinely undefined on any
     * scene never handed to `setScene` — which is every template and preview-tab scene Studio
     * builds.
     */
    public ai?: AISystem;

    // TODO: Move this to a LightManager class
    private _numPointLights: number;
    private _numSpotlights: number;
    private _numAreaLights = 0;

    // Backs this.wait/after/every. Ticked once per Scene.update and gated like node.update, so timers
    // pause with the application; cancelled per-node on despawn.
    private readonly _scheduler = new SceneScheduler();
    /** Nodes with `@onHold` / `@onTap` methods that are awake: polled for input every frame (see runTimedInput). */
    public readonly inputRouted: Set<Node> = new Set();

    constructor() {
        this._root.scene = this;
        this._nodes = new Set();
        this._lights = new Set();
        this._models = new Set();
        this._modelsExceptTerrain = new Set();
        this._sprites = new Set();
        this._landscapes = new Set();
        this._tilemaps = new Set();
        this._lightProbes = new Set();
        this._skybox = null;
        this._volumetricClouds = null;
        this._skyAtmosphere = null;
        this._skyLight = null;
        this._wind = null;
        this._weather = null;
        this._weatherVolumes = new Set();

        // TODO: Move this to a LightManager class
        this._numPointLights = 0;
        this._numSpotlights = 0;

        // Only STRUCTURAL changes alter which nodes exist, so only they force a re-traversal; property
        // edits share this event and must not. A payload-less emit is treated as structural.
        // Held in a field, not written inline: the bus is process-global and the closure captures `this`,
        // so without a handle to unsubscribe, every scene ever built stays resident forever. See dispose().
        CleoEngine.eventEmitter.on('SCENE_CHANGED', this._onSceneChanged);
        this._resources.own(() => this.waterSpray.dispose());
        this._resources.own(() => this.precipitation.dispose());
        this._resources.own(() => CleoEngine.eventEmitter.off('SCENE_CHANGED', this._onSceneChanged));
    }

    /** Bound once so {@link dispose} can unsubscribe it — `off` matches by identity. */
    private readonly _onSceneChanged = (e: SceneChange): void => {
        // The bus is process-global: another scene's change (another editor tab, a thumbnail scene, the play
        // scene) says nothing about this one's lists. An event that names no scene (Studio's own) still counts.
        if (e && e.scene !== undefined && e.scene !== this) return;
        if (!e || e.kind === 'structure' || e.kind === 'visibility' || e.kind === 'name') this._onChange();
    };

    public start(): void {
        if (this._hasStarted) return;
        Logger.info('Scene starting');

        // BEFORE the walk: a script's onStart may spawn another node, and Node.spawn runs the woken node's
        // onStart only once the scene is started. Also makes the early return above cover re-entry.
        this._hasStarted = true;

        // Every dormant node must be settled BEFORE any onStart runs, so tree order stops mattering.
        // Idempotent: Scene.parse has usually done it, but a scene built in code never went through parse.
        this._root.applySpawnRules();

        // The players, before any handler: the root has not started, so each copy attaches quietly and joins the
        // passes below like a placed node (and every script's @find sees it). Not while the scene is edited.
        spawnScenePlayers(this);

        // Three separate passes over the finished tree, in the order a script sees them, so a node's
        // onConstruct can spawn a node declared anywhere and still have it get its own onSpawn/onStart:
        //   onConstruct — EVERY node, dormant included (the only handler a dormant node gets)
        //   onRestore   — the nodes a save or the scene's memory restored, dormant included
        //   onSpawn     — the awake ones
        //   onStart     — the awake ones (Node.start)
        this._root.runConstructHandlers();
        this._runRestoreHandlers();
        this._root.runSpawnHandlers();
        this._root.start();

        // A running scene builds its navmeshes now, while a load is expected, instead of on the frame the
        // first agent asks for a path (see AISystem.prewarm). Never while authoring: Studio's own
        // scene starts too, and nothing paths there.
        if (!CleoEngine.authoringMode) this.ai?.prewarm();
    }

    /** onRestore for every node the save system restored as this scene was built, then forget them. */
    private _runRestoreHandlers(): void {
        const pending = this.saveState.pendingRestore;
        if (pending.size === 0) return;
        for (const [node, data] of [...pending]) {
            if (node.scene !== this) continue;
            try { node.onRestore(data); }
            catch (e) { logScriptError(`Error in onRestore for node ${node.name}`, e, 'Runtime'); }
        }
        pending.clear();
    }

    public stop(): void {
        this._hasStarted = false;
        Logger.info('Scene stopped');
    }

    /**
     * Release everything this scene owns, for a scene being thrown away for good — the play scene behind
     * a Stop, or the one a runtime `App.loadScene` replaced.
     *
     * Call it ONLY on a scene the caller is discarding: it frees GPU meshes and physics bodies, so
     * running it on Studio's own scene would gut the viewport. Nothing else does this work — the
     * `markForRemoval` path that reaches `Terrain.dispose` is per NODE, and a dropped scene never takes
     * it — so without this call every play session leaks its heightfield body, its foliage collider pool,
     * its chunk meshes, its splat texture and every model mesh in the tree. Safe to call twice.
     *
     * Last, it cuts the scene's node graph apart (see {@link _severNodeGraph}): whatever still holds one of
     * its nodes afterwards keeps that node, not the scene.
     */
    public dispose(): void {
        if (this._resources.signal.aborted) return;
        this._resources.close();
        this.stop();
        // Nodes, held by the save index: a disposed scene must not keep its tree through them.
        this.saveState.participants.clear();
        this.saveState.pendingRestore.clear();
        this.saveState.authored.clear();
        this.saveState.memoryIn = null;
        this._severNodeGraph();
    }

    /**
     * Cut a disposed scene apart: every node loses its parent, its children and its scene, and the scene's own
     * lists are emptied. Anything that outlives the scene and still holds one node — a script callback that was
     * never removed (every closure a node script makes holds that script's node), a leftover listener, a cache —
     * then keeps that node and its own data, not its parent, its siblings, this Scene and every mesh in the tree.
     *
     * Silent on purpose: plain setters, never removeChild/removeNode, which would run onDespawn handlers and emit
     * a SCENE_CHANGED per node to listeners that only know the scene being played now. `root` stays, childless,
     * for whatever still reads `scene.root` of a scene it held on to. Running it again finds nothing to cut.
     */
    private _severNodeGraph(): void {
        // As parse does: a fade still running would never finish, and Node's count of fading nodes with it.
        for (const node of Array.from(this._fadingNodes)) node.cancelFade();
        this._fadingNodes.clear();

        this._disposeTree(this._root);

        this._scheduler.clear();
        this._lateUpdates.clear();
        this.foliageInteractors.clear();
        this._pinnedCamera = null;
        this._physics2D = null;
        this._dirty = true;
        this._breadthFirstTraversal();
    }

    /** Includes dormant nodes and provisional trees that never entered the scene indexes. */
    private _disposeTree(root: Node): void {
        const all: Node[] = [];
        const queue: Node[] = [root];
        for (let head = 0; head < queue.length; head++) {
            const node = queue[head];
            all.push(node);
            for (const child of node.children) queue.push(child);
        }
        // Before the cut: a script's listeners (decorated, `this.listen`, `addEventListener`) hold their node, and the
        // event channels outlive every scene.
        for (const node of all) {
            releaseNodeEvents(node);
            // Plain fallback nodes retain the omitted feature’s type name, without its resources.
            if (node.constructor === Node) continue;
            try {
                // What a Data Binding loaded into it was the scene's alone: a sample or an image read from an address.
                if (isBoundAssetTarget(node)) node.clearBoundAsset();
                if (node instanceof SoundNode) node.stop();
                switch (node.nodeType) {
                    case 'music': (node as MusicNode).dispose(); break;
                    case 'dialogue': (node as DialogueNode).stop(false); break;
                    case 'landscape': (node as LandscapeNode).terrain.dispose(); break;
                    case 'tilemap': (node as TilemapNode).tilemap.dispose(); break;
                    case 'instancedModel':
                        (node as InstancedModelNode).disposeColliders();
                        (node as InstancedModelNode).disposeLayer();
                        break;
                    case 'pointCloud': case 'splats':
                        (node as PointCloudNode | SplatNode).stream.dispose();
                        break;
                    case 'volumeScan': (node as VolumeScanNode).releaseStreams(); break;
                    case 'mapTiles': (node as MapTilesNode).releaseStreams(); break;
                }
            } catch (error) { Logger.error(error); }
        }
        // Only scene-owned meshes. Shared textures and payloads remain with their caches.
        for (const node of all) {
            if (node instanceof ModelNode) {
                try { node.dispose(); } catch (error) { Logger.error(error); }
            }
        }
        // And what is still queued about them (NODE_DIRTY, an animator's StateEnter, a deferred dispatch): a queue
        // must neither keep this scene's nodes alive nor tell the next scene about them.
        discardQueuedFor(new Set(all));
        root.scene = null; // recurses through the whole tree, emitting nothing
        for (const node of all) {
            node.parent = null;
            node.children.length = 0;
        }
    }

    /** When false, skinned-model animators are not driven by scene.update (they hold bind pose). */
    public get animationsEnabled(): boolean { return this._animationsEnabled; }
    public set animationsEnabled(value: boolean) { this._animationsEnabled = value; }

    /**
     * When false, `SoundNode.play` is a no-op and the audio pass does not run. The twin of
     * {@link animationsEnabled}, and set false on Studio's authoring scene for the same reason:
     * that scene is started AND unpaused so the free-fly camera works, so without this every emitter
     * in the level would sound the moment a project is opened.
     */
    public get soundsEnabled(): boolean { return this._soundsEnabled; }
    public set soundsEnabled(value: boolean) {
        this._soundsEnabled = value;
        if (!value) for (const sound of this.sounds) sound.stop();
    }

    /**
     * When false, the 2D physics never moves this scene's bodies. A third of the same set: Studio's authoring scenes
     * turn it off, so a frame run while the editor's own switches change (a Play stopping, a project opening) cannot
     * drop a 2D character a little off where it was placed, to be saved there.
     */
    public get physics2DEnabled(): boolean { return this._physics2DEnabled; }
    public set physics2DEnabled(value: boolean) { this._physics2DEnabled = value; }

    /**
     * When false, `Node.spawnOnStart` is ignored and every node starts spawned — set false on editing
     * scenes. True (the default) for Play mode and published applications.
     */
    public get spawnRulesEnabled(): boolean { return this._spawnRulesEnabled; }
    public set spawnRulesEnabled(value: boolean) { this._spawnRulesEnabled = value; }

    /** Whether {@link start} has run. Read by Node.spawn to decide if a freshly woken node should start. */
    public get hasStarted(): boolean { return this._hasStarted; }

    public addNode(node: Node): void {
        node.scene = this;
        this._root.addChild(node);
    }

    public addNodes(...nodes: Node[]): void {
        for (const node of nodes)
            this.addNode(node);
    }

    public removeNode(node: Node): void {
        // Must be the node's actual parent: removeChild splices at indexOf(node), and indexOf === -1 for a
        // non-child makes splice(-1, 1) delete an unrelated last child.
        (node.parent ?? this._root).removeChild(node);
    }

    /**
     * The `remove()` sweep: detach, and — in a running application — free the GPU buffers of every model in the
     * subtree. A removed node is gone for good there (an effect that ran out, a corpse, a projectile), and
     * every instantiate builds fresh buffers, so nothing else can be drawing them. Without this each one
     * stayed allocated for the rest of the session: every respawned enemy left its whole skinned mesh
     * behind. Not in authoring, where removing goes through undo and the node may come back.
     */
    private _removeForGood(node: Node): void {
        this.removeNode(node);
        if (!CleoEngine.authoringMode) {
            disposeModelSubtree(node);
            // An Instanced Model's prototype meshes and instance buffers (its colliders go with the next physics step).
            const free = (n: Node): void => {
                if (n.nodeType === 'instancedModel') (n as InstancedModelNode).disposeLayer();
                for (const child of n.children) free(child);
            };
            free(node);
        }
    }

    /**
     * Create a brand-new node subtree from a template asset, live, and add it to the scene.
     *
     * The copy is complete — children, materials, colliders and scripts, with fresh ids throughout, so
     * nothing is shared with the template or other instances. It spawns immediately (`onSpawn` then
     * `onStart` fire before this returns) regardless of the template's `spawnOnStart`.
     *
     *   const bullet = this.scene.instantiate('Bullet', { position: this.worldPosition });
     *   bullet.body.velocity.set(...);
     *
     * @param nameOrId Template name (what you called it in Studio) or its id.
     * @param options  Parent/name/transform overrides for the new root.
     * @param prepare  The engine's own: a last edit to the copy's JSON before it is parsed (the save system's restore).
     * @returns The new node, or `null` if there is no such template — which is also logged.
     */
    public instantiate(nameOrId: string, options: InstantiateOptions = {}, prepare?: (json: any) => void): Node | null {
        const template = getTemplate(nameOrId);
        if (!template) {
            Logger.error(`instantiate: no template "${nameOrId}". Available: ${templateNames().map(n => `'${n}'`).join(', ') || 'none'}`, 'Scene');
            return null;
        }

        // Deep copy first: the registry entry is the shared master, and regenerateNodeIds and the parse
        // below both mutate what they are handed. Not via JSON — geometry is typed arrays, see cloneNodeJson.
        const json = cloneNodeJson(template.node);
        // Ids are handed out root first, so a requested one goes to the root alone.
        let rootId = options.id;
        if (rootId !== undefined && (typeof rootId !== 'string' || !rootId || this.getNodeById(rootId))) {
            Logger.warn(`instantiate: id "${rootId}" is already in use; '${template.name}' gets a fresh one.`, 'Scene');
            rootId = undefined;
        }
        const idFrom = options.idFrom;
        regenerateNodeIds(json, new Map(), (oldId) => {
            if (rootId === undefined) return idFrom ? idFrom(oldId) : uuidv4();
            const id = rootId;
            rootId = undefined;
            return id;
        });

        if (options.name !== undefined) json.name = options.name;
        if (options.position) json.position = [...options.position];
        if (options.rotation) json.rotation = [...options.rotation];
        if (options.scale) json.scale = [...options.scale];
        // An explicit instantiate always spawns, even from a template flagged dormant.
        json.spawnOnStart = true;
        prepare?.(json);

        const parent = options.parent ?? this._root;
        parseNodeJson(parent, json);

        // Found under its parent, not through getNodeById: that lookup forces the full-tree rebuild the
        // structural change just scheduled, once per spawn — a hit spawning four effects rebuilt every
        // node list four times. Left alone, the rebuild runs once, when the next frame reads the lists.
        const made = parent.children.find(c => c.id === json.id) ?? this.getNodeById(json.id) ?? null;
        // What a save records a Saved copy by, to make it again after a load.
        if (made) made._saveInfo().instanceOf = template.id;
        return made;
    }

    public removeNodesByName(name: string): void {
        const nodesToRemove = this.getNodesByName(name);
        if (nodesToRemove.length > 0) {
            for (const node of nodesToRemove)
                this.removeNode(node);
        }
    }

    public removeNodeById(id: string): void {
        const nodeToRemove = this.getNodeById(id);
        if (nodeToRemove)
            this.removeNode(nodeToRemove);
    }

    /**
     * Seconds a {@link Node.remove} / {@link Node.despawn} takes to dissolve during play (see
     * `Node.remove`). 0 makes every despawn immediate. Serialized with the scene.
     */
    public despawnFadeSeconds: number = DEFAULT_DESPAWN_FADE_SECONDS;
    /**
     * What the scene IS: a 2D scene (tilemaps, sprites, an orthographic camera) draws through the renderer's
     * flat 2D frame instead of the deferred 3D one. Studio keeps it in step with the scene's authored
     * dimension; the published player reads it from the scene JSON. Serialized only when '2D', so a 3D
     * scene's JSON is unchanged and anything saved before the field existed reads as 3D.
     */
    public dimension: SceneDimension = '3D';
    private readonly _fadingNodes = new Set<Node>();

    /** @internal Node bookkeeping for a dissolve in progress. */
    public registerFading(node: Node): void { this._fadingNodes.add(node); }
    /** @internal */
    public unregisterFading(node: Node): void { this._fadingNodes.delete(node); }

    /**
     * One frame. `delta` is APPLICATION time (the engine's time scale applied: what scripts, timers, animators and
     * physics see); `unscaledDelta` the frame's real delta, which camera rigs step by so their damping and
     * shake stay responsive through a hit-stop or slow motion.
     */
    public update(delta: number, time: number, paused: boolean, unscaledDelta: number = delta): void {
        try {
            const frameStart = performance.now();
            resetSceneStats();
            // Reset before the control pass, which is where path queries are issued.
            resetAIStats();

            const transformStart = performance.now();
            this._root.updateTransforms();
            sceneStats.transformMs = performance.now() - transformStart;

            // What runs this frame (Node.processMode). With no node holding a mode of its own, that is everything
            // while the application plays and nothing while it is paused, as it always was; otherwise each node's mode
            // decides, read once per node per frame.
            const started = this._hasStarted;
            // The node lists brought up to date first (the loop below would anyway): they say whether any mode is set.
            if (this._dirty) this._breadthFirstTraversal();
            const modes = started && this._hasProcessModes ? new Map<Node, boolean>() : null;
            const runs = (node: Node): boolean => {
                if (!modes) return started && !paused;
                let run = modes.get(node);
                if (run === undefined) {
                    const mode = node.effectiveProcessMode;
                    run = mode === 'always' || (mode === 'pausable' ? !paused : mode === 'whenPaused' ? paused : false);
                    modes.set(node, run);
                }
                return run;
            };
            // Whether anything may run at all this frame: everything while playing, the nodes with a mode while paused.
            const live = started && (!paused || !!modes);

            if (live) {
                const timerStart = performance.now();
                this._scheduler.update(delta, modes ? runs : null);
                // Copied: a finished dissolve despawns its node, which unregisters it mid-iteration.
                if (!paused && this._fadingNodes.size > 0)
                    for (const node of Array.from(this._fadingNodes)) node.advanceFade(delta);
                sceneStats.timerMs = performance.now() - timerStart;
            }

            // THE PERCEPTION PASS. Runs before the control pass so every brain reads THIS frame's
            // senses, for the same reason the control pass runs before the node loop.
            //
            // Gated on authoring as well as on paused, which the control pass is not: an editing scene
            // is started AND unpaused (the free-fly camera needs both), so `think` already runs while
            // you are laying out a level. Perception costs a raycast per candidate in the cone, and
            // paying that on every frame of every open tab -- for senses nothing is reading while
            // nothing moves -- is the one part of this that would be felt.
            if (live && !CleoEngine.authoringMode) {
                const perceptionStart = performance.now();
                for (const controller of this.controllers) {
                    if (!runs(controller)) continue;
                    try { controller.perceive(delta); }
                    catch (error) { logScriptError(`Error in perceive for controller ${controller.name}`, error, 'Script'); }
                }
                sceneStats.scriptMs += performance.now() - perceptionStart;
            }

            // THE CONTROL PASS. Every driver writes its character's intent BEFORE the node loop, so a character
            // reads a complete intent no matter where its controller sits in the tree. In `onUpdate` a
            // controller authored after its character would write one frame late — the breadth-first mirror of
            // the bug `CameraRigNode.lateUpdate` exists to avoid.
            //
            // It also means the aim rig is steered before the character reads it, so a strafe matches
            // THIS frame's camera rather than the previous frame's.
            if (live) {
                const controlStart = performance.now();
                this._pathsLeft = this.aiDetail.pathsPerFrame ?? Infinity;
                this._pathsTaken = 0;
                for (const controller of this.controllers) {
                    if (!runs(controller)) continue;
                    // Guarded per controller, like dispatchActions: one bad brain must not take the frame.
                    try { controller.think(delta); }
                    catch (error) { logScriptError(`Error in think for controller ${controller.name}`, error, 'Script'); }
                }
                sceneStats.scriptMs += performance.now() - controlStart;
            }

            // THE SEQUENCE PASS. Cinematics write their cameras, properties and script fields BEFORE the node
            // loop: an animator samples inside its model's update and a script's onUpdate reads what the
            // sequence set, so either would be a frame late if this ran after. Each player refreshes the
            // world matrices it wrote, so a camera moved here renders this frame.
            if (this._sequences.size > 0 || this._dirty) {
                const sequences = this.sequences;
                if (sequences.size > 0) {
                    const editing = CleoEngine.authoringMode;
                    authoring.derived++;
                    try {
                        for (const sequence of sequences) {
                            // A sequence plays by its process mode as any node does: one under a pause menu set to
                            // Always (its intro, a looping background) keeps playing while the application is paused.
                            let running = this._hasStarted && !paused;
                            if (this._hasStarted && this._hasProcessModes) {
                                const mode = sequence.effectiveProcessMode;
                                running = mode === 'always' || (mode === 'pausable' ? !paused : mode === 'whenPaused' ? paused : false);
                            }
                            try { sequence.advanceSequence(delta, unscaledDelta, running, editing); }
                            catch (error) { logScriptError(`Error in sequence ${sequence.name}`, error, 'Script'); }
                        }
                    } finally {
                        authoring.derived--;
                    }
                }
            }

            const loopStart = performance.now();
            // Must read the GETTER: this loop owns the removal sweep and every onUpdate, so running it
            // against a stale set would skip a just-added node. Light indices are a function of the node
            // set alone, so one pass over the lights answers for the whole frame.
            let assignedLightIndices = false;
            // Actions that changed phase this frame, delivered to every node that overrides onAction
            // immediately BEFORE that node's onUpdate, so a handler and the same frame's poll agree.
            // Empty on almost every frame, so the cost is one length check per node loop.
            const actions = live ? InputSystem.instance.changedThisFrame : EMPTY_ACTIONS;
            // Everything the loop writes is the scene ticking, not an author's edit (see authoring.derived):
            // a script turning a windmill's sails in Studio marked the scene unsaved every frame.
            authoring.derived++;
            try {
            // `@onHold` / `@onTap`: before the nodes update, so they see the frame's presses; only while playing.
            if (live && this.inputRouted.size > 0)
                for (const node of [...this.inputRouted]) if (runs(node)) runTimedInput(node, actions, delta);
            for (const node of this.nodes) {
                if (!assignedLightIndices && node instanceof LightNode) {
                    this._asignLightIndices();
                    assignedLightIndices = true;
                }

                if (node.markForRemoval) {
                    this._removeForGood(node);
                    continue;
                }

                if (live && runs(node)) {
                    if (actions.length > 0) dispatchActions(node, actions);
                    node.update(delta, time);
                }
            }
            // Dormant nodes are not in _nodes, so the sweep above never sees one — but `despawn()` then
            // `remove()` is ordinary, and the node would otherwise stay in the tree forever.
            for (const node of this._dormant)
                if (node.markForRemoval) this._removeForGood(node);
            } finally {
                authoring.derived--;
            }

            sceneStats.nodeLoopMs = performance.now() - loopStart;

            // THE EVENT FLUSH. What this frame posted for later (`Events.post`, `@eventDispatch` deferred) is
            // delivered here: after physics hooks, timers, brains, scripts and animators have all run, before the
            // 2D physics, the cameras and the late updates read the state. Held while paused, as timers are.
            if (this._hasStarted && !paused) {
                authoring.derived++;
                try { flushChannels(true); }
                finally { authoring.derived--; }
            }

            // THE 2D PHYSICS PASS. After every script has said what its body wants (a jump, a steer), before
            // the cameras follow: 2D colliders with mass fall, 2D character bodies move through the tilemaps
            // and 2D colliders, and 2D triggers report who came and went. Only while the application plays.
            // An application built without the 2D physics feature has no world to step (`physics2D` is null).
            // Shapes alone need no physics step: nothing they collide with is there to move.
            const world2D = (this._bodies2D.size > 0 || this._areas2D.size > 0 || this._colliders2D.size > 0)
                && this._hasStarted && !paused && !CleoEngine.authoringMode && this._physics2DEnabled ? this.physics2D : null;
            if (world2D) {
                const physicsStart = performance.now();
                authoring.derived++;
                try { world2D.step(delta, this); }
                catch (error) { logScriptError(`Error in the 2D physics`, error, 'Scene'); }
                finally { authoring.derived--; }
                sceneStats.physics2DMs = performance.now() - physicsStart;
            }

            // Camera rigs must run LAST, after every onUpdate: a follow target sorting later in the
            // traversal would not have moved yet, and the rig would trail it by a frame. The extra
            // full-tree transform pass is what makes the targets' world positions current.
            //
            // Socket followers share that pass and run BEFORE the rigs: a camera that follows a held
            // item must see the item where the hand put it this frame. A trail reads where it is after them all.
            const rigs = this.cameraRigs;
            const followers = this._socketFollowers;
            const cloths = this._cloths;
            const skinnedCloths = this._skinnedCloths;
            const cameras2D = this._cameras2D;
            const trails = live && this._trails.size > 0;
            if (rigs.size > 0 || followers.size > 0 || cloths.size > 0 || skinnedCloths.size > 0 || cameras2D.size > 0 || trails) {
                // Counted as transform cost, not rig cost: it is a second full-tree pass.
                const rigTransformStart = performance.now();
                this._root.updateTransforms();
                sceneStats.transformMs += performance.now() - rigTransformStart;

                if (followers.size > 0) this._followSockets();
            }
            // Cloth after the sockets, so a cape's held edge reads this frame's pose (and a banner its
            // pole's). It simulates only while the scene plays; authoring shows the rest shape.
            if (cloths.size > 0 || skinnedCloths.size > 0) {
                const clothStart = performance.now();
                const playing = this._hasStarted && !paused && !CleoEngine.authoringMode;
                authoring.derived++;
                try {
                    for (const cloth of cloths) cloth.lateStep(delta, playing);
                    for (const model of skinnedCloths) model.stepSkinnedCloth(delta, playing);
                } finally {
                    authoring.derived--;
                }
                sceneStats.clothMs = performance.now() - clothStart;
            }
            if (rigs.size > 0) {

                // Not gated on _hasStarted/!paused: an editing scene is started AND unpaused (the free-fly
                // viewport camera needs both), so AUTHORING is what "not playing" means here. It previews
                // the rig's resting pose instantly, with no damping, collision or shake.
                const rigStart = performance.now();
                const authoring = CleoEngine.authoringMode;
                const snap = authoring || !this._hasStarted || paused;
                // A rig writes its own transform and its camera child's every frame. Those are DERIVED, so
                // they must not reach Studio as authoring changes. Safe to suppress around the whole
                // pass because it is synchronous: no real edit can interleave and be swallowed.
                CleoEngine.authoringMode = false;
                try {
                    for (const rig of rigs) rig.lateUpdate(unscaledDelta, snap);
                } finally {
                    CleoEngine.authoringMode = authoring;
                }
                sceneStats.rigMs = performance.now() - rigStart;
            }
            // The 2D cameras, beside the rigs and for the same reason: every target has moved and the
            // transform pass above made its world position current. They move only while the application plays.
            if (cameras2D.size > 0) {
                const playing = this._hasStarted && !paused && !CleoEngine.authoringMode;
                authoring.derived++;
                try {
                    for (const cam of cameras2D) {
                        try {
                            if (CleoEngine.authoringMode) cam.settleZoom(this);
                            else cam.lateUpdate(delta, unscaledDelta, playing, this);
                        }
                        catch (error) { logScriptError(`Error in 2D camera ${cam.name}`, error, 'Scene'); }
                    }
                } finally {
                    authoring.derived--;
                }
            }

            // Last: everything has moved — scripts, animators, socket followers, cloth, camera rigs — so a
            // late callback reads the poses that are about to be drawn.
            if (this._lateUpdates.size > 0) {
                authoring.derived++;
                try {
                    for (const fn of this._lateUpdates) {
                        try { fn(delta, unscaledDelta); }
                        catch (e) { logScriptError(`Error in a late update`, e, 'Runtime'); }
                    }
                } finally {
                    authoring.derived--;
                }
            }

            // The trails, from where everything now is: what carries them has moved, sockets and rigs included.
            if (trails) {
                authoring.derived++;
                try { for (const trail of this._trails) if (runs(trail)) trail.advanceTrail(delta); }
                finally { authoring.derived--; }
            }

            // The rain and snow, once the camera has moved for good: they fall round where it looks from.
            if (this._hasStarted && !paused) {
                authoring.derived++;
                try { this.precipitation.update(delta, time); }
                catch (e) { logScriptError(`Error in the precipitation`, e, 'Runtime'); }
                finally { authoring.derived--; }
                // The water's spray, from where the camera now is.
                authoring.derived++;
                try { this.waterSpray.update(delta, time); }
                catch (e) { logScriptError(`Error in the water's spray`, e, 'Runtime'); }
                finally { authoring.derived--; }
            }

            this._updateAudio(this._hasStarted && paused && !CleoEngine.authoringMode);

            this._solveUI();
            // UI's screens and focus, on this frame's layout: the menu being navigated hears the UI map, paused or
            // not. Also with no UI left: a scene loaded from inside a menu gets back what the menu took (the screens').
            if (this._hasStarted && !CleoEngine.authoringMode) this._stepUIFrame(unscaledDelta);

            // The engine channel's deferred events (NODE_DIRTY): every frame, in Studio and while paused, once
            // everything has moved and before the frame is drawn.
            flushChannels(false);

            sceneStats.nodes = this._nodes.size;
            sceneStats.frameMs = performance.now() - frameStart;
        } catch (e) {
            Logger.error(e);
        }
    }

    /**
     * Run `fn` once per frame AFTER every script, animator, socket follower, cloth and camera rig has moved
     * what it moves: the place to read final world poses, e.g. an overlay drawn over held weapons, which
     * would trail them by a frame if it placed itself in its own onUpdate. Runs whether or not the scene is
     * playing — and while paused, which makes it the place a pause menu listens for the key that closes it.
     * Writes made in it count as derived, never as edits. `delta` is application time (time scale applied),
     * `unscaledDelta` the frame's real delta. Returns the remover.
     */
    public addLateUpdate(fn: (delta: number, unscaledDelta: number) => void): () => void {
        this._lateUpdates.add(fn);
        return () => { this._lateUpdates.delete(fn); };
    }

    /**
     * Move every socket follower onto its socket. The writes are DERIVED from animation, so — like the
     * camera rigs' — they must not reach Studio as authoring changes.
     */
    private _followSockets(): void {
        const authoring = CleoEngine.authoringMode;
        CleoEngine.authoringMode = false;
        try {
            for (const [node, cached] of this._socketFollowers) {
                const attachment = node.socketAttachment;
                if (!attachment) continue;
                let owner = cached;
                // Resolved lazily and cached until the node lists rebuild: the owner search walks the tree.
                if (!owner || !owner.scene) {
                    owner = resolveSocketOwner(node, attachment, id => this.getNodeById(id) ?? null);
                    this._socketFollowers.set(node, owner);
                }
                if (owner) followSocket(node, owner);
            }
        } finally {
            CleoEngine.authoringMode = authoring;
        }
    }

    /** Nodes currently pinned to a socket. */
    public get socketFollowers(): Node[] {
        if (this._dirty)
            this._breadthFirstTraversal();
        return Array.from(this._socketFollowers.keys());
    }

    /** Rebuild the derived node lists on next access — for a property change that moves a node between them. */
    public invalidateNodeLists(): void {
        this._dirty = true;
    }

    /**
     * Place the listener and every spatial emitter for this frame.
     *
     * Runs AFTER the camera-rig pass for the same reason `_solveUI` does: a rig writes its camera's
     * transform there, so a listener read before it would trail the camera by a frame. Emitters are
     * pushed in the same pass so both ends of every spatial relationship are sampled at one instant —
     * split across two passes, a fast pan smears the stereo image.
     */
    private _updateAudio(appPaused: boolean): void {
        // The listener first: the reverb zones, the environment and occlusion are all worked out from where it is.
        // The camera looks down its own +Z (see CameraNode.update, which aims `eye` that way), and its up axis is the
        // Y column of its world orientation.
        // A Listener node stands in for it: its place, and its own facing or the camera's.
        const camera = this.activeCamera;
        const ears = this.audioListener;
        const at = ears ?? camera;
        if (this._soundsEnabled && at) {
            const facing = ears?.facing === 'camera' && camera ? camera : at;
            const up = vec3.transformQuat(this._listenerUp, UP_AXIS, facing.worldQuaternion);
            AudioManager.Instance.setListener(at.worldPosition, facing.worldForward, up);
        }
        // Always, sound nodes or not, and in Studio's authoring scene too (a sample previewed there still ducks music):
        // the mixer, the environment, music and dialogue have work of their own every frame.
        AudioManager.Instance.frame(appPaused && this._soundsEnabled, this);
        if (!this._soundsEnabled) return;
        // Music keeps its own clock: its sections, beats and events, sound nodes or not.
        for (const music of this.musics) music.frame(appPaused);
        for (const dialogue of this.dialogues) dialogue.frame(appPaused);
        const sounds = this.sounds;
        if (sounds.size === 0) return;

        for (const sound of sounds) {
            sound.syncSpatial();
            if (sound.bounded) sound.syncArea();
        }
        this._spatialBudget(sounds);
        this._occlusionPass(sounds, this.physics);
    }

    private readonly _spatialScratch: { node: SoundNode; voice: number; distance: number }[] = [];

    /**
     * HRTF panning for the nearest spatial voices only (`spatial.maxHrtfVoices`); the rest pan with equal power, which
     * costs far less and is hard to tell apart for a sound in the distance.
     */
    private _spatialBudget(sounds: Set<SoundNode>): void {
        const budget = AudioManager.Instance.settings.spatial.maxHrtfVoices;
        const all = this._spatialScratch;
        all.length = 0;
        for (const sound of sounds) sound.spatialVoices(all);
        if (all.length > budget) all.sort((a, b) => a.distance - b.distance);
        for (let i = 0; i < all.length; i++) all[i].node.setVoiceHrtf(all[i].voice, i < budget);
        all.length = 0;
    }

    /**
     * Test the occluding emitters this frame's ray budget allows (`spatial.occlusionRaysPerFrame`, occlusion.ts): a ray
     * from the listener to each, through what stands still (moving bodies, the emitter's own prop and characters do
     * not block), on the layers it names.
     */
    private _occlusionPass(sounds: Set<SoundNode>, physics?: RaycastQuery): void {
        if (!physics) return;
        let any = false;
        for (const sound of sounds) if (sound.wantsOcclusionTest) { any = true; break; }
        if (!any) return;
        const candidates: OcclusionCandidate[] = [];
        const byId = new Map<string, SoundNode>();
        for (const sound of sounds) {
            if (!sound.wantsOcclusionTest) continue;
            const distance = sound.listenerDistance;
            candidates.push({ id: sound.id, distance, audible: distance <= sound.maxDistance, lastTest: sound.occlusionTestedAt });
            byId.set(sound.id, sound);
        }
        const now = audioNow();
        const listener = AudioManager.Instance.listenerPosition as vec3;
        for (const id of pickOcclusionTests(candidates, now, AudioManager.Instance.settings.spatial.occlusionRaysPerFrame)) {
            const emitter = byId.get(id)!;
            const hit = physics.raycast(listener, emitter.worldPosition, {
                layerMask: emitter.occlusionLayers,
                groundOnly: true,
                reject: owner => {
                    if (!owner) return false;
                    for (let n: Node | null = emitter; n; n = n.parent) if (n === owner) return true;
                    for (let n: Node | null = owner; n; n = n.parent) if (n.nodeType === 'character' || n.nodeType === 'vehicle') return true;
                    return false;
                },
            });
            emitter.setOccluded(!!hit, now);
        }
    }

    /**
     * Resolve every UI root's subtree into screen rects. Must run LAST in the update:
     *  - after onUpdate, so a script writing `bar.value = hp / maxHp` lands the same frame;
     *  - after the rig pass, because a world-space root projects through the active camera, whose
     *    transform a rig writes in that pass.
     *
     * Not gated on `_hasStarted`/`paused`, like the rig pass, so Studio can preview the layout.
     * Needs no extra `updateTransforms()`: the frame's earlier passes already refreshed `worldPosition`.
     */
    private _solveUI(): void {
        const roots = this.uiRoots;
        // The node count is read by the Performance panel; a scene whose UI went away has none.
        if (roots.size === 0) { sceneStats.uiNodes = 0; return; }

        const uiStart = performance.now();
        const { width, height, dpr } = this._uiViewport;

        const camera = this.activeCamera?.camera ?? null;
        let viewProj: mat4 | null = null;
        let orthographic = false;
        let orthoVerticalExtent = 0;
        if (camera) {
            mat4.multiply(this._uiViewProj, camera.projectionMatrix, camera.viewMatrix);
            viewProj = this._uiViewProj;
            orthographic = camera.type === 'orthographic';
            orthoVerticalExtent = camera.top - camera.bottom;
        }

        // The solve writes derived state on every UI node each frame; none of it is the user's edit, so it
        // must not reach Studio as authoring changes. Second line of defence — the resolved fields are
        // plain assignments that never call _notifyChange.
        const authoring = CleoEngine.authoringMode;
        CleoEngine.authoringMode = false;
        try {
            for (const root of roots) {
                // A screen root nested in other UI is solved by its parent's walk, inside the parent's rect;
                // solving it here as well would place it twice. World roots are always solved here.
                if (!root.isTopLevelRoot) continue;
                root.solveRoot(width, height, dpr, viewProj, orthographic, orthoVerticalExtent, camera?.wide ? camera : null);
            }
        } finally {
            CleoEngine.authoringMode = authoring;
        }

        sceneStats.uiNodes = this._uiNodes.size;
        sceneStats.uiMs = performance.now() - uiStart;
    }

    /** The UI feature's per-frame step (focus and navigation), looked up again only when the features change. */
    private _uiFrameHook: ((scene: Scene, unscaledDelta: number) => void) | null = null;
    private _uiFrameHookVersion = -1;

    private _stepUIFrame(unscaledDelta: number): void {
        if (this._uiFrameHookVersion !== featuresVersion()) {
            this._uiFrameHookVersion = featuresVersion();
            this._uiFrameHook = featureFactory<(scene: Scene, unscaledDelta: number) => void>('uiFrame') ?? null;
        }
        if (!this._uiFrameHook) return;
        try { this._uiFrameHook(this, unscaledDelta); }
        catch (e) { logScriptError(`Error in the UI's focus`, e, 'Runtime'); }
    }

    /**
     * Tell the UI layout pass how large its container is, in CSS pixels. Must NOT come from
     * `currentViewport` (that is the internal render size, so a HUD would shrink with render scale) nor
     * from the canvas (the host's overlay box is the Studio viewport panel or `#ui-root`, not the canvas).
     *
     * Written by the DOM host from a ResizeObserver on its own container. Without one the last value
     * stands, defaulting to 1920x1080 rather than collapsing to zero.
     */
    public setUIViewport(width: number, height: number, dpr: number = 1): void {
        this._uiViewport.width = Math.max(0, width);
        this._uiViewport.height = Math.max(0, height);
        this._uiViewport.dpr = dpr > 0 ? dpr : 1;
    }

    /** The container size the UI pass lays out against. See {@link setUIViewport}. */
    public get uiViewport(): { width: number, height: number, dpr: number } { return this._uiViewport; }

    /**
     * Per-frame timings for the last completed update. Mirrors `renderer.stats` / `physics.stats`;
     * read by Studio's performance HUD.
     */
    public get stats(): SceneStats { return sceneStats; }

    /** @internal A node's groups changed (Node.addToGroup and kin): the index is built again when next asked for. */
    public _invalidateGroups(): void { this._index.invalidateGroups(); }

    /** @internal A node took a processMode of its own (Node.processMode). */
    public _noteProcessMode(mode: ProcessMode): void { if (mode !== 'inherit') this._hasProcessModes = true; }

    /**
     * The spawned nodes in group `name` (see Node.groups), in tree order: a fresh array, safe to change. A dormant node
     * is left out, as it is from every other list of the scene's.
     *
     *   for (const enemy of this.scene.nodesInGroup('enemies')) enemy.despawn()
     */
    public nodesInGroup(name: string): Node[] {
        return this._index.inGroup(name, this.nodes);
    }

    /** The first spawned node in group `name`, in tree order, or undefined. */
    public firstInGroup(name: string): Node | undefined {
        return this._index.firstInGroup(name, this.nodes);
    }

    /**
     * Call `method` on every spawned node in group `name` that has it, with `args`. A node without the method is
     * skipped; one that throws is reported and the rest still run. Returns how many were called.
     *
     *   this.scene.callGroup('guards', 'alert', this.worldPosition)
     */
    public callGroup(name: string, method: string, ...args: unknown[]): number {
        let called = 0;
        for (const node of this.nodesInGroup(name)) {
            const fn = (node as unknown as Record<string, unknown>)[method];
            if (typeof fn !== 'function') continue;
            called++;
            try { fn.apply(node, args); }
            catch (e) { logScriptError(`Error in ${method} on node ${node.name} (group '${name}')`, e, 'Script'); }
        }
        return called;
    }

    /**
     * @internal Move `node` and its subtree, alive, from this scene into `to` (an autoload carried across a scene
     * switch, autoloads.ts): it neither despawns here nor starts again there, and its pending timers and its input
     * routing go with it. Call before this scene is disposed.
     */
    public _carryNodeTo(node: Node, to: Scene): void {
        const subtree = new Set<Node>();
        const walk = (n: Node) => { subtree.add(n); for (const c of n.children) walk(c); };
        walk(node);
        const routed = [...subtree].filter(n => this.inputRouted.delete(n));
        // A re-parent, not a removal: no despawn, no cancelled timers, no released script life.
        node.parent?.removeChild(node, true);
        to.root.addChild(node);
        this._scheduler.transfer(subtree, to._scheduler);
        for (const n of routed) to.inputRouted.add(n);
    }

    /** Backs `this.after(seconds, cb)`. Returns a function that cancels this one timer. */
    public scheduleAfter(node: Node, seconds: number, cb: () => void): () => void {
        return this._scheduler.schedule(node, seconds, false, cb);
    }

    /** Backs `this.every(seconds, cb)`. Returns a function that cancels this one repeat. */
    public scheduleEvery(node: Node, seconds: number, cb: () => void): () => void {
        return this._scheduler.schedule(node, seconds, true, cb);
    }

    /** Cancels every pending timer scheduled by `node` — called on despawn so a removed node's
     *  this.after/this.every callbacks never fire against a node no longer in the scene. */
    public cancelTimers(node: Node): void {
        this._scheduler.cancel(node);
    }

    private _breadthFirstTraversal(): void {
        const visited: Set<Node> = new Set();
        const active: Set<Node> = new Set();
        const dormant: Set<Node> = new Set();
        const queue: Node[] = [];

        visited.add(this._root);
        active.add(this._root);
        queue.push(this._root);

        // A read index, not queue.shift(): shift moves every remaining element, which made this walk
        // quadratic in the node count, and it reruns on every structural change (each spawned effect).
        for (let head = 0; head < queue.length; head++) {
            const current = queue[head];

            for (const child of current.children) {
                if (!visited.has(child)) {
                    visited.add(child);
                    // Node.spawn/despawn set the flag across the whole subtree, so a per-node test is enough.
                    (child.spawned ? active : dormant).add(child);
                    queue.push(child);
                }
            }
        }

        this._nodes = active;
        this._dormant = dormant;
        this._dirty = false;
        this._index.rebuild(visited);
        let modes = false;
        for (const node of visited) if (node.processMode !== 'inherit') { modes = true; break; }
        this._hasProcessModes = modes;

        this._filterByType();
    }

    /**
     * `nodes` — the type-filtered lists and the per-frame loop — holds only SPAWNED nodes, which is what
     * makes despawn reach every consumer at once. The name/id indexes are built from `visited` instead,
     * dormant nodes included: `findNode('Door').spawn()` is the only way back for a dormant node.
     */
    private _filterByType(): void {
        // This seems unoptimized, TODO: Fix later
        this._uiRoots = new Set();
        this._uiNodes = new Set();
        this._cameras = new Set();
        this._lights = new Set();
        this._models = new Set();
        this._modelsExceptTerrain = new Set();
        this._sprites = new Set();
        this._landscapes = new Set();
        this._instancedModels = new Set();
        this._pointClouds = new Set();
        this._splatNodes = new Set();
        this._volumeScanNodes = new Set();
        this._mapTilesNodes = new Set();
        this._tilemaps = new Set();
        this._lodGroups = new Set();
        this._drawDistanceNodes = new Set();
        this._cameraRigs = new Set();
        this._socketFollowers = new Map();
        this._characters = new Set();
        this._controllers = new Set();
        this._navMeshes = new Set();
        this._decals = new Set();
        this._fluidVolumes = new Set();
        this._cloths = new Set();
        this._skinnedCloths = new Set();
        this._particleSystems = new Set();
        this._sequences = new Set();
        this._reverbZones = new Set();
        this._listeners = new Set();
        this._ribbons = new Set();
        this._trails = new Set();
        this._shapes2D = new Set();
        this._musics = new Set();
        this._dialogues = new Set();
        this._cameras2D = new Set();
        this._rooms2D = new Set();
        this._lightOccluders2D = new Set();
        this._bodies2D = new Set();
        this._colliders2D = new Set();
        this._areas2D = new Set();
        this._forceFields = new Set();
        this._waterVolumes = new Set();
        this._exposureVolumes = new Set();
        this._giVolumes = new Set();
        this._volumetricFogs = new Set();
        this._occlusionVolumes = new Set();
        this._sounds = new Set();
        this._lightProbes = new Set();
        this._skybox = null;
        this._volumetricClouds = null;
        this._skyAtmosphere = null;
        this._skyLight = null;
        this._wind = null;
        this._weather = null;
        this._weatherVolumes = new Set();
        for (const node of this._nodes) {
            // One lookup by constructor for the whole `instanceof` ladder this loop used to run per node (45 tests
            // x every node, on every structural change: each spawned effect and each removal).
            const kinds = kindsOf(node.constructor as Function);
            if (kinds === 0 && node.nodeType === 'sequence') { this._sequences.add(node as SequenceNode); continue; }
            if (kinds === 0 && node.nodeType === 'reverbZone') { this._reverbZones.add(node as ReverbZoneNode); continue; }
            // Not `continue`d: ears can ride a socket (a head).
            if (kinds === 0 && node.nodeType === 'listener') this._listeners.add(node as ListenerNode);
            // Lines, trails and shapes: they can ride a socket too (a trail on a sword's tip). A node of a feature that is
            // not installed is a plain one, and draws nothing.
            if (kinds === 0 && (node as Partial<RibbonDrawable>).isRibbon) {
                this._ribbons.add(node as unknown as Node & RibbonDrawable);
                if (node.nodeType === 'trail') this._trails.add(node as TrailNode);
                else if (node.nodeType === 'shape2D') this._shapes2D.add(node as DrawnShape2DNode);
            }
            if (kinds === 0 && node.nodeType === 'music') { this._musics.add(node as MusicNode); continue; }
            if (kinds === 0 && node.nodeType === 'dialogue') { this._dialogues.add(node as DialogueNode); continue; }
            if (kinds === 0 && node.nodeType === 'room2D') { this._rooms2D.add(node as Room2DNode); continue; }
            if (kinds === 0 && node.nodeType === 'lightOccluder2D') { this._lightOccluders2D.add(node as LightOccluder2DNode); continue; }
            if (kinds === 0 && node.nodeType === 'characterBody2D') { this._bodies2D.add(node as CharacterBody2DNode); continue; }
            if (kinds === 0 && node.nodeType === 'body2D') { this._colliders2D.add(node as Body2DNode); continue; }
            // Not `continue`d: a trigger can ride a socket (a hitbox in a hand) like any other node.
            if (kinds === 0 && node.nodeType === 'trigger' && this.dimension === '2D') this._areas2D.add(node as TriggerNode);
            // Nor an Instanced Model, which can ride one too.
            if (kinds === 0 && node.nodeType === 'instancedModel') this._instancedModels.add(node as InstancedModelNode);
            // Scans: no kind bit of their own (all are taken), filed by type like the Instanced Model.
            if (kinds === 0 && node.nodeType === 'pointCloud') this._pointClouds.add(node as PointCloudNode);
            if (kinds === 0 && node.nodeType === 'splats') this._splatNodes.add(node as SplatNode);
            if (kinds === 0 && node.nodeType === 'volumeScan') this._volumeScanNodes.add(node as VolumeScanNode);
            if (kinds === 0 && node.nodeType === 'mapTiles') this._mapTilesNodes.add(node as MapTilesNode);
            if (kinds === 0 && !node.socketAttachment && !(node.drawDistance > 0)) continue;
            if (kinds & K.LIGHT)
                this._lights.add(node as LightNode);
            if (kinds & K.MODEL) {
                this._models.add(node as ModelNode);
                if (!(node as ModelNode).isTerrainChunk) this._modelsExceptTerrain.add(node as ModelNode);
            }
            if (kinds & K.SPRITE)
                this._sprites.add(node as SpriteNode);
            if (kinds & K.LANDSCAPE)
                this._landscapes.add(node as LandscapeNode);
            if (kinds & K.TILEMAP)
                this._tilemaps.add(node as TilemapNode);
            if (kinds & K.LOD_GROUP)
                this._lodGroups.add(node as LodGroupNode);
            if (kinds & K.CAMERA_RIG)
                this._cameraRigs.add(node as CameraRigNode);
            if (node.socketAttachment)
                this._socketFollowers.set(node, null);
            if (node.drawDistance > 0)
                this._drawDistanceNodes.add(node);
            if (kinds & K.CHARACTER)
                this._characters.add(node as CharacterNode);
            if (kinds & K.CONTROLLER)
                this._controllers.add(node as ControllerNode);
            if (kinds & K.NAV_MESH)
                this._navMeshes.add(node as NavMeshNode);
            if (kinds & K.DECAL)
                this._decals.add(node as DecalNode);
            if (kinds & K.FLUID)
                this._fluidVolumes.add(node as FluidVolumeNode);
            if (kinds & K.CLOTH)
                this._cloths.add(node as ClothNode);
            else if ((kinds & K.MODEL) && (node as ModelNode).hasSkinnedCloth)
                this._skinnedCloths.add(node as ModelNode);
            if (kinds & K.PARTICLES)
                this._particleSystems.add(node as ParticleSystemNode);
            if (kinds & K.FORCE_FIELD)
                this._forceFields.add(node as ForceFieldNode);
            if (kinds & K.WATER)
                this._waterVolumes.add(node as WaterVolumeNode);
            if (kinds & K.EXPOSURE)
                this._exposureVolumes.add(node as ExposureVolumeNode);
            if (kinds & K.GI)
                this._giVolumes.add(node as GIVolumeNode);
            if (kinds & K.FOG)
                this._volumetricFogs.add(node as VolumetricFogNode);
            if (kinds & K.OCCLUSION)
                this._occlusionVolumes.add(node as OcclusionVolumeNode);
            if (kinds & K.SOUND)
                this._sounds.add(node as SoundNode);
            if (kinds & K.PROBE)
                this._lightProbes.add(node as LightProbeNode);
            if (kinds & K.SKYBOX)
                this._skybox = node as SkyboxNode;
            if (kinds & K.CLOUDS)
                this._volumetricClouds = node as VolumetricCloudsNode;
            if (kinds & K.ATMOSPHERE)
                this._skyAtmosphere = node as SkyAtmosphereNode;
            if (kinds & K.SKY_LIGHT)
                this._skyLight = node as SkyLightNode;
            if (kinds & K.WIND)
                this._wind = node as WindNode;
            if (kinds & K.WEATHER) {
                const weather = node as WeatherNode;
                this._weatherVolumes.add(weather);
                // The highest priority (the first found among equals): what `weather` hands a script.
                if (!this._weather || weather.priority > this._weather.priority) this._weather = weather;
            }
            if (kinds & K.CAMERA) {
                this._cameras.add(node as CameraNode);
                if (node.nodeType === 'camera2D') this._cameras2D.add(node as Camera2DNode);
            }
            // A root is also a UINode and lands in both sets: _uiRoots drives the layout pass, _uiNodes is
            // what the DOM layer and Studio enumerate.
            if (kinds & K.UI_NODE)
                this._uiNodes.add(node as UINode);
            if (kinds & K.UI_ROOT)
                this._uiRoots.add(node as UIRootNode);
        }
    }

    public getNodesByName(name: string): Node[] {
        if (this._dirty)
            this._breadthFirstTraversal();

        return this._index.byName(name);
    }

    /** First node with this name, or undefined. The scripting shorthand for getNodesByName(name)[0]. */
    public findNode(name: string): Node | undefined {
        if (this._dirty)
            this._breadthFirstTraversal();
        return this._index.firstNamed(name);
    }

    public getNodeById(id: string): Node | undefined {
        if (this._dirty)
            this._breadthFirstTraversal();
        return this._index.byId(id);
    }

    public serialize(useCache: boolean = false): Promise<any> {
        const output: {scene: any, textures: any} = {scene: {}, textures: {}};
        return new Promise((resolve, reject) => {
            this._root.serialize().then((json: any) => {
                output.scene = json;
                output.scene.ambientLight = [this._ambientLight[0], this._ambientLight[1], this._ambientLight[2]];
                if (this.despawnFadeSeconds !== DEFAULT_DESPAWN_FADE_SECONDS)
                    output.scene.despawnFadeSeconds = this.despawnFadeSeconds;
                if (this.dimension === '2D') output.scene.dimension = '2D';
                if (this._environmentMap) {
                    try {
                        output.scene.environmentMap = TextureManager.Instance.serializeCubeMap(this._environmentMap);
                    } catch (e) {
                        Logger.error('Failed to serialize environment map');
                    }
                }
                // toDataURL can throw (a cross-origin/tainted canvas); unguarded, the promise would never
                // settle and any save/publish awaiting it would hang forever.
                if (!useCache) {
                    try {
                        output.textures = TextureManager.Instance.serializeTextureData();
                    } catch (e) {
                        Logger.error('Failed to serialize textures');
                        output.textures = [];
                    }
                }
                resolve(output);
            // Surface a rejected node serialize instead of hanging the whole chain.
            }).catch(reject);
        });
    }

    public parse(json: any, useCache: boolean = false): void {
        const newScene = this._beginParse(json);
        // What node parses leave for once the tree is built (parseWork.ts), run right after it.
        const jobs: ParseJob[] = [];
        collectParseWork(jobs, () => Node.parse(newScene, json.scene));
        for (const job of jobs) job();
        this._endParse(json, useCache, newScene);
    }

    /**
     * {@link parse}, a few milliseconds at a time (`budgetMs`, 4 by default), yielding a frame between: for a scene
     * built while another plays (App.preloadScene), which must never hold a frame up for long.
     *
     * The tree is parsed a subtree at a time, in order. A big plain group (a `node` with many descendants, no physics
     * to migrate) is parsed on its own first and its children after, one by one, so one group of hundreds of props
     * is not one long step; anything else (a model, a character, a collider) is parsed whole, as its parse may need
     * its children. Then the work the nodes left for later (parseWork.ts: a landscape's chunks), likewise paced.
     * The result is the scene {@link parse} builds.
     *
     * Resolves false and releases the provisional tree when aborted. The caller still owns this scene.
     */
    public async parseSliced(json: any, useCache: boolean = false, options: {
        budgetMs?: number;
        signal?: AbortSignal;
        /** Resolves when the next slice may run. Default: the next animation frame. */
        nextSlice?: () => Promise<void>;
    } = {}): Promise<boolean> {
        const cancelled = () => this._resources.signal.aborted || !!options.signal?.aborted;
        if (cancelled()) return false;
        const budget = options.budgetMs ?? 4;
        const nextSlice = options.nextSlice ?? nextParseFrame;
        let sliceStart = performance.now();
        /** Yield once this slice has used its budget. False once aborted. */
        const pace = async (): Promise<boolean> => {
            if (performance.now() - sliceStart >= budget) {
                await nextSlice();
                sliceStart = performance.now();
            }
            return !cancelled();
        };

        const newScene = this._beginParse(json);
        let discarded = false;
        const discard = () => {
            if (discarded) return;
            discarded = true;
            this._disposeTree(newScene);
        };
        options.signal?.addEventListener('abort', discard);
        this._resources.signal.addEventListener('abort', discard);
        try {
            const jobs: ParseJob[] = [];
            const rootJson = json.scene ?? {};
            // The root is a plain node: parsed alone, its children after.
            collectParseWork(jobs, () => Node.parse(newScene, { ...rootJson, children: [] }));
            const root = newScene.getChildByName('root')[0] as Node | undefined;
            if (!root) {
                // Not a scene root (no node named 'root'): parsed whole, as parse would.
                for (const child of [...newScene.children]) newScene.removeChild(child);
                collectParseWork(jobs, () => Node.parse(newScene, rootJson));
            } else {
                const queue: { parent: Node; json: any }[] = (rootJson.children ?? []).map((c: any) => ({ parent: root, json: c }));
                // Depth first, in order: a group's children come before its next sibling, as parse visits them.
                while (queue.length) {
                    if (!await pace()) return false;
                    const { parent, json: child } = queue.shift()!;
                    if (Scene._parsesInParts(child)) {
                        collectParseWork(jobs, () => parseChild(parent, { ...child, children: [] }));
                        const group = parent.children[parent.children.length - 1];
                        queue.unshift(...(child.children as any[]).map(c => ({ parent: group, json: c })));
                    } else {
                        collectParseWork(jobs, () => parseChild(parent, child));
                    }
                }
            }
            for (const job of jobs) {
                if (!await pace()) return false;
                job();
            }
            if (cancelled()) return false;
            this._endParse(json, useCache, newScene);
            return true;
        } catch (error) {
            discard();
            throw error;
        } finally {
            options.signal?.removeEventListener('abort', discard);
            this._resources.signal.removeEventListener('abort', discard);
        }
    }

    /** Below this many nodes, a group is parsed whole by {@link parseSliced}. */
    private static readonly SLICED_GROUP_NODES = 24;

    /**
     * Whether {@link parseSliced} may parse `json` on its own and its children after: a plain group (type `node`,
     * no physics properties that migrate into other nodes, not a stand-in for a placed copy) big enough to be worth
     * it. A plain node's parse needs nothing of its children: it attaches them as they come, then itself.
     */
    private static _parsesInParts(json: any): boolean {
        if (!json || typeof json !== 'object' || !Array.isArray(json.children) || json.children.length === 0) return false;
        if (json.type !== undefined && json.type !== 'node') return false;
        if (json.instance || hasLegacyPhysics(json)) return false;
        let count = 0;
        const stack: any[] = [json];
        while (stack.length && count < Scene.SLICED_GROUP_NODES) {
            const n = stack.pop();
            count++;
            if (Array.isArray(n?.children)) for (const c of n.children) stack.push(c);
        }
        return count >= Scene.SLICED_GROUP_NODES;
    }

    /** What every parse does before the tree: returns the holder the tree's root is parsed under. */
    private _beginParse(json: any): Node {
        // The incoming tree replaces the old one wholesale, so a pin on a node of the outgoing tree is
        // stale. Hosts re-pin after parsing (Studio does so in ensureEditorCamera).
        this._pinnedCamera = null;
        this.clearHighlight();
        const newScene = new Node('root');
        newScene.scene = this;
        // Before the tree: a Trigger builds a 3D sensor or none (a 2D scene's are the 2D world's) as it parses.
        this.dimension = sceneDimensionOf(json.scene);
        return newScene;
    }

    /** What every parse does once the tree is built under `newScene`. */
    private _endParse(json: any, useCache: boolean, newScene: Node): void {
        // Absent means a pre-photometric save: recover the fill from the directional light that
        // used to carry it, and fall back to the default rather than to black.
        const ambient = json.scene?.ambientLight ?? legacyAmbientFromSceneJson(json);
        this._ambientLight = ambient ? vec3.fromValues(ambient[0], ambient[1], ambient[2])
            : vec3.fromValues(DEFAULT_SCENE_AMBIENT_LUX, DEFAULT_SCENE_AMBIENT_LUX, DEFAULT_SCENE_AMBIENT_LUX);

        const fade = json.scene?.despawnFadeSeconds;
        this.despawnFadeSeconds = typeof fade === 'number' && Number.isFinite(fade) ? Math.max(0, fade)
            : DEFAULT_DESPAWN_FADE_SECONDS;
        this.dimension = sceneDimensionOf(json.scene);
        for (const node of Array.from(this._fadingNodes)) node.cancelFade();
        this._fadingNodes.clear();

        const parsedRoot = newScene.getChildByName('root')[0] as Node;
        const env = json.scene?.environmentMap;
        if (env) {
            const createImage = (src: string): Promise<HTMLImageElement> => {
                return new Promise((resolve) => { const img = new Image(); img.src = src; img.onload = () => resolve(img); });
            }
            Promise.all([
                createImage(env.positiveX),
                createImage(env.negativeX),
                createImage(env.positiveY),
                createImage(env.negativeY),
                createImage(env.positiveZ),
                createImage(env.negativeZ)
            ]).then(images => {
                if (this._resources.signal.aborted || this._root !== parsedRoot) return;
                const tex = new Texture({ target: 'cubemap', flipY: true });
                tex.create({
                    posX: images[0], negX: images[1], posY: images[2], negY: images[3], posZ: images[4], negZ: images[5]
                }, images[0].width, images[0].height);
                this._environmentMap = tex;
            }).catch(err => Logger.error(err));
        }

        if (!useCache)
            for (const texture of json.textures)
                TextureManager.Instance.addTextureFromBase64(texture.data, texture.config, texture.id);
        this._dirty = true;
        this._root = parsedRoot;
        // Must happen before anyone can read a node list: scene.start() is deferred behind a timeout by both
        // hosts and frames render in between, so dormant nodes would show for a beat. _dirty is already set.
        this._root.applySpawnRules();
    }

    // TODO: Move this to a LightManager class
    private _asignLightIndices(): void {
        const nodes = this.nodes;
        // ONE sequence for point, spot and area lights, where there used to be two.
        //
        // They shared nothing before because each indexed its own fixed uniform array. They now share a
        // single record array in the light data texture, and `index` is the record — which is also what
        // lets a cluster hold one list instead of two and the shader run one loop instead of two.
        //
        // Order is the scene-graph traversal order, and the renderer's two passes over `scene.lights`
        // (the sphere collection and the record packing) both rely on walking the same sequence.
        let punctual = 0;
        let pointLights = 0;
        let spotlights = 0;
        let areaLights = 0;
        for (const node of nodes) {
            if (!(node instanceof LightNode) || node.type === 'directional') continue;

            // -1, not the next integer, for a light past the cap: it has no record, so nothing can
            // address it. That also removes it from the shadow passes, which would otherwise spend six
            // cube faces on a light no fragment can look up.
            node.index = punctual < MAX_LIGHTS ? punctual++ : -1;
            if (node.type === 'point') pointLights++;
            else if (node.type === 'area') areaLights++;
            else spotlights++;
        }
        this._numPointLights = pointLights;
        this._numSpotlights = spotlights;
        this._numAreaLights = areaLights;
    }

    private _onChange() {
        this._dirty = true;
    }

    public get root(): Node { return this._root; }

    public get nodes(): Set<Node> {
        if (this._dirty)
            this._breadthFirstTraversal();
        return this._nodes;
    }

    /**
     * The pinned camera (see `setActiveCamera`) when there is one, else the first camera in the scene
     * marked active that draws to the screen ({@link CameraNode.output}), or `undefined` if there is none — an empty scene, or one whose cameras are all
     * inactive. Callers must handle the absence.
     */
    public get activeCamera(): CameraNode | undefined {
        if (this._dirty)
            this._breadthFirstTraversal();
        // A pin that has left the scene (or been deactivated) falls through to the scan rather than
        // blanking the view — removing the pinned node must not leave the scene uncameraed.
        if (this._pinnedCamera && this._pinnedCamera.active && this._cameras.has(this._pinnedCamera))
            return this._pinnedCamera;
        // One drawing into a Render Texture is not the screen's, unless something pinned it.
        for (const camera of this._cameras)
            if (camera.active && !camera.output)
                return camera;
        return undefined;
    }

    /**
     * Claim `node` as the camera this scene renders through, independently of tree order and of any other
     * active camera. Studio uses it for its viewport camera so that cameras authored into the scene
     * stay inert while editing — an application camera must never capture the viewport, nor be driven by
     * Studio's navigation. `null` restores the default first-active-in-breadth-first-order scan.
     * Cleared by `parse`, whose incoming tree makes any pin stale.
     */
    public setActiveCamera(node: CameraNode | null): void {
        this._pinnedCamera = node;
    }

    /** The camera claimed with {@link setActiveCamera}, or null when the default scan picks one. */
    public get pinnedCamera(): CameraNode | null { return this._pinnedCamera; }

    /**
     * Outline nodes on screen, as the selection is outlined in Studio: `selected` with a full border (the first the
     * brightest), `hovered` with a thin one and a faint fill. Each node is outlined with everything it draws under it
     * (its models and sprites), so a template copy is outlined as one shape. Replaces what was highlighted before;
     * a node that leaves the scene stops being outlined.
     *
     *   this.scene.setHighlight([picked], hoverNode)
     */
    public setHighlight(selected: Node | readonly Node[] | null, hovered: Node | null = null): void {
        const list = selected == null ? [] : Array.isArray(selected) ? selected : [selected as Node];
        const ids: string[] = [];
        for (const entry of list) {
            const node = unwrapScriptNode(entry);
            if (node instanceof Node && !ids.includes(node.id)) ids.push(node.id);
        }
        this._highlighted = ids;
        const hover = unwrapScriptNode(hovered);
        this._highlightedHover = hover instanceof Node ? hover.id : null;
    }

    /** Outline nothing: {@link setHighlight} with no nodes. */
    public clearHighlight(): void {
        this._highlighted = [];
        this._highlightedHover = null;
    }

    /** The nodes {@link setHighlight} outlines, still in the scene, the brightest first. */
    public get highlighted(): Node[] {
        const out: Node[] = [];
        for (const id of this._highlighted) { const node = this.getNodeById(id); if (node) out.push(node); }
        return out;
    }

    /** The node {@link setHighlight} outlines as hovered, or null. */
    public get highlightedHover(): Node | null {
        return this._highlightedHover ? this.getNodeById(this._highlightedHover) ?? null : null;
    }

    /** The ids {@link setHighlight} holds, for the renderer: the selected (brightest first) and the hovered. */
    public get highlightIds(): { readonly selected: readonly string[]; readonly hovered: string | null } {
        return { selected: this._highlighted, hovered: this._highlightedHover };
    }

    /**
     * The colour of the outline {@link setHighlight} draws, RGB 0..1 as it shows on screen (no exposure or grade reaches
     * it), or null for the standard outline colour. Kept with the scene, like the highlight itself.
     */
    public get highlightColor(): [number, number, number] | null { return this._highlightColor; }
    public set highlightColor(color: readonly [number, number, number] | null) {
        this._highlightColor = color && color.length >= 3 && color.every(c => Number.isFinite(c))
            ? [color[0], color[1], color[2]] : null;
    }

    /**
     * The Listener node the scene is heard from: the one a script chose (`Audio.listener`) while it is active and here,
     * else the first active one in the tree; null when there is none, and the active camera is heard from.
     */
    public get audioListener(): ListenerNode | null {
        if (this._dirty)
            this._breadthFirstTraversal();
        const chosen = AudioManager.Instance.chosenListener;
        if (chosen && chosen.active && this._listeners.has(chosen)) return chosen;
        for (const listener of this._listeners) if (listener.active) return listener;
        return null;
    }

    /** Hear the scene from `listener` whichever Listener comes first in the tree, or from that first one again (null). */
    public hearFrom(listener: ListenerNode | null): void { AudioManager.Instance.chosenListener = listener; }

    /** Every reverb zone in the scene. */
    public get reverbZones(): Set<ReverbZoneNode> {
        if (this._dirty)
            this._breadthFirstTraversal();
        return this._reverbZones;
    }

    /**
     * The reverb zones that reach a world point (the listener), with their weights, in the order they apply: lowest
     * priority first, and at equal priority the larger box first, so the more specific one wins.
     */
    public reverbZonesAt(position: vec3): { zone: ReverbZoneNode, weight: number }[] {
        const out: { zone: ReverbZoneNode, weight: number }[] = [];
        for (const zone of this.reverbZones) {
            const weight = zone.weightAt(position);
            if (weight > 0) out.push({ zone, weight });
        }
        if (out.length > 1) out.sort((a, b) => (a.zone.priority - b.zone.priority) || (b.zone.worldVolume - a.zone.worldVolume));
        return out;
    }

    /** Every DialogueNode in the scene. */
    public get dialogues(): Set<DialogueNode> {
        if (this._dirty)
            this._breadthFirstTraversal();
        return this._dialogues;
    }

    /** Every MusicNode in the scene. */
    public get musics(): Set<MusicNode> {
        if (this._dirty)
            this._breadthFirstTraversal();
        return this._musics;
    }

    /** Every Instanced Model ({@link InstancedModelNode}) in the scene: hand-placed props drawn as foliage. */
    public get instancedModels(): Set<InstancedModelNode> {
        if (this._dirty)
            this._breadthFirstTraversal();
        return this._instancedModels;
    }

    /** Every Point Cloud ({@link PointCloudNode}) in the scene. */
    public get pointClouds(): Set<PointCloudNode> {
        if (this._dirty)
            this._breadthFirstTraversal();
        return this._pointClouds;
    }

    /** Every Gaussian Splats node ({@link SplatNode}) in the scene. */
    public get splatNodes(): Set<SplatNode> {
        if (this._dirty)
            this._breadthFirstTraversal();
        return this._splatNodes;
    }

    /** Every Line, Trail and Shape 2D in the scene: what the ribbon pass draws. */
    public get ribbons(): Set<Node & RibbonDrawable> {
        if (this._dirty)
            this._breadthFirstTraversal();
        return this._ribbons;
    }

    /** Every Shape 2D ({@link DrawnShape2DNode}) in the scene: drawn, and solid to 2D bodies where it is set to be. */
    public get shapes2D(): Set<DrawnShape2DNode> {
        if (this._dirty)
            this._breadthFirstTraversal();
        return this._shapes2D;
    }

    /** Every Volume Scan ({@link VolumeScanNode}) in the scene. */
    public get volumeScanNodes(): Set<VolumeScanNode> {
        if (this._dirty)
            this._breadthFirstTraversal();
        return this._volumeScanNodes;
    }

    /** Every Map Tiles node ({@link MapTilesNode}) in the scene. */
    public get mapTilesNodes(): Set<MapTilesNode> {
        if (this._dirty)
            this._breadthFirstTraversal();
        return this._mapTilesNodes;
    }

    /** Every {@link SequenceNode} in the scene. */
    public get sequences(): Set<SequenceNode> {
        if (this._dirty)
            this._breadthFirstTraversal();
        return this._sequences;
    }

    /** Every 3D camera ({@link CameraNode}) in the scene, active or not, in traversal order. */
    public get cameras(): ReadonlySet<CameraNode> {
        if (this._dirty)
            this._breadthFirstTraversal();
        return this._cameras;
    }

    /** Every 2D camera ({@link Camera2DNode}) in the scene. */
    public get cameras2D(): Set<Camera2DNode> {
        if (this._dirty)
            this._breadthFirstTraversal();
        return this._cameras2D;
    }

    /** Every 2D room ({@link Room2DNode}) in the scene, in traversal order. */
    public get rooms2D(): Set<Room2DNode> {
        if (this._dirty)
            this._breadthFirstTraversal();
        return this._rooms2D;
    }

    /** Every Light Occluder 2D ({@link LightOccluder2DNode}) in the scene: what blocks 2D lights that Cast Shadows. */
    public get lightOccluders2D(): Set<LightOccluder2DNode> {
        if (this._dirty)
            this._breadthFirstTraversal();
        return this._lightOccluders2D;
    }

    /** Every 2D character body ({@link CharacterBody2DNode}) in the scene. */
    public get bodies2D(): Set<CharacterBody2DNode> {
        if (this._dirty)
            this._breadthFirstTraversal();
        return this._bodies2D;
    }

    /** Every 2D box collider ({@link Body2DNode}) in the scene. */
    public get colliders2D(): Set<Body2DNode> {
        if (this._dirty)
            this._breadthFirstTraversal();
        return this._colliders2D;
    }

    /** Every 2D trigger (a {@link TriggerNode} in a 2D scene). */
    public get areas2D(): Set<TriggerNode> {
        if (this._dirty)
            this._breadthFirstTraversal();
        return this._areas2D;
    }

    /**
     * The scene's 2D physics (src/physics2d): what moves its 2D bodies every frame the application plays, and what a
     * script queries -- `raycast(x, y, dx, dy, maxDistance)`, `overlapsSolid(minX, minY, maxX, maxY)`. Made on
     * first use; the world it queries is the one the last step built (or a fresh one, made here, before any).
     * Null in an application built without the 2D physics feature (src/modules/physics2d), which steps no 2D bodies.
     */
    public get physics2D(): World2D | null {
        if (!this._physics2D) {
            // Asked every time until the feature answers: a miss is never cached.
            const make = featureFactory<() => World2D>('world2D');
            if (!make) return null;
            this._physics2D = make();
            // One table of collision layer names for the 2D world and the 3D one.
            this._physics2D.layerNamesFrom(() => this.physics?.layerNames);
            this._physics2D.refresh(this);
        }
        return this._physics2D;
    }

    public get lights(): Set<LightNode> {
        if (this._dirty)
            this._breadthFirstTraversal();
        return this._lights;
    }

    public get models(): Set<ModelNode> {
        if (this._dirty)
            this._breadthFirstTraversal();
        return this._models;
    }

    /**
     * {@link models} without the landscapes' generated chunk nodes. A landscape is ~1,000 of them, so a
     * per-model loop that has nothing to do for a chunk (they never move, never carry a custom material,
     * and share one terrain material) walks this list and visits the chunks through their landscape only
     * when it has to — see `LandscapeNode.chunkNodes`.
     */
    public get modelsExceptTerrain(): Set<ModelNode> {
        if (this._dirty)
            this._breadthFirstTraversal();
        return this._modelsExceptTerrain;
    }

    public get lodGroups(): Set<LodGroupNode> {
        if (this._dirty)
            this._breadthFirstTraversal();
        return this._lodGroups;
    }

    /** Nodes with a {@link Node.drawDistance}: the renderer distance-culls them each frame. */
    public get drawDistanceNodes(): Set<Node> {
        if (this._dirty)
            this._breadthFirstTraversal();
        return this._drawDistanceNodes;
    }

    public get cameraRigs(): Set<CameraRigNode> {
        if (this._dirty)
            this._breadthFirstTraversal();
        return this._cameraRigs;
    }

    /**
     * Every character in the scene. Holds only SPAWNED nodes, so a despawned character stops being a thing
     * other agents can see for free.
     *
     * This is what perception offers as candidates: a player and every NPC is a Character, so it is
     * both the set an agent cares about and a bounded one.
     */
    public get characters(): Set<CharacterNode> {
        if (this._dirty)
            this._breadthFirstTraversal();
        return this._characters;
    }

    /** Every driver in the scene. Holds only SPAWNED nodes, so a despawn stops one for free. */
    public get controllers(): Set<ControllerNode> {
        if (this._dirty)
            this._breadthFirstTraversal();
        return this._controllers;
    }

    /**
     * Every baked navigation mesh in the scene. Holds only SPAWNED nodes, like every other set here --
     * a navmesh on a node with `spawnOnStart: false` is deliberately invisible until it spawns.
     */
    public get navMeshes(): Set<NavMeshNode> {
        if (this._dirty)
            this._breadthFirstTraversal();
        return this._navMeshes;
    }

    /**
     * Every decal volume in the scene, editor-only ones (the landscape brush) included — the renderer
     * routes those to the overlay layer. Holds only SPAWNED nodes, like every other set here.
     */
    public get decals(): Set<DecalNode> {
        if (this._dirty)
            this._breadthFirstTraversal();
        return this._decals;
    }

    /** Every smoke-and-fire volume in the scene. Holds only SPAWNED nodes, like every other set here. */
    public get fluidVolumes(): Set<FluidVolumeNode> {
        if (this._dirty)
            this._breadthFirstTraversal();
        return this._fluidVolumes;
    }

    /** Every particle system in the scene. Holds only SPAWNED nodes — a despawned effect stops drawing. */
    public get particleSystems(): Set<ParticleSystemNode> {
        if (this._dirty)
            this._breadthFirstTraversal();
        return this._particleSystems;
    }

    /**
     * Extra things that push foliage aside (graphics/foliageInteraction.ts), beyond the characters, moving
     * bodies and radial force fields the renderer finds on its own: a script's sword sweep, a tool's
     * preview walker. Keyed by whatever the caller removes it with.
     */
    public readonly foliageInteractors = new Map<object, FoliageInteractor>();

    /** Push foliage aside from `interactor` until removed. `key` defaults to the interactor itself. */
    public addFoliageInteractor(interactor: FoliageInteractor, key: object = interactor): object {
        this.foliageInteractors.set(key, interactor);
        return key;
    }

    public removeFoliageInteractor(key: object): void {
        this.foliageInteractors.delete(key);
    }

    /** Every force field in the scene, which particle emitters with the Force Fields module respond to. */
    public get forceFields(): Set<ForceFieldNode> {
        if (this._dirty)
            this._breadthFirstTraversal();
        return this._forceFields;
    }

    /** Every occlusion volume in the scene: boxes whose contents the renderer skips while the box is out of sight. */
    public get occlusionVolumes(): Set<OcclusionVolumeNode> {
        if (this._dirty)
            this._breadthFirstTraversal();
        return this._occlusionVolumes;
    }

    /** Every water volume in the scene: what the physics step buoys bodies with. */
    public get waterVolumes(): Set<WaterVolumeNode> {
        if (this._dirty)
            this._breadthFirstTraversal();
        return this._waterVolumes;
    }

    /** Every sound emitter in the scene. Holds only SPAWNED nodes, so a despawn silences one for free. */
    public get sounds(): Set<SoundNode> {
        if (this._dirty)
            this._breadthFirstTraversal();
        return this._sounds;
    }

    /**
     * Every UI root in the scene; drives the UI layout pass. A root can be nested under another root, so
     * this is a flat set — each root resolves its own rect and then walks its own subtree.
     */
    public get uiRoots(): Set<UIRootNode> {
        if (this._dirty)
            this._breadthFirstTraversal();
        return this._uiRoots;
    }

    /** Every UI element in the scene, roots included. What the DOM layer enumerates. */
    public get uiNodes(): Set<UINode> {
        if (this._dirty)
            this._breadthFirstTraversal();
        return this._uiNodes;
    }

    public get sprites(): Set<SpriteNode> {
        if (this._dirty)
            this._breadthFirstTraversal();
        return this._sprites;
    }

    public get landscapes(): Set<LandscapeNode> {
        if (this._dirty)
            this._breadthFirstTraversal();
        return this._landscapes;
    }

    public get tilemaps(): Set<TilemapNode> {
        if (this._dirty)
            this._breadthFirstTraversal();
        return this._tilemaps;
    }

    public get skybox(): SkyboxNode | null {
        if (this._dirty)
            this._breadthFirstTraversal();
        return this._skybox;
    }

    public get volumetricClouds(): VolumetricCloudsNode | null {
        if (this._dirty)
            this._breadthFirstTraversal();
        return this._volumetricClouds;
    }

    public get skyAtmosphere(): SkyAtmosphereNode | null {
        if (this._dirty)
            this._breadthFirstTraversal();
        return this._skyAtmosphere;
    }

    /**
     * The scene's wind, or null — in which case there is no base wind, and nothing sways unless a Force
     * Field moves the air (`affectsWind`).
     */
    public get wind(): WindNode | null {
        if (this._dirty)
            this._breadthFirstTraversal();
        return this._wind;
    }

    /**
     * The air velocity, in m/s, at world `position`: the {@link wind}'s gusting, veering field plus every
     * Force Field that `affectsWind` — the function the foliage bends to on the GPU. Works without a
     * WindNode (the local wind alone). Written into `out` and returned.
     *
     * `time` defaults to the frame's wind clock (`windFieldClock`), so the answer is the gust the plants
     * are showing right now.
     *
     * @example
     * // A kite that drifts with the wind it is flying in.
     * const air = this.scene!.windAt(this.worldPosition);
     * const p = this.position;
     * this.setPosition([p[0] + air[0] * dt * 0.1, p[1], p[2] + air[2] * dt * 0.1]);
     */
    public windAt(position: ArrayLike<number>, out: number[] | Float32Array = [0, 0, 0],
                  time: number = windFieldClock.time): number[] | Float32Array {
        return sampleSceneWind(this, position, out, time);
    }

    /**
     * The scene's highest-priority weather volume, or null — in which case it is dry. A scene may hold
     * several (bounded boxes, overlapping); see {@link weatherVolumes}.
     */
    public get weather(): WeatherNode | null {
        if (this._dirty)
            this._breadthFirstTraversal();
        return this._weather;
    }

    /** Every weather volume in the scene (render/weather.ts composites them). */
    public get weatherVolumes(): Set<WeatherNode> {
        if (this._dirty)
            this._breadthFirstTraversal();
        return this._weatherVolumes;
    }

    public get skyLight(): SkyLightNode | null {
        if (this._dirty)
            this._breadthFirstTraversal();
        return this._skyLight;
    }

    /** Every volumetric fog volume in the scene (render/volumetricFog.ts draws them). */
    public get volumetricFogs(): Set<VolumetricFogNode> {
        if (this._dirty)
            this._breadthFirstTraversal();
        return this._volumetricFogs;
    }

    /** Every exposure volume in the scene: the regions that override the scene's exposure settings. */
    public get exposureVolumes(): Set<ExposureVolumeNode> {
        if (this._dirty)
            this._breadthFirstTraversal();
        return this._exposureVolumes;
    }

    /** Every GI volume in the scene: the probe grids that light what is inside them (render/gi/). */
    public get giVolumes(): Set<GIVolumeNode> {
        if (this._dirty)
            this._breadthFirstTraversal();
        return this._giVolumes;
    }

    /**
     * The exposure volumes that reach a world point, with their weights, in the order they apply: lowest
     * priority first, and at equal priority the larger box first, so the more specific one wins.
     */
    public exposureVolumesAt(position: vec3): { volume: ExposureVolumeNode, weight: number }[] {
        const out: { volume: ExposureVolumeNode, weight: number }[] = [];
        for (const volume of this.exposureVolumes) {
            const weight = volume.weightAt(position);
            if (weight > 0) out.push({ volume, weight });
        }
        if (out.length > 1)
            out.sort((a, b) => (a.volume.priority - b.volume.priority) || (b.volume.worldVolume - a.volume.worldVolume));
        return out;
    }

    public get lightProbes(): Set<LightProbeNode> {
        if (this._dirty)
            this._breadthFirstTraversal();
        return this._lightProbes;
    }

    /** The light probe nearest the given world position that has baked maps, or null. */
    public activeProbe(position: vec3): LightProbeNode | null {
        let nearest: LightProbeNode | null = null;
        let nearestDist = Infinity;
        for (const probe of this.lightProbes) {
            if (!probe.hasBakedMaps) continue;
            const d = vec3.squaredDistance(position, probe.worldPosition);
            if (d < nearestDist) { nearestDist = d; nearest = probe; }
        }
        return nearest;
    }

    /**
     * The baked probe with the highest feathered containment weight at `position` (bounded volumes
     * first — an unbounded probe only wins when no volume contains the point), else null.
     * Used for per-mesh probe selection on the forward path. `reflections` skips probes set not to
     * give reflections, which is all the forward path takes from one.
     */
    public probeForPoint(position: vec3, reflections: boolean = false): LightProbeNode | null {
        let best: LightProbeNode | null = null;
        let bestWeight = 0;
        let nearestUnbounded: LightProbeNode | null = null;
        let nearestDist = Infinity;
        for (const probe of this.lightProbes) {
            if (!probe.hasBakedMaps) continue;
            if (reflections && !probe.affectsReflections) continue;
            if (probe.bounded) {
                const w = probe.probeWeight(position);
                if (w > bestWeight) { bestWeight = w; best = probe; }
            } else {
                const d = vec3.squaredDistance(position, probe.worldPosition);
                if (d < nearestDist) { nearestDist = d; nearestUnbounded = probe; }
            }
        }
        return best ?? nearestUnbounded;
    }

    /** Scene-wide indirect fill, in lux. See {@link _ambientLight}. */
    public get ambientLight(): vec3 { return this._ambientLight; }
    public set ambientLight(value: vec3) { this._ambientLight = vec3.clone(value as vec3); }

    public get environmentMap(): Texture | null { return this._environmentMap; }
    public set environmentMap(envMapTex: Texture | null) { this._environmentMap = envMapTex; }

    // TODO: Move this to a LightManager class
    /**
     * Counts, for Studio's statistics panel. Nothing gates on them any more — they used to be the
     * loop bounds `u_numPointLights` / `u_numSpotlights` uploaded to four shaders.
     */
    public get numPointLights(): number { return this._numPointLights; }
    public get numSpotlights(): number { return this._numSpotlights; }
    public get numAreaLights(): number { return this._numAreaLights; }
    /** Point, spot and area: the number of records the light grid carries. */
    public get numLights(): number { return this._numPointLights + this._numSpotlights + this._numAreaLights; }
}