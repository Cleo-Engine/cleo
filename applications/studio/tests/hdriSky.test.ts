import { describe, it, expect } from 'vitest'
import { directionToEquirect, cubeFaceTexelDirection } from 'cleo/core/math'
import { HdrFormatError, decodeRadianceHdr, encodeRadianceHdr } from '../src/utils/hdri/rgbe'
import { equirectToCubeFaces } from '../src/utils/hdri/equirectToCube'
import { equirectToLdr } from '../src/utils/hdri/equirectToLdr'
import { runImportJob } from '../src/workers/importJobs'

// An HDRI sky from an asset source (features/assetSources): the Radiance .hdr reader (utils/hdri/rgbe.ts) and the
// cut into a Skybox's six faces (utils/hdri/equirectToCube.ts), as the import worker runs them.

const text = (s: string) => Uint8Array.from(s, c => c.charCodeAt(0))
const concat = (...parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let o = 0
  for (const p of parts) { out.set(p, o); o += p.length }
  return out
}

/** A panorama whose colour says where it looks: red where +X is, green up, blue towards -Z. */
function directionCoded(width: number, height: number): Float32Array {
  const rgb = new Float32Array(width * height * 3)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const lon = ((x + 0.5) / width - 0.5) * 2 * Math.PI
      const lat = (0.5 - (y + 0.5) / height) * Math.PI
      const d = [Math.cos(lat) * Math.sin(lon), Math.sin(lat), -Math.cos(lat) * Math.cos(lon)]
      const i = (y * width + x) * 3
      rgb[i] = Math.max(0, d[0]) * 0.6
      rgb[i + 1] = Math.max(0, d[1]) * 0.6
      rgb[i + 2] = Math.max(0, -d[2]) * 0.6
    }
  }
  return rgb
}

describe('the Radiance .hdr reader', () => {
  it('reads run-length encoded and flat files alike, row 0 at the top', () => {
    const w = 16, h = 8
    const rgb = directionCoded(w, h)
    for (const rle of [true, false]) {
      const img = decodeRadianceHdr(encodeRadianceHdr(w, h, rgb, rle))
      expect(img.width).toBe(w)
      expect(img.height).toBe(h)
      // The top row looks up: green there, none at the bottom.
      const g = (x: number, y: number) => img.rgbe[(y * w + x) * 4 + 1]
      expect(g(3, 0)).toBeGreaterThan(g(3, h - 1))
    }
  })

  it('keeps a value through the RGBE encoding', () => {
    const img = decodeRadianceHdr(encodeRadianceHdr(8, 1, Float32Array.from({ length: 24 }, (_, i) => (i % 3 === 0 ? 3.5 : 0.25))))
    const p = img.rgbe.subarray(0, 4)
    const scale = Math.pow(2, p[3] - 136)
    expect((p[0] + 0.5) * scale).toBeCloseTo(3.5, 1)
    expect((p[1] + 0.5) * scale).toBeCloseTo(0.25, 1)
  })

  it('says what is wrong with a file it cannot read', () => {
    expect(() => decodeRadianceHdr(text('PNG'))).toThrow(HdrFormatError)
    expect(() => decodeRadianceHdr(text('#?RADIANCE\nFORMAT=32-bit_rle_xyze\n\n-Y 1 +X 1\n\0\0\0\0'))).toThrow(/xyze/)
    expect(() => decodeRadianceHdr(text('#?RADIANCE\n\n+Y 1 +X 1\n\0\0\0\0'))).toThrow(/orientation/)
    expect(() => decodeRadianceHdr(concat(text('#?RADIANCE\n\n-Y 2 +X 1\n'), new Uint8Array(4)))).toThrow(/ends/)
  })
})

describe('the cut into sky faces', () => {
  const w = 64, h = 32
  const img = decodeRadianceHdr(encodeRadianceHdr(w, h, directionCoded(w, h)))
  // An odd size, so each face has a texel at its very centre.
  const { size, faces } = equirectToCubeFaces(img, { faceSize: 9, supersample: 1 })
  const at = (face: number, x: number, y: number) => {
    const i = (y * size + x) * 4
    return [faces[face][i], faces[face][i + 1], faces[face][i + 2], faces[face][i + 3]]
  }

  it('makes six opaque faces of the size asked for', () => {
    expect(size).toBe(9)
    expect(faces).toHaveLength(6)
    for (const f of faces) expect(f.length).toBe(9 * 9 * 4)
    expect(at(0, 4, 4)[3]).toBe(255)
  })

  it('puts each part of the panorama on the face that looks at it', () => {
    // +X is red, +Y green, -Z blue; each of those faces is brightest in its own channel.
    const [r0, g0, b0] = at(0, 4, 4)
    expect(r0).toBeGreaterThan(g0)
    expect(r0).toBeGreaterThan(b0)
    const [r2, g2, b2] = at(2, 4, 4)
    expect(g2).toBeGreaterThan(r2)
    expect(g2).toBeGreaterThan(b2)
    const [r5, g5, b5] = at(5, 4, 4)
    expect(b5).toBeGreaterThan(r5)
    expect(b5).toBeGreaterThan(g5)
    // -X and -Y and +Z look where the panorama is (nearly) black. Compared in linear light: the faces are stored
    // gamma-encoded, which lifts a dark value a long way.
    const linear = (c: number) => Math.pow(c / 255, 2.2)
    for (const face of [1, 3, 4]) expect(linear(Math.max(...at(face, 4, 4).slice(0, 3)))).toBeLessThan(0.04)
    expect(linear(r0)).toBeGreaterThan(0.4)
  })

  it('keeps the sky upright: the top rows of a side face are nearer the zenith than its bottom rows', () => {
    // Green (up) grows towards the top of the -Z face.
    expect(at(5, 4, 0)[1]).toBeGreaterThan(at(5, 4, 8)[1])
    // And the face texel the converter used for a side face's top row agrees with the direction math.
    const d = cubeFaceTexelDirection(5, 0.5, 0.0625)
    expect(directionToEquirect(d[0], d[1], d[2])[1]).toBeLessThan(0.5)
  })

  it('runs as an import-worker job', async () => {
    const file = new File([encodeRadianceHdr(w, h, directionCoded(w, h)) as BlobPart], 'sky.hdr')
    const { result, transfer } = await runImportJob({ kind: 'hdriToCube', file, faceSize: 4 })
    expect(result.kind).toBe('hdriToCube')
    if (result.kind !== 'hdriToCube') return
    expect([result.width, result.height, result.size, result.faces.length]).toEqual([w, h, 4, 6])
    expect(transfer).toHaveLength(6)
  })
})

describe('an HDRI as a panorama', () => {
  // The 2:1 image a Skybox shows as its panorama (utils/hdri/equirectToLdr.ts): the same encoding as the faces, its
  // rows as the panorama has them, so the renderer's wrap (panoramaCube.wgsl) looks the way the faces do.
  it('keeps the panorama\'s layout, the top row up, and encodes as the faces do', () => {
    const w = 32, h = 16
    const img = decodeRadianceHdr(encodeRadianceHdr(w, h, directionCoded(w, h)))
    const pano = equirectToLdr(img)
    expect([pano.width, pano.height]).toEqual([32, 16])
    const at = (x: number, y: number, c: number) => pano.pixels[(y * pano.width + x) * 4 + c]
    // Green (up) at the top row, not the bottom; blue (towards -Z) in the centre column at the horizon.
    expect(at(16, 0, 1)).toBeGreaterThan(at(16, 15, 1))
    expect(at(16, 8, 2)).toBeGreaterThan(at(0, 8, 2))
    // The faces' look in the same direction, -Z at the horizon, is the same colour.
    const faces = equirectToCubeFaces(img, { faceSize: 8 })
    const minusZ = faces.faces[5]
    const centre = (8 * 4 + 4) * 4 + 2
    expect(Math.abs(minusZ[centre] - at(16, 8, 2))).toBeLessThan(12)
    expect(pano.pixels[3]).toBe(255)
  })

  it('averages down to a narrower width, half as tall', () => {
    const img = decodeRadianceHdr(encodeRadianceHdr(64, 32, new Float32Array(64 * 32 * 3).fill(0.5)))
    const pano = equirectToLdr(img, { width: 16 })
    expect([pano.width, pano.height]).toEqual([16, 8])
    const v = Math.round(255 * Math.pow(0.5, 1 / 2.2))
    expect(Math.abs(pano.pixels[0] - v)).toBeLessThan(6)
  })

  it('runs as an import job', async () => {
    const file = new File([encodeRadianceHdr(16, 8, directionCoded(16, 8)) as BlobPart], 'sky.hdr')
    const { result, transfer } = await runImportJob({ kind: 'hdriToPanorama', file })
    expect(result.kind).toBe('hdriToPanorama')
    if (result.kind !== 'hdriToPanorama') return
    expect([result.width, result.height, result.pixels.length]).toEqual([16, 8, 16 * 8 * 4])
    expect(transfer).toHaveLength(1)
  })
})
