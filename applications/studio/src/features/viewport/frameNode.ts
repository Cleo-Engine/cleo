import type { CameraNode, Node } from 'cleo'
import { userChildren } from '../agentBridge/nodeRefs'
import { pickedByIcon } from '../../utils/viewportPick'

// Putting a camera on a node: the agent's capture framing (an orbit at a set angle) and Studio's
// View ▸ Frame Selected (the camera keeps its direction). An orthographic camera is framed along its own
// axis either way (frameOrtho).

export interface SubtreeBounds { min: number[]; max: number[]; center: number[]; size: number[]; radius: number }

/** World-space box around a node and its visible descendants, or null if nothing in it has extent. */
export function subtreeBounds(node: Node): SubtreeBounds | null {
  let min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity]
  const grow = (n: Node) => {
    try {
      const b = n.getBoundingBox()
      if (b && Number.isFinite(b.min[0]) && Number.isFinite(b.max[0])) {
        for (let i = 0; i < 3; i++) { min[i] = Math.min(min[i], b.min[i]); max[i] = Math.max(max[i], b.max[i]) }
      }
    } catch { /* a node type without bounds */ }
    for (const c of userChildren(n)) grow(c)
  }
  grow(node)
  if (!Number.isFinite(min[0])) return null
  const center = [0, 1, 2].map(i => (min[i] + max[i]) / 2)
  const size = [0, 1, 2].map(i => max[i] - min[i])
  const radius = Math.max(0.25, Math.hypot(size[0], size[1], size[2]) / 2)
  return { min, max, center, size, radius }
}

/** The radius framed round a node framed at its position (one picked by its icon): a few metres round its icon. */
const POINT_FRAME_RADIUS = 2

/**
 * The box F frames for a selection: the union of each node's. A node picked by its icon (a volume, the sky, a light:
 * utils/viewportPick.ts) counts as a few metres round where it stands, as the icon does, not by its extent: a sky
 * atmosphere's box is the whole scene, a GI volume's a whole house. So does a node with nothing of its own to measure.
 * Null for no nodes.
 */
export function selectionBounds(nodes: readonly Node[]): SubtreeBounds | null {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity]
  for (const node of nodes) {
    const b = pickedByIcon(node) ? null : subtreeBounds(node)
    const wp = node.worldPosition
    const lo = b?.min ?? [wp[0] - POINT_FRAME_RADIUS, wp[1] - POINT_FRAME_RADIUS, wp[2] - POINT_FRAME_RADIUS]
    const hi = b?.max ?? [wp[0] + POINT_FRAME_RADIUS, wp[1] + POINT_FRAME_RADIUS, wp[2] + POINT_FRAME_RADIUS]
    for (let i = 0; i < 3; i++) { min[i] = Math.min(min[i], lo[i]); max[i] = Math.max(max[i], hi[i]) }
  }
  if (!Number.isFinite(min[0])) return null
  const center = [0, 1, 2].map(i => (min[i] + max[i]) / 2)
  const size = [0, 1, 2].map(i => max[i] - min[i])
  // A lone point keeps its old framing radius (2 m), not the half-diagonal of its 4 m box.
  const single = nodes.length === 1 && (pickedByIcon(nodes[0]) || !subtreeBounds(nodes[0]))
  const radius = single ? POINT_FRAME_RADIUS : Math.max(0.25, Math.hypot(size[0], size[1], size[2]) / 2)
  return { min, max, center, size, radius }
}

/** How much room a framing leaves around what it frames: the bounds take 1/1.15 of the view. */
const FRAME_MARGIN = 1.15

/**
 * How far back a perspective camera stands to fit `radius` in its half-angle `half`. What is too big to fit before the
 * camera's Far (a map 50 km across) would be framed out of sight, so the camera stops where its middle is well within
 * view, and the rest runs out of the picture.
 */
function frameDistance(cam: CameraNode['camera'], radius: number, half: number): number {
  const distance = (radius / Math.sin(half)) * FRAME_MARGIN
  return Math.max(cam.near * 2, Math.min(distance, Math.max(cam.far - radius, cam.far / 2)))
}

/**
 * Put the Studio camera on an orbit around `node`: `yaw` degrees around it (0 = looking along +Z), `pitch`
 * degrees above the horizon, far enough back to fit its bounds. A camera at yaw θ looks along
 * [sin θ, 0, cos θ] (a node faces +Z), and a positive pitch looks down. An orthographic camera is framed by
 * `frameOrtho` instead, and `yaw`/`pitch` do not apply.
 */
export function frameNode(camera: CameraNode, node: Node, yaw = 35, pitch = 25): void {
  const b = subtreeBounds(node)
  const wp = node.worldPosition
  const center = b?.center ?? [wp[0], wp[1], wp[2]]
  if (camera.camera.type === 'orthographic') {
    frameOrtho(camera, center, b ? b.size.map(s => s / 2) : [1, 1, 1])
    return
  }
  const radius = b?.radius ?? 1
  const fovY = ((camera.camera as any)?.fov ?? 60) * Math.PI / 180
  const distance = frameDistance(camera.camera, radius, Math.max(0.2, fovY / 2))
  const yr = yaw * Math.PI / 180, pr = pitch * Math.PI / 180
  // Unit vector from the target back to the camera.
  const back = [-Math.sin(yr) * Math.cos(pr), Math.sin(pr), -Math.cos(yr) * Math.cos(pr)]
  const pos = [0, 1, 2].map(i => center[i] + back[i] * distance)
  const look = [0, 1, 2].map(i => center[i] - pos[i])
  const len = Math.hypot(look[0], look[1], look[2]) || 1
  const camYaw = Math.atan2(look[0], look[2]) * 180 / Math.PI
  const camPitch = Math.asin(-look[1] / len) * 180 / Math.PI
  camera.setPosition([pos[0], pos[1], pos[2]] as any)
  camera.setRotation([camPitch, camYaw, 0] as any)
}

/** The smallest half-height a framing zooms an orthographic view to, in metres. */
const MIN_ORTHO_HALF = 0.25

/**
 * Frame a world-space box (`center`, `half` its half-size per axis) in an orthographic camera without
 * turning it, so a split viewport's Top or Front pane, or the 2D view, still looks along its axis. The
 * camera slides across its view until the box is centred, and its extents zoom until the box fits, with
 * the margin an orbit framing leaves.
 *
 * Along the view: a camera that measures detail at a set depth (`Camera.detailDistance`, a pane camera's
 * standoff) stands that far back from the centre, so LOD and foliage are measured at the node itself; any
 * other camera keeps the depth it had (the 2D view stays at its own). Either way it backs off until the
 * whole box lies past its near plane.
 */
export function frameOrtho(camera: CameraNode, center: ArrayLike<number>, half: ArrayLike<number>): void {
  const cam = camera.camera
  const f = camera.worldForward
  const up = cam.up
  // The screen axes, as the view matrix builds them (a look-at along `f` with `up`).
  let right = [f[1] * up[2] - f[2] * up[1], f[2] * up[0] - f[0] * up[2], f[0] * up[1] - f[1] * up[0]]
  let len = Math.hypot(right[0], right[1], right[2])
  // An up along the view (never one of the pane presets): any axis across it frames the same box.
  if (len < 1e-6) {
    right = Math.abs(f[0]) < 0.9 ? [0, f[2], -f[1]] : [-f[2], 0, f[0]]
    len = Math.hypot(right[0], right[1], right[2])
  }
  right = right.map(v => v / len)
  const screenUp = [right[1] * f[2] - right[2] * f[1], right[2] * f[0] - right[0] * f[2], right[0] * f[1] - right[1] * f[0]]
  // A box's half-extent along a unit axis.
  const along = (a: ArrayLike<number>) => Math.abs(a[0]) * half[0] + Math.abs(a[1]) * half[1] + Math.abs(a[2]) * half[2]
  // The projection widens left/right by the view's aspect, so the box's width counts against it.
  const ratio = cam.ratio > 0 ? cam.ratio : 1
  const h = Math.max(MIN_ORTHO_HALF, Math.max(along(screenUp), along(right) / ratio) * FRAME_MARGIN)
  const p = camera.worldPosition
  const depthNow = (center[0] - p[0]) * f[0] + (center[1] - p[1]) * f[1] + (center[2] - p[2]) * f[2]
  const depth = Math.max(cam.detailDistance > 0 ? cam.detailDistance : depthNow, along(f) + cam.near * 2)
  const pos: [number, number, number] = [center[0] - f[0] * depth, center[1] - f[1] * depth, center[2] - f[2] * depth]
  camera.setPosition(pos)
  cam.top = h
  cam.bottom = -h
  cam.left = -h
  cam.right = h
}

/**
 * View ▸ Frame Selected: bring `node` into the middle of `camera`'s view without turning it. A perspective
 * camera keeps the way it looks and moves along it until the node's bounds fill the view (with the same
 * margin as `frameNode`), as F does in other editors; an orthographic one slides across its view and zooms
 * (`frameOrtho`). The caller brings world transforms up to date first.
 */
export function frameKeepingView(camera: CameraNode, target: Node | readonly Node[]): void {
  const b = selectionBounds(Array.isArray(target) ? target : [target as Node])
  if (b) frameBoundsKeepingView(camera, b)
}

/**
 * The box Frame All (Home) frames: everything under `root` the scene shows, without Studio's own nodes, hidden ones,
 * or the ones picked by their icon (a sky's or a volume's box is the world). Null for an empty scene.
 */
export function frameAllBounds(root: Node): SubtreeBounds | null {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity]
  for (const node of userChildren(root)) {
    if (node.isEditorOwned || !node.visible || pickedByIcon(node)) continue
    const b = subtreeBounds(node)
    if (!b) continue
    for (let i = 0; i < 3; i++) { min[i] = Math.min(min[i], b.min[i]); max[i] = Math.max(max[i], b.max[i]) }
  }
  if (!Number.isFinite(min[0])) return null
  const center = [0, 1, 2].map(i => (min[i] + max[i]) / 2)
  const size = [0, 1, 2].map(i => max[i] - min[i])
  return { min, max, center, size, radius: Math.max(0.25, Math.hypot(size[0], size[1], size[2]) / 2) }
}

/** View ▸ Frame All: the whole scene in `camera`'s view, without turning it. False when there is nothing to frame. */
export function frameAll(camera: CameraNode, root: Node): boolean {
  const b = frameAllBounds(root)
  if (!b) return false
  frameBoundsKeepingView(camera, b)
  return true
}

/** Frame the box `b` in `camera` without turning it: the body of Frame Selected and Frame All (and a model tab's parts). */
export function frameBoundsKeepingView(camera: CameraNode, b: SubtreeBounds): void {
  const center = b.center
  if (camera.camera.type === 'orthographic') {
    frameOrtho(camera, center, b.size.map(s => s / 2))
    return
  }
  const radius = b.radius
  const cam = camera.camera
  // The narrower of the two half-angles: a tall, thin pane fits the node across its width.
  const halfV = (cam.fov ?? 60) * Math.PI / 360
  const ratio = cam.ratio > 0 ? cam.ratio : 1
  const halfH = Math.atan(Math.tan(halfV) * ratio)
  const half = Math.max(0.1, Math.min(halfV, halfH))
  const distance = frameDistance(cam, radius, half)
  const f = camera.worldForward
  const pos: [number, number, number] = [center[0] - f[0] * distance, center[1] - f[1] * distance, center[2] - f[2] * distance]
  camera.setPosition(pos)
}
