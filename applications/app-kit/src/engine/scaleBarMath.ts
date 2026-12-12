import type { CameraNode } from 'cleo';
import { rayThrough, zoomPoint, type Vec3 } from './cursorZoom';

// The viewport's scale bar (ScaleBar.tsx): a length in metres and how long it is on screen, at the depth of what the
// view is centred on, so the scale of the scene stays readable with the grid hidden. Pure but for the camera it reads.

/** The 1-2-5 steps a bar's length takes in every decade. */
const STEPS = [1, 2, 5] as const;

/**
 * The shortest 1-2-5 length (…0.5, 1, 2, 5, 10… metres) that is at least `minPx` screen pixels long at
 * `metresPerPixel`, and its length in pixels (between `minPx` and 2.5 × `minPx`). Null for an unusable scale.
 */
export function niceLength(metresPerPixel: number, minPx = 60): { metres: number; px: number } | null {
  if (!(metresPerPixel > 0) || !Number.isFinite(metresPerPixel)) return null;
  const least = metresPerPixel * minPx;
  const decade = Math.floor(Math.log10(least));
  for (let e = decade; e <= decade + 1; e++) {
    for (const s of STEPS) {
      const metres = Number((s * 10 ** e).toPrecision(6));
      if (metres >= least * (1 - 1e-9)) return { metres, px: metres / metresPerPixel };
    }
  }
  return null;
}

/** A length for the bar's label: millimetres and centimetres under a metre, kilometres from 1000 m. */
export function formatLength(metres: number): string {
  const n = (v: number) => String(Number(v.toPrecision(3)));
  if (metres >= 1000) return `${n(metres / 1000)} km`;
  if (metres >= 1) return `${n(metres)} m`;
  if (metres >= 0.01) return `${n(metres * 100)} cm`;
  return `${n(metres * 1000)} mm`;
}

/** Metres per screen pixel at `depth` metres in front of a perspective camera (vertical field of view in degrees). */
export function perspectiveMetresPerPixel(fovDeg: number, depth: number, heightPx: number): number {
  return (2 * depth * Math.tan((fovDeg * Math.PI) / 360)) / Math.max(1, heightPx);
}

/** How often a moving camera re-measures the depth at the centre, milliseconds; it is estimated in between. */
const REPICK_MS = 120;

/**
 * A reading of the view's metres per pixel for a host: orthographic views are exact; a perspective view measures at
 * the scene point in the middle of the view (`pick`, else the ground, else `fallbackDepth` ahead). The depth is picked
 * again only when the camera has moved and at most every 120 ms; in between, the camera's own movement along its view
 * adjusts it, so the bar follows a zoom smoothly.
 */
export function scaleReading(pick: (origin: Vec3, direction: Vec3) => ArrayLike<number> | null, fallbackDepth = 20,
                             now: () => number = () => performance.now()) {
  let pickedKey = '';
  let pickedAt = -Infinity;
  let depth = fallbackDepth;
  let eyeAtPick: Vec3 = [0, 0, 0];
  let forwardAtPick: Vec3 = [0, 0, -1];
  return (camera: CameraNode | null | undefined, heightPx: number): number | null => {
    if (!camera || !(heightPx > 0)) return null;
    const cam = camera.camera;
    if (cam.type === 'orthographic') return Math.abs(cam.top - cam.bottom) / heightPx;
    const p = camera.position;
    const eye: Vec3 = [p[0], p[1], p[2]];
    const v = cam.viewMatrix as ArrayLike<number>;
    const key = [p[0], p[1], p[2], v[2], v[6], v[10], cam.fov].map(x => x.toFixed(4)).join(',');
    const t = now();
    if (key !== pickedKey && t - pickedAt >= REPICK_MS) {
      const dir = rayThrough(camera, [0, 0]);
      const hit = zoomPoint(eye, dir, pick, cam.far, fallbackDepth);
      depth = Math.hypot(hit[0] - eye[0], hit[1] - eye[1], hit[2] - eye[2]);
      eyeAtPick = eye;
      forwardAtPick = dir;
      pickedKey = key;
      pickedAt = t;
    }
    const moved = (eye[0] - eyeAtPick[0]) * forwardAtPick[0] + (eye[1] - eyeAtPick[1]) * forwardAtPick[1] + (eye[2] - eyeAtPick[2]) * forwardAtPick[2];
    return perspectiveMetresPerPixel(cam.fov, Math.max(cam.near, depth - moved), heightPx);
  };
}
