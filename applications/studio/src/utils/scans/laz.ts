// LAZ: a LAS file whose point records are compressed. They are decompressed by a WebAssembly decompressor (the
// import worker starts it), which reads the compressed file from its own memory and hands the points back one record
// at a time, each decoded with las.ts's record reader.
//
// This is one of the two places a scan file is read whole: the decompressor works on the file in WebAssembly
// memory, copied in a window at a time (no second copy is held in JavaScript). Its memory stops at 2 GB, so a file
// over 1.5 GB is refused up front with a message rather than failing halfway.
//
// The module is handed in (a loader), not imported: the import worker starts it with the WebAssembly's URL, a test
// in Node with its own.

import { FileWindow } from './fileWindow'
import type { PointSource } from './batches'
import { LasRecordReader, lasHasColor, readLasCrs, readLasHeader } from './las'

/** The part of the decompressor's module this uses. */
export interface LazPerfModule {
  HEAPU8: Uint8Array
  _malloc(bytes: number): number
  _free(pointer: number): void
  LASZip: new () => LazFileReader
}

/** The decompressor's whole-file reader: opened on the file in its memory, it hands back one point record a call. */
export interface LazFileReader {
  open(pointer: number, length: number): void
  getPoint(pointer: number): void
  getCount(): number
  getPointLength(): number
  getPointFormat(): number
  delete(): void
}

/** Starts (or returns the started) decompressor module. */
export type LazLoader = () => Promise<LazPerfModule>

/** The largest LAZ read: the file and the decompressor's own state must fit in its 2 GB of memory. */
export const LAZ_MAX_BYTES = 1.5 * 1024 * 1024 * 1024

/** A LAZ file's points, decompressed in order. */
export async function openLaz(win: FileWindow, load: LazLoader | undefined): Promise<PointSource> {
  const header = await readLasHeader(win)
  if (!header.compressed) throw new Error('This LAZ file\'s points are not compressed: read it as LAS')
  if (win.size > LAZ_MAX_BYTES) {
    throw new Error(`This LAZ file is ${(win.size / 2 ** 30).toFixed(1)} GB: LAZ files over 1.5 GB cannot be read. Convert it to LAS, or split it, and import that.`)
  }
  if (!load) throw new Error('No LAZ decompressor is available here')
  const crs = await readLasCrs(win, header)
  const lazPerf = await load()
  const filePointer = lazPerf._malloc(win.size)
  if (!filePointer) throw new Error('There is not enough memory to read this LAZ file')
  try {
    for await (const { offset, bytes } of win.windows()) lazPerf.HEAPU8.set(bytes, filePointer + offset)
  } catch (error) {
    lazPerf._free(filePointer)
    throw error
  }
  let freed = false
  const free = () => { if (!freed) { freed = true; lazPerf._free(filePointer) } }

  return {
    format: 'laz',
    declaredCount: header.pointCount,
    attributes: { color: lasHasColor(header.pointFormat), intensity: true, classification: true },
    ...(crs.crs ? { crs: crs.crs } : {}),
    unitsHint: crs.unitsHint,
    defaultUp: 'z',
    async stream(onBatch, onProgress) {
      if (freed) throw new Error('This LAZ source was closed')
      const zip = new lazPerf.LASZip()
      let point = 0
      try {
        try {
          zip.open(filePointer, win.size)
        } catch (error) {
          throw new Error(`This LAZ file could not be opened (${describe(error)})`)
        }
        const count = zip.getCount()
        const length = zip.getPointLength()
        const format = zip.getPointFormat() & 0x3f
        point = lazPerf._malloc(length)
        const reader = new LasRecordReader(header, onBatch, format)
        let heap = lazPerf.HEAPU8
        let view = new DataView(heap.buffer)
        const step = Math.max(1, Math.floor(count / 200))
        for (let i = 0; i < count; i++) {
          try {
            zip.getPoint(point)
          } catch (error) {
            throw new Error(`This LAZ file is damaged at point ${i} of ${count} (${describe(error)})`)
          }
          // The module's memory can grow (and its buffer change) during a call: look again when it has.
          if (lazPerf.HEAPU8 !== heap) { heap = lazPerf.HEAPU8; view = new DataView(heap.buffer) }
          reader.read(view, point)
          if (i % step === 0) onProgress?.(i / count)
        }
        onProgress?.(1)
        return reader.finish()
      } finally {
        if (point) lazPerf._free(point)
        zip.delete()
      }
    },
    close: free,
  }
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : typeof error === 'number' ? `decoder error ${error}` : String(error)
}
