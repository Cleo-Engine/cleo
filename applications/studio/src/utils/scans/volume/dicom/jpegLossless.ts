// Lossless JPEG (the process 14 of the JPEG standard, start-of-frame 3): what most compressed CT and MR series are
// stored as. Each sample is predicted from its decoded neighbours (left, above, above-left, by one of seven
// predictors the scan header names) and the Huffman-coded difference added. Monochrome only: a volume is one value a
// voxel.

/** A decoded lossless JPEG frame. */
export interface LosslessFrame {
  width: number
  height: number
  precision: number
  samples: Uint16Array
}

interface Huffman {
  maxcode: Int32Array
  mincode: Int32Array
  valptr: Int32Array
  values: Uint8Array
}

function buildHuffman(counts: Uint8Array, values: Uint8Array): Huffman {
  const maxcode = new Int32Array(18).fill(-1), mincode = new Int32Array(17), valptr = new Int32Array(17)
  let code = 0, k = 0
  for (let l = 1; l <= 16; l++) {
    valptr[l] = k
    mincode[l] = code
    code += counts[l - 1]
    k += counts[l - 1]
    maxcode[l] = counts[l - 1] ? code - 1 : -1
    code <<= 1
  }
  maxcode[17] = 0x7fffffff
  return { maxcode, mincode, valptr, values }
}

/** Decode a lossless JPEG frame (the bytes of one DICOM frame, SOI to EOI). */
export function decodeJpegLossless(data: Uint8Array): LosslessFrame {
  const tables: (Huffman | null)[] = [null, null, null, null]
  let width = 0, height = 0, precision = 0, components = 0, restart = 0
  let at = 0
  const u16 = (o: number) => (data[o] << 8) | data[o + 1]
  if (u16(0) !== 0xffd8) throw new Error('Not a JPEG stream')
  at = 2
  while (at < data.length) {
    if (data[at] !== 0xff) { at++; continue }
    const marker = data[at + 1]
    at += 2
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0xff) continue
    if (marker === 0xd9) break
    const length = u16(at)
    const segment = data.subarray(at + 2, at + length)
    if (marker === 0xc4) {
      let p = 0
      while (p < segment.length) {
        const th = segment[p] & 0x0f
        const counts = segment.subarray(p + 1, p + 17)
        let total = 0
        for (let i = 0; i < 16; i++) total += counts[i]
        tables[th] = buildHuffman(counts, segment.subarray(p + 17, p + 17 + total))
        p += 17 + total
      }
    } else if (marker === 0xc3 || marker === 0xc7) {
      precision = segment[0]
      height = (segment[1] << 8) | segment[2]
      width = (segment[3] << 8) | segment[4]
      components = segment[5]
    } else if (marker === 0xdd) {
      restart = (segment[0] << 8) | segment[1]
    } else if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      throw new Error('Not a lossless JPEG frame (it is coded with another JPEG process)')
    } else if (marker === 0xda) {
      if (!width || !height) throw new Error('The lossless JPEG frame has no frame header')
      if (components !== 1 || segment[0] !== 1) throw new Error('Only monochrome lossless JPEG is supported')
      const table = tables[segment[2] >> 4]
      if (!table) throw new Error('The lossless JPEG frame has no Huffman table')
      const predictor = segment[1 + 2 * segment[0]]
      const pointTransform = segment[3 + 2 * segment[0]] & 0x0f
      const samples = decodeScan(data, at + length, width, height, precision, predictor, pointTransform, table, restart)
      return { width, height, precision, samples }
    }
    at += length
  }
  throw new Error('The lossless JPEG frame has no scan')
}

function decodeScan(data: Uint8Array, start: number, width: number, height: number, precision: number, predictor: number,
                    pt: number, table: Huffman, restart: number): Uint16Array {
  const out = new Uint16Array(width * height)
  let pos = start, bits = 0, bitCount = 0, marker = false
  const readBit = (): number => {
    if (bitCount === 0) {
      if (marker || pos >= data.length) { bits = 0; bitCount = 8; return 0 }
      let b = data[pos++]
      if (b === 0xff) {
        const next = data[pos]
        if (next === 0) pos++
        else { marker = true; bits = 0; bitCount = 8; return 0 }
      }
      bits = b
      bitCount = 8
    }
    bitCount--
    return (bits >> bitCount) & 1
  }
  const receive = (n: number) => { let v = 0; for (let i = 0; i < n; i++) v = (v << 1) | readBit(); return v }
  const decodeSymbol = (): number => {
    let code = readBit(), l = 1
    while (code > table.maxcode[l]) {
      code = (code << 1) | readBit()
      if (++l > 16) return 0
    }
    return table.values[table.valptr[l] + code - table.mincode[l]]
  }
  /** After a restart marker: the bit stream starts again at the next byte, past the marker. */
  const restartStream = () => {
    bitCount = 0
    marker = false
    while (pos + 1 < data.length && !(data[pos] === 0xff && data[pos + 1] >= 0xd0 && data[pos + 1] <= 0xd7)) pos++
    pos += 2
  }
  const initial = 1 << (precision - pt - 1)
  let sinceRestart = 0, freshRow = true, resetNext = true
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (restart > 0 && sinceRestart === restart) { restartStream(); sinceRestart = 0; freshRow = true; resetNext = true }
      const i = y * width + x
      let px: number
      if (resetNext) { px = initial; resetNext = false }
      else if (freshRow || y === 0) px = out[i - 1]
      else if (x === 0) px = out[i - width]
      else {
        const ra = out[i - 1], rb = out[i - width], rc = out[i - width - 1]
        switch (predictor) {
          case 1: px = ra; break
          case 2: px = rb; break
          case 3: px = rc; break
          case 4: px = ra + rb - rc; break
          case 5: px = ra + ((rb - rc) >> 1); break
          case 6: px = rb + ((ra - rc) >> 1); break
          case 7: px = (ra + rb) >> 1; break
          default: px = ra
        }
      }
      const s = decodeSymbol()
      let diff = 0
      if (s === 16) diff = 32768
      else if (s > 0) {
        const v = receive(s)
        diff = v < 1 << (s - 1) ? v - (1 << s) + 1 : v
      }
      out[i] = (px + diff) & 0xffff
      sinceRestart++
    }
    freshRow = false
  }
  if (pt > 0) for (let i = 0; i < out.length; i++) out[i] = out[i] << pt
  return out
}
