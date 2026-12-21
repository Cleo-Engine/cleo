// What a scan file holds, learnt from one pass over all of it (a LAS too: reading is bound by the disk, not the
// decoding, and its header's bounds and counts are not always right): the counts, the bounds, the attributes really
// present, the classes, the intensity range, the declared CRS and units, and three small views of the points for the
// review modal to show before anything is built.
//
// The views are drawn at the end from a fixed-size random sample of the points (the bounds are not known before the
// last point is read), each pixel keeping the point nearest the viewer.

import { finiteBounds, emptyBounds } from './frames'
import { FileWindow } from './fileWindow'
import { byte, type PointSource, type SplatSource } from './batches'
import { plyElement, plyKind, readPlyHeader, type PlyHeader } from './ply'
import { detectScanFormat, isSplatFormat, openPointSource, openSplatSource } from './sources'
import type { LazLoader } from './laz'
import type { Raster, ScanBounds, ScanFormat, ScanProbe, ScanProgress, ScanUp } from './types'

export interface ProbeOptions {
  /** The file's name, when `file` is a Blob without one (a File's own is used otherwise). */
  name?: string
  /** The format, when already known (else told from the file). */
  format?: ScanFormat
  /** Starts the LAZ decompressor. */
  laz?: LazLoader
  onProgress?: ScanProgress
}

/** The side of each preview, in pixels. */
export const PREVIEW_SIZE = 256
/** Points the previews are drawn from. */
const SAMPLE = 1 << 19
/** A splat this transparent is left out of the previews (a capture's haze would cover them). */
const PREVIEW_MIN_OPACITY = 0.1

/** Read all of `file` and say what it holds. */
export async function probeScan(file: Blob, opts: ProbeOptions = {}): Promise<ScanProbe> {
  const onProgress = opts.onProgress ?? (() => {})
  const format = opts.format ?? await detectScanFormat(file, opts.name)
  onProgress(0, 'Reading the header')
  if (format === 'ply') {
    const header = await readPlyHeader(new FileWindow(file))
    const kind = plyKind(header)
    if (kind === 'mesh') return meshProbe(file, header)
    if (kind === 'splats') return probeSplats(file, format, onProgress)
  } else if (isSplatFormat(format)) {
    return probeSplats(file, format, onProgress)
  }
  return probePoints(file, format, opts.laz, onProgress)
}

/** A random sample of points, kept to draw the previews from (reservoir sampling, seeded: the same file, the same views). */
class PreviewSample {
  readonly positions = new Float64Array(SAMPLE * 3)
  readonly rgb = new Uint8Array(SAMPLE * 3)
  readonly intensity = new Uint16Array(SAMPLE)
  seen = 0
  private state = 0x9e3779b9

  get size(): number {
    return Math.min(this.seen, SAMPLE)
  }

  /** The slot a new point goes to, or -1 when it is not kept. */
  slot(): number {
    const n = this.seen++
    if (n < SAMPLE) return n
    // xorshift32: a uniform pick among the n + 1 points seen.
    let s = this.state
    s ^= s << 13; s ^= s >>> 17; s ^= s << 5
    this.state = s >>> 0
    const j = Math.floor((this.state / 4294967296) * (n + 1))
    return j < SAMPLE ? j : -1
  }

  add(x: number, y: number, z: number, r: number, g: number, b: number, intensity: number): void {
    const i = this.slot()
    if (i < 0) return
    this.positions[i * 3] = x; this.positions[i * 3 + 1] = y; this.positions[i * 3 + 2] = z
    this.rgb[i * 3] = r; this.rgb[i * 3 + 1] = g; this.rgb[i * 3 + 2] = b
    this.intensity[i] = intensity
  }
}

function grow(bounds: ScanBounds, x: number, y: number, z: number): void {
  if (x < bounds.min[0]) bounds.min[0] = x
  if (x > bounds.max[0]) bounds.max[0] = x
  if (y < bounds.min[1]) bounds.min[1] = y
  if (y > bounds.max[1]) bounds.max[1] = y
  if (z < bounds.min[2]) bounds.min[2] = z
  if (z > bounds.max[2]) bounds.max[2] = z
}

async function probePoints(file: Blob, format: ScanFormat, laz: LazLoader | undefined, onProgress: ScanProgress): Promise<ScanProbe> {
  const source: PointSource = await openPointSource(file, format, { laz })
  const bounds = emptyBounds()
  const histogram = new Uint32Array(65536)
  const classCounts = new Float64Array(256)
  const sample = new PreviewSample()
  let colourSeen = false, intensitySeen = false
  let count = 0
  try {
    count = await source.stream(batch => {
      const { positions: p, rgb, intensity, classification } = batch
      for (let i = 0; i < batch.count; i++) {
        const x = p[i * 3], y = p[i * 3 + 1], z = p[i * 3 + 2]
        if (!(isFinite(x) && isFinite(y) && isFinite(z))) continue
        grow(bounds, x, y, z)
        histogram[intensity[i]]++
        classCounts[classification[i]]++
        if (intensity[i]) intensitySeen = true
        if (rgb[i * 3] | rgb[i * 3 + 1] | rgb[i * 3 + 2]) colourSeen = true
        sample.add(x, y, z, rgb[i * 3], rgb[i * 3 + 1], rgb[i * 3 + 2], intensity[i])
      }
    }, f => onProgress(0.02 + f * 0.93, 'Reading points'))
  } finally {
    source.close()
  }
  // What a format can carry is not always what a file has: a LAS of a colour format written all black has no
  // colour, and all-zero intensities or classes are no attribute either.
  const classified = classCounts.some((n, code) => code > 0 && n > 0)
  const attributes = {
    color: source.attributes.color && colourSeen,
    intensity: source.attributes.intensity && intensitySeen,
    classification: source.attributes.classification && classified,
  }
  const classes: Record<string, number> = {}
  if (attributes.classification) classCounts.forEach((n, code) => { if (n > 0) classes[String(code)] = n })
  const intensityRange = attributes.intensity ? percentiles(histogram) : [0, 65535] as [number, number]
  const b = finiteBounds(bounds)
  const defaultUp: ScanUp = source.defaultUp ?? plyUp(b)
  onProgress(0.96, 'Drawing previews')
  const colour = attributes.color ? 'rgb' : attributes.intensity ? 'intensity' : 'height'
  return {
    format,
    kind: 'pointCloud',
    canBeSplats: false,
    canBePoints: true,
    count,
    declaredCount: source.declaredCount,
    fileBytes: file.size,
    bounds: b,
    attributes,
    classes,
    intensityRange,
    shDegree: 0,
    ...(source.crs ? { crs: source.crs } : {}),
    unitsHint: source.unitsHint,
    defaultUp,
    previews: previews(sample, b, colour, intensityRange, defaultUp),
  }
}

/** A PLY of points is up along Z when Z is its thinnest extent (a survey, a floor), else along Y. */
function plyUp(b: ScanBounds): ScanUp {
  const ex = b.max[0] - b.min[0], ey = b.max[1] - b.min[1], ez = b.max[2] - b.min[2]
  return ez <= ex && ez <= ey ? 'z' : 'y'
}

/** The 1st and 99th percentile of a 16-bit histogram, at least one apart. */
function percentiles(histogram: Uint32Array): [number, number] {
  let count = 0
  for (let v = 0; v < 65536; v++) count += histogram[v]
  const lowAt = count * 0.01, highAt = count * 0.99
  let sum = 0, low = -1, high = 65535
  for (let v = 0; v < 65536; v++) {
    sum += histogram[v]
    if (low < 0 && sum > lowAt) low = v
    if (sum >= highAt && sum > 0) { high = v; break }
  }
  if (low < 0) low = 0
  if (high <= low) { if (low >= 65535) low = 65534; high = low + 1 }
  return [low, high]
}

async function probeSplats(file: Blob, format: ScanFormat, onProgress: ScanProgress): Promise<ScanProbe> {
  const inflates = format === 'spz'
  const source: SplatSource = await openSplatSource(file, format, { onInflate: f => onProgress(f * 0.4, 'Decompressing') })
  const bounds = emptyBounds()
  const largest = new Float32Array(source.declaredCount)
  const sample = new PreviewSample()
  let count = 0
  try {
    await source.stream(batch => {
      const { positions: p, scales, color, opacity } = batch
      for (let i = 0; i < batch.count; i++) {
        const x = p[i * 3], y = p[i * 3 + 1], z = p[i * 3 + 2]
        if (!(isFinite(x) && isFinite(y) && isFinite(z))) { count++; continue }
        grow(bounds, x, y, z)
        largest[count++] = Math.max(scales[i * 3], scales[i * 3 + 1], scales[i * 3 + 2])
        if (opacity[i] >= PREVIEW_MIN_OPACITY) {
          sample.add(x, y, z, byte(color[i * 3] * 255), byte(color[i * 3 + 1] * 255), byte(color[i * 3 + 2] * 255), 0)
        }
      }
    }, f => onProgress((inflates ? 0.4 : 0.02) + f * (inflates ? 0.55 : 0.93), 'Reading splats'))
  } finally {
    source.close()
  }
  const b = finiteBounds(bounds)
  const side = Math.max(b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2])
  let scaleOutliers = 0
  for (let i = 0; i < count; i++) if (largest[i] > side / 10) scaleOutliers++
  onProgress(0.96, 'Drawing previews')
  return {
    format,
    kind: 'splats',
    canBeSplats: true,
    canBePoints: true,
    count,
    declaredCount: source.declaredCount,
    fileBytes: file.size,
    bounds: b,
    attributes: { color: true, intensity: false, classification: false },
    classes: {},
    intensityRange: [0, 65535],
    shDegree: source.shDegree,
    unitsHint: null,
    defaultUp: source.defaultUp,
    previews: previews(sample, b, 'rgb', [0, 65535], source.defaultUp),
    scaleOutliers,
  }
}

function meshProbe(file: Blob, header: PlyHeader): ScanProbe {
  const vertices = plyElement(header, 'vertex')?.count ?? 0
  return {
    format: 'ply',
    kind: 'mesh',
    canBeSplats: false,
    canBePoints: false,
    count: vertices,
    declaredCount: vertices,
    fileBytes: file.size,
    bounds: { min: [0, 0, 0], max: [0, 0, 0] },
    attributes: { color: false, intensity: false, classification: false },
    classes: {},
    intensityRange: [0, 65535],
    shDegree: 0,
    unitsHint: null,
    defaultUp: 'y',
    previews: { x: blankRaster(), y: blankRaster(), z: blankRaster() },
  }
}

// --- Previews ------------------------------------------------------------------------------------------------------

function blankRaster(): Raster {
  return { width: PREVIEW_SIZE, height: PREVIEW_SIZE, pixels: new Uint8ClampedArray(PREVIEW_SIZE * PREVIEW_SIZE * 4) }
}

/** A height in 0..1 as a colour: deep blue, through green and yellow, to red. */
const RAMP: readonly [number, number, number][] = [[40, 60, 160], [40, 170, 120], [230, 210, 60], [220, 70, 50]]

function ramp(t: number, out: number[]): void {
  const f = Math.min(1, Math.max(0, t)) * (RAMP.length - 1)
  const i = Math.min(RAMP.length - 2, Math.floor(f)), k = f - i
  for (let c = 0; c < 3; c++) out[c] = RAMP[i][c] + (RAMP[i + 1][c] - RAMP[i][c]) * k
}

/**
 * The three views of the sample. Each looks along one file axis from its + side, keeping per pixel the point with
 * the largest coordinate along it. Image axes: along z, u = +x right and v = +y up; along y, u = +x and v = +z up;
 * along x, u = +y and v = +z up. The bounds keep their aspect, letterboxed in transparent pixels.
 */
function previews(sample: PreviewSample, bounds: ScanBounds, colour: 'rgb' | 'intensity' | 'height',
                  intensityRange: [number, number], up: ScanUp): ScanProbe['previews'] {
  const n = sample.size
  const colours = new Uint8Array(n * 3)
  const c = [0, 0, 0]
  const heightAxis = up === 'z' ? 2 : 1, heightSign = up === '-y' ? -1 : 1
  const h0 = heightSign > 0 ? bounds.min[heightAxis] : -bounds.max[heightAxis]
  const hSpan = Math.max(1e-12, bounds.max[heightAxis] - bounds.min[heightAxis])
  const [i0, i1] = intensityRange
  for (let i = 0; i < n; i++) {
    if (colour === 'rgb') {
      colours[i * 3] = sample.rgb[i * 3]; colours[i * 3 + 1] = sample.rgb[i * 3 + 1]; colours[i * 3 + 2] = sample.rgb[i * 3 + 2]
    } else if (colour === 'intensity') {
      const g = byte(((sample.intensity[i] - i0) / Math.max(1, i1 - i0)) * 255)
      colours[i * 3] = g; colours[i * 3 + 1] = g; colours[i * 3 + 2] = g
    } else {
      ramp((sample.positions[i * 3 + heightAxis] * heightSign - h0) / hSpan, c)
      colours[i * 3] = c[0]; colours[i * 3 + 1] = c[1]; colours[i * 3 + 2] = c[2]
    }
  }
  return {
    x: view(sample, colours, bounds, 0, 1, 2),
    y: view(sample, colours, bounds, 1, 0, 2),
    z: view(sample, colours, bounds, 2, 0, 1),
  }
}

/** The view along `depth`, with `u` to the right and `v` up. */
function view(sample: PreviewSample, colours: Uint8Array, bounds: ScanBounds, depth: number, u: number, v: number): Raster {
  const raster = blankRaster()
  const W = PREVIEW_SIZE
  const eu = bounds.max[u] - bounds.min[u], ev = bounds.max[v] - bounds.min[v]
  let scale = Math.min(eu > 0 ? W / eu : Infinity, ev > 0 ? W / ev : Infinity)
  if (!isFinite(scale)) scale = 1
  const ox = (W - eu * scale) / 2, oy = (W - ev * scale) / 2
  const nearest = new Float64Array(W * W).fill(-Infinity)
  const p = sample.positions
  for (let i = 0; i < sample.size; i++) {
    const px = Math.min(W - 1, Math.max(0, Math.floor(ox + (p[i * 3 + u] - bounds.min[u]) * scale)))
    const py = Math.min(W - 1, Math.max(0, Math.floor(oy + (p[i * 3 + v] - bounds.min[v]) * scale)))
    const at = (W - 1 - py) * W + px
    const d = p[i * 3 + depth]
    if (d <= nearest[at]) continue
    nearest[at] = d
    raster.pixels[at * 4] = colours[i * 3]
    raster.pixels[at * 4 + 1] = colours[i * 3 + 1]
    raster.pixels[at * 4 + 2] = colours[i * 3 + 2]
    raster.pixels[at * 4 + 3] = 255
  }
  return raster
}
