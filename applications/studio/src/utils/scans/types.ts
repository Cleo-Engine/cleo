// What a scan import (a point cloud or a Gaussian splat capture) learns of a file and what the person decides about
// it: shared by the readers and builders the import worker runs (this folder) and the review modal on the main
// thread. Types only, so the modal can import them without pulling the readers in.

/** The scan formats Studio reads. */
export type ScanFormat = 'ply' | 'las' | 'laz' | 'splat' | 'spz'

/** What a file holds: points, Gaussian splats, or (a PLY only) a mesh, which is not imported as a scan. */
export type ScanKind = 'pointCloud' | 'splats' | 'mesh'

/** Which of the FILE's axes points up: +Z (surveys), +Y, or -Y (most splat captures). */
export type ScanUp = 'z' | 'y' | '-y'

/** The length unit of the file's coordinates: metres, centimetres, millimetres, international or US survey feet. */
export type ScanUnits = 'm' | 'cm' | 'mm' | 'ft' | 'usft'

/** An RGBA8 image, row 0 at the top. */
export interface Raster {
  width: number
  height: number
  pixels: Uint8ClampedArray
}

/** An axis-aligned box. */
export interface ScanBounds {
  min: [number, number, number]
  max: [number, number, number]
}

/** What a file was found to hold, from one pass over all of it. */
export interface ScanProbe {
  format: ScanFormat
  kind: ScanKind
  /** Whether the file can be imported as Gaussian splats (a splat PLY, .splat, .spz). */
  canBeSplats: boolean
  /** Whether it can be imported as a point cloud (any point file, and a splat file's centres). */
  canBePoints: boolean
  /** Points (or splats) read. */
  count: number
  /** Points (or splats) the file's header declared. */
  declaredCount: number
  fileBytes: number
  /** The points' bounds in the FILE's frame and units. */
  bounds: ScanBounds
  attributes: { color: boolean; intensity: boolean; classification: boolean }
  /** Points per classification code, as strings of the code (empty without classification). */
  classes: Record<string, number>
  /** The 1st and 99th percentile of the raw 16-bit intensities ([0, 65535] without intensity). */
  intensityRange: [number, number]
  /** The splats' spherical harmonic degree (0 for points). */
  shDegree: number
  /** The coordinate reference system the file declares (WKT, or EPSG:n). */
  crs?: string
  /** The units the file declares, when it does. */
  unitsHint: ScanUnits | null
  /** The up axis to offer first. */
  defaultUp: ScanUp
  /** Orthographic views of the file frame along each axis, seen from its + side (see probe.ts). */
  previews: { x: Raster; y: Raster; z: Raster }
  /** Splats whose largest scale is over a tenth of the bounds' largest side. */
  scaleOutliers?: number
}

/** How a scan is turned into an asset. */
export interface ScanBuildOptions {
  kind: 'pointCloud' | 'splats'
  up: ScanUp
  units: ScanUnits
  /** Move the bounds' centre to the asset's origin (the full-precision offset is kept in the header's origin). */
  centre: boolean
  /** Keep about this many points (a deterministic subsample); null keeps all. */
  maxPoints: number | null
  /** Splats less opaque than this (0..1) are dropped. */
  minOpacity: number
}

/** Progress of a long job: 0..1 and what it is doing. */
export type ScanProgress = (fraction: number, stage: string) => void

/**
 * A run of points as a reader hands them over, in the file's frame and units. Valid only during the call it is
 * passed to: readers fill the same arrays again for the next batch.
 */
export interface PointBatch {
  count: number
  /** x, y, z per point. */
  positions: Float64Array
  /** Raw 16-bit intensity (0 without). */
  intensity: Uint16Array
  /** sRGB r, g, b per point (white without colour). */
  rgb: Uint8Array
  /** Classification code (0 without). */
  classification: Uint8Array
}

/** A run of Gaussian splats as a reader hands them over, in the file's frame and units. Valid only during the call. */
export interface SplatBatch {
  count: number
  /** Centre x, y, z per splat. */
  positions: Float64Array
  /** Linear standard deviations along the splat's own axes, 3 per splat. */
  scales: Float32Array
  /** Unit quaternion w, x, y, z per splat. */
  rotations: Float32Array
  /** 0..1 per splat. */
  opacity: Float32Array
  /** The base colour (0.5 + SH_C0 · dc) per channel, display-encoded, NOT clamped. */
  color: Float32Array
  /** The higher harmonics: shCoefficients(degree) × 3 per splat, coefficient k (0-based, SH index k+1) channel c at k*3+c. */
  sh: Float32Array
}
