import { TextureManager } from 'cleo'
import { createBasisWorkerPool } from 'cleo/graphics/ktx2/basisWorkerPool'
import { createLazyTranscoder } from 'cleo/graphics/ktx2/transcoder'
import basisJsUrl from 'cleo/graphics/ktx2/basis/basis_transcoder.js?url'
import basisWasmUrl from 'cleo/graphics/ktx2/basis/basis_transcoder.wasm?url'

/**
 * Let the texture manager read KTX2 textures: an imported .ktx2, or a glTF image in KHR_texture_basisu, becomes a
 * PNG of its level 0 (engine TextureManager, `_decodeInto`). The Basis transcoder runs in workers of its own, made
 * the first time one is needed, so a session that never meets a KTX2 never fetches its WebAssembly.
 */
export function installKtx2Transcoder(): void {
  if (TextureManager.Instance.transcoder) return
  TextureManager.Instance.setTranscoder(createLazyTranscoder(() => createBasisWorkerPool({ jsUrl: basisJsUrl, wasmUrl: basisWasmUrl })))
}
