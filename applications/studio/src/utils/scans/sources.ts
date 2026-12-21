// Which reader a scan file needs, and the point or splat source it is read through.

import { FileWindow } from './fileWindow'
import { splatsAsPoints, type PointSource, type SplatSource, type ReadProgress } from './batches'
import { openPlyPoints, plyKind, readPlyHeader } from './ply'
import { openLas } from './las'
import { openLaz, type LazLoader } from './laz'
import { openDotSplat, openPlySplats } from './splatFormats'
import { openSpz } from './spz'
import type { ScanFormat } from './types'

/** What opening a source may need besides the file. */
export interface SourceOptions {
  /** Starts the LAZ decompressor (a LAZ file cannot be read without one). */
  laz?: LazLoader
  /** Decompression progress of an SPZ (read whole before its first splat). */
  onInflate?: ReadProgress
}

/**
 * The format of a scan file, by its first bytes where it has a signature (PLY, LAS/LAZ, gzip), else by its name.
 * A LAS file whose point format says compressed is a LAZ whatever it is called.
 */
export async function detectScanFormat(file: Blob, name = (file as File).name ?? ''): Promise<ScanFormat> {
  const head = new Uint8Array(await file.slice(0, 105).arrayBuffer())
  const text = String.fromCharCode(...head.subarray(0, 4))
  if (text.startsWith('ply')) return 'ply'
  if (text === 'LASF') return head.length > 104 && (head[104] & 0xc0) ? 'laz' : 'las'
  if (head[0] === 0x1f && head[1] === 0x8b) return 'spz'
  const ext = /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase()
  if (ext === 'spz') return 'spz'
  if (ext === 'splat') return 'splat'
  throw new Error(name ? `"${name}" is not a scan file Studio reads (PLY, LAS, LAZ, .splat, SPZ)` : 'Not a scan file Studio reads')
}

/** Whether `format` only ever holds splats (a PLY's header says which it holds). */
export function isSplatFormat(format: ScanFormat): boolean {
  return format === 'splat' || format === 'spz'
}

/** A file's points: a point file's own, or a splat file's centres with their base colours. */
export async function openPointSource(file: Blob, format: ScanFormat, opts: SourceOptions = {}): Promise<PointSource> {
  const win = new FileWindow(file)
  switch (format) {
    case 'ply': return openPlyPoints(win, await readPlyHeader(win))
    case 'las': return openLas(win)
    case 'laz': return openLaz(win, opts.laz)
    default: return splatsAsPoints(await openSplatSource(file, format, opts))
  }
}

/** A file's Gaussian splats. */
export async function openSplatSource(file: Blob, format: ScanFormat, opts: SourceOptions = {}): Promise<SplatSource> {
  const win = new FileWindow(file)
  switch (format) {
    case 'ply': {
      const header = await readPlyHeader(win)
      if (plyKind(header) !== 'splats') throw new Error('This PLY file holds no Gaussian splats')
      return openPlySplats(win, header)
    }
    case 'splat': return openDotSplat(win)
    case 'spz': return openSpz(file, opts.onInflate)
    default: throw new Error(`A ${format.toUpperCase()} file holds points, not Gaussian splats`)
  }
}
