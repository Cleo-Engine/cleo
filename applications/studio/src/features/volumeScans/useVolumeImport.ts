import { useCallback, useRef } from 'react'
import { Logger, localBounds, volumeParts, type VolumeHeader } from 'cleo'
import { startTask, type StepStatus } from '@cleo/app-kit/feedback/progressStore'
import { toast } from '@cleo/app-kit/feedback/toastStore'
import { useAssetLibrary } from '../AssetLibraryContext'
import { useCleoEngine } from '../EngineContext'
import { SCAN_IMPORT_STAGES, type ScanImportStage } from '../importStages'
import { probeVolumeFiles, buildVolumeFile, cancelAllImports, releaseVolumeScans, ImportCancelled } from '../../workers/importClient'
import { landingFolder, placeAssetsIn } from '../../utils/vfsPlacements'
import { cryptoRandomId } from '../../utils/ids'
import { putScan } from '../../utils/scanStore'
import { formatCount, type ScanAsset } from '../../utils/scanAssets'
import type { VolumeChoice, VolumeProbe } from '../../utils/scans/volume/volumeTypes'
import {
  cancelVolumeImport, DEFAULT_LIMITS, requestVolumeImport, volumeRasterUrl, type VolumeImportItem, type VolumeLimits,
} from './volumeImportRequest'

// Volume scan files into the project (docs/studio/volume-scans.md): NIfTI and NRRD files, DICOM series (a dropped
// folder of slices), with the labels that go with them. The import worker reads them all once and finds the scans
// they hold (utils/scans/volume/volumeImport.ts), the review checks each with you, then the worker builds each asset's
// payload and it is stored (utils/scanStore.ts) beside a small record in the folder being browsed. Patient details
// are never read from the files. The progress window's Cancel stops the worker and makes nothing.

/** Where an import puts what it made. */
export interface VolumeLibrary {
  addVolumeScanAsset(asset: ScanAsset): void
}

const FORMAT_LABEL: Record<string, string> = { nifti: 'NIfTI', nrrd: 'NRRD', dicom: 'DICOM' }

/** Import `files` (volume scans) through the review; the ids of the assets made. */
export function useVolumeImport(): (files: File[]) => Promise<string[]> {
  const library = useAssetLibrary()
  const latest = useRef(library)
  latest.current = library
  const { instance } = useCleoEngine()
  const engine = useRef(instance)
  engine.current = instance
  return useCallback((files: File[]) => runVolumeImport(files, () => latest.current as unknown as VolumeLibrary, () => {
    let max3D = DEFAULT_LIMITS.max3D
    try { max3D = engine.current?.renderer?.capabilities.max3DTextureSize ?? max3D } catch { /* still starting */ }
    return { ...DEFAULT_LIMITS, max3D }
  }), [])
}

/**
 * Import `files` as volume scans. `review` decides how each is built: the review by default; the agent passes its
 * own choices instead (no window). Returns the ids of the assets made.
 */
export async function runVolumeImport(files: File[], library: () => VolumeLibrary, limits: () => VolumeLimits = () => DEFAULT_LIMITS,
                                      review: (items: VolumeImportItem[], limits: VolumeLimits) => Promise<VolumeChoice[] | null> = requestVolumeImport): Promise<string[]> {
  if (!files.length) return []
  const task = startTask({
    title: files.length === 1 ? `Importing ${files[0].name}` : `Importing ${files.length} volume files`,
    steps: [{ name: 'Reading the files', status: 'running' as StepStatus, detail: 'Reading' }],
    cancellable: true,
    onCancel: () => { cancelAllImports(); cancelVolumeImport() },
  })
  const setStage = (index: number, stage: ScanImportStage, detail?: string, error?: string, within?: number) => {
    const s = SCAN_IMPORT_STAGES[stage]
    const progress = within !== undefined && (stage === 'building' || stage === 'reading') ? s.progress + (0.95 - s.progress) * within : s.progress
    task.setStep(index, { status: s.status, progress, detail: detail ?? (s.status === 'running' || s.status === 'paused' ? s.label : undefined), error })
  }
  const made: string[] = []
  let held: string[] = []
  try {
    // 1. Every file once: the scans they hold.
    let probes: VolumeProbe[]
    try {
      const read = await probeVolumeFiles(files, (fraction, stage) => setStage(0, 'reading', stage, undefined, fraction))
      probes = read.probes
      for (const s of read.skipped) Logger.warn(`Skipped ${s}`, 'Import')
      if (!probes.length) {
        const why = read.skipped[0] ?? 'no scan was found in them'
        setStage(0, 'failed', undefined, why)
        toast.error(`Could not import a volume scan: ${why}`)
        Logger.error(`Could not import a volume scan from ${files.length} file${files.length === 1 ? '' : 's'}: ${why}`, 'Import')
        return made
      }
      setStage(0, 'done', `${probes.length} scan${probes.length === 1 ? '' : 's'} found`)
    } catch (err) {
      if (err instanceof ImportCancelled) { setStage(0, 'skipped', 'Cancelled'); return made }
      const message = err instanceof Error ? err.message : String(err)
      setStage(0, 'failed', undefined, message)
      toast.error(`Could not read the volume files: ${message}`)
      Logger.error(`Could not read the volume files: ${message}`, 'Import')
      return made
    }
    held = probes.map(p => p.token)
    const rows = probes.map(p => task.addStep({ name: p.name, status: 'paused' as StepStatus, detail: 'Waiting for you' }))
    if (task.cancelled) return made

    // 2. The review.
    const items: VolumeImportItem[] = probes.map(probe => ({
      probe, previews: { front: volumeRasterUrl(probe.previews.front), side: volumeRasterUrl(probe.previews.side), top: volumeRasterUrl(probe.previews.top) },
    }))
    const choices = await review(items, limits())
    if (!choices || task.cancelled) {
      rows.forEach(i => setStage(i, 'skipped', 'Cancelled at review'))
      Logger.log('Volume scan import cancelled', 'Studio')
      return made
    }

    // 3. Build and store each.
    for (let k = 0; k < items.length; k++) {
      const item = items[k], choice = choices[k], row = rows[k]
      if (task.cancelled) { setStage(row, 'skipped', 'Cancelled'); continue }
      try {
        const id = await buildAndStore(files, item, choice, (fraction, stage) => setStage(row, 'building', stage, undefined, fraction), () => setStage(row, 'saving'), library)
        held = held.filter(t => t !== item.probe.token)
        made.push(id)
        setStage(row, 'done', `Volume scan "${choice.name}"`)
      } catch (err) {
        if (err instanceof ImportCancelled) { setStage(row, 'skipped', 'Cancelled'); continue }
        const message = err instanceof Error ? err.message : String(err)
        setStage(row, 'failed', undefined, message)
        toast.error(`Could not import ${item.probe.name}: ${message}`)
        Logger.error(`Could not import ${item.probe.name}: ${message}`, 'Import')
      }
    }
    return made
  } finally {
    releaseVolumeScans(held)
    task.finish()
  }
}

async function buildAndStore(files: File[], item: VolumeImportItem, choice: VolumeChoice,
                             progress: (fraction: number, stage: string) => void, saving: () => void, library: () => VolumeLibrary): Promise<string> {
  const built = await buildVolumeFile(item.probe.token, choice, progress)
  saving()
  const id = cryptoRandomId()
  await putScan(id, 'volumeScan', built.blob)
  const header = built.header as VolumeHeader
  const sources = item.probe.files.map(i => files[i]).filter(Boolean)
  const bounds = localBounds(header.boxToLocal)
  const voxels = header.dims[0] * header.dims[1] * header.dims[2]
  const asset: ScanAsset = {
    id,
    name: choice.name.trim() || item.probe.name,
    thumbnail: item.previews.front || null,
    source: {
      file: sources.length === 1 ? sources[0].name : `${sources.length} files (${sources[0]?.name ?? ''}, …)`,
      format: FORMAT_LABEL[item.probe.format] ?? item.probe.format,
      bytes: sources.reduce((n, f) => n + f.size, 0),
    },
    summary: {
      count: voxels, bounds, origin: [0, 0, 0], parts: volumeParts(header).total,
      volume: { dims: header.dims, spacing: header.spacing, modality: header.modality, unit: header.unit, labels: header.labels.length, precision: header.precision },
    },
    bytes: built.blob.size,
  }
  library().addVolumeScanAsset(asset)
  placeAssetsIn(landingFolder(), 'volumeScan', [id])
  Logger.info(`Imported ${asset.name}: ${header.dims.join(' × ')} voxels (${formatCount(voxels)}), ${header.labels.length} labels`, 'Import')
  return id
}
