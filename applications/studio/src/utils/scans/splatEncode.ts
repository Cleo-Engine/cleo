// A Gaussian splat asset built from a capture file: the parts of src/splats/container.ts, every splat converted to
// the engine's frame and laid out the way the GPU reads it.
//
//   Pass A streams the file once: which splats are kept (opacity, a subsample), their bounds, and each harmonic
//   band's range (the bytes are quantized against it).
//   Pass B streams it again into flat arrays: centres, covariances (turned into the engine frame and scaled to
//   metres, as half floats), colours, quantized harmonics.
//   The splats are then put in Morton order of their centres, so a part holds a compact region (the renderer sorts
//   and culls by part), and written a part at a time to Blobs.
//
// The harmonics stay in the file's frame: the header's shBasis takes a local direction back into it.

import { MAX_SH_DEGREE, SPLATS_MAGIC, SPLATS_PER_PART, SPLATS_VERSION, covarianceOf, partLayout, shCoefficients, shTexels,
  toHalf, transformCovariance, type SplatsHeader } from 'cleo/splats/container'
import { bandOf } from 'cleo/splats/sh'
import { ScanFrame, emptyBounds, finiteBounds, hashUnit, inverseConversion } from './frames'
import { openSplatSource } from './sources'
import { byte } from './batches'
import { containerHead, throttle, type BuiltScan } from './octreeBuild'
import type { ScanBuildOptions, ScanProbe, ScanProgress } from './types'

/** A band range this narrow is widened (a band that is constant everywhere still quantizes without a zero span). */
const MIN_SPAN = 2e-6

/**
 * Build the splat asset of `file` (probed as `probe`) as `decision` says. Resolves with the container as one Blob
 * (built from its parts) and its header.
 */
export async function buildSplats(file: Blob, probe: ScanProbe, decision: ScanBuildOptions,
                                  onProgress: ScanProgress = () => {}): Promise<BuiltScan<SplatsHeader>> {
  if (!probe.canBeSplats) throw new Error('This file holds no Gaussian splats')
  const report = throttle(onProgress)
  const inflates = probe.format === 'spz'
  const source = await openSplatSource(file, probe.format, { onInflate: f => report(0.1 * f, 'Decompressing') })
  const start = inflates ? 0.1 : 0
  const degree = Math.min(source.shDegree, MAX_SH_DEGREE)
  const S = shCoefficients(degree) * 3
  const T = shTexels(degree) * 4
  const frame = new ScanFrame(decision.up, decision.units)
  frame.centreOn(probe.bounds, decision.centre)
  const share = decision.maxPoints !== null && probe.count > 0 ? Math.min(1, decision.maxPoints / probe.count) : 1
  const minOpacity = decision.minOpacity
  const keeps = (at: number, opacity: number) => opacity >= minOpacity && (share >= 1 || hashUnit(at) < share)

  try {
    // Pass A: what is kept, and the harmonic ranges.
    const lows = [Infinity, Infinity, Infinity, Infinity], highs = [-Infinity, -Infinity, -Infinity, -Infinity]
    const bandOfSlot = Array.from({ length: S }, (_, s) => bandOf(Math.floor(s / 3) + 1))
    let n = 0
    let index = 0
    await source.stream(batch => {
      for (let i = 0; i < batch.count; i++) {
        const at = index++
        if (!keeps(at, batch.opacity[i]) || !finitePosition(batch.positions, i)) continue
        n++
        for (let s = 0; s < S; s++) {
          const v = batch.sh[i * S + s], band = bandOfSlot[s]
          if (v < lows[band]) lows[band] = v
          if (v > highs[band]) highs[band] = v
        }
      }
    }, f => report(start + (0.45 - start) * f, 'Reading splats'))
    const shRanges: [number, number][] = []
    for (let band = 1; band <= degree; band++) {
      let lo = lows[band], hi = highs[band]
      if (!(lo <= hi)) { lo = 0; hi = 0 }
      if (hi - lo < MIN_SPAN) { const mid = (lo + hi) / 2; lo = mid - MIN_SPAN / 2; hi = mid + MIN_SPAN / 2 }
      shRanges.push([lo, hi])
    }

    // Pass B: the kept splats into flat arrays, in file order.
    const centres = new Float32Array(n * 4)
    const covariance = new Uint16Array(n * 8)
    const colour = new Uint8Array(n * 4)
    const harmonics = new Uint8Array(n * T)
    const bounds = emptyBounds()
    const local = new Float64Array(3)
    const units2 = frame.scale * frame.scale
    const m = frame.matrix
    const scaleOf = shRanges.map(([lo, hi]) => 255 / (hi - lo))
    let j = 0
    index = 0
    await source.stream(batch => {
      for (let i = 0; i < batch.count; i++) {
        const at = index++
        if (!keeps(at, batch.opacity[i]) || !finitePosition(batch.positions, i)) continue
        if (j >= n) return
        const p = batch.positions
        frame.apply(p[i * 3], p[i * 3 + 1], p[i * 3 + 2], local)
        for (let a = 0; a < 3; a++) {
          const v = local[a]
          if (v < bounds.min[a]) bounds.min[a] = v
          if (v > bounds.max[a]) bounds.max[a] = v
          centres[j * 4 + a] = v
        }
        const opacity = batch.opacity[i]
        centres[j * 4 + 3] = opacity
        const sc = batch.scales, r = batch.rotations
        const inFile = covarianceOf(sc[i * 3], sc[i * 3 + 1], sc[i * 3 + 2], r[i * 4], r[i * 4 + 1], r[i * 4 + 2], r[i * 4 + 3])
        const c = transformCovariance(inFile, m)
        for (let e = 0; e < 6; e++) covariance[j * 8 + e] = toHalf(c[e] * units2)
        colour[j * 4] = byte(batch.color[i * 3] * 255)
        colour[j * 4 + 1] = byte(batch.color[i * 3 + 1] * 255)
        colour[j * 4 + 2] = byte(batch.color[i * 3 + 2] * 255)
        colour[j * 4 + 3] = byte(opacity * 255)
        for (let s = 0; s < S; s++) {
          const band = bandOfSlot[s] - 1
          harmonics[j * T + s] = byte((batch.sh[i * S + s] - shRanges[band][0]) * scaleOf[band])
        }
        j++
      }
    }, f => report(0.45 + 0.4 * f, 'Converting splats'))
    if (j !== n) throw new Error('The file changed while it was read')

    // Morton order of the quantized centres.
    report(0.87, 'Ordering splats')
    const b = finiteBounds(bounds)
    const codes = new Uint32Array(n)
    const q = [0, 0, 0]
    for (let k = 0; k < n; k++) {
      for (let a = 0; a < 3; a++) {
        const span = b.max[a] - b.min[a]
        q[a] = span > 0 ? Math.min(1023, Math.max(0, Math.floor(((centres[k * 4 + a] - b.min[a]) / span) * 1024))) : 0
      }
      codes[k] = mortonCode(q[0], q[1], q[2])
    }
    const order = sortByCode(codes)

    // The parts, in that order.
    const parts: Blob[] = [], lengths: number[] = [], partCounts: number[] = []
    for (let first = 0; first < n; first += SPLATS_PER_PART) {
      const count = Math.min(SPLATS_PER_PART, n - first)
      const layout = partLayout(count, degree)
      const bytes = new Uint8Array(layout.total)
      const pc = new Float32Array(bytes.buffer, layout.centres.o, count * 4)
      const pv = new Uint16Array(bytes.buffer, layout.covariance.o, count * 8)
      const pk = bytes.subarray(layout.colour.o, layout.colour.o + count * 4)
      const ph = bytes.subarray(layout.harmonics.o, layout.harmonics.o + count * T)
      for (let r = 0; r < count; r++) {
        const s = order[first + r]
        pc.set(centres.subarray(s * 4, s * 4 + 4), r * 4)
        pv.set(covariance.subarray(s * 8, s * 8 + 8), r * 8)
        pk.set(colour.subarray(s * 4, s * 4 + 4), r * 4)
        if (T) ph.set(harmonics.subarray(s * T, s * T + T), r * T)
      }
      parts.push(new Blob([bytes]))
      lengths.push(layout.total)
      partCounts.push(count)
      report(0.9 + 0.09 * ((first + count) / n), 'Writing')
    }

    const header: SplatsHeader = {
      version: SPLATS_VERSION,
      count: n,
      shDegree: degree,
      shRanges,
      shBasis: inverseConversion(decision.up),
      bounds: b,
      origin: [frame.origin[0], frame.origin[1], frame.origin[2]],
      partCounts,
    }
    const blob = new Blob([containerHead(SPLATS_MAGIC, header, lengths) as Uint8Array<ArrayBuffer>, ...parts])
    report(1, 'Built')
    return { blob, header }
  } finally {
    source.close()
  }
}

function finitePosition(p: Float64Array, i: number): boolean {
  return isFinite(p[i * 3]) && isFinite(p[i * 3 + 1]) && isFinite(p[i * 3 + 2])
}

/** The low 10 bits of `v` spread to every third bit. */
function spread(v: number): number {
  v &= 0x3ff
  v = (v | (v << 16)) & 0x030000ff
  v = (v | (v << 8)) & 0x0300f00f
  v = (v | (v << 4)) & 0x030c30c3
  v = (v | (v << 2)) & 0x09249249
  return v
}

/** The 30-bit Morton code of a cell (10 bits an axis, x lowest). */
export function mortonCode(x: number, y: number, z: number): number {
  return (spread(x) | (spread(y) << 1) | (spread(z) << 2)) >>> 0
}

/** The indices of `codes` in ascending order of code (stable: equal codes keep their order). Two 15-bit radix passes. */
export function sortByCode(codes: Uint32Array): Uint32Array {
  const n = codes.length
  let order = new Uint32Array(n)
  let spare = new Uint32Array(n)
  for (let i = 0; i < n; i++) order[i] = i
  for (const shift of [0, 15]) {
    const starts = new Uint32Array(32769)
    for (let i = 0; i < n; i++) starts[((codes[order[i]] >>> shift) & 0x7fff) + 1]++
    for (let k = 1; k <= 32768; k++) starts[k] += starts[k - 1]
    for (let i = 0; i < n; i++) {
      const k = (codes[order[i]] >>> shift) & 0x7fff
      spare[starts[k]++] = order[i]
    }
    const t = order; order = spare; spare = t
  }
  return order
}
