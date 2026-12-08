// xatlas (jpcy/xatlas, MIT) in the browser, through xatlasjs' own worker build: its `Api`, wrapped by comlink, so an
// unwrap never blocks Studio. One worker for the session, made the first time a bake needs lightmap uvs. The wasm
// is an asset beside it; its URL is handed to the worker's loader.
//
// utils/lightmapUnwrap.ts drives the same `Api` (its Node build in tests).

import { proxy, wrap } from 'comlink'
import xatlasScriptUrl from 'xatlasjs/dist/xatlas.js?url'
import xatlasWasmUrl from 'xatlasjs/dist/xatlas.wasm?url'
import type { XatlasApi } from '../../utils/lightmapUnwrap'

let api: Promise<XatlasApi> | null = null

/** The xatlas `Api`, loaded once. Rejects when its worker cannot start (no lightmap uvs can be made then). */
export function xatlasApi(): Promise<XatlasApi> {
  api ??= (async () => {
    // A classic worker: the build is one self-contained script that exposes the `Api` class through comlink.
    const worker = new Worker(xatlasScriptUrl)
    const failed = new Promise<never>((_, reject) => {
      worker.addEventListener('error', e => reject(new Error(`xatlas could not start (${e.message || 'worker error'})`)), { once: true })
    })
    // A class on the other side: comlink's proxy constructs it there (its typing cannot say so for `any`).
    const Api = wrap(worker) as unknown as new (...args: unknown[]) => Promise<any>
    const wasm = new URL(xatlasWasmUrl, location.href).href
    const instance = await Promise.race([
      new Api(proxy(() => {}), proxy((path: string, dir: string) => (path === 'xatlas.wasm' ? wasm : dir + path)), proxy(() => {})),
      failed,
    ])
    // The module compiles after the constructor returns: wait for it, up to half a minute.
    for (let i = 0; i < 600; i++) {
      if (await instance.loaded) return instance as XatlasApi
      await new Promise(r => setTimeout(r, 50))
    }
    throw new Error('xatlas did not load')
  })()
  api.catch(() => { api = null })
  return api
}
