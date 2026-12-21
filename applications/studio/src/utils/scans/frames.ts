// A scan's file frame against the engine's: which file axis is up, what the file's unit is, and where the asset's
// origin lies. The engine is right-handed and Y up; every up choice here is a rotation (determinant +1), so turning
// a capture upright never mirrors it.
//
//   up 'z'   (x, y, z) -> (x, z, -y)
//   up 'y'   (x, y, z) -> (x, y, z)
//   up '-y'  (x, y, z) -> (x, -y, -z)
//
// Positions are converted, scaled to metres and moved by the origin in float64, and only then go to float32, so a
// survey kilometres from its datum keeps its millimetres.

import type { ScanBounds, ScanUnits, ScanUp } from './types'

/** Metres a unit. A US survey foot is 1200/3937 m, an international foot 0.3048 m. */
export const UNIT_METRES: Readonly<Record<ScanUnits, number>> = {
  m: 1,
  cm: 0.01,
  mm: 0.001,
  ft: 0.3048,
  usft: 1200 / 3937,
}

/** Metres one unit of `units` is. */
export function unitScale(units: ScanUnits): number {
  return UNIT_METRES[units] ?? 1
}

/** The file-to-engine rotation for `up`, column-major 3x3: engine = M · file. */
export function conversionMatrix(up: ScanUp): number[] {
  switch (up) {
    // Columns are where the file's x, y and z axes go: x stays, y goes to -z, z goes to +y.
    case 'z': return [1, 0, 0, 0, 0, -1, 0, 1, 0]
    case '-y': return [1, 0, 0, 0, -1, 0, 0, 0, -1]
    default: return [1, 0, 0, 0, 1, 0, 0, 0, 1]
  }
}

/** The engine-to-file rotation (the transpose: the conversion is a rotation), column-major. */
export function inverseConversion(up: ScanUp): number[] {
  const m = conversionMatrix(up)
  return [m[0], m[3], m[6], m[1], m[4], m[7], m[2], m[5], m[8]]
}

/** `m` (column-major 3x3) times (x, y, z), into `out` at `o`. */
export function transformInto(m: readonly number[], x: number, y: number, z: number, out: Float64Array | number[], o = 0): void {
  out[o] = m[0] * x + m[3] * y + m[6] * z
  out[o + 1] = m[1] * x + m[4] * y + m[7] * z
  out[o + 2] = m[2] * x + m[5] * y + m[8] * z
}

/**
 * The file-to-asset mapping of one import: rotate to Y up, scale to metres, subtract the origin. `apply` writes
 * float64 local coordinates; callers round to float32 after it.
 */
export class ScanFrame {
  readonly matrix: number[]
  readonly scale: number
  /** What is subtracted after the rotation and scaling (engine frame, metres). */
  origin: [number, number, number] = [0, 0, 0]

  constructor(readonly up: ScanUp, readonly units: ScanUnits) {
    this.matrix = conversionMatrix(up)
    this.scale = unitScale(units)
  }

  /** A file position in the asset's local metres, into `out` at `o`. */
  apply(x: number, y: number, z: number, out: Float64Array | number[], o = 0): void {
    const m = this.matrix, s = this.scale
    out[o] = (m[0] * x + m[3] * y + m[6] * z) * s - this.origin[0]
    out[o + 1] = (m[1] * x + m[4] * y + m[7] * z) * s - this.origin[1]
    out[o + 2] = (m[2] * x + m[5] * y + m[8] * z) * s - this.origin[2]
  }

  /** File-frame bounds in the engine frame and metres (before the origin is subtracted). */
  engineBounds(bounds: ScanBounds): ScanBounds {
    const min: [number, number, number] = [Infinity, Infinity, Infinity]
    const max: [number, number, number] = [-Infinity, -Infinity, -Infinity]
    const p = [0, 0, 0]
    for (let corner = 0; corner < 8; corner++) {
      const x = corner & 1 ? bounds.max[0] : bounds.min[0]
      const y = corner & 2 ? bounds.max[1] : bounds.min[1]
      const z = corner & 4 ? bounds.max[2] : bounds.min[2]
      transformInto(this.matrix, x, y, z, p)
      for (let a = 0; a < 3; a++) {
        const v = p[a] * this.scale
        if (v < min[a]) min[a] = v
        if (v > max[a]) max[a] = v
      }
    }
    return { min, max }
  }

  /** Centre the asset on `bounds` (file frame) when `centre`, else keep the file's own origin. */
  centreOn(bounds: ScanBounds, centre: boolean): void {
    if (!centre || !isFinite(bounds.min[0])) { this.origin = [0, 0, 0]; return }
    const b = this.engineBounds(bounds)
    this.origin = [(b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, (b.min[2] + b.max[2]) / 2]
  }
}

/** Empty bounds, ready to grow. */
export function emptyBounds(): ScanBounds {
  return { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] }
}

/** Bounds that hold nothing read as a zero box at the origin (JSON has no infinities). */
export function finiteBounds(b: ScanBounds): ScanBounds {
  if (!(b.min[0] <= b.max[0])) return { min: [0, 0, 0], max: [0, 0, 0] }
  return { min: [b.min[0], b.min[1], b.min[2]], max: [b.max[0], b.max[1], b.max[2]] }
}

/**
 * A deterministic number in [0, 1) for an index: a point is kept by a subsample when this is under the kept share,
 * so the same file and settings always keep the same points.
 */
export function hashUnit(i: number): number {
  let h = (i >>> 0) ^ Math.imul(Math.floor(i / 4294967296) | 0, 0x9e3779b1)
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d)
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b)
  h ^= h >>> 16
  return (h >>> 0) / 4294967296
}
