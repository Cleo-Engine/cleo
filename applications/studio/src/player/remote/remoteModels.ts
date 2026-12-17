// Models read from a URL (engine src/remote/modelFromUrl.ts): their files parsed in the remote content worker, off the
// page's thread. Installed by the player as the engine's glTF parser; Studio parses in its own import worker instead.

import { setGltfFileParser, type GltfParseResult } from 'cleo'
import { nextRemoteJob, onRemoteJob, remoteWorker } from './rawScans'
import type { GltfParseJob } from './remoteContentWorker'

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

/** Read models from a URL through the remote content worker (once). */
export function installRemoteModels(): void {
  setGltfFileParser(parseGltfInWorker)
}
