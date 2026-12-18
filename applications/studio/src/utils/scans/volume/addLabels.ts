// Labels given to a volume scan asset already imported (Add labels…, docs/studio/volume-scans.md): label files read
// as the import reads them (a label file, a segmentation NRRD, masks one structure a file, a dataset.json's names),
// fitted to the scan's grid (made smaller the way the import made the scan, when it was), and written into the scan's
// payload in place of any labels it had. Its values are not read or touched: the new payload keeps the old value
// parts as slices of the stored Blob, so a scan of hundreds of megabytes is never in memory whole.
//
// Runs in the import worker (workers/importJobs.ts).

import { relabelVolume, shrinkGrid } from 'cleo/volumeScans/encode'
import { isVolumeHeader, volumeParts, VOLUME_MAGIC, type VolumeHeader } from 'cleo/volumeScans/container'
import { blobRangeReader, containerHead, openContainer } from 'cleo/core/assets/payloadContainer'
import { readVolumeFiles } from './volumeImport'
import { asLabelGrid, MaskMerger, sameGrid, type ReadImage } from './labels'
import type { LabelGrid, VolumeProgress } from './volumeTypes'

/** What Add labels made: the scan's new payload and header, where its labels came from, and the files passed over. */
export interface AddedLabels {
  blob: Blob
  header: VolumeHeader
  source: string
  skipped: string[]
}

/** The most voxels an axis of the scan may have been merged by at its import (Size: a quarter is 4). */
const MAX_SHRINK = 16

/** Whether every value is a whole number 0..255 (a label grid, whatever type the file stored it as). */
function wholeLabels(values: ArrayLike<number>): boolean {
  for (let i = 0; i < values.length; i++) {
    const x = values[i]
    if (!(x >= 0 && x <= 255 && x === Math.round(x))) return false
  }
  return true
}

/** Whether every value is 0 or 1 (a mask: one structure). */
function isMask(values: ArrayLike<number>): boolean {
  for (let i = 0; i < values.length; i++) if (values[i] !== 0 && values[i] !== 1) return false
  return true
}

function gridText(dims: readonly number[], toPatient: readonly number[]): string {
  const mm = [0, 1, 2].map(c => Math.hypot(toPatient[c * 4], toPatient[c * 4 + 1], toPatient[c * 4 + 2]))
  return `${dims.join(' × ')} voxels of ${mm.map(v => +v.toFixed(2)).join(' × ')} mm`
}

/**
 * `grid`'s labels on the scan's grid: as they are when the grids are the same, else made smaller the way the import
 * made the scan (each block of voxels its most common label). Null, with why, when they do not fit.
 */
export function fitLabels(grid: LabelGrid, scan: Pick<VolumeHeader, 'dims' | 'toPatient' | 'spacing'>): { labels: Uint8Array } | { why: string } {
  if (sameGrid(grid, scan)) return { labels: grid.labels }
  const shrink = [0, 1, 2].map(a => {
    for (let f = 1; f <= MAX_SHRINK; f++) if (Math.ceil(grid.dims[a] / f) === scan.dims[a]) return f
    return 0
  })
  if (shrink.every(f => f > 0) && shrink.some(f => f > 1)) {
    const spacing = [0, 1, 2].map(c => Math.hypot(grid.toPatient[c * 4], grid.toPatient[c * 4 + 1], grid.toPatient[c * 4 + 2]) || 1) as [number, number, number]
    const small = shrinkGrid({
      dims: grid.dims, spacing, toPatient: grid.toPatient, values: grid.labels, labels: grid.labels,
      modality: '', unit: '', windows: [], labelDefs: [],
    }, shrink)
    if (sameGrid(small, scan) && small.labels) return { labels: small.labels }
  }
  return { why: `${grid.source} is ${gridText(grid.dims, grid.toPatient)}, not on the scan's grid (${gridText(scan.dims, scan.toPatient)})` }
}

/** The label grids among `files`: label files, masks merged (a folder of them, or several 0-and-1 files given together). */
function labelGridsOf(images: ReadImage[], masks: Map<string, MaskMerger>, datasetNames: Map<number, string>, skipped: string[]): LabelGrid[] {
  const grids: LabelGrid[] = []
  for (const merger of masks.values()) {
    const grid = merger.result()
    if (grid) grids.push(grid)
    skipped.push(...merger.skipped)
  }
  const usable = images.filter(image => {
    if (image.saysLabels || wholeLabels(image.values)) return true
    skipped.push(`${image.name}: not labels (its values are not whole numbers 0 to 255)`)
    return false
  })
  // Several masks given together, one structure a file, on one grid: one set of labels, each named after its file.
  if (usable.length > 1 && usable.every(i => !i.saysLabels && isMask(i.values) && sameGrid(i, usable[0]))) {
    const merger = new MaskMerger('')
    for (const image of usable) merger.add(image)
    const grid = merger.result()
    if (grid) grids.push(grid)
    return grids
  }
  for (const image of usable) grids.push(asLabelGrid(image, datasetNames))
  return grids
}

/** Give the scan stored in `scan` the labels in `files`, in place of any it had. */
export async function addVolumeLabels(scan: Blob, files: File[], progress: VolumeProgress = () => {}): Promise<AddedLabels> {
  const { header, partsStart } = await openContainer<VolumeHeader>(VOLUME_MAGIC, blobRangeReader(scan))
  if (!isVolumeHeader(header)) throw new Error('The scan was imported by an older Studio: import it again with its labels')

  const { images, masks, dicom, datasetNames, skipped } = await readVolumeFiles(files, progress, 0.6)
  if (dicom.length) skipped.push(`${dicom.length} DICOM file${dicom.length === 1 ? '' : 's'}: labels are read from NIfTI or NRRD files`)
  progress(0.65, 'Fitting the labels to the scan')
  const grids = labelGridsOf(images, masks, datasetNames, skipped)
  if (!grids.length) throw new Error(skipped[0] ?? 'No labels were found in the files given')

  const fits: { grid: LabelGrid; labels: Uint8Array }[] = [], misfits: string[] = []
  for (const grid of grids) {
    const fit = fitLabels(grid, header)
    if ('labels' in fit) fits.push({ grid, labels: fit.labels })
    else misfits.push(fit.why)
  }
  if (!fits.length) throw new Error(misfits[0])
  if (fits.length > 1) throw new Error(`${fits.length} sets of labels fit the scan (${fits.map(f => f.grid.source).join(', ')}): give one`)
  skipped.push(...misfits)
  const { grid, labels } = fits[0]

  progress(0.75, 'Writing the labels')
  const made = relabelVolume(header, new Uint8Array(await partOf(scan, header, partsStart, volumeParts(header).bricks).arrayBuffer()), labels, grid.defs)
  const pieces: (Uint8Array | Blob)[] = made.parts.map(p => typeof p === 'number' ? partOf(scan, header, partsStart, p) : p)
  const head = containerHead(VOLUME_MAGIC, made.header, pieces.map(p => (p instanceof Blob ? p.size : p.byteLength)))
  progress(1, 'Labelled')
  return { blob: new Blob([head, ...pieces] as BlobPart[]), header: made.header, source: grid.source, skipped }
}

/** Part `part` of the stored scan, as a slice of its Blob (nothing is read). */
function partOf(scan: Blob, header: VolumeHeader & { parts: { o: number[]; l: number[] } }, partsStart: number, part: number): Blob {
  const at = partsStart + header.parts.o[part]
  return scan.slice(at, at + header.parts.l[part])
}
