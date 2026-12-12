import type { CameraNode } from 'cleo';
import { motionEnabled } from '../ui/motion';

// The wheel zoom of the shared view camera when it zooms to the cursor (Studio's default, the Creator's only zoom):
// - 3D: the wheel moves the camera along the line from the point under the cursor, by a share of the distance to it
//   (about 15 % a notch), so it slows as it closes in and never passes that point: a small thing close to the camera
//   is approached, not flown through. Moving along that line keeps the point under the cursor.
// - Orthographic: the view's extents scale about the cursor by the same share.
// - Orbit (the Creator's previews): the camera and its orbit centre scale about the point together.
// Each wheel step sets where the zoom is headed; the camera eases there over a few frames (at once with the
// application's Animations off). Pure but for that switch, so it is tested on plain objects.

export type Vec3 = [number, number, number];

/** Distance (or extent) factor per unit of wheel: exp(100 × this) ≈ 1.17 a notch out, 0.85 a notch in. */
export const ZOOM_RATE = 0.0016;
/** The ease's time constant, seconds: about 90 % of the way in 0.2 s. */
export const GLIDE_TAU = 0.08;
/** How far ahead a zoom aims when nothing is under the cursor and no ground is in front of it, metres. */
export const FALLBACK_DISTANCE = 10;
/** A cursor this close (in NDC) to the last pick, this soon after it, reuses it: a trackpad's stream of small wheel events does not raycast every frame. */
const REPICK_NDC = 0.01;
const REPICK_MS = 250;

/** What the zoom needs from its host. */
export interface CursorZoomContext {
  /** The cursor in normalized device coordinates of the view (-1..1, +y up); null: the view's centre. */
  cursor: readonly [number, number] | null;
  /** The first scene point along a ray (origin, unit direction), or null when it meets nothing. */
  pick(origin: Vec3, direction: Vec3): ArrayLike<number> | null;
  /** Ease toward each zoom (default: the application's Animations switch). */
  animate?: boolean;
  /** Milliseconds, for the re-pick throttle; injected by the tests. */
  now?: () => number;
}

/** The share of the remaining way an ease covers in `dt` seconds. */
export function glideFraction(dt: number, animate: boolean): number {
  return animate ? 1 - Math.exp(-Math.max(0, dt) / GLIDE_TAU) : 1;
}

/** The distance a wheel reading heads for from `distance` (wheel down, positive, moves away). */
export function zoomedDistance(distance: number, wheel: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, distance * Math.exp(wheel * ZOOM_RATE)));
}

const sub = (a: ArrayLike<number>, b: ArrayLike<number>): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const len = (a: ArrayLike<number>) => Math.hypot(a[0], a[1], a[2]);

/** `x` scaled about `p` by `s`: the orbit's camera and centre both move toward (s < 1) or away from the point. */
export function scaleAbout(x: ArrayLike<number>, p: ArrayLike<number>, s: number): Vec3 {
  return [p[0] + (x[0] - p[0]) * s, p[1] + (x[1] - p[1]) * s, p[2] + (x[2] - p[2]) * s];
}

/** The unit direction of the ray through `ndc` from a perspective camera, from its view matrix, field of view and aspect. */
export function rayThrough(node: CameraNode, ndc: readonly [number, number]): Vec3 {
  const cam = node.camera;
  const v = cam.viewMatrix as ArrayLike<number>;
  const t = Math.tan((cam.fov * Math.PI) / 360);
  const ratio = cam.ratio > 0 ? cam.ratio : 1;
  const sx = ndc[0] * t * ratio, sy = ndc[1] * t;
  // The view matrix's rows are the camera's right, up and back in world space.
  const d: Vec3 = [
    v[0] * sx + v[1] * sy - v[2],
    v[4] * sx + v[5] * sy - v[6],
    v[8] * sx + v[9] * sy - v[10],
  ];
  const l = len(d) || 1;
  return [d[0] / l, d[1] / l, d[2] / l];
}

/**
 * Where a zoom through `ndc` aims: what the host's pick finds, else the ground (y = 0) when the ray goes down to it
 * within `far`, else `fallback` metres ahead.
 */
export function zoomPoint(eye: Vec3, dir: Vec3, pick: CursorZoomContext['pick'], far: number, fallback = FALLBACK_DISTANCE): Vec3 {
  const hit = pick(eye, dir);
  if (hit) return [hit[0], hit[1], hit[2]];
  if (dir[1] < -1e-4 && eye[1] > 0) {
    const t = -eye[1] / dir[1];
    if (t < far) return [eye[0] + dir[0] * t, 0, eye[2] + dir[2] * t];
  }
  return [eye[0] + dir[0] * fallback, eye[1] + dir[1] * fallback, eye[2] + dir[2] * fallback];
}

interface Glide {
  /** The point zoomed toward or away from. */
  point: Vec3;
  /** The distance from it the camera is headed for (3D), or the log of the scale still to apply (orbit). */
  target: number;
  /** Where and when the point was picked, for the throttle. */
  ndc: readonly [number, number];
  at: number;
}

const dollies = new WeakMap<object, Glide>();

/** Drop a camera's zoom under way (another move took over, or the view was reset). */
export function cancelCursorZoom(node: object): void {
  dollies.delete(node);
  orthoTargets.delete(node);
  orbits.delete(node);
}

function pickPoint(prev: Glide | undefined, node: CameraNode, eye: Vec3, ctx: CursorZoomContext, now: number): { point: Vec3; reused: boolean; ndc: readonly [number, number] } {
  const ndc = ctx.cursor ?? [0, 0];
  if (prev && Math.abs(prev.ndc[0] - ndc[0]) < REPICK_NDC && Math.abs(prev.ndc[1] - ndc[1]) < REPICK_NDC && now - prev.at < REPICK_MS)
    return { point: prev.point, reused: true, ndc };
  const dir = rayThrough(node, ndc);
  return { point: zoomPoint(eye, dir, ctx.pick, node.camera.far), reused: false, ndc };
}

/**
 * One frame of the 3D zoom to the cursor for a free (fly) camera: a `wheel` reading this frame aims it, and the
 * camera eases along the line from the point toward the distance aimed for. `interrupted` (the view was turned, panned
 * or flown this frame) drops a zoom under way, so two moves never fight.
 */
export function stepCursorDolly(node: CameraNode, dt: number, wheel: number, ctx: CursorZoomContext, interrupted = false): void {
  if (interrupted) dollies.delete(node);
  const eye: Vec3 = [node.position[0], node.position[1], node.position[2]];
  const cam = node.camera;
  const min = Math.max(1e-3, cam.near * 1.5), max = Math.max(min, cam.far * 0.5);
  let glide = dollies.get(node);
  if (wheel !== 0) {
    const now = (ctx.now ?? (() => performance.now()))();
    const { point, reused, ndc } = pickPoint(glide, node, eye, ctx, now);
    // A notch during a zoom toward the same point adds to where it is headed, not to where it has got to.
    const from = reused && glide ? glide.target : len(sub(eye, point));
    glide = { point, target: zoomedDistance(Math.max(from, min), wheel, min, max), ndc, at: reused && glide ? glide.at : now };
    dollies.set(node, glide);
  }
  if (!glide) return;
  const offset = sub(eye, glide.point);
  const d = len(offset);
  if (!(d > 1e-6)) { dollies.delete(node); return; }
  let next = d + (glide.target - d) * glideFraction(dt, ctx.animate ?? motionEnabled());
  // Close enough: land exactly, and the zoom is over.
  const done = Math.abs(next - glide.target) <= glide.target * 1e-4;
  if (done) next = glide.target;
  node.setPosition(scaleAbout(eye, glide.point, next / d));
  if (done) dollies.delete(node);
}

const orthoTargets = new WeakMap<object, number>();

/**
 * One frame of the orthographic zoom to the cursor: a `wheel` reading sets the view height it is headed for, and the
 * extents ease there about the cursor through `zoomAt` (viewCamera.ts zoomOrthoAt). `minSpan` keeps the frustum open.
 */
export function stepOrthoGlide(node: CameraNode, dt: number, wheel: number, cursor: readonly [number, number] | null,
                               zoomAt: (node: CameraNode, factor: number, cursor: readonly [number, number] | null) => void,
                               minSpan: number, animate = motionEnabled()): void {
  const cam = node.camera;
  const span = Math.abs(cam.top - cam.bottom);
  if (!(span > 0)) return;
  let target = orthoTargets.get(node);
  if (wheel !== 0) {
    target = Math.max(minSpan, (target ?? span) * Math.exp(wheel * ZOOM_RATE));
    orthoTargets.set(node, target);
  }
  if (target === undefined) return;
  let next = span + (target - span) * glideFraction(dt, animate);
  if (Math.abs(next - target) <= target * 1e-4) next = target;
  zoomAt(node, next / span, cursor);
  const now = Math.abs(cam.top - cam.bottom);
  // Done once there, or once the clamp in zoomAt stops it short.
  if (Math.abs(now - target) <= target * 1e-4 || Math.abs(now - span) <= span * 1e-9) orthoTargets.delete(node);
}

/** An orbit camera's state as the Creator's previews keep it: the centre it turns about and its distance from it. */
export interface OrbitPose {
  target: Vec3;
  distance: number;
}

const orbits = new WeakMap<object, Glide>();

/**
 * One frame of the zoom to the cursor for an orbit camera at `eye`: the camera and its centre scale about the point
 * under the cursor together (the view turns about the same way after), easing toward the scale aimed for. The
 * distance stays at least `minDistance`; `interrupted` (the view was turned or panned) drops a zoom under way. Returns
 * whether the pose changed.
 */
export function stepOrbitZoom(key: object, node: CameraNode, pose: OrbitPose, eye: Vec3, dt: number, wheel: number,
                              ctx: CursorZoomContext, minDistance: number, interrupted = false): boolean {
  if (interrupted) orbits.delete(key);
  let glide = orbits.get(key);
  if (wheel !== 0) {
    const now = (ctx.now ?? (() => performance.now()))();
    const { point, reused, ndc } = pickPoint(glide, node, eye, ctx, now);
    const pending = reused && glide ? glide.target : 0;
    glide = { point, target: pending + wheel * ZOOM_RATE, ndc, at: reused && glide ? glide.at : now };
    orbits.set(key, glide);
  }
  if (!glide) return false;
  let step = glide.target * glideFraction(dt, ctx.animate ?? motionEnabled());
  // Never closer than the minimum: the scale is cut where the distance would cross it.
  const floor = Math.log(Math.max(1e-9, minDistance / Math.max(1e-9, pose.distance)));
  if (step < floor) step = Math.min(0, floor);
  const s = Math.exp(step);
  pose.target = scaleAbout(pose.target, glide.point, s);
  pose.distance *= s;
  glide.target -= step;
  if (Math.abs(glide.target) < 1e-5 || (step === 0 && glide.target < 0)) orbits.delete(key);
  return step !== 0;
}
