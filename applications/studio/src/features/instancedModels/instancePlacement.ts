// The arithmetic of placing an Instanced Model's instances, kept pure (no scene, no Studio state) so it can be tested
// alone. An instance record is stride 8 — position (3), rotation quaternion (4), uniform scale (1) — in the node's own
// space, naming the prototype's PIVOT: instance i draws the prototype with `N · T(p) · R(q) · s · T(−pivot)`, N the
// node's world matrix (engine core/scene/nodes/instancedModelNode.ts).
import { mat3, mat4, quat, vec3 } from 'gl-matrix'
import { decomposeTRS } from 'cleo'
import { nodeJsonTrs } from '../../utils/modelClips'

export const STRIDE = 8

/** A record's frame in the node: `T(p) · R(q) · s`. */
export function recordMatrix(records: ArrayLike<number>, index: number, out: mat4 = mat4.create()): mat4 {
  const b = index * STRIDE, s = records[b + 7]
  const q = quat.fromValues(records[b + 3], records[b + 4], records[b + 5], records[b + 6])
  return mat4.fromRotationTranslationScale(out, q, [records[b], records[b + 1], records[b + 2]], [s, s, s])
}

/** A model asset root's own local matrix, from its serialized position, Euler rotation (degrees) and scale. */
export function assetRootMatrix(nodeJson: any): mat4 {
  const t = nodeJsonTrs(nodeJson)
  const q = quat.fromEuler(quat.create(), t[3], t[4], t[5])
  return mat4.fromRotationTranslationScale(mat4.create(), q, [t[0], t[1], t[2]], [t[6], t[7], t[8]])
}

/** The uniform scale a matrix scales volume by (cube root of its 3x3's determinant, unsigned). */
export function uniformScaleOf(m: mat4): number {
  const det = mat3.determinant(mat3.fromMat4(mat3.create(), m))
  return Math.cbrt(Math.abs(det))
}

/**
 * How far `m`'s 3x3 is from a rotation times a uniform scale: 0 for one, else the largest of how unequal its axes'
 * lengths are (relative) and how far from square they stand (cosines). A record can only hold such a transform.
 */
export function similarityError(m: mat4): number {
  const ax = [vec3.fromValues(m[0], m[1], m[2]), vec3.fromValues(m[4], m[5], m[6]), vec3.fromValues(m[8], m[9], m[10])]
  const len = ax.map(a => vec3.length(a))
  const mean = (len[0] + len[1] + len[2]) / 3
  if (!(mean > 1e-12)) return Infinity
  let err = Math.max(...len.map(l => Math.abs(l - mean) / mean))
  for (const [i, j] of [[0, 1], [1, 2], [0, 2]])
    err = Math.max(err, Math.abs(vec3.dot(ax[i], ax[j])) / (len[i] * len[j]))
  if (mat3.determinant(mat3.fromMat4(mat3.create(), m)) < 0) err = Math.max(err, 1)
  return err
}

/** A record from a frame in the node's space (rotation and a uniform scale read off it). */
export function recordFromFrame(frame: mat4, out: number[] = new Array(STRIDE)): number[] {
  const t = vec3.create(), r = quat.create(), s = vec3.create()
  decomposeTRS(frame, t, r, s)
  quat.normalize(r, r)
  out[0] = t[0]; out[1] = t[1]; out[2] = t[2]
  out[3] = r[0]; out[4] = r[1]; out[5] = r[2]; out[6] = r[3]
  out[7] = uniformScaleOf(frame) || 1
  return out
}

/**
 * The record that draws a placed copy where it stands: `nodeWorld` the Instanced Model's world matrix, `rootWorld` the
 * world matrix of the copy's asset-root node (the copy itself, or a LOD wrapper's first child), `rootMatrix` the asset
 * root's own local matrix ({@link assetRootMatrix}), `pivot` the prototype's. The prototype has the root's transform
 * baked in, so the copy draws it with `I = N⁻¹ · rootWorld · rootMatrix⁻¹`, and the record names `I · T(pivot)`.
 * `error`: how far that is from what a record can hold ({@link similarityError}); null when a matrix is singular.
 */
export function recordFromCopy(nodeWorld: mat4, rootWorld: mat4, rootMatrix: mat4,
                               pivot: ArrayLike<number>): { record: number[]; error: number } | null {
  const nInv = mat4.invert(mat4.create(), nodeWorld)
  const rInv = mat4.invert(mat4.create(), rootMatrix)
  if (!nInv || !rInv) return null
  const j = mat4.multiply(mat4.create(), nInv, rootWorld)
  mat4.multiply(j, j, rInv)
  mat4.translate(j, j, [pivot[0], pivot[1], pivot[2]])
  return { record: recordFromFrame(j), error: similarityError(j) }
}

/**
 * The local transform a placed copy of instance `index` takes under the Instanced Model's parent: `nodeLocal` the
 * node's own local matrix, `pivot` the prototype's. A plain copy is its asset root (`rootMatrix`): `N_local · J ·
 * T(−pivot) · rootMatrix`; a LOD-wrapped one (`rootMatrix` null) is the wrapper, standing on `N_local · J`.
 */
export function copyLocalFromRecord(nodeLocal: mat4, records: ArrayLike<number>, index: number, pivot: ArrayLike<number>,
                                    rootMatrix: mat4 | null): { position: vec3; quaternion: quat; scale: vec3 } {
  const m = mat4.multiply(mat4.create(), nodeLocal, recordMatrix(records, index))
  if (rootMatrix) {
    mat4.translate(m, m, [-pivot[0], -pivot[1], -pivot[2]])
    mat4.multiply(m, m, rootMatrix)
  }
  const position = vec3.create(), quaternion = quat.create(), scale = vec3.create()
  decomposeTRS(m, position, quaternion, scale)
  quat.normalize(quaternion, quaternion)
  return { position, quaternion, scale }
}

// --- Placing with the tool ---------------------------------------------------------------------------------------

/** How the Place and Paint tools stand a new instance. */
export interface PlacementSettings {
  /** A random turn about the instance's up. */
  randomYaw: boolean
  /** Up along the surface's normal rather than the world's. */
  alignToSurface: boolean
  /** The size range, as a multiple of the model's own (in the world: the node's scale is divided out). */
  scaleMin: number
  scaleMax: number
}

export const DEFAULT_PLACEMENT: PlacementSettings = { randomYaw: true, alignToSurface: false, scaleMin: 1, scaleMax: 1 }

/**
 * The record of an instance placed at world `point` on a surface whose normal is `normal` (null: none known), under
 * a node whose world matrix is `nodeWorld`. `rand` draws the yaw and the size, in [0, 1).
 */
export function placedRecord(nodeWorld: mat4, point: ArrayLike<number>, normal: ArrayLike<number> | null,
                             settings: PlacementSettings, rand: () => number = Math.random): number[] {
  const world = quat.create()
  if (settings.alignToSurface && normal && vec3.length(normal as vec3) > 1e-6) {
    const n = vec3.normalize(vec3.create(), normal as vec3)
    quat.rotationTo(world, [0, 1, 0], n)
  }
  if (settings.randomYaw) quat.multiply(world, world, quat.setAxisAngle(quat.create(), [0, 1, 0], rand() * Math.PI * 2))
  const lo = Math.max(1e-3, Math.min(settings.scaleMin, settings.scaleMax)), hi = Math.max(lo, settings.scaleMax, settings.scaleMin)
  const size = hi > lo ? lo + (hi - lo) * rand() : lo
  // Into the node's space: its rotation and (uniform) scale divided out, so what is placed has the size asked for.
  const inv = mat4.invert(mat4.create(), nodeWorld) ?? mat4.create()
  const local = vec3.transformMat4(vec3.create(), point as vec3, inv)
  const qN = mat4.getRotation(quat.create(), nodeWorld)
  quat.normalize(qN, qN)
  const q = quat.multiply(quat.create(), quat.invert(quat.create(), qN), world)
  quat.normalize(q, q)
  const sN = uniformScaleOf(nodeWorld) || 1
  return [local[0], local[1], local[2], q[0], q[1], q[2], q[3], size / sN]
}

/** Every instance's pivot in the world, stride 3. */
export function worldPivots(nodeWorld: mat4, records: ArrayLike<number>): Float32Array {
  const n = Math.floor(records.length / STRIDE)
  const out = new Float32Array(n * 3), m = nodeWorld
  for (let i = 0; i < n; i++) {
    const b = i * STRIDE, x = records[b], y = records[b + 1], z = records[b + 2]
    out[i * 3] = m[0] * x + m[4] * y + m[8] * z + m[12]
    out[i * 3 + 1] = m[1] * x + m[5] * y + m[9] * z + m[13]
    out[i * 3 + 2] = m[2] * x + m[6] * y + m[10] * z + m[14]
  }
  return out
}

/** The instances whose pivot (world, stride 3) is within `radius` of `center`. */
export function indicesWithin(pivots: ArrayLike<number>, center: ArrayLike<number>, radius: number): number[] {
  const out: number[] = [], r2 = radius * radius
  for (let i = 0; i * 3 < pivots.length; i++) {
    const dx = pivots[i * 3] - center[0], dy = pivots[i * 3 + 1] - center[1], dz = pivots[i * 3 + 2] - center[2]
    if (dx * dx + dy * dy + dz * dz <= r2) out.push(i)
  }
  return out
}

/**
 * Points to scatter on a disc of `radius` about `center`, square to `normal` (a brush dab): as many as `density` per
 * square metre asks, at most `max`. The caller drops each onto the surface under it.
 */
export function discPoints(center: ArrayLike<number>, normal: ArrayLike<number>, radius: number, density: number,
                           rand: () => number = Math.random, max = 64): vec3[] {
  const n = vec3.normalize(vec3.create(), normal as vec3)
  if (!(vec3.length(n) > 0.5)) vec3.set(n, 0, 1, 0)
  // Two axes across the disc.
  const a = Math.abs(n[1]) < 0.9 ? vec3.fromValues(0, 1, 0) : vec3.fromValues(1, 0, 0)
  const u = vec3.normalize(vec3.create(), vec3.cross(vec3.create(), n, a))
  const v = vec3.cross(vec3.create(), n, u)
  const count = Math.min(max, Math.max(1, Math.round(density * Math.PI * radius * radius)))
  const out: vec3[] = []
  for (let i = 0; i < count; i++) {
    const t = rand() * Math.PI * 2, r = Math.sqrt(rand()) * radius
    const p = vec3.fromValues(center[0], center[1], center[2])
    vec3.scaleAndAdd(p, p, u, Math.cos(t) * r)
    vec3.scaleAndAdd(p, p, v, Math.sin(t) * r)
    out.push(p)
  }
  return out
}

/**
 * The `candidates` to keep so no two instances stand closer than `spacing`, against the instances already there
 * (`existing`, world pivots stride 3) and each other. Hashed on a grid of `spacing`, so a dab costs what is near it.
 */
export function spacedOut(candidates: readonly vec3[], existing: ArrayLike<number>, spacing: number): vec3[] {
  if (!(spacing > 0)) return [...candidates]
  const cell = spacing, s2 = spacing * spacing
  const grid = new Map<string, number[]>()
  const key = (x: number, y: number, z: number) => `${Math.floor(x / cell)},${Math.floor(y / cell)},${Math.floor(z / cell)}`
  const add = (x: number, y: number, z: number) => {
    const k = key(x, y, z)
    let list = grid.get(k)
    if (!list) grid.set(k, list = [])
    list.push(x, y, z)
  }
  const near = (x: number, y: number, z: number): boolean => {
    const cx = Math.floor(x / cell), cy = Math.floor(y / cell), cz = Math.floor(z / cell)
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (let k = -1; k <= 1; k++) {
      const list = grid.get(`${cx + i},${cy + j},${cz + k}`)
      if (!list) continue
      for (let p = 0; p < list.length; p += 3) {
        const dx = list[p] - x, dy = list[p + 1] - y, dz = list[p + 2] - z
        if (dx * dx + dy * dy + dz * dz < s2) return true
      }
    }
    return false
  }
  for (let i = 0; i * 3 < existing.length; i++) add(existing[i * 3], existing[i * 3 + 1], existing[i * 3 + 2])
  const kept: vec3[] = []
  for (const c of candidates) {
    if (near(c[0], c[1], c[2])) continue
    kept.push(c)
    add(c[0], c[1], c[2])
  }
  return kept
}

// --- Editing a list of records -----------------------------------------------------------------------------------

/** `records` with the instances in `indices` taken out. */
export function withoutIndices(records: ArrayLike<number>, indices: Iterable<number>): Float32Array {
  const drop = new Set(indices)
  const n = Math.floor(records.length / STRIDE)
  const out = new Float32Array((n - [...drop].filter(i => i >= 0 && i < n).length) * STRIDE)
  let w = 0
  for (let i = 0; i < n; i++) {
    if (drop.has(i)) continue
    for (let k = 0; k < STRIDE; k++) out[w++] = records[i * STRIDE + k]
  }
  return out
}

/** `records` with `more` (flat, stride 8) after them. */
export function withAppended(records: ArrayLike<number>, more: ArrayLike<number>): Float32Array {
  const out = new Float32Array(records.length + more.length)
  out.set(records as ArrayLike<number>, 0)
  out.set(more as ArrayLike<number>, records.length)
  return out
}

/** The records of `indices`, flat (stride 8), in that order. */
export function recordsOf(records: ArrayLike<number>, indices: readonly number[]): Float32Array {
  const out = new Float32Array(indices.length * STRIDE)
  indices.forEach((i, j) => { for (let k = 0; k < STRIDE; k++) out[j * STRIDE + k] = records[i * STRIDE + k] })
  return out
}

/**
 * Where a gizmo on the selected instances stands, in the world: the middle of their pivots, turned like the one
 * instance when it is alone (it then turns about its own axes), square to the world for several.
 */
export function selectionFrame(nodeWorld: mat4, records: ArrayLike<number>, indices: readonly number[]): { position: vec3; rotation: quat } {
  const position = vec3.create(), rotation = quat.create()
  if (!indices.length) return { position, rotation }
  const pivots = worldPivots(nodeWorld, records)
  for (const i of indices) { position[0] += pivots[i * 3]; position[1] += pivots[i * 3 + 1]; position[2] += pivots[i * 3 + 2] }
  vec3.scale(position, position, 1 / indices.length)
  if (indices.length === 1) {
    const b = indices[0] * STRIDE
    const qN = mat4.getRotation(quat.create(), nodeWorld)
    quat.normalize(qN, qN)
    quat.multiply(rotation, qN, quat.fromValues(records[b + 3], records[b + 4], records[b + 5], records[b + 6]))
    quat.normalize(rotation, rotation)
  }
  return { position, rotation }
}

/**
 * `records` with the instances in `indices` carried by `delta`, a WORLD transform (what a gizmo dragged its proxy
 * through: after · before⁻¹), from where they stood in `before`. Each stays a record: its scale stays uniform.
 */
export function movedRecords(before: ArrayLike<number>, indices: readonly number[], nodeWorld: mat4, delta: mat4): Float32Array {
  const out = Float32Array.from(before as ArrayLike<number>)
  const nInv = mat4.invert(mat4.create(), nodeWorld)
  if (!nInv) return out
  // In the node's space: N⁻¹ · D · N, applied to each record's frame.
  const local = mat4.multiply(mat4.create(), nInv, delta)
  mat4.multiply(local, local, nodeWorld)
  const frame = mat4.create(), rec = new Array<number>(STRIDE)
  for (const i of indices) {
    recordMatrix(before, i, frame)
    mat4.multiply(frame, local, frame)
    recordFromFrame(frame, rec)
    for (let k = 0; k < STRIDE; k++) out[i * STRIDE + k] = rec[k]
  }
  return out
}

/**
 * The one scale a gizmo's scale drag means for instances (they scale uniformly): of `after` against `before`, the
 * axis that changed most, so dragging any one handle grows the instance evenly.
 */
export function uniformFromScales(before: ArrayLike<number>, after: ArrayLike<number>): number {
  let best = 1, most = 0
  for (let a = 0; a < 3; a++) {
    const b = Math.abs(before[a]) > 1e-9 ? before[a] : 1
    const ratio = after[a] / b
    if (!(ratio > 0)) continue
    const change = Math.abs(Math.log(ratio))
    if (change > most) { most = change; best = ratio }
  }
  return best
}
