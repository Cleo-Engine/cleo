import { CUBE_FACES, cubeFaceTexelDirection, directionToEquirect, gammaEncode, rgbeScale, softClip } from 'cleo/core/math'
import type { RgbeImage } from './rgbe'

// An HDR equirectangular panorama (an HDRI sky) cut into the six faces of a Skybox. Pure and DOM-free, so it runs in
// the import worker (workers/importJobs.ts `hdriToCube`) and in tests.
//
// Each face texel looks in the direction the cubemap convention gives it (cubeFaceTexelDirection: what the Skybox's
// shader samples with), and takes the panorama's colour there (directionToEquirect: the engine's lat/long layout),
// bilinear, averaged over `supersample`² points. The Skybox holds 8-bit sRGB-ish faces that its shader decodes with
// pow 2.2, so the HDR value is scaled by the exposure, eased under 1 (softClip, so a bright sky keeps its clouds
// instead of clipping flat) and encoded with the inverse 1/2.2. Not tonemapped: the frame's tonemapper runs after.

export interface CubeFaceOptions {
  /** Each face's width and height in pixels. Default: the panorama's width / 4 (about one texel per texel at the horizon). */
  faceSize?: number
  /** Exposure, in stops, applied before the soft clip. Default 0. */
  exposureEv?: number
  /** Points averaged per face texel, per axis. Default 2. */
  supersample?: number
}

/** Six RGBA8 images (alpha 255), in CUBE_FACES order, `size` × `size`, row 0 at the top. */
export interface CubeFacePixels {
  readonly size: number
  readonly faces: Uint8ClampedArray[]
}

const SCALE = new Float64Array(256)
for (let e = 0; e < 256; e++) SCALE[e] = rgbeScale(e)

/** Cut `src` into six cube faces. */
export function equirectToCubeFaces(src: RgbeImage, options: CubeFaceOptions = {}): CubeFacePixels {
  const { width, height, rgbe } = src
  const size = Math.max(1, Math.round(options.faceSize ?? width / 4))
  const ss = Math.max(1, Math.round(options.supersample ?? 2))
  const gain = Math.pow(2, options.exposureEv ?? 0) / (ss * ss)
  const dir = [0, 0, 0]
  const acc = [0, 0, 0]

  // Bilinear, wrapping across the panorama's left/right seam and clamping at the poles, adding into `acc`.
  const sample = (u: number, v: number) => {
    const fx = u * width - 0.5
    const fy = v * height - 0.5
    const x0 = Math.floor(fx), y0 = Math.floor(fy)
    const tx = fx - x0, ty = fy - y0
    const xa = ((x0 % width) + width) % width
    const xb = (xa + 1) % width
    const ya = Math.min(height - 1, Math.max(0, y0))
    const yb = Math.min(height - 1, Math.max(0, y0 + 1))
    const add = (x: number, y: number, w: number) => {
      if (w === 0) return
      const i = (y * width + x) * 4
      const k = SCALE[rgbe[i + 3]] * w
      if (k === 0) return
      acc[0] += (rgbe[i] + 0.5) * k
      acc[1] += (rgbe[i + 1] + 0.5) * k
      acc[2] += (rgbe[i + 2] + 0.5) * k
    }
    add(xa, ya, (1 - tx) * (1 - ty))
    add(xb, ya, tx * (1 - ty))
    add(xa, yb, (1 - tx) * ty)
    add(xb, yb, tx * ty)
  }

  const faces: Uint8ClampedArray[] = []
  for (let face = 0; face < CUBE_FACES.length; face++) {
    const out = new Uint8ClampedArray(size * size * 4)
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        acc[0] = acc[1] = acc[2] = 0
        for (let j = 0; j < ss; j++) {
          for (let i = 0; i < ss; i++) {
            cubeFaceTexelDirection(face, (x + (i + 0.5) / ss) / size, (y + (j + 0.5) / ss) / size, dir)
            const [u, v] = directionToEquirect(dir[0], dir[1], dir[2])
            sample(u, v)
          }
        }
        const o = (y * size + x) * 4
        out[o] = Math.round(gammaEncode(softClip(acc[0] * gain)) * 255)
        out[o + 1] = Math.round(gammaEncode(softClip(acc[1] * gain)) * 255)
        out[o + 2] = Math.round(gammaEncode(softClip(acc[2] * gain)) * 255)
        out[o + 3] = 255
      }
    }
    faces.push(out)
  }
  return { size, faces }
}
