// DICOM RLE Lossless: a 64-byte header (how many segments, and where each starts), then each segment run-length
// coded the PackBits way. A segment holds one byte plane: for 16-bit samples the high bytes, then the low.

/** Decode an RLE frame into `count` samples of `bitsAllocated` (8 or 16) bits, one sample a pixel. */
export function decodeRle(frame: Uint8Array, count: number, bitsAllocated: number): Uint8Array | Uint16Array {
  const view = new DataView(frame.buffer, frame.byteOffset, frame.byteLength)
  const segments = view.getUint32(0, true)
  const planes = bitsAllocated / 8
  if (segments !== planes) throw new Error(`An RLE frame of ${segments} segments for ${bitsAllocated}-bit monochrome samples is not supported`)
  const offsets: number[] = []
  for (let s = 0; s < segments; s++) offsets.push(view.getUint32(4 + s * 4, true))
  const bytes: Uint8Array[] = []
  for (let s = 0; s < segments; s++) {
    const end = s + 1 < segments ? offsets[s + 1] : frame.length
    bytes.push(unpackBits(frame.subarray(offsets[s], end), count))
  }
  if (planes === 1) return bytes[0]
  const out = new Uint16Array(count)
  const hi = bytes[0], lo = bytes[1]
  for (let i = 0; i < count; i++) out[i] = (hi[i] << 8) | lo[i]
  return out
}

/** PackBits: a header byte n, then n+1 bytes as they are (n 0..127), or the next byte 1-n times (n -127..-1). */
export function unpackBits(src: Uint8Array, count: number): Uint8Array {
  const out = new Uint8Array(count)
  let i = 0, o = 0
  while (i < src.length && o < count) {
    const n = (src[i++] << 24) >> 24
    if (n >= 0) {
      const len = Math.min(n + 1, count - o, src.length - i)
      out.set(src.subarray(i, i + len), o)
      i += n + 1
      o += len
    } else if (n !== -128) {
      const len = Math.min(1 - n, count - o)
      out.fill(src[i++], o, o + len)
      o += len
    }
  }
  return out
}
