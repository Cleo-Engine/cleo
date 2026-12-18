// An IFC file read while the application runs (an Element Model a Data Binding shows: engine
// src/remote/boundElementContent.ts), in the remote content worker: the IFC reader (web-ifc) and its WebAssembly
// started on the first file, the file read into an Element Model's batches and element table (utils/ifcRead.ts).
//
// Its own part of the player ('ifc-reader', vite.player.config.ts): loaded by the worker only when an IFC file is read,
// and shipped only with an application that has the CAD & BIM models feature.

import { readIfcFile, ifcResultTransferables, type IfcReader, type IfcReadResult } from '../../utils/ifcRead'
import { readerSlot } from '../../utils/ifcReaders'
import { startWebIfc } from '../../utils/startWebIfc'

/** Started on the first file, and anew after a file it failed on. */
const reader = readerSlot<IfcReader>(startWebIfc)

/** Read an IFC file's bytes; the result, and the buffers to hand back without copying. */
export async function readIfcBytes(bytes: Uint8Array, onProgress: (fraction: number, stage: string) => void): Promise<{ read: IfcReadResult; transfer: ArrayBuffer[] }> {
  onProgress(0.02, 'Starting the IFC reader')
  const read = await reader.run(api => readIfcFile(api, bytes, onProgress))
  return { read, transfer: ifcResultTransferables(read) }
}
