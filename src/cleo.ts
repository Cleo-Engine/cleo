// The whole engine: the runtime (./cleoCore.ts, what a published application ships) and Studio's tools beside
// it -- the model importers, the script compiler and the movie renderer. Studio, Play in window and the
// tests import this; the published player imports cleo/cleoCore and leaves these out (vite.player.config.ts
// fails its build if anything there reaches this file).
export * from "./cleoCore";
// The optional features' names (src/modules/<id>/api.ts): the runtime barrel leaves them out, since a published
// application loads each feature as a chunk of its own; the full engine has them all, and installs them all below.
export * from "./modules/sequencer/api";
export * from "./modules/ai/api";
export * from "./modules/ui/api";
export * from "./modules/landscape/api";
export * from "./modules/instancing/api";
export * from "./modules/weather/api";
export * from "./modules/particles/api";
export * from "./modules/physics2d/api";
export * from "./modules/world2d/api";
export * from "./modules/volumetricFog/api";
export * from "./modules/gi/api";
export * from "./modules/volumetricClouds/api";
export * from "./modules/fluids/api";
export * from "./modules/decals/api";
export * from "./modules/cloth/api";
export * from "./modules/water/api";
export * from "./modules/vehicles/api";
export * from "./modules/joints/api";
export * from "./modules/data/api";
export * from "./modules/elements/api";
export * from "./modules/pointClouds/api";
export * from "./modules/splats/api";
export * from "./modules/volumeScans/api";
export * from "./modules/mapTiles/api";
export * from "./modules/video/api";
export * from "./modules/ribbons/api";
// The particle modules also name a `RenderSettings` (an emitter's draw settings, particles/particleModules.ts);
// the engine's own name is the renderer's.
export type { RenderSettings } from "./cleoCore";

// The engine nodes' declared inspector properties (src/properties): Studio generates their rows from them.
export * from "./properties";

// A published application's page with its splash written in (Studio's Publish; the player's build fills the defaults).
export { fillAppPage, appPageSplash, hasSplashRegions, CLEO_LOGO_FILES, CLEO_BRAND_FONT } from "./core/screens/cleoPage";
export type { AppPageInfo, AppPageCard } from "./core/screens/cleoPage";
export { Loader, uniqueTextureId } from "./graphics/loader";
export type { TextureLoadReport, UnresolvedTexture } from "./graphics/loader";
// The pure (no DOM, no GL) half of model import, so Studio can run it inside a Web Worker.
// Pair with Loader.assembleAssimpModels, which does the GL half on the main thread.
export { parseAssimpFiles, parseResultTransferables, convertToGltf2FromFiles, readAssimpTextureSlots } from "./graphics/utils/assimpLoader";
export type { AssimpParseResult, AssimpTextureSlots, ParsedMesh, OutputMaterial } from "./graphics/utils/assimpLoader";
export { readFbxTextures, isBinaryFbx, fbxBaseName } from "./graphics/utils/fbxEmbedded";
export type { FbxTextureInfo, FbxEmbeddedImage, FbxMaterialTextures } from "./graphics/utils/fbxEmbedded";
// Import tools for morphs: the weld that carries them, and an FBX's blend-shape names and animation.
export { weldWithMorphs, completeMorphNormals, type WeldedMesh } from "./animation/morphImport";
export { readFbxBlendShapes, applyFbxBlendShapes, applyFbxTakes, channelMorphNames, fbxMeshFor, fbxMorphTargetsFor, FBX_TICKS_PER_SECOND } from "./graphics/utils/fbxBlendShapes";
export type { FbxBlendShapeInfo, FbxBlendShapeMesh, FbxBlendShapeChannel, FbxBlendShapeTake, FbxShapeDeltas } from "./graphics/utils/fbxBlendShapes";
export { GLTFLoader } from "./graphics/utils/gltfLoader";
export type { GltfParseResult, GltfMeshDescriptor, GltfMaterialDescriptor, GltfImageSource } from "./graphics/utils/gltfLoader";
// The import rules every model route runs (graphics/utils/importMaterialRules.ts), and the pieces they are made of.
export { applyImportRules, factsWanted, bakesWanted, headerFacts, isGlassName, findOpacitySidecar } from "./graphics/utils/importMaterialRules";
export type { ImportNote, ImportRule, ImportRoute, MaterialSource, ImportFacts, BakeRequest, BakeResult } from "./graphics/utils/importMaterialRules";
export { refineImportedMaterials, browserImageCodec } from "./graphics/utils/importMaterials";
export type { ImageCodec } from "./graphics/utils/importMaterials";
export { readMtl } from "./graphics/utils/mtlReader";
export type { MtlLibrary, MtlMaterial } from "./graphics/utils/mtlReader";
export { materialFromDescriptor } from "./graphics/utils/materialFromDescriptor";
export { coverageMapsOf, masksOpacity, masksCutout, COVERAGE_BITS } from "./graphics/materialCoverage";
// Which shader programs an application draws with, read off its scenes at publish
// (features/publish/collectProgramUsage.ts).
export { createProgramUsage, usageFromSceneJson, usageFromRenderSettings, usageFromScriptSources, castsShadows, programsFor, PROGRAM_CLASS } from "./graphics/programUsage";
export type { ProgramUsage } from "./graphics/programUsage";
export { effectsNamedIn, effectsShippedIn, SWITCHABLE_EFFECTS } from "./graphics/render/switchableEffects";
export type { SwitchableEffect } from "./graphics/render/switchableEffects";
export { MAX_SORTED_PARTICLES } from "./graphics/particles/particleRenderer";
// Rendering a sequence to video, offline (sequencer/movie/).
export {
    renderMovie, type MovieEngine, type MovieRenderOptions, type MovieFrame, type MovieSink, type MovieProgress,
    type MovieResult, type MovieEndReason, type MovieRunControls,
} from "./sequencer/movie/renderMovie";
export { beginMovieEngine, type MovieEngineHandle, type MovieEngineOptions } from "./sequencer/movie/movieEngine";
export { movieRenderSettings, maxStillSettings, MAX_STILL, type MovieQuality, type StillFrame } from "./sequencer/movie/movieSettings";
export { MAX_NODE_QUALITY, type NodeQualityOverride } from "./graphics/render/nodeQuality";
// One frame captured the way a movie frame is: full detail, nothing of Studio in it (a project's cover).
export {
    renderStill, captureStill, StillCancelledError,
    type StillEngine, type StillOptions, type StillProgress, type CaptureStillOptions,
} from "./sequencer/movie/renderStill";
export {
    frameRateOf, framesPerSecond, frameStart, frameTimestampUs, frameDurationUs, sampleTime, sampleJitter,
    shutterFromAngle, frameCountFor, type FrameRate, type SampleSettings,
} from "./sequencer/movie/movieTiming";

// The runtime reads model files and compiles script source through what is installed here, rather than
// importing the tools itself (graphics/model.ts, core/scripting/scriptRuntime.ts).
// Every optional feature, installed: Studio, Play in window and the tests run the whole engine.
import "./modules/all";
import { Loader as ModelFileLoader } from "./graphics/loader";
import { setModelFileImporter } from "./graphics/model";
import { setScriptTranspiler } from "./core/scripting/scriptRuntime";
import { sucraseTranspiler } from "./core/scripting/sucraseTranspiler";
setModelFileImporter(ModelFileLoader);
setScriptTranspiler(sucraseTranspiler);

// What a user script's `import { ... } from 'cleo'` resolves to wherever the full engine runs: the barrel's
// own namespace, over the runtime's. Must stay the LAST statement -- the self-import only works once every
// re-export above has been evaluated.
import * as CleoAPI from "./cleo";
import { registerScriptModule as register } from "./core/scripting/scriptRuntime";
register('cleo', CleoAPI);
