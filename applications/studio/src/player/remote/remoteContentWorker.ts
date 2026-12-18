/// <reference lib="webworker" />
// The remote content worker: what is read from a URL while the application runs and is too heavy for the page.
// - A raw capture (rawScanBuild.ts; asked by rawScans.ts): its download, a preview of what has arrived (when the format
//   can be read while it downloads), then the probe and the build.
// - A glTF model (asked by remoteModels.ts for engine src/remote/modelFromUrl.ts): parsed into descriptors, its arrays
//   handed back rather than copied.
// - An IFC file (asked by remoteModels.ts for engine src/remote/boundElementContent.ts): read into an Element Model's
//   batches by the IFC reader, its own part (remoteIfc.ts), loaded on the first one.
// Started only when a node first reads such a file (the player's remote-content-worker.js entry, Studio's module
// worker), so an application without one never fetches it, nor the LAZ decompressor.

// The LAZ decompressor's WebAssembly, by URL: started only by a LAZ file.
import lazWasmUrl from 'laz-perf/lib/web/laz-perf.wasm?url'
import type { LazPerfModule } from '../../utils/scans/laz'
import { GLTFLoader } from 'cleo/graphics/utils/gltfLoader'
import {
  GrowingFile, PreviewSample, buildPreview, buildRawScan, nameOfUrl, rawFileKind, readsWhileDownloading, sampleRecords,
  type RawScanRequest, type SourceFrame,
} from './rawScanBuild'

export interface RawBuildJob {
  type: 'build'
  id: number
  url: string
  credentials: RequestCredentials
  /** The whole file, when the page already has it (a server that ignored the range probe). */
  bytes?: ArrayBuffer
  request: RawScanRequest
  /** Make previews of what has arrived. */
  preview: boolean
}

export interface GltfParseJob {
  type: 'parseGltf'
  id: number
  files: File[]
  animated: boolean
}

export interface IfcParseJob {
  type: 'parseIfc'
  id: number
  bytes: ArrayBuffer
}

export type RemoteWorkerMessage =
  | { type: 'progress'; id: number; phase: 'downloading' | 'building'; done: number; total: number; stage?: string }
  | { type: 'parsed'; id: number; result: unknown }
  | { type: 'preview'; id: number; blob: Blob; header: object }
  | { type: 'done'; id: number; blob: Blob; header: object }
  | { type: 'error'; id: number; message: string }

const post = (m: RemoteWorkerMessage) => (self as unknown as DedicatedWorkerGlobalScope).postMessage(m)

let lazStarted: Promise<LazPerfModule> | null = null
type LazFactory = (module: object) => Promise<LazPerfModule>
function lazModule(): Promise<LazPerfModule> {
  return lazStarted ??= (async () => {
    const lazPerf = await import('laz-perf') as unknown as { createLazPerf?: LazFactory; default?: { createLazPerf?: LazFactory } }
    const create = lazPerf.createLazPerf ?? lazPerf.default?.createLazPerf
    if (!create) throw new Error('The LAZ decompressor could not be loaded')
    return create({ locateFile: (path: string) => (path.endsWith('.wasm') ? lazWasmUrl : path) })
  })().catch(error => { lazStarted = null; throw error })
}

/** Download `job.url` into a growing file, reporting progress. Resolves once it has started (its size known). */
async function download(job: RawBuildJob): Promise<GrowingFile> {
  if (job.bytes) {
    const file = new GrowingFile(job.bytes.byteLength)
    file.append(new Uint8Array(job.bytes))
    file.finish()
    return file
  }
  let res: Response
  try { res = await fetch(job.url, { mode: 'cors', credentials: job.credentials }) }
  catch (error) {
    throw new Error(`Could not read ${job.url} (${String((error as Error)?.message ?? error)}). The server may be offline, ` +
      `or it does not allow this page's origin to read it (CORS).`)
  }
  if (!res.ok || !res.body) throw new Error(`Could not read ${job.url} (HTTP ${res.status})`)
  const encodedBody = !!res.headers.get('content-encoding') && res.headers.get('content-encoding')!.toLowerCase() !== 'identity'
  const announced = encodedBody ? 0 : Number(res.headers.get('content-length')) || 0
  const file = new GrowingFile(announced || Number.MAX_SAFE_INTEGER)
  const reader = res.body.getReader()
  let last = 0
  void (async () => {
    try {
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        file.append(value)
        const now = Date.now()
        if (now - last > 150) { last = now; post({ type: 'progress', id: job.id, phase: 'downloading', done: file.received, total: announced }) }
      }
      file.finish()
      post({ type: 'progress', id: job.id, phase: 'downloading', done: file.received, total: file.received })
    } catch (error) {
      file.fail(error instanceof Error ? error : new Error(String(error)))
    }
  })()
  return file
}

async function run(job: RawBuildJob): Promise<void> {
  const file = await download(job)
  const name = nameOfUrl(job.url)
  // The format, from the first bytes (or the whole file, when it is shorter).
  await file.bytes(0, 4096)
  const { format } = await rawFileKind(file.asBlob(), name)

  let previews: Promise<void> | null = null
  if (job.preview && readsWhileDownloading(format)) {
    const sample = new PreviewSample(job.request.kind === 'splats' ? 'splats' : 'points')
    let frame: SourceFrame = { up: null, units: null }
    let reading = true
    const reader = sampleRecords(file.asBlob(), format, job.request.kind, sample, f => { frame = f }, lazModule)
      .catch(() => {}).finally(() => { reading = false })
    // A preview once enough has arrived to see the shape, then each time the sample has doubled or 3 s went by.
    previews = (async () => {
      let shown = 0, at = 0
      while (reading && !file.done) {
        await new Promise(r => setTimeout(r, 500))
        const grown = sample.kept >= Math.max(20_000, shown * 2) || (sample.kept > shown && Date.now() - at > 3000)
        if (!grown) continue
        try {
          const built = await buildPreview(sample, job.request, frame)
          shown = sample.kept
          at = Date.now()
          if (!file.done) post({ type: 'preview', id: job.id, blob: built.blob, header: built.header as object })
        } catch { /* a preview is only a preview */ }
      }
    })()
    void reader
  }

  // The build reads the whole file.
  await file.whenDone()
  const whole = file.blob()
  await previews
  const { built } = await buildRawScan(whole, name, job.request,
    f => post({ type: 'progress', id: job.id, phase: 'building', done: f, total: 1 }), lazModule)
  post({ type: 'done', id: job.id, blob: built.blob, header: built.header as object })
}

self.onmessage = (e: MessageEvent<RawBuildJob | GltfParseJob | IfcParseJob>) => {
  const job = e.data
  const fail = (error: unknown) => post({ type: 'error', id: job.id, message: String((error as Error)?.message ?? error) })
  if (job?.type === 'build') run(job).catch(fail)
  else if (job?.type === 'parseGltf') {
    new GLTFLoader().parseDescriptorsFromFiles(job.files, job.animated).then(parsed => {
      ;(self as unknown as DedicatedWorkerGlobalScope).postMessage({ type: 'parsed', id: job.id, result: parsed } satisfies RemoteWorkerMessage,
        GLTFLoader.parseResultTransferables(parsed))
    }, fail)
  } else if (job?.type === 'parseIfc') {
    // The IFC reader is its own part, loaded on the first IFC file (remoteIfc.ts).
    import('./remoteIfc').then(m => m.readIfcBytes(new Uint8Array(job.bytes),
      (f, stage) => post({ type: 'progress', id: job.id, phase: 'building', done: f, total: 1, stage }))).then(({ read, transfer }) => {
      ;(self as unknown as DedicatedWorkerGlobalScope).postMessage({ type: 'parsed', id: job.id, result: read } satisfies RemoteWorkerMessage, transfer)
    }, fail)
  }
}
