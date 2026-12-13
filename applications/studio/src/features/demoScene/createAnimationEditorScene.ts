import { Scene, Camera, CameraNode, LightNode, DirectionalLight, ModelNode, Model, Geometry, Material } from 'cleo';
import type { Node } from 'cleo';
import { applyPreviewEnvironment } from './previewEnvironment';
import { PREVIEW_KEY_LIGHT_NAME, PREVIEW_FILL_LIGHT_NAME } from './createModelPreviewScene';
import { collectModelNodes } from '../../utils/modelThumbnails';

// Scene for the Animation Editor tab: auto-framed editor camera, shadow-casting key + fill lights, and a
// ground plane to catch the animated pose's shadow.
// `__editor__` names are excluded from selection and serialization.

const FOV = 55;
/** A three-quarter view from the character's front right, a little above it: a character is read by its pose. */
const PITCH = 14;
const YAW = -135;
/**
 * How far past the subject's bounding sphere the view reaches. 1.25 frames a standing character at about three
 * quarters of the view's height, and still holds a T-pose's hands in the narrow preview beside the Animator's graph.
 */
const MARGIN = 1.25;

/** What a character preview frames: where it stands, how big it is, and the floor under its feet. */
export interface PreviewBounds { center: [number, number, number]; radius: number; floorY: number }

/**
 * The bind-pose box of every model under `root`, as a preview frames it. Each model's box is shrunk back by its
 * culling margin (`ModelNode.boundsMargin`, 1.75 for a skinned mesh, which deforms on the GPU), and `radius` is
 * half the box's LARGEST side rather than its diagonal: a T-posed character is as wide as it is tall, and a
 * diagonal frames the empty corners. `floorY` is the box's bottom, where the preview's ground goes. Null when
 * nothing under `root` has a box.
 */
export function previewBounds(root: Node): PreviewBounds | null {
  root.updateTransforms?.();
  const models: ModelNode[] = [];
  collectModelNodes(root, models);
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (const m of models) {
    if (m.name?.startsWith('__editor__')) continue;
    const b = m.getBoundingBox();
    if (!b || !isFinite(b.min[0]) || !isFinite(b.max[0])) continue;
    const k = 1 / (m.boundsMargin || 1);
    for (let a = 0; a < 3; a++) {
      const c = (b.min[a] + b.max[a]) * 0.5, h = (b.max[a] - b.min[a]) * 0.5 * k;
      min[a] = Math.min(min[a], c - h);
      max[a] = Math.max(max[a], c + h);
    }
  }
  if (!isFinite(min[0])) return null;
  const center: [number, number, number] = [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2];
  const radius = Math.max(max[0] - min[0], max[1] - min[1], max[2] - min[2]) / 2;
  return { center, radius: Math.max(radius, 0.001), floorY: min[1] };
}

/**
 * Point the preview camera at a subject of bounding sphere (`center`, `radius`), from the preview's three-quarter
 * angle. `radius` must be the MESH's sphere, without the skinned culling margin (`combineBounds(root, false)`):
 * with it a rigged character reads 1.75 times its size and was framed seven metres off, a figure a few pixels tall.
 */
export function framePreviewCamera(cam: CameraNode, center: readonly number[], radius: number, view: { pitch: number; yaw: number } = { pitch: PITCH, yaw: YAW }): void {
  const r = Math.max(radius, 0.001);
  const dist = (r / Math.sin((FOV / 2) * Math.PI / 180)) * MARGIN;
  const p = view.pitch * Math.PI / 180, y = view.yaw * Math.PI / 180;
  // Forward for rotation [pitch, yaw, 0]: +Z at yaw 0, yaw = atan2(dx, dz), +pitch looks down.
  const f = [Math.sin(y) * Math.cos(p), -Math.sin(p), Math.cos(y) * Math.cos(p)];
  cam.setPosition([center[0] - f[0] * dist, center[1] - f[1] * dist, center[2] - f[2] * dist]);
  cam.setRotation([view.pitch, view.yaw, 0]);
}

/** {@link createAnimationEditorScene} framed on `subject`, the preview character, with the ground under its feet. */
export function createCharacterPreviewScene(
  scene: Scene, subject: Node, opts?: { silently?: <T>(fn: () => T) => T; environment?: boolean },
): void {
  const b = previewBounds(subject);
  createAnimationEditorScene(scene, b?.center ?? [0, 1, 0], b?.radius ?? 1, { ...opts, floorY: b?.floorY });
}

/**
 * Frame `subject` (the preview character) again in `scene`'s preview camera: the transports' Frame button and F.
 * Returns false when there is nothing to frame. Root motion may have walked it off; its pose is framed as it is now.
 */
export function reframePreview(scene: Scene | null | undefined, subject: Node | null | undefined): boolean {
  if (!scene || !subject) return false;
  const cam = scene.getNodesByName('__editor__Camera').find((n): n is CameraNode => n instanceof CameraNode);
  const b = previewBounds(subject);
  if (!cam || !b) return false;
  framePreviewCamera(cam, b.center, b.radius);
  return true;
}

/**
 * @param opts.silently EngineContext's `withoutDirty`, forwarded to applyPreviewEnvironment. Its skybox insert
 *   lands asynchronously, once the cubemap has loaded, which is usually after the tab has activated and
 *   re-armed dirty tracking: unwrapped, it marked an untouched tab unsaved and pushed an
 *   'Add __editor__skybox' undo step.
 * @param opts.environment False when the scene already asked for the preview environment (createAssetEditScene).
 * @param opts.floorY Where the ground's top goes: the character's feet (`previewBounds(...).floorY`).
 */
export function createAnimationEditorScene(
  scene: Scene, center: readonly number[], radius: number,
  opts?: { silently?: <T>(fn: () => T) => T; environment?: boolean; floorY?: number },
): void {
  const r = Math.max(radius, 0.001);

  // ONE editor camera per scene: a preview that set up the asset-edit environment first already has one, and a
  // second of the same name was the camera the view looked through while navigation drove the first (it never
  // moved). The existing one is re-framed and re-pinned instead.
  const existing = scene.getNodesByName('__editor__Camera').find((n): n is CameraNode => n instanceof CameraNode);
  const cam = existing ?? new CameraNode('__editor__Camera', new Camera({ fov: FOV, far: 100000 }));
  cam.camera.fov = FOV;
  // Near scaled to the character: a skeleton authored in millimetres sits closer than a fixed 0.1 and was clipped
  // away whole. Far stays wide, since root motion walks the character off and the view zooms out after it.
  cam.camera.near = Math.min(0.1, Math.max(r * 0.01, 1e-4));
  cam.camera.far = Math.max(100000, r * 1000);
  cam.active = true;
  framePreviewCamera(cam, center, r);
  if (!existing) scene.addNode(cam);
  scene.setActiveCamera(cam);

  const key = new LightNode(PREVIEW_KEY_LIGHT_NAME, new DirectionalLight({ ambient: [0.20, 0.20, 0.22] }));
  key.setPosition([0, 1, 0]).setRotation([115, -30, 0]);
  key.castShadows = true;
  scene.addNode(key);

  const fill = new LightNode(PREVIEW_FILL_LIGHT_NAME, new DirectionalLight({ diffuse: [0.25, 0.27, 0.32], ambient: [0, 0, 0] }));
  fill.setPosition([0, 1, 0]).setRotation([55, 150, 0]);
  fill.castShadows = false;
  scene.addNode(fill);

  const size = Math.max(r * 20, 4);
  const thickness = Math.max(r * 0.02, 0.01);
  const ground = new ModelNode('__editor__ground',
    new Model(Geometry.Cube(size, thickness, size),
      Material.PBR({ baseColor: [0.32, 0.33, 0.38], roughness: 0.9 }, { castShadow: false })));
  // Its top under the feet. Without a floor the sphere's bottom stands in, which a wide pose puts below them.
  const floor = opts?.floorY ?? center[1] - r;
  ground.setPosition([center[0], floor - thickness / 2, center[2]]);
  scene.addNode(ground);

  // Once per scene: a preview that ran createAssetEditScene first already asked for it (a second call stacked a
  // second skybox).
  if (opts?.environment !== false) void applyPreviewEnvironment(scene, { silently: opts?.silently });
}
