import { describe, it, expect } from 'vitest'
import { blobRangeReader, openContainer } from 'cleo/core/assets/payloadContainer'
import { SPLATS_MAGIC, SPLATS_PER_PART, covarianceOf, fromHalf, partLayout, shCoefficients, shTexels, transformCovariance,
  type SplatsHeader } from 'cleo/splats/container'
import { bandOf, evaluateSh } from 'cleo/splats/sh'
import { probeScan } from '../src/utils/scans/probe'
import { buildSplats, mortonCode, sortByCode } from '../src/utils/scans/splatEncode'
import { conversionMatrix, hashUnit, unitScale } from '../src/utils/scans/frames'
import type { ScanBuildOptions, ScanUp } from '../src/utils/scans/types'
import { blobOf, splatPly, testSplats, type TestSplat } from './support/scanFixtures'

// The splat encoder: a capture written as a splat PLY, built, and read back part by part through the engine's
// container and part layout. Centres where the conversion puts them, covariances as the engine's own covarianceOf
// would make them (within half precision), harmonics within a quantization step of their band, the splats in Morton
// order, and a basis that evaluates the harmonics the same from either frame.

interface Splat {
  centre: number[]
  opacity: number
  covariance: number[]
  colour: number[]
  harmonics: Uint8Array
}

async function readParts(blob: Blob): Promise<{ header: SplatsHeader & { parts: { o: number[]; l: number[] } }; splats: Splat[] }> {
  const read = blobRangeReader(blob)
  const { header, partsStart } = await openContainer<SplatsHeader>(SPLATS_MAGIC, read)
  const T = shTexels(header.shDegree) * 4
  const splats: Splat[] = []
  for (let p = 0; p < header.partCounts.length; p++) {
    const n = header.partCounts[p]
    const layout = partLayout(n, header.shDegree)
    expect(header.parts.l[p]).toBe(layout.total)
    const bytes = new Uint8Array(await read(partsStart + header.parts.o[p], header.parts.l[p]))
    const centres = new Float32Array(bytes.buffer, bytes.byteOffset + layout.centres.o, n * 4)
    const cov = new Uint16Array(bytes.buffer, bytes.byteOffset + layout.covariance.o, n * 8)
    for (let i = 0; i < n; i++) {
      splats.push({
        centre: Array.from(centres.subarray(i * 4, i * 4 + 3)),
        opacity: centres[i * 4 + 3],
        covariance: Array.from(cov.subarray(i * 8, i * 8 + 8), fromHalf),
        colour: Array.from(bytes.subarray(layout.colour.o + i * 4, layout.colour.o + i * 4 + 4)),
        harmonics: bytes.slice(layout.harmonics.o + i * T, layout.harmonics.o + (i + 1) * T),
      })
    }
  }
  return { header, splats }
}

/** Where a splat's centre lands, local metres. */
function placed(s: TestSplat, up: ScanUp, units: ScanBuildOptions['units'], origin: number[]): number[] {
  const m = conversionMatrix(up), k = unitScale(units)
  const [x, y, z] = s.position
  return [0, 1, 2].map(a => (m[a] * x + m[3 + a] * y + m[6 + a] * z) * k - origin[a])
}

/**
 * Match read-back splats to the originals by their nearest centres (the encoder reorders them), each used once.
 * Problems are gathered in `fail` rather than asserted one by one (thousands of asserts are most of a test's time).
 */
function match(splats: Splat[], originals: TestSplat[], decision: ScanBuildOptions, origin: number[], fail: (m: string) => void): Map<Splat, TestSplat> {
  const centres = originals.map(s => placed(s, decision.up, decision.units, origin))
  const used = new Set<number>()
  const out = new Map<Splat, TestSplat>()
  for (const s of splats) {
    let best = -1, bestD = Infinity
    centres.forEach((c, i) => {
      const d = (c[0] - s.centre[0]) ** 2 + (c[1] - s.centre[1]) ** 2 + (c[2] - s.centre[2]) ** 2
      if (d < bestD) { bestD = d; best = i }
    })
    if (Math.sqrt(bestD) >= 1e-4) fail(`no original near the splat at ${s.centre}`)
    if (used.has(best)) fail(`two splats match original ${best}`)
    used.add(best)
    out.set(s, originals[best])
  }
  return out
}

const UPS: ScanUp[] = ['z', 'y', '-y']

describe('the splat encoder', () => {
  for (const degree of [0, 1, 2, 3]) {
    it(`encodes degree ${degree}: centres, covariance, colour, harmonics within a step, in Morton order`, async () => {
      const originals = testSplats(3000, degree, 40 + degree)
      const file = blobOf(splatPly(originals, degree))
      const probe = await probeScan(file)
      expect(probe).toMatchObject({ kind: 'splats', canBeSplats: true, shDegree: degree, count: 3000 })
      const decision: ScanBuildOptions = { kind: 'splats', up: '-y', units: 'ft', centre: true, maxPoints: null, minOpacity: 0 }
      const built = await buildSplats(file, probe, decision)
      const { header, splats } = await readParts(built.blob)
      expect(header.count).toBe(3000)
      expect(header.shDegree).toBe(degree)
      expect(header.shRanges.length).toBe(degree)
      expect(header.partCounts.reduce((a, b) => a + b, 0)).toBe(3000)
      const failures: string[] = []
      const fail = (m: string) => { if (failures.length < 20) failures.push(m) }
      const pairs = match(splats, originals, decision, header.origin, fail)
      const units2 = unitScale('ft') ** 2
      const K = shCoefficients(degree)
      for (const [s, o] of pairs) {
        if (Math.abs(s.opacity - o.opacity) > 1e-5) fail(`opacity ${s.opacity}, not ${o.opacity}`)
        // The covariance the engine makes in the file frame, turned upright and scaled to metres, within half precision.
        const want = transformCovariance(covarianceOf(...o.scale, ...o.rotation), conversionMatrix('-y')).map(v => v * units2)
        want.forEach((v, e) => { if (Math.abs(s.covariance[e] - v) > Math.abs(v) * 2 ** -10 + 6e-8) fail(`covariance ${e}: ${s.covariance[e]}, not ${v}`) })
        if (s.covariance[6] !== 0 || s.covariance[7] !== 0) fail('the covariance padding is not zero')
        // Within one step: the file keeps the colour as a single-precision coefficient, so a byte can round either way.
        o.color.forEach((c, a) => { if (Math.abs(s.colour[a] - Math.min(1, Math.max(0, c)) * 255) > 1) fail(`colour ${s.colour[a]}, not ${c * 255}`) })
        if (Math.abs(s.colour[3] - o.opacity * 255) > 1) fail(`opacity byte ${s.colour[3]}`)
        for (let k = 0; k < K; k++) for (let c = 0; c < 3; c++) {
          const [lo, hi] = header.shRanges[bandOf(k + 1) - 1]
          const back = lo + (s.harmonics[k * 3 + c] / 255) * (hi - lo)
          if (Math.abs(back - o.sh[k * 3 + c]) > (hi - lo) / 255 / 2 + 1e-6) fail(`harmonic ${k} channel ${c}: ${back}, not ${o.sh[k * 3 + c]}`)
        }
        for (let b = K * 3; b < s.harmonics.length; b++) if (s.harmonics[b] !== 0) fail('the harmonics padding is not zero')
      }
      // Bounds hold every centre; Morton codes never decrease along the parts.
      const { min, max } = header.bounds
      let last = -1
      for (const s of splats) {
        const q = s.centre.map((v, a) => (max[a] > min[a] ? Math.min(1023, Math.max(0, Math.floor(((v - min[a]) / (max[a] - min[a])) * 1024))) : 0))
        const code = mortonCode(q[0], q[1], q[2])
        if (code < last) fail(`Morton code ${code} after ${last}`)
        last = code
        for (let a = 0; a < 3; a++) if (s.centre[a] < min[a] - 1e-5 || s.centre[a] > max[a] + 1e-5) fail(`a centre outside the bounds: ${s.centre}`)
      }
      expect(failures).toEqual([])
    }, 60_000)
  }

  it('drops splats under the opacity floor and keeps a deterministic subsample', async () => {
    const originals = testSplats(4000, 1, 5)
    const file = blobOf(splatPly(originals, 1))
    const probe = await probeScan(file)
    const opaque = await buildSplats(file, probe, { kind: 'splats', up: 'y', units: 'm', centre: false, maxPoints: null, minOpacity: 0.5 })
    expect(opaque.header.count).toBe(originals.filter(s => s.opacity >= 0.5 - 1e-6).length)
    expect(opaque.header.origin).toEqual([0, 0, 0])
    const share = 1000 / 4000
    const some = await buildSplats(file, probe, { kind: 'splats', up: 'y', units: 'm', centre: false, maxPoints: 1000, minOpacity: 0 })
    expect(some.header.count).toBe(originals.filter((_, i) => hashUnit(i) < share).length)
  })

  it('writes full parts of SPLATS_PER_PART and a short last one', async () => {
    const originals = testSplats(SPLATS_PER_PART + 1234, 0, 9)
    const file = blobOf(splatPly(originals, 0))
    const built = await buildSplats(file, await probeScan(file), { kind: 'splats', up: 'y', units: 'm', centre: true, maxPoints: null, minOpacity: 0 })
    expect(built.header.partCounts).toEqual([SPLATS_PER_PART, 1234])
    const { splats } = await readParts(built.blob)
    expect(splats.length).toBe(SPLATS_PER_PART + 1234)
  }, 60_000)

  for (const up of UPS) {
    it(`gives a basis that evaluates the harmonics alike from the local frame and the file's (up ${up})`, async () => {
      const originals = testSplats(50, 3, 77)
      const file = blobOf(splatPly(originals, 3))
      const built = await buildSplats(file, await probeScan(file), { kind: 'splats', up, units: 'm', centre: true, maxPoints: null, minOpacity: 0 })
      const basis = built.header.shBasis
      const m = conversionMatrix(up)
      const dirFile = [0.48, -0.6, 0.64]
      // The same direction in the local (engine) frame.
      const dirLocal = [0, 1, 2].map(a => m[a] * dirFile[0] + m[3 + a] * dirFile[1] + m[6 + a] * dirFile[2])
      const back = [0, 1, 2].map(a => basis[a] * dirLocal[0] + basis[3 + a] * dirLocal[1] + basis[6 + a] * dirLocal[2])
      back.forEach((v, a) => expect(v).toBeCloseTo(dirFile[a], 12))
      const s = originals[0]
      for (let c = 0; c < 3; c++) {
        const coeffs = Array.from({ length: 15 }, (_, k) => s.sh[k * 3 + c])
        expect(evaluateSh(s.color[c], coeffs, back, 3)).toBeCloseTo(evaluateSh(s.color[c], coeffs, dirFile, 3), 12)
      }
    })
  }

  it('sorts by code stably', () => {
    const codes = new Uint32Array([5, 3, 70000, 3, 0, 1 << 29, 5])
    expect(Array.from(sortByCode(codes))).toEqual([4, 1, 3, 0, 6, 2, 5])
    expect(mortonCode(1, 0, 0)).toBe(1)
    expect(mortonCode(0, 1, 0)).toBe(2)
    expect(mortonCode(0, 0, 1)).toBe(4)
    expect(mortonCode(1023, 1023, 1023)).toBe(2 ** 30 - 1)
  })
})
