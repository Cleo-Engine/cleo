import { mat3, vec3 } from 'gl-matrix'
import { MapTilesNode, ModelNode, Raycaster, isEditorOnlyNode, type Node, type Scene } from 'cleo'

// What a dragged node snaps to: the first surface along a ray (surface snap: the Move gizmo's centre, and End's drop),
// or the mesh vertex nearest a point on screen (vertex snap: V held while moving). The nodes being moved, the Studio's
// own and anything hidden are never a target.

function isUnder(node: Node, set: ReadonlySet<Node>): boolean {
  for (let n: Node | null = node; n; n = n.parent) if (set.has(n)) return true
  return false
}

/** The scene's meshes a snap can land on: drawn, the scene's own, not among `excluded` (or under one of them). */
function targetMeshes(scene: Scene, excluded: ReadonlySet<Node>): ModelNode[] {
  const out: ModelNode[] = []
  for (const node of scene.nodes) {
    if (!(node instanceof ModelNode) || !node.visible || node.shadowOnly || isEditorOnlyNode(node) || node.isEditorOwned) continue
    if (isUnder(node, excluded)) continue
    out.push(node)
  }
  return out
}

/** The nearest ground of the scene's maps along a ray (`direction` unit), as they are drawn, nearer than `within`; or null. */
function mapAlong(scene: Scene, origin: vec3, direction: vec3, excluded: ReadonlySet<Node>, within = Infinity): { point: vec3; distance: number; map: MapTilesNode } | null {
  let best: { point: vec3; distance: number; map: MapTilesNode } | null = null
  for (const node of scene.nodes) {
    if (!(node instanceof MapTilesNode) || !node.visible || isUnder(node, excluded)) continue
    const hit = node.raycastNode(origin, direction, Math.min(best?.distance ?? within, 1e7))
    if (hit) best = { point: vec3.scaleAndAdd(vec3.create(), origin, direction, hit.t), distance: hit.t, map: node }
  }
  return best
}

/** The slope of a map's ground at a point of it: from the ground a metre to either side. */
function mapNormal(map: MapTilesNode, at: vec3): vec3 {
  const above = 1000
  const height = (dx: number, dz: number) => {
    const hit = map.raycastNode([at[0] + dx, at[1] + above, at[2] + dz], [0, -1, 0], above * 2)
    return hit ? at[1] + above - hit.t : at[1]
  }
  const n = vec3.fromValues((height(-1, 0) - height(1, 0)) / 2, 1, (height(0, -1) - height(0, 1)) / 2)
  return vec3.normalize(n, n)
}

/** The first point a ray from `origin` along `direction` (unit) meets on a mesh, a landscape or a map's ground, or null. */
export function surfaceAlong(scene: Scene, origin: ArrayLike<number>, direction: ArrayLike<number>,
                             excluded: ReadonlySet<Node>): vec3 | null {
  const ray = { origin: vec3.fromValues(origin[0], origin[1], origin[2]), direction: vec3.fromValues(direction[0], direction[1], direction[2]) }
  let best: vec3 | null = null
  let bestDistance = Infinity
  const hit = Raycaster.raycast(ray, targetMeshes(scene, excluded))[0]
  if (hit) { best = vec3.clone(hit.point); bestDistance = hit.distance }
  for (const landscape of scene.landscapes as Iterable<any>) {
    if (!landscape.visible || isUnder(landscape, excluded)) continue
    const point = landscape.terrain?.raycast(ray.origin, ray.direction)
    if (!point) continue
    const d = vec3.distance(ray.origin, point)
    if (d < bestDistance) { bestDistance = d; best = vec3.clone(point) }
  }
  return mapAlong(scene, ray.origin, ray.direction, excluded, bestDistance)?.point ?? best
}

/**
 * {@link surfaceAlong} with the surface's normal there (world space, facing back along the ray): a mesh's triangle's,
 * a landscape's or a map's ground's. What the Instanced Model tools stand an instance up on.
 */
export function surfaceHitAlong(scene: Scene, origin: ArrayLike<number>, direction: ArrayLike<number>,
                                excluded: ReadonlySet<Node>): { point: vec3; normal: vec3 } | null {
  const ray = { origin: vec3.fromValues(origin[0], origin[1], origin[2]), direction: vec3.fromValues(direction[0], direction[1], direction[2]) }
  let best: { point: vec3; normal: vec3 } | null = null
  let bestDistance = Infinity
  const hit = Raycaster.raycast(ray, targetMeshes(scene, excluded))[0]
  if (hit) {
    bestDistance = hit.distance
    best = { point: vec3.clone(hit.point), normal: triangleNormal(hit.node as ModelNode, hit.triangle) ?? vec3.fromValues(0, 1, 0) }
  }
  for (const landscape of scene.landscapes as Iterable<any>) {
    if (!landscape.visible || isUnder(landscape, excluded)) continue
    const terrain = landscape.terrain
    const point = terrain?.raycast(ray.origin, ray.direction)
    if (!point) continue
    const d = vec3.distance(ray.origin, point)
    if (d >= bestDistance) continue
    bestDistance = d
    const n = terrain.normalAt(point[0] - terrain.origin[0], point[2] - terrain.origin[2])
    best = { point: vec3.clone(point), normal: vec3.normalize(vec3.create(), vec3.fromValues(n[0], n[1], n[2])) }
  }
  const ground = mapAlong(scene, ray.origin, ray.direction, excluded, bestDistance)
  if (ground) best = { point: ground.point, normal: mapNormal(ground.map, ground.point) }
  if (best && vec3.dot(best.normal, ray.direction) > 0) vec3.negate(best.normal, best.normal)
  return best
}

/** The world normal of triangle `triangle` of a mesh, or null without one. */
function triangleNormal(node: ModelNode, triangle: number | undefined): vec3 | null {
  if (triangle === undefined || !(node instanceof ModelNode)) return null
  const g = node.model.geometry, p = g.positions, ix = g.indices, t = triangle * 3
  if (!ix || t + 2 >= ix.length) return null
  const at = (k: number) => vec3.fromValues(p[ix[t + k] * 3], p[ix[t + k] * 3 + 1], p[ix[t + k] * 3 + 2])
  const a = at(0), b = at(1), c = at(2)
  const n = vec3.cross(vec3.create(), vec3.sub(vec3.create(), b, a), vec3.sub(vec3.create(), c, a))
  const normalMatrix = mat3.normalFromMat4(mat3.create(), node.worldTransform)
  if (normalMatrix) vec3.transformMat3(n, n, normalMatrix)
  return vec3.length(n) > 1e-12 ? vec3.normalize(n, n) : null
}

/** Screen pixels from a world point, through `viewProj`, in a view `width` x `height`; null behind the camera. */
function toScreen(viewProj: ArrayLike<number>, p: ArrayLike<number>, width: number, height: number): [number, number] | null {
  const m = viewProj
  const w = m[3] * p[0] + m[7] * p[1] + m[11] * p[2] + m[15]
  if (w <= 1e-6) return null
  const x = (m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12]) / w
  const y = (m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13]) / w
  return [(x + 1) / 2 * width, (1 - y) / 2 * height]
}

/** Vertices read per mesh at most: a very dense one is sampled with a stride rather than skipped. */
const MAX_VERTICES_PER_MESH = 60000

/**
 * The mesh vertex (world space) nearest `point` on screen, within `radiusPx`, or null. Meshes whose screen box is
 * not near the point are skipped whole.
 */
export function nearestVertexOnScreen(scene: Scene, viewProj: ArrayLike<number>, width: number, height: number,
                                      point: ArrayLike<number>, excluded: ReadonlySet<Node>, radiusPx = 24): vec3 | null {
  const at = toScreen(viewProj, point, width, height)
  if (!at) return null
  let best: vec3 | null = null
  let bestD2 = radiusPx * radiusPx
  const v = vec3.create()
  for (const mesh of targetMeshes(scene, excluded)) {
    // The screen box of its bounds: skip it unless the point is near.
    const box = mesh.getBoundingBox()
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity, behind = false
    for (let i = 0; i < 8; i++) {
      const c = [i & 1 ? box.max[0] : box.min[0], i & 2 ? box.max[1] : box.min[1], i & 4 ? box.max[2] : box.min[2]]
      const s = toScreen(viewProj, c, width, height)
      if (!s) { behind = true; break }
      minX = Math.min(minX, s[0]); maxX = Math.max(maxX, s[0]); minY = Math.min(minY, s[1]); maxY = Math.max(maxY, s[1])
    }
    if (!behind && (at[0] < minX - radiusPx || at[0] > maxX + radiusPx || at[1] < minY - radiusPx || at[1] > maxY + radiusPx)) continue
    const positions = mesh.model?.geometry?.positions as ArrayLike<number> | undefined
    if (!positions || positions.length < 3) continue
    const count = positions.length / 3
    const stride = Math.max(1, Math.ceil(count / MAX_VERTICES_PER_MESH))
    const m = mesh.worldTransform
    for (let i = 0; i < count; i += stride) {
      vec3.transformMat4(v, [positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2]], m)
      const s = toScreen(viewProj, v, width, height)
      if (!s) continue
      const dx = s[0] - at[0], dy = s[1] - at[1]
      const d2 = dx * dx + dy * dy
      if (d2 < bestD2) { bestD2 = d2; best = vec3.clone(v) }
    }
  }
  return best
}
