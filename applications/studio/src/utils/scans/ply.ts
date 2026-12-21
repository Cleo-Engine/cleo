// PLY: a text header naming elements and their properties, then the elements' records one after another, as text
// or as little- or big-endian binary. A scan is its `vertex` element; a PLY with faces is a mesh (not a scan), and
// a vertex element carrying f_dc_0, scale_0, rot_0 and an opacity (`opacity`, or `opacity_linear`) is a Gaussian splat
// capture (splatFormats.ts reads
// those; here they can also be read as points, each centre with its base colour).
//
// Records are streamed: a window of the file at a time, decoded into the values of the properties asked for.

import { SH_C0 } from 'cleo/splats/sh'
import { ByteCursor, FileWindow } from './fileWindow'
import { PointBatchWriter, byte, type PointSource } from './batches'

export type PlyFormat = 'ascii' | 'binary_little_endian' | 'binary_big_endian'
export type PlyType = 'int8' | 'uint8' | 'int16' | 'uint16' | 'int32' | 'uint32' | 'float32' | 'float64'

const TYPES: Readonly<Record<string, PlyType>> = {
  char: 'int8', int8: 'int8', uchar: 'uint8', uint8: 'uint8',
  short: 'int16', int16: 'int16', ushort: 'uint16', uint16: 'uint16',
  int: 'int32', int32: 'int32', uint: 'uint32', uint32: 'uint32',
  float: 'float32', float32: 'float32', double: 'float64', float64: 'float64',
}

const TYPE_BYTES: Readonly<Record<PlyType, number>> = {
  int8: 1, uint8: 1, int16: 2, uint16: 2, int32: 4, uint32: 4, float32: 4, float64: 8,
}

/** A type as a small number, for the decode loop's switch. */
const TYPE_CODE: Readonly<Record<PlyType, number>> = {
  int8: 0, uint8: 1, int16: 2, uint16: 3, int32: 4, uint32: 5, float32: 6, float64: 7,
}

export interface PlyProperty {
  name: string
  type: PlyType
  /** Set on a list property: the type of its item count (`type` is then its items'). */
  countType?: PlyType
}

export interface PlyElement {
  name: string
  count: number
  properties: PlyProperty[]
  /** Bytes a binary record takes; null when a list makes it vary. */
  stride: number | null
}

export interface PlyHeader {
  format: PlyFormat
  elements: PlyElement[]
  /** Where the records start: the header's length in bytes, its last line break included. */
  headerBytes: number
  comments: string[]
}

/** The header at the start of `bytes`, which must hold all of it. */
export function parsePlyHeader(bytes: Uint8Array): PlyHeader {
  let text = ''
  for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode(...bytes.subarray(i, Math.min(bytes.length, i + 8192)))
  if (!/^ply\r?\n/.test(text)) throw new Error('Not a PLY file')
  const end = /(^|\n)end_header[ \t]*\r?\n/.exec(text)
  if (!end) throw new Error('The PLY header has no end_header')
  const headerBytes = end.index + end[0].length
  const lines = text.slice(0, end.index).split(/\r?\n/)
  let format: PlyFormat | null = null
  const elements: PlyElement[] = []
  const comments: string[] = []
  for (const raw of lines.slice(1)) {
    const line = raw.trim()
    if (!line) continue
    const words = line.split(/\s+/)
    switch (words[0]) {
      case 'format':
        if (words[1] !== 'ascii' && words[1] !== 'binary_little_endian' && words[1] !== 'binary_big_endian') throw new Error(`The PLY format "${words[1]}" is not one this reads`)
        format = words[1]
        break
      case 'comment':
      case 'obj_info':
        comments.push(line.slice(words[0].length).trim())
        break
      case 'element': {
        const count = Number(words[2])
        if (!words[1] || !(count >= 0)) throw new Error(`The PLY element line "${line}" is damaged`)
        elements.push({ name: words[1], count, properties: [], stride: 0 })
        break
      }
      case 'property': {
        const element = elements[elements.length - 1]
        if (!element) throw new Error('A PLY property comes before any element')
        if (words[1] === 'list') {
          const countType = TYPES[words[2]], type = TYPES[words[3]]
          if (!countType || !type || !words[4]) throw new Error(`The PLY property line "${line}" is damaged`)
          element.properties.push({ name: words[4], type, countType })
        } else {
          const type = TYPES[words[1]]
          if (!type || !words[2]) throw new Error(`The PLY property type in "${line}" is not one this reads`)
          element.properties.push({ name: words[2], type })
        }
        break
      }
      default:
        break
    }
  }
  if (!format) throw new Error('The PLY header has no format line')
  for (const e of elements) {
    e.stride = e.properties.some(p => p.countType) ? null : e.properties.reduce((s, p) => s + TYPE_BYTES[p.type], 0)
  }
  return { format, elements, headerBytes, comments }
}

/** Read a PLY file's header (it may run to a few megabytes of comments, never more). */
export async function readPlyHeader(win: FileWindow): Promise<PlyHeader> {
  for (const length of [65536, 4 << 20]) {
    const bytes = await win.readRange(0, Math.min(length, win.size))
    const text = String.fromCharCode(...bytes.subarray(0, Math.min(bytes.length, 4)))
    if (!text.startsWith('ply')) throw new Error('Not a PLY file')
    try {
      return parsePlyHeader(bytes)
    } catch (error) {
      if (bytes.length === win.size || length > 65536 || !String(error).includes('end_header')) throw error
    }
  }
  throw new Error('The PLY header has no end_header')
}

/**
 * Whether a PLY file is a mesh (it has faces): a model, imported as one, not a scan. Only its header is read. A file
 * whose header cannot be read is not a mesh here: the scan import reads it, and says what is wrong with it.
 */
export async function plyHoldsMesh(file: Blob): Promise<boolean> {
  try {
    return plyKind(await readPlyHeader(new FileWindow(file))) === 'mesh'
  } catch {
    return false
  }
}

/** The element called `name`, if the file has one. */
export function plyElement(header: PlyHeader, name: string): PlyElement | undefined {
  return header.elements.find(e => e.name === name)
}

/** What a PLY holds: a mesh when it has faces, Gaussian splats when its vertices carry their properties, else points. */
export function plyKind(header: PlyHeader): 'pointCloud' | 'splats' | 'mesh' {
  const face = plyElement(header, 'face')
  if (face && face.count > 0) return 'mesh'
  const vertex = plyElement(header, 'vertex')
  if (!vertex) throw new Error('The PLY file has no vertex element')
  const names = new Set(vertex.properties.map(p => p.name))
  const opacity = names.has('opacity') || names.has('opacity_linear')
  if (names.has('f_dc_0') && names.has('scale_0') && names.has('rot_0') && opacity) return 'splats'
  return 'pointCloud'
}

function readValue(view: DataView, o: number, code: number, le: boolean): number {
  switch (code) {
    case 0: return view.getInt8(o)
    case 1: return view.getUint8(o)
    case 2: return view.getInt16(o, le)
    case 3: return view.getUint16(o, le)
    case 4: return view.getInt32(o, le)
    case 5: return view.getUint32(o, le)
    case 6: return view.getFloat32(o, le)
    default: return view.getFloat64(o, le)
  }
}

/** Receives `n` records' values: record r's value of wanted property w at `values[r * wanted.length + w]`. */
export type PlyChunkSink = (values: Float64Array, n: number) => void

/** Records a chunk holds by default. */
const CHUNK = 16384

/**
 * Stream element `name`'s records, handing over the values of the `wanted` properties (NaN where the element has
 * none, and for a list) `chunk` records at a time. Resolves with the records read: fewer than declared when the
 * file ends early.
 */
export async function streamPlyElement(win: FileWindow, header: PlyHeader, name: string, wanted: readonly string[],
                                       onChunk: PlyChunkSink, onProgress?: (f: number) => void, chunk = CHUNK): Promise<number> {
  const at = header.elements.findIndex(e => e.name === name)
  if (at < 0) throw new Error(`The PLY file has no ${name} element`)
  const element = header.elements[at]
  const W = wanted.length
  // A wanted property the element lacks is never written, so its slots keep the NaN they start with.
  const values = new Float64Array(Math.max(1, chunk * W)).fill(NaN)
  const slotOf = element.properties.map(p => (p.countType ? -1 : wanted.indexOf(p.name)))
  const span = Math.max(1, win.size - header.headerBytes)
  if (header.format === 'ascii') return streamAscii(win, header, at, slotOf, W, values, chunk, onChunk, onProgress, span)

  const le = header.format === 'binary_little_endian'
  const cursor = new ByteCursor(win, header.headerBytes)
  // The elements before this one are passed over: by their size when it is fixed, record by record otherwise.
  for (let e = 0; e < at; e++) {
    const before = header.elements[e]
    if (before.stride !== null) { cursor.skip(before.count * before.stride); continue }
    for (let r = 0; r < before.count; r++) {
      if (await binaryRecord(cursor, before, null, null, 0, le) < 0) throw new Error(`The PLY file ends inside its ${before.name} element`)
    }
  }

  let n = 0
  let read = 0
  const emit = () => {
    if (n === 0) return
    onChunk(values, n)
    n = 0
    onProgress?.(Math.min(1, (cursor.offset - header.headerBytes) / span))
  }
  const stride = element.stride
  if (stride !== null) {
    // Fixed records: the properties asked for, by offset.
    const offs: number[] = [], codes: number[] = [], slots: number[] = []
    let o = 0
    element.properties.forEach((p, i) => {
      if (slotOf[i] >= 0) { offs.push(o); codes.push(TYPE_CODE[p.type]); slots.push(slotOf[i]) }
      o += TYPE_BYTES[p.type]
    })
    const perWindow = Math.max(1, Math.floor(win.windowBytes / Math.max(1, stride)))
    for (let r = 0; r < element.count; r++) {
      if (cursor.available < stride) {
        await cursor.ensure(stride * Math.min(perWindow, element.count - r))
        if (cursor.available < stride) break
      }
      const view = cursor.view, base = cursor.pos, row = n * W
      for (let j = 0; j < offs.length; j++) values[row + slots[j]] = readValue(view, base + offs[j], codes[j], le)
      cursor.pos += stride
      read++
      if (++n === chunk) emit()
    }
  } else {
    for (let r = 0; r < element.count; r++) {
      if (await binaryRecord(cursor, element, slotOf, values, n * W, le) < 0) break
      read++
      if (++n === chunk) emit()
    }
  }
  emit()
  onProgress?.(1)
  return read
}

/**
 * Read one binary record of an element with lists at the cursor, writing wanted values from `row`. Returns its
 * length, or -1 when the file ends inside it.
 */
async function binaryRecord(cursor: ByteCursor, element: PlyElement, slotOf: number[] | null, values: Float64Array | null,
                            row: number, le: boolean): Promise<number> {
  // A record is rarely over a few hundred bytes; read on until it fits.
  for (let want = 256; ; want *= 4) {
    await cursor.ensure(want)
    const view = cursor.view
    const end = cursor.pos + cursor.available
    let o = cursor.pos
    let fits = true
    for (let i = 0; i < element.properties.length; i++) {
      const p = element.properties[i]
      if (p.countType) {
        if (o + TYPE_BYTES[p.countType] > end) { fits = false; break }
        const count = readValue(view, o, TYPE_CODE[p.countType], le)
        o += TYPE_BYTES[p.countType] + count * TYPE_BYTES[p.type]
        if (o > end) { fits = false; break }
      } else {
        if (o + TYPE_BYTES[p.type] > end) { fits = false; break }
        if (slotOf && values && slotOf[i] >= 0) values[row + slotOf[i]] = readValue(view, o, TYPE_CODE[p.type], le)
        o += TYPE_BYTES[p.type]
      }
    }
    if (fits) {
      const length = o - cursor.pos
      cursor.pos = o
      return length
    }
    if (cursor.remaining <= cursor.available) return -1
  }
}

/** The text form: whitespace-separated numbers, a list as its count then its items. */
async function streamAscii(win: FileWindow, header: PlyHeader, at: number, slotOf: number[], W: number, values: Float64Array,
                           chunk: number, onChunk: PlyChunkSink, onProgress: ((f: number) => void) | undefined, span: number): Promise<number> {
  const decoder = new TextDecoder('latin1')
  const windows = win.windows(header.headerBytes)
  let tokens: string[] = []
  let ti = 0
  let carry = ''
  let done = false
  let consumed = 0
  // At least `k` tokens from `ti`, reading windows as needed. False at the end of the file.
  const need = async (k: number): Promise<boolean> => {
    while (tokens.length - ti < k && !done) {
      const next = await windows.next()
      let text: string
      if (next.done) { done = true; text = carry + decoder.decode(); carry = '' } else {
        consumed = next.value.offset + next.value.bytes.length - header.headerBytes
        text = carry + decoder.decode(next.value.bytes, { stream: true })
        // A token cut by the window's end waits for the next window.
        const cut = Math.max(text.lastIndexOf(' '), text.lastIndexOf('\n'), text.lastIndexOf('\t'), text.lastIndexOf('\r'))
        carry = text.slice(cut + 1)
        text = text.slice(0, cut + 1)
      }
      const more = text.split(/\s+/).filter(Boolean)
      tokens = tokens.slice(ti).concat(more)
      ti = 0
    }
    return tokens.length - ti >= k
  }
  const record = async (element: PlyElement, row: number): Promise<boolean> => {
    for (let i = 0; i < element.properties.length; i++) {
      const p = element.properties[i]
      if (!await need(1)) return false
      if (p.countType) {
        const count = Number(tokens[ti++])
        if (!await need(count)) return false
        ti += count
      } else {
        const v = Number(tokens[ti++])
        if (row >= 0 && slotOf[i] >= 0) values[row + slotOf[i]] = v
      }
    }
    return true
  }
  for (let e = 0; e < at; e++) {
    const before = header.elements[e]
    for (let r = 0; r < before.count; r++) if (!await record(before, -1)) throw new Error(`The PLY file ends inside its ${before.name} element`)
  }
  const element = header.elements[at]
  let n = 0
  let read = 0
  const emit = () => {
    if (n === 0) return
    onChunk(values, n)
    n = 0
    onProgress?.(Math.min(1, consumed / span))
  }
  for (let r = 0; r < element.count; r++) {
    if (!await record(element, n * W)) break
    read++
    if (++n === chunk) emit()
  }
  emit()
  onProgress?.(1)
  return read
}

// --- Points ----------------------------------------------------------------------------------------------------

/** The first of `names` the element has (compared without case), or null. */
function findProperty(element: PlyElement, names: readonly string[]): PlyProperty | null {
  for (const want of names) {
    const p = element.properties.find(q => !q.countType && q.name.toLowerCase() === want)
    if (p) return p
  }
  return null
}

const RED = ['red', 'r', 'diffuse_red'], GREEN = ['green', 'g', 'diffuse_green'], BLUE = ['blue', 'b', 'diffuse_blue']
const INTENSITY = ['intensity', 'scalar_intensity']
const CLASSIFICATION = ['classification', 'scalar_classification', 'label']

/** How a colour property's type maps to 0..255: bytes as they are, 16-bit by its high byte, floats from 0..1. */
function colourScale(type: PlyType): (v: number) => number {
  if (type === 'uint16' || type === 'int16') return v => byte(Math.floor(v / 256))
  if (type === 'float32' || type === 'float64') return v => byte(v * 255)
  return v => byte(v)
}

/**
 * How an intensity property's type maps to 16 bits: bytes spread over 0..65535, 16-bit as it is, wider integers
 * clamped. Floats have no fixed range: the first chunk's largest value decides (up to 1: a fraction, up to 255: a
 * byte, else as it is).
 */
function intensityScale(type: PlyType, firstMax: number): number {
  if (type === 'uint8' || type === 'int8') return 257
  if (type === 'float32' || type === 'float64') return firstMax <= 1 ? 65535 : firstMax <= 255 ? 257 : 1
  return 1
}

/** A PLY's vertices as points: positions, and colour, intensity and class when it has them. */
export function openPlyPoints(win: FileWindow, header: PlyHeader): PointSource {
  const kind = plyKind(header)
  if (kind === 'mesh') throw new Error('PLY meshes are not imported as scans: import the file as a model')
  const vertex = plyElement(header, 'vertex')!
  const x = findProperty(vertex, ['x']), y = findProperty(vertex, ['y']), z = findProperty(vertex, ['z'])
  if (!x || !y || !z) throw new Error('The PLY vertices have no x, y and z')
  const splats = kind === 'splats'
  const red = splats ? null : findProperty(vertex, RED)
  const green = splats ? null : findProperty(vertex, GREEN)
  const blue = splats ? null : findProperty(vertex, BLUE)
  const color = splats || !!(red && green && blue)
  const intensity = splats ? null : findProperty(vertex, INTENSITY)
  const classification = splats ? null : findProperty(vertex, CLASSIFICATION)
  const wanted = [x.name, y.name, z.name]
  if (splats) wanted.push('f_dc_0', 'f_dc_1', 'f_dc_2')
  else if (color) wanted.push(red!.name, green!.name, blue!.name)
  const intensityAt = intensity ? wanted.push(intensity.name) - 1 : -1
  const classAt = classification ? wanted.push(classification.name) - 1 : -1
  const W = wanted.length

  return {
    format: 'ply',
    declaredCount: vertex.count,
    attributes: { color, intensity: !!intensity, classification: !!classification },
    unitsHint: null,
    defaultUp: splats ? '-y' : null,
    async stream(onBatch, onProgress) {
      const out = new PointBatchWriter(onBatch)
      const rgbOf = splats ? (v: number) => byte((0.5 + SH_C0 * v) * 255) : colourScale(red?.type ?? 'uint8')
      let intensityMul = -1
      await streamPlyElement(win, header, 'vertex', wanted, (values, n) => {
        if (intensity && intensityMul < 0) {
          let max = 0
          for (let r = 0; r < n; r++) { const v = values[r * W + intensityAt]; if (v > max) max = v }
          intensityMul = intensityScale(intensity.type, max)
        }
        const b = out.batch
        for (let r = 0; r < n; r++) {
          const row = r * W, j = b.count
          b.positions[j * 3] = values[row]
          b.positions[j * 3 + 1] = values[row + 1]
          b.positions[j * 3 + 2] = values[row + 2]
          if (color) {
            b.rgb[j * 3] = rgbOf(values[row + 3])
            b.rgb[j * 3 + 1] = rgbOf(values[row + 4])
            b.rgb[j * 3 + 2] = rgbOf(values[row + 5])
          }
          if (intensityAt >= 0) {
            const v = values[row + intensityAt] * intensityMul
            b.intensity[j] = v > 0 ? (v < 65535 ? Math.round(v) : 65535) : 0
          }
          if (classAt >= 0) {
            const v = values[row + classAt]
            b.classification[j] = v > 0 ? (v < 255 ? Math.round(v) : 255) : 0
          }
          out.next()
        }
      }, onProgress)
      out.flush()
      return out.total
    },
    close() {},
  }
}
