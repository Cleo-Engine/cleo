import { gzipSync } from 'node:zlib'

// Volume scan files built byte by byte, for the readers' tests: NIfTI-1, NRRD (attached, detached, gzipped, a
// segmentation), DICOM (explicit and implicit VR, native, RLE and lossless JPEG pixels, a nested sequence to step
// over) and the two encoders those pixel codings need. Nothing is kept on disk: every test makes the bytes it reads.

/** A File as a dropped folder gives it: with its path inside the folder. */
export function fileOf(bytes: Uint8Array | string, name: string, relativePath?: string): File {
  const file = new File([typeof bytes === 'string' ? bytes : (bytes as BlobPart)], name.replace(/^.*\//, ''))
  if (relativePath) Object.defineProperty(file, 'relativePath', { value: relativePath })
  return file
}

export function gzip(bytes: Uint8Array): Uint8Array { return new Uint8Array(gzipSync(bytes)) }

// --- NIfTI ----------------------------------------------------------------------------------------------------------

export interface NiftiSpec {
  dims: [number, number, number]
  /** Values, x fastest; written as the datatype. */
  values: ArrayLike<number>
  datatype?: 2 | 4 | 16 | 512
  /** The sform's three rows (RAS millimetres), or none for a plain voxel-size header. */
  sform?: [number[], number[], number[]]
  pixdim?: [number, number, number]
  intent?: number
  slope?: number
  intercept?: number
  /** A description: the free text a header carries (never read into an asset). */
  description?: string
}

export function niftiBytes(spec: NiftiSpec): Uint8Array {
  const datatype = spec.datatype ?? 4
  const size = datatype === 2 ? 1 : datatype === 16 ? 4 : 2
  const count = spec.dims[0] * spec.dims[1] * spec.dims[2]
  const out = new Uint8Array(352 + count * size)
  const v = new DataView(out.buffer)
  v.setInt32(0, 348, true)
  const dim = [3, ...spec.dims, 1, 1, 1, 1]
  dim.forEach((d, k) => v.setInt16(40 + k * 2, d, true))
  v.setInt16(68, spec.intent ?? 0, true)
  v.setInt16(70, datatype, true)
  v.setInt16(72, size * 8, true)
  const pix = [1, ...(spec.pixdim ?? [1, 1, 1]), 1, 1, 1, 1]
  pix.forEach((p, k) => v.setFloat32(76 + k * 4, p, true))
  v.setFloat32(108, 352, true)
  v.setFloat32(112, spec.slope ?? 1, true)
  v.setFloat32(116, spec.intercept ?? 0, true)
  out[123] = 2 // millimetres
  const text = spec.description ?? ''
  for (let i = 0; i < Math.min(79, text.length); i++) out[148 + i] = text.charCodeAt(i)
  if (spec.sform) {
    v.setInt16(254, 1, true)
    spec.sform.forEach((row, r) => row.forEach((x, c) => v.setFloat32(280 + r * 16 + c * 4, x, true)))
  }
  out.set([0x6e, 0x2b, 0x31, 0], 344)
  for (let i = 0; i < count; i++) {
    const at = 352 + i * size, x = spec.values[i]
    if (datatype === 2) out[at] = x
    else if (datatype === 4) v.setInt16(at, x, true)
    else if (datatype === 512) v.setUint16(at, x, true)
    else v.setFloat32(at, x, true)
  }
  return out
}

// --- NRRD -----------------------------------------------------------------------------------------------------------

export function nrrdBytes(fields: Record<string, string>, keys: Record<string, string>, data: Uint8Array | null): Uint8Array {
  const lines = ['NRRD0004', ...Object.entries(fields).map(([k, v]) => `${k}: ${v}`), ...Object.entries(keys).map(([k, v]) => `${k}:=${v}`), '', '']
  const head = new TextEncoder().encode(lines.join('\n'))
  if (!data) return head
  const out = new Uint8Array(head.length + data.length)
  out.set(head, 0)
  out.set(data, head.length)
  return out
}

export function int16Bytes(values: ArrayLike<number>): Uint8Array {
  const out = new Uint8Array(values.length * 2)
  const v = new DataView(out.buffer)
  for (let i = 0; i < values.length; i++) v.setInt16(i * 2, values[i], true)
  return out
}

// --- DICOM ----------------------------------------------------------------------------------------------------------

export interface DicomSpec {
  rows: number
  columns: number
  /** Stored samples, x fastest. */
  samples: ArrayLike<number>
  position?: [number, number, number]
  orientation?: [number, number, number, number, number, number]
  pixelSpacing?: [number, number]
  slope?: number
  intercept?: number
  signed?: boolean
  bitsStored?: number
  modality?: string
  seriesUid?: string
  instance?: number
  window?: [number, number]
  burnedIn?: boolean
  /** Written in the file, never to be read into an asset. */
  patientName?: string
  implicit?: boolean
  coding?: 'native' | 'rle' | 'jpegLossless'
}

const ELEMENTS = {
  sopClass: [0x0008, 0x0016, 'UI'], modality: [0x0008, 0x0060, 'CS'], referenced: [0x0008, 0x1115, 'SQ'],
  referencedUid: [0x0008, 0x1150, 'UI'], patientName: [0x0010, 0x0010, 'PN'], patientId: [0x0010, 0x0020, 'LO'],
  sliceThickness: [0x0018, 0x0050, 'DS'], seriesUid: [0x0020, 0x000e, 'UI'], seriesNumber: [0x0020, 0x0011, 'IS'],
  instance: [0x0020, 0x0013, 'IS'], position: [0x0020, 0x0032, 'DS'], orientation: [0x0020, 0x0037, 'DS'],
  samplesPerPixel: [0x0028, 0x0002, 'US'], photometric: [0x0028, 0x0004, 'CS'], rows: [0x0028, 0x0010, 'US'],
  columns: [0x0028, 0x0011, 'US'], pixelSpacing: [0x0028, 0x0030, 'DS'], bitsAllocated: [0x0028, 0x0100, 'US'],
  bitsStored: [0x0028, 0x0101, 'US'], highBit: [0x0028, 0x0102, 'US'], pixelRepresentation: [0x0028, 0x0103, 'US'],
  burnedIn: [0x0028, 0x0301, 'CS'], windowCentre: [0x0028, 0x1050, 'DS'], windowWidth: [0x0028, 0x1051, 'DS'],
  intercept: [0x0028, 0x1052, 'DS'], slope: [0x0028, 0x1053, 'DS'],
} as const

class Writer {
  private chunks: number[] = []
  constructor(private readonly explicit: boolean) {}
  u16(v: number) { this.chunks.push(v & 0xff, (v >> 8) & 0xff) }
  u32(v: number) { this.u16(v & 0xffff); this.u16((v >>> 16) & 0xffff) }
  raw(bytes: ArrayLike<number>) { for (let i = 0; i < bytes.length; i++) this.chunks.push(bytes[i]) }
  element(group: number, element: number, vr: string, value: Uint8Array) {
    const padded = value.length % 2 ? new Uint8Array([...value, vr === 'UI' ? 0 : vr === 'OB' ? 0 : 0x20]) : value
    this.u16(group); this.u16(element)
    if (this.explicit) {
      this.raw([vr.charCodeAt(0), vr.charCodeAt(1)])
      if (['OB', 'OW', 'SQ', 'UN', 'UT'].includes(vr)) { this.u16(0); this.u32(padded.length) } else this.u16(padded.length)
    } else this.u32(padded.length)
    this.raw(padded)
  }
  text(name: keyof typeof ELEMENTS, value: string) {
    const [g, e, vr] = ELEMENTS[name]
    this.element(g, e, vr, new TextEncoder().encode(value))
  }
  us(name: keyof typeof ELEMENTS, value: number) {
    const [g, e] = ELEMENTS[name]
    this.element(g, e, 'US', new Uint8Array([value & 0xff, (value >> 8) & 0xff]))
  }
  bytes() { return new Uint8Array(this.chunks) }
}

/** A DICOM file of one slice. */
export function dicomBytes(spec: DicomSpec): Uint8Array {
  const coding = spec.coding ?? 'native'
  const syntax = spec.implicit ? '1.2.840.10008.1.2' : coding === 'rle' ? '1.2.840.10008.1.2.5' : coding === 'jpegLossless' ? '1.2.840.10008.1.2.4.70' : '1.2.840.10008.1.2.1'
  const meta = new Writer(true)
  meta.element(0x0002, 0x0010, 'UI', new TextEncoder().encode(syntax))
  const w = new Writer(!spec.implicit)
  w.text('sopClass', '1.2.840.10008.5.1.4.1.1.2')
  w.text('modality', spec.modality ?? 'CT')
  // A sequence of undefined length, an item of undefined length in it, holding a name: stepped over, never read.
  w.u16(0x0008); w.u16(0x1115)
  if (!spec.implicit) { w.raw([0x53, 0x51]); w.u16(0) }
  w.u32(0xffffffff)
  w.u16(0xfffe); w.u16(0xe000); w.u32(0xffffffff)
  w.text('referencedUid', '1.2.3.4')
  w.text('patientName', 'Nested^Secret')
  w.u16(0xfffe); w.u16(0xe00d); w.u32(0)
  w.u16(0xfffe); w.u16(0xe0dd); w.u32(0)
  w.text('patientName', spec.patientName ?? 'Anonymous')
  w.text('patientId', 'ID-0042')
  w.text('sliceThickness', '2')
  w.text('seriesUid', spec.seriesUid ?? '1.2.826.0.1.1')
  w.text('seriesNumber', '3')
  w.text('instance', String(spec.instance ?? 1))
  w.text('position', (spec.position ?? [0, 0, 0]).join('\\'))
  w.text('orientation', (spec.orientation ?? [1, 0, 0, 0, 1, 0]).join('\\'))
  w.us('samplesPerPixel', 1)
  w.text('photometric', 'MONOCHROME2')
  w.us('rows', spec.rows)
  w.us('columns', spec.columns)
  w.text('pixelSpacing', (spec.pixelSpacing ?? [1, 1]).join('\\'))
  w.us('bitsAllocated', 16)
  w.us('bitsStored', spec.bitsStored ?? 16)
  w.us('highBit', (spec.bitsStored ?? 16) - 1)
  w.us('pixelRepresentation', spec.signed ? 1 : 0)
  if (spec.burnedIn) w.text('burnedIn', 'YES')
  if (spec.window) { w.text('windowCentre', String(spec.window[0])); w.text('windowWidth', String(spec.window[1])) }
  w.text('intercept', String(spec.intercept ?? 0))
  w.text('slope', String(spec.slope ?? 1))
  const samples = new Uint16Array(spec.rows * spec.columns)
  for (let i = 0; i < samples.length; i++) samples[i] = spec.samples[i] & 0xffff
  if (coding === 'native') {
    w.element(0x7fe0, 0x0010, 'OW', new Uint8Array(samples.buffer))
  } else {
    const frame = coding === 'rle' ? rleEncode16(samples) : jpegLosslessEncode(samples, spec.columns, spec.rows, 16)
    w.u16(0x7fe0); w.u16(0x0010)
    w.raw([0x4f, 0x42]); w.u16(0); w.u32(0xffffffff)
    w.u16(0xfffe); w.u16(0xe000); w.u32(0)
    const padded = frame.length % 2 ? new Uint8Array([...frame, 0]) : frame
    w.u16(0xfffe); w.u16(0xe000); w.u32(padded.length); w.raw(padded)
    w.u16(0xfffe); w.u16(0xe0dd); w.u32(0)
  }
  const head = new Uint8Array(132)
  head.set([0x44, 0x49, 0x43, 0x4d], 128)
  const m = meta.bytes(), d = w.bytes()
  const out = new Uint8Array(132 + m.length + d.length)
  out.set(head, 0); out.set(m, 132); out.set(d, 132 + m.length)
  return out
}

// --- RLE ------------------------------------------------------------------------------------------------------------

/** PackBits: runs of 3+ equal bytes replicated, the rest as literals. */
function packBits(bytes: Uint8Array): number[] {
  const out: number[] = []
  let i = 0
  while (i < bytes.length) {
    let run = 1
    while (i + run < bytes.length && run < 128 && bytes[i + run] === bytes[i]) run++
    if (run >= 3) { out.push((1 - run) & 0xff, bytes[i]); i += run; continue }
    let lit = 0
    while (i + lit < bytes.length && lit < 128 && !(i + lit + 2 < bytes.length && bytes[i + lit] === bytes[i + lit + 1] && bytes[i + lit] === bytes[i + lit + 2])) lit++
    out.push(lit - 1, ...bytes.subarray(i, i + lit))
    i += lit
  }
  return out
}

export function rleEncode16(samples: Uint16Array): Uint8Array {
  const hi = new Uint8Array(samples.length), lo = new Uint8Array(samples.length)
  for (let i = 0; i < samples.length; i++) { hi[i] = samples[i] >> 8; lo[i] = samples[i] & 0xff }
  const s0 = packBits(hi), s1 = packBits(lo)
  const pad = (a: number[]) => (a.length % 2 ? [...a, 0x80] : a)
  const a = pad(s0), b = pad(s1)
  const out = new Uint8Array(64 + a.length + b.length)
  const v = new DataView(out.buffer)
  v.setUint32(0, 2, true); v.setUint32(4, 64, true); v.setUint32(8, 64 + a.length, true)
  out.set(a, 64); out.set(b, 64 + a.length)
  return out
}

// --- Lossless JPEG --------------------------------------------------------------------------------------------------

/** Lossless JPEG (predictor 1, no point transform) with a flat Huffman table: every category a 5-bit code. */
export function jpegLosslessEncode(samples: Uint16Array, width: number, height: number, precision: number): Uint8Array {
  const out: number[] = [0xff, 0xd8]
  const segment = (marker: number, body: number[]) => out.push(0xff, marker, ((body.length + 2) >> 8) & 0xff, (body.length + 2) & 0xff, ...body)
  segment(0xc3, [precision, height >> 8, height & 0xff, width >> 8, width & 0xff, 1, 1, 0x11, 0])
  const counts = new Array(16).fill(0); counts[4] = 17
  segment(0xc4, [0x00, ...counts, ...Array.from({ length: 17 }, (_, k) => k)])
  segment(0xda, [1, 1, 0x00, 1, 0, 0])
  let acc = 0, bits = 0
  const put = (value: number, n: number) => {
    for (let b = n - 1; b >= 0; b--) {
      acc = (acc << 1) | ((value >> b) & 1)
      if (++bits === 8) { out.push(acc); if (acc === 0xff) out.push(0); acc = 0; bits = 0 }
    }
  }
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x
      const px = i === 0 ? 1 << (precision - 1) : y === 0 ? samples[i - 1] : x === 0 ? samples[i - width] : samples[i - 1]
      let diff = (samples[i] - px) & 0xffff
      if (diff > 32768) diff -= 65536
      if (diff === 32768) { put(16, 5); continue }
      const ssss = diff === 0 ? 0 : Math.floor(Math.log2(Math.abs(diff))) + 1
      put(ssss, 5)
      if (ssss > 0) put(diff >= 0 ? diff : diff + (1 << ssss) - 1, ssss)
    }
  }
  if (bits > 0) put((1 << (8 - bits)) - 1, 8 - bits)
  out.push(0xff, 0xd9)
  return new Uint8Array(out)
}
