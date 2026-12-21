// A Gaussian splat asset built from a capture file: the parts of src/splats/container.ts, every splat converted to
// the engine's frame and laid out the way the GPU reads it.
//
//   Pass A streams the file once: which splats are kept (opacity, a subsample), their bounds, and each harmonic
//   band's range (the bytes are quantized against it).
//   Pass B streams it again into flat arrays: centres, covariances (turned into the engine frame and scaled to
//   metres, as half floats), colours, quantized harmonics.
//   The splats are then put in Morton order of their centres, and the tree of detail levels built over that order:
//   leaves of at most SPLAT_LEAF splats (a run of the order: a compact region), each node above them its children
//   merged (splatMerge.ts). A node is a part, written to a Blob of its own.
//
// The harmonics stay in the file's frame: the header's shBasis takes a local direction back into it.

import { MAX_SH_DEGREE, SPLATS_MAGIC, SPLATS_VERSION, SPLAT_LEAF, SPLAT_MERGE_GRID, covarianceOf, fromHalf, partLayout,
  shCoefficients, shTexels, toHalf, transformCovariance, type SplatsHeader } from 'cleo/splats/container'
import { bandOf } from 'cleo/splats/sh'
import { ScanFrame, emptyBounds, finiteBounds, hashUnit, inverseConversion } from './frames'
import { openSplatSource } from './sources'
import { byte } from './batches'
import { containerHead, throttle, type BuiltScan } from './octreeBuild'
import type { ScanBuildOptions, ScanProbe, ScanProgress } from './types'
import { drawnCovariance, emptyRep, mergeSplats, repBounds, splatArea, type SplatRep } from './splatMerge'

/** Levels of the Morton code: 10 bits an axis. */
const MORTON_DEPTH = 10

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

    // Morton order of the centres, quantized in the bounds' cube: the tree's octants are then runs of the order.
    report(0.87, 'Ordering splats')
    const b = finiteBounds(bounds)
    const side = Math.max(b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2], 1e-6)
    const codes = new Uint32Array(n)
    const q = [0, 0, 0]
    for (let k = 0; k < n; k++) {
      for (let a = 0; a < 3; a++) {
        q[a] = Math.min(1023, Math.max(0, Math.floor(((centres[k * 4 + a] - b.min[a]) / side) * 1024)))
      }
      codes[k] = mortonCode(q[0], q[1], q[2])
    }
    const order = sortByCode(codes)
    const sorted = new Uint32Array(n)
    for (let k = 0; k < n; k++) sorted[k] = codes[order[k]]

    // The tree: leaves of at most SPLAT_LEAF splats, the capture's own; every node above them its children merged.
    const parts: Blob[] = [], lengths: number[] = [], partCounts: number[] = []
    const parent: number[] = [], cells: number[] = [], nodeBounds: number[] = []
    const ranges = shRanges.map(([lo, hi]) => [lo, hi - lo])
    const shCount = S
    let written = 0
    const dequant = (j: number, s: number) => {
      const r = ranges[bandOfSlot[s] - 1]
      return (harmonics[j * T + s] / 255) * r[1] + r[0]
    }
    /** The capture's own splats `from`..`to` of the order, as numbers. */
    const leafRep = (from: number, to: number): SplatRep => {
      const rep = emptyRep(to - from, shCount)
      for (let r = 0; r < rep.n; r++) {
        const j = order[from + r]
        for (let a = 0; a < 3; a++) rep.pos[r * 3 + a] = centres[j * 4 + a]
        rep.opacity[r] = centres[j * 4 + 3]
        for (let e = 0; e < 6; e++) rep.cov[r * 6 + e] = fromHalf(covariance[j * 8 + e])
        rep.mass[r] = rep.opacity[r] * splatArea(rep.cov, r * 6)
        for (let a = 0; a < 3; a++) rep.colour[r * 3 + a] = colour[j * 4 + a] / 255
        for (let s = 0; s < shCount; s++) rep.sh[r * shCount + s] = dequant(j, s)
      }
      return rep
    }
    /** A leaf's part: the capture's own bytes, as pass B wrote them. */
    const leafPart = (from: number, to: number): Uint8Array => {
      const count = to - from
      const layout = partLayout(count, degree)
      const bytes = new Uint8Array(layout.total)
      const pc = new Float32Array(bytes.buffer, layout.centres.o, count * 4)
      const pv = new Uint16Array(bytes.buffer, layout.covariance.o, count * 8)
      const pk = bytes.subarray(layout.colour.o, layout.colour.o + count * 4)
      const ph = bytes.subarray(layout.harmonics.o, layout.harmonics.o + count * T)
      for (let r = 0; r < count; r++) {
        const s = order[from + r]
        pc.set(centres.subarray(s * 4, s * 4 + 4), r * 4)
        pv.set(covariance.subarray(s * 8, s * 8 + 8), r * 8)
        pk.set(colour.subarray(s * 4, s * 4 + 4), r * 4)
        if (T) ph.set(harmonics.subarray(s * T, s * T + T), r * T)
      }
      return bytes
    }
    /** A merged node's part, its splats quantized as the capture's are. */
    const repPart = (rep: SplatRep): Uint8Array => {
      const count = rep.n
      const layout = partLayout(count, degree)
      const bytes = new Uint8Array(layout.total)
      const pc = new Float32Array(bytes.buffer, layout.centres.o, count * 4)
      const pv = new Uint16Array(bytes.buffer, layout.covariance.o, count * 8)
      const pk = bytes.subarray(layout.colour.o, layout.colour.o + count * 4)
      const ph = bytes.subarray(layout.harmonics.o, layout.harmonics.o + count * T)
      const drawn: number[] = []
      for (let r = 0; r < count; r++) {
        for (let a = 0; a < 3; a++) pc[r * 4 + a] = rep.pos[r * 3 + a]
        pc[r * 4 + 3] = rep.opacity[r]
        drawnCovariance(rep, r, drawn)
        for (let e = 0; e < 6; e++) pv[r * 8 + e] = toHalf(drawn[e])
        for (let a = 0; a < 3; a++) pk[r * 4 + a] = byte(rep.colour[r * 3 + a] * 255)
        pk[r * 4 + 3] = byte(rep.opacity[r] * 255)
        for (let s = 0; s < shCount; s++) {
          const band = bandOfSlot[s] - 1
          ph[r * T + s] = byte((rep.sh[r * shCount + s] - shRanges[band][0]) * scaleOf[band])
        }
      }
      return bytes
    }
    const build = (from: number, to: number, depth: number, min: number[], size: number, up: number): SplatRep => {
      const index = parent.length
      parent.push(up); cells.push(0); nodeBounds.push(0, 0, 0, 0, 0, 0)
      parts.push(new Blob([])); lengths.push(0); partCounts.push(0)
      let rep: SplatRep
      let bytes: Uint8Array
      if (to - from <= SPLAT_LEAF || depth >= MORTON_DEPTH) {
        rep = leafRep(from, to)
        bytes = leafPart(from, to)
        written += to - from
        report(0.88 + 0.11 * (written / Math.max(1, n)), 'Building detail levels')
      } else {
        // The children: runs of the order sharing the next three bits of the code.
        const shift = 3 * (MORTON_DEPTH - 1 - depth)
        const half = size / 2
        const children: SplatRep[] = []
        let at = from
        while (at < to) {
          const octant = (sorted[at] >>> shift) & 7
          let end = at
          while (end < to && ((sorted[end] >>> shift) & 7) === octant) end++
          const childMin = [min[0] + (octant & 1 ? half : 0), min[1] + (octant & 2 ? half : 0), min[2] + (octant & 4 ? half : 0)]
          children.push(build(at, end, depth + 1, childMin, half, index))
          at = end
        }
        rep = mergeSplats(children, min, size, SPLAT_MERGE_GRID, shCount)
        bytes = repPart(rep)
        cells[index] = size / SPLAT_MERGE_GRID
      }
      const bb = repBounds(rep)
      for (let k = 0; k < 6; k++) nodeBounds[index * 6 + k] = bb[k]
      parts[index] = new Blob([bytes as Uint8Array<ArrayBuffer>])
      lengths[index] = bytes.byteLength
      partCounts[index] = rep.n
      return rep
    }
    if (n > 0) build(0, n, 0, [b.min[0], b.min[1], b.min[2]], side, -1)

    const header: SplatsHeader = {
      version: SPLATS_VERSION,
      count: n,
      shDegree: degree,
      shRanges,
      shBasis: inverseConversion(decision.up),
      bounds: b,
      origin: [frame.origin[0], frame.origin[1], frame.origin[2]],
      partCounts,
      nodes: { parent, cell: cells, bounds: nodeBounds },
      ...(source.antialiased ? { antialiased: true } : {}),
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
