// What a volume scan import reads and decides (docs/studio/volume-scans.md): the scans found among the files given
// (a NIfTI or NRRD file, a DICOM series, each with the labels that go with it), how each looks from three sides,
// and what the review chose for it.

import type { VolumeGrid } from 'cleo/volumeScans/encode'
import type { VolumeLabel, VolumeWindow } from 'cleo/volumeScans/container'

/** The kinds of file a volume scan is read from. */
export type VolumeFormat = 'nifti' | 'nrrd' | 'dicom'

/** A grayscale picture, RGBA bytes (the previews). */
export interface VolumeRaster {
  width: number
  height: number
  pixels: Uint8ClampedArray
}

/** One scan found among the files: what it is, where it came from, and how it looks. */
export interface VolumeProbe {
  /** Where the worker keeps the scan it read, until it is built or let go of. */
  token: string
  /** A name to start with: the file's, or the series folder's. */
  name: string
  format: VolumeFormat
  /** The files it was read from (indices into the import's file list), labels included. */
  files: number[]
  dims: [number, number, number]
  spacing: [number, number, number]
  modality: string
  unit: string
  /** The values the scan holds, least and most. */
  range: [number, number]
  windows: VolumeWindow[]
  /** The labels it carries (none when it has no label grid), and where they came from. */
  labels: VolumeLabel[]
  labelSource: string | null
  /** The three views: the brightest value along each axis of the patient (front, side, top). */
  previews: { front: VolumeRaster; side: VolumeRaster; top: VolumeRaster }
  /** What the review should say about it (uneven slices, a tilted gantry, text burned into the image). */
  warnings: string[]
  /** What the file's details the import does not keep: told to the review, never stored. */
  privacy: string | null
}

/** What the review decided for a scan. */
export interface VolumeChoice {
  name: string
  precision: 16 | 8
  /** Voxels merged into one along each axis. */
  shrink: [number, number, number]
  /** Keep the labels it carries. */
  labels: boolean
}

/** A scan read from its files and held for its build (in the worker that read it). */
export interface ReadVolume {
  grid: VolumeGrid
  format: VolumeFormat
  name: string
  files: number[]
  labelSource: string | null
  warnings: string[]
  privacy: string | null
}

/** A grid of labels read from its own file or files, before it is paired with its scan. */
export interface LabelGrid {
  dims: [number, number, number]
  toPatient: number[]
  labels: Uint8Array
  defs: VolumeLabel[]
  /** The file (or folder) it came from, for the review. */
  source: string
  files: number[]
  /** A file name stem it pairs by (an image and its labels often share one). */
  stem: string
}

/** Progress of a read or a build. */
export type VolumeProgress = (fraction: number, stage: string) => void
