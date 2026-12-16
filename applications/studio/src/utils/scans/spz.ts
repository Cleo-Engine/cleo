// SPZ: a gzip-packed splat capture, quantized. After decompression:
//
//   0   u32 LE magic 0x5053474e, u32 version (2 or 3), u32 splat count, u8 harmonic degree, u8 fractional bits,
//       u8 flags, u8 reserved
//   16  then one section after another, each holding every splat:
//       positions   3 x 24-bit signed fixed point (LE) per splat, divided by 2^fractionalBits
//       alphas      u8: the opacity, b / 255
//       colours     u8 x3: dc = (b / 255 - 0.5) / 0.15 (the base colour is 0.5 + SH_C0 · dc)
//       scales      u8 x3: the logarithm of the scale, b / 16 - 10
//       rotations   version 2: u8 x3, x y z each b / 127.5 - 1, w = sqrt(max(0, 1 - |xyz|²))
//                   version 3: a u32 LE, "smallest three": its top 2 bits the index (of x, y, z, w) of the largest
//                   component, then, from the low bits up, the three others from the highest index down, each a
//                   9-bit magnitude (scaled by sqrt(1/2) / 511) then a sign bit; the largest is
//                   sqrt(1 - the others' squares)
//       harmonics   u8 per coefficient, (b - 128) / 128, coefficient-major with the channel inner (k*3+c)
//
// Checked against the format's published reference reader: the header fields and their order, the section order,
// the 24-bit sign extension, the alpha, colour (0.15) and scale (b/16 - 10) mappings, the version 2 rotation (x, y, z
// stored, w rebuilt), the version 3 bit layout (low bits first, components from index 3 down, magnitude then sign,
// index of the largest in bits 30-31, (x, y, z, w) component order), and the harmonics' order and mapping. The
// stored frame is right-handed with Y up (x right, y up, z back), which is why an SPZ's default up is 'y'. A newer
// version 4 (not gzip, a different container) is refused with a message.
//
// The second place a scan file is read whole (with LAZ): the sections run the length of the file, so one batch of
// splats needs bytes from all of them. The decompressed size is known from the header, so it is one allocation.

import { SH_C0 } from 'cleo/splats/sh'
import { MAX_SH_DEGREE, shCoefficients } from 'cleo/splats/container'
import { SplatBatchWriter, type ReadProgress, type SplatSource } from './batches'

export const SPZ_MAGIC = 0x5053474e
const HEADER = 16
const COLOR_SCALE = 0.15
/** The largest decompressed SPZ read: a typed array this size is still allowed everywhere. */
const MAX_BYTES = 2 ** 31 - 1

/** Bytes a splat takes in the decompressed sections. */
function bytesPerSplat(version: number, fileDegree: number): number {
  return 9 + 1 + 3 + 3 + (version >= 3 ? 4 : 3) + shCoefficients(fileDegree) * 3
}

/** The decompressed file, read through a gzip stream into one allocation sized by its header. */
export async function inflateSpz(file: Blob, onProgress?: ReadProgress): Promise<Uint8Array> {
  const first = new Uint8Array(await file.slice(0, 8).arrayBuffer())
  if (first.length < 2 || first[0] !== 0x1f || first[1] !== 0x8b) {
    if (first.length >= 8 && new DataView(first.buffer).getUint32(0, true) === SPZ_MAGIC) {
      throw new Error(`SPZ version ${new DataView(first.buffer).getUint32(4, true)} is not one this reads (versions 2 and 3 are)`)
    }
    throw new Error('Not an SPZ file (it is not gzip-packed)')
  }
  const reader = (file.stream() as ReadableStream<Uint8Array>).pipeThrough(new DecompressionStream('gzip') as unknown as ReadableWritablePair<Uint8Array, Uint8Array>).getReader()
  let head = new Uint8Array(0)
  let out: Uint8Array | null = null
  let at = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      let chunk = value
      if (!out) {
        const merged = new Uint8Array(head.length + chunk.length)
        merged.set(head)
        merged.set(chunk, head.length)
        head = merged
        if (head.length < HEADER) continue
        const v = new DataView(head.buffer)
        if (v.getUint32(0, true) !== SPZ_MAGIC) throw new Error('Not an SPZ file')
        const version = v.getUint32(4, true)
        if (version !== 2 && version !== 3) throw new Error(`SPZ version ${version} is not one this reads (versions 2 and 3 are)`)
        const count = v.getUint32(8, true), degree = v.getUint8(12)
        if (degree > 4) throw new Error(`The SPZ harmonic degree ${degree} is not one this reads`)
        const total = HEADER + count * bytesPerSplat(version, degree)
        if (total > MAX_BYTES) throw new Error(`This SPZ file holds ${count} splats, more than can be read at once`)
        out = new Uint8Array(total)
        chunk = head
      }
      const take = Math.min(chunk.length, out.length - at)
      out.set(chunk.subarray(0, take), at)
      at += take
      onProgress?.(at / out.length)
      if (at === out.length) { await reader.cancel().catch(() => {}); break }
    }
  } finally {
    reader.releaseLock()
  }
  if (!out) throw new Error('The SPZ file is too short to hold its header')
  if (at < out.length) throw new Error('The SPZ file ends before its splats do')
  return out
}

/** An SPZ's splats from its decompressed bytes. */
export function spzSource(bytes: Uint8Array): SplatSource {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (bytes.length < HEADER || v.getUint32(0, true) !== SPZ_MAGIC) throw new Error('Not an SPZ file')
  const version = v.getUint32(4, true)
  if (version !== 2 && version !== 3) throw new Error(`SPZ version ${version} is not one this reads (versions 2 and 3 are)`)
  const count = v.getUint32(8, true)
  const fileDegree = v.getUint8(12)
  const fractionalBits = v.getUint8(13)
  const degree = Math.min(fileDegree, MAX_SH_DEGREE)
  const fileDim = shCoefficients(fileDegree)
  if (bytes.length < HEADER + count * bytesPerSplat(version, fileDegree)) throw new Error('The SPZ file ends before its splats do')
  const rotationBytes = version >= 3 ? 4 : 3
  const positions = HEADER
  const alphas = positions + count * 9
  const colors = alphas + count
  const scales = colors + count * 3
  const rotations = scales + count * 3
  const harmonics = rotations + count * rotationBytes
  const fixed = 1 / 2 ** fractionalBits

  return {
    format: 'spz',
    declaredCount: count,
    shDegree: degree,
    defaultUp: 'y',
    async stream(onBatch, onProgress) {
      const out = new SplatBatchWriter(onBatch, degree)
      const S = out.shStride
      const q = [0, 0, 0, 0]
      const step = Math.max(1, Math.floor(count / 100))
      for (let i = 0; i < count; i++) {
        const b = out.batch, j = b.count
        for (let a = 0; a < 3; a++) {
          const o = positions + i * 9 + a * 3
          let f = bytes[o] | (bytes[o + 1] << 8) | (bytes[o + 2] << 16)
          if (f & 0x800000) f -= 0x1000000
          b.positions[j * 3 + a] = f * fixed
        }
        b.opacity[j] = bytes[alphas + i] / 255
        for (let c = 0; c < 3; c++) {
          b.color[j * 3 + c] = 0.5 + SH_C0 * ((bytes[colors + i * 3 + c] / 255 - 0.5) / COLOR_SCALE)
          b.scales[j * 3 + c] = Math.exp(bytes[scales + i * 3 + c] / 16 - 10)
        }
        if (version >= 3) unpackSmallestThree(v.getUint32(rotations + i * 4, true), q)
        else {
          const o = rotations + i * 3
          q[0] = bytes[o] / 127.5 - 1
          q[1] = bytes[o + 1] / 127.5 - 1
          q[2] = bytes[o + 2] / 127.5 - 1
          q[3] = Math.sqrt(Math.max(0, 1 - (q[0] * q[0] + q[1] * q[1] + q[2] * q[2])))
        }
        out.rotation(j, q[3], q[0], q[1], q[2])
        // The file's coefficients are already coefficient-major; a degree 4 capture's fourth band is passed over.
        const o = harmonics + i * fileDim * 3
        for (let s = 0; s < S; s++) b.sh[j * S + s] = (bytes[o + s] - 128) / 128
        out.next()
        if (i % step === 0) onProgress?.(i / Math.max(1, count))
      }
      out.flush()
      onProgress?.(1)
      return out.total
    },
    close() {},
  }
}

/** A version 3 rotation into `q` = (x, y, z, w). */
export function unpackSmallestThree(word: number, q: number[]): void {
  let comp = word >>> 0
  const largest = comp >>> 30
  let sum = 0
  for (let i = 3; i >= 0; i--) {
    if (i === largest) continue
    const magnitude = comp & 511
    const negative = (comp >>> 9) & 1
    comp >>>= 10
    const value = Math.SQRT1_2 * magnitude / 511
    q[i] = negative ? -value : value
    sum += value * value
  }
  q[largest] = Math.sqrt(Math.max(0, 1 - sum))
}

/** An SPZ file's splats, decompressed once and read from memory as often as asked. */
export async function openSpz(file: Blob, onProgress?: ReadProgress): Promise<SplatSource> {
  return spzSource(await inflateSpz(file, onProgress))
}
