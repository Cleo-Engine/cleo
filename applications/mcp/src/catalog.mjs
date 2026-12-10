// @ts-check
// What Studio's Add catalog and asset libraries hold, as the tools name them. Plain data with no
// imports: Studio's suite reads this file and fails when it drifts from the real catalog
// (applications/studio/tests/agentCatalog.test.ts checks it against ADD_ITEMS and the asset.list kinds).

/** Every Add-catalog id a scene_edit create takes as `type`, by the catalog's own categories. */
export const ADD_TYPES = {
    gameplay: ['empty', 'character', 'controller', 'playerSpawn', 'sequence', 'navMesh'],
    cameras: ['perspectiveCamera', 'orthographicCamera', 'cameraRig'],
    lights: ['directionalLight', 'pointLight', 'spotlight', 'areaLight', 'skyLight'],
    audio: ['spatialSound', 'ambientSound', 'reverbZone', 'footsteps', 'music', 'dialogue'],
    // Studio's "2D" category (its value is still `sprites`).
    sprites: ['sprite', 'animatedSprite', 'tilemap', 'camera2D', 'room2D', 'parallaxLayer', 'characterBody2D', 'body2D', 'lightOccluder2D'],
    primitives: ['cube', 'roundedCube', 'sphere', 'geodesicSphere', 'hemisphere', 'capsule', 'cylinder', 'cone', 'frustum', 'torus',
        'pyramid', 'triangularPrism', 'hexagonalPrism', 'tetrahedron', 'octahedron', 'dodecahedron', 'icosahedron',
        'quad', 'circle', 'ring', 'triangle'],
    complex: ['ramp', 'cornerRamp', 'stairs', 'spiralStairs', 'quarterPipe', 'arch', 'doorway', 'windowWall', 'curvedWall', 'column',
        'hollowBox', 'tube', 'pipeBend', 'ladder', 'railing', 'spring', 'torusKnot', 'gear', 'star'],
    environment: ['skybox', 'skyAtmosphere', 'lightProbe', 'exposureVolume', 'giVolume', 'volumetricFog', 'occlusionVolume', 'volumetricClouds', 'landscape'],
    effects: ['decal', 'particleSystem', 'forceField'],
    simulation: ['collider', 'trigger', 'waterVolume', 'wind', 'weather', 'vehicle', 'cloth'],
    ui: ['uiCanvas', 'uiWorldRoot', 'uiStackColumn', 'uiStackRow', 'uiSpacer', 'uiGrid', 'uiScroll', 'uiList', 'uiPanel', 'uiText', 'uiImage', 'uiButton', 'uiProgressBar', 'uiSlider', 'uiToggle', 'uiTextInput', 'uiKeyCapture',
        'uiMenu', 'uiDialog', 'uiLabelSlider', 'uiLabelToggle', 'uiLabelBar'],
};

/**
 * The Add-catalog ids whose feature is experimental (src/modules/catalog.ts FeatureDef.experimental): they work,
 * but their settings and look may still change between versions. Studio's suite checks the list against it.
 */
export const EXPERIMENTAL_TYPES = ['waterVolume', 'cloth'];

/** The types a 2D scene is built from (its physics, camera and world). 3D meshes are not drawn there; lights light its lit sprites and layers. */
export const TYPES_2D = ['camera2D', 'sprite', 'animatedSprite', 'tilemap', 'characterBody2D', 'body2D', 'lightOccluder2D', 'room2D', 'parallaxLayer', 'trigger',
    'pointLight', 'spotlight', 'directionalLight'];

/** Every id, flat. */
export const ALL_ADD_TYPES = Object.values(ADD_TYPES).flat();

/** The `type` field's text: grouped, so an agent finds the right kind of thing without a lookup. */
export function addTypesText() {
    return Object.entries(ADD_TYPES).map(([cat, ids]) => `${cat}: ${ids.join(', ')}`).join('; ')
        + `. A 2D scene: the sprites types, ${TYPES_2D.filter(t => !ADD_TYPES.sprites.includes(t)).join(', ')}.`
        + ` Experimental (they work, but may change): ${EXPERIMENTAL_TYPES.join(', ')}.`;
}

/** The asset libraries asset_list reads, by the names it takes as `kind`. */
export const ASSET_KINDS = [
    'template', 'model', 'material', 'terrainMaterial', 'script', 'animation', 'animationField', 'animController',
    'rig', 'aiBrain', 'particleSystem', 'sequence', 'surface', 'music', 'dialogue', 'sound', 'texture', 'tileset',
    'spriteAnim',
];
