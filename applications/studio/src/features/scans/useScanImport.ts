import { useCallback, useRef } from 'react'
import { Logger } from 'cleo'
import { startTask, type StepStatus } from '@cleo/app-kit/feedback/progressStore'
import { toast } from '@cleo/app-kit/feedback/toastStore'
import { useAssetLibrary } from '../AssetLibraryContext'
import { SCAN_IMPORT_STAGES, type ScanImportStage } from '../importStages'
import { probeScanFile, buildPointCloudFile, buildSplatsFile, cancelAllImports, ImportCancelled } from '../../workers/importClient'
import { landingFolder, placeAssetsIn } from '../../utils/vfsPlacements'
import { cryptoRandomId } from '../../utils/ids'
import { putScan } from '../../utils/scanStore'
import { formatCount, type ScanAsset } from '../../utils/scanAssets'
import type { Raster } from '../../utils/scans/types'
import { cancelScanImport, rasterToDataUrl, requestScanImport, viewOf, type ScanImportChoice, type ScanImportItem } from './scanImport'

// Point cloud and Gaussian splat files into the project (docs/studio/point-clouds.md, splats.md), through the import
// modal's scan review: each file is read once in the import worker (its counts, bounds and three views), the review
// checks it with you, then the worker builds the asset's payload (an octree, or the splats in parts) and it is stored
// (utils/scanStore.ts) beside a small asset record in the folder being browsed. The progress window shows every file,
// "Waiting for you" while the review is open; its Cancel stops the worker and makes nothing.

/** A raster turned upside down (a capture whose up is -Y, seen from the front). */
function flipRows(r: Raster): Raster {
  const out = new Uint8ClampedArray(r.pixels.length)
  const row = r.width * 4
  for (let y = 0; y < r.height; y++) out.set(r.pixels.subarray(y * row, (y + 1) * row), (r.height - 1 - y) * row)
  return { width: r.width, height: r.height, pixels: out }
}

/** Where an import puts what it made: the two scan libraries. */
export interface ScanLibrary {
  addPointCloud(asset: ScanAsset): void
  addSplatAsset(asset: ScanAsset): void
}

/** Import `files` (point clouds and splat captures) through the review; the ids of the assets made. */
export function useScanImport(): (files: File[]) => Promise<string[]> {
  const library = useAssetLibrary()
  const latest = useRef(library)
  latest.current = library
  return useCallback((files: File[]) => runScanImport(files, () => latest.current as unknown as ScanLibrary), [])
}

/**
 * Import `files` as scans. `review` decides how each is built: the scan review by default; the agent passes its own
 * choices instead (no window). Returns the ids of the assets made.
 */
export async function runScanImport(files: File[], library: () => ScanLibrary,
                                    review: (items: ScanImportItem[]) => Promise<ScanImportChoice[] | null> = requestScanImport): Promise<string[]> {
    if (!files.length) return []
    const task = startTask({
      title: files.length === 1 ? `Importing ${files[0].name}` : `Importing ${files.length} scans`,
      steps: files.map(f => ({ name: f.name, status: 'pending' as StepStatus, detail: 'Queued' })),
      cancellable: true,
      onCancel: () => { cancelAllImports(); cancelScanImport() },
    })
    const setStage = (index: number, stage: ScanImportStage, detail?: string, error?: string, within?: number) => {
      const s = SCAN_IMPORT_STAGES[stage]
      const progress = within !== undefined && stage === 'building' ? s.progress + (0.95 - s.progress) * within : s.progress
      task.setStep(index, { status: s.status, progress, detail: detail ?? (s.status === 'running' || s.status === 'paused' ? s.label : undefined), error })
    }
    const made: string[] = []
    // A file that could not be imported: said on its row, in a toast, and in the log (where an agent reads it too).
    const fail = (row: number, file: File, what: string, message: string) => {
      setStage(row, 'failed', undefined, message)
      toast.error(`Could not ${what} ${file.name}: ${message}`)
      Logger.error(`Could not ${what} ${file.name}: ${message}`, 'Import')
    }
    try {
      // 1. Read each file once: what it is, and how it looks from three sides.
      const items: ScanImportItem[] = []
      const rows: number[] = []
      for (let i = 0; i < files.length; i++) {
        if (task.cancelled) break
        const file = files[i]
        setStage(i, 'reading')
        try {
          const probe = await probeScanFile(file, (fraction, stage) => task.setStep(i, { status: 'running', detail: stage, progress: 0.05 + 0.2 * fraction }))
          if (probe.kind === 'mesh') { fail(i, file, 'import', 'it is a PLY mesh, which imports as a model, not as a scan'); continue }
          if (probe.count === 0) { fail(i, file, 'import', 'it holds no points'); continue }
          items.push({ file, probe, previews: { x: rasterToDataUrl(probe.previews.x), y: rasterToDataUrl(probe.previews.y), z: rasterToDataUrl(probe.previews.z) } })
          rows.push(i)
          setStage(i, 'review')
        } catch (err) {
          if (err instanceof ImportCancelled) { setStage(i, 'skipped', 'Cancelled'); continue }
          fail(i, file, 'read', err instanceof Error ? err.message : String(err))
        }
      }
      if (!items.length || task.cancelled) return made

      // 2. The review.
      const choices = await review(items)
      if (!choices || task.cancelled) {
        rows.forEach(i => setStage(i, 'skipped', 'Cancelled at review'))
        Logger.log(`Import of ${files.length === 1 ? files[0].name : `${files.length} scans`} cancelled`, 'Studio')
        return made
      }

      // 3. Build and store each.
      for (let k = 0; k < items.length; k++) {
        const item = items[k], choice = choices[k], row = rows[k]
        if (task.cancelled) { setStage(row, 'skipped', 'Cancelled'); continue }
        try {
          const id = await buildAndStore(item, choice, (fraction, stage) => setStage(row, 'building', stage, undefined, fraction), () => setStage(row, 'saving'))
          made.push(id)
          setStage(row, 'done', `${choice.kind === 'splats' ? 'Gaussian splats' : 'Point cloud'} "${choice.name}"`)
        } catch (err) {
          if (err instanceof ImportCancelled) { setStage(row, 'skipped', 'Cancelled'); continue }
          fail(row, item.file, 'import', err instanceof Error ? err.message : String(err))
        }
      }
      return made
    } finally {
      task.finish()
    }

    async function buildAndStore(item: ScanImportItem, choice: ScanImportChoice, progress: (fraction: number, stage: string) => void,
                                 saving: () => void): Promise<string> {
      const splats = choice.kind === 'splats'
      const built = splats
        ? await buildSplatsFile(item.file, item.probe, choice, progress)
        : await buildPointCloudFile(item.file, item.probe, choice, progress)
      saving()
      const id = cryptoRandomId()
      await putScan(id, choice.kind, built.blob)
      const header = built.header as any
      const front = viewOf(choice.up, 'front')
      const raster = item.probe.previews[front.raster]
      const asset: ScanAsset = {
        id,
        name: choice.name.trim() || item.file.name,
        thumbnail: rasterToDataUrl(front.transform === 'scaleY(-1)' ? flipRows(raster) : raster) || null,
        source: { file: item.file.name, format: item.probe.format, bytes: item.file.size },
        summary: {
          count: header.count,
          bounds: header.bounds,
          origin: header.origin,
          ...(header.crs ?? item.probe.crs ? { crs: header.crs ?? item.probe.crs } : {}),
          ...(splats ? { shDegree: header.shDegree } : { attributes: header.attributes, classes: header.classes }),
          parts: splats ? header.partCounts.length : header.nodes.count.length,
        },
        bytes: built.blob.size,
      }
      if (splats) library().addSplatAsset(asset); else library().addPointCloud(asset)
      placeAssetsIn(landingFolder(), choice.kind, [id])
      Logger.info(`Imported ${item.file.name}: ${formatCount(asset.summary.count)} ${splats ? 'splats' : 'points'}, ${asset.summary.parts} ${splats ? 'detail-level nodes' : 'octree nodes'}`, 'Import')
      return id
    }
}
