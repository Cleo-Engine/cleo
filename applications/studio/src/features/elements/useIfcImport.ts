import { useCallback } from 'react'
import { ElementModelNode, Logger, elementModelDataFromBatches, importReportSummary, type ElementModelData } from 'cleo'
import { startTask } from '@cleo/app-kit/feedback/progressStore'
import { toast } from '@cleo/app-kit/feedback/toastStore'
import { useAssetLibrary } from '../AssetLibraryContext'
import { cancelAllImports, ImportCancelled, parseIfcFile } from '../../workers/importClient'
import { buildModelAsset } from '../../utils/models'
import { landingFolder, placeAssetsIn } from '../../utils/vfsPlacements'
import { HUGE_IFC_BYTES, LARGE_IFC_BYTES, type IfcReadResult } from '../../utils/ifcRead'

// An IFC file (a building or plant from a BIM tool) into the project as a model whose root is an Element Model
// (docs/studio/elements.md): read in the import worker (utils/ifcRead.ts), its parts merged into batches by place, each
// part still itself in the element table and keeping its own colour. The model lands in the folder being browsed; place it from
// there like any model.

/** The engine's Element Model data from what the reader made: each batch a model of its own, each element its own colour. */
export function elementModelDataOf(read: IfcReadResult, fileName: string): ElementModelData {
  return elementModelDataFromBatches(read.batches, read.elements, read.origin, { file: fileName, schema: read.schema, report: read.report, ...(read.georef ? { georef: read.georef } : {}) })
}

const baseName = (name: string) => name.replace(/\.ifc(zip)?$/i, '').replace(/\.[^.]+$/, '') || 'Model'

const megabytes = (bytes: number) => `${Math.round(bytes / 1048576).toLocaleString()} MB`

/** What to tell the user before reading a file this large, or null. */
export function sizeWarning(name: string, bytes: number): string | null {
  if (bytes > HUGE_IFC_BYTES) {
    return `${name} is ${megabytes(bytes)}: more than a browser tab is likely to read. If it fails, convert it on a server with tools/elementConvert.ts and bind the element file instead.`
  }
  if (bytes > LARGE_IFC_BYTES) return `${name} is ${megabytes(bytes)}: it is read with coarser curves, and may take a while.`
  return null
}

/** Import IFC files, one model each. */
export function useIfcImport(): (files: File[]) => Promise<void> {
  const { addModel } = useAssetLibrary()
  return useCallback(async (files: File[]) => {
    const task = startTask({
      title: files.length === 1 ? `Importing ${files[0].name}` : `Importing ${files.length} IFC files`,
      steps: files.map(f => f.name),
      cancellable: true,
      // Ends the read in progress (the import worker is stopped and started anew on the next file).
      onCancel: () => cancelAllImports(),
    })
    try {
      for (let i = 0; i < files.length; i++) {
        const file = files[i]
        if (task.cancelled) { task.setStep(i, { status: 'skipped', detail: 'Cancelled' }); continue }
        task.setStep(i, { status: 'running', detail: 'Reading' })
        try {
          const warning = sizeWarning(file.name, file.size)
          if (warning) toast.warning(warning)
          const read = await parseIfcFile(file, (fraction, stage) => task.setStep(i, { status: 'running', detail: stage, progress: fraction }))
          if (!read.batches.length) throw new Error('it holds no geometry')
          const node = new ElementModelNode(baseName(file.name))
          node.setElementData(elementModelDataOf(read, file.name))
          const asset = await buildModelAsset(node, [], '')
          addModel(asset)
          placeAssetsIn(landingFolder(), 'model', [asset.id])
          const detail = `${importReportSummary(read.report)}, ${Math.round(read.triangles).toLocaleString()} triangles, ${read.batches.length} batches`
          task.setStep(i, { status: 'done', detail })
          Logger.info(`Imported ${file.name}: ${detail}`, 'Import')
        } catch (err) {
          if (err instanceof ImportCancelled || task.cancelled) { task.setStep(i, { status: 'skipped', detail: 'Cancelled' }); continue }
          const message = err instanceof Error ? err.message : String(err)
          task.setStep(i, { status: 'failed', error: message })
          toast.error(`Could not import ${file.name}: ${message}`)
        }
      }
    } finally {
      task.finish()
    }
  }, [addModel])
}
