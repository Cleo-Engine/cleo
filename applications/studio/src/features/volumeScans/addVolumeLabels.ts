import { Logger } from 'cleo'
import { startTask, type StepStatus } from '@cleo/app-kit/feedback/progressStore'
import { toast } from '@cleo/app-kit/feedback/toastStore'
import { addVolumeLabelFiles, cancelAllImports, ImportCancelled } from '../../workers/importClient'
import { getScan, putScan } from '../../utils/scanStore'
import type { ScanAsset } from '../../utils/scanAssets'

// Add labels… on a volume scan asset (docs/studio/volume-scans.md): label files picked for a scan already imported
// are fitted to its grid in the import worker (utils/scans/volume/addLabels.ts) and written into its stored payload
// in place of any labels it had. The asset keeps its id, so every Volume Scan node showing it reads the scan again
// with its labels (putScan resets its payload source); its values are not imported again.

/** The files Add labels reads: label files, a segmentation NRRD (and a .nhdr's data file), a dataset.json. */
export const LABEL_FILE_ACCEPT = '.nii,.gz,.nrrd,.nhdr,.raw,.json'

/** Where Add labels finds the asset and records what it made. */
export interface VolumeLabelLibrary {
  volumeScanAssets: ScanAsset[]
  updateVolumeScanAsset(id: string, asset: ScanAsset): void
}

/** Ask for label files. Resolves with none when the picker is dismissed. */
export function pickLabelFiles(): Promise<File[]> {
  return new Promise(resolve => {
    const input = document.createElement('input')
    input.type = 'file'
    input.multiple = true
    input.accept = LABEL_FILE_ACCEPT
    input.onchange = () => resolve(Array.from(input.files ?? []))
    input.oncancel = () => resolve([])
    input.click()
  })
}

/** Give volume scan asset `id` the labels in `files`, in place of any it had. Resolves true when it has them. */
export async function addLabelsToVolumeScan(id: string, files: File[], library: () => VolumeLabelLibrary): Promise<boolean> {
  const asset = library().volumeScanAssets.find(a => a.id === id)
  if (!asset || !files.length) return false
  const task = startTask({
    title: `Adding labels to ${asset.name}`,
    steps: [{ name: 'Reading the labels', status: 'running' as StepStatus, detail: 'Reading' }],
    cancellable: true,
    onCancel: () => cancelAllImports(),
  })
  try {
    const stored = await getScan(id)
    if (!stored || stored.kind !== 'volumeScan') throw new Error('its voxels are missing from this project')
    const made = await addVolumeLabelFiles(stored.blob, files, (fraction, stage) => task.setStep(0, { status: 'running', progress: fraction * 0.9, detail: stage }))
    task.setStep(0, { status: 'running', progress: 0.95, detail: 'Saving' })
    await putScan(id, 'volumeScan', made.blob)
    const latest = library().volumeScanAssets.find(a => a.id === id) ?? asset
    const volume = latest.summary.volume
    library().updateVolumeScanAsset(id, {
      ...latest,
      bytes: made.blob.size,
      summary: { ...latest.summary, volume: volume ? { ...volume, labels: made.header.labels.length } : volume },
    })
    for (const s of made.skipped) Logger.warn(`Skipped ${s}`, 'Import')
    const names = made.header.labels.map(l => l.name)
    const list = names.length > 4 ? `${names.slice(0, 4).join(', ')} and ${names.length - 4} more` : names.join(', ')
    task.setStep(0, { status: 'done', progress: 1, detail: `${names.length} label${names.length === 1 ? '' : 's'} from ${made.source}` })
    toast.success(`${asset.name} has ${names.length} label${names.length === 1 ? '' : 's'}: ${list || 'none'}.`)
    Logger.info(`Labelled ${asset.name} from ${made.source}: ${list || 'no labels'}`, 'Import')
    return true
  } catch (err) {
    if (err instanceof ImportCancelled) { task.setStep(0, { status: 'skipped', detail: 'Cancelled' }); return false }
    const message = err instanceof Error ? err.message : String(err)
    task.setStep(0, { status: 'failed', error: message })
    toast.error(`Could not add labels to ${asset.name}: ${message}`)
    Logger.error(`Could not add labels to ${asset.name}: ${message}`, 'Import')
    return false
  } finally {
    task.finish()
  }
}
