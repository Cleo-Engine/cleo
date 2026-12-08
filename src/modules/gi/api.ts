// What the Global illumination feature adds to the engine API (scripts' `import { ... } from 'cleo'`, and the full barrel
// src/cleo.ts). The runtime barrel src/cleoCore.ts leaves these out: a published game loads the feature as a chunk.
export { GIVolumeNode, DEFAULT_OCCLUSION_MAPS, parseOcclusionMaps, GI_RAY_COUNTS, GI_CAPTURE_RESOLUTIONS, MIN_GI_PROBES_PER_AXIS, MAX_GI_PROBES_PER_AXIS, MAX_GI_PROBE_INSET, DEFAULT_NEW_GI_PROBE_INSET } from "../../core/scene/nodes/giVolumeNode";
export type { GiRayCount, GiCaptureResolution, GiVolumeOptions, OcclusionMapSettings } from "../../core/scene/nodes/giVolumeNode";
export { encodeGiBake, decodeGiBake, GiBakeFormatError, GI_BAKE_VERSION, GI_BAKE_MIN_VERSION } from "../../graphics/render/gi/giBakeFormat";

// Baked occlusion maps (graphics/bake/): what Studio's bake runs (its workers import these modules by path).
export { giMoves } from "../../graphics/render/gi/giMotion";
export type { OcclusionStatus } from "../../graphics/render/gi/occlusionMaps";
export { buildBakeBvh, BakeTracer } from "../../graphics/bake/bakeBvh";
export type { BakeTriangles, BakeBvhData, RayOwner } from "../../graphics/bake/bakeBvh";
export { rasterizeUv, lightmapOverlap } from "../../graphics/bake/uvRaster";
export { bakeOcclusion, receiverResolution, surfaceAreas } from "../../graphics/bake/occlusionBake";
export { packAtlas } from "../../graphics/bake/atlasPack";
export { encodeOcclusionBake, decodeOcclusionBake, occlusionSignature, geometryKey, OCCLUSION_BAKE_VERSION } from "../../graphics/bake/occlusionBakeFormat";
export type { OcclusionBake, OcclusionEntry, OcclusionUnwrap } from "../../graphics/bake/occlusionBakeFormat";
export { applyLightmapUnwrap } from "../../graphics/bake/lightmapUnwrapApply";
