/**
 * The node type registry: the discriminator every serialized node carries in its `type` field.
 *
 * Must stay a leaf with no imports — it sits at the bottom of a module graph full of cycles.
 * The string values are persisted in saved scenes and compared as literals by Studio: adding one is
 * safe, renaming one is not.
 */


export type NodeType = 'node' | 'model' | 'instancedModel' | 'light' | 'lightProbe' | 'skybox' | 'camera' | 'physicalCamera' | 'wideCamera' | 'sprite' | 'animatedSprite' | 'landscape' | 'tilemap' | 'volumetricClouds' | 'skyAtmosphere' | 'skyLight' | 'wind' | 'weather' | 'lodGroup' | 'cameraRig' | 'sound' | 'character' | 'controller' | 'navMesh' | 'decal'
  | 'particleSystem' | 'spriteEffect' | 'forceField' | 'waterVolume' | 'occlusionVolume' | 'exposureVolume' | 'volumetricFog' | 'fluidVolume' | 'cloth' | 'giVolume'
  | 'reverbZone' | 'listener' | 'footsteps' | 'music' | 'dialogue' | 'face'
  | 'sequence'
  | 'camera2D' | 'room2D' | 'parallaxLayer' | 'lightOccluder2D' | 'characterBody2D' | 'body2D' | 'area2D' | 'tileStamp'
  | 'collider' | 'trigger' | 'vehicle' | 'wheel' | 'joint' | 'startPoint'
  | 'line' | 'trail' | 'shape2D'
  | 'dataBinding' | 'elementModel' | 'pointCloud' | 'splats' | 'volumeScan' | 'mapTiles' | 'video'
  | 'uiRoot' | 'uiPanel' | 'uiText' | 'uiImage' | 'uiButton' | 'uiStack' | 'uiSpacer' | 'uiGrid' | 'uiScroll' | 'uiList'
  | 'uiProgressBar' | 'uiSlider' | 'uiToggle' | 'uiTextInput' | 'uiKeyCapture' | 'uiVideo';

/** The UI node family — every type whose layout is resolved by the scene's UI pass. */
const UI_NODE_TYPES: ReadonlySet<string> = new Set<NodeType>([
  'uiRoot', 'uiPanel', 'uiText', 'uiImage', 'uiButton', 'uiStack', 'uiSpacer', 'uiGrid', 'uiScroll', 'uiList',
  'uiProgressBar', 'uiSlider', 'uiToggle', 'uiTextInput', 'uiKeyCapture', 'uiVideo',
]);

/** Whether a serialized `type` string belongs to the UI family. */
export function isUINodeType(type: string): boolean { return UI_NODE_TYPES.has(type); }

/**
 * Whether a node `type` is a 3D camera a scene renders through: a Camera, or a Physical Camera or a Wide Camera (which extend it).
 * Not a Camera 2D, which has its own type and its own rules.
 */
export function isCameraType(type: unknown): boolean { return type === 'camera' || type === 'physicalCamera' || type === 'wideCamera'; }

// Guards for node classes that live in optional features (src/modules/<id>): the core asks by type rather than with
// `instanceof`, which would import the class and so the feature into every application.
import type { CharacterBody2DNode } from './characterBody2DNode';
import type { PhysicalCameraNode } from './physicalCameraNode';
import type { Camera2DNode } from './camera2DNode';
import type { VehicleNode } from './vehicleNode';
import type { JointNode } from './jointNode';

/** A 2D character body (feature `physics2d`). */
export function isCharacterBody2D(node: unknown): node is CharacterBody2DNode {
  return (node as { nodeType?: unknown } | null | undefined)?.nodeType === 'characterBody2D';
}

/** A 2D camera (feature `world2d`). */
export function isCamera2D(node: unknown): node is Camera2DNode {
  return (node as { nodeType?: unknown } | null | undefined)?.nodeType === 'camera2D';
}

/**
 * A physical camera (PhysicalCameraNode): asked by type so the renderer's passes need not import the node. Takes a
 * node or a script's proxy of one alike.
 */
export function isPhysicalCamera(node: unknown): node is PhysicalCameraNode {
  return (node as { nodeType?: unknown } | null | undefined)?.nodeType === 'physicalCamera';
}

/** A vehicle (feature `vehicles`): a controller may control one. */
export function isVehicle(node: unknown): node is VehicleNode {
  return (node as { nodeType?: unknown } | null | undefined)?.nodeType === 'vehicle';
}

/** A joint (feature `joints`). */
export function isJoint(node: unknown): node is JointNode {
  return (node as { nodeType?: unknown } | null | undefined)?.nodeType === 'joint';
}
