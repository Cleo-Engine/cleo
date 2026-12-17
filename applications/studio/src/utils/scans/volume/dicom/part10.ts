// A DICOM file (Part 10): the 128-byte preamble and "DICM", the file meta group (explicit little endian), then the data
// set in the transfer syntax the meta names. Only the elements a volume needs are read: the image's geometry, its
// pixels and how to scale them, its series, the windows it suggests. Every other element (the patient's, the study's,
// the institution's) is stepped over without its value ever being decoded, so none of it reaches anything Cleo keeps.

/** The tags read, by name. Nothing outside this list is decoded. */
export const DICOM_TAGS = {
  transferSyntax: 0x00020010,
  sopClass: 0x00080016,
  modality: 0x00080060,
  sliceThickness: 0x00180050,
  seriesUid: 0x0020000e,
  seriesNumber: 0x00200011,
  instanceNumber: 0x00200013,
  imagePosition: 0x00200032,
  imageOrientation: 0x00200037,
  samplesPerPixel: 0x00280002,
  photometric: 0x00280004,
  frames: 0x00280008,
  rows: 0x00280010,
  columns: 0x00280011,
  pixelSpacing: 0x00280030,
  bitsAllocated: 0x00280100,
  bitsStored: 0x00280101,
  highBit: 0x00280102,
  pixelRepresentation: 0x00280103,
  burnedIn: 0x00280301,
  windowCentre: 0x00281050,
  windowWidth: 0x00281051,
  rescaleIntercept: 0x00281052,
  rescaleSlope: 0x00281053,
  windowExplanation: 0x00281055,
  pixelData: 0x7fe00010,
} as const

const WANTED = new Set<number>(Object.values(DICOM_TAGS))

/** The transfer syntaxes read: their pixel coding. */
export type PixelCoding = 'native' | 'rle' | 'jpegBaseline' | 'jpegLossless' | 'jpegLs' | 'jpeg2000'

const SYNTAXES: Readonly<Record<string, { explicit: boolean; little: boolean; deflated?: boolean; coding: PixelCoding }>> = {
  '1.2.840.10008.1.2': { explicit: false, little: true, coding: 'native' },
  '1.2.840.10008.1.2.1': { explicit: true, little: true, coding: 'native' },
  '1.2.840.10008.1.2.1.99': { explicit: true, little: true, deflated: true, coding: 'native' },
  '1.2.840.10008.1.2.2': { explicit: true, little: false, coding: 'native' },
  '1.2.840.10008.1.2.5': { explicit: true, little: true, coding: 'rle' },
  '1.2.840.10008.1.2.4.50': { explicit: true, little: true, coding: 'jpegBaseline' },
  '1.2.840.10008.1.2.4.51': { explicit: true, little: true, coding: 'jpegBaseline' },
  '1.2.840.10008.1.2.4.57': { explicit: true, little: true, coding: 'jpegLossless' },
  '1.2.840.10008.1.2.4.70': { explicit: true, little: true, coding: 'jpegLossless' },
  '1.2.840.10008.1.2.4.80': { explicit: true, little: true, coding: 'jpegLs' },
  '1.2.840.10008.1.2.4.81': { explicit: true, little: true, coding: 'jpegLs' },
  '1.2.840.10008.1.2.4.90': { explicit: true, little: true, coding: 'jpeg2000' },
  '1.2.840.10008.1.2.4.91': { explicit: true, little: true, coding: 'jpeg2000' },
}

/** The image a DICOM file holds, as far as a volume needs it. */
export interface DicomImage {
  /** The read values, by tag (strings split on '\', numbers parsed). */
  values: Map<number, string[]>
  coding: PixelCoding
  little: boolean
  /** The pixel data: one stretch (native), or a frame's fragments (encapsulated). */
  pixels: Uint8Array | null
  fragments: Uint8Array[] | null
}

/** Whether `bytes` are a DICOM file (the "DICM" after the preamble). */
export function isDicom(bytes: Uint8Array): boolean {
  return bytes.length >= 132 && bytes[128] === 0x44 && bytes[129] === 0x49 && bytes[130] === 0x43 && bytes[131] === 0x4d
}

const LONG_VRS = new Set(['OB', 'OD', 'OF', 'OL', 'OV', 'OW', 'SQ', 'SV', 'UC', 'UN', 'UR', 'UT', 'UV'])
/** VRs whose value is text: the only ones whose value is decoded (and only for the wanted tags). */
const TEXT_VRS = new Set(['AE', 'AS', 'CS', 'DA', 'DS', 'DT', 'IS', 'LO', 'LT', 'PN', 'SH', 'ST', 'TM', 'UC', 'UI', 'UR', 'UT'])
/** Implicit VR: the VR of each wanted tag (the dictionary, for the few that matter). */
const IMPLICIT_VR: Readonly<Record<number, string>> = {
  [DICOM_TAGS.sopClass]: 'UI', [DICOM_TAGS.modality]: 'CS', [DICOM_TAGS.sliceThickness]: 'DS', [DICOM_TAGS.seriesUid]: 'UI',
  [DICOM_TAGS.seriesNumber]: 'IS', [DICOM_TAGS.instanceNumber]: 'IS', [DICOM_TAGS.imagePosition]: 'DS', [DICOM_TAGS.imageOrientation]: 'DS',
  [DICOM_TAGS.samplesPerPixel]: 'US', [DICOM_TAGS.photometric]: 'CS', [DICOM_TAGS.frames]: 'IS', [DICOM_TAGS.rows]: 'US',
  [DICOM_TAGS.columns]: 'US', [DICOM_TAGS.pixelSpacing]: 'DS', [DICOM_TAGS.bitsAllocated]: 'US', [DICOM_TAGS.bitsStored]: 'US',
  [DICOM_TAGS.highBit]: 'US', [DICOM_TAGS.pixelRepresentation]: 'US', [DICOM_TAGS.burnedIn]: 'CS', [DICOM_TAGS.windowCentre]: 'DS',
  [DICOM_TAGS.windowWidth]: 'DS', [DICOM_TAGS.rescaleIntercept]: 'DS', [DICOM_TAGS.rescaleSlope]: 'DS', [DICOM_TAGS.windowExplanation]: 'LO',
  [DICOM_TAGS.pixelData]: 'OW',
}

const UNDEFINED = 0xffffffff
const ITEM = 0xfffee000, ITEM_END = 0xfffee00d, SEQUENCE_END = 0xfffee0dd

/** Read a DICOM file's image (its wanted elements and its pixel data). */
export async function readDicom(file: Uint8Array): Promise<DicomImage> {
  if (!isDicom(file)) throw new Error('Not a DICOM file (no "DICM" after its preamble)')
  const values = new Map<number, string[]>()
  // The file meta group: explicit VR little endian always.
  let at = 132
  const meta = new DataView(file.buffer, file.byteOffset, file.byteLength)
  while (at + 8 <= file.length && meta.getUint16(at, true) === 0x0002) {
    const r = readElement(file, at, true, true)
    if (r.tag === DICOM_TAGS.transferSyntax) values.set(r.tag, [text(file, r.value, r.length)])
    at = r.next
  }
  const uid = values.get(DICOM_TAGS.transferSyntax)?.[0] ?? '1.2.840.10008.1.2.1'
  const syntax = SYNTAXES[uid]
  if (!syntax) throw new Error(/^1\.2\.840\.10008\.1\.2\.4\.20[123]$/.test(uid) ? 'High-throughput JPEG 2000 DICOM is not supported yet' : `DICOM transfer syntax ${uid} is not supported`)
  if (!syntax.little) throw new Error('Big-endian DICOM (a retired transfer syntax) is not supported')
  let data = file, start = at
  if (syntax.deflated) { data = await inflateRaw(file.subarray(at)); start = 0 }

  let pixels: Uint8Array | null = null, fragments: Uint8Array[] | null = null
  at = start
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
  while (at + 8 <= data.length) {
    const r = readElement(data, at, syntax.explicit, syntax.little)
    if (r.tag === DICOM_TAGS.pixelData) {
      if (r.length === UNDEFINED) fragments = readFragments(data, r.value, view)
      else pixels = data.subarray(r.value, r.value + r.length)
      break
    }
    if (WANTED.has(r.tag) && r.length !== UNDEFINED) values.set(r.tag, decodeValue(data, r, view, syntax.little))
    at = r.next
  }
  return { values, coding: syntax.coding, little: syntax.little, pixels, fragments }
}

interface Element {
  tag: number
  vr: string
  /** Where its value starts, and its length (UNDEFINED for a sequence or encapsulated pixels). */
  value: number
  length: number
  /** Where the next element starts. */
  next: number
}

function readElement(bytes: Uint8Array, at: number, explicit: boolean, little: boolean): Element {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const tag = ((view.getUint16(at, little) << 16) | view.getUint16(at + 2, little)) >>> 0
  // Items and delimiters have no VR, whatever the syntax.
  if (tag === ITEM || tag === ITEM_END || tag === SEQUENCE_END) {
    const length = view.getUint32(at + 4, little)
    return { tag, vr: '', value: at + 8, length, next: at + 8 + (length === UNDEFINED ? 0 : length) }
  }
  let vr: string, length: number, value: number
  if (explicit) {
    vr = String.fromCharCode(bytes[at + 4], bytes[at + 5])
    if (LONG_VRS.has(vr)) { length = view.getUint32(at + 8, little); value = at + 12 }
    else { length = view.getUint16(at + 6, little); value = at + 8 }
  } else {
    vr = IMPLICIT_VR[tag] ?? 'UN'
    length = view.getUint32(at + 4, little)
    value = at + 8
  }
  if (length !== UNDEFINED) return { tag, vr, value, length, next: value + length }
  if (tag === DICOM_TAGS.pixelData) return { tag, vr, value, length, next: value }
  // A sequence (or an item) of undefined length: step over its items to its end. An unknown (UN) one of undefined
  // length is a sequence written in implicit VR, whatever the file's syntax.
  return { tag, vr, value, length, next: skipUndefined(bytes, value, explicit && vr !== 'UN', little) }
}

/** Where a sequence of undefined length ends: after its delimiter, stepping over its items and anything nested. */
function skipUndefined(bytes: Uint8Array, at: number, explicit: boolean, little: boolean): number {
  while (at + 8 <= bytes.length) {
    const r = readElement(bytes, at, explicit, little)
    if (r.tag === SEQUENCE_END) return r.value
    if (r.tag === ITEM) {
      if (r.length !== UNDEFINED) { at = r.next; continue }
      // An item of undefined length: its elements, to its delimiter.
      let inner = r.value
      while (inner + 8 <= bytes.length) {
        const e = readElement(bytes, inner, explicit, little)
        inner = e.next
        if (e.tag === ITEM_END) break
      }
      at = inner
      continue
    }
    at = r.next
  }
  return bytes.length
}

/** Encapsulated pixel data: the offset table item, then the fragments, to the sequence's end. */
function readFragments(bytes: Uint8Array, at: number, view: DataView): Uint8Array[] {
  const out: Uint8Array[] = []
  let first = true
  while (at + 8 <= bytes.length) {
    const tag = ((view.getUint16(at, true) << 16) | view.getUint16(at + 2, true)) >>> 0
    const length = view.getUint32(at + 4, true)
    if (tag === SEQUENCE_END) break
    if (tag !== ITEM) throw new Error('The DICOM file\'s compressed pixels are damaged')
    if (!first) out.push(bytes.subarray(at + 8, at + 8 + length))
    first = false
    at += 8 + length
  }
  return out
}

function text(bytes: Uint8Array, at: number, length: number): string {
  let s = ''
  for (let i = 0; i < length; i++) s += String.fromCharCode(bytes[at + i])
  return s.replace(/[\0 ]+$/, '').trim()
}

function decodeValue(bytes: Uint8Array, r: Element, view: DataView, little: boolean): string[] {
  if (TEXT_VRS.has(r.vr)) return text(bytes, r.value, r.length).split('\\').map(s => s.trim())
  switch (r.vr) {
    case 'US': return Array.from({ length: r.length / 2 }, (_, i) => String(view.getUint16(r.value + i * 2, little)))
    case 'SS': return Array.from({ length: r.length / 2 }, (_, i) => String(view.getInt16(r.value + i * 2, little)))
    case 'UL': return Array.from({ length: r.length / 4 }, (_, i) => String(view.getUint32(r.value + i * 4, little)))
    case 'SL': return Array.from({ length: r.length / 4 }, (_, i) => String(view.getInt32(r.value + i * 4, little)))
    case 'FL': return Array.from({ length: r.length / 4 }, (_, i) => String(view.getFloat32(r.value + i * 4, little)))
    case 'FD': return Array.from({ length: r.length / 8 }, (_, i) => String(view.getFloat64(r.value + i * 8, little)))
    default: return [text(bytes, r.value, r.length)]
  }
}

async function inflateRaw(bytes: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([bytes as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate-raw'))
  return new Uint8Array(await new Response(stream).arrayBuffer())
}

/** A wanted value as a number (NaN when absent). */
export function numberOf(image: DicomImage, tag: number, index = 0): number {
  const v = image.values.get(tag)?.[index]
  return v === undefined || v === '' ? NaN : Number(v)
}

/** A wanted value's numbers. */
export function numbersOf(image: DicomImage, tag: number): number[] {
  return (image.values.get(tag) ?? []).map(Number)
}

/** A wanted value as text ('' when absent). */
export function textOf(image: DicomImage, tag: number): string {
  return image.values.get(tag)?.join('\\') ?? ''
}
