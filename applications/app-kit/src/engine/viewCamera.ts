import { InputSystem, type CameraNode } from 'cleo';
import { stepCursorDolly, stepOrthoGlide, type CursorZoomContext } from './cursorZoom';

/**
 * The free-navigation viewport camera every Cleo application shares: fly/orbit/pan/dolly in 3D, pan and
 * zoom in 2D. Reads the `EditorCamera` action map (see viewCameraMap.ts), so the chords -- and turning
 * the whole map off during a gizmo drag or while an application plays -- live in one place, not in `if`s here.
 *
 * The controller is a per-frame step, not an object: install it as the camera node's `onUpdate`
 * (`cam.onUpdate = (dt) => stepViewCamera3D(cam, dt, prefs())`), and pass the prefs by getter so a
 * slider moved in an options panel takes effect on the next frame.
 */
export interface ViewCameraPrefs {
  /** Multiplier on translation speed (fly, pan, nudge). 1 is the default. */
  flySpeed: number;
  /** Multiplier on mouse-look rotation. 1 is the default. */
  lookSensitivity: number;
  /** Multiplier on every translation (fly, pan, nudge, wheel) while Shift is held. 1 (no boost) when not given. */
  boost?: number;
  /**
   * A middle-button drag turns the view instead of panning it: for a view whose left button paints (Landscape
   * mode), so the view can still be turned without leaving the brush. Off (it pans) when not given.
   */
  middleLooks?: boolean;
  /**
   * The wheel zooms to the point under the cursor, easing there, by a share of the distance to it (cursorZoom.ts),
   * when the host also gives the 3D step a {@link CursorZoomContext}. Off (or no context): a fixed dolly along the
   * view, and instant 2D steps.
   */
  cursorZoom?: boolean;
}

/** The speed factor this frame: `prefs.boost` while the Boost action (Shift) is held, else 1. Look is never boosted. */
export function boostFactor(prefs: ViewCameraPrefs): number {
  const boost = prefs.boost ?? 1;
  return boost > 0 && InputSystem.instance.pressed('EditorCamera/Boost') ? boost : 1;
}

export const DEFAULT_VIEW_CAMERA_PREFS: ViewCameraPrefs = { flySpeed: 1, lookSensitivity: 1 };

/** Adds a middle-button drag to the look or the pan reading, whichever `prefs` gives it (ViewCameraPrefs.middleLooks). */
export function withMiddleDrag(look: [number, number], pan: [number, number], middle: readonly [number, number],
                               prefs: ViewCameraPrefs): { look: [number, number]; pan: [number, number] } {
  if (middle[0] === 0 && middle[1] === 0) return { look, pan };
  return prefs.middleLooks
    ? { look: [look[0] + middle[0], look[1] + middle[1]], pan }
    : { look, pan: [pan[0] + middle[0], pan[1] + middle[1]] };
}

/**
 * One frame of 3D navigation: left-drag look, WASD/QE fly while a button is held, right-drag pan, middle-drag pan
 * (or look, with `prefs.middleLooks`), wheel dolly -- to the point under the cursor with `prefs.cursorZoom` and a
 * `zoom` context from the host (what the cursor is over), else straight ahead.
 */
export function stepViewCamera3D(node: CameraNode, delta: number, prefs: ViewCameraPrefs, zoom?: CursorZoomContext): void {
  const input = InputSystem.instance;
  const boost = boostFactor(prefs);
  const movement = delta * 2 * prefs.flySpeed * boost;
  const lookRate = delta * 2 * prefs.lookSensitivity;
  // Every chord below is a BINDING (see viewCameraMap): the button each one needs held is a modifier
  // on the binding rather than an `if` here, and the whole map goes off during a gizmo drag and Play.
  const { look, pan } = withMiddleDrag(input.vector('EditorCamera/Look'), input.vector('EditorCamera/Pan'),
    input.vector('EditorCamera/MiddleDrag'), prefs);
  if (look[0] !== 0 || look[1] !== 0)
    node.rotateX(look[1] * lookRate * 5).rotateY(-look[0] * lookRate * 5);
  const fly = input.vector('EditorCamera/Fly');
  const lift = input.value('EditorCamera/Lift');
  if (fly[1] !== 0) node.addForward(fly[1] * movement);
  if (fly[0] !== 0) node.addRight(fly[0] * movement);
  if (lift !== 0) node.addY(lift * movement);
  if (pan[0] !== 0 || pan[1] !== 0) {
    node.addRight(-pan[0] * movement);
    node.addUp(pan[1] * movement);
  }
  const wheel = input.value('EditorCamera/Zoom');
  if (prefs.cursorZoom && zoom) {
    // Turning, panning or flying takes over from a zoom still easing in.
    const moved = look[0] !== 0 || look[1] !== 0 || pan[0] !== 0 || pan[1] !== 0 || fly[0] !== 0 || fly[1] !== 0 || lift !== 0;
    stepCursorDolly(node, delta, wheel * boost, zoom, moved);
    return;
  }
  if (Math.abs(wheel) > 0) node.addForward(-wheel * 0.01 * boost); // wheel up -> move forward
}

/** Smallest half-extent the 2D zoom allows, so a fast scroll can never collapse the frustum. */
const MIN_ORTHO_EXTENT = 0.1;

function clampExtent(v: number): number {
  if (Math.abs(v) >= MIN_ORTHO_EXTENT) return v;
  return (v >= 0 ? 1 : -1) * MIN_ORTHO_EXTENT;
}

/**
 * What the 2D view needs from its host each frame. Without it the view still pans and zooms, but neither keeps
 * the scene under the cursor.
 */
export interface View2DContext {
  /** The view's height in CSS pixels (the editing pane's, in a split viewport). */
  heightPx: number;
  /** The cursor in normalized device coordinates (-1..1, +y up), or null while it is not over the view. */
  cursor: readonly [number, number] | null;
  /**
   * The art's pixels per unit, which pixel zoom steps between (1:1, 2:1, ...); 0 zooms smoothly. A pixel-art
   * project sets it, so every wheel notch lands on a zoom where art pixels stay square.
   */
  pixelZoomPpu: number;
}

/**
 * One frame of 2D navigation on an orthographic camera: drag to pan (the scene stays under the cursor), WASD
 * nudges while a button is held, and the wheel zooms about the cursor -- by pixel-perfect steps when the context
 * gives a pixels-per-unit.
 */
export function stepViewCamera2D(node: CameraNode, delta: number, prefs: ViewCameraPrefs, view?: View2DContext): void {
  const input = InputSystem.instance;
  const boost = boostFactor(prefs);
  const cam = node.camera;
  const span = Math.abs(cam.top - cam.bottom);
  const pan = input.vector('EditorCamera/Pan2D');
  if (pan[0] !== 0 || pan[1] !== 0) {
    if (view && view.heightPx > 0) panOrthoByPixels(node, pan[0], pan[1], view.heightPx);
    else moveInView(node, -pan[0] * delta * prefs.flySpeed * boost, pan[1] * delta * prefs.flySpeed * boost);
  }
  const nudge = input.vector('EditorCamera/Fly');
  if (nudge[0] !== 0 || nudge[1] !== 0) {
    const step = span * 0.5 * delta * prefs.flySpeed * boost; // half a view a second, at any zoom
    moveInView(node, nudge[0] * step, nudge[1] * step);
  }
  const wheel = input.value('EditorCamera/Zoom');
  const cursor = view?.cursor ?? null;
  const pixelZoom = !!view && view.pixelZoomPpu > 0 && view.heightPx > 0;
  // Eased about the cursor; a pixel-art view keeps its whole-pixel steps.
  if (prefs.cursorZoom && !pixelZoom) { stepOrthoGlide(node, delta, wheel * boost, cursor, zoomOrthoAt, MIN_ORTHO_EXTENT * 2); return; }
  if (!(Math.abs(wheel) > 0)) return;
  if (view && pixelZoom) {
    const notches = takeWheelNotches(node, wheel);
    for (let i = 0; i < Math.abs(notches); i++) {
      const next = nextPixelZoom(pixelZoomOf(cam, view.heightPx, view.pixelZoomPpu), notches < 0 ? 1 : -1);
      zoomOrthoAt(node, spanForPixelZoom(next, view.heightPx, view.pixelZoomPpu) / Math.abs(cam.top - cam.bottom), cursor);
    }
    return;
  }
  zoomOrthoAt(node, wheelZoomFactor(wheel * boost), cursor);
}

/** The camera's screen right and up in world space, from its view matrix: any orientation, any rig. */
function viewAxes(node: CameraNode): { right: [number, number, number]; up: [number, number, number] } {
  const v = node.camera.viewMatrix as ArrayLike<number>;
  return { right: [v[0], v[4], v[8]], up: [v[1], v[5], v[9]] };
}

/** Move the camera `dx` units along its screen right and `dy` along its screen up. */
function moveInView(node: CameraNode, dx: number, dy: number): void {
  if (dx === 0 && dy === 0) return;
  const { right, up } = viewAxes(node);
  const p = node.position;
  node.setPosition([p[0] + right[0] * dx + up[0] * dy, p[1] + right[1] * dx + up[1] * dy, p[2] + right[2] * dx + up[2] * dy]);
}

/**
 * Pan by a pointer movement of (`dxPx`, `dyPx`) CSS pixels, so the world point under the cursor stays under it:
 * one pixel is `(top - bottom) / heightPx` units in both directions (an ortho view's aspect scales left/right).
 */
export function panOrthoByPixels(node: CameraNode, dxPx: number, dyPx: number, heightPx: number): void {
  const cam = node.camera;
  const upp = Math.abs(cam.top - cam.bottom) / Math.max(1, heightPx);
  // Grab the scene: dragging right moves the camera left, dragging down moves it up.
  moveInView(node, -dxPx * upp, dyPx * upp);
}

/** The factor a smooth wheel reading scales the extents by (above 1 zooms out). */
export function wheelZoomFactor(wheel: number): number {
  return Math.max(0.1, 1 + wheel * 0.001); // never inverts the frustum on a fast scroll
}

/**
 * Scale an orthographic camera's extents by `factor` about the point under `cursor` (NDC, -1..1, +y up; null =
 * the view's centre), so that point stays where it is on screen. Clamped like {@link zoomOrthoExtents}.
 */
export function zoomOrthoAt(node: CameraNode, factor: number, cursor: readonly [number, number] | null): void {
  if (!(factor > 0) || factor === 1) return;
  const cam = node.camera;
  const ratio = cam.ratio > 0 ? cam.ratio : 1;
  // The cursor's offset from the camera in view units, before the zoom.
  const nx = cursor?.[0] ?? 0, ny = cursor?.[1] ?? 0;
  const ox = (cam.left * ratio + (cam.right - cam.left) * ratio * (nx + 1) / 2);
  const oy = (cam.bottom + (cam.top - cam.bottom) * (ny + 1) / 2);
  const before = Math.abs(cam.top - cam.bottom);
  cam.top = clampExtent(cam.top * factor);
  cam.bottom = clampExtent(cam.bottom * factor);
  cam.left = clampExtent(cam.left * factor);
  cam.right = clampExtent(cam.right * factor);
  // The factor the clamp actually allowed, so a zoom stopped at the limit does not slide the view.
  const applied = before > 0 ? Math.abs(cam.top - cam.bottom) / before : 1;
  moveInView(node, ox * (1 - applied), oy * (1 - applied));
}

/**
 * Pixel zoom levels: screen pixels per art pixel. 1 is 1:1; every level above 1 keeps art pixels whole-numbered,
 * and the ones below zoom out for a whole level.
 */
export const PIXEL_ZOOM_LEVELS: readonly number[] = [
  1 / 32, 1 / 16, 1 / 8, 1 / 6, 1 / 4, 1 / 3, 1 / 2, 2 / 3, 1, 2, 3, 4, 5, 6, 8, 10, 12, 16, 20, 24, 32, 48, 64,
];

/** Screen pixels per art pixel for an ortho camera on a view `heightPx` tall, at `ppu` art pixels per unit. */
export function pixelZoomOf(cam: { top: number; bottom: number }, heightPx: number, ppu: number): number {
  const span = Math.abs(cam.top - cam.bottom);
  return span > 0 && ppu > 0 ? heightPx / (span * ppu) : 1;
}

/** The view height in units that shows art at `zoom` screen pixels per art pixel. */
export function spanForPixelZoom(zoom: number, heightPx: number, ppu: number): number {
  return heightPx / (Math.max(1e-6, zoom) * Math.max(1e-6, ppu));
}

/**
 * The next pixel zoom level from `current` in direction `dir` (+1 in, -1 out). A zoom between levels goes to the
 * nearest level that way, so the first notch lands it on a whole level.
 */
export function nextPixelZoom(current: number, dir: 1 | -1): number {
  const L = PIXEL_ZOOM_LEVELS;
  if (dir > 0) return L.find(l => l > current * 1.001) ?? L[L.length - 1];
  for (let i = L.length - 1; i >= 0; i--) if (L[i] < current * 0.999) return L[i];
  return L[0];
}

/**
 * Zoom an orthographic camera one step about `cursor` (null = the view's centre): `dir` +1 in, -1 out. With a
 * pixels per unit (`ppu` > 0) it steps between {@link PIXEL_ZOOM_LEVELS}, else by a quarter. The Zoom In / Zoom Out
 * keys.
 */
export function stepOrthoZoom(node: CameraNode, dir: 1 | -1, heightPx: number, ppu: number,
                              cursor: readonly [number, number] | null = null): void {
  const cam = node.camera;
  const span = Math.abs(cam.top - cam.bottom);
  if (ppu > 0 && heightPx > 0 && span > 0) {
    const next = nextPixelZoom(pixelZoomOf(cam, heightPx, ppu), dir);
    zoomOrthoAt(node, spanForPixelZoom(next, heightPx, ppu) / span, cursor);
    return;
  }
  zoomOrthoAt(node, dir > 0 ? 0.8 : 1.25, cursor);
}

/** Set an orthographic camera to `zoom` screen pixels per art pixel (1 = 1:1), about `cursor` (null = the centre). */
export function setPixelZoom(node: CameraNode, zoom: number, heightPx: number, ppu: number,
                             cursor: readonly [number, number] | null = null): void {
  const span = Math.abs(node.camera.top - node.camera.bottom);
  if (!(zoom > 0) || !(heightPx > 0) || !(ppu > 0) || !(span > 0)) return;
  zoomOrthoAt(node, spanForPixelZoom(zoom, heightPx, ppu) / span, cursor);
}

/**
 * The world point under `cursor` (NDC, -1..1, +y up; null = the view's centre) of an orthographic camera, in the
 * plane through the camera facing it: for the 2D view, the scene's X/Y there.
 */
export function orthoPointAt(node: CameraNode, cursor: readonly [number, number] | null): [number, number, number] {
  const cam = node.camera;
  const ratio = cam.ratio > 0 ? cam.ratio : 1;
  const nx = cursor?.[0] ?? 0, ny = cursor?.[1] ?? 0;
  const ox = cam.left * ratio + (cam.right - cam.left) * ratio * (nx + 1) / 2;
  const oy = cam.bottom + (cam.top - cam.bottom) * (ny + 1) / 2;
  const { right, up } = viewAxes(node);
  const p = node.position;
  return [p[0] + right[0] * ox + up[0] * oy, p[1] + right[1] * ox + up[1] * oy, p[2] + right[2] * ox + up[2] * oy];
}

/** One mouse notch's worth of wheel delta (Chromium reports about 100 per notch); a trackpad's small ones add up. */
const WHEEL_NOTCH = 100;
const wheelCarry = new WeakMap<object, number>();

/** Whole notches in a wheel reading, carrying the remainder to the next frame (negative = wheel up, zoom in). */
function takeWheelNotches(node: CameraNode, wheel: number): number {
  const total = (wheelCarry.get(node) ?? 0) + wheel;
  // A real wheel's first notch counts at once; a trackpad's drift needs half a notch before it steps.
  const notches = Math.trunc(total / (WHEEL_NOTCH / 2)) === 0 ? 0 : Math.sign(total) * Math.max(1, Math.round(Math.abs(total) / WHEEL_NOTCH));
  wheelCarry.set(node, notches === 0 ? total : 0);
  return notches;
}

/**
 * Scale an orthographic camera's extents by a wheel reading. Wheel up (deltaY < 0) SHRINKS them -- shows
 * less world, zooms in -- matching the 3D rig's dolly and every other wheel in the apps.
 */
export function zoomOrthoExtents(node: CameraNode, wheel: number): void {
  if (!(Math.abs(wheel) > 0)) return;
  const factor = Math.max(0.1, 1 + wheel * 0.001); // avoid inverting the frustum on a fast scroll
  const cam = node.camera;
  cam.top = clampExtent(cam.top * factor);
  cam.bottom = clampExtent(cam.bottom * factor);
  cam.left = clampExtent(cam.left * factor);
  cam.right = clampExtent(cam.right * factor);
}

/**
 * One frame of navigation on an orthographic camera looking along ANY axis -- Studio's Top, Front,
 * Right... panes. Drag with either button to pan in the view plane, the scene staying under the cursor
 * (one pointer pixel is one pixel of the view, `viewHeightPx` tall); WASD nudges half a view a second;
 * the wheel zooms the extents. Unlike {@link stepViewCamera2D}, which pans in world X/Y, this pans along
 * the camera's own right and up, so it works for a camera looking down as well as one looking along Z.
 */
export function stepViewCameraOrtho(node: CameraNode, delta: number, prefs: ViewCameraPrefs, viewHeightPx: number,
                                   cursor: readonly [number, number] | null = null): void {
  const input = InputSystem.instance;
  const cam = node.camera;
  const span = Math.abs(cam.top - cam.bottom);
  const unitsPerPixel = span / Math.max(1, viewHeightPx);
  const pan = input.vector('EditorCamera/Pan2D');
  if (pan[0] !== 0 || pan[1] !== 0) {
    // Grab the scene: dragging right moves the camera left, dragging down moves it up.
    node.addRight(-pan[0] * unitsPerPixel);
    node.addUp(pan[1] * unitsPerPixel);
  }
  // The pan above grabs the scene pixel for pixel, so only the nudge and the wheel are boosted.
  const boost = boostFactor(prefs);
  const nudge = input.vector('EditorCamera/Fly');
  const step = span * 0.5 * delta * prefs.flySpeed * boost;
  if (nudge[0] !== 0) node.addRight(nudge[0] * step);
  if (nudge[1] !== 0) node.addUp(nudge[1] * step);
  // About the cursor when the host knows where it is, as the 2D view zooms; eased with `prefs.cursorZoom`.
  const wheel = input.value('EditorCamera/Zoom') * boost;
  if (prefs.cursorZoom) stepOrthoGlide(node, delta, wheel, cursor, zoomOrthoAt, MIN_ORTHO_EXTENT * 2);
  else if (Math.abs(wheel) > 0) zoomOrthoAt(node, wheelZoomFactor(wheel), cursor);
}
