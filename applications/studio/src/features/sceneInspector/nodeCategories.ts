import type { NodeType } from 'cleo'
import type { IconCategory } from '@cleo/app-kit/ui/iconCategories'
import type { AddCategory, AddItem } from './addCatalog'

// What colour a node's icon takes, by what the node is (app-kit ui/iconCategories.ts): the scene tree, the Graph view,
// the Add palette and menus, the viewport badges and the node's own inspector card all ask here, and the asset kinds
// (assets/assetKinds.ts) share the palette, so a Sound node and the sound it plays are the same pink.
//
// A light's icon shows the light's own colour where there is a light to ask (useLightTints, the viewport badge);
// `light` is its colour where there is not.

/** Every node type's category. A Record over the union, so a new node type cannot be added without one. */
export const NODE_CATEGORY: Record<NodeType, IconCategory> = {
  // Logic (the `gameplay` category)
  node: 'gameplay', character: 'gameplay', controller: 'gameplay', startPoint: 'gameplay', navMesh: 'gameplay',
  // Cameras & cinematics
  camera: 'cinematics', physicalCamera: 'cinematics', wideCamera: 'cinematics', cameraRig: 'cinematics', sequence: 'cinematics', video: 'cinematics',
  // Lights
  light: 'light',
  // Animation
  face: 'animation',
  // Audio
  sound: 'audio', reverbZone: 'audio', listener: 'audio', footsteps: 'audio', music: 'audio', dialogue: 'audio',
  // Environment: the sky and its light, probes and volumes, the ground, the weather, water
  skyLight: 'environment', lightProbe: 'environment', giVolume: 'environment', exposureVolume: 'environment',
  occlusionVolume: 'environment', volumetricFog: 'environment', skybox: 'environment', skyAtmosphere: 'environment',
  volumetricClouds: 'environment', landscape: 'environment', wind: 'environment', weather: 'environment',
  waterVolume: 'environment', fluidVolume: 'environment',
  // Geometry
  model: 'geometry', instancedModel: 'geometry', lodGroup: 'geometry', elementModel: 'geometry', line: 'geometry',
  // Scans: drawn things, as an Element Model is, whatever palette group adds them
  pointCloud: 'geometry', splats: 'geometry',
  volumeScan: 'geometry', mapTiles: 'geometry',
  // Effects
  decal: 'effects', particleSystem: 'effects', spriteEffect: 'effects', forceField: 'effects', trail: 'effects',
  // Physics
  collider: 'physics', trigger: 'physics', cloth: 'physics', vehicle: 'physics', wheel: 'physics', joint: 'physics',
  // Live data: logic, as scripts are
  dataBinding: 'gameplay',
  // 2D
  sprite: 'twoD', animatedSprite: 'twoD', tilemap: 'twoD', tileStamp: 'twoD', camera2D: 'twoD', room2D: 'twoD', parallaxLayer: 'twoD',
  characterBody2D: 'twoD', body2D: 'twoD', lightOccluder2D: 'twoD', shape2D: 'twoD', area2D: 'twoD',
  // UI
  uiRoot: 'ui', uiPanel: 'ui', uiText: 'ui', uiImage: 'ui', uiButton: 'ui', uiStack: 'ui', uiSpacer: 'ui', uiGrid: 'ui',
  uiScroll: 'ui', uiList: 'ui', uiProgressBar: 'ui', uiSlider: 'ui', uiToggle: 'ui', uiTextInput: 'ui', uiKeyCapture: 'ui',
  uiVideo: 'ui',
}

/** A node type's category; a type this build does not know (an old save, a feature's) reads as Logic. */
export const nodeCategoryOf = (type: string): IconCategory =>
  NODE_CATEGORY[type as NodeType] ?? 'gameplay'

/** The category of what an Add palette's group holds, by default (see ADD_ITEM_CATEGORY for the exceptions). */
const ADD_GROUP_CATEGORY: Record<AddCategory, IconCategory> = {
  gameplay: 'gameplay', cameras: 'cinematics', lights: 'light', audio: 'audio', sprites: 'twoD',
  primitives: 'geometry', complex: 'geometry', environment: 'environment', effects: 'effects', simulation: 'physics', data: 'gameplay',
  uiLayout: 'ui', uiCore: 'ui', uiWidgets: 'ui', uiPresets: 'ui',
}

/**
 * Add items whose node is not of their palette group's category: the palette groups by where you look for a thing
 * (the Sky Light beside the lights, Wind with the simulations), the colour says what the node IS, as the tree does.
 */
export const ADD_ITEM_CATEGORY: Readonly<Record<string, IconCategory>> = {
  skyLight: 'environment',
  waterVolume: 'environment',
  wind: 'environment',
  weather: 'environment',
  sequence: 'cinematics',
  video: 'cinematics',
  videoScreen: 'cinematics',
  trigger: 'physics',
  pointCloud: 'geometry',
  splats: 'geometry',
}

/** The colour an Add palette group's own icon (the palette's rail) takes: what most of the group adds. */
export const addGroupColour = (category: AddCategory): IconCategory => ADD_GROUP_CATEGORY[category]

/** The colour an Add palette item's icon takes: the category of the node it adds. */
export const addItemCategory = (item: Pick<AddItem, 'id' | 'category'>): IconCategory =>
  ADD_ITEM_CATEGORY[item.id] ?? ADD_GROUP_CATEGORY[item.category]
