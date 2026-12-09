// Fetching an asset source's files: streamed, so a progress card can count the bytes in, and checked against the
// size the source said, so a cut-off download never reaches an importer. The same shape as the examples' download
// (utils/examples.ts downloadExampleZip). No custom request header is sent, so a cross-origin GET needs no
// preflight; the source's host must answer with Access-Control-Allow-Origin.

type Fetch = (input: string, init?: RequestInit) => Promise<Response>

export interface FetchWithProgressOptions {
  signal?: AbortSignal
  /** The size the source gave. A download of another size is refused. 0 or absent: not checked. */
  expectedBytes?: number
  /** Bytes received so far by this file. */
  onBytes?: (loaded: number, total: number) => void
  fetchFn?: Fetch
}

/** Rejects with an AbortError as soon as `signal` aborts, otherwise settles as `promise` does. */
export function abortable<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise
  if (signal.aborted) return Promise.reject(new DOMException('Aborted', 'AbortError'))
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(new DOMException('Aborted', 'AbortError'))
    signal.addEventListener('abort', onAbort, { once: true })
    promise.then(
      v => { signal.removeEventListener('abort', onAbort); resolve(v) },
      e => { signal.removeEventListener('abort', onAbort); reject(e) },
    )
  })
}

/** Thrown for a download that failed, saying which file. */
export class DownloadError extends Error {
  constructor(message: string, readonly url: string) { super(message); this.name = 'DownloadError' }
}

const fileOf = (url: string) => {
  try { return decodeURIComponent(new URL(url).pathname.split('/').pop() || url) } catch { return url }
}

/** Download `url` into a Blob. */
export async function fetchWithProgress(url: string, options: FetchWithProgressOptions = {}): Promise<Blob> {
  const { signal, expectedBytes = 0, onBytes } = options
  const fetchFn = options.fetchFn ?? ((input, init) => fetch(input, init))
  let res: Response
  try {
    res = await fetchFn(url, { signal, credentials: 'omit' })
  } catch (e) {
    if ((e as Error)?.name === 'AbortError') throw e
    throw new DownloadError(`${fileOf(url)} could not be downloaded. Check the connection and try again.`, url)
  }
  if (!res.ok) throw new DownloadError(`${fileOf(url)}: the server answered ${res.status}.`, url)
  const header = Number(res.headers.get('content-length') ?? 0)
  const total = expectedBytes || header || 0
  const type = res.headers.get('content-type') ?? ''

  let blob: Blob
  if (!res.body || typeof res.body.getReader !== 'function') {
    blob = await res.blob()
    onBytes?.(blob.size, total || blob.size)
  } else {
    const reader = res.body.getReader()
    const chunks: Uint8Array[] = []
    let loaded = 0
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      if (value) {
        chunks.push(value)
        loaded += value.byteLength
        onBytes?.(loaded, total)
      }
    }
    blob = new Blob(chunks as BlobPart[], type ? { type } : undefined)
  }
  if (expectedBytes > 0 && blob.size !== expectedBytes)
    throw new DownloadError(`${fileOf(url)} arrived incomplete (${blob.size} of ${expectedBytes} bytes). Try again.`, url)
  return blob
}

/**
 * Run `tasks` with at most `limit` running at once, in order, stopping at the first that fails (the rest are not
 * started). Resolves to their results in the same order.
 */
export async function inParallel<T>(tasks: readonly (() => Promise<T>)[], limit: number): Promise<T[]> {
  const out: T[] = new Array(tasks.length)
  let next = 0
  let failed: unknown = null
  const worker = async () => {
    while (failed === null && next < tasks.length) {
      const i = next++
      try { out[i] = await tasks[i]() } catch (e) { if (failed === null) failed = e }
    }
  }
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, tasks.length)) }, worker))
  if (failed !== null) throw failed
  return out
}

/** A File for downloaded bytes, carrying the folder-relative path a dropped folder's files carry (importGrouping). */
export function downloadedFile(blob: Blob, name: string, relativePath: string): File {
  const ext = name.split('.').pop()?.toLowerCase() ?? ''
  const mime = blob.type && blob.type !== 'application/octet-stream' ? blob.type
    : ext === 'jpg' || ext === 'jpeg' ? 'image/jpeg' : ext === 'png' ? 'image/png' : ext === 'gltf' ? 'model/gltf+json'
    : ext === 'hdr' ? 'image/vnd.radiance' : 'application/octet-stream'
  const file = new File([blob], name, { type: mime })
  Object.defineProperty(file, 'relativePath', { value: relativePath, enumerable: true })
  return file
}
