// Which of the NIfTI and NRRD files an import is given are labels (a segmentation: organs, parts), what each label is
// called, and which scan they go with:
//
//   - a file that says so (a NIfTI's label intent, a segmentation NRRD), or one of whole numbers 0..255 whose name or
//     folder says label, seg or mask
//   - a folder of masks (one structure a file, 0 and 1), merged into one grid, each file's name its label's
//   - names from a dataset.json beside them ({"labels": {"1": "spleen"}} or {"labels": {"spleen": 1}}), or the
//     segmentation's own
//   - paired with the scan on the same grid, the one of the same name first

import type { VolumeLabel } from 'cleo/volumeScans/container'
import { labelColour } from 'cleo/volumeScans/container'
import { stemOf } from './bytes'
import type { LabelGrid } from './volumeTypes'

/** A NIfTI or NRRD image read, before it is told apart as a scan or labels. */
export interface ReadImage {
  file: number
  name: string
  folder: string
  dims: [number, number, number]
  toPatient: number[]
  values: ArrayLike<number> & { length: number }
  integer: boolean
  /** The file says it is labels (a NIfTI label intent, a segmentation NRRD). */
  saysLabels: boolean
  /** Labels the file names (a segmentation NRRD). */
  labels: VolumeLabel[]
}

const LABEL_WORDS = /(^|[\\/_.\-\s])(labels?|labelsT[rs]|seg|segs|segmentations?|masks?|annotations?|gt)([\\/_.\-\s]|$)/i

/** Whether an image reads as labels: it says so, or it is whole numbers 0..255 and its name or folder says label. */
export function isLabelImage(image: ReadImage): boolean {
  if (image.saysLabels) return true
  if (!image.integer || !LABEL_WORDS.test(`${image.folder}/${image.name}`)) return false
  const v = image.values
  for (let i = 0; i < v.length; i++) {
    const x = v[i]
    if (x < 0 || x > 255 || x !== Math.round(x)) return false
  }
  return true
}

/** The values an image holds, as a set (for labels: which are there). */
function presentValues(values: ArrayLike<number>): Set<number> {
  const seen = new Set<number>()
  for (let i = 0; i < values.length; i++) seen.add(values[i])
  return seen
}

/** A label's name from a file stem: "adrenal_gland_left" -> "Adrenal gland left". */
export function labelNameOf(stem: string): string {
  const words = stem.replace(/[_\-.]+/g, ' ').trim()
  return words ? words[0].toUpperCase() + words.slice(1) : stem
}

/** Label names a dataset.json gives (either way round), by value. */
export function datasetLabelNames(json: unknown): Map<number, string> {
  const out = new Map<number, string>()
  const labels = (json as { labels?: Record<string, unknown> } | null)?.labels
  if (!labels || typeof labels !== 'object') return out
  for (const [k, v] of Object.entries(labels)) {
    if (/^\d+$/.test(k) && typeof v === 'string') out.set(Number(k), v)
    else if (typeof v === 'number' && Number.isInteger(v)) out.set(v, k)
  }
  out.delete(0)
  return out
}

/** Two grids the same: the same voxels, and frames within a millimetre (and a thousandth of a voxel's turn). */
export function sameGrid(a: { dims: number[]; toPatient: number[] }, b: { dims: number[]; toPatient: number[] }): boolean {
  if (a.dims[0] !== b.dims[0] || a.dims[1] !== b.dims[1] || a.dims[2] !== b.dims[2]) return false
  for (let i = 0; i < 16; i++) {
    const tolerance = i >= 12 ? 1 : 1e-3 * Math.max(1, Math.abs(a.toPatient[i]))
    if (Math.abs(a.toPatient[i] - b.toPatient[i]) > tolerance) return false
  }
  return true
}

/** A scan's name with its numbering for a sequence's channel taken off ("case_0001_0000" pairs with "case_0001"). */
function pairStem(name: string): string {
  return stemOf(name).replace(/_\d{4}$/, '').toLowerCase()
}

/** Whether a folder holds masks, one structure a file (a whole-body segmentation's folder of them). */
export function isMaskFolder(folder: string): boolean {
  return /(^|\/)(segmentations?|masks?)$/i.test(folder)
}

/**
 * Masks of one folder merged into one label grid as they are read (each file's 0s and 1s, its name the label's), so a
 * folder of a hundred masks never needs a hundred grids in memory at once.
 */
export class MaskMerger {
  private grid: { dims: [number, number, number]; toPatient: number[]; labels: Uint8Array } | null = null
  private readonly defs: VolumeLabel[] = []
  private readonly files: number[] = []
  readonly skipped: string[] = []

  constructor(private readonly folder: string) {}

  /** Merge `mask` in as the next label (its values above 0 are its structure). */
  add(mask: ReadImage): void {
    if (!this.grid) this.grid = { dims: mask.dims, toPatient: mask.toPatient, labels: new Uint8Array(mask.values.length) }
    else if (!sameGrid(this.grid, mask)) { this.skipped.push(`${mask.name} is on another grid`); return }
    if (this.defs.length >= 255) { this.skipped.push(`${mask.name}: a scan carries at most 255 labels`); return }
    const value = this.defs.length + 1
    const v = mask.values, out = this.grid.labels
    for (let i = 0; i < v.length; i++) if (v[i] > 0) out[i] = value
    this.defs.push({ value, name: labelNameOf(stemOf(mask.name)), colour: labelColour(value) })
    this.files.push(mask.file)
  }

  result(): LabelGrid | null {
    if (!this.grid) return null
    return {
      ...this.grid, defs: this.defs, files: this.files, stem: folderStem(this.folder),
      source: `${this.defs.length} masks in ${this.folder.split('/').pop() || 'the files given'}`,
    }
  }
}

/** Sort `images` into scans and label grids, names given. `datasetNames` are those a dataset.json beside them gives. */
export function sortLabels(images: ReadImage[], datasetNames: Map<number, string>): { scans: ReadImage[]; labels: LabelGrid[] } {
  const scans: ReadImage[] = [], labels: LabelGrid[] = []
  for (const image of images) {
    if (isLabelImage(image)) labels.push(asLabelGrid(image, datasetNames))
    else scans.push(image)
  }
  return { scans, labels }
}

/** The name a folder of masks pairs by: the folder above it ("case/segmentations" pairs with "case"). */
function folderStem(folder: string): string {
  const parts = folder.split('/').filter(Boolean)
  return (parts.length > 1 ? parts[parts.length - 2] : parts[0] ?? '').toLowerCase()
}

/** An image read as labels: its values as bytes, each value present named (by the file, then `datasetNames`). */
export function asLabelGrid(image: ReadImage, datasetNames: Map<number, string>): LabelGrid {
  const labels = new Uint8Array(image.values.length)
  for (let i = 0; i < labels.length; i++) labels[i] = image.values[i]
  const defs: VolumeLabel[] = []
  for (const value of [...presentValues(labels)].sort((a, b) => a - b)) {
    if (value === 0) continue
    const named = image.labels.find(l => l.value === value)
    const name = named?.name ?? datasetNames.get(value) ?? `Label ${value}`
    defs.push({ value, name: labelNameOf(name), colour: named?.colour ?? labelColour(value) })
  }
  return { dims: image.dims, toPatient: image.toPatient, labels, defs, source: image.name, files: [image.file], stem: pairStem(image.name) }
}

/**
 * The label grid each scan carries: one on its grid, the one of its name (or of its folder's) first. A label grid
 * named like a scan but on another grid is said, not paired. Label grids no scan took come back as `unpaired`.
 */
export function pairLabels(scans: ReadImage[], labels: LabelGrid[]): { pairs: Map<ReadImage, LabelGrid>; unpaired: LabelGrid[]; warnings: Map<ReadImage, string[]> } {
  const pairs = new Map<ReadImage, LabelGrid>(), warnings = new Map<ReadImage, string[]>()
  const free = new Set(labels)
  const warn = (scan: ReadImage, text: string) => { const list = warnings.get(scan); if (list) list.push(text); else warnings.set(scan, [text]) }
  // Same name (or the scan's folder named like the masks' parent folder) first.
  for (const scan of scans) {
    const stem = pairStem(scan.name), folder = scan.folder.split('/').pop()?.toLowerCase() ?? ''
    for (const grid of free) {
      if (grid.stem !== stem && grid.stem !== folder) continue
      if (sameGrid(scan, grid)) { pairs.set(scan, grid); free.delete(grid); break }
      warn(scan, `Its labels (${grid.source}) are on another grid, so they were left out`)
    }
  }
  // Then any one left on the same grid, when there is exactly one.
  for (const scan of scans) {
    if (pairs.has(scan)) continue
    const fits = [...free].filter(g => sameGrid(scan, g))
    if (fits.length === 1) { pairs.set(scan, fits[0]); free.delete(fits[0]) }
  }
  return { pairs, unpaired: [...free], warnings }
}
