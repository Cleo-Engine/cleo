import { Scene, Camera, CameraNode, Camera2DNode, LightNode, DirectionalLight, LIGHT_UNIT } from 'cleo';

/**
 * Build Studio's navigable camera. The `__editor__` prefix excludes it from selection,
 * serialization and published builds; navigation is wired by the CHANGE_DIMENSION handler.
 */
export function makeEditorCamera(): CameraNode {
  const cam = new CameraNode('__editor__Camera', new Camera({ far: 10000 }));
  cam.active = true;
  cam.setPosition([4, 4, 4]).setRotation([30, -135, 0]);
  return cam;
}

/**
 * Ensure the scene has Studio's own navigation camera, adding it whenever it is missing — even when
 * the scene already has active application cameras — and PIN it as `scene.activeCamera`.
 *
 * The pin is what keeps authored cameras independent of the viewport. Without it the winner was whichever
 * active camera came first in breadth-first order, so an application camera parsed from a saved scene (parsing
 * runs before this) outranked the Studio camera appended after it: the viewport rendered through the application
 * camera and the free-fly handler drove it, dragging it around every time the view moved.
 */
export function ensureEditorCamera(scene: Scene): void {
  const existing = scene.getNodesByName('__editor__Camera').find((n): n is CameraNode => n instanceof CameraNode);
  const cam = existing ?? makeEditorCamera();
  if (!existing) scene.addNode(cam);
  scene.setActiveCamera(cam);
}

/**
 * The camera Studio's navigation drives in `scene`: the pinned one when it is the scene's own editor camera,
 * else the first editor camera by name, else whichever camera is active.
 *
 * The pin comes first because a scene can hold more than one `__editor__Camera` (a preview built in two steps used
 * to add a second one and view through it), and driving one the viewport does not look through moves nothing. A
 * split viewport's pane cameras have names of their own (paneCameras.ts), so a pinned pane camera is not taken.
 */
export function editorViewCamera(scene: Scene): CameraNode | undefined {
  const pinned = scene.activeCamera;
  if (pinned?.name === '__editor__Camera') return pinned;
  return scene.getNodesByName('__editor__Camera').find((n): n is CameraNode => n instanceof CameraNode) ?? pinned;
}

/**
 * A blank 2D scene: Studio's camera and the application's Camera 2D, active and sized by the project's `pixelsPerUnit`,
 * and no sun (the flat 2D frame draws sprites and tiles as authored). Drawn as 2D from the first frame.
 */
export function createEmpty2DScene(scene: Scene, pixelsPerUnit: number): void {
  ensureEditorCamera(scene);
  scene.dimension = '2D';
  const camera = new Camera2DNode('camera 2D');
  camera.pixelsPerUnit = pixelsPerUnit;
  camera.active = true;
  scene.addNode(camera);
}

/** A blank starting scene: just a Studio camera and a single directional light so content is lit. */
export function createEmptyScene(scene: Scene): void {
  ensureEditorCamera(scene);

  // Photometric: the 100,000 lx default sun, not the legacy `{}` (which migrates to 78,643 lx).
  const light = new LightNode('light', new DirectionalLight({ unit: LIGHT_UNIT }));
  light.setPosition([0, 1, 0]).setRotation([100, 25, 0]);
  light.castShadows = true;
  scene.addNode(light);
}
