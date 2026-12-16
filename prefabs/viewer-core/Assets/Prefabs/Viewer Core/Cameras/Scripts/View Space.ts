import { MathUtils } from 'cleo'

export type V3 = [number, number, number]

/** Where a viewer camera stands: the point it turns about, the angles it looks at it from, and how far back it is. */
export interface ViewPose { pivot: V3; yaw: number; pitch: number; distance: number }

/** A copy of `pose` that shares nothing with it. */
export function copyPose(pose: ViewPose): ViewPose {
  return { pivot: [pose.pivot[0], pose.pivot[1], pose.pivot[2]], yaw: pose.yaw, pitch: pose.pitch, distance: pose.distance }
}

/** The way a view at these angles looks: yaw from +Z, positive pitch looking down. */
export function forwardOf(yaw: number, pitch: number): V3 {
  const out: V3 = [0, 0, 1]
  MathUtils.directionFromAim(out, yaw, pitch)
  return out
}

/** The view's right and up in the world, for these angles. At yaw 0 (looking along +Z) its right is world -X. */
export function screenAxes(yaw: number, pitch: number): { right: V3; up: V3 } {
  const f = forwardOf(yaw, pitch)
  // forward x world up, then right x forward.
  let right: V3 = [-f[2], 0, f[0]]
  const len = Math.hypot(right[0], right[2])
  right = len > 1e-6 ? [right[0] / len, 0, right[2] / len] : [-Math.cos(yaw * Math.PI / 180), 0, Math.sin(yaw * Math.PI / 180)]
  const up: V3 = [
    right[1] * f[2] - right[2] * f[1],
    right[2] * f[0] - right[0] * f[2],
    right[0] * f[1] - right[1] * f[0],
  ]
  return { right, up }
}

/** Where the camera's eye is for `pose`: back from the pivot along the view by its distance. */
export function eyeOf(pose: ViewPose): V3 {
  const f = forwardOf(pose.yaw, pose.pitch)
  return [pose.pivot[0] - f[0] * pose.distance, pose.pivot[1] - f[1] * pose.distance, pose.pivot[2] - f[2] * pose.distance]
}

/** Where `ray` crosses the plane through `through` with normal `normal`, ahead of its origin; null when it does not. */
export function rayPlane(ray: { origin: ArrayLike<number>; direction: ArrayLike<number> }, normal: readonly number[], through: readonly number[]): V3 | null {
  const d = ray.direction, o = ray.origin
  const denom = normal[0] * d[0] + normal[1] * d[1] + normal[2] * d[2]
  if (Math.abs(denom) < 1e-8) return null
  const t = (normal[0] * (through[0] - o[0]) + normal[1] * (through[1] - o[1]) + normal[2] * (through[2] - o[2])) / denom
  if (t < 0) return null
  return [o[0] + d[0] * t, o[1] + d[1] * t, o[2] + d[2] * t]
}
