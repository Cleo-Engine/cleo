import { quat, vec3 } from 'gl-matrix'
import { aimFromDirection } from 'cleo'

// The view axes gizmo's sums (ViewAxesWidget.tsx): where the world's six axis ends fall as the camera sees them, and
// the Studio camera's pose for looking along one.

/** One end of a world axis on the gizmo: `x` right and `y` down in units of its length, `depth` toward the camera. */
export interface AxisEnd {
  axis: 0 | 1 | 2
  sign: 1 | -1
  x: number
  y: number
  depth: number
}

/**
 * The six ends (+X, -X, +Y...) as a camera with view matrix `view` (column-major, gl-matrix's) sees them, farthest
 * first, so drawing them in order puts the near ones on top. Only the view's rotation is read.
 */
export function axisEnds(view: ArrayLike<number>): AxisEnd[] {
  const ends: AxisEnd[] = []
  for (const axis of [0, 1, 2] as const) {
    for (const sign of [1, -1] as const) {
      // A world direction along `axis`, into view space: column `axis` of the view's rotation.
      const vx = view[axis * 4] * sign, vy = view[axis * 4 + 1] * sign, vz = view[axis * 4 + 2] * sign
      ends.push({ axis, sign, x: vx, y: -vy, depth: vz })
    }
  }
  return ends.sort((a, b) => a.depth - b.depth)
}

/** A perspective camera's pitch stops short of straight up or down, where its look-at has no "up". */
const MAX_PITCH = 89.9

/** Where the camera looks from when nothing is selected: this far ahead of it. */
export const LOOK_DISTANCE = 10

export interface LookPose {
  position: [number, number, number]
  quaternion: quat
}

/**
 * The Studio camera's pose for looking along an axis from its `sign` end (+X: from the +X side, toward -X), round
 * `pivot` (the selection's centre) at the distance the camera is from it now, or round the point `LOOK_DISTANCE`
 * ahead of it. Looking straight down or up keeps the camera's heading, `yaw`.
 */
export function lookAlongAxis(
  axis: 0 | 1 | 2, sign: 1 | -1,
  camera: { position: ArrayLike<number>; forward: ArrayLike<number>; yaw: number },
  pivot: ArrayLike<number> | null,
): LookPose {
  const at = vec3.fromValues(camera.position[0], camera.position[1], camera.position[2])
  const target = pivot
    ? vec3.fromValues(pivot[0], pivot[1], pivot[2])
    : vec3.scaleAndAdd(vec3.create(), at, vec3.fromValues(camera.forward[0], camera.forward[1], camera.forward[2]), LOOK_DISTANCE)
  const distance = pivot ? Math.max(0.5, vec3.distance(at, target)) : LOOK_DISTANCE
  const look = vec3.create()
  look[axis] = -sign
  const aim = aimFromDirection(look)
  const pitch = Math.max(-MAX_PITCH, Math.min(MAX_PITCH, aim.pitch))
  const yaw = axis === 1 ? camera.yaw : aim.yaw
  // As Node.setRotation composes it: [pitch, yaw, roll] in degrees.
  const q = quat.fromEuler(quat.create(), pitch, yaw, 0)
  const forward = vec3.transformQuat(vec3.create(), vec3.fromValues(0, 0, 1), q)
  const p = vec3.scaleAndAdd(vec3.create(), target, forward, -distance)
  return { position: [p[0], p[1], p[2]], quaternion: q }
}
