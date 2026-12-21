// A raw capture file read from an address and built into a scan payload while the application runs
// (docs/studio/splats.md › Splats from a URL): the same probe and build Studio's import runs, in a worker of the player
// (remoteContentWorker.ts) or of Studio, plus a thinned preview of what has arrived so far, for a node set to show while
// streaming.
//
// The file is read while it downloads: a GrowingFile is a Blob whose reads wait for their bytes, so a reader walking it
// from the start (a PLY's or a LAS's records, a .splat's) runs right behind the download. What it reads is sampled
// evenly (reservoir sampling), and the sample is written as a small file of its own and built like any other, so the
// preview is drawn by the same nodes with no code of its own.

import { probeScan } from '../../utils/scans/probe'
import { buildPointCloud } from '../../utils/scans/octreeBuild'
import { buildSplats } from '../../utils/scans/splatEncode'
import { detectScanFormat, openPointSource, openSplatSource } from '../../utils/scans/sources'
import { readPlyHeader, plyKind } from '../../utils/scans/ply'
import { FileWindow } from '../../utils/scans/fileWindow'
import { DOT_SPLAT_STRIDE } from '../../utils/scans/splatFormats'
import type { LazLoader } from '../../utils/scans/laz'
import type { PointBatch, ScanBuildOptions, ScanFormat, ScanUnits, ScanUp, SplatBatch } from '../../utils/scans/types'

/** What a node asks of a raw file it reads by URL. */
export interface RawScanRequest {
  kind: 'pointCloud' | 'splats'
  /** The up axis; 'auto' takes the file's own (what Studio's import offers first). */
  up: 'auto' | ScanUp
  /** Move the capture's centre to the node's origin. */
  centre: boolean
}

/** The file's name in an address (its last path segment), for telling a format by its extension. */
export function nameOfUrl(url: string): string {
  try { return decodeURIComponent(new URL(url, 'http://x/').pathname.split('/').pop() ?? '') }
  catch { return url.split(/[?#]/)[0].split('/').pop() ?? '' }
}

// --- A file that is still arriving ----------------------------------------------------------------------------

/**
 * Bytes that are still arriving, read as a Blob of their final size: a read past what has arrived waits for it.
 * `size` must be known (the server's Content-Length); without it, reads wait for the end.
 */
export class GrowingFile {
  private _chunks: Uint8Array[] = []
  private _received = 0
  private _done = false
  private _error: Error | null = null
  private _waiters: { end: number; resolve: () => void; reject: (e: Error) => void }[] = []

  constructor(public size: number) {}

  /** Bytes arrived so far. */
  get received(): number { return this._received }
  get done(): boolean { return this._done }

  append(chunk: Uint8Array): void {
    this._chunks.push(chunk)
    this._received += chunk.byteLength
    if (this._received > this.size) this.size = this._received
    this._wake()
  }

  /** The download ended: the size is what arrived. */
  finish(): void {
    this._done = true
    this.size = this._received
    this._wake()
  }

  fail(error: Error): void {
    this._error = error
    for (const w of this._waiters.splice(0)) w.reject(error)
  }

  /** Resolves when the download ended (rejects when it failed). */
  whenDone(): Promise<void> {
    if (this._done) return Promise.resolve()
    return this._until(Number.MAX_SAFE_INTEGER)
  }

  /** Everything that arrived, as one Blob (once {@link finish}ed: the whole file). */
  blob(): Blob {
    return new Blob(this._chunks as BlobPart[])
  }

  /** Bytes `start .. end`, once they have arrived. */
  async bytes(start: number, end: number): Promise<Uint8Array> {
    if (end > this._received && !this._done) await this._until(end)
    if (this._error) throw this._error
    end = Math.min(end, this._received)
    const out = new Uint8Array(Math.max(0, end - start))
    let at = 0
    for (const c of this._chunks) {
      const lo = Math.max(start, at), hi = Math.min(end, at + c.byteLength)
      if (hi > lo) out.set(c.subarray(lo - at, hi - at), lo - start)
      at += c.byteLength
      if (at >= end) break
    }
    return out
  }

  /** A Blob-like view the scan readers walk (FileWindow reads `size` and `slice(a, b).arrayBuffer()`). */
  asBlob(): Blob {
    const self = this
    const view = {
      get size() { return self.size },
      type: '',
      slice(a = 0, b = self.size) {
        return { arrayBuffer: async () => (await self.bytes(a, b)).slice().buffer, size: b - a } as unknown as Blob
      },
      arrayBuffer: async () => (await self.bytes(0, self.size)).slice().buffer,
    }
    return view as unknown as Blob
  }

  private _until(end: number): Promise<void> {
    if (this._error) return Promise.reject(this._error)
    return new Promise((resolve, reject) => this._waiters.push({ end, resolve, reject }))
  }

  private _wake(): void {
    const ready = this._waiters.filter(w => this._done || w.end <= this._received)
    this._waiters = this._waiters.filter(w => !ready.includes(w))
    for (const w of ready) w.resolve()
  }
}

/** Whether a format's records can be read while the file still downloads (a compressed one is read whole). */
export function readsWhileDownloading(format: ScanFormat): boolean {
  return format === 'ply' || format === 'splat' || format === 'las'
}

// --- The preview's sample ---------------------------------------------------------------------------------------

/** Points or splats the preview keeps at most. */
export const PREVIEW_LIMIT = 200_000

/** An even sample of everything read (reservoir sampling), written as a small file to build a preview from. */
export class PreviewSample {
  /** Records seen so far. */
  seen = 0
  /** Records kept (at most {@link limit}). */
  kept = 0
  private _seed = 0x9e3779b9
  readonly positions: Float64Array
  /** Points: r, g, b (bytes), intensity, class. Splats: scales (3), rotation w x y z (4), colour r g b, opacity. */
  readonly a: Float32Array
  private readonly _stride: number

  constructor(readonly what: 'points' | 'splats', readonly limit = PREVIEW_LIMIT) {
    this._stride = what === 'points' ? 5 : 11
    this.positions = new Float64Array(limit * 3)
    this.a = new Float32Array(limit * this._stride)
  }

  /** Where record number `seen` goes: the next free place, a random kept one, or nowhere. */
  private _slot(): number {
    const n = this.seen++
    if (n < this.limit) { this.kept = n + 1; return n }
    // xorshift: deterministic, so a reload previews the same points.
    let x = this._seed
    x ^= x << 13; x ^= x >>> 17; x ^= x << 5
    this._seed = x >>> 0
    const r = this._seed % (n + 1)
    return r < this.limit ? r : -1
  }

  addPoints(b: PointBatch): void {
    const s = this._stride
    for (let i = 0; i < b.count; i++) {
      const k = this._slot()
      if (k < 0) continue
      this.positions.set(b.positions.subarray(i * 3, i * 3 + 3), k * 3)
      const o = k * s
      this.a[o] = b.rgb[i * 3]; this.a[o + 1] = b.rgb[i * 3 + 1]; this.a[o + 2] = b.rgb[i * 3 + 2]
      this.a[o + 3] = b.intensity[i]; this.a[o + 4] = b.classification[i]
    }
  }

  addSplats(b: SplatBatch): void {
    const s = this._stride
    for (let i = 0; i < b.count; i++) {
      const k = this._slot()
      if (k < 0) continue
      this.positions.set(b.positions.subarray(i * 3, i * 3 + 3), k * 3)
      const o = k * s
      this.a.set(b.scales.subarray(i * 3, i * 3 + 3), o)
      this.a.set(b.rotations.subarray(i * 4, i * 4 + 4), o + 3)
      this.a.set(b.color.subarray(i * 3, i * 3 + 3), o + 7)
      this.a[o + 10] = b.opacity[i]
    }
  }

  /** The sample as a file the scan readers take: a binary PLY of points, or a .splat. */
  toFile(): Blob {
    const n = this.kept, s = this._stride
    if (this.what === 'splats') {
      const out = new Uint8Array(n * DOT_SPLAT_STRIDE)
      const view = new DataView(out.buffer)
      const byte = (v: number) => Math.max(0, Math.min(255, Math.round(v * 255)))
      const rot = (v: number) => Math.max(0, Math.min(255, Math.round(v * 128 + 128)))
      for (let k = 0; k < n; k++) {
        const o = k * DOT_SPLAT_STRIDE, a = k * s
        for (let c = 0; c < 3; c++) {
          view.setFloat32(o + c * 4, this.positions[k * 3 + c], true)
          view.setFloat32(o + 12 + c * 4, this.a[a + c], true)
          out[o + 24 + c] = byte(this.a[a + 7 + c])
        }
        out[o + 27] = byte(this.a[a + 10])
        for (let c = 0; c < 4; c++) out[o + 28 + c] = rot(this.a[a + 3 + c])
      }
      return new Blob([out])
    }
    const head = new TextEncoder().encode([
      'ply', 'format binary_little_endian 1.0', `element vertex ${n}`,
      'property double x', 'property double y', 'property double z',
      'property uchar red', 'property uchar green', 'property uchar blue',
      'property ushort intensity', 'property uchar classification', 'end_header', '',
    ].join('\n'))
    const row = 8 * 3 + 3 + 2 + 1
    const body = new Uint8Array(n * row)
    const view = new DataView(body.buffer)
    for (let k = 0; k < n; k++) {
      const o = k * row, a = k * s
      view.setFloat64(o, this.positions[k * 3], true)
      view.setFloat64(o + 8, this.positions[k * 3 + 1], true)
      view.setFloat64(o + 16, this.positions[k * 3 + 2], true)
      body[o + 24] = this.a[a]; body[o + 25] = this.a[a + 1]; body[o + 26] = this.a[a + 2]
      view.setUint16(o + 27, this.a[a + 3], true)
      body[o + 29] = this.a[a + 4]
    }
    return new Blob([head, body])
  }
}

// --- Probe and build --------------------------------------------------------------------------------------------

/** What the raw file is read as, once its first bytes are in: its format and whether it holds splats. */
export async function rawFileKind(file: Blob, name: string): Promise<{ format: ScanFormat; splats: boolean }> {
  const format = await detectScanFormat(file, name)
  if (format === 'ply') {
    const header = await readPlyHeader(new FileWindow(file))
    const kind = plyKind(header)
    if (kind === 'mesh') throw new Error(`${name || 'The file'} is a mesh, not a scan: a Model node reads models`)
    return { format, splats: kind === 'splats' }
  }
  return { format, splats: format === 'splat' || format === 'spz' }
}

/** What a source says of its frame as soon as it opens: the up axis and units its format implies (null: unknown). */
export interface SourceFrame { up: ScanUp | null; units: ScanUnits | null }

/**
 * Read every record of `file` (its format known) into `sample`, as a node of `kind` would draw it: a splat file's
 * splats, or any file's points. `onOpen` hears the source's frame before the first record. Resolves at the end.
 */
export async function sampleRecords(file: Blob, format: ScanFormat, kind: 'pointCloud' | 'splats', sample: PreviewSample,
                                    onOpen: (frame: SourceFrame) => void, laz?: LazLoader): Promise<void> {
  if (kind === 'splats') {
    const source = await openSplatSource(file, format)
    onOpen({ up: source.defaultUp, units: null })
    try { await source.stream(b => sample.addSplats(b)) } finally { source.close() }
  } else {
    const source = await openPointSource(file, format, { laz })
    onOpen({ up: source.defaultUp, units: source.unitsHint })
    try { await source.stream(b => sample.addPoints(b)) } finally { source.close() }
  }
}

/** The build's decision for a file probed as it was, the node's request applied (as Studio's review would offer). */
export function rawDecision(request: RawScanRequest, probe: Awaited<ReturnType<typeof probeScan>>): ScanBuildOptions {
  return {
    kind: request.kind,
    up: request.up === 'auto' ? probe.defaultUp : request.up,
    units: probe.unitsHint ?? 'm',
    centre: request.centre,
    maxPoints: null,
    minOpacity: request.kind === 'splats' ? 0.004 : 0,
  }
}

/** Probe and build `file` for `request`: the payload container and its header. */
export async function buildRawScan(file: Blob, name: string, request: RawScanRequest,
                                   onProgress: (fraction: number) => void, laz?: LazLoader) {
  const probe = await probeScan(file, { name, laz, onProgress: f => onProgress(0.3 * f) })
  if (request.kind === 'splats' && !probe.canBeSplats) throw new Error(`${name || 'The file'} holds points, not Gaussian splats: a Point Cloud node reads it`)
  if (request.kind === 'pointCloud' && !probe.canBePoints) throw new Error(`${name || 'The file'} holds no points`)
  const decision = rawDecision(request, probe)
  const report = (f: number) => onProgress(0.3 + 0.7 * f)
  const built = request.kind === 'splats'
    ? await buildSplats(file, probe, decision, report)
    : await buildPointCloud(file, probe, decision, report, { laz })
  return { built, decision, probe }
}

/**
 * Build a preview payload from `sample`, in the frame the real build will most likely use: the node's up axis, or the
 * one the file's format implies (`frame`, from its source), else the one its sample's bounds suggest.
 */
export async function buildPreview(sample: PreviewSample, request: RawScanRequest, frame: SourceFrame) {
  const file = sample.toFile()
  const name = sample.what === 'splats' ? 'preview.splat' : 'preview.ply'
  const probe = await probeScan(file, { name })
  const choice: ScanBuildOptions = {
    ...rawDecision(request, probe),
    up: request.up !== 'auto' ? request.up : frame.up ?? probe.defaultUp,
    units: frame.units ?? 'm',
    minOpacity: 0,
  }
  return request.kind === 'splats' ? buildSplats(file, probe, choice) : buildPointCloud(file, probe, choice)
}
