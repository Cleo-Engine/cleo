// DICOM files into volume scans: grouped by series, each series' slices put in order along the normal of their image
// plane, their samples scaled to the scanner's units (the rescale slope and intercept, Hounsfield units for a CT),
// and the grid's frame taken from the slices' own positions, so a tilted gantry's slices stay where they were. What
// the review should hear of is said: slices unevenly spaced, the gantry tilted, text burned into the images.

import type { VolumeGrid } from 'cleo/volumeScans/encode'
import type { VolumeWindow } from 'cleo/volumeScans/container'
import { decodeFrame, type FrameSamples, type FrameShape } from './codecs'
import { DICOM_TAGS as T, numberOf, numbersOf, textOf, type DicomImage } from './part10'

/** A DICOM file read, and where it came from. */
export interface DicomSlice {
  image: DicomImage
  /** Its index in the import's file list. */
  file: number
  /** The folder it sat in ('' for none). */
  folder: string
}

/** A series made into a volume. */
export interface DicomSeries {
  grid: VolumeGrid
  name: string
  files: number[]
  warnings: string[]
}

const SEGMENTATION_SOP = '1.2.840.10008.5.1.4.1.1.66.4'
const NO_LABELS = { labels: null, labelDefs: [] }

const sub = (a: number[], b: number[]) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const dot = (a: number[], b: number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const cross = (a: number[], b: number[]) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const len = (a: number[]) => Math.hypot(a[0], a[1], a[2])

/** Group `slices` into series (each a volume) and read each. Files that are not image slices are left out, and said. */
export async function readSeries(slices: DicomSlice[], progress: (fraction: number) => void = () => {}): Promise<{ series: DicomSeries[]; skipped: string[] }> {
  const skipped: string[] = []
  const groups = new Map<string, DicomSlice[]>()
  for (const s of slices) {
    const sop = textOf(s.image, T.sopClass)
    if (sop === SEGMENTATION_SOP) { skipped.push('a DICOM segmentation (not supported yet: import its labels as NIfTI or NRRD)'); continue }
    if (!s.image.pixels && !s.image.fragments) continue
    if ((numberOf(s.image, T.frames) || 1) > 1) { skipped.push('a multi-frame DICOM image (not supported yet)'); continue }
    if ((numberOf(s.image, T.samplesPerPixel) || 1) !== 1) { skipped.push('a colour DICOM image (a volume scan is one value a voxel)'); continue }
    // One volume a series and image plane: a series that mixes sizes or orientations is split.
    const key = [textOf(s.image, T.seriesUid), numberOf(s.image, T.rows), numberOf(s.image, T.columns),
      numbersOf(s.image, T.imageOrientation).map(v => v.toFixed(3)).join(',')].join('|')
    const list = groups.get(key)
    if (list) list.push(s); else groups.set(key, [s])
  }
  const series: DicomSeries[] = []
  let done = 0
  const total = [...groups.values()].reduce((n, g) => n + g.length, 0)
  for (const group of groups.values()) {
    if (group.length < 2) { skipped.push('a single DICOM image (a volume needs a series of slices)'); done += group.length; continue }
    series.push(await buildSeries(group, f => progress((done + f * group.length) / Math.max(1, total))))
    done += group.length
  }
  return { series, skipped }
}

async function buildSeries(group: DicomSlice[], progress: (fraction: number) => void): Promise<DicomSeries> {
  const warnings: string[] = []
  const first = group[0].image
  const rows = numberOf(first, T.rows), columns = numberOf(first, T.columns)
  const orientation = numbersOf(first, T.imageOrientation)
  const rowDir = orientation.length === 6 ? orientation.slice(0, 3) : [1, 0, 0]
  const colDir = orientation.length === 6 ? orientation.slice(3, 6) : [0, 1, 0]
  const normal = cross(rowDir, colDir)
  const pixelSpacing = numbersOf(first, T.pixelSpacing)
  const rowSpacing = pixelSpacing[0] || 1, colSpacing = pixelSpacing[1] || pixelSpacing[0] || 1

  // In order along the normal (by instance number where the slices carry no position).
  const positioned = group.every(s => numbersOf(s.image, T.imagePosition).length === 3)
  const ordered = [...group].sort((a, b) => positioned
    ? dot(numbersOf(a.image, T.imagePosition), normal) - dot(numbersOf(b.image, T.imagePosition), normal)
    : numberOf(a.image, T.instanceNumber) - numberOf(b.image, T.instanceNumber))
  // Two slices at one place (a repeated scan in one series): the first is kept.
  const slices: DicomSlice[] = []
  for (const s of ordered) {
    const prev = slices[slices.length - 1]
    if (prev && positioned && Math.abs(dot(sub(numbersOf(s.image, T.imagePosition), numbersOf(prev.image, T.imagePosition)), normal)) < 1e-3) continue
    slices.push(s)
  }
  if (slices.length < ordered.length) warnings.push(`${ordered.length - slices.length} slices repeat a position and were left out`)

  // The step between slices: from their positions (a tilted gantry's is not along the normal), else the thickness.
  let step = [normal[0] * (numberOf(first, T.sliceThickness) || 1), normal[1] * (numberOf(first, T.sliceThickness) || 1), normal[2] * (numberOf(first, T.sliceThickness) || 1)]
  let origin = [0, 0, 0]
  if (positioned) {
    const p0 = numbersOf(slices[0].image, T.imagePosition), pn = numbersOf(slices[slices.length - 1].image, T.imagePosition)
    origin = p0
    step = sub(pn, p0).map(v => v / Math.max(1, slices.length - 1))
    const gaps: number[] = []
    for (let i = 1; i < slices.length; i++) gaps.push(dot(sub(numbersOf(slices[i].image, T.imagePosition), numbersOf(slices[i - 1].image, T.imagePosition)), normal))
    const sorted = [...gaps].sort((a, b) => a - b)
    const median = sorted[Math.floor(sorted.length / 2)]
    if (sorted[0] < median * 0.9 || sorted[sorted.length - 1] > median * 1.1) {
      warnings.push(`The slices are unevenly spaced (${sorted[0].toFixed(2)} to ${sorted[sorted.length - 1].toFixed(2)} mm): they are shown evenly spaced`)
    }
    const tilt = Math.acos(Math.min(1, Math.abs(dot(step, normal)) / Math.max(1e-9, len(step)))) * 180 / Math.PI
    if (tilt > 1) warnings.push(`The scanner's gantry was tilted ${tilt.toFixed(1)}°: the scan is shown slanted, as it was taken`)
  }
  const toPatient = [
    rowDir[0] * colSpacing, rowDir[1] * colSpacing, rowDir[2] * colSpacing, 0,
    colDir[0] * rowSpacing, colDir[1] * rowSpacing, colDir[2] * rowSpacing, 0,
    step[0], step[1], step[2], 0,
    origin[0], origin[1], origin[2], 1,
  ]

  // The samples, slice by slice, scaled; 16-bit when every scaled value fits, else floats.
  const plane = rows * columns
  const raw: FrameSamples[] = []
  const scales: [number, number][] = []
  let lo = Infinity, hi = -Infinity, wholeScales = true
  for (let i = 0; i < slices.length; i++) {
    const image = slices[i].image
    const shape: FrameShape = {
      rows, columns,
      bitsAllocated: numberOf(image, T.bitsAllocated) || 16,
      bitsStored: numberOf(image, T.bitsStored) || numberOf(image, T.bitsAllocated) || 16,
      signed: numberOf(image, T.pixelRepresentation) === 1,
    }
    if (numberOf(image, T.rows) !== rows || numberOf(image, T.columns) !== columns) throw new Error('The series\' slices are not all one size')
    const samples = fixBits(await decodeFrame(image.coding, image.pixels, image.fragments, shape), shape, textOf(image, T.photometric))
    const slope = numberOf(image, T.rescaleSlope), intercept = numberOf(image, T.rescaleIntercept)
    const s = Number.isFinite(slope) && slope !== 0 ? slope : 1, b = Number.isFinite(intercept) ? intercept : 0
    if (!Number.isInteger(s) || !Number.isInteger(b)) wholeScales = false
    for (let k = 0; k < plane; k++) { const v = samples[k] * s + b; if (v < lo) lo = v; if (v > hi) hi = v }
    raw.push(samples)
    scales.push([s, b])
    // The image's own pixels are let go of once decoded: only the samples are kept.
    image.pixels = null
    image.fragments = null
    progress((i + 1) / slices.length * 0.95)
  }
  const fits = wholeScales && lo >= -32768 && hi <= 32767
  const values = fits ? new Int16Array(plane * slices.length) : new Float32Array(plane * slices.length)
  for (let i = 0; i < raw.length; i++) {
    const [s, b] = scales[i], samples = raw[i], at = i * plane
    for (let k = 0; k < plane; k++) values[at + k] = samples[k] * s + b
    raw[i] = new Uint8Array(0)
  }

  const modality = textOf(first, T.modality).toUpperCase()
  const centres = numbersOf(first, T.windowCentre), widths = numbersOf(first, T.windowWidth)
  const names = first.values.get(T.windowExplanation) ?? []
  const windows: VolumeWindow[] = []
  for (let w = 0; w < Math.min(centres.length, widths.length); w++) {
    if (Number.isFinite(centres[w]) && widths[w] > 0) windows.push({ name: names[w] || `Window ${w + 1}`, centre: centres[w], width: widths[w] })
  }
  if (group.some(s => textOf(s.image, T.burnedIn).toUpperCase() === 'YES')) {
    warnings.push('The images carry text burned into their pixels (it may name the patient): check what shows before sharing')
  }
  const folder = group[0].folder.replace(/^.*\//, '')
  const number = numberOf(first, T.seriesNumber)
  progress(1)
  return {
    grid: {
      dims: [columns, rows, slices.length], spacing: [colSpacing, rowSpacing, len(step) || 1], toPatient, values,
      modality, unit: modality === 'CT' ? 'HU' : '', windows, ...NO_LABELS,
    },
    name: folder || (Number.isFinite(number) ? `Series ${number}` : 'DICOM series'),
    files: slices.map(s => s.file),
    warnings,
  }
}

/** Samples with their unused high bits cleared (or the sign carried down from the stored high bit), and inverted for MONOCHROME1. */
function fixBits(samples: FrameSamples, shape: FrameShape, photometric: string): FrameSamples {
  const stored = shape.bitsStored, allocated = shape.bitsAllocated
  if (stored < allocated) {
    if (shape.signed) {
      const shift = 32 - stored
      for (let i = 0; i < samples.length; i++) samples[i] = (samples[i] << shift) >> shift
    } else {
      const mask = (1 << stored) - 1
      for (let i = 0; i < samples.length; i++) samples[i] = samples[i] & mask
    }
  }
  if (photometric.toUpperCase() === 'MONOCHROME1' && !shape.signed) {
    const top = (1 << stored) - 1
    for (let i = 0; i < samples.length; i++) samples[i] = top - samples[i]
  }
  return samples
}
