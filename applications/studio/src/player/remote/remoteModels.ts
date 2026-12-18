// Models read from a URL (engine src/remote/modelFromUrl.ts, src/remote/boundElementContent.ts): their files parsed in
// the remote content worker, off the page's thread. Installed by the player as the engine's glTF parser; Studio parses in its own import worker instead.

import { setGltfFileParser, setIfcFileParser, type GltfParseResult, type IfcParseResult } from 'cleo'
import { nextRemoteJob, onRemoteJob, remoteWorker } from './rawScans'
import type { GltfParseJob, IfcParseJob } from './remoteContentWorker'

/** Parse glTF files in the remote content worker. */
export function parseGltfInWorker(files: File[], animated: boolean): Promise<GltfParseResult> {
  return new Promise((resolve, reject) => {
    const id = nextRemoteJob()
    const stop = onRemoteJob(id, m => {
      if (m.type === 'parsed') { stop(); resolve(m.result as GltfParseResult) }
      else if (m.type === 'error') { stop(); reject(new Error(m.message)) }
    })
    const job: GltfParseJob = { type: 'parseGltf', id, files, animated }
    try { remoteWorker().postMessage(job) } catch (error) { stop(); reject(error) }
  })
}

/** Parse an IFC file in the remote content worker (an Element Model a Data Binding shows). */
export function parseIfcInWorker(bytes: Uint8Array, onProgress?: (fraction: number, stage: string) => void): Promise<IfcParseResult> {
  return new Promise((resolve, reject) => {
    const id = nextRemoteJob()
    const stop = onRemoteJob(id, m => {
      if (m.type === 'parsed') { stop(); resolve(m.result as IfcParseResult) }
      else if (m.type === 'progress') onProgress?.(m.done / (m.total || 1), m.stage ?? '')
      else if (m.type === 'error') { stop(); reject(new Error(m.message)) }
    })
    // Its own copy, handed over: the caller's bytes stay theirs.
    const own = bytes.slice().buffer
    const job: IfcParseJob = { type: 'parseIfc', id, bytes: own }
    try { remoteWorker().postMessage(job, [own]) } catch (error) { stop(); reject(error) }
  })
}

/** Read models from a URL through the remote content worker (once): glTF models, and IFC files for Element Models. */
export function installRemoteModels(): void {
  setGltfFileParser(parseGltfInWorker)
  setIfcFileParser(parseIfcInWorker)
}
