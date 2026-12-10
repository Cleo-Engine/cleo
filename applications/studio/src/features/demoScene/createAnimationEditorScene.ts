import { Scene, Camera, CameraNode, LightNode, DirectionalLight, ModelNode, Model, Geometry, Material } from 'cleo';
import { applyPreviewEnvironment } from './previewEnvironment';
import { PREVIEW_KEY_LIGHT_NAME, PREVIEW_FILL_LIGHT_NAME } from './createModelPreviewScene';

// Scene for the Animation Editor tab: auto-framed editor camera, shadow-casting key + fill lights, and a
// ground plane to catch the animated pose's shadow.
// `__editor__` names are excluded from selection and serialization.

const DIAG = 1 / Math.sqrt(3); // camera forward for rotation [30,-135,0] is -normalize([1,1,1])
const FOV = 55;

/**
 * @param opts.silently EngineContext's `withoutDirty`, forwarded to applyPreviewEnvironment. Its skybox insert
 *   lands asynchronously, once the cubemap has loaded, which is usually after the tab has activated and
 *   re-armed dirty tracking: unwrapped, it marked an untouched tab unsaved and pushed an
 *   'Add __editor__skybox' undo step.
 * @param opts.environment False when the scene already asked for the preview environment (createAssetEditScene).
 */
export function createAnimationEditorScene(
  scene: Scene, center: [number, number, number], radius: number,
  opts?: { silently?: <T>(fn: () => T) => T; environment?: boolean },
): void {
  const r = Math.max(radius, 0.001);
  const dist = (r / Math.sin((FOV / 2) * Math.PI / 180)) * 1.6;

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
  cam.setPosition([center[0] + DIAG * dist, center[1] + DIAG * dist, center[2] + DIAG * dist]);
  cam.setRotation([30, -135, 0]);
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
  const ground = new ModelNode('__editor__ground',
    new Model(Geometry.Cube(size, Math.max(r * 0.02, 0.01), size),
      Material.PBR({ baseColor: [0.32, 0.33, 0.38], roughness: 0.9 }, { castShadow: false })));
  ground.setPosition([center[0], center[1] - r, center[2]]);
  scene.addNode(ground);

  // Once per scene: a preview that ran createAssetEditScene first already asked for it (a second call stacked a
  // second skybox).
  if (opts?.environment !== false) void applyPreviewEnvironment(scene, { silently: opts?.silently });
}
