import type { AddonFetchInit, AddonManifest } from './types'

// `AddonContext.fetch`: plain `fetch`, except for the hosts an addon's manifest declares it reads without CORS
// (AddonManifest.network). A page cannot read a server that sends no CORS headers (ambientCG's API), but the desktop
// app's own process can, so those requests go there (app-kit/desktop/sourceFetch.js): it fetches them, https only,
// on the declared hosts only, never a private address, and streams the body back. The answer is a real Response
// whose body arrives as it downloads, so `fetchWithProgress` shows the progress and an abort stops it.
//
// In a browser there is no such process: those requests reject with SourceUnavailableError, and an addon that needs
// them says so in its panel (AddonNetwork.desktopOnly).

/** Thrown for a request only the desktop app can make. */
export class SourceUnavailableError extends Error {
  readonly needs = 'desktop' as const
  constructor(message = 'This needs the Cleo desktop app: the server sends no CORS headers, so a browser cannot read it.') {
    super(message)
    this.name = 'SourceUnavailableError'
  }
}

/** A request's answer from the desktop process: status and headers first, the body as events after. */
/** The answer's status and headers, or `aborted` when the request was cancelled before it came. */
type BridgeHead =
  | { readonly status: number; readonly statusText: string; readonly headers: Readonly<Record<string, string>>; readonly aborted?: undefined }
  | { readonly aborted: true }

type BridgeEvent =
  | { readonly id: string; readonly type: 'chunk'; readonly data: Uint8Array }
  | { readonly id: string; readonly type: 'end' }
  | { readonly id: string; readonly type: 'error'; readonly message: string }

/** What preload.js hands Studio as `cleoDesktop.sourceFetch`. */
export interface DesktopSourceFetch {
  allow(hosts: readonly string[]): Promise<void>
  start(id: string, url: string, headers?: Readonly<Record<string, string>>): Promise<BridgeHead>
  abort(id: string): Promise<void>
  onEvent(listener: (event: BridgeEvent) => void): () => void
}

const desktopBridge = (): DesktopSourceFetch | undefined =>
  (globalThis as { cleoDesktop?: { sourceFetch?: DesktopSourceFetch } }).cleoDesktop?.sourceFetch

/** Whether requests to hosts without CORS can be made here: in the desktop app, yes; in a browser, no. */
export function canReachWithoutCors(): boolean {
  return !!desktopBridge()
}

/** Whether `url` is https on one of `hosts`, or a subdomain of one. */
export function onDeclaredHost(url: string, hosts: readonly string[]): boolean {
  let parsed: URL
  try { parsed = new URL(url) } catch { return false }
  if (parsed.protocol !== 'https:') return false
  const host = parsed.hostname.toLowerCase()
  return hosts.some(h => host === h.toLowerCase() || host.endsWith(`.${h.toLowerCase()}`))
}

/** Headers as a plain record, which crosses to the desktop process. */
function headerRecord(headers: HeadersInit | undefined | null): Record<string, string> {
  const out: Record<string, string> = {}
  if (headers) new Headers(headers).forEach((value, key) => { out[key] = value })
  return out
}

let nextId = 0
const allowed = new WeakMap<DesktopSourceFetch, Set<string>>()

/** Tell the desktop process the hosts this addon reads (once per host). */
async function allowHosts(bridge: DesktopSourceFetch, hosts: readonly string[]): Promise<void> {
  let known = allowed.get(bridge)
  if (!known) allowed.set(bridge, known = new Set())
  const fresh = hosts.filter(h => !known!.has(h))
  if (!fresh.length) return
  await bridge.allow(fresh)
  for (const h of fresh) known.add(h)
}

/** `url` fetched by the desktop process, as a Response whose body streams in. */
export async function bridgedFetch(bridge: DesktopSourceFetch, url: string, init: AddonFetchInit = {}): Promise<Response> {
  const id = `f${++nextId}-${Math.random().toString(36).slice(2, 10)}`
  let controller!: ReadableStreamDefaultController<Uint8Array>
  let settled = false
  const body = new ReadableStream<Uint8Array>({
    start: c => { controller = c },
    cancel: () => { if (!settled) { settled = true; stop(); void bridge.abort(id) } },
  })
  // Listening before the request starts: its first chunks can arrive before `start` answers.
  const stop = bridge.onEvent(event => {
    if (event.id !== id || settled) return
    if (event.type === 'chunk') controller.enqueue(event.data)
    else if (event.type === 'end') { settled = true; stop(); controller.close() }
    else { settled = true; stop(); controller.error(new Error(event.message)) }
  })
  const signal = init.signal
  const onAbort = () => {
    if (settled) return
    settled = true
    stop()
    void bridge.abort(id)
    controller.error(new DOMException('Aborted', 'AbortError'))
  }
  if (signal?.aborted) { onAbort(); throw new DOMException('Aborted', 'AbortError') }
  signal?.addEventListener('abort', onAbort, { once: true })
  let head: BridgeHead
  try {
    head = await bridge.start(id, url, headerRecord(init.headers))
  } catch (e) {
    if (!settled) { settled = true; stop() }
    signal?.removeEventListener('abort', onAbort)
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError')
    throw e instanceof Error ? e : new Error(String(e))
  }
  if (head.aborted) {
    if (!settled) { settled = true; stop() }
    signal?.removeEventListener('abort', onAbort)
    throw new DOMException('Aborted', 'AbortError')
  }
  // A Response cannot carry a 1xx, 204 or 304 with a body; the bridge only answers final statuses.
  return new Response(body, { status: head.status, statusText: head.statusText, headers: head.headers })
}

/** The `fetch` an addon is handed (AddonContext.fetch). */
export function createAddonFetch(manifest: Pick<AddonManifest, 'id' | 'network'>): (url: string, init?: AddonFetchInit) => Promise<Response> {
  const hosts = manifest.network?.hosts ?? []
  return async (url, init = {}) => {
    if (!onDeclaredHost(url, hosts)) {
      return fetch(url, { signal: init.signal, headers: init.headers, credentials: 'omit' })
    }
    const bridge = desktopBridge()
    if (!bridge) throw new SourceUnavailableError()
    await allowHosts(bridge, hosts)
    return bridgedFetch(bridge, url, init)
  }
}
