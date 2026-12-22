// The engine API every Cleo program runs on: what a published application carries, and what its scripts reach as
// `import { ... } from 'cleo'`. The full engine (./cleo.ts) is this plus Studio's tools -- the model
// importers (assimp, glTF, FBX), the script compiler and the movie renderer -- which a published application never
// runs and so does not ship. The published player imports this module (`cleo/cleoCore`); Studio, Play in
// window and the tests import ./cleo.ts.

export { VERSION } from "./version";
export { CleoEngine } from "./core/engine";
export type { EngineInitializeOptions } from "./core/engine";
export { Camera } from "./core/camera";
export { Geometry } from "./core/geometry";
export { Scene, sceneDimensionOf } from "./core/scene/scene";
export type { InstantiateOptions, SceneDimension } from "./core/scene/scene";
export { registerTemplates, clearTemplates, getTemplate, templateNames, registeredTemplates } from "./core/scene/templates";
export { mountSpawnWarmup, warmCopyJson, particleCopiesOf, precompileTemplateScripts, SPAWN_WARMUP_HOLDER } from "./core/scene/spawnWarmup";
export type { SpawnWarmup } from "./core/scene/spawnWarmup";
export type { NodeTemplate } from "./core/scene/templates";
export { parseNodeJson } from "./core/scene/nodes/parseNodeJson";
export { cloneNodeJson, collectNodeIds, remapNodeRefs, regenerateNodeIds } from "./core/scene/nodeJson";
export { NODE_REF_KEYS, rewriteNodeJsonRefs, rewriteNodeTreeRefs, nodeJsonRefs, rewriteLiveNodeRefs } from "./core/scene/nodeRefs";
export type { NodeRefRewrite } from "./core/scene/nodeRefs";
export { drivenNodeJsonKeys } from "./core/scene/drivenFields";
export { bringAutoloads, clearAutoloads, hasAutoloads, autoloadNode, autoloadNodes } from "./core/scene/autoloads";
export { hotReloadScripts } from "./core/scripting/hotReload";
export { scriptInfoOf } from "./core/scene/nodes/nodeScripting";
export type { ScriptInfo } from "./core/scene/nodes/nodeScripting";
export type { ScriptReload, HotReloadResult } from "./core/scripting/hotReload";
export { Node } from "./core/scene/nodes/node";
export type { MotionBlurMode, SocketAttachment, ProcessMode } from "./core/scene/nodes/node";
export { PROCESS_MODES } from "./core/scene/nodes/node";
export { isEditorOnlyNode, markEditorOnly, isEditorOwnedNode, markEditorOwned, isEditorOwnedName, EDITOR_NODE_MARKERS } from "./core/scene/editorNodes";
export type { NodeType } from "./core/scene/nodes/nodeType";
export { buildMeshShape, meshShape, meshShapeParam, MESH_SHAPES, type MeshShape, type MeshShapeKind } from "./core/shapes/shapes";
export type { MeshShapeParam, MeshShapeParams, MeshShapeValue } from "./core/shapes/shapeParams";
export { ModelNode, disposeModelSubtree, setMorphs, URL_PART_PREFIX } from "./core/scene/nodes/modelNode";
export { adoptResidentMeshes, uploadSceneMeshes } from "./core/scene/meshResidency";
export { BoundAssetCancelled, isBoundAssetTarget, isAssetAddress, boundTextureSlot } from "./core/scene/boundAsset";
export type { BoundAssetKind, BoundAssetRequest, BoundAssetState, BoundAssetTarget, BoundAssetAccess, BoundModelOptions, BoundScanOptions, BoundVolumeOptions, BoundSoundOptions, BoundTextureOptions } from "./core/scene/boundAsset";
export { MorphState, MorphWeights, inBetweenGroups, isInBetweenName } from "./animation/morphState";
export { MORPH_LOD } from "./graphics/render/morphs";
export { parseCorrectives, turnAbout, correctiveWeight } from "./animation/correctives";
export type { MorphCorrective } from "./animation/correctives";
export { FaceController } from "./animation/faceController";
export type { FacePlayOptions, FaceScopeReport } from "./animation/faceController";
export { FACE_CHANNELS, VISEMES, VISEME_CONTROLS, EXPRESSION_CONTROLS, BLINK_CONTROLS, LOOK_CONTROLS, EYE_CONTROLS, FACE_CONTROL_GROUPS, FACE_REGIONS, BUILTIN_FACE_CONTROLS, faceControlInfo, isControlName } from "./animation/face/faceControls";
export type { FaceRegion, FaceGroup, FaceControlInfo, FaceCustomControl } from "./animation/face/faceControls";
export { parseFaceDef, flattenFace, compileFace, createFaceOutput, FACE_DEFAULTS, DEFAULT_WRINKLE_REGIONS, parseFaceWrinkles, wrinkleWeights } from "./animation/face/faceDef";
export type { FaceDef, FaceControlDef, FacePoseBind, FacePoseBone, FaceLookDef, FaceLifeDef, FaceOverride, CompiledFace, FaceOutput, FaceBoneDelta, FaceWrinklesDef } from "./animation/face/faceDef";
export { controlOfMorph, controlsOfMorphs, faceFromMorphNames, faceBonesOf, faceFit, wordsOf, STANDARD_FACE_ID, STANDARD_COMPOSITES } from "./animation/face/faceAuto";
export { FaceLibrary, faceLibrary } from "./animation/face/faceLibrary";
export { wrinkleRegionMorphs, bakeWrinkleMask, generateWrinkleCreases, flatNormalPixels } from "./animation/face/wrinkleBake";
export type { WrinkleBakeMesh, WrinkleRegionMorphs, WrinkleBakeOptions, WrinkleCreaseOptions } from "./animation/face/wrinkleBake";
export { MOUTH_SHAPES, MOUTH_SHAPE_VISEMES, mouthFromCues, mouthAt, parseLineMouth, voiceKey } from "./animation/face/mouthShapes";
export type { MouthShape, LineMouth } from "./animation/face/mouthShapes";
export type { ModelGeometryHit } from "./core/scene/nodes/modelNode";
// Device entry points. Exported so an embedder — or a test that has to construct a Model, which
// allocates GPU buffers in its constructor — can stand up a context without reaching into src/.
export { setGLContext } from "./graphics/rhi/webgl2/glContext";
export { setDevice } from "./graphics/rhi/deviceHandle";
export { WebGL2Device } from "./graphics/rhi/webgl2/webgl2Device";
export { LodGroupNode } from "./core/scene/nodes/lodGroupNode";
export { CameraRigNode } from "./core/scene/nodes/cameraRigNode";
// The control node family. A ControllerNode controls a CharacterNode and writes its intent; the
// character turns intent into motion and never learns where it came from.
export { CharacterNode } from "./core/scene/nodes/characterNode";
export { ControllerNode, CONTROL_SOURCES, AIM_SOURCES, BRAIN_KINDS } from "./core/scene/nodes/controllerNode";
export type { AnyCharacter, Controllable } from "./core/scene/nodes/controllerNode";
export { isVehicle, isJoint } from "./core/scene/nodes/nodeType";
export type { BrainKind } from "./core/scene/nodes/controllerNode";
export type { ControlSource, AimSource, BlackboardValue } from "./core/scene/nodes/controllerNode";
export type { FollowSpace, AimMode } from "./core/scene/nodes/cameraRigNode";
export { ColliderNode, ALL_LAYERS } from "./core/scene/nodes/colliderNode";
export type { ColliderShape } from "./core/scene/nodes/colliderNode";
export { TriggerNode } from "./core/scene/nodes/triggerNode";
// Where the player starts: a copy of a template a player drives, made when the scene starts.
export { StartPointNode, spawnScenePlayers } from "./core/scene/nodes/startPointNode";
export { playerControlIn, isPlayerTemplate, playerTemplateProblem } from "./core/scene/playerTemplate";
export type { PlayerControl, ControllableType } from "./core/scene/playerTemplate";
export { readControlledId, upgradeControlJson } from "./core/scene/nodes/controlLegacy";
export { readStartPointPayload, upgradeStartPointJson } from "./core/scene/nodes/startPointLegacy";
export {
    templateFootprint, spawnClearance, placeFootprint, placeColliderShapes, colliderObstacle, solidHits, solidUnderGround, SPAWN_SKIN,
} from "./physics/spawnClearance";
export type {
    SpawnFootprint, SpawnPart, SpawnWorld, SpawnObstacle, SpawnHeightfield, SpawnPose, SpawnClearance, SolidShape, ObstacleShape,
} from "./physics/spawnClearance";
export { spawnWorldOf, spawnWorldSignature } from "./core/scene/spawnWorld";
/** @deprecated A 2D trigger is a {@link TriggerNode} in a 2D scene; Area 2D nodes load as Trigger nodes. */
export { TriggerNode as Area2DNode } from "./core/scene/nodes/triggerNode";
export { migrateLegacyPhysicsJson, migrateLegacyPhysicsTree, hasLegacyPhysics, isLegacyWrapper, legacyColliderId, legacyTriggerId } from "./core/scene/nodes/physicsLegacy";
export { advanceClip, clipLength, frameDuration, normalizedTime as clipNormalizedTime, stepSpriteMachine, parseSpriteAnimationSet, parseSpriteClip, cloneSpriteAnimationSet, createPlayhead } from "./animation/spriteAnimation";
export type { SpriteAnimationSet, SpriteClip, SpriteFrame, SpriteFrameHitbox, SpriteClipLoop, SpriteStateMachine, SpriteMachineState, SpriteMachineTransition, ClipPlayhead } from "./animation/spriteAnimation";
export {
    BODY2D_MOVEMENTS, LOCOMOTION_2D_DEFAULTS, jumpPhysics, locomotion2DTuning, stepLocomotion2D, tickLocomotion2D,
    integrateGravity2D, createLocomotion2DState, createLocomotion2DEvents, createContacts2D,
} from "./physics2d/locomotion2d";
export type {
    Body2DMovement, Locomotion2DTuning, Locomotion2DState, Locomotion2DEvents, Contacts2D,
} from "./physics2d/locomotion2d";
export { stepBody2D, MAX_SUBSTEP_2D } from "./physics2d/body2d";
export type { Body2DSim, Body2DStepHook } from "./physics2d/body2d";
export { TILE_NONE, TILE_SOLID, TILE_ONE_WAY, TILE_SLOPE, TILE_SHAPE } from "./physics2d/types";
export type { ConvexShape2D, Ground2D } from "./physics2d/types";
export type { RayHit2D } from "./physics2d/collide2d";
export { LightNode } from "./core/scene/nodes/lightNode";
export type { LightType, LightBakeSnapshot } from "./core/scene/nodes/lightNode";
export { LightProbeNode } from "./core/scene/nodes/lightProbeNode";
export { probeBakeStaleness, lightBakeChanges, describeLightChanges } from "./core/scene/probeBakeState";
export type { StaleProbe, StaleLight, LightBakeChange } from "./core/scene/probeBakeState";
export { GiBakeRegistry, newGiBakeId } from "./graphics/render/gi/giBakeRegistry";
export { ExposureVolumeNode, EXPOSURE_OVERRIDE_KEYS, MIN_EXPOSURE_VOLUME_SIZE } from "./core/scene/nodes/exposureVolumeNode";
export { ReverbZoneNode, MIN_REVERB_ZONE_SIZE, REVERB_ZONE_PRESETS } from "./core/scene/nodes/reverbZoneNode";
export type { ReverbZoneOptions } from "./core/scene/nodes/reverbZoneNode";
export { ListenerNode } from "./core/scene/nodes/listenerNode";
export type { ListenerOptions, ListenerFacing } from "./core/scene/nodes/listenerNode";
export { FootstepsNode } from "./core/scene/nodes/footstepsNode";
export { FaceNode, FaceControlValues } from "./core/scene/nodes/faceNode";
export type { FaceNodeOptions } from "./core/scene/nodes/faceNode";
export type { FootstepsOptions } from "./core/scene/nodes/footstepsNode";
export { MusicNode } from "./core/scene/nodes/musicNode";
export { DialogueNode } from "./core/scene/nodes/dialogueNode";
export type { DialogueNodeOptions } from "./core/scene/nodes/dialogueNode";
// Dialogue and captions.
export { parseDialogue, defaultDialogue, dialogueSampleIds, dialoguePartId, dialogueLine, nextSpeakerColor } from "./audio/dialogue/dialogueData";
export type { DialogueData, DialogueLine, DialogueSpeaker, DialogueSegment } from "./audio/dialogue/dialogueData";
export { captionAt, lineDuration, splitBySentence } from "./audio/dialogue/dialogueTimeline";
export { captionStore, CaptionStore, parseCaptionSettings, captionText, captionDirection, DEFAULT_CAPTION_SETTINGS, CAPTION_SIZES } from "./audio/captions";
export type { CaptionSettings, CaptionEntry, CaptionShowOptions, CaptionSize, CaptionDirection } from "./audio/captions";
export { Captions, configureCaptions } from "./audio/captionsApi";
export { mountCaptions } from "./core/screens/captionsOverlay";
export { loadPlayerPrefs, playerPref, setPlayerPref, hasPlayerPref, onPlayerPrefs, resetPlayerPrefs, PLAYER_PREFS_SLOT } from "./core/save/playerPrefs";
export type { MusicNodeOptions } from "./core/scene/nodes/musicNode";
// Music: the music data, its clock and the player (a MusicNode plays one; Studio previews one).
export { parseMusic, defaultMusic, musicSampleIds, musicPartId, MUSIC_QUANTIZE, MAX_EVENT_TRACKS, MAX_TRACK_EVENTS } from "./audio/music/musicData";
export type {
    MusicData, MusicStem, MusicSection, MusicTransition, MusicStinger, MusicQuantize,
    MusicTempoChange, MusicMeterChange, MusicEventTrack, MusicTrackEvent,
} from "./audio/music/musicData";
export { tempoMap } from "./audio/music/tempoMap";
export type { TempoMap, TempoSource } from "./audio/music/tempoMap";
export { beatSeconds as musicBeatSeconds, barSeconds as musicBarSeconds, sectionStart, sectionLength, sectionNamed, firstSection, barBeatAt, transitionFor, untilBoundary, crossings as musicCrossings, trackCrossings as musicTrackCrossings, eventTrackTimes, loopRange as musicLoopRange } from "./audio/music/musicTime";
export { MusicPlayer, MUSIC_LEAD } from "./audio/music/musicPlayer";
export type { MusicPlayerHost, MusicSpan } from "./audio/music/musicPlayer";
// The audio clock as heard: context time leaving the speakers, mapped onto performance.now() (input, frames).
export { AudioClock } from "./audio/audioClock";
export type { AudioClockContext } from "./audio/audioClock";
export { MUSIC_CHANNEL, DIALOGUE_CHANNEL, MUSIC_EVENTS, DIALOGUE_EVENTS, eventChannelOr, fireAudioEvent } from "./audio/audioEvents";
export type { MusicEventInfo, MusicEventName, DialogueEventInfo, DialogueEventName } from "./audio/audioEvents";
export type { ExposureOverrides } from "./core/scene/nodes/exposureVolumeNode";
export type { SkinnedClothData } from "./physics/cloth/skinnedClothData";
export { parseSkinnedCloth } from "./physics/cloth/skinnedClothData";
export * from "./particles/curves";
export { NITS_PER_INTERNAL_UNIT, particleLuminanceNits, particleIntensityForNits, formatNits } from "./graphics/particles/particleLighting";
export { SkyboxNode } from "./core/scene/nodes/skyboxNode";
// One-click presets: a table per node / render section, all applied through `applyPreset`.
export { applyPreset, definePresets, type Preset } from "./core/presets";
export { WIND_PRESETS, type WindPreset } from "./core/scene/nodes/windPresets";
export { WEATHER_PRESETS, type WeatherPreset } from "./core/scene/nodes/weatherPresets";
export { SKY_ATMOSPHERE_PRESETS, type SkyAtmospherePreset } from "./core/scene/nodes/skyAtmospherePresets";
export { CAMERA_RIG_PRESETS, type CameraRigPreset, type CameraRigPresetOptions } from "./core/scene/nodes/cameraRigPresets";
export {
    CHARACTER_BODY_2D_PRESETS, CAMERA_2D_PRESETS, BODY_2D_PRESETS,
    type CharacterBody2DPreset, type CharacterBody2DPresetOptions, type Camera2DPreset, type Camera2DPresetOptions,
    type Body2DPreset, type Body2DPresetOptions,
} from "./core/scene/nodes/presets2D";
export { CHARACTER_PRESETS, type CharacterPreset, type CharacterPresetOptions } from "./core/scene/nodes/characterPresets";
export {
    PERCEPTION_PRESETS, FLOCKING_PRESETS, type PerceptionPreset, type FlockingPreset, type FlockingPresetOptions,
} from "./core/scene/nodes/controllerPresets";
export { SOUND_FALLOFF_PRESETS, type SoundFalloffPreset } from "./core/scene/nodes/soundPresets";
export {
    AUTO_EXPOSURE_PRESETS, LENS_LOOK_PRESETS, DOF_PRESETS,
    type AutoExposurePreset, type LensLookPreset, type DofPreset,
} from "./graphics/renderPresets";
export {
    DIRECTIONAL_LIGHT_PRESETS, POINT_LIGHT_PRESETS, SPOT_LIGHT_PRESETS, AREA_LIGHT_PRESETS, lightPresetsFor,
    POINT_LIGHT_PRESETS_2D, DIRECTIONAL_LIGHT_PRESETS_2D,
    spotEquivalentLumens, newLightOptions,
    type LightPreset, type LightPresetOptions,
} from "./graphics/lightPresets";
export { kelvinToRgb, whiteBalanceGains } from "./graphics/colorTemperature";
export { PHYSICS_SURFACE_PRESETS, type PhysicsSurfacePreset } from "./physics/surfacePresets";
export { SkyAtmosphereNode, DEFAULT_MOON_LUX } from "./core/scene/nodes/skyAtmosphereNode";
export type { SkyAtmosphereOptions } from "./core/scene/nodes/skyAtmosphereNode";
export { SkyLightNode, DEFAULT_NIGHT_AMBIENT } from "./core/scene/nodes/skyLightNode";
export { WindNode, WIND_DEFAULTS, type WindOptions } from "./core/scene/nodes/windNode";
// The wind as a vector field (Rockenbeck, 2021): one function on the CPU and in chunks/windField.wgsl.
export {
    sampleWindField, sampleSceneWind, packWindSources, windGustAt, windVeerAt,
    createWindSample, WindFieldSnapshot, windFieldClock, advanceGustTravel,
    WIND_REFERENCE_SPEED, MAX_WIND_SOURCES, WIND_SOURCE_FLOATS, WIND_DEFAULT_GUSTINESS, WIND_DEFAULT_VEER,
    type WindSample, type WindFieldParams, type WindFieldSource,
} from "./core/wind/windField";
export { OcclusionVolumeNode, OCCLUSION_VOLUME_CULL_KEYS, defaultOcclusionVolumeCull, type OcclusionVolumeCull } from "./core/scene/nodes/occlusionVolumeNode";
export { OcclusionBuffer } from "./graphics/occlusion/occlusionBuffer";
export { TerrainOccluder } from "./graphics/occlusion/terrainOccluder";
export type { SkyLightOptions } from "./core/scene/nodes/skyLightNode";
export { CameraNode, CAMERA_OUTPUT_UPDATES } from "./core/scene/nodes/cameraNode";
export type { CameraOutputUpdate } from "./core/scene/nodes/cameraNode";
export { PhysicalCameraNode, PHYSICAL_CAMERA_DEFAULTS } from "./core/scene/nodes/physicalCameraNode";
export { WideCameraNode, WIDE_FACE_SIZES } from "./core/scene/nodes/wideCameraNode";
export {
    WIDE_PROJECTIONS, FISHEYE_MAPPINGS, FISHEYE_FRAMES, wideShape, wideDirection, wideProject,
    type WideProjectionKind, type FisheyeMapping, type FisheyeFrame, type WideLens, type WideShape,
} from "./core/wideProjection";
export {
    SENSOR_FORMATS, GATE_FITS, NOISE_REDUCTIONS, sensorFormatOf, lensFrame, focalLengthForFov, filmHeightFor, ev100,
    acceptableCoc, hyperfocalDistance, depthOfFieldLimits, apertureShape, apertureBoundary, shutterFraction,
    sensorNoiseSigma,
} from "./core/physicalCamera";
export type { GateFit, NoiseReduction, SensorFormat, LensGeometry, LensFrame, ApertureShape } from "./core/physicalCamera";
export { SoundNode, MIN_SOUND_AREA_SIZE, RANDOM_SLICE } from "./core/scene/nodes/soundNode";
export type { SoundMode, SoundNodeOptions, SoundAreaOptions, LoopMode, WhenFull, SoundPlayOptions } from "./core/scene/nodes/soundNode";
// The audio stack. `AudioManager` is the registry a SoundNode resolves its sample through, and the same
// shape as TextureManager on purpose — Studio's asset reconciler, byte store and packer are written
// against that surface.
export { AudioManager } from "./audio/audioManager";
export { Sound } from "./audio/sound";
export { EffectRack } from "./audio/effectRack";
export { Mixer, tauOf } from "./audio/buses";
export type { MeterReading } from "./audio/buses";
export { Audio } from "./audio/audioApi";
// Surfaces: what things are made of, for footsteps and impacts. Importing impacts installs its body hook.
export {
    surfaceLibrary, SurfaceLibrary, parseSurface, parseSoundChoice, soundChoice, surfaceSampleIds, impactLevel, stepLevel,
    resolveSurfaceId, DEFAULT_IMPACT_MIN_SPEED, DEFAULT_IMPACT_FULL_SPEED, SURFACE_WATER_DEPTH,
} from "./audio/surfaces";
export type { SurfaceData, SoundChoice } from "./audio/surfaces";
export { Surfaces, playFootstep, playImpact } from "./audio/footsteps";
export type { FootstepOptions } from "./audio/footsteps";
export { ImpactGate, soundImpact, IMPACT_COOLDOWN, IMPACTS_PER_FRAME } from "./audio/impacts";
export { OneShots, ONE_SHOTS_PER_SAMPLE, ONE_SHOT_SPATIAL } from "./audio/oneShots";
export type { OneShotOptions } from "./audio/oneShots";
export {
    BUS_IDS, BUS_ID_PATTERN, EFFECT_KINDS, EFFECT_ID_PATTERN, EQ_GAIN_LIMIT, DISTANCE_MODELS, DEFAULT_SOUND_SETTINGS,
    DEFAULT_SPATIAL_SETTINGS, defaultEffect, normalizeEffect, normalizeEffects, clampSettings, parseSoundSettings,
    parseSpatialSettings, rackShapeOf, attenuationAt, normalizeSlices, sliceNamed, isBusId,
} from "./audio/soundSettings";
export type {
    BusId, BuiltinBusId, SoundEffect, EffectKind, SoundSettings, SpatialSettings, DistanceModel, FilterKind, Oversample,
    SoundSlice,
} from "./audio/soundSettings";
// The project's mixer as data (mixerConfig.ts), its graph (mixerGraph.ts), and the project's audio settings file.
export {
    defaultMixerConfig, parseMixerConfig, defaultBus, defaultBusName, isBuiltinBus, withEffectIds, dbToGain, gainToDb,
    busOf, chainOf, downstreamOf, soloMuted, mixerShapeOf, mixerParamValues, VOLUME_MIN_DB, VOLUME_MAX_DB,
    ENVIRONMENT_BUS, routeOf as mixerRouteOf,
} from "./audio/mixerConfig";
export type { MixerConfig, BusConfig, BusSend, BusKind, BusRole, DuckRule, SnapshotConfig, SnapshotValue } from "./audio/mixerConfig";
export { MixerGraph, moveParam, DEZIPPER_TAU } from "./audio/mixerGraph";
export {
    defaultAudioProjectSettings, parseAudioProjectSettings, isDefaultAudioProjectSettings, DEFAULT_SPATIAL_BUDGET,
} from "./audio/audioProjectSettings";
export type { AudioProjectSettings, SpatialBudget } from "./audio/audioProjectSettings";
export { buildImpulse, seededRandom } from "./audio/impulse";
export { Ducker, duckEnvelope } from "./audio/ducking";
export {
    REVERB_PRESETS, ENVIRONMENT_NONE, ENVIRONMENT_SILENT, reverbPreset, parseEnvironmentParams, parseEnvironmentSetting,
    environmentOf, blendEnvironments, decayStep, stepDecay,
} from "./audio/reverbPresets";
export type { EnvironmentParams, EnvironmentSetting, ReverbPreset } from "./audio/reverbPresets";
export { Environment } from "./audio/environment";
export { SnapshotMixer, blendValue, weightedValue } from "./audio/snapshots";
export {
    EFFECT_LABELS, EFFECT_PARAMS, biquadCoefficients, biquadGainDb, effectResponseDb, compressorOutputDb,
} from "./audio/effectParams";
export type { EffectParamSpec, BiquadType } from "./audio/effectParams";
export { SpriteNode } from "./core/scene/nodes/spriteNode";
export { AnimatedSpriteNode } from "./core/scene/nodes/animatedSpriteNode";
export type { SpriteFrameSource } from "./core/scene/nodes/animatedSpriteNode";
export { getData, setData, bindDataAccessors, canAccessVariable } from "./core/scene/nodes/nodeVariables";
export { attachScriptFactory, unwrapScriptNode } from "./core/scene/nodes/nodeScripting";
export { isUINodeType, isCameraType, isPhysicalCamera } from "./core/scene/nodes/nodeType";
export type { NodeVariable, NodeVariableType, NodeVariableAccess } from "./core/scene/nodes/nodeVariables";

export { Logger } from "./core/logger";
export type { LogEntry, LogMethod, LogOptions } from "./core/logger";
export { TypedEmitter, engineEventBus, asDerived } from "./core/eventBus";
export type { EngineEventMap, SceneChange, ChangeKind, StructureOp, NodePlacement, DirtyAspect, NodeDirty } from "./core/eventBus";
// The cross-asset reference graph. Kind-agnostic on purpose: Studio owns the per-kind readers that
// turn an asset record into edges, and feeds them in through `setEdges`.
export { AssetGraph, assetGraph, assetKey, refKey } from "./core/assets/assetGraph";
export type { AssetRef, AssetKey, AssetEdge, EdgeTarget } from "./core/assets/assetGraph";
// The condition model and evaluator, shared by the animation state machine and the behavior one. The
// animator re-exports the same types under their historical `Animation*` names.
export {
    CONDITION_OPS, createConditionContext, latchKey, updateLatch, forEachCondition, conditionMet,
    conditionNodeMet, gateMet, consumeTriggers, parseCondition, parseConditionNode,
} from "./core/conditions";
export type { Condition, ConditionGroup, ConditionNode, ConditionOp, ConditionContext } from "./core/conditions";
// The control layer: what a driver WANTS (intent) and how a character turns that into motion. Pure and
// DOM-free — a `ControllerNode` fills the intent in from player actions, steering or a script, and a
// `CharacterNode` consumes it, so neither half knows about the other.
export {
    INTENT_REQUESTS, createIntent, clearIntent, raiseRequest, isRequested, consumeRequest, decayRequests,
    moveWorldDirection, setMoveWorld, setMove2D, applyPlayerReading,
} from "./core/control/intent";
export type { ControlIntent, IntentRequest, PlayerReading, Vec2 as ControlVec2 } from "./core/control/intent";
export {
    FACING_MODES, MOVE_DIR_SOURCES, TURN_FRICTION_MAX_ANGLE, LOCOMOTION_DEFAULTS, locomotionTuning, createLocomotionState, stepLocomotion,
} from "./core/control/locomotion";
export type {
    FacingMode, MoveDirSource, LocomotionTuning, LocomotionSense, LocomotionState, LocomotionOutput,
} from "./core/control/locomotion";
export {
    STEERING_DEFAULTS, steeringTuning, createSteeringState, seek, flee, arrive, pursue, followTarget,
    wander, separate, align, cohere, avoidObstacles, blendSteering, intentFromDesired, intentFromDesired2D,
} from "./core/control/steering";
export type {
    SteeringTuning, SteeringState, ProbeHit, FlockNeighbour,
} from "./core/control/steering";
// The behaviour state machine: patrol -> chase -> attack as authored data. Reuses core/conditions.ts,
// which is what keeps it small enough to be worth having.
export {
    AI_GOALS, BEHAVIOR_SENSES, BEHAVIOR_SENSE_TYPES, BEHAVIOR_PARAM_TYPES, EMPTY_BEHAVIOR, createBehaviorRuntime, entryState,
    stateNamed, stepBehavior, parseBehaviorMachine, parseBehaviorState, parseBehaviorTransition,
    parseBehaviorParameter, isDefaultBehaviorMachine, behaviorLayerState, STRAFE_SIDES,
} from "./core/control/behavior";
export type {
    AiGoal, BehaviorMachine, BehaviorState, BehaviorTransition, BehaviorParameter,
    BehaviorParameterSource, BehaviorParameterType, BehaviorRuntime, BehaviorSense, BehaviorStep,
    BehaviorLayer, BehaviorOutput, StrafeSide,
} from "./core/control/behavior";
export { AISystem } from "./ai/aiSystem";
export type { AISceneLike, NavMeshSource } from "./ai/aiSystem";
export { aiStats, resetAIStats } from "./ai/aiStats";
export type { AIStats } from "./ai/aiStats";
export {
    REPATH_DEFAULTS, advancePath, clearNavPath, createNavPath, createRepathState, currentWaypoint,
    followPath, hasPath, insetCorners, markRepathed, onFinalWaypoint, remainingDistance, repathPolicy,
    setNavPath, shouldRepath, NAV_ACTIONS,
} from "./ai/navPath";
export type { NavPath, NavAction, RepathPolicy, RepathState } from "./ai/navPath";
export {
    NAV_AGENT_2D_DEFAULTS, navAgent2D, followPath2D, simulatePath2D, createFollow2DState, createFollow2DOut,
} from "./ai/navFollow2D";
export type { NavAgent2D, Follow2DState, Follow2DOut, LegResult } from "./ai/navFollow2D";
export { HistoryManager } from "./core/history";
export type { HistoryEntry, HistoryOptions } from "./core/history";
export { Mesh } from "./graphics/mesh";
export { applyUvMapping, uvConfigOf, applyWind, windConfigOf, applyInteraction, interactionConfigOf, type InteractionConfig, applyFoliageSurface, foliageSurfaceOf, foliageSurfaceJson, FOLIAGE_STARTER, isFoliageMaterial, setFoliage, type FoliageSurfaceConfig, emissiveExposureWeightOf, setEmissiveExposureWeight, type WindConfig, setMaterialExtra, applyMaterialExtras } from "./graphics/material";
export { EXTRAS, EXTRA_BITS, LIGHTING_EXTRAS_MASK, TRANSPARENCY_EXTRAS_MASK, extraSpec, extrasFor, extraFieldsFor, extrasShadingOf, extrasMaskOf, activeExtrasMask, isExtraOn, isExtraActive, hasExtras, hasLightingExtras, dissolves, refracts, refractionBlurs, drawsBackFacesFirst, applyExtra, extraValues, applyExtraPreset, extrasJson, parseExtras, extraPropertyKeys, extrasOfGltfExtensions, type ExtraId, type ExtraGroup, type ExtraSpec, type ExtraField, type ExtraFieldKind, type ExtraValue, type ExtrasShading } from "./graphics/materialExtras";
export type { UvConfig, UvProjection, UvSpace } from "./graphics/material";
export { Material, TerrainMaterial, CustomMaterial, WaterMaterial, FOLIAGE_DENSITY_UNIT, DEFAULT_FOLIAGE_DENSITY, FOLIAGE_ORIENTATIONS, migrateFoliageRule, foliageRuleKey, newTerrainSlotId, legacyHeightBlendToRule, setTerrainSurfaceFrom, shallowCloneTerrainMaterial, terrainFoliageRules, allTerrainFoliageRules, type TerrainFoliageScope } from "./graphics/material";
export { DEFAULT_WATER_LOOK, WATER_LOOK_PRESETS, normaliseWaterLook, type WaterLook, type WaterLookPreset } from "./water/waterLook";
export type { TerrainBaseType, TerrainFoliageRule, TerrainMaterialSlot, FoliageCollision, FoliageOrientation, CustomBaseType, CustomRenderMode, CustomUniform, CustomUniformType } from "./graphics/material";
export { customSeedTemplate, customSeedUniforms, tryCompileCustom, assembleCustomFragment,
         setWgslTranslator, hasWgslTranslator, vulkanUnsupportedReason, customWgslHash } from "./graphics/systems/customShaders";
export type { ShaderDialect, WgslTranslator } from "./graphics/systems/customShaders";
export { webgpuAvailableInBrowser, WEBGPU_IMPLEMENTED } from "./graphics/rhi/backendSelect";
export type { BackendKind, DeviceCapabilities } from "./graphics/rhi/device";
export { readHardwareInfo, type HardwareInfo } from "./graphics/rhi/hardwareInfo";
export { Renderer, RENDER_2D_DEFAULTS, RENDER_3D_DEFAULTS } from "./graphics/renderer";
export type { SkeletonOverlay, RenderSettings, QualityPreset, ToneMapper, Pipeline2D } from "./graphics/renderer";
export type { CameraPreviewSpec, CameraPreviewView } from "./graphics/render/cameraPreview";
export { Skybox } from "./graphics/skybox";
export { Texture } from "./graphics/texture";
// Studio authors these: a texture asset's settings compile down to a TextureConfig.
export type { TextureConfig, WrapMode } from "./graphics/texture";
// Merging an importer's per-material sub-meshes into one mesh with one submesh per material.
export { mergeModels, mergeBlocker } from "./graphics/modelMerge";
export type { MergePart } from "./graphics/modelMerge";
export { extractSubmesh, withoutSubmesh, extractSubmeshes, withoutSubmeshes, compactRanges, drawRanges, rangeBounds } from "./graphics/modelSplit";
export type { CompactedRanges } from "./graphics/modelSplit";
// The action-mapping input system. `inputSources` is the device vocabulary a binding names, `actionMap`
// the serializable model plus its tolerant readers, and the rest the pure math the resolver runs on —
// all DOM-free, so Studio's panel and the unit suite can import them without a canvas.
export {
    KEY_CODES, MOUSE_BUTTONS, POINTER_AXES, GAMEPAD_BUTTONS, GAMEPAD_AXES, TOUCH_GESTURES, DEVICE_KINDS,
    STATE_FLAGS, MAX_GAMEPAD_PLAYERS, sourceKey, sourceLabel,
} from "./input/inputSources";
export type {
    KeyCode, MouseButton, PointerAxis, GamepadButton, GamepadAxis, TouchGesture, BindingSource,
    ModifierSource, DeviceKind, StateFlag,
} from "./input/inputSources";
export {
    ACTION_KINDS, ACTION_PHASES, COMPOSITE_PARTS, PROCESSOR_KINDS, DEFAULT_PRESS_POINT,
    DEFAULT_TOUCH_CONFIG, DEFAULT_INPUT_MAP, IDLE_STATE, idleState, defaultProcessor, cloneInputMap,
    isDefaultInputMap, normalizeSource, normalizeModifier, normalizeProcessor, normalizeBinding,
    normalizeAction, normalizeActionMap, normalizeVirtualControl, normalizeTouchConfig, parseInputMap,
} from "./input/actionMap";
export type {
    ActionKind, ActionPhase, ActionState, CompositePart, InputAction, InputActionMap, InputBinding,
    InputMap, Processor, ProcessorKind, TouchGestureConfig, VirtualControl,
} from "./input/actionMap";
export {
    applyDeadzone1D, applyRadialDeadzone, applyScale, applyInvert, runProcessors1D, runProcessors2D,
} from "./input/processors";
export type { SmoothingState } from "./input/processors";
export { createGestureState, stepTouchGestures } from "./input/gestures";
export type { GestureOutput, GestureState, PointerSample, TrackedPointer } from "./input/gestures";
export {
    virtualLayoutRect, layoutVirtualControls, hitTestVirtual, stickVector, createVirtualState,
    stepVirtualControls,
} from "./input/virtualControls";
export type { VirtualLayout, VirtualReading, VirtualState, VirtualTouch } from "./input/virtualControls";
export { createDeviceSnapshot, createResolveState, resolveFrame } from "./input/resolveActions";
// The runtime halves: DeviceSampler/GamepadSampler touch the DOM and the Gamepad API, InputSystem wires
// them to the resolver, and `Input` is the facade a user script imports.
export { DeviceSampler, hasTouchScreen } from "./input/deviceSampler";
export { isTextEntryEvent, isTextEntryTarget } from "./input/textEntry";
export { GamepadSampler } from "./input/gamepadSampler";
export { InputSystem, bindingFamily } from "./input/inputSystem";
export type { ActionListener, BindingSlot, RebindFilter, Unsubscribe } from "./input/inputSystem";
export { Input } from "./input/inputApi";
export type { MouseApi, MousePickOptions, MousePhysicsPickOptions } from "./input/mouseApi";
export type {
    ActionChange, DeviceSnapshot, GamepadReading, InputEdge, InputPress, PointerReading, ResolveResult, ResolveState,
} from "./input/resolveActions";
export { eventTime } from "./input/deviceSampler";
export type { VirtualEdge } from "./input/virtualControls";
export { TextureManager } from "./graphics/systems/textureManager";
// Channel packing: metallic/roughness/occlusion (and specular/reflectivity) source maps combined into
// one texture before the shaders sample them. `isDerivedTextureId` identifies the results, which are
// engine-owned — never assignable, listable or serializable.
export { TexturePacker, isDerivedTextureId, PACKED_ID_PREFIX } from "./graphics/systems/texturePacker";
export type { PackSpec, ChannelSource } from "./graphics/systems/texturePacker";
export { RigidBody as Body, Trigger } from "./physics/body";
export type { TriggerOptions, TriggerContact } from "./physics/body";
export type { TriggerOverlap } from "./physics/triggerOverlaps";
export { Ragdoll, RAGDOLL_DEFAULTS } from "./physics/ragdoll";
export type { RagdollOptions, RagdollPartInfo, RagdollRegion, RagdollPartHit } from "./physics/ragdoll";
// Reactions: reactive (powered) ragdolls (physics/reactive/).
export { ReactionController } from "./physics/reactive/reactionController";
export type { ReactionHit, ReactionEventInfo, ModelReactionConfig, ReactionState, ReactionWound, HitZone } from "./physics/reactive/reactionController";
export { REACTION_VALUES } from "./animation/reactionLink";
export type { ReactionValue } from "./animation/reactionLink";
export {
    defaultReactionSet, parseReactionSet, parseReactionSets, pickReactionSet, reactionParamKeys,
    REACTION_PRESETS, BEHAVIOUR_SPECS, BEHAVIOUR_IDS, MUSCLE_SPECS, MUSCLE_DEFAULTS, MUSCLE_REGIONS, PIN_SPECS, THRESHOLD_SPECS,
} from "./physics/reactive/reactionSet";
export type {
    ReactionSet, ReactionSets, MuscleRegion, MuscleSettings, BehaviourId, BehaviourConfig, BehaviourSpec, ReactionParamSpec, ReactionPoseSlot,
} from "./physics/reactive/reactionSet";
export { ReactionBody, posePartTargets } from "./physics/reactive/reactionBody";
export { BodySensors } from "./physics/reactive/bodySensors";
export type { PredictedImpact, TerrainKind } from "./physics/reactive/bodySensors";
export type { JointDrive, BodyPin } from "./physics/pal/types";
export {
    autoHumanoidProfile, effectiveRagdollProfile, parseRagdollProfile, ragdollLayout, defaultJoint,
    findBoneJoint, ragdollPartPose, RAGDOLL_PROFILE_DEFAULTS,
} from "./physics/ragdollProfile";
export type {
    RagdollProfile, RagdollPart, RagdollJoint, RagdollShape, RagdollJointType, RagdollLayout, RagdollLayoutPart,
} from "./physics/ragdollProfile";
export { Model, serializeGeometry, parseGeometry, submeshOfTriangle } from "./graphics/model";
export { SharedGeometry, geometryContentKey, type SharedGeometryHold } from "./graphics/sharedGeometry";
export type { Submesh } from "./graphics/model";
export type { SelectedPart } from "./graphics/render/editorOverlays";
export { AnimatedModel, morphOnlySkin, morphOnlyJoints, parseMorphDefaults, MORPH_ONLY_NODE } from "./animation/animatedModel";
export type { Skin, SkinSocket, Joint, Animation, AnimationSampler, AnimationChannel, AnimationCurve } from "./animation/animatedModel";
export * from "./animation/morphTargets";
export { socketNames, socketJoint, socketModelMatrix, socketOffsetMatrix, IMPLICIT_SOCKETS } from "./animation/sockets";
export { resolveSocketOwner } from "./core/scene/socketFollow";
export { remapAnimationToSkin, buildBoneMapping, applyManualMapping, mappingReport, retargetAnimation, retargetSegments, describeRetarget, humanoidRigOf } from "./animation/animationRetarget";
export { skeletonTopology, isAncestorJoint, nearestCommonAncestor } from "./animation/skeletonTopology";
export type { SkeletonTopology } from "./animation/skeletonTopology";
export { solveTwoBone, applyTwoBone, ikTuning, validateIkRig, IK_DEFAULTS, DEFAULT_MAX_REACH } from "./animation/ik";
export type { IkRig, IkFootChain, IkRigTuning, IkRigProblem, IkRigValidation, TwoBoneSolve, TwoBoneResult } from "./animation/ik";
export type { AnimationCompatibility, HierarchyMismatch, BoneMapping, BoneMappingEntry, BoneMatchKind, RetargetPlan } from "./animation/animationRetarget";
export { normalizeBoneName, humanoidSlotOf, humanoidSlotsOfSkeleton } from "./animation/boneNames";
export { mirrorBoneName } from "./animation/boneNames";
export { parseBvh, looksLikeBvh, BvhParseError } from "./animation/bvh";
export type { BvhParseResult } from "./animation/bvh";
// Non-destructive clip edits. Exported in full because three separate consumers need them: Studio's
// resolve, the published player's resolve, and the clip editor's Bake command — and the individual ops
// are what the unit tests pin.
export {
    applyClipEdits, mirrorClip, bakeInPlace, applyPoseOffset, trimClip, timeScaleClip,
    mirrorPairs, mirrorAxisOf, rootMotionNodeOf, rootParentRotation, clipDuration, resetClipEditWarnings,
    resampleClip, extractClip, reverseClip, faceClipForward,
} from "./animation/clipEdit";
export type { ClipEdit, ClipEditContext, PoseBone, MirrorAxis, InPlaceMode, ExtractClipOptions, FaceForwardAnchor } from "./animation/clipEdit";
export { findLoop } from "./animation/loopFinder";
export type { LoopFit, LoopSearchOptions } from "./animation/loopFinder";
export { swingReleaseWeight, stepFootLock, footLockWeight, FOOT_LOCK_MAX_TWIST, FOOT_LOCK_CURVES } from "./animation/ik";
export { footLockKey, footLockAt, normalizeFootLockSpans, shrinkFootLockSpans, detectFootLockWindows, humanoidFeet } from "./animation/footLockWindows";
export type { FootLockWindows, FootLockDetectOptions } from "./animation/footLockWindows";
export type { FootLockStep, FootLockCurve } from "./animation/ik";
export { Animator, isConditionGroup, NODE_BUILTINS } from "./animation/animator";
export { FORK_DEPTH, forksFromAnywhere, isForkIn, pathsFrom, resolveIn as resolveMachineTarget, staticEnd as forkEnd } from "./animation/machineForks";
export type { MachinePath, MachineView } from "./animation/machineForks";
export type { NodeBuiltinName } from "./animation/animator";
export { parseEventActions, runEventActions, resolveTarget, drawnWorldPosition } from "./animation/eventActions";
export type { EventAction, EventActionBinding } from "./animation/eventActions";
export {
    createMotionRecord, sampleMotion, motionConfig, MOTION_DEFAULTS,
} from "./physics/motion";
export type { MotionRecord, MotionConfig } from "./physics/motion";
export {
    fieldWeights, rateScaleOf, phaseOffsetOf, coincidentSamples, poseSampleKey,
    axisSmoothing, axisDeadzone, axisWrapSpan, weightSmoothing,
    DEFAULT_AXIS_SMOOTHING, DEFAULT_WEIGHT_SMOOTHING,
} from "./animation/animationField";
export type {
    AnimationField,
    AnimationFieldMode,
    AnimationFieldAxis,
    AnimationFieldSample,
    FieldWeight,
} from "./animation/animationField";
export type {
    AnimationMapping,
    AnimationStateMachine,
    AnimationStyle,
    AnimationState,
    AnimationStateTrigger,
    AnimationTriggerInfo,
    AnimationTransition,
    AnimationCondition,
    AnimationConditionOp,
    AnimationConditionGroup,
    AnimationConditionNode,
    AnimationParameter,
    AnimationParameterType,
    AnimationVariableBinding,
    AnimationEventMarker,
    AnimationLayer,
    AnimationStateGroup,
    AnimationFork,
    AnimationReroute,
    AnimationReroutes,
    AnimationSlotDef,
    AnimationBlendMode,
    AnimationPose,
    AnimationPoseBone,
    AnimationHandIk,
    AnimationActionOptions,
    AnimationActionHandle,
    AnimationRagdollState,
    AnimationGetUpState,
    AnimationRagdollStart,
    AnimationReactionEffects,
    AnimatorReactionLink,
    GetUpClock,
    ReactionEffectsNow,
    AnimationMotionState,
    MotionTarget,
} from "./animation/animator";
// Motion matching: the database a motion state plays, its bake and search (Studio's database tab runs them too),
// the path predictor, and the inertialization a switch eases by.
export { findTraversal, type TraversalFound, type TraversalKind, type TraversalOptions, type TraversalFrom, type TraversalWorld } from "./core/control/traversal";
export { MAX_MOTION_DATABASES, mergeMotionDatabases, motionDatabaseNames } from "./animation/motion/motionDatabase";
export { MOTION_DATABASE_DEFAULTS, MAX_MOTION_TAGS, motionSettings, motionTags, mirroredTag, entryTags, entryTagsAt, entrySpans, entryBiasAt, entryValueAt, inSpans, motionDatabaseKey } from "./animation/motion/motionDatabase";
export type { MotionDatabase, MotionDatabaseEntry, MotionFeatureBone, MotionTrajectory, MotionSettings, MotionTraverse, MotionJump, MotionAttribute } from "./animation/motion/motionDatabase";
export { bakeMotionTable, frameAt, frameTime, rootAt, measureClipSlope, MIRROR_SUFFIX } from "./animation/motion/motionBake";
export type { MotionTable, MotionRange, MotionGroup } from "./animation/motion/motionBake";
export { searchMotion, searchMotionBrute, frameCost, frameCostByGroup, frameExtra, motionTagMask, setQueryTrajectory } from "./animation/motion/motionSearch";
export { MotionPlayer, motionTableFor, seedQueryPose } from "./animation/motion/motionPlayer";
export type { MotionPlayOptions, MotionSearchReport } from "./animation/motion/motionPlayer";
export { predictLocomotionPath, extrapolatePath } from "./animation/motion/trajectory";
export type { PredictedPath } from "./animation/motion/trajectory";
export { Inertializer } from "./animation/motion/inertialize";
export { Sprite, gridTileset, legacySheetTileset, remapLegacyFrame, isInlineTilesetId, INLINE_TILESET_PREFIX } from "./graphics/sprite";
export type { SpriteOptions, SpriteSide, SpriteBlend } from "./graphics/sprite";
export { DirectionalLight, PointLight, Spotlight, AreaLight, AREA_LIGHT_SHAPES, DEFAULT_AREA_LUMENS, DEFAULT_AREA_WIDTH,
         DEFAULT_AREA_HEIGHT, MIN_AREA_LIGHT_SIZE, LIGHT_UNIT, REFERENCE_ILLUMINANCE, FLAT_2D_LIGHT_SCALE, FLAT_2D_LIGHT_EV100, DEFAULT_DIRECTIONAL_LUX,
         DEFAULT_LUMENS, DEFAULT_RANGE, DEFAULT_SOURCE_RADIUS, DEFAULT_ANGULAR_RADIUS,
         DEFAULT_SCENE_AMBIENT_LUX, MAX_LIGHTS, legacyRange,
         distanceAttenuation, legacyAmbientFromSceneJson, exposureCurveStops } from "./graphics/lighting";
export type { ExposureCurveKey, AreaLightShape, AreaLightProperties } from "./graphics/lighting";
export { Shape } from "./physics/shape";
export { PhysicsSystem } from "./physics/physicsSystem";
export type { PhysicsRaycastHit, PhysicsRaycastOptions, JointSpec } from "./physics/physicsSystem";
export { PhysicsBody, BodyVec3, BodyQuat } from "./physics/physicsBody";
export type { PhysicsBodyOptions } from "./physics/physicsBody";
export type { OverlapHit, OverlapOptions } from "./physics/overlap";
export {
    LAYER, LAYER_COUNT, LAYER_BITS, BUILT_IN_LAYERS, DEFAULT_LAYER_NAMES, LAYER_NAME_MAX,
    DEFAULT_CAMERA_BLOCKED_BY, DEFAULT_CAMERA_SEE_THROUGH,
    layerBit, singleLayerOf, isAllLayers, storedMask, layerLabel, normalizeLayerNames, layerByName, layerLabelsOf,
    layersCollide,
} from "./physics/collisionLayers";
export {
    RENDER_LAYER_COUNT, ALL_RENDER_LAYERS, DEFAULT_RENDER_LAYER, DEFAULT_RENDER_LAYER_NAMES, RENDER_LAYER_NAME_MAX,
    renderLayerBit, isAllRenderLayers, renderLayersMeet, storedRenderMask, renderLayerLabel, normalizeRenderLayerNames,
    renderLayerByName, renderLayerLabelsOf, setRenderLayerNames, renderLayerNames, renderLayer, renderLayerMask,
} from "./core/renderLayers";
export { lightInView, lightBakes, resolveViewSun, resolveBakeSun, resolveSkySun, ignoredSuns } from "./graphics/render/viewSun";
export type { CameraProbeLayers } from "./physics/cameraRayFilter";
export { migrateCameraLayersTree, legacyFoliageCollisionLayer } from "./core/scene/nodes/cameraLayersLegacy";
export type { CameraLayersMigration } from "./core/scene/nodes/cameraLayersLegacy";
export type { ColliderPart, PartShape, ConvexHull, ColliderGeometry, ColliderDesc, ShapeDesc, JointHandle, PhysicsBackendKind } from "./physics/pal/types";
export type { JointFrame, JointSpring, JointMotor, JointAxis, JointAxisMode, JointKind, JointDescV2, JointDescCommon } from "./physics/pal/types";
export { JointAxisIndex } from "./physics/pal/types";
export { PhysicsJoint } from "./physics/joint";
export type { PhysicsJointSpec } from "./physics/joint";
export { PHYSICS_BACKENDS, DEFAULT_PHYSICS_BACKEND, FALLBACK_PHYSICS_BACKEND, resolvePhysicsBackendRequest } from "./physics/pal/backendSelect";
export type { PhysicsBackendRequest } from "./physics/pal/backendSelect";
export { describePhysicsCapabilities } from "./physics/pal/capabilities";
export type { PhysicsCapabilities } from "./physics/pal/capabilities";
export { physicsStats } from "./physics/physicsStats";
export type { PhysicsStats } from "./physics/physicsStats";
export { sceneStats, sceneStatsDetail } from "./core/scene/sceneStats";
export { engineStats, frameAccount, FrameAccount } from "./core/engineStats";
export type { EngineFrame, FrameSummary } from "./core/engineStats";
export type { SceneStats } from "./core/scene/sceneStats";
export { frameStats, currentViewport } from "./graphics/renderStats";
export type { RenderStats } from "./graphics/renderStats";
export { shaderStats } from "./graphics/shaderStats";
export {
    shaderOptimizerStats, MaterialSync, DrawSortKeys, ProgramCompileQueue, parseRecipes, serializeRecipe,
} from "./graphics/shaderOptimizer";
export type { ShaderOptimizerStats, PipelineRecipe } from "./graphics/shaderOptimizer";
// Background shader builds as they happen, for Studio's progress popup.
export { shaderActivity } from "./graphics/shaderActivity";
export type { ShaderActivity, ShaderBuild } from "./graphics/shaderActivity";
// A published application's shader library: which program needs which module, and the library the player installs.
export { programModules } from "./graphics/render/programs";
export { installShaderLibrary, shadersAreLibraryHandles } from "./graphics/shaderLibrary";
// The optional features' registry: a published application's player installs the ones it was built with.
export {
    installFeature, installFeatures, restrictFeatures, setAbsentFeatureNames, isFeatureInstalled, featureApiNames, featureFactory,
    type FeatureModule, type FeatureRegistrar,
} from "./core/features/registry";
export type { ShaderLibrary, ShaderLibraryEntry, ShaderModuleData } from "./graphics/shaderLibrary";
// The optional features a project can leave out of its applications (Project ▸ Features), as data.
export { FEATURES, FEATURE_GROUPS, FEATURE_PRESETS, featureById, enabledFeatures, dependentsOf, featureOfNodeType, presetMatching } from "./modules/catalog";
export { EXPERIMENTAL_NOTE, isExperimentalFeature, experimentalFeatureOfNodeType, experimentalNoteOf } from "./modules/catalog";
export type { FeatureDef, FeatureGroup, FeaturePreset } from "./modules/catalog";
export { physicalFor, particleSimProgram, usesParallax } from "./graphics/programVariants";
export type { ShaderBuildRecord, PipelineBuildRecord } from "./graphics/shaderStats";
export { gpuProfiler, frameHistory, Ring, RENDER_PASSES, TOGGLEABLE_PASSES } from "./graphics/gpuProfiler";
export type { PassTiming, RenderPass, FrameSample } from "./graphics/gpuProfiler";
export { DEFAULT_POST_CHAIN, resolvePostChain, isDefaultChain, isBuiltinEffect, materialIndexOf }
    from "./graphics/renderGraph/chain";
export type { PostChainEntry, PostEffectId, BuiltinEffectId } from "./graphics/renderGraph/chain";
export { cpuProfiler } from "./graphics/cpuProfiler";
export { convexHull, hullFromPositions, HULL_BUDGETS } from "./physics/convexHull";
export type { Hull, HullQuality } from "./physics/convexHull";
export { brushFalloffWeight, brushFalloffExponent } from "./terrain/brushFalloff";
// The landscape layer stack: blend rules and their CPU evaluation, the stack itself, paint masks, the
// sculpt tools and heightmap I/O. See terrain/terrainLayers.ts for the model.
export {
    MAX_TERRAIN_SURFACES, MAX_PAINT_LAYERS, defaultBlendRule, parseBlendRule, cloneBlendRule, rangeCoverage,
    slopeDegreesFromNormalY, surfaceAlpha, compositeWeights, ruleNoise,
} from "./terrain/terrainLayers";
export type { TerrainBlendRule, TerrainRuleRange, TerrainNoiseRule, TerrainFlatSurface, TerrainSurfaceData } from "./terrain/terrainLayers";
export { TERRAIN_LAYER_TEXTURE_SIZES, DEFAULT_TERRAIN_LAYER_TEXTURE_SIZE } from "./terrain/terrainLayerSizes";
// Where a plant's collider sits on it: shared with the navmesh bake (AI), so it stays with the engine.
export { foliageColliderPose } from "./terrain/foliageColliderPose";
export { Tileset, MAX_TILESET_OVERDRIVE } from "./graphics/tilemap/tileset";
// A sprite effect asset (`.spritefx`), as a script field names it; the Particles feature plays it (SpriteEffectNode).
export { SpriteEffect, SPRITE_EFFECT_VERSION, SPRITE_EFFECT_VIEW_SIDES, defaultSpriteEffect, parseSpriteEffect, cloneSpriteEffect, serializeSpriteEffect, spriteEffectTextureIds, spriteEffectDuration, spriteEffectViewCount } from "./particles/spriteEffect";
export type { SpriteEffectDef, SpriteEffectStain, SpriteEffectViews, SpriteEffectLighting, SpriteEffectFacing } from "./particles/spriteEffect";
export { generateNormalMap, DEFAULT_NORMAL_MAP_OPTIONS } from "./graphics/tilemap/normalMapGen";
export type { NormalMapOptions } from "./graphics/tilemap/normalMapGen";
export type { TilesetConfig, TileMeta, TileAnimation, TerrainSet, VariantSet, WangKind } from "./graphics/tilemap/tileset";
export { Raycaster } from "./core/raycaster";
export type { Ray, RaycastHit } from "./core/raycaster";
export { BVH } from "./core/bvh";
export type { BVHHit } from "./core/bvh";
export { Frustum } from "./core/frustum";
export { bytesToBase64, base64ToBytes, bytesToDataUrl, parseBase64DataUri } from "./core/base64";
export { registerScriptModule, resolveScriptModule, createScriptImporter, compileScript, scriptCompileCount, clearScriptCompileCache, buildFactoryBody, setScriptProvider, resolveNodeScript, SCRIPT_HANDLERS } from "./core/scripting/scriptRuntime";
// User script modules: one script importing another ('@/Shared/Math', './Util').
export {
    normalizeScriptSpecifier, listScriptImports, compileScriptModule, createModuleImporter, setScriptModuleSources,
    addScriptModuleSources, setScriptModuleProvider, resetScriptModules, knownScriptModules,
} from "./core/scripting/scriptRuntime";
export type { ScriptCompileOptions, ScriptModuleFactory } from "./core/scripting/scriptRuntime";
export type { ScriptModule, ScriptFactory } from "./core/scripting/scriptRuntime";
// Where a script runs as the browser and the debugger see it (cleo-script:///Player/Hero.ts), and script errors
// that keep that location.
export { scriptSourceUrl, inlineScriptUrl, isScriptUrl, moduleIdOfScriptUrl, scriptLocationOf, scriptLocationLabel } from "./core/scripting/scriptUrls";
export type { ScriptSourceLocation } from "./core/scripting/scriptUrls";
export { logScriptError } from "./core/scripting/scriptErrors";
// The native attribute types (docs/scripting/attribute-types.md): each is a type for a script's field and a token
// of the same name for an engine declaration. Colours and vectors, names the inspector lists, and -- through
// the engine classes themselves (Material, Texture, Sound, Tileset, every Node) -- assets and nodes.
export {
    SOUNDS_GROUP, ownedSoundsGroup,
    Color, ColorAlpha, Vec2, Vec3, Vec4, CollisionLayer, CollisionMask, RenderLayerMask,
    ClipName, SoundName, SocketName, TemplateName, NodeName, TriggerName, SpriteClipName, ActionName, SceneName, LayerName, ParamName, SliceName,
    SurfaceName, DataSourceName, DataFieldName, PropertyPath, BusName, VideoName, MapImageryName, MapTerrainName,
} from "./core/scripting/fieldTypes";
export type { ProjectTriggers, ProjectActions } from "./core/scripting/fieldTypes";
export {
    NAME_KINDS, ASSET_FIELD_KINDS, propertyToken, Choice, ListOf, Integer, typeOfToken, typeFromAnnotation, literalUnionOf,
    propertyTypeLabel, defaultOf, isTextType, samePropertyType, upgradePropertyType, registerClassType,
} from "./core/properties/types";
export type { PropertyType, PropertyToken, PropertyTokenLike, NameKind, AssetFieldKind, AnnotationContext } from "./core/properties/types";
export {
    isAssetRef, isNodePathRef, assetRef, nodePathRef, registerAssetResolver, resolveAsset, assetRefOf, rememberAssetRef,
    registerAssetTable, clearAssetTable, registerAssetParser, holdsFieldRef, storedValueFits,
} from "./core/properties/fieldRefs";
export type { AssetFieldRef, NodePathRef, AssetTable, AssetResolver } from "./core/properties/fieldRefs";
export { relativeNodePath, nodeAtRelativePath, livePathOf, liveNodeAtPath } from "./core/save/nodePaths";
// Live data's seams into the core (the feature itself is src/modules/data): the sources an application was published
// with, and its hub.
export { setDataSourceConfig, dataSourceConfig, onDataSourceConfig, setDataHubAccess, dataHubAccess, type DataHubAccess } from "./core/data/dataConfig";
export { setMapSourceConfig, mapSourceConfig, mapSourceConfigVersion } from "./core/data/mapSourceConfig";
export {
    compilePropertyPath, isTransformPath, captureVisibility, snapshotValue, type PropertyAccessor,
} from "./core/properties/propertyPath";
// Large payloads read a part at a time while a scene runs (a point cloud's nodes, a splat capture's parts): where
// they come from (the host sets a resolver per kind), and the one-file container they are kept in.
export {
    setPayloadResolver, hasPayloadResolver, payloadSource, resetPayloadSources, resetPayloadSource, onPayloadSourcesChanged, payloadSourcesVersion,
    memoryPayloadSource, type PayloadSource, type PayloadResolver,
} from "./core/assets/payloadSources";
export {
    encodeContainer, containerHead, openContainer, containerPayloadSource, blobRangeReader, bytesRangeReader,
    type PartTable, type RangeReader, type OpenedContainer,
} from "./core/assets/payloadContainer";
// Content read from an address while the application runs (a Point Cloud or Gaussian Splats node set to a URL): the
// file reads, the address ids and their load state, and the fields and events of a node that loads content.
export {
    openUrl, fetchBytes, readBody, parseContentRange, fetchFailure, requestInit, CONTENT_AUTHS, PROBE_BYTES,
    type ContentAuth, type ByteProgress, type OpenedUrl,
} from "./core/assets/httpRanges";
export {
    urlContentKey, parseUrlKey, urlLoadState, registerUrlPayloadKind, setRawPayloadBuilder, URL_UPS,
    type UrlLoadPhase, type UrlLoadState, type RawPayloadBuilder, type RawPayloadJob, type RawPayloadReport, type UrlUp,
    type UrlContentOptions,
} from "./core/assets/remotePayloads";
export { setUrlPayloadOpener, URL_PAYLOAD_PREFIX } from "./core/assets/payloadSources";
// Where a video asset plays from (the host resolves its URL and captions), and the texture id its picture shows under.
export {
    setVideoSourceResolver, resolveVideoSource, resetVideoSource, parseWebVtt, cueAt,
    VIDEO_TEXTURE_PREFIX, videoTextureId, isVideoTextureId, videoIdOfTexture,
    type VideoCue, type ResolvedVideo, type VideoSourceResolver,
} from "./core/assets/videoSources";
// A model a Data Binding reads from an address: its file parsed off the page's thread by the host's parser.
export { setGltfFileParser, gltfFileParser, type GltfFileParser } from "./core/assets/gltfParser";
export { setIfcFileParser, ifcFileParser, type IfcFileParser, type IfcParseResult } from "./core/assets/ifcParser";
export { setElementModelAssetResolver, elementModelAssetResolver, type ElementModelAssetResolver } from "./core/assets/elementModelAssets";
export {
    CONTENT_CHANNEL, ContentReveal, BoundScanContent, contentLoadState, streamKeyOf,
    type ContentEventInfo, type ContentObserver,
} from "./core/scene/nodes/contentSource";
// How the host makes the engine's helper workers (the splat sort): set once at startup by Studio and the player.
export { setWorkerFactory, createWorker } from "./core/workerFactories";
import "./core/properties/assetKinds";
// What the script compile calls for decorators, and what reads them back. The decorators themselves (@child,
// @onAction, @attribute, @save, …) are 'cleo/decorators' (./decorators.ts), registered at the end of this file.
export { applyScriptDecorators, scriptMembersOf, membersOfNode, SCRIPT_METADATA } from "./core/scripting/decorators";
export type { ScriptMember, LoweredMember } from "./core/scripting/decorators";
export { AppEvents } from "./core/scripting/scriptEvents";
// The event system (src/core/events, docs/scripting/events.md): channels on a hub, sync / async / deferred, events at nodes.
export {
    Events, EventChannel, CleoEvent, Emitter, Subject, ValueSubject, ChannelEmitter,
    DEFAULT_CHANNEL, ANIMATION_CHANNEL, ENGINE_CHANNEL, UI_CHANNEL, getChannel, allChannels, splitEventName, flushAllChannels,
    resetScriptChannels, hasScriptListeners, sendEvent, receiveRemoteEvent, setEventTransportResolver, setEventErrorReporter,
    addTargetListener, removeTargetListener, hasTargetListener, dispatchAt,
} from "./core/events";
export type {
    EventListenerFn, EventWhere, ListenOptions, EventPhase, ChannelOptions, DispatchOptions, PostOptions, NextOptions,
    SubjectObserver, SendOptions, EventTransport, EventTransportResolver, TransportResult, RemoteEventTarget, EventDestination, EventRoute,
} from "./core/events";
export { observableOf } from "./core/scene/nodes/nodeScripting";
export type { AnimationEventInfo, AnimationStateEventInfo } from "./animation/animator";
export { lowerScriptDecorators, decoratorSiteAt, type DecoratorSite } from "./core/scripting/scriptDecoratorLowering";
export { App, Net, setAppHost, setMovieRender, type MovieRenderInfo } from "./core/app";
export { NodeNet } from "./core/net/sceneNet";
export type { NetCallOptions, NetCallTarget, NetEventTarget, SceneNet } from "./core/net/sceneNet";
export { TimeDilation, type DilateOptions } from "./core/timeDilation";
export { showLoadingOverlay, nextFrame, whenFramesSmooth } from "./core/loadingOverlay";
export type { LoadingOverlay, LoadingOverlayOptions } from "./core/loadingOverlay";
// Loading screens and intro cards: LoadingScreen and Splash for scripts; the rest for the hosts (player, Studio).
export {
    LoadingScreen, openScreen, setAppIdentity, appIdentity, setBaseScreenStyle, setScreenAssets, screenAssets,
    setImageResolver, resetScreens, resolveImageRef, resolveLook, lookSignature, steadyView, ensureScreenStyles,
} from "./core/screens/loadingScreen";
export type {
    ImageRef, LoadingScreenStyle, LoadingScreenInfo, LoadingScreenView, LoadingScreenFactory, OpenScreenOptions, ScreenAssets,
} from "./core/screens/loadingScreen";
export { Splash, CardTimeline, setBaseStartCards, startCards, madeWithCleoCard, SPLASH_DEFAULT_SECONDS, SPLASH_DEFAULT_FADE } from "./core/screens/splash";
export type { SplashCard, SplashPlayOptions, CardFrame } from "./core/screens/splash";
export {
    cleoScreenCss, cleoScreenMarkup, cleoScreenRootHtml, lookFromStyle, appSubtitle, CLEO_LOOK_DEFAULTS, cleoFontFace,
    CLEO_BRAND_FONT_FAMILY,
} from "./core/screens/cleoLook";
export type { ResolvedScreenLook, LookStyle } from "./core/screens/cleoLook";
export type { AppHost, LoadProgressListener, LoadSceneOptions, PreloadSceneOptions, PreparedScene } from "./core/app";
// Saving and loading application state: `Saves` for scripts; the store and runtime-scene parse for hosts.
export * from "./core/save";
export type { NodeSaveInfo } from "./core/scene/nodes/node";
export type { SceneSaveState } from "./core/scene/scene";
export * as Vec from "gl-matrix";
export * as MathUtils from "./core/math";
// The most used of MathUtils by name as well. Each was once exported from the module that first needed it
// (intent, processors, motion, windField, autotile, bvh); they all live in core/math.ts now. The particle
// curve and gradient names come through `export * from "./particles/curves"` above.
export {
    clamp, lerp, damp, dampTime, eulerFromQuatDeg, decomposeTRS, aimFromDirection,
    wrapDegrees, headingAngle, signedAngleBetween, planarSplit, facingComponents, forwardFromYaw, rightFromYaw,
    shortestAngle, applyCurve, normalizeVec2, smoothToward, windPerlin, windPerlinGrad, cellNoise,
    rayTriangleIntersection,
} from "./core/math";
// The cinematic sequencer is an optional feature (src/modules/sequencer). A sequence's keys are core/math.ts's
// keyed curves and its paths are Spline3s, which stay here.
export {
    evaluateKeyedNumber, evaluateKeyedVector, evaluateKeyedStep, keyedCurveWidth, rampWeight, hermite, Spline3,
    type Vec3Tuple, type KeyInterp, type TimedKey, type KeyedCurve,
} from "./core/math";
export { renderNow, setRenderClock } from "./graphics/render/renderClock";
export {
    AudioRecorder, AudioMixdown, audioRecorder, buildAudioSchedule, mixAudioLog, keyValueAt,
    type AudioLog, type AudioLogSound, type AudioOp, type AudioSchedule, type VoicePlan, type VoicePiece,
    type AudioKey, type MixOptions,
} from "./audio/movieAudio";

// What a user script's `import { ... } from 'cleo'` resolves to in a published application: this module's own
// namespace. ./cleo.ts registers the full engine over it. Must stay the LAST statement: the self-import only
// works once every re-export above has been evaluated.
import * as CleoCoreAPI from "./cleoCore";
import { registerScriptModule as registerCore } from "./core/scripting/scriptRuntime";
registerCore('cleo', CleoCoreAPI);
// `import { attribute, onAction } from 'cleo/decorators'`: the script decorators, kept out of the barrel. Here
// rather than in cleo.ts so the published player has them too; the full engine adds nothing to them.
import * as CleoDecoratorsAPI from "./decorators";
// `@pick` is gone: a field's type says what it names. An old script importing it fails as it loads, saying so.
const CleoDecoratorsModule: Record<string, unknown> = { ...CleoDecoratorsAPI };
Object.defineProperty(CleoDecoratorsModule, 'pick', {
    enumerable: false, configurable: true,
    get() { throw new Error("'@pick' is gone: a field's type says what it names now -- `clip: ClipName`, `cue: SoundName`, `next: NodeName` (docs/scripting/attribute-types.md)"); },
});
registerCore('cleo/decorators', CleoDecoratorsModule);
