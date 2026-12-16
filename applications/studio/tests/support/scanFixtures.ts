import { gzipSync } from 'node:zlib'
import { SH_C0 } from 'cleo/splats/sh'
import { shCoefficients } from 'cleo/splats/container'

// Scan files built byte by byte, for the readers' tests: PLY (text and both binary byte orders; points, splats and a
// mesh), LAS 1.2 and 1.4, .splat and SPZ (versions 2 and 3, written the way the reader decodes them). Nothing is kept
// on disk: every test makes the bytes it reads.

export interface TestPoint {
  x: number
  y: number
  z: number
  r?: number
  g?: number
  b?: number
  intensity?: number
  classification?: number
}

export interface TestSplat {
  position: [number, number, number]
  /** Linear standard deviations. */
  scale: [number, number, number]
  /** w, x, y, z (any length: the readers normalize). */
  rotation: [number, number, number, number]
  /** 0..1. */
  opacity: number
  /** The base colour (0.5 + SH_C0 · dc). */
  color: [number, number, number]
  /** shCoefficients(degree) × 3 values, coefficient k channel c at k*3+c. */
  sh: number[]
}

// --- PLY ---------------------------------------------------------------------------------------------------------

export type PlyFormat = 'ascii' | 'binary_little_endian' | 'binary_big_endian'

export interface PlyProp {
  name: string
  type: string
  /** Set for a list property: the count's type. */
  list?: string
}

export interface PlyElementSpec {
  name: string
  props: PlyProp[]
  /** Each record's values in property order; a list property's value is an array. */
  rows: (number | number[])[][]
}

const SIZES: Record<string, number> = { char: 1, uchar: 1, short: 2, ushort: 2, int: 4, uint: 4, float: 4, double: 8,
  int8: 1, uint8: 1, int16: 2, uint16: 2, int32: 4, uint32: 4, float32: 4, float64: 8 }

function put(view: DataView, o: number, type: string, v: number, le: boolean): number {
  switch (type) {
    case 'char': case 'int8': view.setInt8(o, v); return 1
    case 'uchar': case 'uint8': view.setUint8(o, v); return 1
    case 'short': case 'int16': view.setInt16(o, v, le); return 2
    case 'ushort': case 'uint16': view.setUint16(o, v, le); return 2
    case 'int': case 'int32': view.setInt32(o, v, le); return 4
    case 'uint': case 'uint32': view.setUint32(o, v, le); return 4
    case 'float': case 'float32': view.setFloat32(o, v, le); return 4
    default: view.setFloat64(o, v, le); return 8
  }
}

/** A PLY file of `elements`, in `format`. */
export function plyFile(format: PlyFormat, elements: PlyElementSpec[], comments: string[] = []): Uint8Array {
  let head = `ply\nformat ${format} 1.0\n`
  for (const c of comments) head += `comment ${c}\n`
  for (const e of elements) {
    head += `element ${e.name} ${e.rows.length}\n`
    for (const p of e.props) head += p.list ? `property list ${p.list} ${p.type} ${p.name}\n` : `property ${p.type} ${p.name}\n`
  }
  head += 'end_header\n'
  const headBytes = new TextEncoder().encode(head)
  if (format === 'ascii') {
    let body = ''
    for (const e of elements) {
      for (const row of e.rows) {
        body += row.map(v => (Array.isArray(v) ? [v.length, ...v].join(' ') : String(v))).join(' ') + '\n'
      }
    }
    const bodyBytes = new TextEncoder().encode(body)
    const out = new Uint8Array(headBytes.length + bodyBytes.length)
    out.set(headBytes)
    out.set(bodyBytes, headBytes.length)
    return out
  }
  const le = format === 'binary_little_endian'
  let size = 0
  for (const e of elements) {
    for (const row of e.rows) {
      e.props.forEach((p, i) => {
        const v = row[i]
        size += Array.isArray(v) ? SIZES[p.list!] + v.length * SIZES[p.type] : SIZES[p.type]
      })
    }
  }
  const out = new Uint8Array(headBytes.length + size)
  out.set(headBytes)
  const view = new DataView(out.buffer)
  let o = headBytes.length
  for (const e of elements) {
    for (const row of e.rows) {
      e.props.forEach((p, i) => {
        const v = row[i]
        if (Array.isArray(v)) {
          o += put(view, o, p.list!, v.length, le)
          for (const item of v) o += put(view, o, p.type, item, le)
        } else {
          o += put(view, o, p.type, v, le)
        }
      })
    }
  }
  return out
}

export interface PlyPointOptions {
  format: PlyFormat
  /** The type x, y and z are stored as. */
  position?: string
  /** The type colour is stored as (uchar as is, ushort ×257, float 0..1); none when absent. */
  color?: string
  /** The intensity property's name and type; none when absent. */
  intensity?: { name: string; type: string }
  /** The classification property's name; none when absent. */
  classification?: string
  /** Add normals (which the reader passes over). */
  normals?: boolean
  /** An element before the vertices, with a list property, that the reader must pass over. */
  before?: boolean
  /** Triangles: the file is then a mesh. */
  faces?: number[][]
}

/** A PLY of points. */
export function plyPoints(points: TestPoint[], opts: PlyPointOptions): Uint8Array {
  const pos = opts.position ?? 'float'
  const props: PlyProp[] = [{ name: 'x', type: pos }, { name: 'y', type: pos }, { name: 'z', type: pos }]
  if (opts.normals) props.push({ name: 'nx', type: 'float' }, { name: 'ny', type: 'float' }, { name: 'nz', type: 'float' })
  if (opts.color) props.push({ name: 'red', type: opts.color }, { name: 'green', type: opts.color }, { name: 'blue', type: opts.color })
  if (opts.intensity) props.push({ name: opts.intensity.name, type: opts.intensity.type })
  if (opts.classification) props.push({ name: opts.classification, type: 'uchar' })
  const colour = (v: number | undefined) => {
    const c = v ?? 0
    return opts.color === 'ushort' ? c * 257 : opts.color === 'float' ? c / 255 : c
  }
  const rows = points.map(p => {
    const row: number[] = [p.x, p.y, p.z]
    if (opts.normals) row.push(0, 0, 1)
    if (opts.color) row.push(colour(p.r), colour(p.g), colour(p.b))
    if (opts.intensity) row.push(p.intensity ?? 0)
    if (opts.classification) row.push(p.classification ?? 0)
    return row
  })
  const elements: PlyElementSpec[] = []
  if (opts.before) elements.push({ name: 'material', props: [{ name: 'ids', type: 'int', list: 'uchar' }, { name: 'shine', type: 'float' }], rows: [[[1, 2, 3], 0.5], [[7], 0.25]] })
  elements.push({ name: 'vertex', props, rows })
  if (opts.faces) elements.push({ name: 'face', props: [{ name: 'vertex_indices', type: 'int', list: 'uchar' }], rows: opts.faces.map(f => [f]) })
  return plyFile(opts.format, elements, ['made by a test'])
}

/** A splat PLY of `degree`, stored as the format does: logit opacity, log scales, channel-major f_rest. */
export function splatPly(splats: TestSplat[], degree: number, format: PlyFormat = 'binary_little_endian',
                         options: { linearOpacity?: boolean; comments?: string[] } = {}): Uint8Array {
  const K = shCoefficients(degree)
  const props: PlyProp[] = ['x', 'y', 'z', 'nx', 'ny', 'nz', 'f_dc_0', 'f_dc_1', 'f_dc_2'].map(name => ({ name, type: 'float' }))
  for (let i = 0; i < K * 3; i++) props.push({ name: `f_rest_${i}`, type: 'float' })
  // Opacity as a logit, or (`linearOpacity`, as some writers store it) as it is, under `opacity_linear`.
  for (const name of [options.linearOpacity ? 'opacity_linear' : 'opacity', 'scale_0', 'scale_1', 'scale_2', 'rot_0', 'rot_1', 'rot_2', 'rot_3']) {
    props.push({ name, type: 'float' })
  }
  const rows = splats.map(s => {
    const row: number[] = [...s.position, 0, 0, 0, ...s.color.map(c => (c - 0.5) / SH_C0)]
    for (let c = 0; c < 3; c++) for (let k = 0; k < K; k++) row.push(s.sh[k * 3 + c])
    row.push(options.linearOpacity ? s.opacity : Math.log(s.opacity / (1 - s.opacity)), ...s.scale.map(Math.log), ...s.rotation)
    return row
  })
  return plyFile(format, [{ name: 'vertex', props, rows }], options.comments ?? [])
}

/**
 * A large binary PLY of points with double positions, each point's index in its colour (r + 256 g + 65536 b), its
 * low 16 bits as intensity and index % 7 as class, so a test can find every point again.
 */
export function idCloudPly(positions: Float64Array): Uint8Array {
  const n = positions.length / 3
  const head = new TextEncoder().encode(`ply\nformat binary_little_endian 1.0\nelement vertex ${n}\n`
    + 'property double x\nproperty double y\nproperty double z\nproperty uchar red\nproperty uchar green\nproperty uchar blue\n'
    + 'property ushort intensity\nproperty uchar classification\nend_header\n')
  const stride = 24 + 3 + 2 + 1
  const out = new Uint8Array(head.length + n * stride)
  out.set(head)
  const view = new DataView(out.buffer)
  for (let i = 0; i < n; i++) {
    const o = head.length + i * stride
    view.setFloat64(o, positions[i * 3], true)
    view.setFloat64(o + 8, positions[i * 3 + 1], true)
    view.setFloat64(o + 16, positions[i * 3 + 2], true)
    out[o + 24] = i & 0xff; out[o + 25] = (i >> 8) & 0xff; out[o + 26] = (i >> 16) & 0xff
    view.setUint16(o + 27, i & 0xffff, true)
    out[o + 29] = i % 7
  }
  return out
}

// --- LAS ---------------------------------------------------------------------------------------------------------

export interface LasOptions {
  version: [number, number]
  format: number
  scale?: [number, number, number]
  offset?: [number, number, number]
  /** An OGC WKT record. */
  wkt?: string
  /** Put the WKT in an extended record after the points (LAS 1.4) rather than before them. */
  wktAfter?: boolean
  /** A GeoKeyDirectory record: [keyId, value] pairs, each stored in place. */
  geoKeys?: [number, number][]
  /** Store RGB as plain bytes (0..255) where the specification says 16-bit. */
  rgbBytes?: boolean
  /** Declare this many points whatever is written. */
  declare?: number
  /** Set the compressed bit on the point format (the header of a LAZ). */
  compressed?: boolean
}

const LAS_SIZES = [20, 28, 26, 34, 57, 63, 30, 36, 38, 59, 67]
const LAS_RGB = [-1, -1, 20, 28, -1, 28, -1, 30, 30, -1, 30]

function ascii(view: DataView, o: number, text: string, length: number): void {
  for (let i = 0; i < length; i++) view.setUint8(o + i, i < text.length ? text.charCodeAt(i) : 0)
}

/** A LAS file of `points`. */
export function lasFile(points: TestPoint[], opts: LasOptions): Uint8Array {
  const [major, minor] = opts.version
  const headerSize = minor >= 4 ? 375 : 227
  const scale = opts.scale ?? [0.001, 0.001, 0.001]
  const offset = opts.offset ?? [0, 0, 0]
  const recordLength = LAS_SIZES[opts.format]
  const vlrs: { user: string; record: number; data: Uint8Array }[] = []
  const wktBytes = opts.wkt ? new TextEncoder().encode(opts.wkt + '\0') : null
  if (wktBytes && !opts.wktAfter) vlrs.push({ user: 'LASF_Projection', record: 2112, data: wktBytes })
  if (opts.geoKeys) {
    const keys = new Uint16Array(4 + opts.geoKeys.length * 4)
    keys.set([1, 1, 0, opts.geoKeys.length])
    opts.geoKeys.forEach(([id, value], i) => keys.set([id, 0, 1, value], 4 + i * 4))
    vlrs.push({ user: 'LASF_Projection', record: 34735, data: new Uint8Array(keys.buffer) })
  }
  // A record the reader must pass over.
  vlrs.push({ user: 'SomeOtherUser', record: 7, data: new Uint8Array([1, 2, 3, 4, 5]) })
  const vlrBytes = vlrs.reduce((s, v) => s + 54 + v.data.length, 0)
  const pointDataOffset = headerSize + vlrBytes
  const evlrBytes = wktBytes && opts.wktAfter ? 60 + wktBytes.length : 0
  const out = new Uint8Array(pointDataOffset + points.length * recordLength + evlrBytes)
  const v = new DataView(out.buffer)
  ascii(v, 0, 'LASF', 4)
  v.setUint8(24, major)
  v.setUint8(25, minor)
  ascii(v, 26, 'test', 32)
  ascii(v, 58, 'test', 32)
  v.setUint16(94, headerSize, true)
  v.setUint32(96, pointDataOffset, true)
  v.setUint32(100, vlrs.length, true)
  v.setUint8(104, opts.format | (opts.compressed ? 0x80 : 0))
  v.setUint16(105, recordLength, true)
  const declared = opts.declare ?? points.length
  v.setUint32(107, opts.format >= 6 ? 0 : declared, true)
  for (let a = 0; a < 3; a++) {
    v.setFloat64(131 + a * 8, scale[a], true)
    v.setFloat64(155 + a * 8, offset[a], true)
  }
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity]
  for (const p of points) [p.x, p.y, p.z].forEach((c, a) => { min[a] = Math.min(min[a], c); max[a] = Math.max(max[a], c) })
  for (let a = 0; a < 3; a++) {
    v.setFloat64(179 + a * 16, points.length ? max[a] : 0, true)
    v.setFloat64(187 + a * 16, points.length ? min[a] : 0, true)
  }
  if (minor >= 4) {
    const evlrStart = evlrBytes ? pointDataOffset + points.length * recordLength : 0
    v.setUint32(235, evlrStart, true)
    v.setUint32(243, evlrBytes ? 1 : 0, true)
    v.setUint32(247, declared, true)
  }
  let o = headerSize
  for (const vlr of vlrs) {
    ascii(v, o + 2, vlr.user, 16)
    v.setUint16(o + 18, vlr.record, true)
    v.setUint16(o + 20, vlr.data.length, true)
    ascii(v, o + 22, 'record', 32)
    out.set(vlr.data, o + 54)
    o += 54 + vlr.data.length
  }
  const rgbAt = LAS_RGB[opts.format]
  points.forEach((p, i) => {
    const r = pointDataOffset + i * recordLength
    v.setInt32(r, Math.round((p.x - offset[0]) / scale[0]), true)
    v.setInt32(r + 4, Math.round((p.y - offset[1]) / scale[1]), true)
    v.setInt32(r + 8, Math.round((p.z - offset[2]) / scale[2]), true)
    v.setUint16(r + 12, p.intensity ?? 0, true)
    // Return numbers, and (formats 0-5) the class with flag bits above it, which the reader must mask off.
    v.setUint8(r + 14, 0x09)
    if (opts.format < 6) v.setUint8(r + 15, (p.classification ?? 0) | 0x80)
    else { v.setUint8(r + 15, 0xf0); v.setUint8(r + 16, p.classification ?? 0) }
    if (rgbAt >= 0) {
      const k = opts.rgbBytes ? 1 : 257
      v.setUint16(r + rgbAt, (p.r ?? 0) * k, true)
      v.setUint16(r + rgbAt + 2, (p.g ?? 0) * k, true)
      v.setUint16(r + rgbAt + 4, (p.b ?? 0) * k, true)
    }
  })
  if (evlrBytes && wktBytes) {
    const e = pointDataOffset + points.length * recordLength
    ascii(v, e + 2, 'LASF_Projection', 16)
    v.setUint16(e + 18, 2112, true)
    v.setUint32(e + 20, wktBytes.length, true)
    out.set(wktBytes, e + 60)
  }
  return out
}

// --- .splat and SPZ ----------------------------------------------------------------------------------------------

const clampByte = (v: number) => Math.max(0, Math.min(255, Math.round(v)))

function unitQuaternion(q: readonly number[]): [number, number, number, number] {
  const n = Math.hypot(q[0], q[1], q[2], q[3])
  return [q[0] / n, q[1] / n, q[2] / n, q[3] / n]
}

/** A .splat file. */
export function dotSplat(splats: TestSplat[]): Uint8Array {
  const out = new Uint8Array(splats.length * 32)
  const v = new DataView(out.buffer)
  splats.forEach((s, i) => {
    const o = i * 32
    s.position.forEach((c, a) => v.setFloat32(o + a * 4, c, true))
    s.scale.forEach((c, a) => v.setFloat32(o + 12 + a * 4, c, true))
    s.color.forEach((c, a) => { out[o + 24 + a] = clampByte(c * 255) })
    out[o + 27] = clampByte(s.opacity * 255)
    unitQuaternion(s.rotation).forEach((c, a) => { out[o + 28 + a] = clampByte(c * 128 + 128) })
  })
  return out
}

/** Pack a unit quaternion (x, y, z, w) "smallest three", as SPZ version 3 stores it. */
export function packSmallestThree(q: readonly number[]): number {
  let largest = 0
  for (let i = 1; i < 4; i++) if (Math.abs(q[i]) > Math.abs(q[largest])) largest = i
  const negate = q[largest] < 0 ? 1 : 0
  let comp = largest
  for (let i = 0; i < 4; i++) {
    if (i === largest) continue
    const negative = (q[i] < 0 ? 1 : 0) ^ negate
    const magnitude = Math.floor(511 * (Math.abs(q[i]) / Math.SQRT1_2) + 0.5)
    comp = comp * 1024 + ((negative << 9) | magnitude)
  }
  return comp
}

export interface SpzOptions {
  version: 2 | 3
  degree: number
  fractionalBits?: number
  /** Leave the bytes unpacked (no gzip). */
  raw?: boolean
}

/** An SPZ file (gzip-packed unless `raw`). */
export function spzFile(splats: TestSplat[], opts: SpzOptions): Uint8Array {
  const n = splats.length
  const bits = opts.fractionalBits ?? 12
  const K = shCoefficients(opts.degree)
  const rotationBytes = opts.version >= 3 ? 4 : 3
  const total = 16 + n * (9 + 1 + 3 + 3 + rotationBytes + K * 3)
  const out = new Uint8Array(total)
  const v = new DataView(out.buffer)
  v.setUint32(0, 0x5053474e, true)
  v.setUint32(4, opts.version, true)
  v.setUint32(8, n, true)
  v.setUint8(12, opts.degree)
  v.setUint8(13, bits)
  let o = 16
  for (const s of splats) {
    for (const c of s.position) {
      const f = Math.round(c * 2 ** bits) & 0xffffff
      out[o++] = f & 0xff; out[o++] = (f >> 8) & 0xff; out[o++] = (f >> 16) & 0xff
    }
  }
  for (const s of splats) out[o++] = clampByte(s.opacity * 255)
  for (const s of splats) for (const c of s.color) out[o++] = clampByte((((c - 0.5) / SH_C0) * 0.15 + 0.5) * 255)
  for (const s of splats) for (const c of s.scale) out[o++] = clampByte((Math.log(c) + 10) * 16)
  for (const s of splats) {
    const [w, x, y, z] = unitQuaternion(s.rotation)
    if (opts.version >= 3) {
      v.setUint32(o, packSmallestThree([x, y, z, w]), true)
      o += 4
    } else {
      const sign = w < 0 ? -1 : 1
      for (const c of [x * sign, y * sign, z * sign]) out[o++] = clampByte((c + 1) * 127.5)
    }
  }
  for (const s of splats) for (let k = 0; k < K * 3; k++) out[o++] = clampByte(s.sh[k] * 128 + 128)
  return opts.raw ? out : new Uint8Array(gzipSync(out))
}

/** `count` splats spread through a box, with every attribute varied, deterministic from `seed`. */
export function testSplats(count: number, degree: number, seed = 1): TestSplat[] {
  let s = seed >>> 0 || 1
  const rand = () => { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296 }
  const K = shCoefficients(degree)
  return Array.from({ length: count }, () => ({
    position: [rand() * 8 - 4, rand() * 3, rand() * 6 - 3] as [number, number, number],
    scale: [0.01 + rand() * 0.2, 0.01 + rand() * 0.2, 0.01 + rand() * 0.2] as [number, number, number],
    rotation: [rand() * 2 - 1, rand() * 2 - 1, rand() * 2 - 1, rand() * 2 - 1] as [number, number, number, number],
    opacity: 0.05 + rand() * 0.9,
    color: [rand(), rand(), rand()] as [number, number, number],
    sh: Array.from({ length: K * 3 }, () => (rand() * 2 - 1) * 0.6),
  }))
}

/** A Blob of `bytes` (what a File is to the readers). */
export function blobOf(bytes: Uint8Array): Blob {
  return new Blob([bytes as Uint8Array<ArrayBuffer>])
}
