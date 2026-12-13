import { describe, expect, it } from 'vitest'
import { mat4, quat, vec3 } from 'gl-matrix'
import {
  STRIDE, assetRootMatrix, copyLocalFromRecord, discPoints, indicesWithin, movedRecords, placedRecord, recordFromCopy,
  recordMatrix, recordsOf, selectionFrame, similarityError, spacedOut, uniformFromScales, withAppended, withoutIndices,
  worldPivots,
} from '../src/features/instancedModels/instancePlacement'

// The arithmetic behind the Instanced Model's tools (features/instancedModels/instancePlacement.ts): a placed copy
// turned into a record draws exactly where the copy stood, and broken back out stands exactly where the instance was;
// a placed instance lands where it was put, the size and turn asked for; a brush keeps its spacing; a gizmo drag
// carries the selected instances and only them.

const close = (a: ArrayLike<number>, b: ArrayLike<number>, eps = 1e-4) => {
  expect(a.length).toBe(b.length)
  for (let i = 0; i < a.length; i++) expect(Math.abs(a[i] - b[i]), `[${i}] ${a[i]} vs ${b[i]}`).toBeLessThan(eps)
}

/** T · R(Euler degrees, the Node convention) · S. */
const trs = (p: number[], eulerDeg: number[], s: number[]) =>
  mat4.fromRotationTranslationScale(mat4.create(), quat.fromEuler(quat.create(), eulerDeg[0], eulerDeg[1], eulerDeg[2]), p as any, s as any)

/** A model asset's root, as saved: offset, turned and scaled unevenly. */
const assetRoot = { position: [0.5, 0.25, -1], rotation: [0, 90, 0], scale: [2, 1, 2] }

/** How a record draws the prototype, inside node `N`: N · J · T(−pivot). */
const drawnBy = (N: mat4, records: ArrayLike<number>, i: number, pivot: number[]) => {
  const m = mat4.multiply(mat4.create(), N, recordMatrix(records, i))
  return mat4.translate(m, m, pivot.map(v => -v) as any)
}

describe('a placed copy as an instance, and back', () => {
  const rootMatrix = assetRootMatrix(assetRoot)
  const N = trs([3, 0, 1], [0, 25, 0], [1.5, 1.5, 1.5])

  it('draws a plain copy (its root turned and moved) exactly where it stood', () => {
    // A plain copy IS the asset root: placed at h, turned by the user, scaled evenly on top of the asset's own scale.
    const parent = trs([1, 2, 3], [0, 0, 0], [1, 1, 1])
    const copyLocal = trs([4, 0, -2], [10, 70, 0], [4, 2, 4]) // scale = 2 × the asset's (2, 1, 2)
    const copyWorld = mat4.multiply(mat4.create(), parent, copyLocal)
    const pivot = assetRoot.position
    const res = recordFromCopy(N, copyWorld, rootMatrix, pivot)!
    expect(res.error).toBeLessThan(1e-6)
    // What the copy draws the prototype with: copyWorld · rootMatrix⁻¹.
    const want = mat4.multiply(mat4.create(), copyWorld, mat4.invert(mat4.create(), rootMatrix)!)
    close(drawnBy(N, res.record, 0, pivot), want)

    // Broken back out under N's parent (here the world), it stands where it did.
    const back = copyLocalFromRecord(N, res.record, 0, pivot, rootMatrix)
    const rebuilt = mat4.fromRotationTranslationScale(mat4.create(), back.quaternion, back.position, back.scale)
    close(rebuilt, copyWorld)
  })

  it('names the copy’s own position: an untouched copy’s record stands where it was dropped', () => {
    const N0 = mat4.create()
    const copyWorld = trs([7, 1, 2], assetRoot.rotation, assetRoot.scale)
    const res = recordFromCopy(N0, copyWorld, rootMatrix, assetRoot.position)!
    close(res.record.slice(0, 3), [7, 1, 2])
    close(res.record.slice(3, 7), [0, 0, 0, 1])
    expect(res.record[7]).toBeCloseTo(1, 6)
  })

  it('draws a LOD-wrapped copy (the wrapper moved, the root inside it untouched) exactly where it stood', () => {
    const wrapper = trs([-6, 0, 9], [0, -40, 0], [0.5, 0.5, 0.5])
    const rootWorld = mat4.multiply(mat4.create(), wrapper, rootMatrix)
    const res = recordFromCopy(N, rootWorld, rootMatrix, [0, 0, 0])!
    expect(res.error).toBeLessThan(1e-6)
    close(drawnBy(N, res.record, 0, [0, 0, 0]), wrapper)
    const back = copyLocalFromRecord(N, res.record, 0, [0, 0, 0], null)
    close(mat4.fromRotationTranslationScale(mat4.create(), back.quaternion, back.position, back.scale), wrapper)
  })

  it('refuses what a record cannot hold: a copy stretched against its model', () => {
    const stretched = trs([0, 0, 0], [0, 0, 0], [2, 3, 2]) // not a multiple of (2, 1, 2)
    const res = recordFromCopy(mat4.create(), stretched, rootMatrix, assetRoot.position)!
    expect(res.error).toBeGreaterThan(1e-3)
    expect(similarityError(trs([0, 0, 0], [30, 10, 5], [3, 3, 3]))).toBeLessThan(1e-6)
  })
})

describe('placing with the tools', () => {
  const settings = { randomYaw: false, alignToSurface: false, scaleMin: 1, scaleMax: 1 }

  it('lands at the point, at the size asked for, whatever the node’s own transform', () => {
    const N = trs([10, 0, 0], [0, 90, 0], [2, 2, 2])
    const rec = placedRecord(N, [11, 3, -2], null, settings)
    const world = mat4.multiply(mat4.create(), N, recordMatrix(rec, 0))
    close([world[12], world[13], world[14]], [11, 3, -2])
    // World size 1: the node's 2 divided out.
    expect(rec[7]).toBeCloseTo(0.5, 6)
    // Upright in the world: the node's turn divided out too.
    const up = vec3.transformMat4(vec3.create(), [0, 1, 0], mat4.fromQuat(mat4.create(), mat4.getRotation(quat.create(), world)))
    close(up, [0, 1, 0])
  })

  it('stands up along the surface when asked, and turns and sizes from the rolls', () => {
    const normal = vec3.normalize(vec3.create(), [1, 1, 0])
    const rolls = [0.25, 0.5]
    let k = 0
    const rec = placedRecord(mat4.create(), [0, 0, 0], normal, { randomYaw: true, alignToSurface: true, scaleMin: 1, scaleMax: 3 }, () => rolls[k++])
    const q = quat.fromValues(rec[3], rec[4], rec[5], rec[6])
    close(vec3.transformQuat(vec3.create(), [0, 1, 0], q), normal)
    expect(rec[7]).toBeCloseTo(2, 6) // 1 + (3 − 1) × 0.5
  })

  it('scatters a dab on the disc, and keeps its spacing against what is there and itself', () => {
    let seed = 1
    const rand = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 }
    const points = discPoints([0, 0, 0], [0, 1, 0], 5, 1, rand, 64)
    expect(points.length).toBe(64)
    for (const p of points) { expect(Math.hypot(p[0], p[2])).toBeLessThanOrEqual(5 + 1e-6); expect(p[1]).toBeCloseTo(0, 6) }
    const existing = new Float32Array([0, 0, 0])
    const kept = spacedOut(points, existing, 1.5)
    for (const p of kept) expect(Math.hypot(p[0], p[1], p[2])).toBeGreaterThanOrEqual(1.5)
    for (let i = 0; i < kept.length; i++) for (let j = i + 1; j < kept.length; j++)
      expect(vec3.distance(kept[i], kept[j])).toBeGreaterThanOrEqual(1.5)
  })

  it('erases what stands inside the brush, by pivot', () => {
    const N = trs([0, 0, 0], [0, 0, 0], [1, 1, 1])
    const records = new Float32Array([
      0, 0, 0, 0, 0, 0, 1, 1,
      3, 0, 0, 0, 0, 0, 1, 1,
      9, 0, 0, 0, 0, 0, 1, 1,
    ])
    const gone = indicesWithin(worldPivots(N, records), [1, 0, 0], 2.5)
    expect(gone).toEqual([0, 1])
    const left = withoutIndices(records, gone)
    expect(left.length).toBe(STRIDE)
    expect(left[0]).toBe(9)
    expect(withAppended(left, recordsOf(records, [0])).length).toBe(2 * STRIDE)
  })
})

describe('the gizmo on selected instances', () => {
  it('carries the selected instances through the drag, about the selection, and leaves the rest', () => {
    const N = trs([5, 0, 0], [0, 45, 0], [2, 2, 2])
    const records = new Float32Array([
      1, 0, 0, 0, 0, 0, 1, 1,
      -1, 0, 0, 0, 0, 0, 1, 1,
      0, 0, 4, 0, 0, 0, 1, 1,
    ])
    const frame = selectionFrame(N, records, [0, 1])
    const pivots = worldPivots(N, records)
    close(frame.position, [(pivots[0] + pivots[3]) / 2, (pivots[1] + pivots[4]) / 2, (pivots[2] + pivots[5]) / 2])
    // A half turn about the world's up through the selection's middle.
    const before = mat4.fromRotationTranslationScale(mat4.create(), frame.rotation, frame.position, [1, 1, 1])
    const turn = quat.setAxisAngle(quat.create(), [0, 1, 0], Math.PI)
    const after = mat4.fromRotationTranslationScale(mat4.create(), quat.multiply(quat.create(), turn, frame.rotation), frame.position, [1, 1, 1])
    const delta = mat4.multiply(mat4.create(), after, mat4.invert(mat4.create(), before)!)
    const moved = movedRecords(records, [0, 1], N, delta)
    const p = worldPivots(N, moved)
    // The two swapped places; the third did not move.
    close(p.subarray(0, 3), pivots.subarray(3, 6))
    close(p.subarray(3, 6), pivots.subarray(0, 3))
    close(moved.subarray(2 * STRIDE), records.subarray(2 * STRIDE))
    // Still even scales.
    expect(moved[7]).toBeCloseTo(1, 5)
  })

  it('reads a scale drag as one even scale, from the handle that moved most', () => {
    expect(uniformFromScales([1, 1, 1], [1, 2, 1])).toBeCloseTo(2, 6)
    expect(uniformFromScales([1, 1, 1], [0.5, 1.2, 1])).toBeCloseTo(0.5, 6)
  })
})
