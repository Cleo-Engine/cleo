// The math of the viewport's sun widget (features/viewport/SunDirectionWidget.tsx): where a directional light shines
// from, as angles and as a point on a small sphere seen the way the Studio camera sees the world. Pure.

const DEG = 180 / Math.PI

/** The angle in degrees between two directions (unit or not); 0 for a zero vector. */
export function angleBetween(a: ArrayLike<number>, b: ArrayLike<number>): number {
  const la = Math.hypot(a[0], a[1], a[2]), lb = Math.hypot(b[0], b[1], b[2])
  if (!la || !lb) return 0
  const c = (a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) / (la * lb)
  return Math.acos(Math.max(-1, Math.min(1, c))) * DEG
}

/**
 * Where the light comes from, for a directional light whose light travels along `forward` (its world forward): the
 * elevation of the sun above the horizon (-90..90, negative below it) and its heading round the horizon (0..360), in
 * the engine's yaw convention (`atan2(x, z)`: 0 toward +Z, 90 toward +X).
 */
export function sunAngles(forward: ArrayLike<number>): { elevation: number; heading: number } {
  const len = Math.hypot(forward[0], forward[1], forward[2]) || 1
  const x = -forward[0] / len, y = -forward[1] / len, z = -forward[2] / len
  const elevation = Math.asin(Math.max(-1, Math.min(1, y))) * DEG
  let heading = Math.hypot(x, z) < 1e-6 ? 0 : Math.atan2(x, z) * DEG
  if (heading < 0) heading += 360
  // `|| 0`: never a -0, which a readout would print as "-0.0°".
  return { elevation: elevation || 0, heading: heading || 0 }
}

/**
 * A world direction on the widget's sphere as the camera sees it: `x` right and `y` down in units of the sphere's
 * radius, and `front` when it faces the camera (the near half). `view` is the camera's view matrix (column-major, as
 * gl-matrix keeps it); only its rotation is read.
 */
export function projectOnSphere(view: ArrayLike<number>, d: ArrayLike<number>): { x: number; y: number; front: boolean } {
  const vx = view[0] * d[0] + view[4] * d[1] + view[8] * d[2]
  const vy = view[1] * d[0] + view[5] * d[1] + view[9] * d[2]
  const vz = view[2] * d[0] + view[6] * d[1] + view[10] * d[2]
  return { x: vx, y: -vy, front: vz >= 0 }
}

/** The horizon (the world's XZ circle) on the widget's sphere, as `segments` + 1 points with their near/far side. */
export function horizonPoints(view: ArrayLike<number>, segments = 48): { x: number; y: number; front: boolean }[] {
  const out: { x: number; y: number; front: boolean }[] = []
  for (let i = 0; i <= segments; i++) {
    const a = (i / segments) * Math.PI * 2
    out.push(projectOnSphere(view, [Math.sin(a), 0, Math.cos(a)]))
  }
  return out
}

/**
 * The world direction under a point of the widget's sphere (`x` right, `y` down, in units of its radius): on the half
 * facing the camera, or on the rim for a point outside the sphere. The inverse of {@link projectOnSphere}.
 */
export function directionOnSphere(view: ArrayLike<number>, x: number, y: number): [number, number, number] {
  let vx = x, vy = -y
  const r2 = vx * vx + vy * vy
  if (r2 > 1) { const r = Math.sqrt(r2); vx /= r; vy /= r }
  const vz = Math.sqrt(Math.max(0, 1 - vx * vx - vy * vy))
  // The view's rotation, transposed: view space back to world.
  const dx = view[0] * vx + view[1] * vy + view[2] * vz
  const dy = view[4] * vx + view[5] * vy + view[6] * vz
  const dz = view[8] * vx + view[9] * vy + view[10] * vz
  const len = Math.hypot(dx, dy, dz) || 1
  return [dx / len, dy / len, dz / len]
}

/**
 * A rotation (quaternion, x y z w) turning a node's forward (+Z) onto `forward`, its up kept as near world up as it
 * can be (world +Z when it points straight up or down): what aims a directional light.
 */
export function quatFacing(forward: ArrayLike<number>): [number, number, number, number] {
  const fl = Math.hypot(forward[0], forward[1], forward[2]) || 1
  const z = [forward[0] / fl, forward[1] / fl, forward[2] / fl]
  const up = Math.abs(z[1]) > 0.999 ? [0, 0, 1] : [0, 1, 0]
  // x = up × z, y = z × x: a right-handed basis whose columns are the node's axes in the world.
  let x = [up[1] * z[2] - up[2] * z[1], up[2] * z[0] - up[0] * z[2], up[0] * z[1] - up[1] * z[0]]
  const xl = Math.hypot(x[0], x[1], x[2]) || 1
  x = [x[0] / xl, x[1] / xl, x[2] / xl]
  const y = [z[1] * x[2] - z[2] * x[1], z[2] * x[0] - z[0] * x[2], z[0] * x[1] - z[1] * x[0]]
  // Matrix columns x, y, z to a quaternion.
  const m00 = x[0], m11 = y[1], m22 = z[2]
  const trace = m00 + m11 + m22
  let qx: number, qy: number, qz: number, qw: number
  if (trace > 0) {
    const s = Math.sqrt(trace + 1) * 2
    qw = 0.25 * s; qx = (y[2] - z[1]) / s; qy = (z[0] - x[2]) / s; qz = (x[1] - y[0]) / s
  } else if (m00 > m11 && m00 > m22) {
    const s = Math.sqrt(1 + m00 - m11 - m22) * 2
    qw = (y[2] - z[1]) / s; qx = 0.25 * s; qy = (y[0] + x[1]) / s; qz = (z[0] + x[2]) / s
  } else if (m11 > m22) {
    const s = Math.sqrt(1 + m11 - m00 - m22) * 2
    qw = (z[0] - x[2]) / s; qx = (y[0] + x[1]) / s; qy = 0.25 * s; qz = (z[1] + y[2]) / s
  } else {
    const s = Math.sqrt(1 + m22 - m00 - m11) * 2
    qw = (x[1] - y[0]) / s; qx = (z[0] + x[2]) / s; qy = (z[1] + y[2]) / s; qz = 0.25 * s
  }
  const ql = Math.hypot(qx, qy, qz, qw) || 1
  return [qx / ql, qy / ql, qz / ql, qw / ql]
}
