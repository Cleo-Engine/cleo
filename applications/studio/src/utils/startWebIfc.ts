// web-ifc (MPL-2.0) started in a page or worker: its module loaded on first use and its WebAssembly fetched from
// where the bundler emitted it. Single-threaded, so it needs no cross-origin isolation. Kept in a reader slot
// (ifcReaders.ts), which starts a new one after a failure.

import ifcWasmUrl from 'web-ifc/web-ifc.wasm?url'
import type { IfcReader } from './ifcRead'

export async function startWebIfc(): Promise<IfcReader> {
  const { IfcAPI } = await import('web-ifc')
  const api = new IfcAPI()
  await api.Init((path: string) => (path.endsWith('.wasm') ? ifcWasmUrl : path), true)
  return api as unknown as IfcReader
}
