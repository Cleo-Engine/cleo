import { describe, it, expect } from 'vitest'
import { blobRangeReader, openContainer } from 'cleo/core/assets/payloadContainer'
import { SPLATS_MAGIC, SPLAT_LEAF, covarianceOf, fromHalf, partLayout, shCoefficients, shTexels, splatTree, transformCovariance,
  type SplatsHeader } from 'cleo/splats/container'
import { bandOf, evaluateSh } from 'cleo/splats/sh'
import { probeScan } from '../src/utils/scans/probe'
import { buildSplats, mortonCode, sortByCode } from '../src/utils/scans/splatEncode'
import { conversionMatrix, hashUnit, unitScale } from '../src/utils/scans/frames'
import type { ScanBuildOptions, ScanUp } from '../src/utils/scans/types'
import { MERGED_SPREAD, drawnCovariance, emptyRep, eigenvalues, mergeSplats, splatArea } from '../src/utils/scans/splatMerge'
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

/** The splats of every leaf of the tree (the capture's own; `all` adds the merged ones above them). */
async function readParts(blob: Blob, all = false): Promise<{ header: SplatsHeader & { parts: { o: number[]; l: number[] } }; splats: Splat[]; byNode: Splat[][] }> {
  const read = blobRangeReader(blob)
  const { header, partsStart } = await openContainer<SplatsHeader>(SPLATS_MAGIC, read)
  const T = shTexels(header.shDegree) * 4
  const splats: Splat[] = []
  const byNode: Splat[][] = []
  for (let p = 0; p < header.partCounts.length; p++) {
    byNode.push([])
    if (!all && header.nodes.cell[p] > 0) continue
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
      byNode[p].push(splats[splats.length - 1])
    }
  }
  return { header, splats, byNode }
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
      // Bounds hold every centre; Morton codes (in the bounds' cube) never decrease along the leaves.
      const { min, max } = header.bounds
      const side = Math.max(max[0] - min[0], max[1] - min[1], max[2] - min[2])
      let last = -1
      for (const s of splats) {
        const q = s.centre.map((v, a) => Math.min(1023, Math.max(0, Math.floor(((v - min[a]) / side) * 1024))))
        const code = mortonCode(q[0], q[1], q[2])
        if (code < last) fail(`Morton code ${code} after ${last}`)
        last = code
        for (let a = 0; a < 3; a++) if (s.centre[a] < min[a] - 1e-5 || s.centre[a] > max[a] + 1e-5) fail(`a centre outside the bounds: ${s.centre}`)
      }
      expect(failures).toEqual([])
    }, 60_000)
  }

  it('reads a PLY that stores opacity as it is (opacity_linear), and one made to be drawn antialiased', async () => {
    const originals = testSplats(500, 1, 21)
    const file = blobOf(splatPly(originals, 1, 'binary_little_endian', { linearOpacity: true, comments: ['SplatRenderMode: mip'] }))
    const probe = await probeScan(file)
    expect(probe).toMatchObject({ kind: 'splats', canBeSplats: true, count: 500 })
    const built = await buildSplats(file, probe, { kind: 'splats', up: 'y', units: 'm', centre: false, maxPoints: null, minOpacity: 0 })
    expect(built.header.antialiased).toBe(true)
    const { splats } = await readParts(built.blob)
    const want = [...originals.map(o => o.opacity)].sort((x, y) => x - y)
    const got = splats.map(s => s.opacity).sort((x, y) => x - y)
    got.forEach((v, i) => expect(Math.abs(v - want[i])).toBeLessThan(1e-6))
    // A file that says nothing of its render mode draws the usual way.
    const plain = blobOf(splatPly(originals, 1))
    const usual = await buildSplats(plain, await probeScan(plain), { kind: 'splats', up: 'y', units: 'm', centre: false, maxPoints: null, minOpacity: 0 })
    expect(usual.header.antialiased).toBeUndefined()
  })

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

  it('builds a tree: the capture in leaves of at most SPLAT_LEAF, each node above them its children merged', async () => {
    const originals = testSplats(3 * SPLAT_LEAF + 1234, 1, 9)
    const file = blobOf(splatPly(originals, 1))
    const built = await buildSplats(file, await probeScan(file), { kind: 'splats', up: 'y', units: 'm', centre: true, maxPoints: null, minOpacity: 0 })
    const { header, byNode } = await readParts(built.blob, true)
    const tree = splatTree(header)
    expect(tree.roots).toEqual([0])
    expect(header.nodes.parent.every((p, i) => p < i)).toBe(true)
    const leaves = header.partCounts.map((_, i) => i).filter(i => tree.children[i].length === 0)
    expect(leaves.length).toBeGreaterThanOrEqual(4)
    // The leaves hold every splat of the capture once, and only they.
    expect(leaves.every(i => header.nodes.cell[i] === 0 && header.partCounts[i] <= SPLAT_LEAF)).toBe(true)
    expect(leaves.reduce((sum, i) => sum + header.partCounts[i], 0)).toBe(originals.length)
    expect(header.count).toBe(originals.length)
    // A node above stands for its subtree with fewer splats, cells finer the deeper it is.
    const subtree = (i: number): number => tree.children[i].length ? tree.children[i].reduce((a, k) => a + subtree(k), 0) : header.partCounts[i]
    for (let i = 0; i < header.partCounts.length; i++) {
      if (tree.children[i].length === 0) continue
      expect(header.nodes.cell[i]).toBeGreaterThan(0)
      expect(header.partCounts[i]).toBeLessThan(subtree(i))
      for (const k of tree.children[i]) if (header.nodes.cell[k] > 0) expect(header.nodes.cell[k]).toBeCloseTo(header.nodes.cell[i] / 2, 9)
    }
    // Every node's bounds hold its splats.
    for (let i = 0; i < byNode.length; i++) {
      const b = header.nodes.bounds.slice(i * 6, i * 6 + 6)
      for (const s of byNode[i]) for (let a = 0; a < 3; a++) {
        expect(s.centre[a]).toBeGreaterThanOrEqual(b[a] - 1e-4)
        expect(s.centre[a]).toBeLessThanOrEqual(b[3 + a] + 1e-4)
      }
    }
  }, 120_000)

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

describe('merging splats into a coarser level', () => {
  /** A capture of `n` splats: position, opacity, isotropic spread, colour. */
  function rep(splats: { p: number[]; a: number; s: number; c?: number[] }[]) {
    const r = emptyRep(splats.length, 3)
    splats.forEach((x, i) => {
      r.pos.set(x.p, i * 3)
      r.opacity[i] = x.a
      r.cov.set([x.s * x.s, 0, 0, x.s * x.s, 0, x.s * x.s], i * 6)
      r.mass[i] = x.a * splatArea(r.cov, i * 6)
      r.colour.set(x.c ?? [0.5, 0.5, 0.5], i * 3)
      r.sh.set([0.1 * i, 0, 0], i * 3)
    })
    return r
  }

  it('finds the spreads of a turned ellipsoid', () => {
    const c = covarianceOf(3, 2, 1, Math.cos(0.4), 0.3 * Math.sin(0.4), 0.5 * Math.sin(0.4), Math.sqrt(1 - 0.34) * Math.sin(0.4))
    const [l1, l2, l3] = eigenvalues(c)
    expect(l1).toBeCloseTo(9, 6); expect(l2).toBeCloseTo(4, 6); expect(l3).toBeCloseTo(1, 6)
    expect(splatArea(c)).toBeCloseTo(Math.PI * 6, 6)
  })

  it('merges one cell\'s splats into one that covers as much, drawn wider and as much fainter', () => {
    const one = mergeSplats([rep([{ p: [0.1, 0.1, 0.1], a: 0.6, s: 0.01 }])], [0, 0, 0], 1, 4, 3)
    expect(one.n).toBe(1)
    expect(Array.from(one.pos.subarray(0, 3))).toEqual([0.1, 0.1, 0.1].map(v => Math.fround(v)))
    expect(one.merged[0]).toBe(1)
    expect(one.mass[0]).toBeCloseTo(0.6 * Math.PI * 1e-4, 9)
    // Drawn MERGED_SPREAD wider: its area that squared, its opacity that much less.
    expect(drawnCovariance(one, 0)[0]).toBeCloseTo(one.cov[0] * MERGED_SPREAD ** 2, 9)
    expect(one.opacity[0]).toBeCloseTo(0.6 / MERGED_SPREAD ** 2, 3)
    // Two alike on one spot: twice the mass, twice as opaque (up to fully).
    const two = mergeSplats([rep([{ p: [0.1, 0.1, 0.1], a: 0.6, s: 0.01 }]), rep([{ p: [0.1, 0.1, 0.1], a: 0.6, s: 0.01 }])], [0, 0, 0], 1, 4, 3)
    expect(two.n).toBe(1)
    expect(two.opacity[0]).toBeCloseTo(1.2 / MERGED_SPREAD ** 2, 3)
  })

  it('covers a surface tiled with splats about as fully at every level as the splats themselves do', () => {
    // A flat metre square of splats 6 mm across, 1 cm apart, opacity 0.95; seen from above.
    let seed = 1
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647
    let level = rep(Array.from({ length: 9000 }, () => ({ p: [rnd(), 0, rnd()], a: 0.95, s: 0.006 })))
    for (let k = 0; k < 9000; k++) { level.cov[k * 6 + 3] = 2.3e-7; level.mass[k] = 0.95 * splatArea(level.cov, k * 6) }
    const coverage = (r: typeof level) => {
      let sum = 0
      for (let gx = 0; gx < 20; gx++) for (let gz = 0; gz < 20; gz++) {
        const x = 0.25 + 0.5 * gx / 20, z = 0.25 + 0.5 * gz / 20
        let through = 1
        for (let i = 0; i < r.n; i++) {
          const dx = x - r.pos[i * 3], dz = z - r.pos[i * 3 + 2]
          if (Math.abs(dx) > 0.3 || Math.abs(dz) > 0.3) continue
          const c = drawnCovariance(r, i)
          const q = (c[5] * dx * dx - 2 * c[2] * dx * dz + c[0] * dz * dz) / (c[0] * c[5] - c[2] * c[2])
          through *= 1 - Math.min(0.99, r.opacity[i] * Math.exp(-0.5 * q))
        }
        sum += 1 - through
      }
      return sum / 400
    }
    const own = coverage(level)
    for (const size of [1, 2, 4]) {
      level = mergeSplats([level], [0, -size / 2, 0], size, 32, 3)
      expect(Math.abs(coverage(level) - own)).toBeLessThan(0.12)
    }
  }, 60_000)

  it('spreads a merged splat over where its splats were, and weighs colour by what each stops', () => {
    const m = mergeSplats([rep([
      { p: [0.05, 0.1, 0.1], a: 0.9, s: 0.001, c: [1, 0, 0] },
      { p: [0.15, 0.1, 0.1], a: 0.1, s: 0.001, c: [0, 0, 1] },
    ])], [0, 0, 0], 1, 4, 3)
    expect(m.n).toBe(1)
    // The x spread holds the two centres' distance (the faint one a ninth of the weight); y and z stay as thin as the splats.
    expect(Math.sqrt(m.cov[0])).toBeGreaterThan(0.025)
    expect(Math.sqrt(m.cov[3])).toBeLessThan(0.002)
    // The opaque red one weighs far more than the faint blue one, and pulls the centre toward it.
    expect(m.colour[0]).toBeGreaterThan(0.9)
    expect(m.pos[0]).toBeLessThan(0.07)
  })

  it('keeps apart what lies in different cells, keeps a splat larger than a cell as it is, and drops what stops nothing', () => {
    const m = mergeSplats([rep([
      { p: [0.1, 0.1, 0.1], a: 0.5, s: 0.01 },
      { p: [0.9, 0.9, 0.9], a: 0.5, s: 0.01 },
      { p: [0.5, 0.5, 0.5], a: 0.5, s: 0.4 },
      { p: [0.6, 0.1, 0.1], a: 0, s: 0.01 },
    ])], [0, 0, 0], 1, 4, 3)
    expect(m.n).toBe(3)
    // The large one, untouched (its spread was 0.4, wider than a quarter-metre cell).
    const large = Array.from({ length: m.n }, (_, i) => i).find(i => m.cov[i * 6] > 0.1)!
    expect(m.cov[large * 6]).toBeCloseTo(0.16, 6)
    expect(m.opacity[large]).toBeCloseTo(0.5, 6)
  })
})
