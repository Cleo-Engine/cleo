import { describe, expect, it } from 'vitest'
import { existsSync, readFileSync } from 'node:fs'
import { deflateSync } from 'node:zlib'
import { decodeExr, isExr } from '../src/utils/hdri/exr'

// The OpenEXR reader for HDRI skies (utils/hdri/exr.ts). Small EXRs are written here in NONE, RLE, ZIPS and ZIP, with
// half and float channels, and read back. PIZ, ambientCG's compression, has no writer here: it was checked against a
// real ambientCG panorama (its decode correlates 0.996 with the sky's own tonemapped JPG), and that file is read again
// when CLEO_EXR_SAMPLE names it.

const enum T { Uint = 0, Half = 1, Float = 2 }

function toHalf(v: number): number {
  const f = new Float32Array([v])
  const x = new Uint32Array(f.buffer)[0]
  const s = (x >>> 16) & 0x8000
  let e = ((x >>> 23) & 0xff) - 127 + 15
  const m = x & 0x7fffff
  if (e <= 0) return s
  if (e >= 31) return s | 0x7c00
  return s | (e << 10) | (m >> 13)
}

/** The bytes OpenEXR's ZIP and RLE store: the samples split into halves, each byte stored as a difference + 128. */
function predict(raw: Uint8Array): Uint8Array {
  const t = new Uint8Array(raw.length)
  const half = (raw.length + 1) >> 1
  for (let i = 0, a = 0, b = half; i < raw.length; i++) { if (i % 2 === 0) t[a++] = raw[i]; else t[b++] = raw[i] }
  const p = new Uint8Array(t.length)
  p[0] = t[0]
  for (let i = 1; i < t.length; i++) p[i] = (t[i] - t[i - 1] + 128 + 256) & 0xff
  return p
}

/** RLE as OpenEXR writes it, literal runs only (enough for the reader's two run kinds: tested with repeats below). */
function rle(data: Uint8Array): Uint8Array {
  const out: number[] = []
  let i = 0
  while (i < data.length) {
    let run = 1
    while (i + run < data.length && run < 127 && data[i + run] === data[i]) run++
    if (run >= 3) { out.push(run - 1, data[i]); i += run; continue }
    const n = Math.min(127, data.length - i)
    out.push((-n) & 0xff, ...data.subarray(i, i + n))
    i += n
  }
  return Uint8Array.from(out)
}

/** A scanline EXR of `width` × `height` with the given channels (alphabetical, as files keep them), from `pixel`. */
function writeExr(width: number, height: number, compression: number, type: T,
                  pixel: (x: number, y: number) => [number, number, number], channels = ['B', 'G', 'R'], yMin = 0): Uint8Array {
  const parts: number[] = []
  const u8 = (...v: number[]) => parts.push(...v)
  const u32 = (v: number) => u8(v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255)
  const str = (s: string) => u8(...Array.from(s, c => c.charCodeAt(0)), 0)
  const attr = (name: string, typeName: string, value: number[]) => { str(name); str(typeName); u32(value.length); u8(...value) }
  u32(20000630); u32(2)
  const chlist: number[] = []
  for (const c of channels) {
    chlist.push(...Array.from(c, ch => ch.charCodeAt(0)), 0)
    chlist.push(type, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0)
  }
  chlist.push(0)
  attr('channels', 'chlist', chlist)
  attr('compression', 'compression', [compression])
  const box = (a: number, b: number, c: number, d: number) => [a, b, c, d].flatMap(v => [v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255])
  attr('dataWindow', 'box2i', box(0, yMin, width - 1, yMin + height - 1))
  attr('displayWindow', 'box2i', box(0, yMin, width - 1, yMin + height - 1))
  attr('lineOrder', 'lineOrder', [0])
  u8(0)
  const lines = compression === 3 ? 16 : 1
  const blocks = Math.ceil(height / lines)
  const tableAt = parts.length
  for (let i = 0; i < blocks; i++) { u32(0); u32(0) }
  const size = type === T.Half ? 2 : 4
  for (let b = 0; b < blocks; b++) {
    const offset = parts.length
    parts[tableAt + b * 8] = offset & 255
    parts[tableAt + b * 8 + 1] = (offset >>> 8) & 255
    parts[tableAt + b * 8 + 2] = (offset >>> 16) & 255
    parts[tableAt + b * 8 + 3] = (offset >>> 24) & 255
    const y0 = b * lines
    const n = Math.min(lines, height - y0)
    const raw = new Uint8Array(n * width * channels.length * size)
    const view = new DataView(raw.buffer)
    let at = 0
    for (let ly = 0; ly < n; ly++) {
      const rgb = Array.from({ length: width }, (_, x) => pixel(x, y0 + ly))
      for (const c of channels) {
        const k = c === 'R' ? 0 : c === 'G' ? 1 : c === 'B' ? 2 : 0
        for (let x = 0; x < width; x++) {
          const v = c === 'A' ? 1 : c === 'Y' ? rgb[x][0] : rgb[x][k]
          if (type === T.Half) view.setUint16(at, toHalf(v), true)
          else if (type === T.Float) view.setFloat32(at, v, true)
          else view.setUint32(at, v, true)
          at += size
        }
      }
    }
    const data = compression === 0 ? raw : compression === 1 ? rle(predict(raw)) : new Uint8Array(deflateSync(predict(raw)))
    u32(y0 + yMin)
    u32(data.length)
    u8(...data)
  }
  return Uint8Array.from(parts)
}

/** A decoded pixel back to floats. */
const rgbOf = (img: { width: number; rgbe: Uint8Array }, x: number, y: number) => {
  const i = (y * img.width + x) * 4
  const e = img.rgbe[i + 3]
  const f = e ? 2 ** (e - 136) : 0
  return [img.rgbe[i] * f, img.rgbe[i + 1] * f, img.rgbe[i + 2] * f]
}

const pattern = (x: number, y: number): [number, number, number] => [0.25 + x * 0.5, 2 + y, 0.01 * (x + 1) * (y + 1)]

describe('the EXR reader', () => {
  it('knows an EXR by its first bytes', () => {
    expect(isExr(writeExr(2, 2, 0, T.Half, pattern))).toBe(true)
    expect(isExr(new TextEncoder().encode('#?RADIANCE\n'))).toBe(false)
  })

  for (const [name, compression] of [['NONE', 0], ['RLE', 1], ['ZIPS', 2], ['ZIP', 3]] as const) {
    for (const [typeName, type] of [['half', T.Half], ['float', T.Float]] as const) {
      it(`reads ${name} ${typeName} scanlines, row 0 at the top`, async () => {
        const w = 7, h = 21 // ZIP's 16-line blocks end short
        const img = await decodeExr(writeExr(w, h, compression, type, pattern))
        expect([img.width, img.height]).toEqual([w, h])
        for (const [x, y] of [[0, 0], [3, 5], [6, 20], [2, 17]]) {
          const want = pattern(x, y)
          const got = rgbOf(img, x, y)
          // RGBE keeps one exponent per pixel: each channel is exact to 1/128 of the pixel's brightest one (and a
          // half to about 1/1024 of itself).
          const step = Math.max(...want) / 128 + Math.max(...want) / 1024
          for (let k = 0; k < 3; k++) expect(Math.abs(got[k] - want[k]), `(${x},${y})[${k}]`).toBeLessThanOrEqual(step)
        }
      })
    }
  }

  it('reads an alpha channel past, a gray (Y) image as gray, a data window not at 0, and runs of repeats', async () => {
    const flat = (): [number, number, number] => [1, 1, 1]
    const rgba = await decodeExr(writeExr(40, 3, 1, T.Half, flat, ['A', 'B', 'G', 'R']))
    expect(rgbOf(rgba, 39, 2).map(v => Math.round(v * 100) / 100)).toEqual([1, 1, 1])
    const gray = await decodeExr(writeExr(4, 4, 0, T.Float, (x) => [x, 0, 0], ['Y'], 100))
    expect(rgbOf(gray, 3, 3).map(Math.round)).toEqual([3, 3, 3])
  })

  it('refuses what it cannot read, saying why', async () => {
    const tiled = writeExr(2, 2, 0, T.Half, pattern)
    tiled[4] |= 0x00; tiled[5] |= 0x02 // the version's "tiled" bit
    await expect(decodeExr(tiled)).rejects.toThrow(/Tiled/)
    const b44 = writeExr(2, 2, 0, T.Half, pattern)
    // The compression attribute's value byte follows its "compression\0compression\0" + size.
    const marker = new TextEncoder().encode('compression\0compression\0')
    const at = b44.findIndex((_, i) => marker.every((m, k) => b44[i + k] === m)) + marker.length + 4
    b44[at] = 6
    await expect(decodeExr(b44)).rejects.toThrow(/B44/)
    await expect(decodeExr(new Uint8Array(4))).rejects.toThrow()
  })

  it.skipIf(!process.env.CLEO_EXR_SAMPLE || !existsSync(process.env.CLEO_EXR_SAMPLE))('reads a real PIZ panorama (CLEO_EXR_SAMPLE)', async () => {
    const img = await decodeExr(new Uint8Array(readFileSync(process.env.CLEO_EXR_SAMPLE!)))
    expect(img.width).toBe(img.height * 2)
    let lit = 0
    for (let i = 3; i < img.rgbe.length; i += 4) if (img.rgbe[i]) lit++
    expect(lit / (img.width * img.height)).toBeGreaterThan(0.99)
  })
})
