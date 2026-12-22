// The class of every program-table entry, apart from programUsage.ts so the renderer can read it without that
// module's imports (particles, weather, water): a published application ships its `core` programs and the `feature`
// ones it uses (programUsage.ts), and Studio's lazy boot (ProgramRegistry.lazy) builds the `core` and `editor` ones.

/**
 * How a program-table entry is decided: `core` always ships; `feature` ships when a scene or setting
 * uses it (programUsage.ts programsFor); `editor` never ships (debug views, gizmos, thumbnails).
 */
export const PROGRAM_CLASS: Readonly<Record<string, 'core' | 'feature' | 'editor'>> = {
    // Boot and every frame: the targets, IBL bakes, the deferred resolve, presentation.
    screen: 'core', present: 'core', composer: 'core', brdf: 'core', irradiance: 'core', prefilter: 'core', prefilterOct: 'feature',
    skybox: 'core', deferredLighting: 'core', shadowMap: 'core', basic: 'core', basicGeometry: 'core',
    // The default attribute layout foliage and other instanced meshes are initialised from.
    blinn_phongGeometry: 'core',
    bloom: 'feature', bloomDownsample: 'feature', bloomUpsample: 'feature', exposureMeter: 'feature',
    basicSkinned: 'feature', basicGeometrySkinned: 'feature',
    blinn_phong: 'feature', blinn_phongSkinned: 'feature', blinn_phongGeometrySkinned: 'feature',
    blinn_phongGeometryInstanced: 'feature',
    pbr: 'feature', pbrSkinned: 'feature', pbrGeometry: 'feature', pbrGeometrySkinned: 'feature',
    pbrGeometryInstanced: 'feature',
    cel: 'feature', celSkinned: 'feature', celInstanced: 'feature',
    terrain: 'feature', terrainGeometry: 'feature', terrainForward: 'feature', foliageBillboardInstanced: 'feature', occlusionBox: 'core',
    foliageImpostorInstanced: 'feature', shadowMapImpostorInstanced: 'feature',
    // A sprite effect's sun shadow (render/shadows.ts): with a sprite effect that casts one.
    shadowMapCard: 'feature',
    // Point Clouds and Gaussian Splats (render/pointClouds.ts, render/splats.ts): with a node of theirs.
    pointCloud: 'feature', pointCloudForward: 'feature', pointCloudEdl: 'feature',
    splatDraw: 'feature', splatColor: 'feature',
    // Volume Scans (render/volumeScans.ts): with a node of theirs.
    volumeScan: 'feature',
    // Map Tiles (render/mapTiles.ts): with a node of theirs.
    mapTile: 'feature', mapTileForward: 'feature', mapTileCover: 'feature', mapTileComposite: 'feature',
    // Element Models' edges (render/elementEdges.ts): with an Element Model.
    elementEdges: 'feature', elementEdgesPost: 'feature',
    // Lines, trails and 2D shapes (render/ribbons.ts): with a node of theirs.
    ribbon: 'feature', ribbonLit: 'feature',
    // The pass that joins a Wide Camera's picture (render/wideView.ts): with one in the scene.
    wideResolve: 'feature',
    tilemap: 'feature',
    ssil: 'feature', ssilTemporal: 'feature', ssilBlur: 'feature', ssilHistory: 'feature',
    ssr: 'feature', ssrResolve: 'feature', ssrTemporal: 'feature',
    // The Subsurface extra's screen-space scattering (render/subsurface.ts): with a Subsurface material.
    subsurfaceBlur: 'feature', subsurfaceComposite: 'feature',
    shadowMapSkinned: 'feature', shadowMapInstanced: 'feature', shadowMapInstancedCutout: 'feature',
    shadowMapCutout: 'feature', shadowMapSkinnedCutout: 'feature', shadowMapBasicCutout: 'feature',
    shadowMapBasicSkinnedCutout: 'feature',
    translucentShadow: 'feature', translucentShadowSkinned: 'feature', translucentShadowBasic: 'feature',
    translucentShadowBasicSkinned: 'feature', shadowCaustic: 'feature', shadowCausticSkinned: 'feature',
    volumetricClouds: 'feature', cloudNoiseBake: 'feature', cloudTemporalResolve: 'feature', cloudUpsample: 'feature',
    skyAtmosphere: 'feature', skyProject: 'feature', skyFog: 'feature', godRays: 'feature',
    chromaticAberration: 'feature', dofCoc: 'feature', dofGather: 'feature', dofComposite: 'feature',
    lensFlare: 'feature', lensFlareComposite: 'feature', vignette: 'feature', filmGrain: 'feature',
    localExposureLum: 'feature', localExposureDown: 'feature',
    volumetricFogInject: 'feature', volumetricFogIntegrate: 'feature', volumetricFogApply: 'feature',
    // The fog the transparents are seen through: with either fog (render/transparentFog.ts).
    transparentFogBuild: 'feature',
    giReduce: 'feature', giVisibility: 'feature', giRadiance: 'feature', giIntegrate: 'feature', giResolve: 'feature',
    giAmbientCube: 'feature',
    giRescale: 'feature',
    giStateStamp: 'feature',
    giProbeOverlay: 'editor',
    // A GI Volume's baked lighting maps: only Studio bakes them (render/gi/giSystem.ts gatherLightmap).
    lightmapRadiance: 'editor', lightmapReduce: 'editor',
    // A custom material's cubemap uniform, wrapped from its panorama (render/panoramaCubes.ts).
    panoramaCube: 'feature',
    taaResolve: 'feature', taaSharpen: 'feature', fxaa: 'feature',
    motionBlurVelocity: 'feature', motionBlurTileMax: 'feature', motionBlurNeighborMax: 'feature', motionBlur: 'feature',
    objectVelocity: 'feature', objectVelocitySkinned: 'feature', objectVelocityBasicSkinned: 'feature',
    decalSurface: 'feature', decalResolve: 'feature', decalColor: 'feature',
    fluidVolume: 'feature', fluidVolumeResolve: 'feature', fluidVolumeComposite: 'feature',
    spriteLit: 'feature', sprite: 'feature', pixelUpscale: 'feature', water: 'feature', waterUnderwater: 'feature',
    // A lit tilemap layer (TilemapLayerConfig.lit), in a 2D scene's flat frame.
    tilemapLit: 'feature',
    // The live waves on running water (render/waterWaves.ts): compiled with the surface they are drawn on.
    waterWaveField: 'feature', waterWaveAdvect: 'feature', waterWaveStep: 'feature',
    waterFlowGround: 'feature', waterFlowShift: 'feature', waterFlowAdvect: 'feature', waterFlowLimit: 'feature',
    waterFlowDepth: 'feature', waterFlowAccelerate: 'feature', waterFlowWaves: 'feature', waterFlowSurface: 'feature',
    particleSim: 'feature', particleBillboard: 'feature', particleMesh: 'feature', particleSort: 'feature',
    basicInstanced: 'editor', probePreview: 'editor', overlayComposite: 'editor', debugView: 'editor',
    shadowDebug: 'editor', overdraw: 'editor', overdrawInstanced: 'editor', grid: 'editor', referenceBackdrop: 'editor', outline: 'editor', outlinePost: 'editor', outlineDistance: 'editor',
    // Movies are rendered in Studio (sequencer/movie/), never by a published application.
    movieAccumulate: 'editor',
};
