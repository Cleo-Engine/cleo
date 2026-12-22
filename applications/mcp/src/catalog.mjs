// @ts-check
// What Studio's Add catalog and asset libraries hold, as the tools name them. Plain data with no
// imports: Studio's suite reads this file and fails when it drifts from the real catalog
// (applications/studio/tests/agentCatalog.test.ts checks it against ADD_ITEMS and the asset.list kinds).

/** Every Add-catalog id a scene_edit create takes as `type`, by the catalog's own categories. */
export const ADD_TYPES = {
    gameplay: ['empty', 'character', 'controller', 'startPoint', 'face', 'sequence', 'navMesh'],
    cameras: ['perspectiveCamera', 'orthographicCamera', 'physicalCamera', 'wideCamera', 'cameraRig'],
    lights: ['directionalLight', 'pointLight', 'spotlight', 'areaLight', 'skyLight'],
    audio: ['spatialSound', 'ambientSound', 'videoScreen', 'video', 'reverbZone', 'listener', 'footsteps', 'music', 'dialogue'],
    // Studio's "2D" category (its value is still `sprites`).
    sprites: ['sprite', 'animatedSprite', 'tilemap', 'camera2D', 'room2D', 'parallaxLayer', 'characterBody2D', 'body2D', 'lightOccluder2D',
        'rect2D', 'roundRect2D', 'ellipse2D', 'capsule2D', 'ring2D', 'star2D', 'polygon2D', 'freeform2D'],
    primitives: ['cube', 'roundedCube', 'sphere', 'geodesicSphere', 'hemisphere', 'capsule', 'cylinder', 'cone', 'frustum', 'torus',
        'pyramid', 'triangularPrism', 'hexagonalPrism', 'tetrahedron', 'octahedron', 'dodecahedron', 'icosahedron',
        'quad', 'circle', 'ring', 'triangle'],
    complex: ['instancedModel', 'ramp', 'cornerRamp', 'stairs', 'spiralStairs', 'quarterPipe', 'arch', 'doorway', 'windowWall', 'curvedWall', 'column',
        'hollowBox', 'tube', 'pipeBend', 'ladder', 'railing', 'spring', 'torusKnot', 'gear', 'star'],
    environment: ['skybox', 'skyAtmosphere', 'lightProbe', 'exposureVolume', 'giVolume', 'volumetricFog', 'occlusionVolume', 'volumetricClouds', 'landscape'],
    effects: ['decal', 'particleSystem', 'spriteEffect', 'forceField', 'line', 'engineTrail', 'bladeTrail', 'dashTrail', 'shotTrail'],
    simulation: ['collider', 'trigger', 'waterVolume', 'wind', 'weather', 'vehicle', 'joint', 'cloth'],
    data: ['dataBinding', 'pointCloud', 'splats', 'boundModel', 'boundElementModel', 'boundSkybox', 'volumeScan'],
    ui: ['uiCanvas', 'uiWorldRoot', 'uiStackColumn', 'uiStackRow', 'uiSpacer', 'uiGrid', 'uiScroll', 'uiList', 'uiPanel', 'uiText', 'uiImage', 'uiButton', 'uiProgressBar', 'uiSlider', 'uiToggle', 'uiTextInput', 'uiKeyCapture',
        'uiMenu', 'uiDialog', 'uiLabelSlider', 'uiLabelToggle', 'uiLabelBar', 'uiVideo'],
};

/**
 * The Add-catalog ids whose feature is experimental (src/modules/catalog.ts FeatureDef.experimental): they work,
 * but their settings and look may still change between versions. Studio's suite checks the list against it.
 */
export const EXPERIMENTAL_TYPES = ['waterVolume', 'cloth', 'videoScreen', 'video', 'uiVideo'];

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
    'template', 'model', 'material', 'terrainMaterial', 'script', 'animation', 'animationField', 'motionDatabase', 'animController',
    'rig', 'aiBrain', 'particleSystem', 'spriteEffect', 'sequence', 'surface', 'music', 'dialogue', 'sound', 'texture', 'tileset',
    'spriteAnim', 'face', 'boneMask',
    // Poses: listed and read; they are posed by hand in the skeleton's tab.
    'pose',
    // Scans: listed and read (their summary and size), never written: their points come only from an import.
    'pointCloud', 'splats', 'volumeScan',
    // Videos: listed and read (size, length, codecs, captions), never written: the file comes only from an import.
    'video',
];

/**
 * The kinds asset_write makes and changes as data (Studio: agentBridge/assetCodecs.ts CODECS). Textures and sounds
 * come from asset_import; asset_write edits their settings.
 */
export const WRITABLE_KINDS = [
    'music', 'dialogue', 'aiBrain', 'particleSystem', 'spriteEffect', 'sequence', 'spriteAnim', 'surface', 'tileset', 'terrainMaterial',
    'animController', 'animationField', 'motionDatabase', 'texture', 'sound', 'face', 'boneMask',
];

/** What a node links by kind: scene_edit `assets` and asset_write `assignTo` (Studio: assetCodecs.ts LINKS). */
export const LINK_KINDS = [
    'tileset', 'sequence', 'particleSystem', 'spriteEffect', 'spriteAnim', 'music', 'dialogue', 'aiBrain', 'surface', 'model', 'playerTemplate', 'face', 'animController',
];

/**
 * The `type` field's text in brief: every category, the shape lists (primitives, complex) by a few examples and
 * their count. Every tool's schema rides on every request; the unknown-type error names the closest ids, and
 * docs/reference/node-types.md has them all.
 */
export function addTypesBrief() {
    const SHORT = { primitives: 6, complex: 6 };
    return Object.entries(ADD_TYPES).map(([cat, ids]) => {
        const n = /** @type {Record<string, number>} */ (SHORT)[cat];
        // Studio's "Logic" category: its value is still `gameplay`.
        const name = cat === 'gameplay' ? 'logic' : cat;
        return n && ids.length > n ? `${name}: ${ids.slice(0, n).join(', ')}… (${ids.length})` : `${name}: ${ids.join(', ')}`;
    }).join('; ') + `. Experimental: ${EXPERIMENTAL_TYPES.join(', ')}.`;
}

/** The project tool's sections (Studio: agentBridge/project.ts SECTIONS). */
export const PROJECT_SECTIONS = [
    'input', 'layers', 'physics', 'audio', 'render', 'uiTheme', 'strings', 'autoloads', 'twoD', 'splash', 'identity', 'data', 'saves', 'renderLayers', 'netsync', 'features',
    'embed', 'publish',
];

/**
 * Example projects not offered to agents as code to copy (engine_api and the resources leave them out): Flux moves its
 * opponent, its ball and its camera shake in scripts, where an application uses the engine's brains, physics and rig.
 */
export const UNOFFERED_EXAMPLES = ['flux'];
