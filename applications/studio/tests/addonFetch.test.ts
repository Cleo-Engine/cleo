import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  SourceUnavailableError, bridgedFetch, canReachWithoutCors, createAddonFetch, onDeclaredHost, type DesktopSourceFetch,
} from '../src/features/addons/addonFetch'
import { fetchWithProgress } from '../src/features/assetSources/download'

// `AddonContext.fetch` (features/addons/addonFetch.ts): an addon's declared hosts go through the desktop app, whose
// body streams back as events into a real Response, so fetchWithProgress counts its progress and an abort stops it;
// in a browser they reject with SourceUnavailableError; any other URL is plain fetch.

type Listener = Parameters<DesktopSourceFetch['onEvent']>[0]

/** A desktop bridge answering every request with `body`, in two chunks, after its head. */
function fakeBridge(body: Uint8Array, opts: { hold?: boolean } = {}) {
  const listeners = new Set<Listener>()
  const aborted: string[] = []
  const allowed: string[] = []
  const bridge: DesktopSourceFetch = {
    allow: async hosts => { allowed.push(...hosts) },
    start: async (id, _url) => {
      // Chunks may arrive before `start` answers: the fetch listens first.
      const half = body.byteLength >> 1
      for (const l of listeners) l({ id, type: 'chunk', data: body.slice(0, half) })
      if (!opts.hold) queueMicrotask(() => {
        for (const l of listeners) l({ id, type: 'chunk', data: body.slice(half) })
        for (const l of listeners) l({ id, type: 'end' })
      })
      return { status: 200, statusText: 'OK', headers: { 'content-length': String(body.byteLength), 'content-type': 'application/zip' } }
    },
    abort: async id => { aborted.push(id) },
    onEvent: listener => { listeners.add(listener); return () => listeners.delete(listener) },
  }
  return { bridge, aborted, allowed, listeners }
}

const setDesktop = (bridge: DesktopSourceFetch | undefined) => {
  ;(globalThis as { cleoDesktop?: unknown }).cleoDesktop = bridge ? { sourceFetch: bridge } : undefined
}
afterEach(() => { setDesktop(undefined); vi.unstubAllGlobals() })

describe("an addon's fetch", () => {
  it('knows its declared hosts and their subdomains, https only', () => {
    const hosts = ['ambientcg.com', 'acg-download.struffelproductions.com']
    expect(onDeclaredHost('https://ambientcg.com/api/v3/assets', hosts)).toBe(true)
    expect(onDeclaredHost('https://www.ambientcg.com/a/X', hosts)).toBe(true)
    expect(onDeclaredHost('http://ambientcg.com/api', hosts)).toBe(false)
    expect(onDeclaredHost('https://notambientcg.com/', hosts)).toBe(false)
    expect(onDeclaredHost('https://acg-media.struffelproductions.com/x.png', hosts)).toBe(false)
  })

  it('streams a bridged body into a Response that fetchWithProgress reads with progress', async () => {
    const body = new Uint8Array(1000).map((_, i) => i & 255)
    const { bridge } = fakeBridge(body)
    const progress: number[] = []
    const blob = await fetchWithProgress('https://ambientcg.com/get?file=A.zip', {
      fetchFn: (url, init) => bridgedFetch(bridge, url, init ?? {}),
      expectedBytes: 1000,
      onBytes: loaded => progress.push(loaded),
    })
    expect(new Uint8Array(await blob.arrayBuffer())).toEqual(body)
    expect(progress).toEqual([500, 1000])
    expect(blob.type).toBe('application/zip')
  })

  it('aborts a bridged download, telling the desktop process', async () => {
    const { bridge, aborted, listeners } = fakeBridge(new Uint8Array(100), { hold: true })
    const controller = new AbortController()
    const res = await bridgedFetch(bridge, 'https://ambientcg.com/big', { signal: controller.signal })
    const reading = res.arrayBuffer()
    controller.abort()
    await expect(reading).rejects.toThrow()
    expect(aborted).toHaveLength(1)
    expect(listeners.size).toBe(0)
  })

  it('turns a request the desktop app answers as aborted into an AbortError, and stops listening', async () => {
    const { bridge, listeners } = fakeBridge(new Uint8Array(4))
    bridge.start = async () => ({ aborted: true })
    const controller = new AbortController()
    await expect(bridgedFetch(bridge, 'https://ambientcg.com/a', { signal: controller.signal })).rejects.toMatchObject({ name: 'AbortError' })
    expect(listeners.size).toBe(0)
  })

  it('goes through the desktop app for its declared hosts, registering them once, and plain fetch otherwise', async () => {
    const { bridge, allowed } = fakeBridge(new Uint8Array([1, 2, 3]))
    setDesktop(bridge)
    expect(canReachWithoutCors()).toBe(true)
    const plain = vi.fn(async () => new Response('plain'))
    vi.stubGlobal('fetch', plain)
    const fetchFor = createAddonFetch({ id: 'ambientcg', network: { hosts: ['ambientcg.com'], desktopOnly: true } })
    expect(new Uint8Array(await (await fetchFor('https://ambientcg.com/a')).arrayBuffer())).toEqual(new Uint8Array([1, 2, 3]))
    await fetchFor('https://ambientcg.com/b')
    expect(allowed).toEqual(['ambientcg.com'])
    expect(await (await fetchFor('https://acg-media.struffelproductions.com/t.png')).text()).toBe('plain')
    expect(plain).toHaveBeenCalledTimes(1)
  })

  it('rejects a declared host in a browser, where no desktop app can reach it', async () => {
    setDesktop(undefined)
    expect(canReachWithoutCors()).toBe(false)
    const fetchFor = createAddonFetch({ id: 'ambientcg', network: { hosts: ['ambientcg.com'], desktopOnly: true } })
    await expect(fetchFor('https://ambientcg.com/api/v3/assets')).rejects.toBeInstanceOf(SourceUnavailableError)
  })
})
