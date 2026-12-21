// NRRD (.nrrd with its voxels after the header, .nhdr with them in a file of their own): a text header, then the
// voxels raw or gzipped. The orientation is the header's space directions and origin, in the space it names (turned
// into the patient frame, left-posterior-superior). A segmentation saved as NRRD names its labels in key=value lines
// (Segment0_Name, Segment0_LabelValue, Segment0_Color).

import type { VolumeLabel } from 'cleo/volumeScans/container'
import { labelColour, srgbToLinear } from 'cleo/volumeScans/container'
import { ELEMENT_BYTES, inflate, isGzip, readElements, rescale, type ElementType } from './bytes'

/** A NRRD header read. */
export interface NrrdHeader {
  fields: Map<string, string>
  keys: Map<string, string>
  /** Where the voxels start in the same file (attached), or -1 when they are in another (`data file`). */
  dataStart: number
}

/** A NRRD image read. */
export interface NrrdImage {
  dims: [number, number, number]
  spacing: [number, number, number]
  toPatient: number[]
  values: ArrayLike<number> & { length: number }
  integer: boolean
  /** Labels the header names (a segmentation). */
  labels: VolumeLabel[]
  /** Whether the header says it is a segmentation. */
  segmentation: boolean
}

const TYPES: Readonly<Record<string, ElementType>> = {
  'signed char': 'i8', 'int8': 'i8', 'int8_t': 'i8',
  'uchar': 'u8', 'unsigned char': 'u8', 'uint8': 'u8', 'uint8_t': 'u8',
  'short': 'i16', 'short int': 'i16', 'signed short': 'i16', 'signed short int': 'i16', 'int16': 'i16', 'int16_t': 'i16',
  'ushort': 'u16', 'unsigned short': 'u16', 'unsigned short int': 'u16', 'uint16': 'u16', 'uint16_t': 'u16',
  'int': 'i32', 'signed int': 'i32', 'int32': 'i32', 'int32_t': 'i32',
  'uint': 'u32', 'unsigned int': 'u32', 'uint32': 'u32', 'uint32_t': 'u32',
  'longlong': 'i64', 'long long': 'i64', 'int64': 'i64', 'int64_t': 'i64',
  'ulonglong': 'u64', 'unsigned long long': 'u64', 'uint64': 'u64', 'uint64_t': 'u64',
  'float': 'f32', 'double': 'f64',
}

/** Whether `bytes` start as a NRRD header does. */
export function isNrrd(bytes: Uint8Array): boolean {
  return bytes.length > 8 && String.fromCharCode(...bytes.subarray(0, 4)) === 'NRRD'
}

/** Read a NRRD header from the start of `bytes`. */
export function readNrrdHeader(bytes: Uint8Array): NrrdHeader {
  if (!isNrrd(bytes)) throw new Error('Not a NRRD file')
  const fields = new Map<string, string>(), keys = new Map<string, string>()
  let at = 0, dataStart = -1
  while (at < bytes.length) {
    let end = at
    while (end < bytes.length && bytes[end] !== 0x0a) end++
    const line = new TextDecoder().decode(bytes.subarray(at, end)).replace(/\r$/, '')
    at = end + 1
    if (line === '') { dataStart = at; break }
    if (line.startsWith('#') || line.startsWith('NRRD')) continue
    const kv = line.indexOf(':=')
    const f = line.indexOf(': ')
    if (kv >= 0 && (f < 0 || kv < f)) keys.set(line.slice(0, kv).trim(), line.slice(kv + 2).trim())
    else if (f >= 0) fields.set(line.slice(0, f).trim().toLowerCase(), line.slice(f + 2).trim())
  }
  if (fields.has('data file') || fields.has('datafile')) dataStart = -1
  return { fields, keys, dataStart }
}

/** The file a detached header's voxels are in (its `data file` field), or null when they follow the header. */
export function nrrdDataFile(header: NrrdHeader): string | null {
  const name = header.fields.get('data file') ?? header.fields.get('datafile')
  if (!name) return null
  if (/^LIST\b/.test(name) || /%/.test(name)) throw new Error('A NRRD whose voxels are spread over several files is not supported')
  return name.trim()
}

/** A NRRD image from its header and the bytes of its voxels (the rest of the same file, or its data file). */
export async function readNrrd(header: NrrdHeader, data: Uint8Array): Promise<NrrdImage> {
  const f = header.fields
  const type = TYPES[(f.get('type') ?? '').toLowerCase()]
  if (!type) throw new Error(`NRRD type "${f.get('type')}" is not supported`)
  const dimension = Number(f.get('dimension') ?? '0')
  const sizes = (f.get('sizes') ?? '').split(/\s+/).map(Number)
  if (sizes.length !== dimension || sizes.some(s => !(s > 0))) throw new Error('The NRRD header\'s sizes are damaged')
  // A non-spatial first axis (a segmentation's layers, a vector's parts) is refused; a single layer passes.
  const kinds = (f.get('kinds') ?? '').split(/\s+/)
  let spatial = sizes.map((_, i) => i)
  if (dimension === 4) {
    const nonSpatial = kinds.findIndex(k => /list|vector|point|covariant|domain-none|none|^-$/.test(k) && !/space|domain$/.test(k))
    if (nonSpatial >= 0 && sizes[nonSpatial] === 1) spatial = spatial.filter(i => i !== nonSpatial)
    else throw new Error('A NRRD with more than three axes (layers, or a time series) is not supported')
  } else if (dimension < 2 || dimension > 4) throw new Error(`A ${dimension}-axis NRRD is not a volume`)
  const dims = [sizes[spatial[0]], sizes[spatial[1]], spatial.length > 2 ? sizes[spatial[2]] : 1] as [number, number, number]

  // Directions and origin, in the space the header names (millimetres).
  const vectors = (f.get('space directions') ?? '').match(/\([^)]*\)|none/g) ?? []
  const directions: number[][] = []
  for (const v of vectors) if (v !== 'none') directions.push(v.slice(1, -1).split(',').map(Number))
  const spacings = (f.get('spacings') ?? '').split(/\s+/).map(Number).filter(n => Number.isFinite(n))
  while (directions.length < 3) {
    const a = directions.length
    const s = spacings[a] ?? 1
    directions.push([a === 0 ? s : 0, a === 1 ? s : 0, a === 2 ? s : 0])
  }
  const origin = (f.get('space origin') ?? '(0,0,0)').replace(/[()]/g, '').split(',').map(Number)
  const space = (f.get('space') ?? 'left-posterior-superior').toLowerCase()
  // Right-anterior spaces have x and y the other way round from the patient frame kept.
  const flip = /^(ras|right-anterior-superior|scanner-xyz|3d-right-handed)$/.test(space) ? -1 : 1
  const col = (d: number[]) => [d[0] * flip, d[1] * flip, d[2] ?? 0, 0]
  const toPatient = [...col(directions[0]), ...col(directions[1]), ...col(directions[2]),
    (origin[0] || 0) * flip, (origin[1] || 0) * flip, origin[2] || 0, 1]
  const spacing = [0, 1, 2].map(c => Math.hypot(toPatient[c * 4], toPatient[c * 4 + 1], toPatient[c * 4 + 2]) || 1) as [number, number, number]

  // The voxels.
  const encoding = (f.get('encoding') ?? 'raw').toLowerCase()
  let raw: Uint8Array
  if (encoding === 'raw') raw = data
  else if (encoding === 'gzip' || encoding === 'gz') raw = isGzip(data) ? await inflate(data, 'gzip') : data
  else if (encoding === 'ascii' || encoding === 'text' || encoding === 'txt') {
    const numbers = new TextDecoder().decode(data).trim().split(/\s+/).map(Number)
    const values = Float32Array.from(numbers)
    return finish(values, true)
  } else throw new Error(`NRRD encoding "${encoding}" is not supported`)
  const count = dims[0] * dims[1] * dims[2]
  if (raw.byteLength < count * ELEMENT_BYTES[type]) throw new Error('The NRRD file is cut short')
  const little = (f.get('endian') ?? 'little').toLowerCase() !== 'big'
  // Byte skip: some headers put the voxels at the end of the data file (byte skip -1).
  const skip = Number(f.get('byte skip') ?? '0')
  const start = skip === -1 ? raw.byteLength - count * ELEMENT_BYTES[type] : Math.max(0, skip)
  const values = readElements(raw, start, count, type, little)
  return finish(values, type !== 'f32' && type !== 'f64')

  function finish(values: ArrayLike<number> & { length: number }, integer: boolean): NrrdImage {
    const scaled = rescale(values, 1, 0)
    // A segmentation: its segments' names, values and colours (display-encoded in the header).
    const labels: VolumeLabel[] = []
    for (let s = 0; s < 1000; s++) {
      const name = header.keys.get(`Segment${s}_Name`)
      if (name === undefined) break
      const value = Number(header.keys.get(`Segment${s}_LabelValue`) ?? s + 1)
      if (!(value >= 1 && value <= 255) || labels.some(l => l.value === value)) continue
      const colour = (header.keys.get(`Segment${s}_Color`) ?? '').split(/\s+/).map(Number)
      labels.push({
        value, name,
        colour: colour.length >= 3 && colour.every(c => c >= 0 && c <= 1) ? [srgbToLinear(colour[0]), srgbToLinear(colour[1]), srgbToLinear(colour[2])] : labelColour(value),
      })
    }
    return { dims, spacing, toPatient, values: scaled, integer, labels, segmentation: labels.length > 0 }
  }
}
