import { useSyncExternalStore } from 'react'
import type { VolumeChoice, VolumeProbe, VolumeRaster } from '../../utils/scans/volume/volumeTypes'

// The review a volume scan import asks for (VolumeImportReview, shown by the import modal), one scan at a time: what it
// holds, how it looks from three sides, its labels, how precise and how large to keep it. The import
// (useVolumeImport.ts) parks on it the way a scan import parks on its review.

/** A scan read and waiting for review, with its views as pictures. */
export interface VolumeImportItem {
  probe: VolumeProbe
  previews: { front: string; side: string; top: string }
}

/** The bytes a scan takes on the GPU (values at the precision, labels a byte a voxel). */
export function gpuBytes(probe: VolumeProbe, choice: Pick<VolumeChoice, 'precision' | 'shrink' | 'labels'>): number {
  const voxels = probe.dims.reduce((n, d, a) => n * Math.ceil(d / choice.shrink[a]), 1)
  return voxels * (choice.precision === 16 ? 2 : 1) + (choice.labels && probe.labels.length ? voxels : 0)
}

/** The most voxels a side a 3D texture holds here, and the GPU memory a scan may take, for the review's Auto size. */
export interface VolumeLimits {
  max3D: number
  budgetBytes: number
}

export const DEFAULT_LIMITS: VolumeLimits = { max3D: 2048, budgetBytes: 512 * 1024 * 1024 }

/** The smallest even shrink (1, 2, 3, ...) that keeps the scan within the device's 3D textures and the budget. */
export function autoShrink(probe: VolumeProbe, precision: 16 | 8, labels: boolean, limits: VolumeLimits): [number, number, number] {
  for (let f = 1; f <= 16; f++) {
    const shrink: [number, number, number] = [f, f, f]
    const fits = probe.dims.every(d => Math.ceil(d / f) <= limits.max3D)
    if (fits && gpuBytes(probe, { precision, shrink, labels }) <= limits.budgetBytes) return shrink
  }
  return [16, 16, 16]
}

/** What a scan is imported as, to start with: 16-bit, its labels kept, made smaller only when it would not fit. */
export function defaultVolumeChoice(item: VolumeImportItem, limits: VolumeLimits = DEFAULT_LIMITS): VolumeChoice {
  const labels = item.probe.labels.length > 0
  return { name: item.probe.name, precision: 16, labels, shrink: autoShrink(item.probe, 16, labels, limits) }
}

/** A grey picture as a data URL for an <img>. Empty where the page has no canvas (a test). */
export function volumeRasterUrl(raster: VolumeRaster): string {
  if (typeof document === 'undefined') return ''
  const canvas = document.createElement('canvas')
  canvas.width = raster.width
  canvas.height = raster.height
  const ctx = canvas.getContext('2d')
  if (!ctx) return ''
  ctx.putImageData(new ImageData(new Uint8ClampedArray(raster.pixels), raster.width, raster.height), 0, 0)
  return canvas.toDataURL('image/png')
}

// --- the store the review reads ----------------------------------------------------------------------------------

interface Pending {
  items: VolumeImportItem[]
  limits: VolumeLimits
  resolve: (choices: VolumeChoice[] | null) => void
}

let pending: Pending | null = null
const listeners = new Set<() => void>()
const notify = () => listeners.forEach(l => l())

/** Ask about `items`. Resolves with a choice per item, in order, or null when the import is cancelled. */
export function requestVolumeImport(items: VolumeImportItem[], limits: VolumeLimits = DEFAULT_LIMITS): Promise<VolumeChoice[] | null> {
  if (!items.length) return Promise.resolve([])
  const open = (): Promise<VolumeChoice[] | null> => new Promise(resolve => {
    pending = { items, limits, resolve: choices => { pending = null; notify(); resolve(choices) } }
    notify()
  })
  if (!pending) return open()
  return new Promise(resolve => {
    const wait = () => { if (!pending) { listeners.delete(wait); open().then(resolve) } }
    listeners.add(wait)
  })
}

/** Close the open request as cancelled (the progress window's Cancel). */
export function cancelVolumeImport(): void { pending?.resolve(null) }

/** Whether the review is open, for whoever must not start another import under it (the agent). */
export function volumeImportOpen(): boolean { return pending !== null }

/** The open request, for the review. */
export function usePendingVolumeImport(): Pending | null {
  return useSyncExternalStore(
    l => { listeners.add(l); return () => { listeners.delete(l) } },
    () => pending,
  )
}
