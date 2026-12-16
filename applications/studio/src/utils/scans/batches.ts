// The batches readers fill and hand over, and the sources they are read through: one shape for every point format
// and one for every splat format, so the probe and the builders never look at a file's own layout.

import { shCoefficients } from 'cleo/splats/container'
import type { PointBatch, ScanFormat, ScanUnits, ScanUp, SplatBatch } from './types'

/** Points a batch holds. */
export const POINT_BATCH = 1 << 18
/** Splats a batch holds (fewer than points: a degree 3 splat carries 45 harmonics). */
export const SPLAT_BATCH = 1 << 16

/** Called with each batch as it is read; the batch is reused once the call returns. */
export type PointSink = (batch: PointBatch) => void
export type SplatSink = (batch: SplatBatch) => void
/** Reading progress, 0..1. */
export type ReadProgress = (fraction: number) => void

/** What a point file says of itself, and its points on request. */
export interface PointSource {
  format: ScanFormat
  declaredCount: number
  attributes: { color: boolean; intensity: boolean; classification: boolean }
  crs?: string
  unitsHint: ScanUnits | null
  /** The up axis the format implies, when it implies one (a PLY's is decided from its bounds). */
  defaultUp: ScanUp | null
  /** Read every point, in file order. Resolves with how many were read. */
  stream(onBatch: PointSink, onProgress?: ReadProgress): Promise<number>
  /** Let go of what the source holds (a LAZ's decoder memory). */
  close(): void
}

/** What a splat file says of itself, and its splats on request. */
export interface SplatSource {
  format: ScanFormat
  declaredCount: number
  shDegree: number
  defaultUp: ScanUp
  /**
   * The capture was made to be drawn antialiased: a splat smaller than a pixel keeps its size on screen and spreads its
   * opacity over it, rather than growing to a pixel at full opacity (a PLY that says `SplatRenderMode: mip`).
   */
  antialiased?: boolean
  /** Read every splat, in file order. Can be called more than once. Resolves with how many were read. */
  stream(onBatch: SplatSink, onProgress?: ReadProgress): Promise<number>
  close(): void
}

/** A point batch's arrays, filled a point at a time and emitted when full. */
export class PointBatchWriter {
  readonly batch: PointBatch
  /** Points emitted so far. */
  total = 0

  constructor(private readonly sink: PointSink, capacity = POINT_BATCH) {
    this.batch = {
      count: 0,
      positions: new Float64Array(capacity * 3),
      intensity: new Uint16Array(capacity),
      rgb: new Uint8Array(capacity * 3).fill(255),
      classification: new Uint8Array(capacity),
    }
  }

  get capacity(): number {
    return this.batch.intensity.length
  }

  /** Hand the batch over when it is full. */
  next(): void {
    if (++this.batch.count === this.capacity) this.flush()
  }

  /** Hand over what is held, then start again with white, zeroed points. */
  flush(): void {
    const b = this.batch
    if (b.count === 0) return
    this.total += b.count
    this.sink(b)
    b.count = 0
    b.rgb.fill(255)
    b.intensity.fill(0)
    b.classification.fill(0)
  }
}

/** A splat batch's arrays, filled a splat at a time. */
export class SplatBatchWriter {
  readonly batch: SplatBatch
  readonly shStride: number
  total = 0

  constructor(private readonly sink: SplatSink, degree: number, capacity = SPLAT_BATCH) {
    this.shStride = shCoefficients(degree) * 3
    this.batch = {
      count: 0,
      positions: new Float64Array(capacity * 3),
      scales: new Float32Array(capacity * 3),
      rotations: new Float32Array(capacity * 4),
      opacity: new Float32Array(capacity),
      color: new Float32Array(capacity * 3),
      sh: new Float32Array(capacity * this.shStride),
    }
  }

  get capacity(): number {
    return this.batch.opacity.length
  }

  /** Set splat `i`'s rotation from (w, x, y, z), normalized (a zero quaternion reads as no rotation). */
  rotation(i: number, w: number, x: number, y: number, z: number): void {
    const n = Math.hypot(w, x, y, z)
    const r = this.batch.rotations
    if (!(n > 0) || !isFinite(n)) { r[i * 4] = 1; r[i * 4 + 1] = 0; r[i * 4 + 2] = 0; r[i * 4 + 3] = 0; return }
    r[i * 4] = w / n; r[i * 4 + 1] = x / n; r[i * 4 + 2] = y / n; r[i * 4 + 3] = z / n
  }

  next(): void {
    if (++this.batch.count === this.capacity) this.flush()
  }

  flush(): void {
    if (this.batch.count === 0) return
    this.total += this.batch.count
    this.sink(this.batch)
    this.batch.count = 0
  }
}

/** The logistic function: a stored logit to an opacity. */
export function sigmoid(v: number): number {
  return 1 / (1 + Math.exp(-v))
}

/** `v` clamped to 0..255 and rounded. */
export function byte(v: number): number {
  return v <= 0 ? 0 : v >= 255 ? 255 : Math.round(v)
}

/** A splat source read as points: each splat's centre, coloured with its base colour. */
export function splatsAsPoints(source: SplatSource): PointSource {
  return {
    format: source.format,
    declaredCount: source.declaredCount,
    attributes: { color: true, intensity: false, classification: false },
    unitsHint: null,
    defaultUp: source.defaultUp,
    async stream(onBatch, onProgress) {
      const out = new PointBatchWriter(onBatch)
      await source.stream(batch => {
        const b = out.batch
        for (let i = 0; i < batch.count; i++) {
          const j = b.count
          b.positions[j * 3] = batch.positions[i * 3]
          b.positions[j * 3 + 1] = batch.positions[i * 3 + 1]
          b.positions[j * 3 + 2] = batch.positions[i * 3 + 2]
          b.rgb[j * 3] = byte(batch.color[i * 3] * 255)
          b.rgb[j * 3 + 1] = byte(batch.color[i * 3 + 1] * 255)
          b.rgb[j * 3 + 2] = byte(batch.color[i * 3 + 2] * 255)
          out.next()
        }
      }, onProgress)
      out.flush()
      return out.total
    },
    close: () => source.close(),
  }
}
