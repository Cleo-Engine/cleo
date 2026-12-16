import { setWorkerFactory } from 'cleo'
import { REMOTE_CONTENT_WORKER, installRawScanBuilders } from '../../player/remote/rawScans'

// Studio's side of content read from a URL (docs/studio/splats.md › Splats from a URL): the remote content worker,
// as a module worker of Studio's own build, and the raw capture builder that runs in it.

/** Let nodes read capture files from a URL in Studio (once, at engine start). */
export function installRemoteContent(): void {
  setWorkerFactory(REMOTE_CONTENT_WORKER, () => {
    if (typeof Worker === 'undefined') throw new Error('Web Workers are not available here')
    return new Worker(new URL('../../player/remote/remoteContentWorker.ts', import.meta.url), { type: 'module', name: 'cleo-remote-content' })
  })
  installRawScanBuilders()
}
