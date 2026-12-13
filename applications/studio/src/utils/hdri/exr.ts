import type { RgbeImage } from './rgbe'
import { HdrFormatError } from './rgbe'

// An OpenEXR (.exr) reader, for the HDRI skies an asset source downloads as EXR only (ambientCG). Pure and DOM-free
// apart from zlib (DecompressionStream, in workers and Node alike), so it runs in the import worker and in tests.
//
// What it reads: single-part SCANLINE images (not tiled, multi-part or deep), the R, G, B channels (or Y, as gray) in
// HALF, FLOAT or UINT, compressed NONE, RLE, ZIPS, ZIP or PIZ, which is what panoramas ship as (ambientCG's are PIZ,
// half-float RGBA). It hands back what the Radiance reader does, RGBE bytes, row 0 at the top, each block of rows
// converted as it is decoded: an 8k panorama is 134 MB that way, against 400 MB as float RGB.
//
// The decompression follows the OpenEXR library's own algorithms (ImfZip, ImfRle, ImfPizCompressor, ImfHuf,
// ImfWav), as three.js's EXRLoader (MIT) ports them; ATTRIBUTIONS.md credits both.

const MAGIC = 20000630

/** Whether `bytes` start like an OpenEXR file. */
export function isExr(bytes: Uint8Array): boolean {
  return bytes.length >= 8 && new DataView(bytes.buffer, bytes.byteOffset, 8).getUint32(0, true) === MAGIC
}

const enum PixelType { Uint = 0, Half = 1, Float = 2 }
const enum Compression { None = 0, Rle = 1, Zips = 2, Zip = 3, Piz = 4 }
const COMPRESSION_NAMES = ['NONE', 'RLE', 'ZIPS', 'ZIP', 'PIZ', 'PXR24', 'B44', 'B44A', 'DWAA', 'DWAB', 'HTJ2K']
const LINES_PER_BLOCK: Record<number, number> = { 0: 1, 1: 1, 2: 1, 3: 16, 4: 32 }

interface Channel {
  readonly name: string
  readonly type: PixelType
  readonly xSampling: number
  readonly ySampling: number
}

interface Header {
  readonly channels: readonly Channel[]
  readonly compression: number
  readonly xMin: number
  readonly yMin: number
  readonly width: number
  readonly height: number
}

const bytesOf = (t: PixelType) => (t === PixelType.Half ? 2 : 4)

// --- reading -------------------------------------------------------------------------------------------------------

class Reader {
  readonly view: DataView
  pos: number
  constructor(readonly bytes: Uint8Array, pos = 0) {
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    this.pos = pos
  }
  need(n: number) { if (this.pos + n > this.bytes.length) throw new HdrFormatError('The EXR file ends early.') }
  u8() { this.need(1); return this.bytes[this.pos++] }
  u16() { this.need(2); const v = this.view.getUint16(this.pos, true); this.pos += 2; return v }
  u32() { this.need(4); const v = this.view.getUint32(this.pos, true); this.pos += 4; return v }
  i32() { this.need(4); const v = this.view.getInt32(this.pos, true); this.pos += 4; return v }
  u64() { const lo = this.u32(); const hi = this.u32(); return hi * 2 ** 32 + lo }
  cstring(max = 256) {
    let s = ''
    for (let i = 0; i < max; i++) {
      const c = this.u8()
      if (c === 0) return s
      s += String.fromCharCode(c)
    }
    throw new HdrFormatError('The EXR header has a name that runs on.')
  }
}

function readHeader(r: Reader): Header {
  if (r.u32() !== MAGIC) throw new HdrFormatError('Not an OpenEXR file.')
  const version = r.u32()
  if (version & 0x200) throw new HdrFormatError('Tiled EXR files are not supported; save it as scanlines.')
  if (version & 0x800) throw new HdrFormatError('Deep EXR files are not supported.')
  if (version & 0x1000) throw new HdrFormatError('Multi-part EXR files are not supported.')
  let channels: Channel[] | undefined
  let compression = -1
  let box: number[] | undefined
  for (;;) {
    const name = r.cstring()
    if (!name) break
    r.cstring() // the attribute's type name
    const size = r.u32()
    const end = r.pos + size
    r.need(size)
    if (name === 'channels') {
      channels = []
      for (;;) {
        const cname = r.cstring()
        if (!cname) break
        const type = r.i32() as PixelType
        r.pos += 4 // pLinear and three reserved bytes
        const xSampling = r.i32()
        const ySampling = r.i32()
        channels.push({ name: cname, type, xSampling, ySampling })
      }
    } else if (name === 'compression') {
      compression = r.u8()
    } else if (name === 'dataWindow') {
      box = [r.i32(), r.i32(), r.i32(), r.i32()]
    }
    r.pos = end
  }
  if (!channels?.length) throw new HdrFormatError('The EXR file names no channels.')
  if (!box) throw new HdrFormatError('The EXR file has no data window.')
  if (!(compression in LINES_PER_BLOCK)) {
    throw new HdrFormatError(`EXR ${COMPRESSION_NAMES[compression] ?? `compression ${compression}`} files are not supported; save it with PIZ, ZIP or no compression.`)
  }
  for (const c of channels) {
    if (c.type !== PixelType.Half && c.type !== PixelType.Float && c.type !== PixelType.Uint) throw new HdrFormatError('The EXR file has a channel of an unknown type.')
    if (c.xSampling !== 1 || c.ySampling !== 1) throw new HdrFormatError('Subsampled EXR channels are not supported.')
  }
  const width = box[2] - box[0] + 1
  const height = box[3] - box[1] + 1
  if (width < 1 || height < 1 || width > 65536 || height > 65536) throw new HdrFormatError('The EXR image has an odd size.')
  return { channels, compression, xMin: box[0], yMin: box[1], width, height }
}

// --- zlib, RLE and the byte predictor ZIP and RLE share -------------------------------------------------------------

async function inflate(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate'))
  return new Uint8Array(await new Response(stream).arrayBuffer())
}

/** Undo the predictor (each byte stored as its difference from the one before, +128) and the split into halves. */
function unpredict(t: Uint8Array): Uint8Array {
  for (let i = 1; i < t.length; i++) t[i] = (t[i - 1] + t[i] - 128) & 0xff
  const out = new Uint8Array(t.length)
  let a = 0
  let b = (t.length + 1) >> 1
  for (let s = 0; s < t.length;) {
    out[s++] = t[a++]
    if (s < t.length) out[s++] = t[b++]
  }
  return out
}

function unRle(data: Uint8Array, expected: number): Uint8Array {
  const out = new Uint8Array(expected)
  let i = 0
  let o = 0
  while (i < data.length) {
    const count = (data[i++] << 24) >> 24
    if (count < 0) {
      const n = -count
      if (o + n > expected || i + n > data.length) throw new HdrFormatError('The EXR file\'s RLE data is damaged.')
      out.set(data.subarray(i, i + n), o)
      o += n
      i += n
    } else {
      const n = count + 1
      if (o + n > expected || i >= data.length) throw new HdrFormatError('The EXR file\'s RLE data is damaged.')
      out.fill(data[i++], o, o + n)
      o += n
    }
  }
  if (o !== expected) throw new HdrFormatError('The EXR file\'s RLE data is damaged.')
  return out
}

// --- PIZ: a wavelet transform, Huffman coded, over a reduced range of 16-bit values ---------------------------------

const USHORT_RANGE = 1 << 16
const BITMAP_SIZE = USHORT_RANGE >> 3
const HUF_ENCBITS = 16
const HUF_DECBITS = 14
const HUF_ENCSIZE = (1 << HUF_ENCBITS) + 1
const HUF_DECSIZE = 1 << HUF_DECBITS
const HUF_DECMASK = HUF_DECSIZE - 1
const SHORT_ZEROCODE_RUN = 59
const LONG_ZEROCODE_RUN = 63
const SHORTEST_LONG_RUN = 2 + LONG_ZEROCODE_RUN - SHORT_ZEROCODE_RUN

/** A code table entry packs a code's length (low 6 bits) and its bits; kept as a number, codes can pass 2^26. */
const hufLength = (h: number) => h % 64
const hufCode = (h: number) => Math.floor(h / 64)

interface DecEntry { len: number; lit: number; p: number[] | null }

class BitReader {
  c = 0
  lc = 0
  constructor(readonly bytes: Uint8Array, public pos: number, readonly end: number) {}
  byte(): number {
    if (this.pos >= this.end) throw new HdrFormatError('The EXR file\'s PIZ data is damaged.')
    return this.bytes[this.pos++]
  }
  bits(n: number): number {
    while (this.lc < n) { this.c = ((this.c << 8) | this.byte()) >>> 0; this.lc += 8 }
    this.lc -= n
    return (this.c >>> this.lc) & ((1 << n) - 1)
  }
}

function hufCanonicalCodeTable(hcode: Float64Array) {
  const n = new Float64Array(59)
  for (let i = 0; i < HUF_ENCSIZE; i++) n[hcode[i]] += 1
  let c = 0
  for (let i = 58; i > 0; i--) {
    const nc = Math.floor((c + n[i]) / 2)
    n[i] = c
    c = nc
  }
  for (let i = 0; i < HUF_ENCSIZE; i++) {
    const l = hcode[i]
    if (l > 0) hcode[i] = l + 64 * n[l]++
  }
}

function hufUnpackEncTable(bits: BitReader, im: number, iM: number, hcode: Float64Array) {
  for (; im <= iM; im++) {
    const l = bits.bits(6)
    hcode[im] = l
    if (l === LONG_ZEROCODE_RUN) {
      let zerun = bits.bits(8) + SHORTEST_LONG_RUN
      if (im + zerun > iM + 1) throw new HdrFormatError('The EXR file\'s PIZ table is damaged.')
      while (zerun--) hcode[im++] = 0
      im--
    } else if (l >= SHORT_ZEROCODE_RUN) {
      let zerun = l - SHORT_ZEROCODE_RUN + 2
      if (im + zerun > iM + 1) throw new HdrFormatError('The EXR file\'s PIZ table is damaged.')
      while (zerun--) hcode[im++] = 0
      im--
    }
  }
  hufCanonicalCodeTable(hcode)
}

function hufBuildDecTable(hcode: Float64Array, im: number, iM: number, hdec: DecEntry[]) {
  for (; im <= iM; im++) {
    const c = hufCode(hcode[im])
    const l = hufLength(hcode[im])
    if (Math.floor(c / 2 ** l) !== 0) throw new HdrFormatError('The EXR file\'s PIZ table is damaged.')
    if (l > HUF_DECBITS) {
      const pl = hdec[Math.floor(c / 2 ** (l - HUF_DECBITS))]
      if (pl.len) throw new HdrFormatError('The EXR file\'s PIZ table is damaged.')
      pl.lit++
      ;(pl.p ??= []).push(im)
    } else if (l) {
      const base = c * 2 ** (HUF_DECBITS - l)
      for (let i = 0; i < 1 << (HUF_DECBITS - l); i++) {
        const pl = hdec[base + i]
        if (pl.len || pl.p) throw new HdrFormatError('The EXR file\'s PIZ table is damaged.')
        pl.len = l
        pl.lit = im
      }
    }
  }
}

function hufDecode(hcode: Float64Array, hdec: DecEntry[], bytes: Uint8Array, start: number, nBits: number, rlc: number,
                   out: Uint16Array, outEnd: number) {
  const end = start + Math.floor((nBits + 7) / 8)
  const r = new BitReader(bytes, start, end)
  let o = 0
  const emit = (code: number) => {
    if (code === rlc) {
      if (r.lc < 8) { r.c = ((r.c << 8) | r.byte()) >>> 0; r.lc += 8 }
      r.lc -= 8
      let cs = (r.c >>> r.lc) & 0xff
      if (o + cs > outEnd || o === 0) throw new HdrFormatError('The EXR file\'s PIZ data is damaged.')
      const s = out[o - 1]
      while (cs-- > 0) out[o++] = s
    } else {
      if (o >= outEnd) throw new HdrFormatError('The EXR file\'s PIZ data is damaged.')
      out[o++] = code
    }
  }
  while (r.pos < end) {
    r.c = ((r.c << 8) | r.byte()) >>> 0
    r.lc += 8
    while (r.lc >= HUF_DECBITS) {
      const pl = hdec[(r.c >>> (r.lc - HUF_DECBITS)) & HUF_DECMASK]
      if (pl.len) {
        r.lc -= pl.len
        emit(pl.lit)
      } else {
        if (!pl.p) throw new HdrFormatError('The EXR file\'s PIZ data is damaged.')
        let j = 0
        for (; j < pl.lit; j++) {
          const l = hufLength(hcode[pl.p[j]])
          while (r.lc < l && r.pos < end) { r.c = ((r.c << 8) | r.byte()) >>> 0; r.lc += 8 }
          if (r.lc >= l && hufCode(hcode[pl.p[j]]) === ((r.c >>> (r.lc - l)) & (2 ** l - 1))) {
            r.lc -= l
            emit(pl.p[j])
            break
          }
        }
        if (j === pl.lit) throw new HdrFormatError('The EXR file\'s PIZ data is damaged.')
      }
    }
  }
  const i = (8 - nBits) & 7
  r.c >>>= i
  r.lc -= i
  while (r.lc > 0) {
    const pl = hdec[(r.c << (HUF_DECBITS - r.lc)) & HUF_DECMASK]
    if (!pl.len) throw new HdrFormatError('The EXR file\'s PIZ data is damaged.')
    r.lc -= pl.len
    emit(pl.lit)
  }
  if (o !== outEnd) throw new HdrFormatError('The EXR file\'s PIZ data is damaged.')
}

function hufUncompress(bytes: Uint8Array, pos: number, length: number, out: Uint16Array, nRaw: number) {
  const r = new Reader(bytes, pos)
  const im = r.u32()
  const iM = r.u32()
  r.pos += 4
  const nBits = r.u32()
  r.pos += 4
  if (im >= HUF_ENCSIZE || iM >= HUF_ENCSIZE) throw new HdrFormatError('The EXR file\'s PIZ table is damaged.')
  const hcode = new Float64Array(HUF_ENCSIZE)
  const hdec: DecEntry[] = Array.from({ length: HUF_DECSIZE }, () => ({ len: 0, lit: 0, p: null }))
  const tableBits = new BitReader(bytes, r.pos, pos + length)
  hufUnpackEncTable(tableBits, im, iM, hcode)
  if (nBits > 8 * (pos + length - tableBits.pos)) throw new HdrFormatError('The EXR file\'s PIZ data is damaged.')
  hufBuildDecTable(hcode, im, iM, hdec)
  hufDecode(hcode, hdec, bytes, tableBits.pos, nBits, iM, out, nRaw)
}

const A_OFFSET = 1 << 15
const MOD_MASK = (1 << 16) - 1
let wa = 0
let wb = 0
function wdec14(l: number, h: number) {
  const ls = (l << 16) >> 16
  const hi = (h << 16) >> 16
  const ai = ls + (hi & 1) + (hi >> 1)
  wa = ai
  wb = ai - hi
}
function wdec16(l: number, h: number) {
  const m = l & MOD_MASK
  const d = h & MOD_MASK
  const bb = (m - (d >> 1)) & MOD_MASK
  wa = (d + bb - A_OFFSET) & MOD_MASK
  wb = bb
}

/** The inverse 2D Haar wavelet of one channel, in place (ImfWav's wav2Decode). */
function wav2Decode(buf: Uint16Array, j: number, nx: number, ox: number, ny: number, oy: number, mx: number) {
  const w14 = mx < 1 << 14
  const dec = w14 ? wdec14 : wdec16
  const n = nx > ny ? ny : nx
  let p = 1
  while (p <= n) p <<= 1
  p >>= 1
  let p2 = p
  p >>= 1
  while (p >= 1) {
    let py = 0
    const ey = py + oy * (ny - p2)
    const oy1 = oy * p
    const oy2 = oy * p2
    const ox1 = ox * p
    const ox2 = ox * p2
    for (; py <= ey; py += oy2) {
      let px = py
      const ex = py + ox * (nx - p2)
      for (; px <= ex; px += ox2) {
        const p01 = px + ox1
        const p10 = px + oy1
        const p11 = p10 + ox1
        dec(buf[px + j], buf[p10 + j])
        const i00 = wa
        const i10 = wb
        dec(buf[p01 + j], buf[p11 + j])
        const i01 = wa
        const i11 = wb
        dec(i00, i01)
        buf[px + j] = wa
        buf[p01 + j] = wb
        dec(i10, i11)
        buf[p10 + j] = wa
        buf[p11 + j] = wb
      }
      if (nx & p) {
        const p10 = px + oy1
        dec(buf[px + j], buf[p10 + j])
        buf[p10 + j] = wb
        buf[px + j] = wa
      }
    }
    if (ny & p) {
      let px = py
      const ex = py + ox * (nx - p2)
      for (; px <= ex; px += ox2) {
        const p01 = px + ox1
        dec(buf[px + j], buf[p01 + j])
        buf[p01 + j] = wb
        buf[px + j] = wa
      }
    }
    p2 = p
    p >>= 1
  }
}

function unPiz(data: Uint8Array, header: Header, lines: number): Uint8Array {
  const { width, channels } = header
  // Each channel's 16-bit words, one after another: a HALF sample is one, a FLOAT or UINT sample two.
  const layout = channels.map(c => ({ size: bytesOf(c.type) / 2, start: 0, end: 0 }))
  let total = 0
  for (const l of layout) { l.start = l.end = total; total += width * lines * l.size }
  const out = new Uint16Array(total)

  const r = new Reader(data)
  const bitmap = new Uint8Array(BITMAP_SIZE)
  const minNonZero = r.u16()
  const maxNonZero = r.u16()
  if (maxNonZero >= BITMAP_SIZE) throw new HdrFormatError('The EXR file\'s PIZ data is damaged.')
  if (minNonZero <= maxNonZero) for (let i = minNonZero; i <= maxNonZero; i++) bitmap[i] = r.u8()
  const lut = new Uint16Array(USHORT_RANGE)
  let k = 0
  for (let i = 0; i < USHORT_RANGE; i++) if (i === 0 || bitmap[i >> 3] & (1 << (i & 7))) lut[k++] = i
  const maxValue = k - 1
  const length = r.u32()
  hufUncompress(data, r.pos, length, out, total)
  for (const l of layout) for (let s = 0; s < l.size; s++) wav2Decode(out, l.start + s, width, l.size, lines, width * l.size, maxValue)
  for (let i = 0; i < total; i++) out[i] = lut[out[i]]

  // Back to the scanline layout: each row, each channel's samples.
  const bytes = new Uint8Array(total * 2)
  const words = new Uint8Array(out.buffer)
  let at = 0
  for (let y = 0; y < lines; y++) {
    for (const l of layout) {
      const n = width * l.size
      bytes.set(words.subarray(l.end * 2, (l.end + n) * 2), at)
      at += n * 2
      l.end += n
    }
  }
  return bytes
}

// --- pixels ----------------------------------------------------------------------------------------------------------

const halfTable = (() => {
  const t = new Float32Array(65536)
  for (let h = 0; h < 65536; h++) {
    const s = h & 0x8000 ? -1 : 1
    const e = (h >> 10) & 0x1f
    const f = h & 0x3ff
    t[h] = e === 0 ? s * 2 ** -14 * (f / 1024) : e === 31 ? (f ? NaN : s * Infinity) : s * 2 ** (e - 15) * (1 + f / 1024)
  }
  return t
})()

/** One pixel as RGBE (shared exponent), as the Radiance reader keeps it; NaN as 0, the infinite as the largest half. */
function writeRgbe(out: Uint8Array, at: number, r: number, g: number, b: number) {
  r = r > 0 ? Math.min(r, 65504) : 0
  g = g > 0 ? Math.min(g, 65504) : 0
  b = b > 0 ? Math.min(b, 65504) : 0
  const m = Math.max(r, g, b)
  if (!(m >= 1e-32)) { out[at] = out[at + 1] = out[at + 2] = out[at + 3] = 0; return }
  const e = Math.ceil(Math.log2(m) + 1e-9)
  const f = 256 / 2 ** e
  out[at] = Math.min(255, Math.floor(r * f))
  out[at + 1] = Math.min(255, Math.floor(g * f))
  out[at + 2] = Math.min(255, Math.floor(b * f))
  out[at + 3] = e + 128
}

/** Read an OpenEXR file into RGBE bytes, row 0 at the top. */
export async function decodeExr(bytes: Uint8Array): Promise<RgbeImage> {
  const r = new Reader(bytes)
  const header = readHeader(r)
  const { width, height, channels, compression, yMin } = header
  const linesPerBlock = LINES_PER_BLOCK[compression]
  const blocks = Math.ceil(height / linesPerBlock)
  const offsets: number[] = []
  for (let i = 0; i < blocks; i++) offsets.push(r.u64())

  const find = (name: string) => channels.findIndex(c => c.name === name)
  let ri = find('R'), gi = find('G'), bi = find('B')
  if (ri < 0 || gi < 0 || bi < 0) {
    const y = find('Y')
    if (y < 0) throw new HdrFormatError('The EXR file has no R, G, B (or Y) channels.')
    ri = gi = bi = y
  }
  // Where each channel's samples start within one decoded row, and the row's length.
  const rowOffsets: number[] = []
  let rowBytes = 0
  for (const c of channels) { rowOffsets.push(rowBytes); rowBytes += width * bytesOf(c.type) }
  const sample = (row: DataView, ci: number, x: number): number => {
    const c = channels[ci]
    const at = rowOffsets[ci] + x * bytesOf(c.type)
    return c.type === PixelType.Half ? halfTable[row.getUint16(at, true)]
      : c.type === PixelType.Float ? row.getFloat32(at, true) : row.getUint32(at, true)
  }

  const rgbe = new Uint8Array(width * height * 4)
  for (const offset of offsets) {
    const block = new Reader(bytes, offset)
    const y0 = block.i32() - yMin
    const size = block.i32()
    if (y0 < 0 || y0 >= height || size < 0) throw new HdrFormatError('The EXR file has a block outside its image.')
    block.need(size)
    const data = bytes.subarray(block.pos, block.pos + size)
    const lines = Math.min(linesPerBlock, height - y0)
    const expected = rowBytes * lines
    let raw: Uint8Array
    // A block compression did not shrink is stored as it is.
    if (compression === Compression.None || size === expected) raw = data
    else if (compression === Compression.Zips || compression === Compression.Zip) raw = unpredict(await inflate(data))
    else if (compression === Compression.Rle) raw = unpredict(unRle(data, expected))
    else raw = unPiz(data, header, lines)
    if (raw.length < expected) throw new HdrFormatError('The EXR file\'s data is damaged.')
    for (let ly = 0; ly < lines; ly++) {
      const row = new DataView(raw.buffer, raw.byteOffset + ly * rowBytes, rowBytes)
      const out = (y0 + ly) * width * 4
      for (let x = 0; x < width; x++) writeRgbe(rgbe, out + x * 4, sample(row, ri, x), sample(row, gi, x), sample(row, bi, x))
    }
  }
  return { width, height, rgbe }
}
