import { setWorkerFactory } from 'cleo'
import { REMOTE_CONTENT_WORKER, installRawScanBuilders } from '../../player/remote/rawScans'
import { installRemoteModels } from '../../player/remote/remoteModels'

// Studio's side of content read from a URL (docs/studio/splats.md › Splats from a URL, models-and-materials.md › Models
// from a URL): the remote content worker, as a module worker of Studio's own build, and what runs in it, the raw capture
// builder and the glTF parser, the same as in a published application.

/** Let nodes read capture files from a URL in Studio (once, at engine start). */
export function installRemoteContent(): void {
  setWorkerFactory(REMOTE_CONTENT_WORKER, () => {
    if (typeof Worker === 'undefined') throw new Error('Web Workers are not available here')
    return new Worker(new URL('../../player/remote/remoteContentWorker.ts', import.meta.url), { type: 'module', name: 'cleo-remote-content' })
  })
  installRawScanBuilders()
  installRemoteModels()
}
