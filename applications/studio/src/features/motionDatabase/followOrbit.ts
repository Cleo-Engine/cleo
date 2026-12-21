// The motion database viewport's camera while a clip plays: a turntable about the character's hips, wherever the
// capture walks. A left-drag turns the view around the character and tilts it (never over the top), the wheel moves
// it nearer or farther, and a right- or middle-drag pans it, but only so far from the hips that the character stays
// the subject. Pure numbers: MotionDatabaseTimeline reads the EditorCamera actions and places the camera.
// Documented in docs/studio/motion-matching.md (Timeline).

export type Vec3 = [number, number, number]

/** Where the camera stands around the followed point: angles in the engine's degrees (+pitch looks down). */
export interface FollowOrbit {
  yaw: number
  pitch: number
  distance: number
  /** How far the point looked at sits from the followed one, in world units. */
  pan: Vec3
}

/** One frame's drags and wheel, as the EditorCamera actions read them. */
export interface OrbitDrag {
  /** The left-drag, in pointer pixels. */
  look: readonly [number, number]
  /** The right- and middle-drags together, in pointer pixels. */
  pan: readonly [number, number]
  /** The wheel (about 100 a notch; negative = toward the screen, nearer). */
  wheel: number
}

/** How far the view may go: from the followed point, and from the character's size. */
export interface OrbitLimits { minDistance: number; maxDistance: number; maxPan: number }

/** The view, as the host sees it this frame. */
export interface OrbitView {
  dt: number
  /** Studio's look sensitivity (1 is the default). */
  lookSensitivity: number
  /** Shift's boost on the pan and the wheel (1 when not held). */
  boost: number
  /** The view's height in pointer pixels, and its vertical field of view in degrees: a pan keeps pace with the pointer. */
  heightPx: number
  fov: number
}

/** How far the view tilts up or down at most: a turntable never goes over the top. */
export const PITCH_LIMIT = 85

/** The limits for a character whose rest pose is `radius` across from its middle. */
export function orbitLimits(radius: number): OrbitLimits {
  const r = Math.max(0.05, radius)
  return { minDistance: Math.max(0.1, r * 0.2), maxDistance: r * 12, maxPan: r }
}

/** The way the camera looks for an orbit's angles: +Z at yaw 0, +pitch looks down. */
export function orbitForward(o: Pick<FollowOrbit, 'yaw' | 'pitch'>): Vec3 {
  const p = o.pitch * Math.PI / 180, y = o.yaw * Math.PI / 180
  return [Math.cos(p) * Math.sin(y), -Math.sin(p), Math.cos(p) * Math.cos(y)]
}

/** The orbit that sees `focus` from a camera at `eye`, looking straight at it (no pan). */
export function orbitFromCamera(eye: ArrayLike<number>, focus: ArrayLike<number>, limits?: OrbitLimits): FollowOrbit {
  const d = [focus[0] - eye[0], focus[1] - eye[1], focus[2] - eye[2]]
  const len = Math.hypot(d[0], d[1], d[2])
  if (!(len > 1e-6)) return { yaw: 0, pitch: 0, distance: limits?.minDistance ?? 1, pan: [0, 0, 0] }
  const yaw = Math.atan2(d[0], d[2]) * 180 / Math.PI
  const pitch = Math.max(-PITCH_LIMIT, Math.min(PITCH_LIMIT, Math.asin(Math.max(-1, Math.min(1, -d[1] / len))) * 180 / Math.PI))
  const distance = limits ? Math.max(limits.minDistance, Math.min(limits.maxDistance, len)) : len
  return { yaw, pitch, distance, pan: [0, 0, 0] }
}

/** The camera's position and rotation for orbit `o` about `focus`. */
export function orbitPose(o: FollowOrbit, focus: ArrayLike<number>): { position: Vec3; rotation: Vec3 } {
  const f = orbitForward(o)
  const c = [focus[0] + o.pan[0], focus[1] + o.pan[1], focus[2] + o.pan[2]]
  return {
    position: [c[0] - f[0] * o.distance, c[1] - f[1] * o.distance, c[2] - f[2] * o.distance],
    rotation: [o.pitch, o.yaw, 0],
  }
}

/** Keep `o` within `limits`: its tilt, its distance, and its pan (no farther from the followed point than maxPan). */
export function clampOrbit(o: FollowOrbit, limits: OrbitLimits): void {
  o.pitch = Math.max(-PITCH_LIMIT, Math.min(PITCH_LIMIT, o.pitch))
  o.distance = Math.max(limits.minDistance, Math.min(limits.maxDistance, o.distance))
  const len = Math.hypot(o.pan[0], o.pan[1], o.pan[2])
  if (len > limits.maxPan) {
    const k = limits.maxPan / len
    o.pan = [o.pan[0] * k, o.pan[1] * k, o.pan[2] * k]
  }
}

/**
 * One frame of turntable input onto `o`. A left-drag turns about the world's up and tilts (at the shared view camera's
 * rate); a pan moves the point looked at along the view's right and the world's up, keeping pace with the pointer at
 * that distance; the wheel scales the distance. Whether anything moved.
 */
export function stepFollowOrbit(o: FollowOrbit, drag: OrbitDrag, view: OrbitView, limits: OrbitLimits): boolean {
  let moved = false
  if (drag.look[0] !== 0 || drag.look[1] !== 0) {
    const rate = view.dt * 10 * view.lookSensitivity
    o.yaw -= drag.look[0] * rate
    o.pitch += drag.look[1] * rate
    moved = true
  }
  if (drag.pan[0] !== 0 || drag.pan[1] !== 0) {
    const unitsPerPx = 2 * o.distance * Math.tan((view.fov / 2) * Math.PI / 180) / Math.max(1, view.heightPx) * view.boost
    const y = o.yaw * Math.PI / 180
    // Grab the view: dragging right carries the character right, so the point looked at goes to the camera's left;
    // dragging down carries it down, so the point goes up.
    const dx = drag.pan[0] * unitsPerPx, dy = drag.pan[1] * unitsPerPx
    o.pan = [o.pan[0] + Math.cos(y) * dx, o.pan[1] + dy, o.pan[2] - Math.sin(y) * dx]
    moved = true
  }
  if (Math.abs(drag.wheel) > 0) {
    o.distance *= Math.exp(drag.wheel * 0.001 * view.boost)
    moved = true
  }
  clampOrbit(o, limits)
  return moved
}
