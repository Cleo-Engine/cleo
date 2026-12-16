// A point cloud asset built from a scan file: the additive octree of src/pointClouds/container.ts, out of core, so a
// cloud of hundreds of millions of points is built without ever being held whole.
//
// Sampling is "first point per grid cell", top down: a node at level L lays a 128³ grid over its cube (cells of the
// level's spacing); a point entering it takes its cell when the cell is free and stays there, else goes on to the
// child octant it lies in. A node built in memory whose remaining points fit under the leaf cap is a leaf holding
// them all, and so is a node at the depth cap (so a pile of duplicates never recurses forever). Every kept point ends
// up in exactly one node.
//
// Out of core, in two steps:
//   1. Streaming: the points go through the upper levels (above level D) in file order, each of those nodes holding
//      its grid in memory; a point that reaches level D is appended to that node's spill bucket, which goes to Blob
//      parts a few megabytes at a time (the browser keeps large Blobs on disk). D is 0 for a cloud small enough to
//      build in memory at once, else the smallest level whose 8^D nodes average a bucket's worth of points.
//   2. Buckets: each is read back and its subtree built in memory, its points taken in a shuffled order so each
//      grid's first point is a random one and the sampling is spatially even. A bucket too large for that is split
//      again by step 1, one or more levels deeper.
//
// Node payloads go to Blobs as they are written, in whatever order the nodes are finished; the header's node table
// and the container's parts are put in breadth-first order at the end.

import { encodeContainer } from 'cleo/core/assets/payloadContainer'
import { POINT_CLOUD_MAGIC, POINT_CLOUD_VERSION, POINT_STRIDE, writePoint, type PointCloudHeader } from 'cleo/pointClouds/container'
import { ScanFrame, emptyBounds, finiteBounds, hashUnit } from './frames'
import { openPointSource } from './sources'
import type { LazLoader } from './laz'
import type { ScanBuildOptions, ScanProbe, ScanProgress } from './types'

/** How the build divides its work; tests make them small to run the out-of-core path on a small cloud. */
export interface OctreeLimits {
  /** A cloud of at most this many kept points is built in memory in one go. */
  inMemory: number
  /** Points a spill bucket is aimed at: the bucket level D is the smallest with 8^D ≥ count / perBucket. */
  perBucket: number
  /** A bucket of more points than this is split again rather than built in memory. */
  split: number
  /** A node built in memory with at most this many points is a leaf holding them all. */
  leaf: number
  /** Bytes one bucket stages before they go to a Blob. */
  spillBytes: number
  /** Bytes all buckets together may stage; past it every bucket's stage goes to Blobs. */
  spillBudget: number
}

export const OCTREE_LIMITS: Readonly<OctreeLimits> = {
  inMemory: 4_000_000,
  perBucket: 2_000_000,
  split: 16_000_000,
  leaf: 50_000,
  spillBytes: 4 << 20,
  spillBudget: 256 << 20,
}

/** The deepest level a node is at; a node there is a leaf whatever it holds. */
export const MAX_DEPTH = 24
/** Grid cells across a node: the root's spacing is its side over this. */
const GRID = 128
/** Bytes a payload Blob gathers before it is sealed. */
const PAYLOAD_BLOB_BYTES = 8 << 20

/** A built payload: the container's bytes, and its header. */
export interface BuiltScan<H> {
  blob: Blob
  header: H
}

export interface BuildOptions {
  /** Starts the LAZ decompressor. */
  laz?: LazLoader
  limits?: Partial<OctreeLimits>
}

// --- Working records ---------------------------------------------------------------------------------------------
//
// A point between reading and its node: 20 bytes, so the position can stay float32 (and the record stays aligned).
//   0   f32 x, y, z     relative to the root cube's corner (metres)
//   12  u16 intensity
//   14  u8 r, g, b, class
//   18  padding

const REC = 20
const REC_WORDS = REC / 4

/** A growable run of working records. */
class Records {
  bytes!: Uint8Array
  f32!: Float32Array
  u16!: Uint16Array
  u32!: Uint32Array
  n = 0

  constructor(capacity: number, bytes?: Uint8Array) {
    this.wrap(bytes ?? new Uint8Array(Math.max(1, capacity) * REC))
    if (bytes) this.n = Math.floor(bytes.byteLength / REC)
  }

  get capacity(): number {
    return this.u32.length / REC_WORDS
  }

  private wrap(bytes: Uint8Array): void {
    this.bytes = bytes
    this.f32 = new Float32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 4)
    this.u16 = new Uint16Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 2)
    this.u32 = new Uint32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 4)
  }

  grow(capacity: number): void {
    const bytes = new Uint8Array(capacity * REC)
    bytes.set(this.bytes.subarray(0, this.n * REC))
    this.wrap(bytes)
  }

  push(x: number, y: number, z: number, intensity: number, r: number, g: number, b: number, c: number): void {
    if (this.n === this.capacity) this.grow(this.capacity * 2)
    const i = this.n++
    this.f32[i * 5] = x; this.f32[i * 5 + 1] = y; this.f32[i * 5 + 2] = z
    this.u16[i * 10 + 6] = intensity
    const o = i * REC
    this.bytes[o + 14] = r; this.bytes[o + 15] = g; this.bytes[o + 16] = b; this.bytes[o + 17] = c
  }

  /** The records held, as bytes. */
  used(): Uint8Array {
    return this.bytes.subarray(0, this.n * REC)
  }
}

/** What all spill buckets have staged in memory, and the buckets to flush when it is too much. */
class SpillBudget {
  allocated = 0
  readonly spools = new Set<Spool>()
  constructor(readonly max: number) {}

  release(): void {
    for (const spool of this.spools) spool.release()
  }
}

/** A bucket: points staged in memory, flushed to Blobs (or, for a cloud built in memory, kept as they are). */
class Spool {
  count = 0
  private stage: Records | null = null
  private readonly blobs: Blob[] = []

  constructor(private readonly budget: SpillBudget | null, private readonly stageRecords: number) {
    budget?.spools.add(this)
  }

  push(x: number, y: number, z: number, intensity: number, r: number, g: number, b: number, c: number): void {
    let stage = this.stage
    if (!stage) {
      stage = this.stage = new Records(this.budget ? 256 : 65536)
      if (this.budget) this.budget.allocated += stage.capacity * REC
    }
    if (this.budget && stage.n === stage.capacity) {
      if (stage.capacity < this.stageRecords) {
        const before = stage.capacity
        stage.grow(Math.min(this.stageRecords, before * 2))
        this.budget.allocated += (stage.capacity - before) * REC
        if (this.budget.allocated > this.budget.max) { this.budget.release(); this.push(x, y, z, intensity, r, g, b, c); return }
      } else {
        this.flush()
      }
    }
    stage.push(x, y, z, intensity, r, g, b, c)
    this.count++
  }

  /** Send what is staged to a Blob, keeping the stage for more. */
  private flush(): void {
    if (!this.stage || this.stage.n === 0) return
    this.blobs.push(new Blob([this.stage.used() as Uint8Array<ArrayBuffer>]))
    this.stage.n = 0
  }

  /** Send what is staged to a Blob and let the stage go. */
  release(): void {
    this.flush()
    if (this.stage && this.budget) this.budget.allocated -= this.stage.capacity * REC
    this.stage = null
  }

  /**
   * The records, a Blob at a time (then what is staged), for a bucket split again. The bucket leaves the budget
   * first: the split's own buckets may overrun it, and flushing this one then would empty the stage being read.
   */
  async *chunks(): AsyncGenerator<Records> {
    this.budget?.spools.delete(this)
    for (const blob of this.blobs) yield new Records(0, new Uint8Array(await blob.arrayBuffer()))
    if (this.stage && this.stage.n) yield this.stage
  }

  /** All the records in one run. */
  async load(): Promise<Records> {
    if (!this.blobs.length && this.stage) return this.stage
    const all = new Records(Math.max(1, this.count))
    for await (const chunk of this.chunks()) {
      all.bytes.set(chunk.used(), all.n * REC)
      all.n += chunk.n
    }
    return all
  }

  /** Forget everything (the bucket has been built). */
  dispose(): void {
    if (this.stage && this.budget) this.budget.allocated -= this.stage.capacity * REC
    this.stage = null
    this.blobs.length = 0
    this.budget?.spools.delete(this)
  }
}

// --- Grids -------------------------------------------------------------------------------------------------------

/** The cells of a node's grid that hold a point: an open-addressing hash set of cell keys. */
class CellSet {
  private keys!: Int32Array
  private shift!: number
  private size = 0

  constructor(expected: number) {
    let bits = 10
    while ((1 << bits) < expected * 2 && bits < 24) bits++
    this.alloc(bits)
  }

  private alloc(bits: number): void {
    this.keys = new Int32Array(1 << bits)
    this.shift = 32 - bits
  }

  /** Mark cell `key` taken; false when it already was. */
  add(key: number): boolean {
    const k = key + 1
    const keys = this.keys, mask = keys.length - 1
    let h = Math.imul(k, 0x9e3779b1) >>> this.shift
    for (;;) {
      const v = keys[h]
      if (v === 0) break
      if (v === k) return false
      h = (h + 1) & mask
    }
    keys[h] = k
    if (++this.size * 2 > keys.length) this.rehash()
    return true
  }

  private rehash(): void {
    const old = this.keys
    this.alloc(32 - this.shift + 1)
    const keys = this.keys, mask = keys.length - 1
    for (const k of old) {
      if (!k) continue
      let h = Math.imul(k, 0x9e3779b1) >>> this.shift
      while (keys[h] !== 0) h = (h + 1) & mask
      keys[h] = k
    }
  }
}

/** A coordinate's cell along one axis of a node (0..127). */
function cellOf(v: number): number {
  return v <= 0 ? 0 : v >= GRID - 1 ? GRID - 1 : Math.floor(v)
}

// --- Payloads ----------------------------------------------------------------------------------------------------

interface PayloadRef {
  blob: number
  offset: number
  length: number
}

/** Node payloads gathered into Blobs of a few megabytes, each payload sliced back out at the end. */
class PayloadStore {
  private stage: Uint8Array[] = []
  private staged = 0
  private readonly blobs: Blob[] = []

  add(bytes: Uint8Array): PayloadRef {
    const ref = { blob: this.blobs.length, offset: this.staged, length: bytes.byteLength }
    this.stage.push(bytes)
    this.staged += bytes.byteLength
    if (this.staged >= PAYLOAD_BLOB_BYTES) this.seal()
    return ref
  }

  seal(): void {
    if (!this.stage.length) return
    this.blobs.push(new Blob(this.stage as Uint8Array<ArrayBuffer>[]))
    this.stage = []
    this.staged = 0
  }

  slice(ref: PayloadRef): Blob {
    return this.blobs[ref.blob].slice(ref.offset, ref.offset + ref.length)
  }
}

// --- The tree ----------------------------------------------------------------------------------------------------

interface TreeNode {
  level: number
  /** The cube's corner, relative to the root's (metres). */
  min: [number, number, number]
  size: number
  children: (TreeNode | null)[]
  count: number
  payload: PayloadRef | null
  /** While points stream through it: its grid and the points it took. */
  cells: CellSet | null
  kept: Records | null
  /** A bucket waiting for its subtree. */
  spool: Spool | null
}

function treeNode(level: number, min: [number, number, number], size: number): TreeNode {
  return { level, min, size, children: [null, null, null, null, null, null, null, null], count: 0, payload: null, cells: null, kept: null, spool: null }
}

function childCube(node: TreeNode, octant: number): [number, number, number] {
  const half = node.size / 2
  return [node.min[0] + (octant & 1 ? half : 0), node.min[1] + (octant & 2 ? half : 0), node.min[2] + (octant & 4 ? half : 0)]
}

/** Levels a streaming step goes down so its buckets average `perBucket` points (at least one). */
function levelsFor(count: number, perBucket: number): number {
  let k = 1
  while (8 ** k < count / perBucket && k < MAX_DEPTH) k++
  return k
}

class OctreeBuilder {
  readonly root: TreeNode
  readonly payloads = new PayloadStore()
  readonly budget: SpillBudget
  /** Points placed in their node so far. */
  placed = 0

  constructor(side: number, readonly limits: OctreeLimits, private readonly progress: (placed: number) => void) {
    this.root = treeNode(0, [0, 0, 0], side)
    this.budget = new SpillBudget(limits.spillBudget)
  }

  /** Start a streaming step at `top`: its upper levels take points down to `bucketLevel`, where buckets begin. */
  beginRun(top: TreeNode, bucketLevel: number, inMemory: boolean): StreamRun {
    return new StreamRun(this, top, bucketLevel, inMemory)
  }

  /** Write node `node`'s payload from records `recs` (those at `idx`, or all of them). */
  writePayload(node: TreeNode, recs: Records, idx: Uint32Array | null): void {
    const n = idx ? idx.length : recs.n
    node.count = n
    if (n === 0) return
    const bytes = new Uint8Array(n * POINT_STRIDE)
    const f = recs.f32, u = recs.u16, b = recs.bytes, min = node.min, size = node.size
    for (let j = 0; j < n; j++) {
      const p = idx ? idx[j] : j
      const o = p * REC
      writePoint(bytes, j, min, size, f[p * 5], f[p * 5 + 1], f[p * 5 + 2], u[p * 10 + 6], b[o + 14], b[o + 15], b[o + 16], b[o + 17])
    }
    node.payload = this.payloads.add(bytes)
    this.placed += n
    this.progress(this.placed)
  }

  /** Build bucket `node`'s subtree: in memory, or by another streaming step when it is too large. */
  async buildBucket(node: TreeNode): Promise<void> {
    const spool = node.spool!
    node.spool = null
    if (spool.count > this.limits.split && node.level < MAX_DEPTH) {
      const bucketLevel = Math.min(MAX_DEPTH, node.level + levelsFor(spool.count, this.limits.perBucket))
      const run = this.beginRun(node, bucketLevel, false)
      for await (const chunk of spool.chunks()) {
        const f = chunk.f32, u = chunk.u16, b = chunk.bytes
        for (let p = 0; p < chunk.n; p++) {
          const o = p * REC
          run.insert(f[p * 5], f[p * 5 + 1], f[p * 5 + 2], u[p * 10 + 6], b[o + 14], b[o + 15], b[o + 16], b[o + 17])
        }
      }
      spool.dispose()
      await run.finish()
      return
    }
    const recs = await spool.load()
    spool.dispose()
    this.buildInMemory(node, recs)
  }

  /** Build `node`'s subtree from `recs`, taken in a shuffled order. */
  buildInMemory(node: TreeNode, recs: Records): void {
    const n = recs.n
    const order = new Uint32Array(n)
    for (let i = 0; i < n; i++) order[i] = i
    // Fisher-Yates with a seeded xorshift: the same file builds the same tree.
    let s = (Math.imul(node.level + 1, 0x9e3779b1) ^ Math.imul(Math.floor(node.min[0] * 1000) | 0, 0x85ebca6b)
      ^ Math.imul(Math.floor(node.min[1] * 1000) | 0, 0xc2b2ae35) ^ Math.imul(Math.floor(node.min[2] * 1000) | 0, 0x27d4eb2f)) >>> 0 || 1
    for (let i = n - 1; i > 0; i--) {
      s ^= s << 13; s ^= s >>> 17; s ^= s << 5; s >>>= 0
      const j = s % (i + 1)
      const t = order[i]; order[i] = order[j]; order[j] = t
    }
    this.buildNode(node, recs, order)
  }

  private buildNode(node: TreeNode, recs: Records, idx: Uint32Array): void {
    const n = idx.length
    if (n <= this.limits.leaf || node.level >= MAX_DEPTH) { this.writePayload(node, recs, idx); return }
    const cells = new CellSet(Math.min(n, 1 << 16))
    const where = new Uint8Array(n)
    const counts = new Int32Array(9)
    const f = recs.f32, min = node.min, inv = GRID / node.size, half = node.size / 2
    const mx = min[0] + half, my = min[1] + half, mz = min[2] + half
    for (let j = 0; j < n; j++) {
      const p = idx[j] * 5
      const x = f[p], y = f[p + 1], z = f[p + 2]
      const key = cellOf((x - min[0]) * inv) | (cellOf((y - min[1]) * inv) << 7) | (cellOf((z - min[2]) * inv) << 14)
      const w = cells.add(key) ? 8 : (x >= mx ? 1 : 0) | (y >= my ? 2 : 0) | (z >= mz ? 4 : 0)
      where[j] = w
      counts[w]++
    }
    const lists = Array.from(counts, c => new Uint32Array(c))
    const fill = new Int32Array(9)
    for (let j = 0; j < n; j++) { const w = where[j]; lists[w][fill[w]++] = idx[j] }
    this.writePayload(node, recs, lists[8])
    for (let octant = 0; octant < 8; octant++) {
      if (!counts[octant]) continue
      const child = treeNode(node.level + 1, childCube(node, octant), half)
      node.children[octant] = child
      this.buildNode(child, recs, lists[octant])
      lists[octant] = new Uint32Array(0)
    }
  }
}

/** One streaming step: points go down from `top` through grids held in memory into buckets at `bucketLevel`. */
class StreamRun {
  /** The upper nodes this step made (their payloads are written when it ends). */
  private readonly upper: TreeNode[] = []
  private readonly buckets: TreeNode[] = []

  constructor(private readonly builder: OctreeBuilder, private readonly top: TreeNode, private readonly bucketLevel: number,
              private readonly inMemory: boolean) {
    this.prepare(top)
  }

  private prepare(node: TreeNode): void {
    if (node.level < this.bucketLevel) {
      node.cells = new CellSet(4096)
      node.kept = new Records(1024)
      this.upper.push(node)
    } else {
      const { budget, limits } = this.builder
      node.spool = this.inMemory ? new Spool(null, 0) : new Spool(budget, Math.max(256, Math.floor(limits.spillBytes / REC)))
      this.buckets.push(node)
    }
  }

  /** Send one point (relative to the root's corner) down the tree. */
  insert(x: number, y: number, z: number, intensity: number, r: number, g: number, b: number, c: number): void {
    let node = this.top
    while (node.level < this.bucketLevel) {
      const min = node.min, inv = GRID / node.size
      const key = cellOf((x - min[0]) * inv) | (cellOf((y - min[1]) * inv) << 7) | (cellOf((z - min[2]) * inv) << 14)
      if (node.cells!.add(key)) { node.kept!.push(x, y, z, intensity, r, g, b, c); return }
      const half = node.size / 2
      const octant = (x >= min[0] + half ? 1 : 0) | (y >= min[1] + half ? 2 : 0) | (z >= min[2] + half ? 4 : 0)
      let child = node.children[octant]
      if (!child) {
        child = node.children[octant] = treeNode(node.level + 1, childCube(node, octant), half)
        this.prepare(child)
      }
      node = child
    }
    node.spool!.push(x, y, z, intensity, r, g, b, c)
  }

  /** Write the upper nodes' payloads, let their grids go, and build every bucket. */
  async finish(): Promise<void> {
    for (const node of this.upper) {
      this.builder.writePayload(node, node.kept!, null)
      node.cells = null
      node.kept = null
    }
    for (const node of this.buckets) await this.builder.buildBucket(node)
  }
}

/**
 * Build the point cloud asset of `file` (probed as `probe`) as `decision` says. Resolves with the container's
 * bytes as one Blob (built from pieces, never one buffer) and its header.
 */
export async function buildPointCloud(file: Blob, probe: ScanProbe, decision: ScanBuildOptions, onProgress: ScanProgress = () => {},
                                      options: BuildOptions = {}): Promise<BuiltScan<PointCloudHeader>> {
  if (probe.kind === 'mesh' || !probe.canBePoints) throw new Error('This file cannot be imported as a point cloud')
  const limits: OctreeLimits = { ...OCTREE_LIMITS, ...options.limits }
  const report = throttle(onProgress)
  report(0, 'Reading points')

  const frame = new ScanFrame(decision.up, decision.units)
  frame.centreOn(probe.bounds, decision.centre)
  const engine = frame.engineBounds(probe.bounds)
  const rootMin: [number, number, number] = [engine.min[0] - frame.origin[0], engine.min[1] - frame.origin[1], engine.min[2] - frame.origin[2]]
  const extent = Math.max(engine.max[0] - engine.min[0], engine.max[1] - engine.min[1], engine.max[2] - engine.min[2])
  const side = Math.max(1e-3, extent * 1.0001)
  const finite = isFinite(rootMin[0]) && isFinite(side)
  if (!finite) rootMin.fill(0)

  const share = decision.maxPoints !== null && probe.count > 0 ? decision.maxPoints / probe.count : 1
  const expected = Math.round(probe.count * Math.min(1, share))
  const bucketLevel = expected <= limits.inMemory ? 0 : Math.min(MAX_DEPTH, levelsFor(expected, limits.perBucket))

  let kept = 0
  const builder = new OctreeBuilder(side, limits, placed => report(0.5 + 0.48 * (placed / Math.max(1, kept)), 'Building the octree'))
  const run = builder.beginRun(builder.root, bucketLevel, bucketLevel === 0)
  const bounds = emptyBounds()
  const classCounts = new Float64Array(256)
  const { color, intensity, classification } = probe.attributes
  const local = new Float64Array(3)

  const source = await openPointSource(file, probe.format, { laz: options.laz })
  let index = 0
  try {
    await source.stream(batch => {
      const p = batch.positions
      for (let i = 0; i < batch.count; i++) {
        const at = index++
        if (share < 1 && hashUnit(at) >= share) continue
        const x = p[i * 3], y = p[i * 3 + 1], z = p[i * 3 + 2]
        if (!(isFinite(x) && isFinite(y) && isFinite(z))) continue
        frame.apply(x, y, z, local)
        const lx = local[0], ly = local[1], lz = local[2]
        if (lx < bounds.min[0]) bounds.min[0] = lx
        if (lx > bounds.max[0]) bounds.max[0] = lx
        if (ly < bounds.min[1]) bounds.min[1] = ly
        if (ly > bounds.max[1]) bounds.max[1] = ly
        if (lz < bounds.min[2]) bounds.min[2] = lz
        if (lz > bounds.max[2]) bounds.max[2] = lz
        const c = classification ? batch.classification[i] : 0
        classCounts[c]++
        run.insert(Math.fround(lx - rootMin[0]), Math.fround(ly - rootMin[1]), Math.fround(lz - rootMin[2]),
          intensity ? batch.intensity[i] : 0,
          color ? batch.rgb[i * 3] : 255, color ? batch.rgb[i * 3 + 1] : 255, color ? batch.rgb[i * 3 + 2] : 255, c)
        kept++
      }
    }, f => report(0.02 + 0.48 * f, 'Reading points'))
  } finally {
    source.close()
  }

  report(0.5, 'Building the octree')
  await run.finish()

  report(0.98, 'Writing')
  builder.payloads.seal()
  const mask: number[] = [], counts: number[] = [], parts: Blob[] = [], lengths: number[] = []
  const queue: TreeNode[] = [builder.root]
  for (let q = 0; q < queue.length; q++) {
    const node = queue[q]
    let m = 0
    node.children.forEach((child, octant) => { if (child) { m |= 1 << octant; queue.push(child) } })
    mask.push(m)
    counts.push(node.count)
    parts.push(node.payload ? builder.payloads.slice(node.payload) : new Blob([]))
    lengths.push(node.payload ? node.payload.length : 0)
  }

  const classes: Record<string, number> = {}
  if (classification) classCounts.forEach((n, code) => { if (n > 0) classes[String(code)] = n })
  const header: PointCloudHeader = {
    version: POINT_CLOUD_VERSION,
    count: kept,
    root: { min: rootMin, size: side },
    bounds: finiteBounds(bounds),
    origin: [frame.origin[0], frame.origin[1], frame.origin[2]],
    ...(probe.crs ? { crs: probe.crs } : {}),
    attributes: { ...probe.attributes },
    intensityRange: [probe.intensityRange[0], probe.intensityRange[1]],
    classes,
    spacing: side / GRID,
    nodes: { mask, count: counts },
  }
  const blob = new Blob([containerHead(POINT_CLOUD_MAGIC, header, lengths) as Uint8Array<ArrayBuffer>, ...parts])
  report(1, 'Built')
  return { blob, header }
}

/**
 * The container's leading bytes (magic, header and part table) for parts of `lengths` bytes, which are not in
 * memory: encodeContainer only measures its parts, so it is handed views of one scratch buffer of those lengths.
 */
export function containerHead(magic: string, header: object, lengths: readonly number[]): Uint8Array {
  const scratch = new ArrayBuffer(lengths.reduce((m, l) => Math.max(m, l), 0))
  return encodeContainer(magic, header, lengths.map(l => new Uint8Array(scratch, 0, l)))[0]
}

/** A progress sink that passes on only steps of half a percent (and every change of stage). */
export function throttle(onProgress: ScanProgress): ScanProgress {
  let last = -1, lastStage = ''
  return (fraction, stage) => {
    if (stage === lastStage && fraction - last < 0.005 && fraction < 1) return
    last = fraction
    lastStage = stage
    onProgress(Math.min(1, Math.max(0, fraction)), stage)
  }
}
