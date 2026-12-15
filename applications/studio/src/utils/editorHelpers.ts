import {
  Scene,
  Node,
  Model,
  ModelNode,
  AnimatedModel,
  Geometry,
  Material,
  Sprite,
  SpriteNode,
  LightNode,
  AreaLight,
  DirectionalLight,
  CameraNode,
  LightProbeNode,
  ExposureVolumeNode,
  ReverbZoneNode,
  GIVolumeNode,
  VolumetricFogNode,
  WeatherNode,
  DecalNode,
  SoundNode,
  Vec,
  hullFromPositions,
  markEditorOnly,
  isEditorOwnedName,
  NavMeshNode,
  ParticleSystemNode,
  ForceFieldNode,
  WaterVolumeNode,
  OcclusionVolumeNode,
  foliageColliderPose,
  Camera2DNode,
  Room2DNode,
  CharacterBody2DNode,
  Body2DNode,
  ColliderNode,
  TriggerNode,
  WheelNode,
  VehicleNode,
  JointNode,
  PlayerSpawnNode,
  TilemapNode,
  LightOccluder2DNode,
  Shape2DNode,
} from 'cleo';
import type { FoliageCollision } from 'cleo';
import type { NavObstacle, TriangleSoup } from 'cleo';
import { CameraGeometry } from './EditorModels';
import { gatherNavSoup } from './navBakeSources';
import { boundedBox, navPreviewSignature, planNavOverlays } from './navOverlayPlan';
import { navGraph2DLines } from './navBake2D';
import type { NavOverlayBox, NavOverlayPlan } from './navOverlayPlan';
import { decalBoxFrame, decalBoxLines, planDecalBox } from './decalOverlayPlan';
import type { DecalOverlayFrame } from './decalOverlayPlan';
import type { ShapeDescription } from '../features/EngineContext';
import type { DebugVisibility, DebugChannel, DebugCategory } from '../features/DebugVisibilityContext';
import { shapeScaleFactors } from '../features/gizmo/collisionGizmoMath';
import { selectedCollisionShape, type CollisionChannel } from '../features/gizmo/collisionSelection';
import { ensureLiveTriggerOverlay, dropLiveTriggerOverlay, LIVE_TRIGGERS, type LiveTriggerSource } from './liveTriggerOverlay';
import { ensureWindFieldOverlay, dropWindFieldOverlay, windOverlayWanted, WIND_FIELD_OVERLAY } from './windFieldOverlay';
import { ensureMotionTrails, dropMotionTrails } from './motionTrailsOverlay';
import { inHullSources, type HullSourceEntry } from './hullSources';
import { dropPlayerSpawnMarkerNode, ensurePlayerSpawnMarker, playerSpawnMarkerOwner, type MarkerTemplateOf } from './playerSpawnMarker';
import { iconTextureId, viewportIconKindOf, viewportIconTint, type ViewportIconKind } from './viewportIconKinds';
import { gizmoWorldScale } from '@cleo/app-kit/gizmo/gizmoMath';
import { tileCollisionLines } from '../features/tilemap/tileCollisionLines';

/**
 * Editor-only visual helpers (light/probe icons, camera frustum gizmos, physics debug wireframes),
 * derived from the objects themselves. Every helper node's name must carry the `__editor__`/`__debug__`
 * marker ({@link isEditorOwnedName}) — that is what excludes it from selection, serialization, play and
 * published builds, and it makes the node `Node.isEditorOwned`, so its churn stays off the tab's dirty
 * flag and out of the undo history.
 *
 * Every node built here is also marked `editorOnly` through {@link chrome}. That flag, not the name,
 * is what routes it into the renderer's overlay layer — composited AFTER the post chain, so a light
 * icon cannot throw a lens-flare ghost and a collider wireframe cannot bloom. The prefix would be the
 * obvious test and is the wrong one: `__editor__` also marks real content, such as the animation
 * editor's lit ground plane, which must stay in the scene the post chain sees.
 */

/** Mark a helper (and anything already under it) as renderer chrome. Returns it, so it can wrap a `new`. */
const chrome = <T extends Node>(node: T): T => { markEditorOnly(node); return node; };

/**
 * The most a viewport icon draws, in CSS pixels. Each is a 0.5 m billboard, which up close would fill the view
 * with an upscaled raster; past this it stops growing (SpriteNode.maxScreenSize). viewportIcons rasterises at
 * twice it.
 */
const ICON_MAX_PX = 64;
/**
 * The least a viewport icon draws, in CSS pixels: however far away, it stays big enough to see and click
 * (SpriteNode.minScreenSize), which is how the nodes that have nothing else to click (volumes, the sky, wind)
 * are picked across the whole scene.
 */
const ICON_MIN_PX = 28;

const LIGHT_ICON = '__editor__LightSprite';
/** An area light's emitter outline (and its normal tick), under the light. */
const AREA_OUTLINE = '__editor__AreaLightOutline';
/** A selected directional light's direction: rays and an arrow along the way its light travels, under the light. */
export const SUN_ARROW = '__editor__SunArrow';
const CAMERA_GIZMO = '__debug__CameraModel';
const PROBE_HELPER = '__editor__ProbeHelper';
const EXPOSURE_HELPER = '__editor__ExposureVolumeHelper';
const OCCLUSION_VOLUME_ICON = '__editor__OcclusionVolumeIcon';
const FOG_VOLUME_ICON = '__editor__VolumetricFogIcon';
const WEATHER_VOLUME_ICON = '__editor__WeatherIcon';
const SOUND_ICON = '__editor__SoundSprite';
const SOUND_RADIUS = '__debug__SoundRadius';
const BODY_PREFIX = '__debug__body_';
const TRIGGER_PREFIX = '__debug__trigger_';
/** A Vehicle's wheel: its tyre's circle and its suspension's reach, in the colliders' red. */
const WHEEL_PREFIX = '__debug__wheel_';
/** A hitched Vehicle's hitch point: where the ball joint holds it to what tows it. */
const HITCH_PREFIX = '__debug__hitch_';
/** A Joint's axes and limits, and (`:link`) a line to what it is connected to. */
const JOINT_PREFIX = '__debug__joint_';
/** The joints' colour: amber, beside the colliders' red. */
const JOINT_COLOR: [number, number, number] = [1, 0.72, 0.1];
const SHAPE_PREFIX = '__debug__shape_';
/** An owner's shapes merged into one wireframe (see buildMergedShapeWire). */
const MERGED_SHAPES = '__debug__shapes';
const AABB_PREFIX = '__debug__aabb_';
const TERRAIN_PREFIX = '__debug__terrain_';
const FOLIAGE_PREFIX = '__debug__foliage_';
/** Foliage colliders in orange, apart from node colliders (red) and triggers (green). */
export const FOLIAGE_COLLIDER_COLOR: [number, number, number] = [1, 0.55, 0.1];
/**
 * How far a coplanar overlay is pulled toward the camera, in NDC depth.
 *
 * Replaces the world-space lifts these used to carry. A fixed lift cannot work: depth resolution
 * falls off as z-squared, so 2 cm stopped separating anything past roughly 180 metres on a
 * `far: 10000` editor scene, and TAA jitter made the boundary shimmer well before that. This is
 * constant in NDC, so it holds at 5 metres and at 5 kilometres alike. See `MaterialConfig.depthNudge`.
 */
const COPLANAR_NUDGE = 1e-4;

const NAVMESH_PREFIX = '__debug__navmesh_';
/** The billboard a navmesh is clicked by: its volume spans the level, so it picks by this (pickBox). */
const NAVMESH_ICON = '__editor__NavMeshIcon';
const NAVVOLUME_PREFIX = '__debug__navvolume_';
const NAVPREVIEW_PREFIX = '__debug__navpreview_';

const DECAL_ICON = '__editor__DecalHelper';
const DECALBOX_PREFIX = '__debug__decalbox_';
const EFFECT_ICON = '__editor__EffectIcon';
const EFFECTSHAPE_PREFIX = '__debug__effectshape_';
/** A 2D room's outline, and a 2D camera's reference frame: always drawn, like the light icons. */
const ROOM_FRAME = '__editor__RoomFrame';
/** Inside a room that sets a camera zoom: the view the Camera 2D shows there (a child of the room's outline). */
const ROOM_ZOOM_FRAME = '__editor__RoomZoomFrame';
const CAMERA2D_FRAME = '__editor__Camera2DFrame';
/** A 2D game camera's frame colour, and the colour of the view a room's camera zoom shows. */
const CAMERA2D_FRAME_COLOR: [number, number, number] = [0.95, 0.85, 0.35];
/** A 2D body's, collider's or area's box, or a light occluder's outline: drawn by their eye-menu rows, coloured by kind. */
const BOX2D_FRAME = '__editor__Box2DFrame';
/** A Light Occluder 2D's outline colour (rect2DTargets RECT_COLORS.occluder). */
const LIGHT_OCCLUDER_COLOR: [number, number, number] = [0.75, 0.55, 1];
/** A tilemap's collision as the 2D physics reads it (the "Tile collision" row): solid, one-way and slope lines. */
const TILE_COLLISION = '__editor__TileCollision';

// Per-scene cache of the last-built shapes signature for each body/trigger id.
const shapeSignatures = new WeakMap<Scene, Map<string, string>>();
const sigMapFor = (scene: Scene): Map<string, string> => {
  let m = shapeSignatures.get(scene);
  if (!m) { m = new Map(); shapeSignatures.set(scene, m); }
  return m;
};

/**
 * Every mesh vertex of `root` *and its descendants*, in the local space of `frame` (root's own by
 * default) — the space collider shapes are authored in. Editor helpers and gizmos are skipped, and so
 * are nested Colliders.
 * `includeSkinned` must be false for a hull: a skinned bind pose does not follow the animation.
 * `sources`: only the meshes they name (a hull's `sources`, see hullSources.ts); every one when absent.
 */
function collectMeshPositions(root: Node, includeSkinned: boolean, frame: Node = root, sources?: readonly string[]): number[][] {
  const out: number[][] = [];
  const rootInv = Vec.mat4.invert(Vec.mat4.create(), frame.worldTransform);
  if (!rootInv) return out;

  const visit = (node: Node, path: string) => {
    if (isEditorOwnedName(node.name) || (node as any).isGizmo) return;
    // A Collider inside this one is a body of its own (a door in a wall), and fits its own shapes.
    if (node !== root && node instanceof ColliderNode) return;
    if (node instanceof ModelNode && inHullSources(path, sources)) {
      const model = node.model;
      const skinned = model instanceof AnimatedModel && model.hasSkin;
      const positions = skinned && !includeSkinned ? null : model.geometry?.positions;
      if (positions && positions.length) {
        // Geometry stores positions flat: component c of vertex i is positions[i * 3 + c].
        if (node === frame) {
          for (let i = 0; i < positions.length; i += 3)
            out.push([positions[i], positions[i + 1], positions[i + 2]]);
        } else {
          const rel = Vec.mat4.multiply(Vec.mat4.create(), rootInv, node.worldTransform);
          const v = Vec.vec3.create();
          for (let i = 0; i < positions.length; i += 3) {
            Vec.vec3.transformMat4(v, Vec.vec3.fromValues(positions[i], positions[i + 1], positions[i + 2]), rel);
            out.push([v[0], v[1], v[2]]);
          }
        }
      }
    }
    for (const child of node.children) visit(child, path ? `${path}/${child.name}` : child.name);
  };
  visit(root, '');
  return out;
}

/**
 * Every mesh vertex under `root`, skinned meshes included, in `frame`'s local space (root's by default):
 * what a fitted primitive covers.
 */
export function meshPositions(root: Node, frame: Node = root): number[][] {
  return collectMeshPositions(root, true, frame);
}

/**
 * Vertices to hull, or null when there is nothing usable. Skinned meshes are excluded — see above.
 * `sources`: only the meshes a hull's `sources` name, by their paths from `root` (hullSources.ts).
 */
export function collectHullPositions(root: Node, frame: Node = root, sources?: readonly string[]): number[][] | null {
  const out = collectMeshPositions(root, false, frame, sources);
  return out.length >= 4 ? out : null;
}

/** Whether `node` holds a mesh a hull can take: its own geometry, not skinned. */
function holdsHullMesh(node: Node): boolean {
  if (!(node instanceof ModelNode)) return false;
  const model = node.model;
  if (model instanceof AnimatedModel && model.hasSkin) return false;
  return (model?.geometry?.positions?.length ?? 0) > 0;
}

/**
 * The nodes under `source` (a hull's fit source, itself first) that hold a mesh a hull can take or lead to
 * one, depth first, by their paths of names from it: what a hull's Meshes picker lists. The walk
 * {@link collectHullPositions} takes: no editor helpers, nested Colliders or skinned meshes.
 */
export function hullSourceTree(source: Node): HullSourceEntry[] {
  const out: HullSourceEntry[] = [];
  const visit = (node: Node, path: string, depth: number): boolean => {
    if (isEditorOwnedName(node.name) || (node as any).isGizmo) return false;
    if (node !== source && node instanceof ColliderNode) return false;
    const at = out.length;
    const mesh = holdsHullMesh(node);
    out.push({ path, name: node.name, depth, mesh });
    let any = mesh;
    for (const child of node.children) if (visit(child, path ? `${path}/${child.name}` : child.name, depth + 1)) any = true;
    // Nothing to hull here or under it: not listed.
    if (!any) out.length = at;
    return any;
  };
  visit(source, '', 0);
  return out;
}

/**
 * What a Collider's or a Trigger's shapes are fitted to: the meshes under it. A Trigger with none of its
 * own fits the node it is under (a trigger on a door: the door), still in its own space.
 */
export function shapeFitSource(owner: Node): Node {
  if (!(owner instanceof TriggerNode) || !owner.parent || hasFitMesh(owner, true)) return owner;
  return owner.parent;
}

/**
 * Whether `root`'s subtree has a mesh to fit a shape to (a hull needs four vertices), on the walk
 * {@link collectMeshPositions} takes -- without gathering a single vertex.
 */
export function hasFitMesh(root: Node, includeSkinned: boolean): boolean {
  const visit = (node: Node): boolean => {
    if (isEditorOwnedName(node.name) || (node as any).isGizmo) return false;
    if (node !== root && node instanceof ColliderNode) return false;
    if (node instanceof ModelNode) {
      const model = node.model;
      const skinned = model instanceof AnimatedModel && model.hasSkin;
      if ((includeSkinned || !skinned) && (model.geometry?.positions?.length ?? 0) >= 12) return true;
    }
    return node.children.some(visit);
  };
  return visit(root);
}

/** Fraction of vertices a fitted capsule's radius must cover. See `boundsFromPoints`. */
const RADIUS_PERCENTILE = 0.8;

/**
 * AABB of a point cloud, plus the radius a capsule around its Y axis should use.
 * `radius` must NOT be `max(halfX, halfZ)`: a T-posed character's X extent is the arm span, which would
 * collapse the capsule into a sphere. It is the RADIUS_PERCENTILEth percentile of the distance from the
 * vertical axis. GL-free so it can be exercised headless.
 */
export function boundsFromPoints(points: number[][]): { center: Vec.vec3; half: Vec.vec3; radius: number } | null {
  if (!points.length) return null;

  const min: [number, number, number] = [Infinity, Infinity, Infinity];
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (const p of points)
    for (let i = 0; i < 3; i++) { min[i] = Math.min(min[i], p[i]); max[i] = Math.max(max[i], p[i]); }

  const center = Vec.vec3.fromValues((min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2);
  const half = Vec.vec3.fromValues((max[0] - min[0]) / 2, (max[1] - min[1]) / 2, (max[2] - min[2]) / 2);

  const radial = points.map(p => Math.hypot(p[0] - center[0], p[2] - center[2])).sort((a, b) => a - b);
  const radius = radial[Math.min(radial.length - 1, Math.floor(radial.length * RADIUS_PERCENTILE))];

  return { center, half, radius };
}

/**
 * The size a new collider should start at, fitted to `root` and its descendants. Values are in
 * root-local (pre-scale) units; `setShapes` applies the owner's world scale on top.
 * Null when the subtree has no mesh, so the caller keeps its default.
 */
export function meshBounds(root: Node, frame: Node = root): { center: Vec.vec3; half: Vec.vec3; radius: number } | null {
  return boundsFromPoints(collectMeshPositions(root, true, frame));
}

/**
 * Build a single wireframe mesh visualizing one physics shape, at unit size. `color` is red for bodies,
 * green for triggers; `applyShapeTransform` supplies the transform per frame. A capsule is the exception,
 * baked at FINAL size from `scale` — its caps must stay spherical under a non-uniform scale, so
 * `shapesSignature` folds that scale into its entry. A plane is infinite, so it is drawn as a 4 m grid
 * square on its own XY (the side cannon's plane faces, +Z) with a stub along that normal.
 */
export function buildShapeDebugMesh(shape: ShapeDescription, color: [number, number, number], scale: Vec.vec3): ModelNode | null {
  if (shape.type === 'plane') return wireModel(SHAPE_PREFIX, planeLines(), color);
  const geometry = shapeDebugGeometry(shape, scale);
  return geometry ? chrome(new ModelNode(SHAPE_PREFIX, new Model(geometry, Material.Basic({ color }, { wireframe: true })))) : null;
}

/** The unit-size line geometry `buildShapeDebugMesh` draws for one shape (see there for the capsule). */
function shapeDebugGeometry(shape: ShapeDescription, scale: Vec.vec3): Geometry | null {
  switch (shape.type) {
    case 'box': return Geometry.Cube(1, 1, 1, true);
    case 'sphere': return Geometry.Sphere(8, 1);
    // The collider's own segment count: cannon's cylinder IS that prism, not a smooth one.
    case 'cylinder': return Geometry.Cylinder(Math.max(3, Math.round(shape.numSegments || 12)), 1, 1);
    case 'capsule': {
      const { radius, cylinder } = capsuleDims(shape, scale);
      return Geometry.Capsule(shape.numSegments, radius, cylinder);
    }
    // Geometry.ConvexHull must fill normals/uvs as well as the gl.LINES index pairs: the VAO is
    // strided by the shader's attribute list, so a positions-only geometry scrambles.
    case 'convex': return Geometry.ConvexHull(shape.vertices, shape.faces);
    case 'plane': return lineGeometry(planeLines());
    default: return null;
  }
}

/**
 * Every shape of one owner as ONE line mesh, each baked where `applyShapeTransform` puts its own mesh.
 * What an owner shows while none of its shapes is being edited: a generated level carries thousands of
 * colliders, and a mesh per shape (a draw, a material and a transform to update every frame) cost
 * Studio more than the level itself.
 */
export function buildMergedShapeWire(shapes: ShapeDescription[], color: [number, number, number], scale: Vec.vec3): ModelNode | null {
  const positions: number[] = [];
  const indices: number[] = [];
  const place = new Node('__debug__place');
  const p = Vec.vec3.create();
  for (const shape of shapes) {
    const geometry = shapeDebugGeometry(shape, scale);
    if (!geometry) continue;
    applyShapeTransform(place, shape, scale);
    place.updateTransforms(null);
    const base = positions.length / 3;
    const src = geometry.positions;
    for (let i = 0; i < src.length; i += 3) {
      Vec.vec3.transformMat4(p, Vec.vec3.set(p, src[i], src[i + 1], src[i + 2]), place.localTransform);
      positions.push(p[0], p[1], p[2]);
    }
    for (const index of geometry.indices) indices.push(base + index);
  }
  if (!indices.length) return null;
  const count = positions.length / 3;
  const normals = new Float32Array(count * 3);
  for (let i = 1; i < normals.length; i += 3) normals[i] = 1;
  // Normals and uvs only to satisfy the VAO stride — see ensureDecalBox.
  const geometry = new Geometry(new Float32Array(positions), normals, new Float32Array(count * 2), undefined, undefined, indices, false);
  return chrome(new ModelNode(MERGED_SHAPES, new Model(geometry, Material.Basic({ color }, { wireframe: true }))));
}

/**
 * What the merged mesh depends on: every shape's type, size, offset and rotation, and the owner's scale.
 * Built when the helpers reconcile (an edit, a drag's end), never per frame.
 */
function bakedShapesSignature(shapes: ShapeDescription[], scale: Vec.vec3): string {
  return `${shapesSignature(shapes, scale)}#${scale[0]},${scale[1]},${scale[2]}#` + shapes.map((s) => {
    const sized = s as Partial<{ width: number, height: number, depth: number, radius: number }>;
    return `${s.offset.join(',')}|${s.rotation.join(',')}|${sized.width},${sized.height},${sized.depth},${sized.radius}`;
  }).join(';');
}

/** A 4 m square grid on the XY plane, 1 m cells, plus a 1 m stub along the +Z normal. */
function planeLines(): { positions: [number, number, number][]; indices: number[] } {
  const positions: [number, number, number][] = [];
  const indices: number[] = [];
  const line = (a: [number, number, number], b: [number, number, number]) => {
    indices.push(positions.length, positions.length + 1);
    positions.push(a, b);
  };
  for (let i = -2; i <= 2; i++) {
    line([i, -2, 0], [i, 2, 0]);
    line([-2, i, 0], [2, i, 0]);
  }
  line([0, 0, 0], [0, 0, 1]);
  return { positions, indices };
}

/**
 * A capsule's final scaled dimensions, mirroring `Shape.Capsule`: the radius grows by max(X, Z), the
 * total height follows Y, and the straight section is the remainder — possibly zero, leaving a sphere.
 */
function capsuleDims(shape: { radius: number, height: number }, scale: Vec.vec3): { radius: number, cylinder: number } {
  const sx = Math.abs(scale[0]), sy = Math.abs(scale[1]), sz = Math.abs(scale[2]);
  const radius = shape.radius * Math.max(sx, sz);
  return { radius, cylinder: Math.max(0, shape.height * sy - 2 * radius) };
}

/**
 * Place one wireframe exactly where the physics engine puts the collider it stands for. Dimensions and
 * offset are scaled by the owner's world scale and THEN rotated — the order `setShapes` and cannon use.
 * Scale resolves per shape type through `shapeScaleFactors`, which the viewport handles share, so the
 * two can never disagree: a sphere takes the dominant axis, a cylinder max(X, Z) radially.
 */
function applyShapeTransform(node: Node, shape: ShapeDescription, scale: Vec.vec3) {
  const sx = Math.abs(scale[0]), sy = Math.abs(scale[1]), sz = Math.abs(scale[2]);
  const f = shapeScaleFactors(shape, scale);

  node.setPosition(Vec.vec3.fromValues(shape.offset[0] * sx, shape.offset[1] * sy, shape.offset[2] * sz))
      .setRotation(Vec.vec3.fromValues(shape.rotation[0], shape.rotation[1], shape.rotation[2]));

  switch (shape.type) {
    case 'box':
      node.setScale(Vec.vec3.fromValues(shape.width * f[0], shape.height * f[1], shape.depth * f[2]));
      break;
    case 'sphere':
      node.setUniformScale(shape.radius * f[0]);
      break;
    case 'cylinder':
      node.setScale(Vec.vec3.fromValues(shape.radius * f[0], shape.height * f[1], shape.radius * f[2]));
      break;
    case 'capsule':
    case 'plane':
      // A capsule is already baked at final size by buildShapeDebugMesh; scaling again would double-apply.
      // A plane is infinite, and its grid is a fixed-size marker.
      node.setUniformScale(1);
      break;
    case 'convex':
      node.setScale(Vec.vec3.fromValues(f[0], f[1], f[2]));
      break;
  }
}

/**
 * Cheap identity of a shape list: what the MESHES depend on, not where they go. Offsets, rotations and
 * the size of a box, sphere or cylinder are applied per frame by `applyShapeTransform` onto a unit mesh,
 * so they stay out — with them in, a handle drag rebuilt every wireframe on every pointer move. A
 * cylinder's segment count and a convex hull's identity are geometry. Only a capsule folds in the owner's
 * `scale`, because it is the one mesh baked at final size.
 */
function shapesSignature(shapes: ShapeDescription[], scale: Vec.vec3): string {
  return shapes.map((s) => {
    switch (s.type) {
      case 'cylinder': return `cylinder|${s.numSegments}`;
      case 'capsule': {
        const { radius, cylinder } = capsuleDims(s, scale);
        return `capsule|${s.numSegments}|${radius},${cylinder}`;
      }
      case 'convex': return `convex|${s.quality},${s.vertices.length},${s.faces.length},v${s.v ?? 1}`;
      default: return s.type;
    }
  }).join(';');
}

/**
 * The outline of an area light's emitter, under the light (so it turns with it), and a tick along the
 * side it emits from — both sides for a two-sided light. Rebuilt when the shape or size changes.
 */
function ensureAreaOutline(light: LightNode) {
  const area = light.light instanceof AreaLight ? light.light : null;
  const existing = light.getChildByName(AREA_OUTLINE)[0];
  if (!area) { if (existing) light.removeChild(existing); return; }
  const signature = `${area.shape}|${area.width}|${area.height}|${area.twoSided}`;
  if (existing) {
    if ((existing as any).__areaSignature === signature) return;
    light.removeChild(existing);
  }
  const positions: [number, number, number][] = [];
  const indices: number[] = [];
  const hw = area.width / 2, hh = area.height / 2;
  if (area.shape === 'disk') {
    const segments = 40;
    for (let i = 0; i < segments; i++) {
      const a = (i / segments) * Math.PI * 2;
      positions.push([Math.cos(a) * hw, Math.sin(a) * hw, 0]);
      indices.push(i, (i + 1) % segments);
    }
  } else {
    positions.push([-hw, -hh, 0], [hw, -hh, 0], [hw, hh, 0], [-hw, hh, 0]);
    indices.push(0, 1, 1, 2, 2, 3, 3, 0);
  }
  // The emitting direction (local +Z, the light's forward), a quarter of the emitter's size long.
  const tick = Math.max(0.1, 0.25 * Math.max(area.width, area.height));
  const base = positions.length;
  positions.push([0, 0, 0], [0, 0, tick]);
  indices.push(base, base + 1);
  if (area.twoSided) { positions.push([0, 0, -tick]); indices.push(base, base + 2); }
  const outline = wireModel(AREA_OUTLINE, { positions, indices }, [1, 0.85, 0.4]);
  ;(outline as any).__areaSignature = signature;
  light.addChild(outline);
}

/** How much of the view's height the sun arrow takes, whatever the distance: about the transform gizmo's size. */
const SUN_ARROW_SCREEN = 0.18;

/**
 * The sun arrow's lines, along local +Z (a light's forward: the way its light travels), in units of the gizmo's size:
 * a small ring facing that way, eight parallel rays from it, and a longer centre ray ending in an arrowhead that
 * reaches past the move gizmo's arrows, so the two never hide each other.
 */
function sunArrowLines(): { positions: [number, number, number][]; indices: number[] } {
  const positions: [number, number, number][] = [];
  const indices: number[] = [];
  const line = (a: [number, number, number], b: [number, number, number]) => {
    positions.push(a, b);
    indices.push(positions.length - 2, positions.length - 1);
  };
  const r = 0.3, segments = 24;
  for (let i = 0; i < segments; i++) {
    const a0 = (i / segments) * Math.PI * 2, a1 = ((i + 1) / segments) * Math.PI * 2;
    line([Math.cos(a0) * r, Math.sin(a0) * r, 0], [Math.cos(a1) * r, Math.sin(a1) * r, 0]);
  }
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    const x = Math.cos(a) * r, y = Math.sin(a) * r;
    line([x, y, 0], [x, y, 1.4]);
  }
  const tip: [number, number, number] = [0, 0, 2.2];
  line([0, 0, 0], tip);
  for (const [x, y] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) line([x * 0.12, y * 0.12, 1.92], tip);
  return { positions, indices };
}

/** Keep the sun arrow at the same size on screen: the gizmo's, from the active camera, whatever the light's own scale. */
function scaleSunArrow(arrow: Node, light: LightNode): void {
  const cameraNode = light.scene?.activeCamera;
  const cam = cameraNode?.camera;
  if (!cam) return;
  const view = { type: cam.type, top: cam.top, bottom: cam.bottom, fovDeg: (cam as any).fov ?? 60 } as any;
  const k = gizmoWorldScale(view, cam.viewMatrix, light.worldPosition, SUN_ARROW_SCREEN);
  const s = k / (Math.abs(light.worldScale[0]) || 1);
  if (Math.abs(arrow.scale[0] - s) > s * 1e-3) arrow.setScale([s, s, s]);
}

/**
 * The direction arrow of a SELECTED directional light (`shown`): a child of the light, so it turns with it, drawn over
 * the scene like the gizmo (a sun often sits inside the ground), and sized to the screen every frame. Removed when the
 * light is not selected, or is no longer directional.
 */
function ensureSunArrow(light: LightNode, shown: boolean) {
  const existing = light.getChildByName(SUN_ARROW)[0];
  if (!shown || !(light.light instanceof DirectionalLight)) {
    if (existing) light.removeChild(existing);
    return;
  }
  if (existing) return;
  const arrow = wireModel(SUN_ARROW, sunArrowLines(), [1, 0.85, 0.4]);
  // The gizmo's pass: drawn whatever is in front of it. Never picked: the viewport skips gizmos and helpers.
  (arrow as any).isGizmo = true;
  arrow.onUpdate = () => scaleSunArrow(arrow, light);
  light.addChild(arrow);
  scaleSunArrow(arrow, light);
}

/**
 * The falloff sphere under a Sound node (its icon is ensureNodeIcon's).
 *
 * The sphere is drawn at `maxDistance`, which is where a `linear` emitter goes silent and where the other
 * two models are clamped — so it answers the one question a placed emitter raises that its numbers do
 * not: how far does this actually carry, relative to the level around it. Drawn only while the emitter is
 * SELECTED; the icon stays always. Ambient emitters have no falloff: one within an area shows its box
 * instead, while selected (ensureEffectShape), and one heard over the whole scene only its icon.
 *
 * The sphere is rebuilt when the radius changes, because the geometry is a unit sphere scaled to it.
 */
function ensureSoundHelpers(node: SoundNode, selected: boolean) {

  const existing = node.getChildByName(SOUND_RADIUS)[0];
  // Only while this emitter is selected: a level full of carry spheres hides the level they describe.
  if (node.mode !== 'spatial' || !selected) {
    if (existing) node.removeChild(existing);
    return;
  }

  const radius = node.maxDistance;
  // Rebuilt rather than rescaled: the node's own scale would also drive the icon, and reusing the mesh
  // across radii is what left a stale sphere behind when maxDistance was dragged.
  if (existing) {
    if (Math.abs((existing as any).__soundRadius - radius) < 1e-4) return;
    node.removeChild(existing);
  }

  const model = new Model(Geometry.Sphere(10, 1), Material.Basic({ color: [0.35, 0.65, 0.9] }, { wireframe: true, castShadow: false }));
  const sphere = chrome(new ModelNode(SOUND_RADIUS, model));
  sphere.setUniformScale(radius);
  ;(sphere as any).__soundRadius = radius;
  node.addChild(sphere);
}

// Attach a camera frustum wireframe under a camera; the onUpdate cancels the parent's scale so the
// gizmo keeps a constant size.
function ensureCameraGizmo(camera: CameraNode) {
  if (camera.getChildByName(CAMERA_GIZMO).length) return;
  // Tangents are generated even though nothing here is normal-mapped: the lit program declares them, and
  // `getData` drops an absent attribute, so without them the buffer packs to 32 bytes while the WebGPU
  // pipeline reads it at the program's 56-byte stride, scattering the triangles.
  const geometry = new Geometry(CameraGeometry.positions, undefined, CameraGeometry.texCoords, undefined, undefined, CameraGeometry.indices);
  // Lit (PBR, forward-shaded in the overlay layer), so the body reads as a solid camera rather than a flat
  // silhouette. The source mesh ships no normals; they are derived from its faces.
  geometry.computeNormals();
  // `overlayDepthWrite`: the overlay layer tests chrome against the scene but writes no depth of its own, so
  // without it the parts drew in index order and the lens, drawn last, showed through the body from behind.
  const model = new Model(
    geometry,
    Material.PBR({ baseColor: [0.2, 0.2, 0.75], roughness: 0.5 },
      { castShadow: false, overlayDepthWrite: true })
  );
  const gizmo = chrome(new ModelNode(CAMERA_GIZMO, model));
  gizmo.onUpdate = () => {
    if (!gizmo.parent) return;
    const scale = Vec.mat4.getScaling(Vec.vec3.create(), gizmo.parent.worldTransform);
    Vec.vec3.inverse(scale, scale);
    gizmo.setScale(scale);
  };
  camera.addChild(gizmo);
}

/**
 * The child that holds a node's viewport icon: the names icons always had (Studio code finds a light's by name to
 * re-tint it), and one name for the types that had none.
 */
const ICON_CHILD: Record<string, string> = {
  light: LIGHT_ICON, sound: SOUND_ICON, lightProbe: PROBE_HELPER, exposureVolume: EXPOSURE_HELPER,
  occlusionVolume: OCCLUSION_VOLUME_ICON, volumetricFog: FOG_VOLUME_ICON, weather: WEATHER_VOLUME_ICON,
  navMesh: NAVMESH_ICON, decal: DECAL_ICON, particleSystem: EFFECT_ICON, forceField: EFFECT_ICON,
};
const VIEWPORT_ICON = '__editor__ViewportIcon';
const iconChildName = (node: Node): string => ICON_CHILD[node.nodeType] ?? VIEWPORT_ICON;

/**
 * Whether a Collider's or 3D Trigger's wireframe draws: its eye-menu row is on, or it is the node selected in Studio
 * (or Simulate, the Editor channel). Selecting it is the request to see, and edit (CollisionGizmo), its shapes, as a
 * selected GI volume shows its probes; a running game (the Runtime channel) has no selection.
 */
export function collisionWireShown(rowOn: boolean, nodeId: string, selectedId: string | null, channel: DebugChannel): boolean {
  return rowOn || (channel === 'editor' && nodeId === selectedId);
}

/**
 * Whether `node` sits inside a placed template instance: an ancestor carries the instance marker (`__templateId`).
 * `editedRootId` is the root of the template being edited (template mode), which is the template itself there and
 * not a placed copy of it; an instance placed INSIDE that template still counts. The instance's own root is not
 * inside it.
 */
export function insidePlacedTemplate(node: Node, editedRootId: string | null = null): boolean {
  for (let a: Node | null = node.parent; a; a = a.parent) {
    if (a.id === editedRootId) return false;
    if (a.getVariable('__templateId')) return true;
  }
  return false;
}

/**
 * Whether a node shows a viewport icon: every type with one (utils/viewportIconKinds), but a 2D scene's trigger
 * (its box frame is its handle) and anything inside a placed template instance: the instance is one object, picked
 * through what it draws (its root), and a village of lamp templates would otherwise wear a badge per light and per
 * ember, a level of enemies one per hitbox. They show in that template's own tab (`editedRootId`, its root), where
 * its parts are what is edited. The instance root's own icon stays: it is how a template that draws nothing
 * (a lone light, a sound) is clicked.
 */
function wantsViewportIcon(node: Node, editedRootId: string | null): boolean {
  if (!viewportIconKindOf(node)) return false;
  if (node instanceof TriggerNode && node.is2D) return false;
  return !insidePlacedTemplate(node, editedRootId);
}

/**
 * A node's viewport icon: its type's Scene-tree glyph on a badge of its category's colour (a light's own colour),
 * a 0.5 m billboard drawn between ICON_MIN_PX and ICON_MAX_PX on screen, over the scene, and what a click in the
 * viewport picks the node BY (SpriteNode.editorIcon, Renderer.editorIconAt): a volume, the sky or the wind has
 * nothing else to click, and its box would swallow every click aimed at what it encloses. Rebuilt when the node's
 * kind of icon changes (a light's type, a sound's mode).
 */
function ensureNodeIcon(node: Node): SpriteNode | null {
  const kind = viewportIconKindOf(node);
  if (!kind) return null;
  const name = iconChildName(node);
  const existing = node.getChildByName(name)[0] as SpriteNode | undefined;
  if (existing && (existing as any).__iconKind === kind) return existing;
  if (existing) node.removeChild(existing);
  // Icons use the synthetic 1x1 tileset, never the tileset library: no asset may appear in the explorer.
  const icon = chrome(new SpriteNode(name, Sprite.fromTexture(iconTextureId(kind), { tint: viewportIconTint(node) })));
  icon.setUniformScale(0.5);
  icon.maxScreenSize = ICON_MAX_PX;
  icon.minScreenSize = ICON_MIN_PX;
  icon.editorIcon = true;
  ;(icon as any).__iconKind = kind satisfies ViewportIconKind;
  if (node instanceof LightNode) {
    // A light's badge wears the light's colour, whatever changes it (the inspector, a script, a Sequencer key, the
    // agent): followed per frame, compared first so a steady light writes nothing.
    icon.onUpdate = () => {
      const want = viewportIconTint(node), have = icon.tint;
      if (Math.abs(have[0] - want[0]) + Math.abs(have[1] - want[1]) + Math.abs(have[2] - want[2]) > 1e-4) icon.tint = want;
    };
  }
  if (node instanceof DecalNode) {
    // On the box's TOP face rather than at the node: a decal's centre is normally ON the surface it projects onto.
    // Followed per frame because a Size edit in the inspector does not trigger a reconcile.
    icon.onUpdate = () => {
      const top = node.size[1] * 0.5;
      // A tolerance, not `!==`: the position is float32, so most heights never compare equal to the double.
      if (Math.abs(icon.position[1] - top) > 1e-5) icon.setPosition([0, top, 0]);
    };
  }
  node.addChild(icon);
  return icon;
}

/** Remove a node's viewport icon, if it has one. */
function dropNodeIcon(node: Node): void {
  const existing = node.getChildByName(iconChildName(node))[0];
  if (existing) node.removeChild(existing);
}

/**
 * A box volume whose extent the selection shows as an oriented wireframe: an exposure volume, an
 * occlusion volume, a fog volume, a bounded weather volume, a bounded probe, a reverb zone, an ambient
 * sound's area.
 */
const isOrientedVolume = (node: unknown): node is ExposureVolumeNode | OcclusionVolumeNode | VolumetricFogNode | WeatherNode | LightProbeNode | GIVolumeNode | ReverbZoneNode | SoundNode =>
  node instanceof ExposureVolumeNode || node instanceof ReverbZoneNode || node instanceof OcclusionVolumeNode || node instanceof VolumetricFogNode
  || (node instanceof WeatherNode && node.bounded) || (node instanceof LightProbeNode && node.bounded) || node instanceof GIVolumeNode
  || (node instanceof SoundNode && node.bounded);

/** Line pairs for a unit square on the XY plane (half extent 0.5), with a tick at its top-left corner. */
function unitRectLines(): { positions: [number, number, number][]; indices: number[] } {
  return {
    positions: [[-0.5, -0.5, 0], [0.5, -0.5, 0], [0.5, 0.5, 0], [-0.5, 0.5, 0]],
    indices: [0, 1, 1, 2, 2, 3, 3, 0],
  };
}

// A 2D room's outline: the rectangle a Camera 2D keeps its view inside, green, followed per frame so a
// Size edit in the inspector shows at once. Always drawn, not only when selected: the rooms ARE the map's
// layout. Rooms have no rotation or scale of their own (Room2DNode.size is the whole rectangle).
function ensureRoomFrame(room: Room2DNode) {
  if (room.getChildByName(ROOM_FRAME).length) return;
  const frame = wireModel(ROOM_FRAME, unitRectLines(), [0.45, 0.9, 0.55]);
  frame.onUpdate = () => {
    const s = room.worldScale;
    const sx = room.size[0] / (Math.abs(s[0]) || 1), sy = room.size[1] / (Math.abs(s[1]) || 1);
    if (Math.abs(frame.scale[0] - sx) > 1e-5 || Math.abs(frame.scale[1] - sy) > 1e-5) frame.setScale([sx, sy, 1]);
  };
  frame.onUpdate(0, 0);
  room.addChild(frame);
  ensureRoomZoomFrame(room, frame);
}

/** The Camera 2D a room's zoom is for: the scene's active one, else its first. */
function roomCamera(room: Room2DNode): Camera2DNode | null {
  const cams = room.scene?.cameras2D;
  if (!cams || cams.size === 0) return null;
  let first: Camera2DNode | null = null;
  for (const cam of cams) {
    if (cam.markForRemoval) continue;
    if (cam.active) return cam;
    first ??= cam;
  }
  return first;
}

// The view a room that sets a camera zoom shows (Room2DNode.cameraZoom): the Camera 2D's reference frame at that zoom,
// in the camera's colour, centred in the room. A child of the outline (which is scaled to the room's size), so the
// reconciler's removal of the outline takes it too; its scale divides the outline's back out.
function ensureRoomZoomFrame(room: Room2DNode, outline: ModelNode) {
  const frame = wireModel(ROOM_ZOOM_FRAME, unitRectLines(), CAMERA2D_FRAME_COLOR);
  frame.onUpdate = () => {
    const cam = room.cameraZoomEnabled ? roomCamera(room) : null;
    if (frame.visible !== !!cam) frame.visible = !!cam;
    if (!cam) return;
    const ppu = Math.max(1e-6, cam.pixelsPerUnit), z = Math.max(0.05, room.cameraZoom);
    const ws = room.worldScale;
    const ox = Math.abs(outline.scale[0]) || 1, oy = Math.abs(outline.scale[1]) || 1;
    const sx = cam.referenceResolution[0] / ppu / z / (Math.abs(ws[0]) || 1) / ox;
    const sy = cam.referenceResolution[1] / ppu / z / (Math.abs(ws[1]) || 1) / oy;
    if (Math.abs(frame.scale[0] - sx) > 1e-7 || Math.abs(frame.scale[1] - sy) > 1e-7) frame.setScale([sx, sy, 1]);
  };
  frame.onUpdate(0, 0);
  outline.addChild(frame);
}

// A 2D game camera's reference frame: the view it shows at zoom 1, its reference resolution in world units,
// on the XY plane under the camera (which sits in front of it looking down -Z, turned 180 degrees about Y,
// so its local +Z is the world's -Z). Followed per frame, like the room's.
function ensureCamera2DFrame(cam: Camera2DNode) {
  if (cam.getChildByName(CAMERA2D_FRAME).length) return;
  const frame = wireModel(CAMERA2D_FRAME, unitRectLines(), CAMERA2D_FRAME_COLOR);
  frame.onUpdate = () => {
    const ppu = Math.max(1e-6, cam.pixelsPerUnit), z = Math.max(0.05, cam.zoom);
    const sx = cam.referenceResolution[0] / ppu / z, sy = cam.referenceResolution[1] / ppu / z;
    if (Math.abs(frame.scale[0] - sx) > 1e-5 || Math.abs(frame.scale[1] - sy) > 1e-5) frame.setScale([sx, sy, 1]);
    const depth = cam.worldPosition[2];
    if (Math.abs(frame.position[2] - depth) > 1e-5) frame.setPosition([0, 0, depth]);
  };
  frame.onUpdate(0, 0);
  cam.addChild(frame);
}

/**
 * The eye-menu row a 2D physics node's box answers to: a character body's or a collider's is its collision
 * shape (Collision wireframes), a trigger's is a trigger (Trigger volumes) -- the rows 3D bodies use.
 */
export function box2DCategory(node: CharacterBody2DNode | Body2DNode | TriggerNode): 'colliders' | 'triggers' {
  return node instanceof TriggerNode ? 'triggers' : 'colliders';
}

// A 2D physics node's box, followed per frame: a character body's stands on its feet (cyan), a collider's is
// centred on it (red), a trigger's is centred on it moved by its offset (amber; drawn unmirrored). A Collider 2D shaped
// as a circle, capsule or polygon draws its outline instead (ensureCollider2DOutline).
function ensureBox2DFrame(node: CharacterBody2DNode | Body2DNode | TriggerNode) {
  if (node.getChildByName(BOX2D_FRAME).length) return;
  if (node instanceof Body2DNode) { ensureCollider2DOutline(node); return; }
  const color: [number, number, number] = node instanceof CharacterBody2DNode ? [0.35, 0.9, 1]
    : node instanceof Body2DNode ? [1, 0.35, 0.3] : [1, 0.75, 0.25];
  const frame = wireModel(BOX2D_FRAME, unitRectLines(), color);
  frame.onUpdate = () => {
    const s = node.worldScale;
    const sx = Math.abs(s[0]) || 1, sy = Math.abs(s[1]) || 1;
    const w = node.size[0] / sx, h = node.size[1] / sy;
    const oy = node instanceof CharacterBody2DNode ? h / 2 : node instanceof TriggerNode ? node.offset[1] / sy : 0;
    const ox = node instanceof TriggerNode ? node.offset[0] / sx : 0;
    if (Math.abs(frame.scale[0] - w) > 1e-5 || Math.abs(frame.scale[1] - h) > 1e-5) frame.setScale([w, h, 1]);
    if (Math.abs(frame.position[0] - ox) > 1e-5 || Math.abs(frame.position[1] - oy) > 1e-5) frame.setPosition([ox, oy, 0]);
  };
  frame.onUpdate(0, 0);
  node.addChild(frame);
}

/** Line pairs round a closed outline (flat xy pairs, in order), at z 0. */
function outlineLines(pts: readonly number[]): { positions: [number, number, number][]; indices: number[] } {
  const positions: [number, number, number][] = [];
  const indices: number[] = [];
  const n = Math.floor(pts.length / 2);
  for (let i = 0; i < n; i++) {
    positions.push([pts[i * 2], pts[i * 2 + 1], 0]);
    indices.push(i, (i + 1) % n);
  }
  return { positions, indices };
}

/** What a Collider 2D's (or Light Occluder 2D's) drawn outline was built from: rebuilt when it changes. */
function collider2DOutlineKey(node: Shape2DNode): string {
  return node.shape === 'box' ? 'box' : `${node.shape}|${node.radius}|${node.size[0]},${node.size[1]}|${node.shape === 'polygon' ? node.points.join(',') : ''}`;
}

// A Collider 2D's outline, in red: its box (square to the world, sized by `size` whatever the node's scale), or its
// circle's, capsule's or polygon's corners in the node's space (turning and scaling with it), rebuilt when the shape,
// its radius, size or corners change. The physics meets a polygon's hull; the outline drawn is its corners as placed,
// so a corner pushed inward shows (and the corner grips draw it in the warning colour). A Light Occluder 2D's outline is
// drawn the same way, in its own colour.
function ensureCollider2DOutline(node: Shape2DNode, color: [number, number, number] = [1, 0.35, 0.3]) {
  const holder = chrome(new Node(BOX2D_FRAME));
  let built = '';
  let lines: ModelNode | null = null;
  holder.onUpdate = () => {
    const key = collider2DOutlineKey(node);
    if (key !== built) {
      built = key;
      if (lines) { holder.removeChild(lines); lines.dispose(); }
      const pts = node.shape === 'polygon' ? node.points : node.shape === 'box' ? [-0.5, -0.5, 0.5, -0.5, 0.5, 0.5, -0.5, 0.5] : node.outline();
      lines = wireModel(`${BOX2D_FRAME}_lines`, outlineLines(pts), color);
      holder.addChild(lines);
    }
    if (node.shape !== 'box' || !lines) return;
    // A box stands square to the world at its size: the node's scale undone.
    const s = node.worldScale;
    const w = node.size[0] / (Math.abs(s[0]) || 1), h = node.size[1] / (Math.abs(s[1]) || 1);
    if (Math.abs(lines.scale[0] - w) > 1e-5 || Math.abs(lines.scale[1] - h) > 1e-5) lines.setScale([w, h, 1]);
  };
  holder.onUpdate(0, 0);
  node.addChild(holder);
}

const TILE_COLLISION_COLORS = {
  solid: [1, 0.35, 0.3] as [number, number, number],
  oneWay: [1, 0.85, 0.3] as [number, number, number],
  slope: [0.35, 0.9, 1] as [number, number, number],
};
/** How often, at most, the tile collision overlay is rebuilt while a map is being painted. */
const TILE_COLLISION_REBUILD_MS = 120;
/** Overlays whose map changed in a way its version does not count (a tileset's collision, a layer setting). */
const staleTileCollision = new WeakSet<Node>();

// A tilemap's collision, in the map node's space: the solid regions' outlines (red, the colour of a 2D collider's
// box), one-way platforms' tops (amber) and slopes' floor lines (cyan). Rebuilt when the map's version moves, at most
// every TILE_COLLISION_REBUILD_MS while it is painted, and on every reconcile (staleTileCollision). Only orthogonal
// maps collide in 2D (World2D.refresh), so only they draw any.
function ensureTileCollision(node: TilemapNode) {
  const existing = node.getChildByName(TILE_COLLISION)[0];
  if (existing) { staleTileCollision.add(existing); return; }
  const holder = chrome(new Node(TILE_COLLISION));
  let built = -1;
  let lastBuild = -Infinity;
  const rebuild = () => {
    for (const child of [...holder.children]) {
      holder.removeChild(child);
      if (child instanceof ModelNode) child.dispose();
    }
    const map = node.tilemap;
    if (map.grid.kind !== 'orthogonal') return;
    const lines = tileCollisionLines((c, r, s) => map.collision2DAt(c, r, s), map.bounds(), map.grid.cellWidth, map.grid.cellHeight,
      undefined, (c, r) => map.collision2DShapeAt(c, r));
    for (const kind of ['solid', 'oneWay', 'slope'] as const) {
      if (lines[kind].indices.length) holder.addChild(wireModel(`${TILE_COLLISION}_${kind}`, lines[kind], TILE_COLLISION_COLORS[kind]));
    }
  };
  holder.onUpdate = () => {
    const version = node.tilemap.version;
    const stale = staleTileCollision.has(holder);
    if (version === built && !stale) return;
    const now = performance.now();
    if (now - lastBuild < TILE_COLLISION_REBUILD_MS) return;
    staleTileCollision.delete(holder);
    built = version;
    lastBuild = now;
    rebuild();
  };
  holder.onUpdate(0, 0);
  node.addChild(holder);
}

/** Line pairs for a unit box (half extent 0.5) and for three unit-radius great circles. */
function unitBoxLines(): { positions: [number, number, number][]; indices: number[] } {
  const positions: [number, number, number][] = [];
  for (let i = 0; i < 8; i++) positions.push([(i & 1) ? 0.5 : -0.5, (i & 2) ? 0.5 : -0.5, (i & 4) ? 0.5 : -0.5]);
  const indices: number[] = [];
  for (let i = 0; i < 8; i++) for (const bit of [1, 2, 4]) if (!(i & bit)) indices.push(i, i | bit);
  return { positions, indices };
}

function unitSphereLines(segments = 48): { positions: [number, number, number][]; indices: number[] } {
  const positions: [number, number, number][] = [];
  const indices: number[] = [];
  for (let axis = 0; axis < 3; axis++) {
    const base = positions.length;
    for (let i = 0; i < segments; i++) {
      const a = (i / segments) * Math.PI * 2, c = Math.cos(a), s = Math.sin(a);
      positions.push(axis === 0 ? [0, c, s] : axis === 1 ? [c, 0, s] : [c, s, 0]);
      indices.push(base + i, base + (i + 1) % segments);
    }
  }
  return { positions, indices };
}

/** A line-list wireframe node (editor-only overlay), from arbitrary line pairs. */
export function wireModel(name: string, lines: { positions: [number, number, number][]; indices: number[] },
                   color: [number, number, number]): ModelNode {
  return chrome(new ModelNode(name, new Model(lineGeometry(lines), Material.Basic({ color }, { wireframe: true, castShadow: false }))));
}

function lineGeometry(lines: { positions: [number, number, number][]; indices: number[] }): Geometry {
  // Normals and uvs only to satisfy the VAO stride — see ensureDecalBox.
  return new Geometry(lines.positions, lines.positions.map(() => [0, 1, 0] as [number, number, number]),
    lines.positions.map(() => [0, 0] as [number, number]), undefined, undefined, lines.indices, false);
}

/**
 * What a Water node's outline wireframe was built from: rebuilt when the body, the node or the water it
 * joins move (a short hash: it goes into a node name).
 */
function waterShapeKey(node: WaterVolumeNode): string {
  const key = node.resolveKey() + '|' + node.handOver().map(t => t.id).join(',');
  let h = 2166136261;
  for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 16777619) >>> 0;
  return `w${h.toString(36)}`;
}

/**
 * Line pairs, in world space, outlining a Water node's body: a pool's edges, a lake's shore at its level and
 * its floor, a river's banks and centre line with a rung every ten metres, an ocean's square (an endless
 * one, 250 m of it around the node). A river also outlines the water it joins, so where its ends land shows.
 */
export function waterShapeLines(node: WaterVolumeNode): { positions: [number, number, number][]; indices: number[] } {
  const positions: [number, number, number][] = [];
  const indices: number[] = [];
  const line = (a: [number, number, number], b: [number, number, number]) => {
    indices.push(positions.length, positions.length + 1);
    positions.push(a, b);
  };
  const loop = (xz: number[], y: number) => {
    const n = xz.length >> 1;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      line([xz[i * 2], y, xz[i * 2 + 1]], [xz[j * 2], y, xz[j * 2 + 1]]);
    }
  };
  const p = node.worldPosition;
  for (const r of [...node.resolvedShapes(), ...node.handOver()]) {
    if (r.type === 'pool') {
      const { min, max } = r;
      for (let i = 0; i < 8; i++) for (const bit of [1, 2, 4]) if (!(i & bit)) {
        const c = (k: number): [number, number, number] => [(k & 1) ? max[0] : min[0], (k & 2) ? max[1] : min[1], (k & 4) ? max[2] : min[2]];
        line(c(i), c(i | bit));
      }
    } else if (r.type === 'lake') {
      loop(r.outline, r.level);
      loop(r.outline, r.floor);
      const n = r.outline.length >> 1;
      for (let i = 0; i < n; i += Math.max(1, Math.floor(n / 8)))
        line([r.outline[i * 2], r.level, r.outline[i * 2 + 1]], [r.outline[i * 2], r.floor, r.outline[i * 2 + 1]]);
    } else if (r.type === 'ocean') {
      const e = r.endless ? 250 : Math.max(1, (r.max[0] - r.min[0]) / 2);
      const cx = r.endless ? p[0] : (r.min[0] + r.max[0]) / 2, cz = r.endless ? p[2] : (r.min[2] + r.max[2]) / 2;
      loop([cx - e, cz - e, cx + e, cz - e, cx + e, cz + e, cx - e, cz + e], r.level);
      for (let k = -4; k <= 4; k++) {
        line([cx - e, r.level, cz + e * k / 5], [cx + e, r.level, cz + e * k / 5]);
        line([cx + e * k / 5, r.level, cz - e], [cx + e * k / 5, r.level, cz + e]);
      }
    } else {
      const ss = r.samples;
      let lastRung = -Infinity;
      for (let i = 0; i < ss.length; i++) {
        const q = ss[i];
        const h = q.width / 2;
        const left: [number, number, number] = [q.x - q.tz * h, q.y, q.z + q.tx * h];
        const right: [number, number, number] = [q.x + q.tz * h, q.y, q.z - q.tx * h];
        if (i + 1 < ss.length) {
          const n = ss[i + 1], hn = n.width / 2;
          line(left, [n.x - n.tz * hn, n.y, n.z + n.tx * hn]);
          line(right, [n.x + n.tz * hn, n.y, n.z - n.tx * hn]);
          line([q.x, q.y, q.z], [n.x, n.y, n.z]);
        }
        if (q.dist - lastRung >= 10 || i === ss.length - 1) {
          lastRung = q.dist;
          line(left, right);
          line([q.x, q.y, q.z], [q.x, q.y - q.depth, q.z]);
        }
      }
    }
  }
  return { positions, indices };
}

/**
 * The SELECTED effect's extent: a particle system's fixed bounds (what culling and selection use — the
 * one thing an author must size by eye), or a force field's sphere or box. Top-level and re-placed every
 * frame, like the decal box, so the transform gizmo and inspector edits are followed.
 */
function ensureEffectShape(scene: Scene, node: ParticleSystemNode | ForceFieldNode | WaterVolumeNode | OcclusionVolumeNode | ExposureVolumeNode | VolumetricFogNode | WeatherNode | LightProbeNode | GIVolumeNode | ReverbZoneNode | SoundNode) {
  if (node instanceof WaterVolumeNode) {
    // The outline of the body, in world space; its name carries what it was built from, so an edit
    // drops it (the sweep below) and the next frame builds the new one.
    const name = `${EFFECTSHAPE_PREFIX}${node.id}:${waterShapeKey(node)}`;
    if (!scene.getNodesByName(name)[0]) scene.addNode(wireModel(name, waterShapeLines(node), [0.3, 0.6, 1]));
    return;
  }
  const sphere = node instanceof ForceFieldNode && node.shape === 'sphere';
  const name = `${EFFECTSHAPE_PREFIX}${node.id}:${sphere ? 's' : 'b'}`;
  let existing = scene.getNodesByName(name)[0] as ModelNode | undefined;
  if (!existing) {
    existing = wireModel(name, sphere ? unitSphereLines() : unitBoxLines(),
      node instanceof ParticleSystemNode ? [1, 0.55, 0.3] : node instanceof WaterVolumeNode ? [0.3, 0.6, 1]
        : node instanceof OcclusionVolumeNode ? [0.75, 0.45, 1] : node instanceof ExposureVolumeNode ? [1, 0.8, 0.3]
        : node instanceof ReverbZoneNode ? [0.55, 1, 0.75] : node instanceof SoundNode ? [0.35, 0.65, 0.9]
        : node instanceof VolumetricFogNode ? [0.75, 0.85, 0.95] : node instanceof WeatherNode ? [0.55, 0.75, 1]
        : node instanceof LightProbeNode ? [0.4, 0.8, 1] : node instanceof GIVolumeNode ? [1, 0.6, 0.85] : [0.45, 0.85, 1]);
    scene.addNode(existing);
  }
  const helper = existing;
  const place = () => {
    if (node instanceof ParticleSystemNode) {
      const { min, max } = node.getBoundingBox();
      helper.setPosition([(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2])
            .setScale([max[0] - min[0], max[1] - min[1], max[2] - min[2]]);
      return;
    }
    const m = node.worldTransform;
    // An occlusion volume's box follows the node's FULL transform, rotation included: it is what the
    // culling uses. So do the exposure volume and light probe boxes: all are oriented boxes under the node
    // transform.
    if (node instanceof OcclusionVolumeNode || node instanceof ExposureVolumeNode || node instanceof VolumetricFogNode
        || node instanceof WeatherNode || node instanceof LightProbeNode || node instanceof GIVolumeNode || node instanceof ReverbZoneNode
        || node instanceof SoundNode) {
      const size = node instanceof SoundNode ? node.areaSize : node.size;
      helper.setPosition(node.worldPosition).setQuaternion(node.worldQuaternion)
            .setScale([size[0] * Math.hypot(m[0], m[1], m[2]), size[1] * Math.hypot(m[4], m[5], m[6]),
                       size[2] * Math.hypot(m[8], m[9], m[10])]);
      return;
    }
    const scale = Math.max(Math.hypot(m[0], m[1], m[2]), Math.hypot(m[4], m[5], m[6]), Math.hypot(m[8], m[9], m[10]));
    helper.setPosition(node.worldPosition);
    if (sphere) helper.setUniformScale(node.radius * scale);
    else helper.setScale([node.extents[0] * 2 * Math.hypot(m[0], m[1], m[2]),
                          node.extents[1] * 2 * Math.hypot(m[4], m[5], m[6]),
                          node.extents[2] * 2 * Math.hypot(m[8], m[9], m[10])]);
  };
  place();
  helper.onUpdate = place;
}

/** The shape being edited (the ragdoll editor's selection orange), and how far its siblings fade. */
const SELECTED_SHAPE_COLOR: [number, number, number] = [1, 0.6, 0.2];
const UNSELECTED_SHAPE_DIM = 0.35;

/** What an owner's debug group is drawing, and what each of its meshes was built from. */
interface ShapeGroupState {
  /** All the shapes in one mesh, and the list, scale and signature it baked. */
  merged: ModelNode | null;
  mergedFrom: ShapeDescription[] | null;
  mergedScale: string;
  mergedSig: string;
  /** One mesh per shape, while one of the owner's shapes is being edited; and their signature. */
  meshes: ModelNode[];
  meshesSig: string;
}
const shapeGroupStates = new WeakMap<Node, ShapeGroupState>();

/**
 * Ensure a top-level debug node that follows `target` and draws its shapes' wireframes. The per-frame
 * `onUpdate` must be re-bound on every reconcile: the group outlives an edit and a stale closure keeps
 * drawing the previous offsets.
 *
 * Two ways to draw them. Normally all of an owner's shapes are ONE merged mesh (see
 * `buildMergedShapeWire`), rebuilt when the list or the owner's scale changes. While one of its shapes is
 * being edited, the owner switches to a mesh per shape, built then: those are placed every frame from the
 * shapes read LIVE through `read` — the viewport handles rewrite them on every pointer move and only ask
 * for a reconcile when the drag ends — and they tint: the edited shape in {@link SELECTED_SHAPE_COLOR},
 * the rest faded to {@link UNSELECTED_SHAPE_DIM} of their channel colour. A shape whose type no longer
 * matches the mesh built for it (a convert or a removal in flight) keeps the reconciled one until the
 * next reconcile rebuilds.
 */
function ensureShapeGroup(
  scene: Scene,
  target: Node,
  debugName: string,
  channel: CollisionChannel,
  shapes: ShapeDescription[],
  read: () => ShapeDescription[] | undefined,
  color: [number, number, number],
  follow: (debug: Node) => void,
) {
  let group = scene.getNodesByName(debugName)[0];
  if (!group) {
    group = chrome(new Node(debugName));
    scene.addNode(group);
  }
  const debug = group;
  let state = shapeGroupStates.get(debug);
  if (!state) {
    state = { merged: null, mergedFrom: null, mergedScale: '', mergedSig: '', meshes: [], meshesSig: '' };
    shapeGroupStates.set(debug, state);
  }
  const st = state;

  const merge = (list: ShapeDescription[]) => {
    const scale = target.worldScale;
    const key = `${scale[0]},${scale[1]},${scale[2]}`;
    if (list === st.mergedFrom && key === st.mergedScale) return;
    st.mergedFrom = list;
    st.mergedScale = key;
    const sig = bakedShapesSignature(list, scale);
    if (st.merged && sig === st.mergedSig) return;
    // Owned outright (built here, never shared), so its buffers go with it: a scale drag rebuilds per frame.
    if (st.merged) { debug.removeChild(st.merged); st.merged.dispose(); }
    st.merged = buildMergedShapeWire(list, color, scale);
    st.mergedSig = sig;
    if (st.merged) debug.addChild(st.merged);
  };
  const dropMeshes = () => {
    for (const mesh of st.meshes) { debug.removeChild(mesh); mesh.dispose(); }
    st.meshes = [];
  };

  // The per-shape meshes no longer match the list: drop them, the next edit builds them afresh.
  const meshesSig = shapesSignature(shapes, target.worldScale);
  if (st.meshes.length && st.meshesSig !== meshesSig) dropMeshes();
  merge(shapes);

  const dimmed = color.map(c => c * UNSELECTED_SHAPE_DIM) as [number, number, number];
  // Every frame: dragging the transform gizmo changes neither the shapes nor their signature, but it
  // does move and rescale every collider.
  debug.onUpdate = () => {
    follow(debug);
    const live = read() ?? shapes;
    const selected = selectedCollisionShape();
    const editing = selected && selected.nodeId === target.id && selected.channel === channel ? selected.index : -1;
    if (editing < 0) {
      // Edits arrive as new lists (and a drag's end reconciles), so this rebuilds once per change.
      merge(live);
      if (st.merged) st.merged.visible = true;
      if (st.meshes.length) dropMeshes();
      return;
    }
    if (st.merged) st.merged.visible = false;
    if (!st.meshes.length) {
      shapes.forEach((shape, i) => {
        const mesh = buildShapeDebugMesh(shape, color, target.worldScale);
        if (mesh) { mesh.name = `${SHAPE_PREFIX}${i}`; debug.addChild(mesh); st.meshes.push(mesh); }
      });
      st.meshesSig = meshesSig;
    }
    for (const child of st.meshes) {
      const i = Number(child.name.slice(SHAPE_PREFIX.length));
      const shape = live[i]?.type === shapes[i]?.type ? live[i] : shapes[i];
      if (shape) applyShapeTransform(child, shape, target.worldScale);
      child.model.material.properties.set('color', i === editing ? SELECTED_SHAPE_COLOR : dimmed);
    }
  };
}

/** The convex hull builder's version, stamped on every hull (`v`): an older one is rebuilt on load. */
export const HULL_VERSION = 5;
/**
 * Rebuild any convex shape not stamped with HULL_VERSION from its node's current geometry. When the
 * geometry is gone the shape is still stamped, so the rebuild is not retried on every reconcile.
 */
function migrateConvexShapes(owners: readonly (ColliderNode | TriggerNode)[]) {
  for (const target of owners) {
    const entry = target as { shapes: ShapeDescription[] };
    if (!entry.shapes.some((s) => s.type === 'convex' && s.v !== HULL_VERSION)) continue;

    // The hull is of what the collider carries: the meshes under it (those it was built from), in its own space.
    const source = shapeFitSource(target);
    entry.shapes = entry.shapes.map((s) => {
      if (s.type !== 'convex' || s.v === HULL_VERSION) return s;
      const positions = collectHullPositions(source, target, s.sources);
      const hull = positions ? hullFromPositions(positions, s.quality) : null;
      return hull
        ? { ...s, vertices: hull.vertices, faces: hull.faces, offset: hull.center, v: HULL_VERSION }
        : { ...s, v: HULL_VERSION };
    });
  }
}

// A per-node world-AABB wireframe (a unit cube stretched to the node's bounds each frame). Top-level so
// it inherits no transform: `getBoundingBox()` is already world-space. An empty geometry's zero extent
// is clamped so the cube stays a thin sliver rather than a degenerate scale.
function ensureAabbBox(scene: Scene, target: Node) {
  const name = `${AABB_PREFIX}${target.id}`;
  let group = scene.getNodesByName(name)[0] as ModelNode | undefined;
  if (!group) {
    const model = new Model(Geometry.Cube(1, 1, 1, true), Material.Basic({ color: [0.3, 0.9, 0.9] }, { wireframe: true, castShadow: false }));
    group = chrome(new ModelNode(name, model));
    scene.addNode(group);
  }
  const box = group;
  box.onUpdate = () => {
    const bb = target.getBoundingBox();
    const cx = (bb.min[0] + bb.max[0]) / 2, cy = (bb.min[1] + bb.max[1]) / 2, cz = (bb.min[2] + bb.max[2]) / 2;
    const sx = Math.max(bb.max[0] - bb.min[0], 1e-3), sy = Math.max(bb.max[1] - bb.min[1], 1e-3), sz = Math.max(bb.max[2] - bb.min[2], 1e-3);
    box.setPosition(Vec.vec3.fromValues(cx, cy, cz))
       .setRotation(Vec.vec3.fromValues(0, 0, 0))
       .setScale(Vec.vec3.fromValues(sx, sy, sz));
  };
}

/**
 * Wireframe of a terrain's collision heightfield, in terrain-local space (the debug group sits at the
 * landscape's world origin, where `Terrain.setOrigin` puts the physics body). Vertices must use
 * `Terrain._buildChunkGeometry`'s mapping: x = -half + c*e, z = -half + r*e, y = height.
 * Downsampled to ~64 quads per side.
 */
function buildTerrainDebugMesh(terrain: any): ModelNode | null {
  const R: number = terrain.resolution, size: number = terrain.size, e: number = terrain.elementSize;
  const H: Float32Array = terrain.heights;
  if (!R || !H || H.length < R * R) return null;
  const half = size / 2;
  const step = Math.max(1, Math.floor((R - 1) / 64));

  const idx: number[] = [];
  for (let c = 0; c < R; c += step) idx.push(c);
  if (idx[idx.length - 1] !== R - 1) idx.push(R - 1);

  const positions: [number, number, number][] = [];
  const normals: [number, number, number][] = [];
  const uvs: [number, number][] = [];
  for (const r of idx)
    for (const c of idx) {
      positions.push([-half + c * e, H[r * R + c], -half + r * e]);
      normals.push([0, 1, 0]);
      uvs.push([0, 0]);
    }

  const stride = idx.length;
  const indices: number[] = [];
  for (let i = 0; i < idx.length - 1; i++)
    for (let j = 0; j < idx.length - 1; j++) {
      const tl = i * stride + j, tr = tl + 1, bl = (i + 1) * stride + j, br = bl + 1;
      indices.push(tl, bl, tr, tr, bl, br);
    }

  const geometry = new Geometry(positions, normals, uvs, undefined, undefined, indices);
  // Coplanar with the heightfield it traces, so it needs the same nudge the navmesh overlays take.
  // This one never had any separation at all and stippled from the first frame.
  return chrome(new ModelNode(TERRAIN_PREFIX, new Model(geometry, Material.Basic({ color: [1, 0, 0] },
    { wireframe: true, castShadow: false, depthNudge: COPLANAR_NUDGE }))));
}

// Cheap identity of a terrain's heights, so the wireframe rebuilds only when the surface is sculpted.
function terrainSignature(terrain: any): string {
  const R: number = terrain.resolution, H: Float32Array = terrain.heights;
  let sum = 0;
  const stepN = Math.max(1, Math.floor((H?.length ?? 1) / 512));
  for (let i = 0; i < (H?.length ?? 0); i += stepN) sum += H[i] * (i + 1);
  return `${R}|${terrain.size}|${terrain.elementSize}|${H?.length ?? 0}|${sum.toFixed(3)}`;
}

// Ensure a terrain heightfield wireframe following the landscape's world origin.
// `landscape` is a LandscapeNode, accessed structurally to avoid a hard type import.
/** Line pairs for a unit cylinder (radius 0.5, height 1, centred): two rings and eight uprights. */
function unitCylinderLines(segments = 24): { positions: [number, number, number][]; indices: number[] } {
  const positions: [number, number, number][] = [];
  const indices: number[] = [];
  for (const y of [-0.5, 0.5]) {
    const base = positions.length;
    for (let i = 0; i < segments; i++) {
      const a = (i / segments) * Math.PI * 2;
      positions.push([Math.cos(a) * 0.5, y, Math.sin(a) * 0.5]);
      indices.push(base + i, base + (i + 1) % segments);
    }
  }
  // Eight uprights, every `segments / 8` steps (segments is a multiple of 8, so the index is whole).
  for (let i = 0; i < segments; i += segments / 8) indices.push(i, i + segments);
  return { positions, indices };
}

/**
 * A wireframe of one foliage collider at UNIT size (full extent 1 on every axis), placed and sized with
 * {@link placeFoliageColliderWire}. Shared by the viewport overlay and the collider editor's preview.
 */
export function buildFoliageColliderWire(shape: FoliageCollision['shape'], color = FOLIAGE_COLLIDER_COLOR): ModelNode {
  const lines = shape === 'box' ? unitBoxLines()
    : shape === 'sphere' ? (() => { const l = unitSphereLines(); return { positions: l.positions.map(p => [p[0] * 0.5, p[1] * 0.5, p[2] * 0.5] as [number, number, number]), indices: l.indices }; })()
    : unitCylinderLines();
  return wireModel(`__debug__fcol_${shape}`, lines, color);
}

/**
 * Put a collider wireframe where the physics puts the body: the instance at (x, y, z) turned by `yaw`
 * (radians, as stored), lifted by the pose's centre height and sized to its full extents. `pose` is
 * `foliageColliderPose(collision, instanceScale)` — the very function the body is built from.
 */
export function placeFoliageColliderWire(node: Node, pose: ReturnType<typeof foliageColliderPose>,
                                         x: number, y: number, z: number, yaw: number): void {
  node.setPosition([x, y + pose.offsetY, z]);
  node.setRotation([0, yaw * 180 / Math.PI, 0]);
  node.setScale([pose.size[0], pose.size[1], pose.size[2]]);
}

/** The instances whose colliders the overlay draws: those of collidable layers within `radius`, nearest first, capped. */
export function nearestFoliageColliders(
  layers: readonly { collision: FoliageCollision | null; count: number;
                     forEachInstanceNear(x: number, z: number, r: number, cb: (i: number, x: number, y: number, z: number, yaw: number, scale: number) => void): void }[],
  camX: number, camZ: number, radius: number, cap: number,
): { collision: FoliageCollision; x: number; y: number; z: number; yaw: number; scale: number }[] {
  const out: { collision: FoliageCollision; x: number; y: number; z: number; yaw: number; scale: number; d2: number }[] = [];
  const r2 = radius * radius;
  for (const layer of layers) {
    const collision = layer.collision;
    if (!collision || layer.count === 0) continue;
    layer.forEachInstanceNear(camX, camZ, radius, (_i, x, y, z, yaw, scale) => {
      const d2 = (x - camX) * (x - camX) + (z - camZ) * (z - camZ);
      if (d2 <= r2) out.push({ collision, x, y, z, yaw, scale, d2 });
    });
  }
  out.sort((a, b) => a.d2 - b.d2);
  return out.slice(0, Math.max(0, cap));
}

/**
 * The foliage collider overlay of one landscape: a top-level group whose children are pooled wireframes,
 * re-placed from its own `onUpdate` — a scatter or erase stroke emits no structural event, so the
 * reconcile alone would never see the instances move. Rebuilt only when the camera has moved a couple
 * of metres or a layer's instances or collider changed.
 */
function ensureFoliageColliderOverlay(scene: Scene, landscape: any) {
  const name = `${FOLIAGE_PREFIX}${landscape.id}`;
  let group = scene.getNodesByName(name)[0];
  if (!group) { group = chrome(new Node(name)); scene.addNode(group); }
  const g = group;
  const state: { key: string; pool: Map<string, ModelNode[]> } =
    ((g as any).__foliageOverlay ??= { key: '', pool: new Map() });
  g.onUpdate = () => {
    const terrain = landscape.terrain;
    const cam = scene.activeCamera?.worldPosition;
    if (!terrain || !cam) return;
    const layers = (terrain.foliage as any[]).filter(l => l.collision && l.count > 0);
    const key = `${landscape.visible}|${Math.round(cam[0] / 2)},${Math.round(cam[2] / 2)}|` +
      layers.map(l => `${l.key}:${l.version}:${JSON.stringify(l.collision)}`).join(';');
    if (key === state.key) return;
    state.key = key;

    const settings = terrain.foliageColliders ?? { radius: 40, maxBodies: 256 };
    const wanted = landscape.visible ? nearestFoliageColliders(layers, cam[0], cam[2], settings.radius, settings.maxBodies) : [];
    const used = new Map<string, number>();
    for (const w of wanted) {
      const pose = foliageColliderPose(w.collision, w.scale);
      const pool = state.pool.get(pose.shape) ?? [];
      state.pool.set(pose.shape, pool);
      const k = used.get(pose.shape) ?? 0;
      used.set(pose.shape, k + 1);
      let wire = pool[k];
      if (!wire) { wire = buildFoliageColliderWire(pose.shape); pool.push(wire); g.addChild(wire); }
      wire.visible = true;
      placeFoliageColliderWire(wire, pose, w.x, w.y, w.z, w.yaw);
    }
    for (const [shape, pool] of state.pool)
      for (let k = used.get(shape) ?? 0; k < pool.length; k++) pool[k].visible = false;
    g.updateTransforms();
  };
}

function ensureTerrainDebug(scene: Scene, landscape: any) {
  const name = `${TERRAIN_PREFIX}${landscape.id}`;
  const sig = terrainSignature(landscape.terrain);
  const cache = sigMapFor(scene);

  let group = scene.getNodesByName(name)[0];
  const stale = !group || cache.get(name) !== sig;
  if (stale) {
    if (group) scene.removeNode(group);
    const mesh = buildTerrainDebugMesh(landscape.terrain);
    if (!mesh) return;
    mesh.name = name;
    scene.addNode(mesh);
    group = mesh;
    cache.set(name, sig);
  }
  const g = group;
  g.onUpdate = () => {
    g.setPosition(landscape.worldPosition).setRotation(Vec.vec3.fromValues(0, 0, 0));
  };
}

/** The baked navmesh's colour: orange, against the light-blue preview of what a bake would keep now. */
const NAV_BAKED_COLOR: [number, number, number] = [1, 0.55, 0.1];

/**
 * How far the bake is pulled toward the camera: further than the preview (COPLANAR_NUDGE), so it sits over the
 * light-blue surface it was made from even where its welded points lie a few millimetres off it.
 */
const NAV_BAKED_NUDGE = COPLANAR_NUDGE * 4;

/**
 * A baked navigation mesh, in orange: a translucent fill of its regions, no wireframe. Shown with the
 * selected node's light-blue preview (what a bake would keep now): the fill writes depth and draws before the other
 * helpers, so the light blue under a baked floor is hidden and shows only where the level is walkable but not baked
 * yet -- the part that changed since the bake.
 *
 * Drawn at the WORLD ORIGIN with an identity transform, unlike the terrain wireframe which follows its
 * landscape: navmesh data is baked in world space precisely so that moving the node cannot invalidate
 * a path, and following the node here would smear the overlay away from the surface it describes.
 *
 * Each stored region is a convex contour, so a fan from its first vertex is a valid triangulation --
 * the same property that lets the funnel cross one in a straight line.
 */
function buildNavMeshDebugMesh(navMesh: NavMeshNode, name: string): ModelNode | null {
  const data = navMesh.data;
  const counts = data.counts;
  const verts = data.vertices;
  if (!counts || counts.length === 0) return null;

  const positions: [number, number, number][] = [];
  const normals: [number, number, number][] = [];
  const uvs: [number, number][] = [];
  const fill: number[] = [];

  let read = 0;
  for (let r = 0; r < counts.length; r++) {
    const count = counts[r];
    if (count < 3 || (read + count) * 3 > verts.length) break;
    const base = positions.length;
    for (let i = 0; i < count; i++) {
      const b = (read + i) * 3;
      positions.push([verts[b], verts[b + 1], verts[b + 2]]);
      normals.push([0, 1, 0]);
      uvs.push([0, 0]);
    }
    for (let i = 1; i + 1 < count; i++) fill.push(base, base + i, base + i + 1);
    read += count;
  }
  if (fill.length === 0) return null;

  // `depthNudge` instead of a world-space lift: this mesh and the floor it was baked from are the same
  // plane by construction, and a fixed lift only separates them near the camera.
  return chrome(new ModelNode(name, new Model(
    new Geometry(positions, normals, uvs, undefined, undefined, fill, false),
    Material.Basic({ color: NAV_BAKED_COLOR, opacity: 0.5 },
      { castShadow: false, side: 'double', depthNudge: NAV_BAKED_NUDGE, overlayDepthWrite: true }))));
}

/** Take a navmesh overlay (the bake, or its preview) out of the scene, its buffers with it: each is built here. */
function dropNavOverlay(scene: Scene, node: Node): void {
  scene.removeNode(node);
  if (node instanceof ModelNode) node.dispose();
  for (const child of node.children) if (child instanceof ModelNode) child.dispose();
}

/** Cheap identity of a bake, so the overlay is rebuilt only when the mesh actually changes. */
function navMeshSignature(navMesh: NavMeshNode): string {
  const data = navMesh.data;
  const counts = data.counts;
  const verts = data.vertices;
  if (!counts || counts.length === 0) return 'empty';
  // Length plus a few sampled coordinates: a re-bake that produced identical geometry should not
  // churn the mesh, and one that moved a region will differ in at least one of these.
  let hash = 0;
  for (let i = 0; i < verts.length; i += Math.max(3, Math.floor(verts.length / 96)) ) hash += verts[i] * (i + 1);
  return counts.length + '|' + verts.length + '|' + hash.toFixed(3);
}

/** The colours of a baked 2D graph's lines: walks cyan, jumps amber, drops violet, open air cyan. */
const NAV2D_COLORS = {
  walk: [0.1, 0.85, 0.75] as [number, number, number],
  jump: [0.95, 0.75, 0.25] as [number, number, number],
  drop: [0.8, 0.5, 1] as [number, number, number],
  air: [0.1, 0.85, 0.75] as [number, number, number],
};

/** What a 2D bake's lines were built from: rebuilt when a re-bake stores another graph. */
function navGraph2DSignature(navMesh: NavMeshNode): string {
  const d = navMesh.graph2DData;
  return `2d|${navMesh.bakedSource2D ?? ''}|${d.nodes.length}|${d.edges.length}|${d.free.length}|${d.bounds.join(',')}`;
}

/**
 * A 2D Nav Mesh's baked graph, as lines on the 2D view: each point a tick on the surface it stands on, the walks along
 * it, the jumps as arcs, the drops off a ledge and down, a flier's open air as its outline. In world space at the node's
 * depth, as the 3D mesh is: the graph is baked in world space and does not follow the node.
 */
function ensureNavGraph2DDebug(scene: Scene, navMesh: NavMeshNode) {
  const name = NAVMESH_PREFIX + navMesh.id;
  const sig = navGraph2DSignature(navMesh);
  const cache = sigMapFor(scene);
  const existing = scene.getNodesByName(name)[0];
  if (existing && cache.get(name) === sig) return;
  // Its lines are built here and owned outright: their buffers go with it.
  if (existing) dropNavOverlay(scene, existing);
  if (!navMesh.isBaked) { cache.delete(name); return; }
  const lines = navGraph2DLines(navMesh.graph2DData, navMesh.worldPosition[2]);
  const holder = chrome(new Node(name));
  // Named off the navmesh prefix: the clean-up pass reads an id after it, and would drop these as orphans.
  for (const kind of ['walk', 'jump', 'drop', 'air'] as const) {
    if (lines[kind].indices.length) holder.addChild(wireModel(`__debug__nav2d_${kind}`, lines[kind], NAV2D_COLORS[kind]));
  }
  scene.addNode(holder);
  cache.set(name, sig);
}

/** The selected navmesh's bake: the orange mesh in 3D (buildNavMeshDebugMesh), the graph's lines in 2D. */
function ensureNavMeshDebug(scene: Scene, navMesh: NavMeshNode) {
  if (navMesh.space === '2D') return ensureNavGraph2DDebug(scene, navMesh);
  const name = NAVMESH_PREFIX + navMesh.id;
  const sig = navMeshSignature(navMesh);
  const cache = sigMapFor(scene);

  const existing = scene.getNodesByName(name)[0];
  if (existing && cache.get(name) === sig) return;
  if (existing) dropNavOverlay(scene, existing);

  const mesh = buildNavMeshDebugMesh(navMesh, name);
  if (!mesh) { cache.delete(name); return; }
  scene.addNode(mesh);
  cache.set(name, sig);
}

/**
 * The navmesh bake VOLUME, and a live preview of what it currently captures.
 *
 * Two overlays for one node, because they answer two different questions. The wireframe box says
 * "here is what I am asking to be navigable"; the cyan surface says "here is what you would actually
 * get". An author moving the box needs both at once — the whole reason a bake volume is hard to place
 * blind is that a box is a claim about geometry you cannot see inside it.
 *
 * Both are drawn ONLY for the selected navmesh node. A level with a small-agent bake and an ogre bake
 * would otherwise paint two overlapping translucent sheets, and the sum of two 35%-opacity surfaces is
 * not a reading of either.
 */

/**
 * The level's collider + terrain soup, cached per scene.
 *
 * Gathering walks every body and triangulates every heightfield, which is far too much to redo while
 * someone drags a gizmo. The volume clip and the slope filter run against this on every reconcile;
 * only {@link invalidateNavSoup} forces the walk again.
 */
const navSoupCache = new WeakMap<Scene, { soup: TriangleSoup; obstacles: NavObstacle[] }>();

/**
 * Drop the cached soup, so the next preview re-walks the scene.
 *
 * Called for the three things that actually change the level's walkable geometry: a collider edit, a
 * structural scene change, and the end of a transform drag. Deliberately NOT called for a payload-less
 * `SCENE_CHANGED`, which is what an inspector slider emits — re-gathering the whole level on every
 * frame of a "max slope" drag would be a lot of work to produce the same soup.
 */
export function invalidateNavSoup(scene: Scene | null | undefined) {
  if (scene) navSoupCache.delete(scene);
}

/** What an unselected navmesh's plan is given: planNavOverlays returns before reading it. */
const EMPTY_SOUP = { positions: new Float32Array(0) } as unknown as TriangleSoup;
const EMPTY_GATHER = { soup: EMPTY_SOUP, obstacles: [] as NavObstacle[] };

function navSoupFor(scene: Scene): { soup: TriangleSoup; obstacles: NavObstacle[] } {
  let gathered = navSoupCache.get(scene);
  if (!gathered) {
    const { soup, obstacles } = gatherNavSoup(scene.root);
    gathered = { soup, obstacles };
    navSoupCache.set(scene, gathered);
  }
  return gathered;
}

/**
 * Wireframe of the bake box, following the plan's transform every frame.
 *
 * `onUpdate` rather than a one-shot placement is what makes the box track the transform gizmo with no
 * further wiring: the gizmo writes the node's position and never emits an event this reconciler
 * listens to, exactly as the collider wireframes at `ensureShapeGroup` already rely on. It re-reads
 * the PLAN each frame rather than closing over one, so a resize in the inspector lands immediately
 * and an unbounded box keeps tracking the level's extent.
 *
 * Top-level, so it inherits nothing and can carry a world transform directly.
 */
function ensureNavVolumeBox(scene: Scene, navMesh: NavMeshNode, box: NavOverlayBox) {
  const name = `${NAVVOLUME_PREFIX}${navMesh.id}`;
  let existing = scene.getNodesByName(name)[0] as ModelNode | undefined;
  if (!existing) {
    existing = chrome(new ModelNode(name, new Model(
      Geometry.Cube(1, 1, 1, true),
      Material.Basic({ color: [0, 0.9, 1] }, { wireframe: true, castShadow: false }))));
    scene.addNode(existing);
  }
  const node = existing;

  // Dimmed means "this box is the whole level, not a volume anyone authored" — see `unboundedBox`.
  // Set every pass rather than at creation: the same node survives its owner being given a size.
  node.model.material.properties.set('color', box.dimmed ? [0, 0.45, 0.55] : [0, 0.9, 1]);

  const place = (b: NavOverlayBox) => {
    node.setPosition(b.center)
        .setQuaternion(b.quaternion)
        .setScale(Vec.vec3.fromValues(b.half[0] * 2, b.half[1] * 2, b.half[2] * 2));
  };

  if (box.dimmed) {
    // An unbounded box is the level's axis-aligned extent, which does NOT follow the node — moving an
    // unbounded navmesh changes nothing about what it covers, and a box that tracked it would say
    // otherwise. So it is placed once per reconcile, and any stale `onUpdate` is cleared.
    node.onUpdate = () => {};
    place(box);
    return;
  }

  // Bounded: re-read the node every frame so the box tracks the transform gizmo, which writes the
  // transform directly and emits nothing this reconciler listens for. Recomputed from the node alone
  // rather than by re-running the plan — the plan walks the level's triangle soup, which is not
  // something to do once a frame.
  node.onUpdate = () => place(boundedBox(navMesh));
}

/**
 * The selected decal's volume as an amber wireframe box, with an arrow down its local -Y axis — the
 * direction it projects in. The shape is `decalBoxLines` (unit-box space), placed by `decalBoxFrame`.
 *
 * Top-level and re-placed from the decal every frame, for the reason `ensureNavVolumeBox` is: the
 * transform gizmo and the inspector's Size fields change the volume without emitting anything the
 * reconciler listens to. The closure is re-bound on every reconcile so it always reads the live node.
 */
/**
 * A wheel's overlay: its tyre as a circle across its axle (the vehicle rolls along +Z, so in the wheel's
 * YZ plane), the suspension as a line up to where it is attached, and a tick where it bottoms out.
 * Follows the wheel's place and its parent's turn, not its spin or steering: it shows the wheel as
 * authored, and while Play runs, where the suspension holds it.
 */
function ensureWheelDebug(scene: Scene, wheel: WheelNode) {
  const name = `${WHEEL_PREFIX}${wheel.id}`;
  const cache = sigMapFor(scene);
  const sig = `${wheel.radius}|${wheel.width}|${wheel.suspensionTravel}|${wheel.suspensionLength}`;
  let existing = scene.getNodesByName(name)[0] as ModelNode | undefined;
  if (existing && cache.get(name) !== sig) { scene.removeNode(existing); existing.dispose(); existing = undefined; }
  if (!existing) {
    const positions: [number, number, number][] = [];
    const indices: number[] = [];
    const line = (a: [number, number, number], b: [number, number, number]) => {
      indices.push(positions.length, positions.length + 1);
      positions.push(a, b);
    };
    const r = wheel.radius, half = wheel.width / 2, segments = 24;
    for (const x of [-half, half]) {
      for (let i = 0; i < segments; i++) {
        const a = (i / segments) * Math.PI * 2, b = ((i + 1) / segments) * Math.PI * 2;
        line([x, Math.cos(a) * r, Math.sin(a) * r], [x, Math.cos(b) * r, Math.sin(b) * r]);
      }
    }
    for (const [y, z] of [[r, 0], [-r, 0], [0, r], [0, -r]]) line([-half, y, z], [half, y, z]);
    const length = Math.max(wheel.suspensionLength, wheel.suspensionTravel), travel = wheel.suspensionTravel;
    line([0, 0, 0], [0, length, 0]);
    line([-0.08, travel, 0], [0.08, travel, 0]);
    line([-0.05, length, 0], [0.05, length, 0]);
    existing = wireModel(name, { positions, indices }, [1, 0, 0]);
    scene.addNode(existing);
    cache.set(name, sig);
  }
  const node = existing;
  const place = () => {
    node.setPosition(wheel.worldPosition);
    node.setQuaternion((wheel.parent ?? wheel).worldQuaternion);
  };
  place();
  node.onUpdate = place;
}

/** A cross at a hitched Vehicle's hitch point, turned with the vehicle. */
function ensureHitchDebug(scene: Scene, vehicle: VehicleNode) {
  const name = `${HITCH_PREFIX}${vehicle.id}`;
  let existing = scene.getNodesByName(name)[0] as ModelNode | undefined;
  if (!existing) {
    const r = 0.15;
    const positions: [number, number, number][] = [[-r, 0, 0], [r, 0, 0], [0, -r, 0], [0, r, 0], [0, 0, -r], [0, 0, r]];
    existing = wireModel(name, { positions, indices: [0, 1, 2, 3, 4, 5] }, [1, 0, 0]);
    scene.addNode(existing);
  }
  const node = existing;
  const place = () => {
    const m = vehicle.worldTransform, h = vehicle.hitchPoint;
    node.setPosition([0, 1, 2].map(k => m[k] * h[0] + m[4 + k] * h[1] + m[8 + k] * h[2] + m[12 + k]) as unknown as Vec.vec3);
    node.setQuaternion(vehicle.worldQuaternion);
  };
  place();
  node.onUpdate = place;
}

/**
 * A Joint's overlay, in its own frame: its main axis (X, long) and its second (Y), and what its type limits — a
 * hinge's arc of angles from Y about X, a slider's range along X, a cone-twist's cone about X, a distance joint's
 * line to its other end, a wheel's suspension travel along Y. Rebuilt when its settings change; placed every frame.
 * A second line (`:link`) runs to the Collider it is connected to.
 */
function ensureJointDebug(scene: Scene, joint: JointNode) {
  const name = `${JOINT_PREFIX}${joint.id}`;
  const cache = sigMapFor(scene);
  const sig = [joint.jointType, joint.limited, joint.minAngle, joint.maxAngle, joint.minPosition, joint.maxPosition, joint.swingLimit,
    joint.twistLimit, joint.otherEnd.join(','), joint.suspensionTravel].join('|');
  let existing = scene.getNodesByName(name)[0] as ModelNode | undefined;
  if (existing && cache.get(name) !== sig) { scene.removeNode(existing); existing.dispose(); existing = undefined; }
  if (!existing) {
    const positions: [number, number, number][] = [];
    const indices: number[] = [];
    const line = (a: [number, number, number], b: [number, number, number]) => { indices.push(positions.length, positions.length + 1); positions.push(a, b); };
    const deg = Math.PI / 180;
    // The axes: X with an arrowhead, Y shorter.
    line([0, 0, 0], [0.45, 0, 0]); line([0.45, 0, 0], [0.38, 0.04, 0]); line([0.45, 0, 0], [0.38, -0.04, 0]);
    line([0, 0, 0], [0, 0.2, 0]);
    const arc = (from: number, to: number, r: number) => {
      const n = Math.max(4, Math.ceil(Math.abs(to - from) / (10 * deg)));
      for (let i = 0; i < n; i++) {
        const a = from + (to - from) * i / n, b = from + (to - from) * (i + 1) / n;
        line([0, Math.cos(a) * r, Math.sin(a) * r], [0, Math.cos(b) * r, Math.sin(b) * r]);
      }
    };
    switch (joint.jointType) {
      case 'hinge':
        if (joint.limited) {
          arc(joint.minAngle * deg, joint.maxAngle * deg, 0.3);
          for (const t of [joint.minAngle, joint.maxAngle]) line([0, 0, 0], [0, Math.cos(t * deg) * 0.3, Math.sin(t * deg) * 0.3]);
        } else arc(0, 2 * Math.PI, 0.25);
        break;
      case 'slider':
        if (joint.limited) {
          line([joint.minPosition, 0, 0], [joint.maxPosition, 0, 0]);
          for (const x of [joint.minPosition, joint.maxPosition]) { line([x, -0.06, 0], [x, 0.06, 0]); line([x, 0, -0.06], [x, 0, 0.06]); }
        }
        break;
      case 'coneTwist': {
        const s = Math.min(89, joint.swingLimit) * deg, len = 0.4, r = Math.tan(s) * len;
        for (let i = 0; i < 16; i++) {
          const a = (i / 16) * 2 * Math.PI, b = ((i + 1) / 16) * 2 * Math.PI;
          line([len, Math.cos(a) * r, Math.sin(a) * r], [len, Math.cos(b) * r, Math.sin(b) * r]);
        }
        for (const a of [0, Math.PI / 2, Math.PI, 1.5 * Math.PI]) line([0, 0, 0], [len, Math.cos(a) * r, Math.sin(a) * r]);
        arc(-joint.twistLimit * deg, joint.twistLimit * deg, 0.15);
        break;
      }
      case 'distance': {
        const e = joint.otherEnd;
        line([0, 0, 0], [e[0], e[1], e[2]]);
        line([e[0] - 0.06, e[1], e[2]], [e[0] + 0.06, e[1], e[2]]); line([e[0], e[1] - 0.06, e[2]], [e[0], e[1] + 0.06, e[2]]);
        break;
      }
      case 'wheel': {
        const t = joint.suspensionTravel;
        line([0, -t, 0], [0, t, 0]);
        for (const y of [-t, t]) line([0, y, -0.06], [0, y, 0.06]);
        break;
      }
      case 'ball': arc(0, 2 * Math.PI, 0.2); break;
      default: break;
    }
    existing = wireModel(name, { positions, indices }, JOINT_COLOR);
    scene.addNode(existing);
    cache.set(name, sig);
  }
  const node = existing;
  const place = () => {
    node.setPosition(joint.worldPosition);
    node.setQuaternion(joint.worldQuaternion);
  };
  place();
  node.onUpdate = place;

  // The line to what it holds to: the connected Collider's origin.
  const linkName = `${name}:link`;
  let link = scene.getNodesByName(linkName)[0] as ModelNode | undefined;
  const target = joint.connected?.collider ?? null;
  if (!target) { if (link) { scene.removeNode(link); link.dispose(); } return; }
  if (!link) {
    link = wireModel(linkName, { positions: [[0, 0, 0], [0, 0, 1]], indices: [0, 1] }, JOINT_COLOR);
    scene.addNode(link);
  }
  const line = link;
  const aim = () => {
    const from = joint.worldPosition, to = target.worldPosition;
    const d = Vec.vec3.sub(Vec.vec3.create(), to as Vec.vec3, from as Vec.vec3);
    const length = Vec.vec3.length(d);
    line.setPosition(from);
    if (length > 1e-6) line.setQuaternion(Vec.quat.rotationTo(Vec.quat.create(), [0, 0, 1], Vec.vec3.scale(d, d, 1 / length)));
    line.setScale([1, 1, Math.max(1e-4, length)]);
  };
  aim();
  line.onUpdate = aim;
}

function ensureDecalBox(scene: Scene, decal: DecalNode, frame: DecalOverlayFrame) {
  const name = `${DECALBOX_PREFIX}${decal.id}`;
  let existing = scene.getNodesByName(name)[0] as ModelNode | undefined;
  if (!existing) {
    const lines = decalBoxLines();
    // Every vertex needs a normal and a uv even though the basic program reads neither: the VAO is
    // strided by the program's attribute list, and `getData()` skips empty arrays.
    const geometry = new Geometry(lines.positions, lines.positions.map(() => [0, 1, 0] as [number, number, number]),
      lines.positions.map(() => [0, 0] as [number, number]), undefined, undefined, lines.indices, false);
    existing = chrome(new ModelNode(name, new Model(geometry,
      Material.Basic({ color: [1, 0.68, 0.25] }, { wireframe: true, castShadow: false }))));
    scene.addNode(existing);
  }
  const node = existing;
  const place = (f: DecalOverlayFrame) => { node.setPosition(f.center).setQuaternion(f.quaternion).setScale(f.scale); };
  place(frame);
  node.onUpdate = () => place(decalBoxFrame(decal.volumeMatrix));
}

/**
 * The cyan surface: every triangle the plan says is walkable inside the volume.
 *
 * The triangles come from `walkableSoup`, the SAME predicate `bakeNavMesh` filters with — that
 * sharing is the point of the whole overlay. A preview computed from its own copy of the slope
 * arithmetic could disagree with the bake, and the disagreement would only ever show up as an agent
 * refusing to walk somewhere painted walkable.
 *
 * Double-sided: a surface the author is looking at from below is still one they need to see.
 * `_cullFor` maps `side: 'double'` to `cullMode: 'none'` on the overlay pipeline, so this is honoured.
 */
function buildNavPreviewMesh(walkable: TriangleSoup): ModelNode | null {
  const count = walkable.positions.length / 3;
  if (count < 3) return null;

  const positions: [number, number, number][] = [];
  const normals: [number, number, number][] = [];
  const uvs: [number, number][] = [];
  const indices: number[] = [];
  for (let i = 0; i < count; i++) {
    const b = i * 3;
    positions.push([walkable.positions[b], walkable.positions[b + 1], walkable.positions[b + 2]]);
    // Flat up, like the baked wireframe: this is an unlit overlay, so a real normal buys nothing and
    // computing one per triangle would only slow the rebuild down.
    normals.push([0, 1, 0]);
    uvs.push([0, 0]);
    indices.push(i);
  }

  // `calculateTangents: false` — the last argument, and not an oversight. It defaults to true, and
  // with every UV at [0,0] the tangent solve is both wasted work on every rebuild and a source of
  // NaNs. The basic program declares only position and texCoord, so it never reads them.
  const geometry = new Geometry(positions, normals, uvs, undefined, undefined, indices, false);

  const node = chrome(new ModelNode(NAVPREVIEW_PREFIX, new Model(
    geometry,
    // No `transparent: true`. The alpha comes from the OVERLAY PASS, which declares `OVERLAY_BLEND`
    // on every helper pipeline regardless; and an `editorOnly` node is diverted into `helperNodes`
    // before the renderer's transparent/opaque split ever runs, so the flag could not route it
    // anywhere different even if it wanted to. Setting it would only send the next reader looking
    // for a transparent queue this never enters.
    Material.Basic({ color: [0, 0.9, 1], opacity: 0.35 },
      { castShadow: false, side: 'double', depthNudge: COPLANAR_NUDGE }))));
  return node;
}

/**
 * Why the last plan declined to paint a preview, per navmesh id, or absent when it did paint one.
 *
 * Read by the Nav Mesh inspector so a level too big to fill says so. The reconciler already computes
 * the plan every pass, and this is a single number — cheaper and more honest than having the panel
 * re-walk the level to answer the same question, and far better than a cyan sheet that silently does
 * not appear on exactly the levels most likely to need it.
 */
const navPreviewSkipped = new Map<string, number>();

/** Triangles the preview refused to draw for this navmesh, or null when it drew (or drew nothing). */
export function navPreviewSkippedFor(id: string): number | null {
  return navPreviewSkipped.get(id) ?? null;
}

function ensureNavPreview(scene: Scene, navMesh: NavMeshNode, plan: NavOverlayPlan) {
  if (plan.previewSkipped) navPreviewSkipped.set(navMesh.id, plan.previewSkipped);
  else navPreviewSkipped.delete(navMesh.id);

  const name = `${NAVPREVIEW_PREFIX}${navMesh.id}`;
  const sig = navPreviewSignature(plan);
  const cache = sigMapFor(scene);

  const existing = scene.getNodesByName(name)[0];
  if (existing && cache.get(name) === sig) return;
  if (existing) dropNavOverlay(scene, existing);

  const mesh = plan.preview ? buildNavPreviewMesh(plan.preview) : null;
  if (!mesh) { cache.delete(name); return; }
  mesh.name = name;
  scene.addNode(mesh);
  cache.set(name, sig);
}

export function reconcileEditorHelpers(
  scene: Scene,
  visibility?: DebugVisibility,
  channel: DebugChannel = 'editor',
  /**
   * The selected node's id. Only the navmesh overlays, the decal box and a sound's falloff sphere read
   * it — a bake volume, its cyan preview, a decal's projection box and an emitter's reach are authoring
   * aids for the node you are placing, not permanent scene furniture.
   */
  selectedId: string | null = null,
  options: {
    /**
     * Draw the triggers physics is testing right now (liveTriggerOverlay.ts) instead of the Trigger nodes:
     * what Play and Simulate want, where most triggers are made by scripts and switched many times a second.
     */
    liveTriggers?: boolean;
    /** A template by id, from Studio's library: what a Player Spawn's marker sizes and tests itself by. */
    playerTemplate?: MarkerTemplateOf;
    /**
     * The root of the template a template tab edits: its parts wear their viewport icons there, while inside a
     * placed copy of it they do not (wantsViewportIcon).
     */
    editedTemplateRootId?: string | null;
    /** Every selected node, `selectedId` among them: a selected directional light shows its direction arrow. */
    selectedIds?: ReadonlySet<string>;
    /**
     * Draw each motion-matched character's trails (motionTrailsOverlay.ts): while the game runs, with the eye menu's
     * Animation cards switch.
     */
    motionTrails?: boolean;
  } = {},
) {
  // With no settings supplied (or a category missing): everything on in Studio, off at runtime.
  const show = (cat: DebugCategory): boolean =>
    visibility ? visibility[cat][channel] : channel === 'editor';

  const nodes = Array.from(scene.nodes);
  // The scene's own colliders and 3D triggers: what the red and green wireframes draw. A 2D scene's
  // triggers are boxes (ensureBox2DFrame), not shapes.
  const colliders: ColliderNode[] = [];
  const triggers3D: TriggerNode[] = [];
  for (const node of nodes) {
    if (isEditorOwnedName(node.name)) continue;
    if (node instanceof ColliderNode) colliders.push(node);
    else if (node instanceof TriggerNode && !node.is2D) triggers3D.push(node);
  }
  migrateConvexShapes(colliders);
  migrateConvexShapes(triggers3D);
  // The camera Studio views through must not draw its own frustum; it would stick to the viewport.
  const viewCamera = scene.activeCamera;
  // A Player Spawn's arrow and disc: while the scene is edited only (Play makes the player; Simulate's scene
  // runs its spawn rules), with the icons.
  const spawnMarkers = show('icons') && channel === 'editor' && scene.spawnRulesEnabled === false;

  // 1-3 + spawn markers. Type-driven child icons/gizmos, added or removed to match the toggle.
  for (const node of nodes) {
    if (isEditorOwnedName(node.name)) continue;

    // One switch for every icon (the "Studio icons" row).
    const icons = show('icons');
    // Every node with a viewport icon (volumes, the sky, lights, sounds, effects...): its icon follows the switch,
    // and is dropped from a node that stopped wanting one (moved into a template instance, placed as part of one).
    if (viewportIconKindOf(node)) {
      if (icons && wantsViewportIcon(node, options.editedTemplateRootId ?? null)) ensureNodeIcon(node); else dropNodeIcon(node);
    }
    if (node instanceof LightNode) {
      if (icons) ensureAreaOutline(node);
      else { const outline = node.getChildByName(AREA_OUTLINE)[0]; if (outline) node.removeChild(outline); }
      // Studio's view only: never in the runtime channel, where nothing is selected.
      ensureSunArrow(node, channel === 'editor' && (node.id === selectedId || !!options.selectedIds?.has(node.id)));
    } else if (node instanceof SoundNode) {
      // Reconciled every pass rather than only on absence: the falloff sphere follows `maxDistance`,
      // which the inspector changes while the helper already exists.
      if (icons) ensureSoundHelpers(node, node.id === selectedId);
      else { const child = node.getChildByName(SOUND_RADIUS)[0]; if (child) node.removeChild(child); }
    } else if (node instanceof LightOccluder2DNode) {
      // What blocks 2D lights: its own row (Light occluders), lilac, as the grips.
      const wanted = show('lightOccluders');
      const existing = node.getChildByName(BOX2D_FRAME)[0];
      if (wanted && !existing) ensureCollider2DOutline(node, LIGHT_OCCLUDER_COLOR);
      else if (!wanted && existing) node.removeChild(existing);
    } else if (node instanceof CharacterBody2DNode || node instanceof Body2DNode || (node instanceof TriggerNode && node.is2D)) {
      // A 2D body's box is its collision shape and a 2D trigger's its trigger, so they follow the rows the 3D
      // wireframes do -- in a 2D scene, the only collision those two rows have to show.
      const wanted = show(box2DCategory(node));
      const existing = node.getChildByName(BOX2D_FRAME)[0];
      if (wanted && !existing) ensureBox2DFrame(node);
      else if (!wanted && existing) node.removeChild(existing);
    } else if (node instanceof TilemapNode) {
      const wanted = show('tileCollision');
      const existing = node.getChildByName(TILE_COLLISION)[0];
      if (wanted) ensureTileCollision(node);
      else if (existing) {
        node.removeChild(existing);
        // Its lines are built here and owned outright: their buffers go with it.
        for (const child of existing.children) if (child instanceof ModelNode) child.dispose();
      }
    } else if (node instanceof Room2DNode) {
      const existing = node.getChildByName(ROOM_FRAME)[0];
      if (icons && !existing) ensureRoomFrame(node);
      else if (!icons && existing) node.removeChild(existing);
    } else if (node instanceof Camera2DNode) {
      // Its reference frame rather than the 3D frustum gizmo: what a 2D camera shows is a rectangle.
      const existing = node.getChildByName(CAMERA2D_FRAME)[0];
      const shouldHave = icons && node !== viewCamera;
      if (shouldHave && !existing) ensureCamera2DFrame(node);
      else if (!shouldHave && existing) node.removeChild(existing);
    } else if (node instanceof PlayerSpawnNode) {
      if (spawnMarkers && !node.markForRemoval) ensurePlayerSpawnMarker(scene, node, options.playerTemplate);
    } else if (node instanceof CameraNode) {
      // Reconcile both ways so a hijacked/active camera's stale gizmo is cleaned up too.
      const existing = node.getChildByName(CAMERA_GIZMO)[0];
      const shouldHave = icons && node !== viewCamera;
      if (shouldHave && !existing) ensureCameraGizmo(node);
      else if (!shouldHave && existing) node.removeChild(existing);
    }
  }

  const wantsColliderWire = (id: string) => collisionWireShown(show('colliders'), id, selectedId, channel);
  const wantsTriggerWire = (id: string) => collisionWireShown(show('triggers'), id, selectedId, channel);

  // 4. Collider wireframes (red), following each Collider's world transform.
  for (const collider of colliders) {
    if (!wantsColliderWire(collider.id)) continue;
    // The group carries only the collider's transform; `applyShapeTransform` folds its scale in.
    const shapes = () => collider.shapes as ShapeDescription[];
    ensureShapeGroup(scene, collider, `${BODY_PREFIX}${collider.id}`, 'body', shapes(), shapes, [1, 0, 0], (debug) => {
      debug.setPosition(collider.worldPosition);
      debug.setQuaternion(collider.worldQuaternion);
    });
  }
  if (show('colliders')) {
    // Terrain heightfield collision shapes (also red) live in scene.landscapes, not in Collider nodes.
    for (const landscape of scene.landscapes) {
      if ((landscape as any).markForRemoval) continue;
      ensureTerrainDebug(scene, landscape);
    }
  }
  // 4.1 Vehicle wheels (red, with the colliders): where each tyre is and how far its spring reaches.
  if (show('colliders')) {
    for (const node of nodes) {
      if (node instanceof WheelNode && !node.markForRemoval) ensureWheelDebug(scene, node);
      else if (node instanceof VehicleNode && node.hitchTarget && !node.markForRemoval) ensureHitchDebug(scene, node);
      else if (node instanceof JointNode && !node.markForRemoval) ensureJointDebug(scene, node);
    }
  }
  // 4a. Foliage colliders (orange) on the scattered instances near the camera.
  if (show('foliageColliders')) {
    for (const landscape of scene.landscapes) {
      if ((landscape as any).markForRemoval) continue;
      ensureFoliageColliderOverlay(scene, landscape);
    }
  }

  // 4b. Navigation meshes, for the SELECTED navmesh only: its bake volume, the light-blue surface a bake would keep
  // now, and its bake in orange over it (a 2D one's baked graph), so light blue alone shows what is not baked yet.
  //
  // None of it is in the eye menu. These are authoring aids for the node being placed — the same category
  // as the selection outline and the transform gizmo, neither of which is in the eye menu either. Selecting
  // the node IS the request to see them, and the first version of this shipped invisible precisely because
  // it hid a feature's only feedback behind a toggle that is off by default and that an author has to
  // already know exists.
  for (const navMesh of scene.navMeshes) {
    // The soup only when the plan will use it: re-gathering the whole level's colliders for an UNSELECTED
    // navmesh — on every structural change, which in play mode is every spawned effect — was pure waste.
    const selected = navMesh.id === selectedId;
    // A 2D one bakes from the 2D collision world: the 3D soup's walkable preview says nothing about it.
    const gathered = selected && navMesh.space !== '2D' ? navSoupFor(scene) : EMPTY_GATHER;
    const plan = planNavOverlays(navMesh, gathered.soup, selected, gathered.obstacles);
    if (plan.box) ensureNavVolumeBox(scene, navMesh, plan.box);
    ensureNavPreview(scene, navMesh, plan);
    if (plan.baked) ensureNavMeshDebug(scene, navMesh);
  }

  // 4d. The SELECTED decal's volume and projection arrow. Selection-scoped and outside the eye menu for
  // the reason 4b is: the box is the only way to see what a decal covers, and selecting the node is the
  // request to see it. The menu's `decals` switch governs the icon billboards above.
  const selected = selectedId ? scene.getNodeById(selectedId) : null;
  const decalFrame = planDecalBox(selected);
  if (decalFrame) ensureDecalBox(scene, selected as DecalNode, decalFrame);

  // 4e. The SELECTED particle system's bounds, or force field's shape — selection-scoped like 4d. A
  // global field has no extent to draw.
  if (selected instanceof ParticleSystemNode || selected instanceof WaterVolumeNode
      || isOrientedVolume(selected) || (selected instanceof ForceFieldNode && selected.shape !== 'global'))
    ensureEffectShape(scene, selected);

  // 4f. The wind field (windFieldOverlay.ts): arrows, tracers and the sources, sampled live every frame. On
  // with the eye menu's switch, or while the Wind node or a Force Field that moves the air is selected —
  // selecting one is the request to see the air it makes. Off with no settings supplied: it is opt-in.
  const windWanted = windOverlayWanted(!!visibility?.windField?.[channel], selected ?? null, scene);
  if (windWanted) ensureWindFieldOverlay(scene);
  // 4g. Motion-matching trails (motionTrailsOverlay.ts): drawn every frame while asked for, gone otherwise.
  if (options.motionTrails) ensureMotionTrails(scene);
  else dropMotionTrails(scene);

  // 5. Trigger wireframes (green), following each Trigger's world transform. While the game runs, the live
  // overlay draws every trigger in the physics world instead — the authored ones included.
  const physics = (scene as any).physics as LiveTriggerSource | undefined;
  const live = !!options.liveTriggers && !!physics;
  if (show('triggers') && live) ensureLiveTriggerOverlay(scene, physics!, buildMergedShapeWire);
  else if (!live) {
    for (const trigger of triggers3D) {
      if (!wantsTriggerWire(trigger.id)) continue;
      const shapes = () => trigger.shapes as ShapeDescription[];
      ensureShapeGroup(scene, trigger, `${TRIGGER_PREFIX}${trigger.id}`, 'trigger', shapes(), shapes, [0, 1, 0], (debug) => {
        debug.setPosition(trigger.worldPosition);
        debug.setQuaternion(trigger.worldQuaternion);
      });
    }
  }

  // 6. Per-node world AABB boxes.
  if (show('boundingBoxes')) {
    for (const node of nodes) {
      if (node instanceof ModelNode && !isEditorOwnedName(node.name) && !(node as any).isGizmo)
        ensureAabbBox(scene, node);
    }
  }

  // 7. Remove stale or now-hidden top-level debug groups.
  const cache = sigMapFor(scene);
  const landscapeIds = new Set<string>();
  for (const landscape of scene.landscapes) landscapeIds.add((landscape as any).id);

  for (const node of nodes) {
    const drop = () => { scene.removeNode(node); cache.delete(node.name); };
    const spawnId = playerSpawnMarkerOwner(node);
    if (spawnId !== null) {
      const owner = scene.getNodeById(spawnId);
      if (!spawnMarkers || !(owner instanceof PlayerSpawnNode) || owner.markForRemoval) dropPlayerSpawnMarkerNode(scene, node);
    } else if (node.name.startsWith(BODY_PREFIX)) {
      const id = node.name.slice(BODY_PREFIX.length);
      const owner = scene.getNodeById(id);
      if (!wantsColliderWire(id) || !(owner instanceof ColliderNode) || owner.markForRemoval) drop();
    } else if (node.name.startsWith(HITCH_PREFIX)) {
      const owner = scene.getNodeById(node.name.slice(HITCH_PREFIX.length));
      if (!show('colliders') || !(owner instanceof VehicleNode) || !owner.hitchTarget || owner.markForRemoval) drop();
    } else if (node.name.startsWith(JOINT_PREFIX)) {
      const id = node.name.slice(JOINT_PREFIX.length).replace(/:link$/, '');
      const owner = scene.getNodeById(id);
      const link = node.name.endsWith(':link');
      if (!show('colliders') || !(owner instanceof JointNode) || owner.markForRemoval || (link && !owner.connected?.collider)) drop();
    } else if (node.name.startsWith(WHEEL_PREFIX)) {
      const owner = scene.getNodeById(node.name.slice(WHEEL_PREFIX.length));
      if (!show('colliders') || !(owner instanceof WheelNode) || owner.markForRemoval) drop();
    } else if (node.name.startsWith(TRIGGER_PREFIX)) {
      const id = node.name.slice(TRIGGER_PREFIX.length);
      const owner = scene.getNodeById(id);
      if (!wantsTriggerWire(id) || live || !(owner instanceof TriggerNode) || owner.is2D || owner.markForRemoval) drop();
    } else if (node.name === LIVE_TRIGGERS) {
      if (!show('triggers') || !live) { dropLiveTriggerOverlay(scene); cache.delete(node.name); }
    } else if (node.name === WIND_FIELD_OVERLAY) {
      if (!windWanted) { dropWindFieldOverlay(scene); cache.delete(node.name); }
    } else if (node.name.startsWith(TERRAIN_PREFIX)) {
      const id = node.name.slice(TERRAIN_PREFIX.length);
      if (!show('colliders') || !landscapeIds.has(id)) drop();
    } else if (node.name.startsWith(FOLIAGE_PREFIX)) {
      const id = node.name.slice(FOLIAGE_PREFIX.length);
      if (!show('foliageColliders') || !landscapeIds.has(id)) drop();
    } else if (node.name.startsWith(NAVVOLUME_PREFIX) || node.name.startsWith(NAVPREVIEW_PREFIX)) {
      const prefix = node.name.startsWith(NAVVOLUME_PREFIX) ? NAVVOLUME_PREFIX : NAVPREVIEW_PREFIX;
      const id = node.name.slice(prefix.length);
      // Selection is the only gate, matching 4b. Dropped the moment the selection moves on or the node goes
      // away; a box left behind reads as a second volume that is quietly baking nothing.
      if (id !== selectedId || !(scene.getNodeById(id) instanceof NavMeshNode)) {
        // The preview is built for each selection: its buffers go with it.
        if (prefix === NAVPREVIEW_PREFIX) { dropNavOverlay(scene, node); cache.delete(node.name); } else drop();
      }
    } else if (node.name.startsWith(DECALBOX_PREFIX)) {
      // Selection-gated like 4d: gone the moment the decal is deselected, deleted or converted.
      const id = node.name.slice(DECALBOX_PREFIX.length);
      if (id !== selectedId || !planDecalBox(scene.getNodeById(id))) drop();
    } else if (node.name.startsWith(EFFECTSHAPE_PREFIX)) {
      // Selection-gated like 4e. The suffix records which shape was built, so a field switched between
      // sphere and box drops its old wireframe instead of rescaling the wrong one.
      const [id, kind] = node.name.slice(EFFECTSHAPE_PREFIX.length).split(':');
      const owner = scene.getNodeById(id);
      const want = owner instanceof WaterVolumeNode ? waterShapeKey(owner)
        : owner instanceof ParticleSystemNode || isOrientedVolume(owner) ? 'b'
        : owner instanceof ForceFieldNode && owner.shape !== 'global' ? (owner.shape === 'sphere' ? 's' : 'b') : null;
      if (id !== selectedId || want !== kind) drop();
    } else if (node.name.startsWith(NAVMESH_PREFIX)) {
      const id = node.name.slice(NAVMESH_PREFIX.length);
      const owner = scene.getNodeById(id);
      // The bake, selection-gated like 4b: dropped when its node is deselected or gone, or when the bake was
      // cleared -- otherwise a stale mesh outlives the bake it described and reads as a navmesh that still works.
      if (id !== selectedId || !(owner instanceof NavMeshNode) || !owner.isBaked) { dropNavOverlay(scene, node); cache.delete(node.name); }
    } else if (node.name.startsWith(AABB_PREFIX)) {
      const id = node.name.slice(AABB_PREFIX.length);
      const owner = scene.getNodeById(id);
      if (!show('boundingBoxes') || !(owner instanceof ModelNode) || isEditorOwnedName(owner.name)) drop();
    }
  }
}
