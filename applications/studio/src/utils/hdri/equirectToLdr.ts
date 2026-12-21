import { gammaEncode, rgbeScale, softClip } from 'cleo/core/math'
import type { RgbeImage } from './rgbe'

// An HDR equirectangular panorama (an HDRI sky) as an 8-bit 2:1 image: what a Skybox shows as a panorama
// (SkyboxNode.panoramaId, wrapped onto a cube by the renderer), a texture of the project like any other. Pure and
// DOM-free, so it runs in the import worker (workers/importJobs.ts `hdriToPanorama`) and in tests.
//
// The same encoding as the cut faces (equirectToCube.ts): scaled by the exposure, eased under 1 (softClip, so a bright
// sky keeps its clouds), encoded with 1/2.2 for the sky's shader to decode; not tonemapped. The rows stay as the
// panorama has them, the top row straight up, as the engine's panoramas are (core/math directionToEquirect).

export interface PanoramaOptions {
  /** The image's width in pixels, at most the panorama's (its height is half). Default: the panorama's width. */
  width?: number
  /** Exposure, in stops, applied before the soft clip. Default 0. */
  exposureEv?: number
}

/** An RGBA8 image (alpha 255), `width` × `height`, row 0 at the top. */
export interface PanoramaPixels {
  readonly width: number
  readonly height: number
  readonly pixels: Uint8ClampedArray
}

const SCALE = new Float64Array(256)
for (let e = 0; e < 256; e++) SCALE[e] = rgbeScale(e)

/** `src` as an 8-bit panorama `options.width` wide: each pixel the average of the panorama's texels it covers. */
export function equirectToLdr(src: RgbeImage, options: PanoramaOptions = {}): PanoramaPixels {
  const { width: sw, height: sh, rgbe } = src
  const width = Math.max(2, Math.min(sw, Math.round(options.width ?? sw)))
  const height = Math.max(1, Math.round(width / 2))
  const gain = Math.pow(2, options.exposureEv ?? 0)
  const pixels = new Uint8ClampedArray(width * height * 4)
  // The source rows and columns each output pixel covers (at least one of each).
  const span = (i: number, n: number, of: number): [number, number] => {
    const a = Math.floor((i * of) / n), b = Math.max(a + 1, Math.floor(((i + 1) * of) / n))
    return [a, Math.min(of, b)]
  }
  for (let y = 0; y < height; y++) {
    const [y0, y1] = span(y, height, sh)
    for (let x = 0; x < width; x++) {
      const [x0, x1] = span(x, width, sw)
      let r = 0, g = 0, b = 0
      for (let yy = y0; yy < y1; yy++) {
        for (let xx = x0; xx < x1; xx++) {
          const i = (yy * sw + xx) * 4
          const k = SCALE[rgbe[i + 3]]
          if (k === 0) continue
          r += (rgbe[i] + 0.5) * k
          g += (rgbe[i + 1] + 0.5) * k
          b += (rgbe[i + 2] + 0.5) * k
        }
      }
      const w = gain / ((y1 - y0) * (x1 - x0))
      const o = (y * width + x) * 4
      pixels[o] = Math.round(gammaEncode(softClip(r * w)) * 255)
      pixels[o + 1] = Math.round(gammaEncode(softClip(g * w)) * 255)
      pixels[o + 2] = Math.round(gammaEncode(softClip(b * w)) * 255)
      pixels[o + 3] = 255
    }
  }
  return { width, height, pixels }
}
