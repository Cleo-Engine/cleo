import { describe, it, expect } from 'vitest'
import { blobRangeReader, openContainer } from 'cleo/core/assets/payloadContainer'
import { POINT_CLOUD_MAGIC, POINT_STRIDE, buildOctree, readPoint, type OctreeNode, type PointCloudHeader } from 'cleo/pointClouds/container'
import { probeScan } from '../src/utils/scans/probe'
import { buildPointCloud, type OctreeLimits } from '../src/utils/scans/octreeBuild'
import { conversionMatrix, hashUnit, unitScale } from '../src/utils/scans/frames'
import type { ScanBuildOptions, ScanProbe } from '../src/utils/scans/types'
import { blobOf, idCloudPly } from './support/scanFixtures'

// The point cloud builder against a synthetic survey of a few hundred thousand points, each carrying its index in its
// colour so it can be found again: built in memory, and out of core with limits small enough that the streaming
// step, the spill buckets and the bucket re-split all run. Read back through the engine's own container and octree
// readers, every kept point must be there exactly once, inside its node's cube, where the conversion puts it.

/** A surveyed site, Z up, far from its datum: rolling ground, a building's walls and roof, and one dense, duplicated pile. */
function survey(n: number): Float64Array {
  let s = 12345
  const rand = () => { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296 }
  const p = new Float64Array(n * 3)
  const ox = 612000, oy = 4180000, oz = 250
  for (let i = 0; i < n; i++) {
    const kind = i % 10
    let x: number, y: number, z: number
    if (kind < 6) {
      x = rand() * 400; y = rand() * 300
      z = 8 * Math.sin(x / 40) * Math.cos(y / 55)
    } else if (kind < 8) {
      // Walls of a 40 x 30 x 20 building.
      const t = rand() * 140, h = rand() * 20
      x = 150 + (t < 40 ? t : t < 70 ? 40 : t < 110 ? 110 - t : 0)
      y = 120 + (t < 40 ? 0 : t < 70 ? t - 40 : t < 110 ? 30 : 140 - t)
      z = h
    } else if (kind < 9) {
      x = 150 + rand() * 40; y = 120 + rand() * 30; z = 20
    } else {
      // A dense pile in a metre's cube, with exact duplicates.
      const d = Math.floor(rand() * 2000)
      x = 300 + (d % 13) * 0.07; y = 50 + (d % 17) * 0.05; z = 1 + (d % 11) * 0.09
    }
    p[i * 3] = ox + x; p[i * 3 + 1] = oy + y; p[i * 3 + 2] = oz + z
  }
  return p
}

interface ReadBack {
  header: PointCloudHeader
  nodes: OctreeNode[]
  /** Each point's node index by its id (-1: not there). */
  nodeOf: Int32Array
  /** Each point's position as read back, by id. */
  positions: Float64Array
  intensity: Uint16Array
  classification: Uint8Array
}

async function readBack(blob: Blob, n: number, failures: string[]): Promise<ReadBack> {
  const read = blobRangeReader(blob)
  const { header, partsStart } = await openContainer<PointCloudHeader>(POINT_CLOUD_MAGIC, read)
  const nodes = buildOctree(header)
  expect(header.parts.o.length).toBe(nodes.length)
  const nodeOf = new Int32Array(n).fill(-1)
  const positions = new Float64Array(n * 3)
  const intensity = new Uint16Array(n)
  const classification = new Uint8Array(n)
  for (const node of nodes) {
    if (header.parts.l[node.index] !== node.count * POINT_STRIDE) failures.push(`node ${node.index}'s part is ${header.parts.l[node.index]} bytes for ${node.count} points`)
    const bytes = await read(partsStart + header.parts.o[node.index], header.parts.l[node.index])
    for (let j = 0; j < node.count; j++) {
      const p = readPoint(bytes, j, node.min, node.size)
      const id = p.color[0] + p.color[1] * 256 + p.color[2] * 65536
      if (id >= n || nodeOf[id] >= 0) { failures.push(`point ${id} appears twice (nodes ${nodeOf[id]} and ${node.index})`); continue }
      nodeOf[id] = node.index
      positions.set(p.position, id * 3)
      intensity[id] = p.intensity
      classification[id] = p.classification
    }
  }
  return { header, nodes, nodeOf, positions, intensity, classification }
}

/** Where the conversion puts every file point, in the asset's local metres. */
function placed(file: Float64Array, decision: ScanBuildOptions, origin: number[]): Float64Array {
  const m = conversionMatrix(decision.up), s = unitScale(decision.units)
  const out = new Float64Array(file.length)
  for (let i = 0; i < file.length; i += 3) {
    const x = file[i], y = file[i + 1], z = file[i + 2]
    for (let a = 0; a < 3; a++) out[i + a] = (m[a] * x + m[3 + a] * y + m[6 + a] * z) * s - origin[a]
  }
  return out
}

/**
 * The checks every build must pass; returns the read-back for more. Point by point they only gather failures (an
 * expect per point would be most of the test's time), asserted once at the end.
 */
async function check(file: Float64Array, probe: ScanProbe, decision: ScanBuildOptions, limits: Partial<OctreeLimits>, keep: (i: number) => boolean) {
  const n = file.length / 3
  const progress: number[] = []
  const failures: string[] = []
  const fail = (message: string) => { if (failures.length < 20) failures.push(message) }
  const built = await buildPointCloud(blobOf(idCloudPly(file)), probe, decision, f => progress.push(f), { limits })
  const back = await readBack(built.blob, n, failures)
  const { header, nodes, nodeOf } = back
  const { parts: _parts, ...stored } = header
  expect(stored).toEqual(built.header)

  // Every kept point exactly once (readBack reports a second sighting), and nothing else.
  let kept = 0
  for (let i = 0; i < n; i++) {
    if ((nodeOf[i] >= 0) !== keep(i)) fail(`point ${i} is ${nodeOf[i] >= 0 ? 'there but not kept' : 'kept but missing'}`)
    if (keep(i)) kept++
  }
  expect(header.count).toBe(kept)
  expect(header.nodes.count.reduce((a, b) => a + b, 0)).toBe(kept)
  expect(Object.values(header.classes).reduce((a, b) => a + b, 0)).toBe(kept)

  // Breadth-first: levels never go back up, a child comes after its parent, no node is empty.
  for (let k = 1; k < nodes.length; k++) {
    if (nodes[k].level < nodes[k - 1].level || nodes[k].parent >= k || nodes[k].count === 0) fail(`node ${k} is out of breadth-first order or empty`)
  }
  expect(header.spacing).toBeCloseTo(header.root.size / 128, 12)

  // Each point where the conversion puts it (within its node's quantization), and inside its node's cube.
  const want = placed(file, decision, header.origin)
  for (let i = 0; i < n; i++) {
    if (nodeOf[i] < 0) continue
    const node = nodes[nodeOf[i]]
    const tolerance = node.size / 65535 + 1e-4
    for (let a = 0; a < 3; a++) {
      const w = want[i * 3 + a]
      if (Math.abs(back.positions[i * 3 + a] - w) > tolerance) fail(`point ${i} axis ${a}: ${back.positions[i * 3 + a]}, not ${w}`)
      if (w < node.min[a] - 1e-4 || w > node.min[a] + node.size + 1e-4) fail(`point ${i} is outside node ${node.index}'s cube`)
    }
    if (back.intensity[i] !== (i & 0xffff) || back.classification[i] !== i % 7) fail(`point ${i}'s attributes changed`)
  }

  // A node with children took at most one point per grid cell; a node without is a leaf under the cap.
  const leafCap = limits.leaf ?? 50_000
  const byNode = new Map<number, number[]>()
  for (let i = 0; i < n; i++) if (nodeOf[i] >= 0) (byNode.get(nodeOf[i]) ?? byNode.set(nodeOf[i], []).get(nodeOf[i])!).push(i)
  for (const node of nodes) {
    const inner = node.children.some(c => c >= 0)
    if (!inner) { if (node.count > leafCap) fail(`leaf ${node.index} holds ${node.count} points`); continue }
    const cells = new Set<number>()
    for (const i of byNode.get(node.index) ?? []) {
      let key = 0
      for (let a = 0; a < 3; a++) key |= Math.min(127, Math.max(0, Math.floor(((want[i * 3 + a] - node.min[a]) / node.size) * 128))) << (7 * a)
      cells.add(key)
    }
    // Cells are recomputed in double precision here, so a point on a cell's edge may land in its neighbour.
    if (cells.size < node.count * 0.995) fail(`node ${node.index} holds ${node.count} points in ${cells.size} cells`)
  }
  expect(failures).toEqual([])
  expect(progress[progress.length - 1]).toBe(1)
  return { built, back }
}

const N = 300_000
const FILE = survey(N)
const SMALL: Partial<OctreeLimits> = { inMemory: 20_000, perBucket: 5_000, split: 30_000, leaf: 2_000, spillBytes: 64 << 10, spillBudget: 1 << 20 }

describe('the point cloud octree', () => {
  let probe: ScanProbe
  const probed = async () => (probe ??= await probeScan(blobOf(idCloudPly(FILE))))

  it('builds in memory: every point once, in its cube, centred and turned upright', async () => {
    const decision: ScanBuildOptions = { kind: 'pointCloud', up: 'z', units: 'm', centre: true, maxPoints: null, minOpacity: 0 }
    const p = await probed()
    expect(p.count).toBe(N)
    const { back } = await check(FILE, p, decision, {}, () => true)
    const h = back.header
    // Centred: the origin is the converted bounds' centre, far from zero; the local bounds sit around zero.
    expect(h.origin[0]).toBeCloseTo((p.bounds.min[0] + p.bounds.max[0]) / 2, 6)
    expect(h.origin[1]).toBeCloseTo((p.bounds.min[2] + p.bounds.max[2]) / 2, 6)
    expect(h.origin[2]).toBeCloseTo(-(p.bounds.min[1] + p.bounds.max[1]) / 2, 6)
    for (let a = 0; a < 3; a++) {
      expect(h.bounds.min[a]).toBeGreaterThanOrEqual(h.root.min[a] - 1e-9)
      expect(h.bounds.max[a]).toBeLessThanOrEqual(h.root.min[a] + h.root.size + 1e-9)
      expect(Math.abs(h.bounds.min[a] + h.bounds.max[a])).toBeLessThan(1e-6)
    }
    expect(h.root.size).toBeCloseTo(400 * 1.0001, 0)
    expect(h.attributes).toEqual({ color: true, intensity: true, classification: true })
    expect(h.classes).toEqual(Object.fromEntries([0, 1, 2, 3, 4, 5, 6].map(c => [String(c), Math.floor((N - 1 - c) / 7) + 1])))
  }, 120_000)

  it('builds out of core: streamed upper levels, spilled buckets and a re-split bucket give the same points', async () => {
    const decision: ScanBuildOptions = { kind: 'pointCloud', up: 'z', units: 'ft', centre: true, maxPoints: null, minOpacity: 0 }
    const { back } = await check(FILE, await probed(), decision, SMALL, () => true)
    // The dense pile went past the split limit, so the tree is deeper than one in-memory step would make it.
    expect(Math.max(...back.nodes.map(n => n.level))).toBeGreaterThanOrEqual(4)
    expect(back.header.root.size).toBeCloseTo(400 * 0.3048 * 1.0001, 0)
  }, 120_000)

  it('loses nothing when the spill budget overruns again and again, re-splits included', async () => {
    const decision: ScanBuildOptions = { kind: 'pointCloud', up: 'z', units: 'm', centre: false, maxPoints: null, minOpacity: 0 }
    await check(FILE, await probed(), decision, { ...SMALL, spillBytes: 8 << 10, spillBudget: 24 << 10 }, () => true)
  }, 120_000)

  it('keeps a deterministic subsample of about maxPoints', async () => {
    const maxPoints = 100_000
    const decision: ScanBuildOptions = { kind: 'pointCloud', up: 'y', units: 'm', centre: false, maxPoints, minOpacity: 0 }
    const share = maxPoints / N
    const { back } = await check(FILE, await probed(), decision, SMALL, i => hashUnit(i) < share)
    // Binomial: within four standard deviations.
    expect(Math.abs(back.header.count - maxPoints)).toBeLessThan(4 * Math.sqrt(maxPoints))
    expect(back.header.origin).toEqual([0, 0, 0])
  }, 120_000)

  it('builds a tiny cloud and an empty one', async () => {
    const tiny = new Float64Array([1, 2, 3, 1, 2, 3, 4, 5, 6])
    const decision: ScanBuildOptions = { kind: 'pointCloud', up: 'y', units: 'm', centre: false, maxPoints: null, minOpacity: 0 }
    const tinyProbe = await probeScan(blobOf(idCloudPly(tiny)))
    const { back } = await check(tiny, tinyProbe, decision, {}, () => true)
    expect(back.nodes.length).toBe(1)
    const empty = await probeScan(blobOf(idCloudPly(new Float64Array(0))))
    const built = await buildPointCloud(blobOf(idCloudPly(new Float64Array(0))), empty, decision)
    expect(built.header.count).toBe(0)
    expect(built.header.nodes).toEqual({ mask: [0], count: [0] })
    const opened = await openContainer<PointCloudHeader>(POINT_CLOUD_MAGIC, blobRangeReader(built.blob))
    expect(opened.header.parts.l).toEqual([0])
  })
})
