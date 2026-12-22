import {
  Geometry,
  Material,
  Model,
  Node,
  StartPointNode,
  ModelNode,
  LightNode,
  LightProbeNode,
  ExposureVolumeNode,
  ReverbZoneNode,
  ListenerNode,
  LineNode,
  TrailNode,
  TRAIL_PRESETS,
  DrawnShape2DNode,
  type DrawnShape2DForm,
  type DrawnShape2DOptions,
  type TrailPresetId,
  FootstepsNode,
  FaceNode,
  MusicNode,
  DialogueNode,
  GIVolumeNode,
  DEFAULT_NEW_GI_PROBE_INSET,
  VolumetricFogNode,
  DecalNode,
  DirectionalLight,
  PointLight,
  SkyboxNode,
  Skybox,
  SoundNode,
  CameraNode,
  PhysicalCameraNode,
  WideCameraNode,
  CameraRigNode,
  Camera,
  Spotlight,
  AreaLight,
  SpriteNode,
  Sprite,
  AnimatedSpriteNode,
  VolumetricCloudsNode,
  SkyAtmosphereNode,
  SkyLightNode,
  WindNode,
  WeatherNode,
  TilemapNode,
  Tilemap,
  Scene,
  Node as CleoNode,
  UINode,
  UIRootNode,
  UIPanelNode,
  UITextNode,
  UIImageNode,
  UIButtonNode,
  UIStackNode,
  UISpacerNode,
  UIGridNode,
  UIScrollNode,
  UIListNode,
  UIProgressBarNode,
  UISliderNode,
  UIToggleNode,
  UITextInputNode,
  UIKeyCaptureNode,
  CharacterNode,
  ControllerNode,
  NavMeshNode,
  ParticleSystemNode,
  SpriteEffectNode,
  ForceFieldNode,
  ClothNode,
  WaterVolumeNode,
  OcclusionVolumeNode,
  SequenceNode,
  Camera2DNode,
  Room2DNode,
  ParallaxLayerNode,
  CharacterBody2DNode,
  Body2DNode,
  LightOccluder2DNode,
  ColliderNode,
  TriggerNode,
  VehicleNode,
  InstancedModelNode,
  LIGHT_UNIT,
  newLightOptions,
  lightPresetsFor,
  applyPreset,
  JointNode,
  DataBindingNode,
  PointCloudNode,
  SplatNode,
  ElementModelNode,
  VolumeScanNode,
} from 'cleo'
import type EventEmitter from '@cleo/app-kit/utils/eventEmitter'
import {
  CanvasIcon, WorldUIIcon, PanelIcon, StackIcon, SpacerIcon, GridIcon, ScrollIcon, ListIcon, TextIcon, ImageIcon,
  ButtonIcon, ProgressIcon, SliderIcon, ToggleIcon, TextInputIcon, KeyCaptureIcon, UIVideoIcon,
} from './uiIcons'
import {
  CubeIcon, RoundedCubeIcon, SphereIcon, GeodesicSphereIcon, HemisphereIcon, CylinderIcon, CapsuleIcon, ConeIcon,
  FrustumIcon, TorusIcon, PyramidIcon, TriangularPrismIcon, HexagonalPrismIcon,
  TetrahedronIcon, OctahedronIcon, DodecahedronIcon, IcosahedronIcon,
  QuadIcon, CircleIcon, RingIcon, TriangleIcon,
  RampIcon, CornerRampIcon, StairsIcon, SpiralStairsIcon, QuarterPipeIcon, ArchIcon, DoorwayIcon, WindowWallIcon,
  CurvedWallIcon, ColumnIcon, TubeIcon, HollowBoxIcon, PipeBendIcon, LadderIcon, RailingIcon,
  SpringIcon, TorusKnotIcon, GearIcon, StarIcon,
} from './primitiveIcons'
import {
  EmptyIcon, TriggerIcon, StartPointIcon, CameraIcon, WideCameraIcon, CameraRigIcon, CharacterAddIcon, ControllerAddIcon,
  DirectionalLightIcon, PointLightIcon, SpotlightIcon, AreaLightIcon, LightProbeIcon, ExposureVolumeIcon, ReverbZoneIcon, ListenerIcon, FootstepsIcon, FaceIcon, MusicIcon, DialogueIcon, GiVolumeIcon, VolumetricFogIcon,
  SpriteIcon, AnimatedSpriteIcon, TilemapIcon, NavMeshIcon,
  SkyboxIcon, SkyAtmosphereIcon, SkyLightIcon, CloudsIcon, LandscapeIcon, WindIcon, WeatherIcon,
  InstancedModelIcon, SoundIcon, AmbientSoundIcon, DecalIcon, ParticlesIcon, SpriteEffectIcon, ForceFieldIcon, WaterVolumeIcon, OcclusionVolumeIcon, ClothIcon, VehicleIcon, JointIcon, DataBindingIcon, PointCloudIcon, SplatsIcon, VolumeScanIcon, ModelIcon, ElementModelIcon,
  SequenceIcon, Camera2DIcon, Room2DIcon, ParallaxLayerIcon, CharacterBody2DIcon, Collider2DIcon, LightOccluder2DIcon, Shape2DIcon, LineIcon, TrailIcon, ColliderIcon,
  VideoIcon, VideoScreenIcon,
} from './nodeIcons'
import { BUILTIN_SHAPES, type BuiltinShapeId } from './builtinShapes'
import { uiVideoFor, videoNodeFor, videoScreenFor } from '../video/videoNodes'
import { createLandscapeNode } from '../../utils/landscapeSlots'
import { isLockedInCopy } from '../../utils/copyEditing'
import { defaultDecalMaterial } from '../../utils/materials'
import { DEFAULT_TWO_D_SETTINGS, type ProjectTwoDSettings } from '../options/projectSettings'

// The catalog of addable node types, as data rather than closures inside AddNew: the same item is created
// from the Add palette's click, a drop on the scene tree and a drop into the viewport, and the last two
// receive only the item's `id` through a DataTransfer.
export const NEW_NODE_MIME = 'text/cleo-new-node';

export type AddCategory = 'gameplay' | 'cameras' | 'lights' | 'audio' | 'sprites' | 'primitives' | 'complex'
  | 'environment' | 'effects' | 'simulation' | 'data' | 'uiLayout' | 'uiCore' | 'uiWidgets' | 'uiPresets';

// `doc` is the category's heading in the Add catalog docs, which is what its hover card shows. Literal
// keys, so the docs coverage test can check each one resolves.
export const ADD_CATEGORIES: { value: AddCategory, label: string, doc: string }[] = [
  // 'gameplay' is the Logic category: its value is kept, as 'sprites' is below, because the stored
  // cleo.addnew.category preference holds it.
  { value: 'gameplay', label: 'Logic', doc: 'studio/scene-authoring#logic' },
  { value: 'cameras', label: 'Cameras', doc: 'studio/scene-authoring#cameras' },
  { value: 'lights', label: 'Lights', doc: 'studio/scene-authoring#lights' },
  { value: 'audio', label: 'Audio & Video', doc: 'studio/scene-authoring#audio-and-video' },
  // 'sprites' is the 2D category (its value kept: the values are internal, and renaming one invalidates the
  // stored cleo.addnew.category preference). In a 3D scene it holds the sprites and tilemaps 3D also draws.
  { value: 'sprites', label: '2D', doc: 'studio/scene-authoring#2d' },
  { value: 'primitives', label: 'Primitive Geometries', doc: 'studio/scene-authoring#primitive-geometries' },
  { value: 'complex', label: 'Complex Geometries', doc: 'studio/scene-authoring#complex-geometries' },
  { value: 'environment', label: 'Environment', doc: 'studio/scene-authoring#environment' },
  { value: 'effects', label: 'Effects', doc: 'studio/scene-authoring#effects' },
  { value: 'simulation', label: 'Simulation', doc: 'studio/scene-authoring#simulation' },
  { value: 'data', label: 'Data', doc: 'studio/scene-authoring#data' },
  // UI categories: the UI Elements palette's half (see AddNew), which shows in UI mode and in a template.
  { value: 'uiLayout', label: 'Layout', doc: 'studio/scene-authoring#ui--layout' },
  { value: 'uiCore', label: 'Elements', doc: 'studio/scene-authoring#ui--elements' },
  { value: 'uiWidgets', label: 'Widgets', doc: 'studio/scene-authoring#ui--widgets' },
  { value: 'uiPresets', label: 'Presets', doc: 'studio/scene-authoring#ui--presets' },
];

/** The UI categories: the UI Elements palette's half (AddNew's `ui` scope). */
export const UI_CATEGORIES: readonly AddCategory[] = ['uiLayout', 'uiCore', 'uiWidgets', 'uiPresets'];

export interface AddContext {
  editorScene: Scene;
  eventEmitter: EventEmitter;
  /** The view the node is added in, which decides how it is made (a sprite flat or facing the camera). Absent: the scene's own dimension. */
  dimension?: AddDimension;
  /** The project's 2D defaults (pixels per unit, sprite order) a 2D node is made with. Absent: Cleo's. */
  twoD?: ProjectTwoDSettings;
  /**
   * The root of the document being edited: the scene's root, or a template tab's template root. A UI element added
   * outside any root joins a Canvas under it, or a new Canvas made there. Absent: the scene's root.
   */
  treeRoot?: Node | null;
  /** Whether placed template copies are locked here (copyLockApplies): a new element never joins a Canvas inside one. */
  copiesLock?: boolean;
}

/** Which half of the Add catalog a menu offers: the scene's categories, the UI ones, or both. */
export type AddMenuScope = 'scene' | 'ui' | 'both';

/** The view an Add menu is for. A 2D view offers the 2D items and those both views share; a 3D one, all but the 2D ones. */
export type AddDimension = '2D' | '3D';

/** The dimension a node is made for: the view's, else the scene's. */
export function addDimensionOf(ctx: Pick<AddContext, 'dimension' | 'editorScene'>): AddDimension {
  return ctx.dimension ?? (ctx.editorScene?.dimension === '2D' ? '2D' : '3D');
}

/** How a new sprite faces: flat in a 2D scene's plane ('free'), toward the camera in a 3D one. */
const spriteFacing = (ctx: AddContext): 'free' | 'spherical' => (addDimensionOf(ctx) === '2D' ? 'free' : 'spherical');

/**
 * A primitive or complex geometry's node: the shape with the default material (`Material.Default`, which is PBR),
 * drawn on both sides when it is flat so it does not vanish when orbited past.
 */
const shapeNode = (id: BuiltinShapeId): ModelNode =>
  new ModelNode(id, new Model(BUILTIN_SHAPES[id].geometry(), Material.Default({}, BUILTIN_SHAPES[id].flat ? { side: 'double' } : undefined)));

/** How far in front of the art a light added in a 2D view hangs (LightNode.height2D): a torch's pool a few tiles wide. */
export const LIGHT_HEIGHT_2D = 1.5;

/**
 * A light as `ctx`'s view makes it: in 2D, the first of its 2D presets (a torch, the moon), and a point or spot light
 * raised {@link LIGHT_HEIGHT_2D} off the art (placeAtViewCentre keeps the lift over the plane it lands on), and a
 * directional one casting no shadows until asked to.
 */
function lightFor(ctx: AddContext, node: LightNode): LightNode {
  if (addDimensionOf(ctx) !== '2D') return node;
  const presets = lightPresetsFor(node.light, '2D');
  if (presets !== lightPresetsFor(node.light)) applyPreset(node.light, presets, presets[0]);
  if (node.type !== 'directional') node.height2D = LIGHT_HEIGHT_2D;
  // A 2D sun's shadows reach across the whole view: off until asked for, as a point light's start.
  else node.castShadows = false;
  return node;
}

/** Whether `item` is offered in a `dimension` view (any view when none is given). */
export function offeredIn(item: AddItem, dimension?: AddDimension): boolean {
  return !dimension || !item.dimension || item.dimension === dimension;
}

/** The category `item` sits in, in a `dimension` view. */
export function addItemCategory(item: AddItem, dimension?: AddDimension): AddCategory {
  return dimension === '2D' && item.category2D ? item.category2D : item.category;
}

/**
 * The Add catalog's categories for a menu, each with the items it offers: the UI categories for `ui`, the others
 * for `scene`, all of them for `both`. Items `allowed` refuses (a feature the project leaves out) are dropped, and
 * so is a category left with none.
 */
export function addMenuCategories(scope: AddMenuScope, allowed: (item: AddItem) => boolean = () => true,
                                  dimension?: AddDimension): { category: (typeof ADD_CATEGORIES)[number]; items: AddItem[] }[] {
  const categories = ADD_CATEGORIES.filter(c => scope === 'both' || UI_CATEGORIES.includes(c.value) === (scope === 'ui'));
  // In a 2D view the 2D category leads: it is where most of a 2D scene comes from.
  if (dimension === '2D') categories.sort((a, b) => Number(b.value === 'sprites') - Number(a.value === 'sprites'));
  return categories
    .map(category => ({ category, items: addItemsIn(category.value, allowed, dimension) }))
    .filter(entry => entry.items.length > 0);
}

/** The items of `category` a menu for a `dimension` view offers (all views when none is given), that `allowed` keeps. */
export function addItemsIn(category: AddCategory, allowed: (item: AddItem) => boolean = () => true, dimension?: AddDimension): AddItem[] {
  return ADD_ITEMS.filter(i => addItemCategory(i, dimension) === category && offeredIn(i, dimension) && allowed(i));
}

export interface AddItem {
  id: string;
  label: string;
  /** An inline SVG glyph. Components rather than image URLs so an icon tints with its cell's text colour. */
  icon: React.ComponentType;
  category: AddCategory;
  /** Its category in a 2D view, when not `category` (a Trigger is a 2D scene's piece as much as a sensor). */
  category2D?: AddCategory;
  /** Offered only in a view of this dimension (a Collider 2D, a Landscape); absent, in both. */
  dimension?: AddDimension;
  /** False for nodes a world position is meaningless for (sky, clouds) — a viewport drop won't place them. */
  placeable?: boolean;
  /** Its docs entry, when it is not its label's row in its category's table (see {@link addItemDocKey}). */
  doc?: string;
  /** Builds the node but does NOT parent it: the caller decides where it lands. */
  create(ctx: AddContext): Promise<Node>;
}

// Only one sky at a time: adding a Skybox removes any existing Sky Atmosphere, and vice-versa.
// Use the synchronous removeNode (not the deferred Node.remove) per the EngineContext caveat.
//
// Only the USER's skies. The asset tabs (template, model, rig, clip...) draw their preview background with
// an editor-owned `__editor__skybox`, and `scene.skybox` is simply the last SkyboxNode the traversal met —
// so reading it here deleted the preview sky, and recorded that as an undo step. Exported for tests.
export function removeExistingSky(ctx: Pick<AddContext, 'editorScene' | 'eventEmitter'>, kind: 'skybox' | 'skyAtmosphere') {
  const Other = kind === 'skybox' ? SkyAtmosphereNode : SkyboxNode;
  const doomed = [...ctx.editorScene.nodes].filter(n => n instanceof Other && !n.isEditorOwned);
  if (doomed.length === 0) return;
  for (const sky of doomed) ctx.editorScene.removeNode(sky);
  ctx.eventEmitter.emit('SCENE_CHANGED');
}

/** One entry a Shape 2D form: the same node, its Shape row changes it after. */
const shape2DItem = (id: string, label: string, form: DrawnShape2DForm, size: [number, number], options: DrawnShape2DOptions = {}): AddItem => ({
  id, label, icon: Shape2DIcon, category: 'sprites', dimension: '2D',
  create: async () => new DrawnShape2DNode(label.toLowerCase(), { form, size, ...options }),
});
const SHAPES_2D: AddItem[] = [
  shape2DItem('rect2D', 'Rectangle', 'rectangle', [2, 1]),
  shape2DItem('roundRect2D', 'Rounded Rectangle', 'roundedRectangle', [2, 1]),
  shape2DItem('ellipse2D', 'Ellipse', 'ellipse', [1, 1]),
  shape2DItem('capsule2D', 'Capsule 2D', 'capsule', [2, 1]),
  shape2DItem('ring2D', 'Ring 2D', 'ring', [1, 1], { innerRadius: 0.7 }),
  shape2DItem('star2D', 'Star 2D', 'star', [1, 1]),
  shape2DItem('polygon2D', 'Regular Polygon', 'regular', [1, 1], { sides: 6 }),
  // Drawn corner by corner in the viewport; starts as a hill.
  shape2DItem('freeform2D', 'Free Polygon', 'polygon', [1, 1], { points: [-2, -0.5, 2, -0.5, 2, 0, 1, 0.5, 0, 0.7, -1, 0.5, -2, 0] }),
];

/** One entry a trail preset: the same node, every row free to change after. */
const trailItem = (id: string, preset: TrailPresetId): AddItem => {
  const { label, dimension, options } = TRAIL_PRESETS[preset];
  return { id, label, icon: TrailIcon, category: 'effects', dimension, create: async () => new TrailNode(label.toLowerCase(), options) };
};

export const ADD_ITEMS: AddItem[] = [
  {
    id: 'empty', label: 'Empty', icon: EmptyIcon, category: 'gameplay',
    create: async () => new Node('node'),
  },

  // The reconciler adds the frustum gizmo (__debug__CameraModel) from the CameraNode itself.
  {
    id: 'perspectiveCamera', label: 'Perspective', icon: CameraIcon, category: 'cameras', dimension: '3D',
    create: async () => {
      const cameraNode = new CameraNode('camera', new Camera({ type: 'perspective' }));
      cameraNode.active = true;
      return cameraNode;
    },
  },
  {
    id: 'orthographicCamera', label: 'Orthographic', icon: CameraIcon, category: 'cameras', dimension: '3D',
    create: async () => {
      const cameraNode = new CameraNode('camera', new Camera({ type: 'orthographic' }));
      cameraNode.active = true;
      return cameraNode;
    },
  },
  // Authored as a real camera: a full-frame body, a 35 mm lens, and a sunny day's manual exposure.
  {
    id: 'physicalCamera', label: 'Physical', icon: CameraIcon, category: 'cameras', dimension: '3D',
    create: async () => {
      const cameraNode = new PhysicalCameraNode('physical camera');
      cameraNode.active = true;
      return cameraNode;
    },
  },
  // A 180 degree fisheye; its other projections are a row in its card.
  {
    id: 'wideCamera', label: 'Wide', icon: WideCameraIcon, category: 'cameras', dimension: '3D',
    create: async () => {
      const cameraNode = new WideCameraNode('wide camera');
      cameraNode.active = true;
      return cameraNode;
    },
  },
  // Shipped with its camera child already attached: a rig with no camera does nothing.
  {
    id: 'cameraRig', label: 'Camera Rig', icon: CameraRigIcon, category: 'cameras', dimension: '3D',
    create: async () => {
      const rig = new CameraRigNode('camera rig');
      const cameraNode = new CameraNode('camera', new Camera({ type: 'perspective' }));
      cameraNode.active = true;
      rig.addChild(cameraNode);
      return rig;
    },
  },

  // The control pair. Added SEPARATELY on purpose: a Character is what a controller drives, and often already exists
  // (it is usually the actor you just built), while a Controller is the thing you add to drive it —
  // and one controller may be re-pointed at different characters over an application.
  {
    // A Character authors no shape: it stands in a Collider holding its capsule, which is what physics
    // moves. Both come together, set up the way a walking character wants (mass 1, no friction, no
    // tipping; see docs/studio/physics.md#character-setup).
    id: 'character', label: 'Character', icon: CharacterAddIcon, category: 'gameplay', dimension: '3D',
    create: async () => {
      const collider = new ColliderNode('character collider');
      collider.mass = 1;
      collider.friction = 0;
      collider.linearDamping = 0;
      collider.angularConstraints = [0, 0, 0];
      collider.groundProbeDistance = 0.12;
      collider.simulationMode = 'always';
      collider.shapes = [{ type: 'capsule', radius: 0.3, height: 1.8, numSegments: 16, offset: [0, 0.9, 0], rotation: [0, 0, 0] }];
      collider.addChild(new CharacterNode('character'));
      return collider;
    },
  },
  {
    id: 'controller', label: 'Controller', icon: ControllerAddIcon, category: 'gameplay',
    create: async () => new ControllerNode('controller'),
  },
  {
    // Where the player starts: an Empty that makes a copy of a template a player drives when the scene starts.
    // Its template is chosen in its card; a drop puts its origin (the player's feet) on what it lands on.
    id: 'startPoint', label: 'Start Point', icon: StartPointIcon, category: 'gameplay',
    create: async () => new StartPointNode('start point'),
  },
  {
    // A cinematic: its timeline is edited in the Sequencer panel. Not placeable — a sequence has no place,
    // only the nodes it drives do.
    id: 'sequence', label: 'Sequence', icon: SequenceIcon, category: 'gameplay', placeable: false,
    create: async () => new SequenceNode('sequence'),
  },
  {
    // Placeable, because the transform now means something: it positions the BOX that decides which
    // surfaces get baked. (The baked contours themselves are still world-space, so moving the node
    // afterwards cannot invalidate a path — it just makes the bake stale.)
    id: 'navMesh', label: 'Nav Mesh', icon: NavMeshIcon, category: 'gameplay',
    create: async (ctx) => {
      const node = new NavMeshNode('navigation');
      // A default box rather than the class default of unbounded. Parsing keeps unbounded so old
      // scenes are untouched, but a node you just added should show its volume and its cyan preview
      // immediately -- an "unbounded" default would make the whole feature a field nobody finds.
      node.size = [20, 10, 20];
      // A 2D scene's navigates its platforms (a platform graph or an air grid), over a screen's worth.
      if (ctx.editorScene?.dimension === '2D') { node.space = '2D'; node.size = [30, 17, 1]; }
      return node;
    },
  },

  // Lights/probes get their editor icon (__editor__LightSprite / __editor__ProbeHelper) added
  // automatically by the reconciler, keyed off the node type.
  {
    // In 2D, the moon over the whole picture: it shines into the screen as made (its forward), lighting lit art evenly.
    id: 'directionalLight', label: 'Directional', icon: DirectionalLightIcon, category: 'lights',
    create: async (ctx) => lightFor(ctx, new LightNode('directional light',
      new DirectionalLight({ unit: LIGHT_UNIT, ...newLightOptions('directional') }), true)),
  },
  {
    id: 'pointLight', label: 'Point', icon: PointLightIcon, category: 'lights',
    // Photometric from the start, never the legacy `{}` (a ~9.4 million lm lamp).
    create: async (ctx) => lightFor(ctx, new LightNode('point light', new PointLight({ unit: LIGHT_UNIT, ...newLightOptions('point') }))),
  },
  {
    id: 'spotlight', label: 'Spotlight', icon: SpotlightIcon, category: 'lights',
    create: async (ctx) => lightFor(ctx, new LightNode('spot light', new Spotlight({ unit: LIGHT_UNIT, ...newLightOptions('spot') }))),
  },
  {
    id: 'areaLight', label: 'Area', icon: AreaLightIcon, category: 'lights', dimension: '3D',
    create: async () => {
      const node = new LightNode('area light', new AreaLight({ unit: LIGHT_UNIT, ...newLightOptions('area') }));
      // Facing down, as a ceiling panel does: it emits along its forward, and +pitch looks down.
      node.setRotation([90, 0, 0]);
      return node;
    },
  },

  // Flat in a 2D scene's plane, turning with the node ('free'); facing the camera in a 3D one.
  {
    id: 'sprite', label: 'Sprite', icon: SpriteIcon, category: 'sprites',
    // No tileset yet: a fresh sprite draws nothing until one is assigned in the inspector.
    create: async (ctx) => new SpriteNode('sprite', new Sprite(), spriteFacing(ctx)),
  },
  {
    id: 'animatedSprite', label: 'Animated Sprite', icon: AnimatedSpriteIcon, category: 'sprites',
    create: async (ctx) => new AnimatedSpriteNode('animated sprite', new Sprite(),
      { frames: [], fps: 12, loop: true, constraints: spriteFacing(ctx) }),
  },

  // Primitives. Solids first, then the flat shapes, which are double-sided so they do not vanish when
  // orbited past. Every one starts with the default material (Material.Default: PBR, roughness 0.5).
  // Cube/Sphere/Cylinder keep their original geometry arguments and node scales; the later additions are
  // authored at unit size with an identity transform.
  {
    id: 'cube', label: 'Cube', icon: CubeIcon, category: 'primitives', dimension: '3D',
    create: async () => shapeNode('cube'),
  },
  {
    id: 'roundedCube', label: 'Rounded Cube', icon: RoundedCubeIcon, category: 'primitives', dimension: '3D',
    create: async () => shapeNode('roundedCube'),
  },
  {
    id: 'sphere', label: 'Sphere', icon: SphereIcon, category: 'primitives', dimension: '3D',
    create: async () => {
      const sphereNode = shapeNode('sphere');
      sphereNode.setUniformScale(0.5);
      return sphereNode;
    },
  },
  {
    // Near-equal triangles everywhere, where a UV sphere's crowd at its poles.
    id: 'geodesicSphere', label: 'Geodesic Sphere', icon: GeodesicSphereIcon, category: 'primitives', dimension: '3D',
    create: async () => shapeNode('geodesicSphere'),
  },
  {
    id: 'hemisphere', label: 'Hemisphere', icon: HemisphereIcon, category: 'primitives', dimension: '3D',
    create: async () => shapeNode('hemisphere'),
  },
  {
    id: 'capsule', label: 'Capsule', icon: CapsuleIcon, category: 'primitives', dimension: '3D',
    // radius 0.25 + a 0.5 straight section = 1 unit tall overall (Capsule's height argument is the
    // straight section only, matching Shape.Capsule).
    create: async () => shapeNode('capsule'),
  },
  {
    id: 'cylinder', label: 'Cylinder', icon: CylinderIcon, category: 'primitives', dimension: '3D',
    create: async () => {
      const cylinderNode = shapeNode('cylinder');
      cylinderNode.setScale([0.5, 1, 0.5]);
      return cylinderNode;
    },
  },
  {
    id: 'cone', label: 'Cone', icon: ConeIcon, category: 'primitives', dimension: '3D',
    create: async () => shapeNode('cone'),
  },
  {
    id: 'frustum', label: 'Frustum', icon: FrustumIcon, category: 'primitives', dimension: '3D',
    create: async () => shapeNode('frustum'),
  },
  {
    id: 'torus', label: 'Torus', icon: TorusIcon, category: 'primitives', dimension: '3D',
    create: async () => shapeNode('torus'),
  },
  {
    id: 'pyramid', label: 'Pyramid', icon: PyramidIcon, category: 'primitives', dimension: '3D',
    create: async () => shapeNode('pyramid'),
  },
  {
    // Sides 1 m long: a circumradius of 1/sqrt(3).
    id: 'triangularPrism', label: 'Triangular Prism', icon: TriangularPrismIcon, category: 'primitives', dimension: '3D',
    create: async () => shapeNode('triangularPrism'),
  },
  {
    id: 'hexagonalPrism', label: 'Hexagonal Prism', icon: HexagonalPrismIcon, category: 'primitives', dimension: '3D',
    create: async () => shapeNode('hexagonalPrism'),
  },
  {
    id: 'tetrahedron', label: 'Tetrahedron', icon: TetrahedronIcon, category: 'primitives', dimension: '3D',
    create: async () => shapeNode('tetrahedron'),
  },
  {
    id: 'octahedron', label: 'Octahedron', icon: OctahedronIcon, category: 'primitives', dimension: '3D',
    create: async () => shapeNode('octahedron'),
  },
  {
    id: 'dodecahedron', label: 'Dodecahedron', icon: DodecahedronIcon, category: 'primitives', dimension: '3D',
    create: async () => shapeNode('dodecahedron'),
  },
  {
    id: 'icosahedron', label: 'Icosahedron', icon: IcosahedronIcon, category: 'primitives', dimension: '3D',
    create: async () => shapeNode('icosahedron'),
  },
  {
    id: 'quad', label: 'Quad', icon: QuadIcon, category: 'primitives', dimension: '3D',
    create: async () => shapeNode('quad'),
  },
  {
    id: 'circle', label: 'Circle', icon: CircleIcon, category: 'primitives', dimension: '3D',
    create: async () => shapeNode('circle'),
  },
  {
    id: 'ring', label: 'Ring', icon: RingIcon, category: 'primitives', dimension: '3D',
    create: async () => shapeNode('ring'),
  },
  {
    id: 'triangle', label: 'Triangle', icon: TriangleIcon, category: 'primitives', dimension: '3D',
    create: async () => shapeNode('triangle'),
  },

  // Many copies of one model, placed by hand and drawn instanced (features/instancedModels): made empty, its card
  // picks the model and places the copies.
  {
    id: 'instancedModel', label: 'Instanced Model', icon: InstancedModelIcon, category: 'complex', dimension: '3D',
    create: async () => new InstancedModelNode('Instanced Model'),
  },

  // Complex geometries: parametric level-blockout pieces and a few decorative shapes, authored at unit size
  // with an identity transform as solid single-sided shells, so scaling the node is how one is fitted to a
  // space. Bare ModelNodes: put one under a Collider and fit its shapes to make it solid.
  {
    id: 'ramp', label: 'Ramp', icon: RampIcon, category: 'complex', dimension: '3D',
    create: async () => shapeNode('ramp'),
  },
  {
    id: 'cornerRamp', label: 'Corner Ramp', icon: CornerRampIcon, category: 'complex', dimension: '3D',
    create: async () => shapeNode('cornerRamp'),
  },
  {
    id: 'stairs', label: 'Stairs', icon: StairsIcon, category: 'complex', dimension: '3D',
    create: async () => shapeNode('stairs'),
  },
  {
    id: 'spiralStairs', label: 'Spiral Stairs', icon: SpiralStairsIcon, category: 'complex', dimension: '3D',
    create: async () => shapeNode('spiralStairs'),
  },
  {
    // 1 m wide and deep, 0.8 m tall: a 0.8 m curve under a 0.2 m deck.
    id: 'quarterPipe', label: 'Quarter Pipe', icon: QuarterPipeIcon, category: 'complex', dimension: '3D',
    create: async () => shapeNode('quarterPipe'),
  },
  {
    id: 'arch', label: 'Arch', icon: ArchIcon, category: 'complex', dimension: '3D',
    create: async () => shapeNode('arch'),
  },
  {
    id: 'doorway', label: 'Doorway', icon: DoorwayIcon, category: 'complex', dimension: '3D',
    create: async () => shapeNode('doorway'),
  },
  {
    id: 'windowWall', label: 'Window Wall', icon: WindowWallIcon, category: 'complex', dimension: '3D',
    create: async () => shapeNode('windowWall'),
  },
  {
    id: 'curvedWall', label: 'Curved Wall', icon: CurvedWallIcon, category: 'complex', dimension: '3D',
    create: async () => shapeNode('curvedWall'),
  },
  {
    id: 'column', label: 'Column', icon: ColumnIcon, category: 'complex', dimension: '3D',
    create: async () => shapeNode('column'),
  },
  {
    id: 'hollowBox', label: 'Hollow Box', icon: HollowBoxIcon, category: 'complex', dimension: '3D',
    create: async () => shapeNode('hollowBox'),
  },
  {
    id: 'tube', label: 'Tube', icon: TubeIcon, category: 'complex', dimension: '3D',
    create: async () => shapeNode('tube'),
  },
  {
    id: 'pipeBend', label: 'Pipe Bend', icon: PipeBendIcon, category: 'complex', dimension: '3D',
    create: async () => shapeNode('pipeBend'),
  },
  {
    id: 'ladder', label: 'Ladder', icon: LadderIcon, category: 'complex', dimension: '3D',
    create: async () => shapeNode('ladder'),
  },
  {
    id: 'railing', label: 'Railing', icon: RailingIcon, category: 'complex', dimension: '3D',
    create: async () => shapeNode('railing'),
  },
  {
    id: 'spring', label: 'Spring', icon: SpringIcon, category: 'complex', dimension: '3D',
    create: async () => shapeNode('spring'),
  },
  {
    id: 'torusKnot', label: 'Torus Knot', icon: TorusKnotIcon, category: 'complex', dimension: '3D',
    create: async () => shapeNode('torusKnot'),
  },
  {
    id: 'gear', label: 'Gear', icon: GearIcon, category: 'complex', dimension: '3D',
    create: async () => shapeNode('gear'),
  },
  {
    id: 'star', label: 'Star', icon: StarIcon, category: 'complex', dimension: '3D',
    create: async () => shapeNode('star'),
  },

  {
    id: 'skybox', label: 'Skybox', icon: SkyboxIcon, category: 'environment', dimension: '3D', placeable: false,
    create: async (ctx) => {
      removeExistingSky(ctx, 'skybox');
      const imgSrc = await import('../../images/null.png');
      const img = new Image();
      img.src = imgSrc.default;
      await new Promise<void>(resolve => { img.onload = () => resolve(); });
      return new SkyboxNode('skybox', new Skybox({
        posX: img, negX: img, posY: img, negY: img, posZ: img, negZ: img,
      }));
    },
  },
  {
    id: 'skyAtmosphere', label: 'Sky Atmosphere', icon: SkyAtmosphereIcon, category: 'environment', dimension: '3D', placeable: false,
    create: async (ctx) => {
      removeExistingSky(ctx, 'skyAtmosphere');
      return new SkyAtmosphereNode('sky atmosphere');
    },
  },
  {
    id: 'lightProbe', label: 'Light Probe', icon: LightProbeIcon, category: 'environment', dimension: '3D',
    // New probes get a bounded influence volume out of the box; probes from legacy scenes
    // deserialize size [0,0,0] = unbounded (whole scene).
    create: async () => new LightProbeNode('light probe', { size: [10, 10, 10] }),
  },
  {
    // A region with its own exposure: while the camera is inside, its overrides replace the scene's
    // exposure settings (feathered at the faces). Placeable: it is a volume, like the probe. Starts
    // overriding nothing, so dropping one changes nothing until a field or preset is picked.
    id: 'exposureVolume', label: 'Exposure Volume', icon: ExposureVolumeIcon, category: 'environment', dimension: '3D',
    create: async () => new ExposureVolumeNode('exposure volume', { size: [10, 10, 10] }),
  },
  {
    // A box of irradiance probes that light what is inside it with the light bounced off the scene round
    // them, relit as the sun and lights change. Placeable, sized with the box gizmo's face handles; starts
    // at 2 m spacing.
    id: 'giVolume', label: 'GI Volume', icon: GiVolumeIcon, category: 'environment', dimension: '3D',
    create: async () => new GIVolumeNode('GI volume', { size: [10, 4, 10], probeCounts: [6, 3, 6], probeInset: DEFAULT_NEW_GI_PROBE_INSET }),
  },
  {
    // A bank of fog the sun, the torches and the sky light scatter into (the renderer's froxel fog).
    // Placeable, like the probe: a box centred on the node, adjusted with the box gizmo's face handles.
    id: 'volumetricFog', label: 'Volumetric Fog', icon: VolumetricFogIcon, category: 'environment', dimension: '3D',
    create: async () => new VolumetricFogNode('volumetric fog', { size: [20, 6, 20] }),
  },
  {
    // Placeable, like the probe: the box is centred on the node, so a viewport drop puts the surface under
    // the cursor half-way up the box — inside it, facing the projector, which is exactly where a decal has
    // to be to land on anything. It projects straight down (local -Y) with no rotation.
    //
    // Starts with a placeholder PBR material rather than none: a decal with no material projects plain
    // white, which reads as broken, and MaterialSlot's "Create Material" builds the asset from this one.
    id: 'decal', label: 'Decal', icon: DecalIcon, category: 'effects', dimension: '3D',
    create: async () => new DecalNode('decal', { size: [2, 1, 2], material: defaultDecalMaterial() }),
  },
  {
    // Placeable: an effect plays where it is dropped. Starts with the default system (soft rising puffs)
    // so it is visibly doing something the moment it lands; "Create asset" on its slot turns that into a
    // reusable .vfx.
    id: 'particleSystem', label: 'Particle System', icon: ParticlesIcon, category: 'effects',
    create: async () => new ParticleSystemNode('particles'),
  },
  {
    // Placeable: a baked flipbook (a fire, a plume, a splash) standing where it is dropped. Starts empty; its slot
    // picks a sprite effect, which most often comes from Cleo Creator's FX bakes (or drag one from the Assets tab).
    id: 'spriteEffect', label: 'Sprite Effect', icon: SpriteEffectIcon, category: 'effects', dimension: '3D',
    create: async () => new SpriteEffectNode('Sprite Effect'),
  },
  {
    // An occlusion volume: what lies wholly inside the box is not rendered while the box cannot be seen
    // (graphics/occlusion/occlusionVolumes.ts). Fitted to a room's interior, inside its walls, it skips
    // the room's contents whenever you cannot see into it. Placeable: it is a volume.
    id: 'occlusionVolume', label: 'Occlusion Volume', icon: OcclusionVolumeIcon, category: 'environment', dimension: '3D',
    create: async () => new OcclusionVolumeNode('occlusion volume', [4, 3, 4]),
  },
  {
    id: 'forceField', label: 'Force Field', icon: ForceFieldIcon, category: 'effects', dimension: '3D',
    create: async () => new ForceFieldNode('force field', { kind: 'vortex', shape: 'sphere' }),
  },
  {
    // A line through points dragged in the viewport: a cable, a border, a graph.
    id: 'line', label: 'Line', icon: LineIcon, category: 'effects',
    create: async () => new LineNode('line'),
  },
  trailItem('engineTrail', 'engine'),
  trailItem('bladeTrail', 'blade'),
  trailItem('dashTrail', 'dash'),
  trailItem('shotTrail', 'projectile'),
  // Two menu entries, ONE node class, exactly like the three lights above: ambient and spatial differ in
  // how a sound is heard, not in what it is, so the mode lives in the node's payload.
  {
    id: 'spatialSound', label: 'Spatial Sound', icon: SoundIcon, category: 'audio',
    create: async () => new SoundNode('sound', { mode: 'spatial' }),
  },
  {
    // Heard unplaced, at a constant level, within its area: a box placed where it drops and sized with the box
    // gizmo's face handles, like a reverb zone. Its Area card can make it the whole scene's (music, UI).
    id: 'ambientSound', label: 'Ambient Sound', icon: AmbientSoundIcon, category: 'audio',
    create: async () => new SoundNode('ambient sound', { mode: 'ambient', area: { size: [10, 4, 10], blendDistance: 2 } }),
  },
  {
    // A screen in the world (a TV, a billboard): a quad whose glow is the video, the Video under it playing it, heard
    // from the screen. Picked in the Video card, or made by dropping a video from the Assets panel.
    id: 'videoScreen', label: 'Video Screen', icon: VideoScreenIcon, category: 'audio', dimension: '3D',
    create: async () => videoScreenFor(null),
  },
  {
    // A video alone: its picture a texture any material names (`video:<id>`), its sound heard everywhere, a cutscene's
    // soundtrack. Not placed: where it is matters only when its sound is set to come from it.
    id: 'video', label: 'Video', icon: VideoIcon, category: 'audio', placeable: false,
    create: async () => videoNodeFor(null),
  },
  {
    // A place's reverb: while the listener is inside the box, the environment rings as the zone says. Placeable and
    // sized with the box gizmo's face handles, like an exposure volume; starts as a room.
    id: 'reverbZone', label: 'Reverb Zone', icon: ReverbZoneIcon, category: 'audio',
    create: async () => new ReverbZoneNode('reverb zone', { size: [10, 4, 10], preset: 'room' }),
  },
  {
    // Ears in the scene, heard from instead of the camera: on a character, sounds are as loud as they are far from it.
    id: 'listener', label: 'Listener', icon: ListenerIcon, category: 'audio',
    create: async () => new ListenerNode('listener'),
  },
  {
    // A character's face: put under the character (its root), it drives the morphs and face bones of every model
    // under it as one face, by name, and blinks and looks. Not placed: where it sits in the tree is what counts.
    id: 'face', label: 'Face', icon: FaceIcon, category: 'gameplay', dimension: '3D', placeable: false,
    create: async () => new FaceNode('Face'),
  },
  {
    // Steps that sound like the ground: put under a character (at its feet), it plays the surface stood on at each
    // `footstep` clip marker. Placed where it drops, like any node; it belongs inside a character.
    id: 'footsteps', label: 'Footsteps', icon: FootstepsIcon, category: 'audio', dimension: '3D',
    create: async () => new FootstepsNode('footsteps'),
  },
  {
    // Adaptive music: plays a piece of music (a .music asset, picked in its card) on the audio clock, moving between sections on
    // the beat or the bar. Not placed: it is heard everywhere, through its stems' buses.
    id: 'music', label: 'Music', icon: MusicIcon, category: 'audio', placeable: false,
    create: async () => new MusicNode('music'),
  },
  {
    // Dialogue: plays a conversation (a .dialogue asset, picked in its card) a line at a time, each voice at its
    // speaker's node, captioned. Placed where it drops: a spatial line without a speaker node comes from here.
    id: 'dialogue', label: 'Dialogue', icon: DialogueIcon, category: 'audio',
    create: async () => new DialogueNode('dialogue'),
  },
  {
    // Scene-wide, so unplaceable — unlike a light probe, which has a volume.
    id: 'skyLight', label: 'Sky Light', icon: SkyLightIcon, category: 'lights', dimension: '3D', placeable: false,
    create: async () => new SkyLightNode('sky light'),
  },
  {
    id: 'volumetricClouds', label: 'Clouds', icon: CloudsIcon, category: 'environment', dimension: '3D', placeable: false,
    create: async () => new VolumetricCloudsNode('volumetric clouds'),
  },
  {
    id: 'landscape', label: 'Landscape', icon: LandscapeIcon, category: 'environment', dimension: '3D', placeable: false,
    // Not placeable: a terrain spans +/-size/2 around its own origin, so dropping one at an arbitrary
    // raycast point (possibly mid-air) is worse than putting it at 0.
    // Arrives with its ground slot, so the Layers panel opens on a slot list rather than an empty one.
    create: async () => createLandscapeNode(),
  },
  {
    id: 'tilemap', label: 'Tilemap', icon: TilemapIcon, category: 'sprites',
    // One default layer, or there is nothing to paint on and the layers panel opens empty. Unit cells:
    // they line up with the 2D camera's default extents, and a tileset's pixel size is world-independent.
    // In a 2D scene only 2D bodies walk on it, so it builds no 3D colliders, and its sprites order as the
    // project's 2D settings say (a side view on top of the tiles, a top-down one by their feet).
    create: async (ctx) => {
      const tilemap = new Tilemap({ kind: 'orthogonal', cellWidth: 1, cellHeight: 1 });
      tilemap.addLayer({ name: 'Ground' });
      if (addDimensionOf(ctx) === '2D') {
        tilemap.colliders3D = false;
        tilemap.entitySort = (ctx.twoD ?? DEFAULT_TWO_D_SETTINGS).spriteOrder === 'topDown' ? 'y' : 'none';
      }
      return new TilemapNode('tilemap', tilemap);
    },
  },
  // The 2D camera: orthographic, sized in the project's art pixels, following a node through rooms.
  {
    id: 'camera2D', label: 'Camera 2D', icon: Camera2DIcon, category: 'sprites', dimension: '2D',
    create: async (ctx) => {
      const node = new Camera2DNode('camera 2D');
      node.pixelsPerUnit = (ctx.twoD ?? DEFAULT_TWO_D_SETTINGS).pixelsPerUnit;
      node.active = true;
      return node;
    },
  },
  // One screen of a 2D world, which a Camera 2D keeps its view inside: 30 x 17 units, a 480 x 270 view of
  // 16 px tiles.
  {
    id: 'room2D', label: 'Room', icon: Room2DIcon, category: 'sprites', dimension: '2D',
    create: async () => new Room2DNode('room', [30, 17]),
  },
  // A backdrop that moves with part of the camera's travel and tiles sideways. No image yet: one is
  // assigned in the inspector, as a sprite's.
  {
    id: 'parallaxLayer', label: 'Parallax Layer', icon: ParallaxLayerIcon, category: 'sprites', dimension: '2D',
    create: async () => {
      const node = new ParallaxLayerNode('parallax layer', new Sprite({ sortingOrder: -10 }));
      node.setPosition([0, 0, -1]);
      return node;
    },
  },

  // A 2D character body (walk or fly locomotion, driven by a Controller). The Collider 2D and the Trigger follow it.
  {
    id: 'characterBody2D', label: 'Character Body 2D', icon: CharacterBody2DIcon, category: 'sprites', dimension: '2D',
    create: async () => new CharacterBody2DNode('character body 2D'),
  },

  // --- Simulation: what the physics, the wind and the weather move ---------------------------------------
  {
    // A rigid body: a static 1 m box until it is given mass and its shapes are fitted. What goes under it
    // moves with it, so a crate's model is its child, and a Character stands in one holding its capsule.
    id: 'collider', label: 'Collider', icon: ColliderIcon, category: 'simulation', dimension: '3D',
    create: async () => {
      const collider = new ColliderNode('collider');
      collider.shapes = [{ type: 'box', width: 1, height: 1, depth: 1, offset: [0, 0, 0], rotation: [0, 0, 0] }];
      return collider;
    },
  },
  {
    // A 2D box collider: static, or falling with mass onto the tilemaps and other colliders.
    id: 'body2D', label: 'Collider 2D', icon: Collider2DIcon, category: 'sprites', dimension: '2D',
    create: async () => new Body2DNode('collider 2D', [2, 0.5]),
  },
  {
    // A shape that blocks 2D lights that Cast Shadows: a wall's, a pillar's, a ledge's outline (Collider 2D's shapes).
    id: 'lightOccluder2D', label: 'Light Occluder 2D', icon: LightOccluder2DIcon, category: 'sprites', dimension: '2D',
    create: async () => new LightOccluder2DNode('light occluder 2D', [2, 1]),
  },
  ...SHAPES_2D,
  {
    // A sensor: a 1 m sphere in a 3D scene, a 1 x 1 box in a 2D one (the node is the same; the scene's
    // dimension decides which it acts as).
    id: 'trigger', label: 'Trigger', icon: TriggerIcon, category: 'simulation', category2D: 'sprites',
    create: async () => {
      const trigger = new TriggerNode('trigger');
      trigger.shapes = [{ type: 'sphere', radius: 1, offset: [0, 0, 0], rotation: [0, 0, 0] }];
      trigger.size = [1, 1];
      return trigger;
    },
  },
  {
    // One body of water: a lake to start with, its type (river, lake, ocean, pool) chosen in the inspector.
    // Everything dynamic in it floats by its mass, and a river joins other Water nodes by naming them.
    id: 'waterVolume', label: 'Water Volume', icon: WaterVolumeIcon, category: 'simulation', dimension: '3D',
    create: async () => {
      const water = new WaterVolumeNode('water', { waterType: 'lake' })
      water.applyPreset('lake')
      return water
    },
  },
  {
    // Scene-wide, so unplaceable. Plants only sway where their material asks for it.
    id: 'wind', label: 'Wind', icon: WindIcon, category: 'simulation', dimension: '3D', placeable: false,
    create: async () => new WindNode('wind'),
  },
  {
    // Placeable, like the fog: a box of rain or snow centred on the node, adjusted with the box gizmo's face
    // handles. The landscape and foliage materials inside it answer it.
    id: 'weather', label: 'Weather', icon: WeatherIcon, category: 'simulation', dimension: '3D',
    create: async () => new WeatherNode('weather', { size: [40, 20, 40] }),
  },
  {
    // A chassis to build on: a 1200 kg box Collider holding an empty Vehicle. No meshes, no wheels, no power:
    // wheels and the drive are added from the Vehicle's Properties, the meshes are yours (docs/studio/vehicles.md).
    id: 'vehicle', label: 'Vehicle', icon: VehicleIcon, category: 'simulation', dimension: '3D',
    create: async () => {
      const chassis = new ColliderNode('vehicle')
      chassis.mass = 1200
      chassis.linearDamping = 0
      chassis.angularDamping = 0
      chassis.simulationMode = 'always'
      chassis.shapes = [{ type: 'box', width: 1.8, height: 0.6, depth: 4, offset: [0, 0, 0], rotation: [0, 0, 0] }]
      chassis.addChild(new VehicleNode('vehicle'))
      return chassis
    },
  },
  {
    // A joint, put under the selected node's Collider (the body it moves): a Hinge to the world, its axis the node's
    // +X, until its Type and Connected to say otherwise (docs/studio/joints.md).
    id: 'joint', label: 'Joint', icon: JointIcon, category: 'simulation', dimension: '3D',
    create: async () => new JointNode('joint'),
  },
  {
    // A Data Binding, put under the selected node: it writes a field of a live data source into one of that node's
    // properties (docs/studio/data.md). Pick its source, field and property in its card.
    id: 'dataBinding', label: 'Data Binding', icon: DataBindingIcon, category: 'data', placeable: false,
    create: async () => new DataBindingNode('Data Binding'),
  },
  {
    // A Point Cloud, empty until it is given a point cloud asset in its card; dropping the asset from the Assets panel
    // makes one already showing it. Not placeable: a scan keeps the positions it was measured at, so its node stays at
    // the origin rather than where a drop lands.
    id: 'pointCloud', label: 'Point Cloud', icon: PointCloudIcon, category: 'data', dimension: '3D', placeable: false,
    create: async () => new PointCloudNode('Point Cloud'),
  },
  {
    // Gaussian Splats, the same way: given a splats asset in its card, or made by dropping one.
    id: 'splats', label: 'Gaussian Splats', icon: SplatsIcon, category: 'data', dimension: '3D', placeable: false,
    create: async () => new SplatNode('Gaussian Splats'),
  },
  {
    // A model a Data Binding shows while the application runs: no model of its own, and a binding in asset mode under
    // it, whose record's field (or script) names the file or template to show (docs/studio/data.md).
    id: 'boundModel', label: 'Model (Data Binding)', icon: ModelIcon, category: 'data', dimension: '3D', placeable: false,
    create: async () => {
      const node = new ModelNode('Model', new Model(new Geometry(), Material.Default()))
      const binding = new DataBindingNode('Data Binding')
      binding.mode = 'asset'
      node.addChild(binding)
      return node
    },
  },
  {
    // A BIM model a Data Binding shows while the application runs (docs/studio/elements.md): an Element Model with no
    // model of its own, and a binding in asset mode under it whose record's field (or script) names an element file,
    // an IFC file or a template. Its elements stay matchable by GlobalId from one model to the next.
    id: 'boundElementModel', label: 'Element Model (Data Binding)', icon: ElementModelIcon, category: 'data', dimension: '3D', placeable: false,
    create: async () => {
      const node = new ElementModelNode('Element Model')
      const binding = new DataBindingNode('Data Binding')
      binding.mode = 'asset'
      node.addChild(binding)
      return node
    },
  },
  {
    // A Skybox whose sky comes from data: a record names a panorama (a texture of the project, or an image at an
    // address), which it shows until the next. Its own sky is empty until its card gives it a panorama.
    id: 'boundSkybox', label: 'Skybox (Data Binding)', icon: SkyboxIcon, category: 'data', dimension: '3D', placeable: false,
    create: async (ctx) => {
      removeExistingSky(ctx, 'skybox')
      const node = new SkyboxNode('Skybox', new Skybox(null))
      const binding = new DataBindingNode('Data Binding')
      binding.mode = 'asset'
      node.addChild(binding)
      return node
    },
  },
  {
    // A Volume Scan, the same way: given a volume scan asset in its card, or made by dropping one.
    id: 'volumeScan', label: 'Volume Scan', icon: VolumeScanIcon, category: 'data', dimension: '3D', placeable: false,
    create: async () => new VolumeScanNode('Volume Scan'),
  },
  {
    // A banner held along its top edge. Under a character it becomes a cape (Ride On: Chest).
    id: 'cloth', label: 'Cloth', icon: ClothIcon, category: 'simulation', dimension: '3D',
    create: async () => new ClothNode('cloth'),
  },

  // --- UI ---------------------------------------------------------------------------------------
  // Every screen-space type is `placeable: false`: a viewport drop resolves a WORLD position, meaningless
  // for something anchored to the screen. World UI is the exception.
  {
    id: 'uiCanvas', label: 'Canvas', icon: CanvasIcon, category: 'uiLayout', placeable: false,
    create: async () => new UIRootNode('UI', 'screen'),
  },
  {
    id: 'uiWorldRoot', label: 'World UI', icon: WorldUIIcon, category: 'uiLayout', placeable: true,
    // Pivot at the bottom centre so the element hangs ABOVE its anchor point.
    create: async () => {
      const root = new UIRootNode('world ui', 'world');
      root.pivot = [0.5, 1];
      return root;
    },
  },
  {
    id: 'uiStackColumn', label: 'Column', icon: StackIcon, category: 'uiLayout', placeable: false,
    create: async () => new UIStackNode('column', 'column'),
  },
  {
    id: 'uiStackRow', label: 'Row', icon: StackIcon, category: 'uiLayout', placeable: false,
    create: async () => new UIStackNode('row', 'row'),
  },
  {
    id: 'uiSpacer', label: 'Spacer', icon: SpacerIcon, category: 'uiLayout', placeable: false,
    create: async () => new UISpacerNode('spacer'),
  },
  {
    id: 'uiGrid', label: 'Grid', icon: GridIcon, category: 'uiLayout', placeable: false,
    create: async () => new UIGridNode('grid'),
  },
  {
    id: 'uiScroll', label: 'Scroll', icon: ScrollIcon, category: 'uiLayout', placeable: false,
    create: async () => new UIScrollNode('scroll'),
  },
  {
    id: 'uiList', label: 'List', icon: ListIcon, category: 'uiLayout', placeable: false,
    create: async () => new UIListNode('list'),
  },

  {
    id: 'uiPanel', label: 'Panel', icon: PanelIcon, category: 'uiCore', placeable: false,
    create: async () => new UIPanelNode('panel'),
  },
  {
    id: 'uiText', label: 'Text', icon: TextIcon, category: 'uiCore', placeable: false,
    create: async () => new UITextNode('text'),
  },
  {
    id: 'uiImage', label: 'Image', icon: ImageIcon, category: 'uiCore', placeable: false,
    // No texture yet: a fresh image draws nothing until one is assigned in the inspector.
    create: async () => new UIImageNode('image'),
  },
  {
    id: 'uiButton', label: 'Button', icon: ButtonIcon, category: 'uiCore', placeable: false,
    create: async () => new UIButtonNode('button'),
  },
  {
    // No video yet: it shows nothing until one is picked in its Element card or dropped on it.
    id: 'uiVideo', label: 'Video', icon: UIVideoIcon, category: 'uiCore', placeable: false,
    create: async () => uiVideoFor(null),
  },

  {
    id: 'uiProgressBar', label: 'Progress', icon: ProgressIcon, category: 'uiWidgets', placeable: false,
    create: async () => new UIProgressBarNode('progress bar'),
  },
  {
    id: 'uiSlider', label: 'Slider', icon: SliderIcon, category: 'uiWidgets', placeable: false,
    create: async () => new UISliderNode('slider'),
  },
  {
    id: 'uiToggle', label: 'Toggle', icon: ToggleIcon, category: 'uiWidgets', placeable: false,
    create: async () => new UIToggleNode('toggle'),
  },
  {
    id: 'uiTextInput', label: 'Text Input', icon: TextInputIcon, category: 'uiWidgets', placeable: false,
    create: async () => new UITextInputNode('text input'),
  },
  {
    id: 'uiKeyCapture', label: 'Key Capture', icon: KeyCaptureIcon, category: 'uiWidgets', placeable: false,
    create: async () => new UIKeyCaptureNode('key capture'),
  },

  // Presets: small trees of the pieces above, laid out and named, to start from rather than build.
  {
    id: 'uiMenu', label: 'Menu Screen', icon: CanvasIcon, category: 'uiPresets', placeable: false,
    create: async () => menuScreenPreset(),
  },
  {
    id: 'uiDialog', label: 'Dialog', icon: PanelIcon, category: 'uiPresets', placeable: false,
    create: async () => dialogPreset(),
  },
  {
    id: 'uiLabelSlider', label: 'Labelled Slider', icon: SliderIcon, category: 'uiPresets', placeable: false,
    create: async () => labelledPreset('volume', 'Volume', new UISliderNode('slider')),
  },
  {
    id: 'uiLabelToggle', label: 'Labelled Toggle', icon: ToggleIcon, category: 'uiPresets', placeable: false,
    create: async () => labelledPreset('option', 'Option', new UIToggleNode('toggle')),
  },
  {
    id: 'uiLabelBar', label: 'Labelled Bar', icon: ProgressIcon, category: 'uiPresets', placeable: false,
    create: async () => labelledBarPreset(),
  },
];

const textOf = (name: string, text: string, size = 20): UITextNode => {
  const t = new UITextNode(name)
  t.text = text
  t.fontSize = size
  return t
}

const buttonOf = (name: string, label: string): UIButtonNode => {
  const b = new UIButtonNode(name)
  b.label = label
  b.setRect(0, 0, 240, 48)
  return b
}

/**
 * A menu to open with `UI.screens.push`: a Canvas set up as a screen that pauses the application and closes on Cancel,
 * hidden until pushed, holding a dimmed backdrop and a centred panel with a title and three buttons in a Column.
 */
export function menuScreenPreset(): UIRootNode {
  const root = new UIRootNode('Menu', 'screen')
  root.pausesApp = true
  root.closeOnCancel = true
  root.initialFocus = 'Resume'
  root.visible = false
  const backdrop = new UIPanelNode('Backdrop')
  backdrop.stretch()
  backdrop.tint = [0, 0, 0, 0.55]
  const panel = new UIPanelNode('Panel')
  panel.setAnchor(0.5, 0.5)
  panel.setRect(-180, -170, 360, 340)
  panel.borderRadius = 12
  const column = new UIStackNode('Items', 'column')
  column.stretch(24, 24, 24, 24)
  column.gap = 16
  column.align = 'stretch'
  const title = textOf('Title', 'Paused', 32)
  title.setRect(0, 0, 312, 48)
  column.addChild(title)
  for (const [name, label] of [['Resume', 'Resume'], ['Options', 'Options'], ['Quit', 'Quit']] as const) column.addChild(buttonOf(name, label))
  panel.addChild(column)
  root.addChild(backdrop)
  root.addChild(panel)
  return root
}

/** A centred panel with a message and an OK and a Cancel button in a Row. */
export function dialogPreset(): UIPanelNode {
  const panel = new UIPanelNode('Dialog')
  panel.setAnchor(0.5, 0.5)
  panel.setRect(-240, -110, 480, 220)
  panel.borderRadius = 12
  const message = textOf('Message', 'Are you sure?', 22)
  message.anchorMin = [0, 0]
  message.anchorMax = [1, 0]
  message.offsetMin = [24, 24]
  message.offsetMax = [-24, 120]
  message.wrap = true
  const row = new UIStackNode('Buttons', 'row')
  row.anchorMin = [0, 1]
  row.anchorMax = [1, 1]
  row.offsetMin = [24, -72]
  row.offsetMax = [-24, -24]
  row.gap = 16
  row.justify = 'end'
  const ok = buttonOf('OK', 'OK')
  ok.setRect(0, 0, 140, 48)
  const cancel = buttonOf('Cancel', 'Cancel')
  cancel.setRect(0, 0, 140, 48)
  row.addChild(cancel)
  row.addChild(ok)
  panel.addChild(message)
  panel.addChild(row)
  return panel
}

/** A Row with a label on the left and a control filling the rest. */
export function labelledPreset(name: string, label: string, control: UINode): UIStackNode {
  const row = new UIStackNode(name, 'row')
  row.setRect(0, 0, 420, 40)
  row.gap = 12
  row.align = 'center'
  const text = textOf('Label', label, 18)
  text.align = 'left'
  text.setRect(0, 0, 140, 40)
  control.setRect(0, 0, 268, 24)
  row.addChild(text)
  row.addChild(control)
  return row
}

/** A progress bar with its label over it: health, stamina, a loading bar. */
export function labelledBarPreset(): UIProgressBarNode {
  const bar = new UIProgressBarNode('health')
  bar.setRect(0, 0, 300, 28)
  bar.value = 0.75
  bar.borderRadius = 6
  const label = textOf('Label', 'Health', 16)
  label.stretch()
  bar.addChild(label)
  return bar
}

/**
 * The docs entry an Add button's hover card shows: its label's row in its category's table under "The Add catalog"
 * (docs/studio/scene-authoring.md), e.g. `studio/scene-authoring#lights::Point`. tests/docTooltips.test.ts checks
 * every item's resolves.
 */
export function addItemDocKey(item: AddItem): string {
  if (item.doc) return item.doc;
  const category = ADD_CATEGORIES.find(c => c.value === item.category);
  return `${category?.doc ?? 'studio/scene-authoring#the-add-catalog'}::${item.label}`;
}

export function findAddItem(id: string): AddItem | undefined {
  return ADD_ITEMS.find(item => item.id === id);
}

/** Whether `node` is `top` or below it. */
function isUnder(node: Node, top: Node): boolean {
  for (let n: Node | null = node; n; n = n.parent) if (n === top) return true;
  return false;
}

/**
 * Where a UI element should actually be parented.
 * Only a {@link UIRootNode} subtree is resolved by the layout pass, so a UI item dropped outside one is
 * retargeted to the first screen Canvas of the document being edited, creating one if there is none. Applied inside
 * `addItemTo` so the palette's click, the Add menus and both drop paths inherit it.
 * Not a world-space Canvas (a health bar over a character), not one nested in other UI, not one inside a locked
 * placed copy, and in a template tab only the template's own.
 * A root itself is exempt: nesting a Canvas under another Canvas is meaningful.
 */
export function resolveUIParent(parent: Node, ctx: AddContext, created: Node): Node {
  if (!(created instanceof UINode)) return parent;
  if (created instanceof UIRootNode) return parent;
  if (parent instanceof UINode) return parent;

  const top = ctx.treeRoot ?? ctx.editorScene.root;
  for (const root of ctx.editorScene.uiRoots) {
    if (root.space !== 'screen' || !root.isTopLevelRoot || !isUnder(root, top)) continue;
    if (ctx.copiesLock && isLockedInCopy(root)) continue;
    return root;
  }

  const root = new UIRootNode('UI', 'screen');
  top.addChild(root);
  return root;
}

/** Create the item, parent it under `parent` and select it. Returns the new node. */
export async function addItemTo(item: AddItem, parent: Node, ctx: AddContext): Promise<Node> {
  const node = await item.create(ctx);
  // A Joint moves the body of the Collider it is under: added to a node inside one, it goes under that Collider.
  const target = node instanceof JointNode ? (parent.collider ?? parent) : resolveUIParent(parent, ctx, node);
  target.addChild(node); // Node.addChild emits SCENE_CHANGED itself
  // A Character (a Vehicle) comes in its Collider: the Character (the Vehicle) is what you go on to set up.
  const setUp = node.character ?? node.children.find(c => c.nodeType === 'vehicle') ?? node;
  ctx.eventEmitter.emit('SELECT_NODE', setUp.id);
  return node;
}
