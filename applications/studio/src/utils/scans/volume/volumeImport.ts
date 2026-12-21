// The volume scan import's two steps in the import worker (workers/importJobs.ts):
//
//   probe   read every file given once: NIfTI and NRRD files, DICOM series (grouped and ordered), the labels that go with
//           them (label files, folders of masks merged as they are read, a dataset.json's names), each scan paired
//           with its labels; what each holds and three views of it, for the review. The scans read are held here,
//           in the worker, until they are built or let go of.
//   build   one held scan into its payload (engine volumeScans/encode.ts): made smaller, at the precision chosen,
//           with or without its labels.
//
// Nothing from a file's patient, study or institution fields is read (dicom/part10.ts reads only what a volume needs).

import { encodeVolume, valueRange, volumeContainer, type VolumeGrid } from 'cleo/volumeScans/encode'
import type { VolumeHeader } from 'cleo/volumeScans/container'
import { folderOf, readMaybeGzipped, stemOf } from './bytes'
import { readNifti } from './nifti'
import { nrrdDataFile, readNrrd, readNrrdHeader } from './nrrd'
import { isDicom, readDicom } from './dicom/part10'
import { readSeries, type DicomSlice } from './dicom/series'
import { datasetLabelNames, isMaskFolder, MaskMerger, pairLabels, sortLabels, type ReadImage } from './labels'
import type { LabelGrid, ReadVolume, VolumeChoice, VolumeProbe, VolumeProgress, VolumeRaster } from './volumeTypes'

/** The scans read and not yet built, by token. */
const held = new Map<string, ReadVolume>()
let tokens = 0

/** What kind of volume file a name is, by its extension (DICOM files often have none: sniffed later). */
export function volumeFileKind(name: string): 'nifti' | 'nrrd' | 'nhdr' | 'dicom' | 'dataset' | 'maybeDicom' | null {
  const n = name.toLowerCase()
  if (/\.nii(\.gz)?$/.test(n)) return 'nifti'
  if (/\.nrrd$/.test(n)) return 'nrrd'
  if (/\.nhdr$/.test(n)) return 'nhdr'
  if (/\.dcm$/.test(n) || /\.dicom$/.test(n)) return 'dicom'
  if (/(^|[\\/])dataset\.json$/.test(n)) return 'dataset'
  if (!/\.[a-z0-9]{1,5}$/i.test(n.replace(/^.*[\\/]/, ''))) return 'maybeDicom'
  return null
}

/** Whether a file's first bytes are a DICOM file's. */
export async function sniffDicom(file: Blob): Promise<boolean> {
  if (file.size < 132) return false
  return isDicom(new Uint8Array(await file.slice(0, 132).arrayBuffer()))
}

/** What every file given holds, read once: images (NIfTI, NRRD), folders of masks merged, DICOM slices, label names. */
export interface ReadVolumeFiles {
  images: ReadImage[]
  masks: Map<string, MaskMerger>
  dicom: DicomSlice[]
  /** The names a dataset.json among them gives its labels. */
  datasetNames: Map<number, string>
  skipped: string[]
}

/** Read every one of `files` once (progress up to `upTo`). */
export async function readVolumeFiles(files: File[], progress: VolumeProgress = () => {}, upTo = 0.6): Promise<ReadVolumeFiles> {
  const skipped: string[] = []
  const images: ReadImage[] = []
  const masks = new Map<string, MaskMerger>()
  const dicom: DicomSlice[] = []
  let datasetNames = new Map<number, string>()
  const consumed = new Set<number>()
  const byName = new Map(files.map((f, i) => [f.name.toLowerCase(), i]))
  for (let i = 0; i < files.length; i++) {
    const file = files[i]
    progress(upTo * i / files.length, `Reading ${file.name}`)
    let kind = volumeFileKind(file.name)
    if (kind === 'maybeDicom') kind = await sniffDicom(file) ? 'dicom' : null
    if (!kind || consumed.has(i)) continue
    try {
      if (kind === 'dataset') { datasetNames = datasetLabelNames(JSON.parse(await file.text())); continue }
      if (kind === 'dicom') {
        const bytes = new Uint8Array(await file.arrayBuffer())
        if (!isDicom(bytes)) { skipped.push(`${file.name}: not a DICOM file`); continue }
        dicom.push({ image: await readDicom(bytes), file: i, folder: folderOf(file) })
        continue
      }
      let image: ReadImage
      if (kind === 'nifti') {
        const nifti = readNifti(await readMaybeGzipped(file))
        if (nifti.extraVolumes > 0) skipped.push(`${file.name}: a series of ${nifti.extraVolumes + 1} volumes; only the first is imported`)
        image = { file: i, name: file.name, folder: folderOf(file), dims: nifti.dims, toPatient: nifti.toPatient, values: nifti.values,
          integer: nifti.integer, saysLabels: nifti.intent === 1002, labels: [] }
      } else {
        const bytes = new Uint8Array(await file.arrayBuffer())
        const header = readNrrdHeader(bytes)
        let data: Uint8Array
        const detached = nrrdDataFile(header)
        if (detached) {
          const at = byName.get(detached.replace(/^.*[\\/]/, '').toLowerCase())
          if (at === undefined) { skipped.push(`${file.name}: its voxels are in ${detached}, which was not given`); continue }
          consumed.add(at)
          data = new Uint8Array(await files[at].arrayBuffer())
        } else {
          if (kind === 'nhdr') { skipped.push(`${file.name}: a NRRD header that names no data file`); continue }
          data = bytes.subarray(header.dataStart)
        }
        const nrrd = await readNrrd(header, data)
        image = { file: i, name: file.name, folder: folderOf(file), dims: nrrd.dims, toPatient: nrrd.toPatient, values: nrrd.values,
          integer: nrrd.integer, saysLabels: nrrd.segmentation, labels: nrrd.labels }
      }
      // A folder of masks: merged as each is read.
      if (isMaskFolder(image.folder)) {
        let merger = masks.get(image.folder)
        if (!merger) masks.set(image.folder, merger = new MaskMerger(image.folder))
        merger.add(image)
        continue
      }
      images.push(image)
    } catch (error) {
      skipped.push(`${file.name}: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
  return { images, masks, dicom, datasetNames, skipped }
}

/** Read `files` into the scans they hold. */
export async function probeVolumes(files: File[], progress: VolumeProgress = () => {}): Promise<{ probes: VolumeProbe[]; skipped: string[] }> {
  // 1. Every file once.
  const { images, masks, dicom, datasetNames, skipped } = await readVolumeFiles(files, progress)

  // 2. Scans and their labels.
  const { scans, labels } = sortLabels(images, datasetNames)
  for (const merger of masks.values()) {
    const grid = merger.result()
    if (grid) labels.push(grid)
    for (const s of merger.skipped) skipped.push(s)
  }
  const { pairs, unpaired, warnings } = pairLabels(scans, labels)
  const read: ReadVolume[] = []
  for (const scan of scans) {
    const pair = pairs.get(scan) ?? null
    read.push(volumeOf(scan, pair, warnings.get(scan) ?? []))
  }
  // Labels no scan took: a scan of their own (each voxel's value its label).
  for (const grid of unpaired) read.push(labelsAsScan(grid))

  // 3. DICOM series.
  if (dicom.length) {
    progress(0.65, 'Ordering the DICOM slices')
    const { series, skipped: notSeries } = await readSeries(dicom, f => progress(0.65 + 0.25 * f, 'Decoding the DICOM slices'))
    for (const s of new Set(notSeries)) skipped.push(s)
    for (const s of series) {
      read.push({ grid: s.grid, format: 'dicom', name: s.name, files: s.files, labelSource: null, warnings: s.warnings,
        privacy: 'The files\' patient, study and institution details are not read: only the images and their geometry are kept.' })
    }
  }

  // 4. What the review shows of each.
  progress(0.92, 'Drawing the previews')
  const probes: VolumeProbe[] = []
  for (const volume of read) {
    const token = `volume-${++tokens}`
    held.set(token, volume)
    const range = valueRange(volume.grid)
    probes.push({
      token, name: volume.name, format: volume.format, files: volume.files,
      dims: volume.grid.dims, spacing: volume.grid.spacing, modality: volume.grid.modality, unit: volume.grid.unit,
      range, windows: volume.grid.windows, labels: volume.grid.labelDefs, labelSource: volume.labelSource,
      previews: previewsOf(volume.grid, range), warnings: volume.warnings, privacy: volume.privacy,
    })
  }
  progress(1, 'Read')
  return { probes, skipped }
}

/** A NIfTI or NRRD scan as a volume: CT told by its values (air near -1000, Hounsfield units), labels attached. */
function volumeOf(scan: ReadImage, labels: LabelGrid | null, warnings: string[]): ReadVolume {
  let lo = Infinity, hi = -Infinity
  const v = scan.values
  for (let i = 0; i < v.length; i++) { const x = v[i]; if (x < lo) lo = x; if (x > hi) hi = x }
  const ct = scan.integer && lo <= -900 && hi >= 400
  const spacing = [0, 1, 2].map(c => Math.hypot(scan.toPatient[c * 4], scan.toPatient[c * 4 + 1], scan.toPatient[c * 4 + 2]) || 1) as [number, number, number]
  const grid: VolumeGrid = {
    dims: scan.dims, spacing, toPatient: scan.toPatient, values: scan.values,
    labels: labels?.labels ?? null, labelDefs: labels?.defs ?? [],
    modality: ct ? 'CT' : '', unit: ct ? 'HU' : '', windows: [],
  }
  return { grid, format: /\.nrrd$|\.nhdr$/i.test(scan.name) ? 'nrrd' : 'nifti', name: stemOf(scan.name),
    files: [scan.file, ...(labels?.files ?? [])], labelSource: labels?.source ?? null, warnings, privacy: null }
}

function labelsAsScan(grid: LabelGrid): ReadVolume {
  const spacing = [0, 1, 2].map(c => Math.hypot(grid.toPatient[c * 4], grid.toPatient[c * 4 + 1], grid.toPatient[c * 4 + 2]) || 1) as [number, number, number]
  return {
    grid: { dims: grid.dims, spacing, toPatient: grid.toPatient, values: grid.labels, labels: grid.labels, labelDefs: grid.defs, modality: '', unit: '', windows: [] },
    format: /\.nrrd$|\.nhdr$/i.test(grid.source) ? 'nrrd' : 'nifti', name: stemOf(grid.source.replace(/^\d+ masks in /, '')),
    files: grid.files, labelSource: grid.source, warnings: ['Labels with no scan to go with: imported as a scan of their own'], privacy: null,
  }
}

/** Build held scan `token` into its payload, as `choice` says. */
export async function buildVolume(token: string, choice: VolumeChoice, progress: VolumeProgress = () => {}): Promise<{ blob: Blob; header: VolumeHeader }> {
  const volume = held.get(token)
  if (!volume) throw new Error('The scan is no longer read: import its files again')
  progress(0.1, 'Building the scan')
  const grid = choice.labels ? volume.grid : { ...volume.grid, labels: null, labelDefs: [] }
  const encoded = encodeVolume(grid, { precision: choice.precision, shrink: choice.shrink })
  progress(0.9, 'Packing')
  const blob = new Blob(volumeContainer(encoded) as BlobPart[])
  held.delete(token)
  progress(1, 'Built')
  return { blob, header: encoded.header }
}

/** Let go of held scans (their import was cancelled, or they were built). */
export function releaseVolumes(list: string[]): void {
  for (const token of list) held.delete(token)
}

// --- previews -------------------------------------------------------------------------------------------------------

const PREVIEW = 160

/** The three views: the brightest value along each patient axis (front: along back-to-front; side; top). */
function previewsOf(grid: VolumeGrid, range: [number, number]): VolumeProbe['previews'] {
  // A CT's bone and contrast stand out over -200..1300; anything else over its range.
  const ct = grid.unit === 'HU'
  const lo = ct ? -200 : range[0], hi = ct ? 1300 : range[1]
  // Patient axes: x left, y back, z up. Front: across x (left on the right), up z. Side: across y, up z. Top: across x, y down (back at the bottom).
  return {
    front: mip(grid, 1, [0, 1], [2, -1], lo, hi),
    side: mip(grid, 0, [1, -1], [2, -1], lo, hi),
    top: mip(grid, 2, [0, 1], [1, 1], lo, hi),
  }
}

/** The grid axis that runs most nearly along patient axis `p`, and which way. */
function voxelAxis(grid: VolumeGrid, p: number): [number, number] {
  let best = 0, sign = 1, most = -1
  for (let k = 0; k < 3; k++) {
    const c = grid.toPatient[k * 4 + p]
    if (Math.abs(c) > most) { most = Math.abs(c); best = k; sign = c < 0 ? -1 : 1 }
  }
  return [best, sign]
}

/**
 * The brightest value along patient axis `along`, as a grey picture: across patient axis `across[0]` (in direction
 * `across[1]`), down `down[0]` (`down[1]` 1 for top to bottom, -1 for bottom to top), scaled to its millimetres.
 */
function mip(grid: VolumeGrid, along: number, across: [number, number], down: [number, number], lo: number, hi: number): VolumeRaster {
  const [ka] = voxelAxis(grid, along)
  const [kx, sx] = voxelAxis(grid, across[0])
  const [ky, sy] = voxelAxis(grid, down[0])
  const n = grid.dims
  const mmX = n[kx] * grid.spacing[kx], mmY = n[ky] * grid.spacing[ky]
  const scale = PREVIEW / Math.max(mmX, mmY, 1e-6)
  const width = Math.max(1, Math.round(mmX * scale)), height = Math.max(1, Math.round(mmY * scale))
  const stride = [1, n[0], n[0] * n[1]]
  const pixels = new Uint8ClampedArray(width * height * 4)
  const span = Math.max(1e-6, hi - lo)
  // Walk the view axis at most ~200 samples deep, so a preview never costs a whole pass over a large scan.
  const step = Math.max(1, Math.floor(n[ka] / 200))
  for (let y = 0; y < height; y++) {
    let vy = Math.min(n[ky] - 1, Math.floor((y + 0.5) / height * n[ky]))
    if (sy * down[1] < 0) vy = n[ky] - 1 - vy
    for (let x = 0; x < width; x++) {
      let vx = Math.min(n[kx] - 1, Math.floor((x + 0.5) / width * n[kx]))
      if (sx * across[1] < 0) vx = n[kx] - 1 - vx
      let best = -Infinity
      const base = vx * stride[kx] + vy * stride[ky]
      for (let a = 0; a < n[ka]; a += step) {
        const value = grid.values[base + a * stride[ka]]
        if (value > best) best = value
      }
      const g = Math.round(Math.min(1, Math.max(0, (best - lo) / span)) * 255)
      const at = (y * width + x) * 4
      pixels[at] = pixels[at + 1] = pixels[at + 2] = g
      pixels[at + 3] = 255
    }
  }
  return { width, height, pixels }
}
