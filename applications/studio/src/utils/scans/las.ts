// LAS 1.0 to 1.4: a public header, variable-length records (one of which may say the coordinate reference system),
// then fixed-size point records of one of eleven formats, with positions as integers to scale and offset. LAZ is the
// same file with its point records compressed; laz.ts decompresses them and decodes each with the record reader here.
//
// A LAS 1.4 file may carry its CRS in an extended record after the points, so those are read too.

import { FileWindow } from './fileWindow'
import { PointBatchWriter, type PointSink, type PointSource } from './batches'
import type { ScanUnits } from './types'

/** What the public header says. */
export interface LasHeader {
  versionMajor: number
  versionMinor: number
  headerSize: number
  pointDataOffset: number
  vlrCount: number
  /** The point data record format, 0..10 (the compression bits a LAZ sets taken off). */
  pointFormat: number
  /** Whether the point records are compressed (a LAZ). */
  compressed: boolean
  recordLength: number
  pointCount: number
  scale: [number, number, number]
  offset: [number, number, number]
  min: [number, number, number]
  max: [number, number, number]
  /** Where the extended records start (LAS 1.4), 0 when there are none. */
  evlrStart: number
  evlrCount: number
}

/** Bytes of a LAS 1.4 public header, the longest. */
const HEADER_MAX = 375

/** The public header at the start of `bytes`. */
export function parseLasHeader(bytes: Uint8Array): LasHeader {
  if (bytes.length < 227 || bytes[0] !== 0x4c || bytes[1] !== 0x41 || bytes[2] !== 0x53 || bytes[3] !== 0x46) throw new Error('Not a LAS file')
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const u64 = (o: number) => v.getUint32(o, true) + v.getUint32(o + 4, true) * 4294967296
  const versionMajor = v.getUint8(24), versionMinor = v.getUint8(25)
  const headerSize = v.getUint16(94, true)
  const rawFormat = v.getUint8(104)
  const header: LasHeader = {
    versionMajor,
    versionMinor,
    headerSize,
    pointDataOffset: v.getUint32(96, true),
    vlrCount: v.getUint32(100, true),
    pointFormat: rawFormat & 0x3f,
    compressed: (rawFormat & 0xc0) !== 0,
    recordLength: v.getUint16(105, true),
    pointCount: v.getUint32(107, true),
    scale: [v.getFloat64(131, true), v.getFloat64(139, true), v.getFloat64(147, true)],
    offset: [v.getFloat64(155, true), v.getFloat64(163, true), v.getFloat64(171, true)],
    max: [v.getFloat64(179, true), v.getFloat64(195, true), v.getFloat64(211, true)],
    min: [v.getFloat64(187, true), v.getFloat64(203, true), v.getFloat64(219, true)],
    evlrStart: 0,
    evlrCount: 0,
  }
  // LAS 1.4 keeps a 64-bit point count (the 32-bit one is 0 past four billion points, or for the new formats).
  if (versionMajor === 1 && versionMinor >= 4 && headerSize >= HEADER_MAX && bytes.length >= HEADER_MAX) {
    header.evlrStart = u64(235)
    header.evlrCount = v.getUint32(243, true)
    const count64 = u64(247)
    if (count64 > 0) header.pointCount = count64
  }
  if (versionMajor !== 1 || versionMinor > 4) throw new Error(`LAS ${versionMajor}.${versionMinor} is not a version this reads`)
  if (header.pointFormat > 10) throw new Error(`LAS point format ${header.pointFormat} is not one this reads`)
  if (header.recordLength < LAYOUTS[header.pointFormat].size) throw new Error('The LAS point records are shorter than their format')
  for (const s of header.scale) if (!(s !== 0 && isFinite(s))) throw new Error('The LAS header has no usable scale')
  return header
}

/** Read a LAS (or LAZ) file's public header. */
export async function readLasHeader(win: FileWindow): Promise<LasHeader> {
  return parseLasHeader(await win.readRange(0, Math.min(HEADER_MAX, win.size)))
}

// --- Coordinate reference system ---------------------------------------------------------------------------------

/** The CRS and length unit a file declares. */
export interface LasCrs {
  crs?: string
  unitsHint: ScanUnits | null
}

const PROJECTION_USER = 'LASF_Projection'
const WKT_RECORD = 2112
const GEOKEY_RECORD = 34735
/** GeoTIFF keys: the projected CRS, the geographic CRS, and the projected linear unit. */
const PROJECTED_CS_KEY = 3072
const GEOGRAPHIC_CS_KEY = 2048
const LINEAR_UNITS_KEY = 3076
/** EPSG unit codes of the projected linear unit key. */
const UNIT_CODES: Readonly<Record<number, ScanUnits>> = { 9001: 'm', 9002: 'ft', 9003: 'usft' }

function ascii(bytes: Uint8Array): string {
  let s = ''
  for (const b of bytes) { if (b === 0) break; s += String.fromCharCode(b) }
  return s
}

/** The CRS from a GeoKeyDirectory record: the projected CRS (else geographic) as EPSG:n, and the linear unit. */
export function geoKeysCrs(bytes: Uint8Array): LasCrs {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const words = Math.floor(bytes.byteLength / 2)
  const u16 = (i: number) => (i < words ? v.getUint16(i * 2, true) : 0)
  const keys = u16(3)
  let projected = 0, geographic = 0, units: ScanUnits | null = null
  for (let k = 0; k < keys; k++) {
    const id = u16(4 + k * 4), location = u16(5 + k * 4), value = u16(7 + k * 4)
    if (location !== 0) continue // a value stored elsewhere (a double or text), none of the keys read here
    if (id === PROJECTED_CS_KEY) projected = value
    else if (id === GEOGRAPHIC_CS_KEY) geographic = value
    else if (id === LINEAR_UNITS_KEY) units = UNIT_CODES[value] ?? null
  }
  // 0 is undefined and 32767 user-defined: neither names an EPSG code.
  const code = projected > 0 && projected < 32767 ? projected : geographic > 0 && geographic < 32767 ? geographic : 0
  return { ...(code ? { crs: `EPSG:${code}` } : {}), unitsHint: units }
}

/** The length unit a WKT declares: its first linear UNIT (angular ones, a geographic CRS's, are passed over). */
export function wktUnits(wkt: string): ScanUnits | null {
  const unit = /(?:LENGTHUNIT|UNIT)\s*\[\s*"([^"]+)"/gi
  for (let m = unit.exec(wkt); m; m = unit.exec(wkt)) {
    const name = m[1].toLowerCase()
    if (/degree|radian|grad|arc|second/.test(name)) continue
    if (/foot|feet/.test(name)) return /us|survey/.test(name) ? 'usft' : 'ft'
    if (/metre|meter/.test(name)) return 'm'
  }
  return null
}

/** The CRS a LAS file declares in its variable-length records (and, from 1.4, its extended ones). */
export async function readLasCrs(win: FileWindow, header: LasHeader): Promise<LasCrs> {
  let wkt: string | null = null
  let keys: LasCrs | null = null
  const take = (user: string, record: number, data: Uint8Array) => {
    if (user !== PROJECTION_USER) return
    if (record === WKT_RECORD) wkt = ascii(data).trim() || wkt
    else if (record === GEOKEY_RECORD) keys = geoKeysCrs(data)
  }
  const wantedLength = (user: string, record: number, length: number) =>
    user === PROJECTION_USER && (record === WKT_RECORD || record === GEOKEY_RECORD) && length < (1 << 20)

  let o = header.headerSize
  for (let i = 0; i < header.vlrCount && o + 54 <= Math.min(win.size, header.pointDataOffset); i++) {
    const head = await win.readRange(o, 54)
    const hv = new DataView(head.buffer, head.byteOffset, head.byteLength)
    const user = ascii(head.subarray(2, 18)), record = hv.getUint16(18, true), length = hv.getUint16(20, true)
    if (wantedLength(user, record, length) && o + 54 + length <= win.size) take(user, record, await win.readRange(o + 54, length))
    o += 54 + length
  }
  if (header.evlrStart > 0) {
    o = header.evlrStart
    for (let i = 0; i < header.evlrCount && o + 60 <= win.size; i++) {
      const head = await win.readRange(o, 60)
      const hv = new DataView(head.buffer, head.byteOffset, head.byteLength)
      const user = ascii(head.subarray(2, 18)), record = hv.getUint16(18, true)
      const length = hv.getUint32(20, true) + hv.getUint32(24, true) * 4294967296
      if (wantedLength(user, record, length) && o + 60 + length <= win.size) take(user, record, await win.readRange(o + 60, length))
      o += 60 + length
    }
  }
  const fromKeys = keys as LasCrs | null
  if (wkt) return { crs: wkt, unitsHint: wktUnits(wkt) ?? fromKeys?.unitsHint ?? null }
  return fromKeys ?? { unitsHint: null }
}

// --- Point records -----------------------------------------------------------------------------------------------

/** Where a point format keeps what is read: its base size, and the RGB offset (-1: none). */
interface RecordLayout {
  size: number
  rgb: number
}

const LAYOUTS: readonly RecordLayout[] = [
  { size: 20, rgb: -1 }, { size: 28, rgb: -1 }, { size: 26, rgb: 20 }, { size: 34, rgb: 28 },
  { size: 57, rgb: -1 }, { size: 63, rgb: 28 }, { size: 30, rgb: -1 }, { size: 36, rgb: 30 },
  { size: 38, rgb: 30 }, { size: 59, rgb: -1 }, { size: 67, rgb: 30 },
]

/** Whether point format `format` carries RGB. */
export function lasHasColor(format: number): boolean {
  return LAYOUTS[format]?.rgb >= 0
}

/**
 * Decodes point records of one file into point batches: positions scaled and offset (float64), intensity,
 * classification (formats 0-5 keep it in the low five bits of byte 15, 6-10 in byte 16) and RGB. RGB is 16-bit by
 * the specification, but some writers store bytes: the first batch's largest value decides (all at most 255: taken
 * as they are, else by their high byte).
 */
export class LasRecordReader {
  readonly writer: PointBatchWriter
  private readonly rgb16: Uint16Array
  private shift = -1
  private readonly rgbAt: number
  private readonly classAt: number
  private readonly classMask: number

  constructor(private readonly header: LasHeader, sink: PointSink, format = header.pointFormat) {
    const layout = LAYOUTS[format]
    this.rgbAt = layout.rgb
    this.classAt = format < 6 ? 15 : 16
    this.classMask = format < 6 ? 0x1f : 0xff
    this.writer = new PointBatchWriter(batch => {
      if (this.rgbAt >= 0) {
        const n = batch.count * 3
        if (this.shift < 0) {
          let max = 0
          for (let i = 0; i < n; i++) if (this.rgb16[i] > max) max = this.rgb16[i]
          this.shift = max > 255 ? 8 : 0
        }
        for (let i = 0; i < n; i++) batch.rgb[i] = this.rgb16[i] >> this.shift
      }
      sink(batch)
    })
    this.rgb16 = new Uint16Array(this.rgbAt >= 0 ? this.writer.capacity * 3 : 0)
  }

  /** Decode the record at `o` of `view`. */
  read(view: DataView, o: number): void {
    const b = this.writer.batch, j = b.count, h = this.header
    b.positions[j * 3] = view.getInt32(o, true) * h.scale[0] + h.offset[0]
    b.positions[j * 3 + 1] = view.getInt32(o + 4, true) * h.scale[1] + h.offset[1]
    b.positions[j * 3 + 2] = view.getInt32(o + 8, true) * h.scale[2] + h.offset[2]
    b.intensity[j] = view.getUint16(o + 12, true)
    b.classification[j] = view.getUint8(o + this.classAt) & this.classMask
    if (this.rgbAt >= 0) {
      this.rgb16[j * 3] = view.getUint16(o + this.rgbAt, true)
      this.rgb16[j * 3 + 1] = view.getUint16(o + this.rgbAt + 2, true)
      this.rgb16[j * 3 + 2] = view.getUint16(o + this.rgbAt + 4, true)
    }
    this.writer.next()
  }

  /** Hand over the last, partly filled batch. Returns the points read in all. */
  finish(): number {
    this.writer.flush()
    return this.writer.total
  }
}

/** An uncompressed LAS file's points, a window of records at a time. */
export async function openLas(win: FileWindow): Promise<PointSource> {
  const header = await readLasHeader(win)
  if (header.compressed) throw new Error('This LAS file\'s points are compressed: read it as LAZ')
  const crs = await readLasCrs(win, header)
  const stride = header.recordLength
  const available = Math.max(0, Math.floor((win.size - header.pointDataOffset) / stride))
  const count = Math.min(header.pointCount, available)
  return {
    format: 'las',
    declaredCount: header.pointCount,
    attributes: { color: lasHasColor(header.pointFormat), intensity: true, classification: true },
    ...(crs.crs ? { crs: crs.crs } : {}),
    unitsHint: crs.unitsHint,
    defaultUp: 'z',
    async stream(onBatch, onProgress) {
      const reader = new LasRecordReader(header, onBatch)
      const end = header.pointDataOffset + count * stride
      for await (const { offset, bytes } of win.windows(header.pointDataOffset, end, stride)) {
        const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
        const n = Math.floor(bytes.byteLength / stride)
        for (let i = 0; i < n; i++) reader.read(view, i * stride)
        onProgress?.((offset + bytes.byteLength - header.pointDataOffset) / Math.max(1, end - header.pointDataOffset))
      }
      return reader.finish()
    },
    close() {},
  }
}
