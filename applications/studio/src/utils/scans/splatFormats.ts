// Gaussian splat captures as one stream of splat batches, whatever the file: a splat PLY, a .splat, or (spz.ts) an
// SPZ. Every reader hands over linear scales, a normalized (w, x, y, z) rotation, a 0..1 opacity, the base colour
// (0.5 + SH_C0 · dc, not clamped) and the higher harmonics coefficient-major, channel inner.

import { SH_C0 } from 'cleo/splats/sh'
import { MAX_SH_DEGREE, shCoefficients } from 'cleo/splats/container'
import { FileWindow } from './fileWindow'
import { SplatBatchWriter, sigmoid, type SplatSource } from './batches'
import { plyElement, plyKind, streamPlyElement, type PlyHeader } from './ply'

/**
 * The harmonic degree a PLY's f_rest_* count stands for (0, 9, 24, 45 -> 0..3). A count past degree 3 (a degree 4
 * capture) keeps its first three bands.
 */
export function degreeOfRestCount(rest: number): number {
  const perChannel = Math.floor(rest / 3)
  let degree = 0
  while (degree < MAX_SH_DEGREE && shCoefficients(degree + 1) <= perChannel) degree++
  return degree
}

/**
 * A splat PLY's splats. The file stores opacity as a logit (`opacity`; some writers store it as it is, 0..1, as
 * `opacity_linear`), scales as logarithms and the rotation as rot_0..3 = w, x, y, z; its f_rest_* are channel-major
 * (f_rest_{c*M+k}, M per channel), turned here into coefficient k channel c at k*3+c. A `SplatRenderMode: mip` comment
 * says the capture is drawn antialiased.
 */
export function openPlySplats(win: FileWindow, header: PlyHeader): SplatSource {
  if (plyKind(header) !== 'splats') throw new Error('This PLY file holds no Gaussian splats')
  const vertex = plyElement(header, 'vertex')!
  const restCount = vertex.properties.filter(p => /^f_rest_\d+$/.test(p.name)).length
  const degree = degreeOfRestCount(restCount)
  const perChannel = Math.floor(restCount / 3)
  const K = shCoefficients(degree)
  // A logit when the file has one, else the opacity itself.
  const linearOpacity = !vertex.properties.some(p => p.name === 'opacity')
  const wanted = ['x', 'y', 'z', 'f_dc_0', 'f_dc_1', 'f_dc_2', linearOpacity ? 'opacity_linear' : 'opacity',
    'scale_0', 'scale_1', 'scale_2', 'rot_0', 'rot_1', 'rot_2', 'rot_3']
  const REST = wanted.length
  for (let k = 0; k < K; k++) for (let c = 0; c < 3; c++) wanted.push(`f_rest_${c * perChannel + k}`)
  const W = wanted.length

  return {
    format: 'ply',
    declaredCount: vertex.count,
    shDegree: degree,
    defaultUp: '-y',
    antialiased: header.comments.some(c => /^SplatRenderMode\s*:\s*mip\b/i.test(c)),
    async stream(onBatch, onProgress) {
      const out = new SplatBatchWriter(onBatch, degree)
      const S = out.shStride
      await streamPlyElement(win, header, 'vertex', wanted, (values, n) => {
        const b = out.batch
        for (let r = 0; r < n; r++) {
          const row = r * W, j = b.count
          b.positions[j * 3] = values[row]
          b.positions[j * 3 + 1] = values[row + 1]
          b.positions[j * 3 + 2] = values[row + 2]
          b.color[j * 3] = 0.5 + SH_C0 * values[row + 3]
          b.color[j * 3 + 1] = 0.5 + SH_C0 * values[row + 4]
          b.color[j * 3 + 2] = 0.5 + SH_C0 * values[row + 5]
          b.opacity[j] = linearOpacity ? Math.min(1, Math.max(0, values[row + 6])) : sigmoid(values[row + 6])
          b.scales[j * 3] = Math.exp(values[row + 7])
          b.scales[j * 3 + 1] = Math.exp(values[row + 8])
          b.scales[j * 3 + 2] = Math.exp(values[row + 9])
          out.rotation(j, values[row + 10], values[row + 11], values[row + 12], values[row + 13])
          // `wanted` already lists the harmonics coefficient-major, so they copy straight across.
          for (let s = 0; s < S; s++) b.sh[j * S + s] = values[row + REST + s] || 0
          out.next()
        }
      }, onProgress, 8192)
      out.flush()
      return out.total
    },
    close() {},
  }
}

/** Bytes a .splat record takes. */
export const DOT_SPLAT_STRIDE = 32

/**
 * A .splat file: 32-byte records of position (f32 x3), linear scale (f32 x3), colour and opacity (u8 x4) and
 * rotation (u8 x4: w, x, y, z, each (b - 128) / 128). No harmonics.
 */
export function openDotSplat(win: FileWindow): SplatSource {
  const count = Math.floor(win.size / DOT_SPLAT_STRIDE)
  return {
    format: 'splat',
    declaredCount: count,
    shDegree: 0,
    defaultUp: '-y',
    async stream(onBatch, onProgress) {
      const out = new SplatBatchWriter(onBatch, 0)
      const end = count * DOT_SPLAT_STRIDE
      for await (const { offset, bytes } of win.windows(0, end, DOT_SPLAT_STRIDE)) {
        const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
        const n = Math.floor(bytes.byteLength / DOT_SPLAT_STRIDE)
        const b = out.batch
        for (let i = 0; i < n; i++) {
          const o = i * DOT_SPLAT_STRIDE, j = b.count
          b.positions[j * 3] = view.getFloat32(o, true)
          b.positions[j * 3 + 1] = view.getFloat32(o + 4, true)
          b.positions[j * 3 + 2] = view.getFloat32(o + 8, true)
          b.scales[j * 3] = view.getFloat32(o + 12, true)
          b.scales[j * 3 + 1] = view.getFloat32(o + 16, true)
          b.scales[j * 3 + 2] = view.getFloat32(o + 20, true)
          b.color[j * 3] = bytes[o + 24] / 255
          b.color[j * 3 + 1] = bytes[o + 25] / 255
          b.color[j * 3 + 2] = bytes[o + 26] / 255
          b.opacity[j] = bytes[o + 27] / 255
          out.rotation(j, (bytes[o + 28] - 128) / 128, (bytes[o + 29] - 128) / 128, (bytes[o + 30] - 128) / 128, (bytes[o + 31] - 128) / 128)
          out.next()
        }
        onProgress?.((offset + bytes.byteLength) / Math.max(1, end))
      }
      out.flush()
      return out.total
    },
    close() {},
  }
}
