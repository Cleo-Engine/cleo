import { useCallback } from 'react'
import { ElementModelNode, Logger, Material, encodeRanges, type ElementModelData } from 'cleo'
import { startTask } from '@cleo/app-kit/feedback/progressStore'
import { toast } from '@cleo/app-kit/feedback/toastStore'
import { useAssetLibrary } from '../AssetLibraryContext'
import { parseIfcFile } from '../../workers/importClient'
import { buildModelAsset } from '../../utils/models'
import { landingFolder, placeAssetsIn } from '../../utils/vfsPlacements'
import type { IfcReadResult } from '../../utils/ifcRead'

// An IFC file (a building or plant from a BIM tool) into the project as a model whose root is an Element Model
// (docs/studio/elements.md): read in the import worker (utils/ifcRead.ts), its parts merged into a few batches by
// colour, each part still itself in the element table. The model lands in the folder being browsed; place it from
// there like any model.

/** The engine's Element Model data from what the reader made: each batch a model of its own colour. */
export function elementModelDataOf(read: IfcReadResult, fileName: string): ElementModelData {
  return {
    models: read.batches.map(b => {
      const [r, g, bl, a] = b.color
      const material = Material.PBR({ baseColor: [r, g, bl], roughness: 0.85, metallic: 0, opacity: a }, a < 0.99 ? { transparent: true } : undefined)
      return {
        geometry: { positions: b.positions, normals: b.normals, texCoords: new Float32Array((b.positions.length / 3) * 2), indices: b.indices },
        material: material.serialize(),
      }
    }),
    ranges: read.batches.map(b => encodeRanges(b.ranges)),
    elements: read.elements,
    origin: read.origin,
    source: { file: fileName, schema: read.schema },
  }
}

const baseName = (name: string) => name.replace(/\.[^.]+$/, '') || 'Model'

/** Import IFC files, one model each. */
export function useIfcImport(): (files: File[]) => Promise<void> {
  const { addModel } = useAssetLibrary()
  return useCallback(async (files: File[]) => {
    const task = startTask({ title: files.length === 1 ? `Importing ${files[0].name}` : `Importing ${files.length} IFC files`, steps: files.map(f => f.name) })
    try {
      for (let i = 0; i < files.length; i++) {
        const file = files[i]
        task.setStep(i, { status: 'running', detail: 'Reading' })
        try {
          const read = await parseIfcFile(file, (fraction, stage) => task.setStep(i, { status: 'running', detail: stage, progress: fraction }))
          if (!read.batches.length) throw new Error('it holds no geometry')
          const node = new ElementModelNode(baseName(file.name))
          node.setElementData(elementModelDataOf(read, file.name))
          const asset = await buildModelAsset(node, [], '')
          addModel(asset)
          placeAssetsIn(landingFolder(), 'model', [asset.id])
          const detail = `${read.elements.globalIds.length} elements, ${Math.round(read.triangles).toLocaleString()} triangles, ${read.batches.length} batches`
          task.setStep(i, { status: 'done', detail })
          Logger.info(`Imported ${file.name}: ${detail}`, 'Import')
        } catch (err) {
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
