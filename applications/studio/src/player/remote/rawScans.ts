// Raw captures read by URL (a `.ply`, `.splat`, `.spz`, `.las` or `.laz` that is not a Cleo-built file): built into a
// scan payload in the remote content worker (remoteContentWorker.ts, which the host makes: REMOTE_CONTENT_WORKER), with
// previews of what has arrived while they download. Installed by the player and by Studio as the raw builder of both
// scan kinds (src/core/assets/remotePayloads.ts).
//
// A build is kept in the browser's cache storage, by address, version (the server's ETag) and what the node asked
// for, so loading the page again reads the built payload rather than building it again.

import { blobRangeReader, containerPayloadSource, createWorker, setRawPayloadBuilder, type PayloadSource, type RawPayloadJob, type RawPayloadReport } from 'cleo'
import type { RawBuildJob, RemoteWorkerMessage } from './remoteContentWorker'

/** The worker factory name the host registers (setWorkerFactory): the player's entry, Studio's module worker. */
export const REMOTE_CONTENT_WORKER = 'remoteContent'

const MAGIC = { splats: 'CLEOSPL1', pointCloud: 'CLEOPTS1' } as const
type ScanKind = keyof typeof MAGIC

/** The cache storage builds are kept in. */
const CACHE_NAME = 'cleo-scan-builds'

let worker: Worker | null = null
let nextId = 1

/** A job number unique to this page, for any job sent to the remote content worker. */
export function nextRemoteJob(): number { return nextId++ }

/** Hear the worker's messages for job `id` until `stop` is called. */
export function onRemoteJob(id: number, handle: (m: RemoteWorkerMessage) => void): () => void {
  jobs.set(id, handle)
  return () => { jobs.delete(id) }
}
const jobs = new Map<number, (m: RemoteWorkerMessage) => void>()

/** The remote content worker, started on first use and kept (null where the host made no factory). */
export function remoteWorker(): Worker {
  if (worker) return worker
  const made = createWorker(REMOTE_CONTENT_WORKER)
  if (!made) throw new Error('Files cannot be read from a URL here: this application has no remote content worker')
  worker = made
  worker.onmessage = (e: MessageEvent<RemoteWorkerMessage>) => jobs.get(e.data.id)?.(e.data)
  worker.onerror = e => {
    for (const [id, handle] of jobs) handle({ type: 'error', id, message: e.message || 'The remote content worker stopped' })
    jobs.clear()
    worker?.terminate()
    worker = null
  }
  return worker
}

function cacheKeyOf(kind: ScanKind, job: RawPayloadJob): string | null {
  if (!job.opened.etag) return null
  const q = new URLSearchParams({ u: job.url, k: kind, up: job.options.up ?? 'auto', c: job.options.centre === false ? '0' : '1', e: job.opened.etag })
  return `https://cleo.invalid/scan-build?${q}`
}

async function cached(key: string | null): Promise<Blob | null> {
  if (!key || typeof caches === 'undefined') return null
  try {
    const hit = await (await caches.open(CACHE_NAME)).match(key)
    return hit ? await hit.blob() : null
  } catch { return null }
}

async function keep(key: string | null, blob: Blob): Promise<void> {
  if (!key || typeof caches === 'undefined') return
  try { await (await caches.open(CACHE_NAME)).put(key, new Response(blob)) } catch { /* a full or unavailable cache only costs a rebuild */ }
}

async function build(kind: ScanKind, job: RawPayloadJob, report: RawPayloadReport): Promise<PayloadSource> {
  const key = cacheKeyOf(kind, job)
  const hit = await cached(key)
  if (hit) return containerPayloadSource(MAGIC[kind], blobRangeReader(hit))
  return new Promise<PayloadSource>((resolve, reject) => {
    const id = nextRemoteJob()
    jobs.set(id, m => {
      switch (m.type) {
        case 'progress': report.progress(m.phase, m.done, m.total); break
        case 'parsed': break
        case 'preview':
          void containerPayloadSource(MAGIC[kind], blobRangeReader(m.blob)).then(source => report.preview(source), () => {})
          break
        case 'done':
          jobs.delete(id)
          void keep(key, m.blob)
          containerPayloadSource(MAGIC[kind], blobRangeReader(m.blob)).then(resolve, reject)
          break
        case 'error':
          jobs.delete(id)
          reject(new Error(m.message))
          break
      }
    })
    // A server that ignored the range probe sent the whole file already: hand it over rather than read it again.
    const bytes = job.opened.ranged ? undefined : job.opened.prefix.slice().buffer
    const message: RawBuildJob = {
      type: 'build', id, url: job.url, credentials: job.auth === 'cookies' ? 'include' : 'same-origin', bytes,
      request: { kind, up: job.options.up ?? 'auto', centre: job.options.centre !== false }, preview: true,
    }
    remoteWorker().postMessage(message, bytes ? [bytes] : [])
  })
}

let installed = false

/** Build raw captures read by URL, for both scan kinds (once). */
export function installRawScanBuilders(): void {
  if (installed) return
  installed = true
  for (const kind of Object.keys(MAGIC) as ScanKind[]) setRawPayloadBuilder(kind, (job, report) => build(kind, job, report))
}
