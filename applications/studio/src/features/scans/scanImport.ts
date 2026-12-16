import { useSyncExternalStore } from 'react'
import type { ScanBuildOptions, ScanProbe, ScanUp, Raster } from '../../utils/scans/types'

// The review a scan import asks for (ScanImportReview, shown by the import modal), one file at a time: what the file
// holds, which way is up, its units, how much to keep. The import (useScanImport.ts) parks on it the way a model
// import parks on its review, and a request made while one is open waits for it.

/** A file read and waiting for review: its probe, and its three views as pictures. */
export interface ScanImportItem {
  file: File
  probe: ScanProbe
  /** The views along each of the file's axes, as data URLs (see ScanProbe.previews). */
  previews: { x: string; y: string; z: string }
}

/** What the review decided for a file: how it is built, and the asset's name. */
export interface ScanImportChoice extends ScanBuildOptions {
  name: string
}

/** The view the preview shows. */
export type ScanView = 'top' | 'front' | 'side'

/**
 * Which raster each view is, and how it is turned, for each up axis. The rasters look along the file's own axes from
 * their + side (utils/scans/probe.ts): `z` with x right and y up, `y` with x right and z up, `x` with y right and z up.
 */
export function viewOf(up: ScanUp, view: ScanView): { raster: 'x' | 'y' | 'z'; transform?: string } {
  if (up === 'z') return { raster: view === 'top' ? 'z' : view === 'front' ? 'y' : 'x' }
  if (up === 'y') return view === 'top' ? { raster: 'y' } : view === 'front' ? { raster: 'z' } : { raster: 'x', transform: 'rotate(-90deg)' }
  return view === 'top' ? { raster: 'y', transform: 'scaleY(-1)' }
    : view === 'front' ? { raster: 'z', transform: 'scaleY(-1)' } : { raster: 'x', transform: 'rotate(90deg)' }
}

/** A file's own name without its extension: the asset's name to start with. */
export function stemOf(name: string): string {
  return name.replace(/\.[^.]+$/, '') || name
}

/** What a file is imported as, to start with: what it most likely is, upright by its format's habit, all of it. */
export function defaultScanChoice(item: ScanImportItem): ScanImportChoice {
  const kind = item.probe.kind === 'splats' ? 'splats' : 'pointCloud'
  return {
    name: stemOf(item.file.name),
    kind,
    up: item.probe.defaultUp,
    units: item.probe.unitsHint ?? 'm',
    centre: true,
    maxPoints: null,
    minOpacity: kind === 'splats' ? 0.004 : 0,
  }
}

/** A raster as a picture for an <img>. Empty where the page has no canvas (a test). */
export function rasterToDataUrl(raster: Raster): string {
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
  items: ScanImportItem[]
  resolve: (choices: ScanImportChoice[] | null) => void
}

let pending: Pending | null = null
const listeners = new Set<() => void>()
const notify = () => listeners.forEach(l => l())

/** Ask about `items`. Resolves with a choice per item, in order, or null when the import is cancelled. */
export function requestScanImport(items: ScanImportItem[]): Promise<ScanImportChoice[] | null> {
  if (!items.length) return Promise.resolve([])
  const open = (): Promise<ScanImportChoice[] | null> => new Promise(resolve => {
    pending = { items, resolve: choices => { pending = null; notify(); resolve(choices) } }
    notify()
  })
  if (!pending) return open()
  return new Promise(resolve => {
    const wait = () => { if (!pending) { listeners.delete(wait); open().then(resolve) } }
    listeners.add(wait)
  })
}

/** Close the open request as cancelled (the progress window's Cancel). */
export function cancelScanImport(): void { pending?.resolve(null) }

/** Whether the review is open, for whoever must not start another import under it (the agent). */
export function scanImportOpen(): boolean { return pending !== null }

/** The open request, for the review. */
export function usePendingScanImport(): Pending | null {
  return useSyncExternalStore(
    l => { listeners.add(l); return () => { listeners.delete(l) } },
    () => pending,
  )
}
