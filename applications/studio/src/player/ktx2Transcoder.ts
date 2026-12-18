// The KTX2 transcoder part of the player (vite.player.config.ts, `ktx2-transcoder`): the Basis Universal transcoder
// and its WebAssembly, inlined into this chunk, which only an application shipping KTX2 textures carries and loads.
// It runs in workers of its own (cleo/graphics/ktx2/basisWorkerPool.ts), started by the first texture that needs it.

import { TextureManager } from 'cleo';
import { createBasisWorkerPool } from 'cleo/graphics/ktx2/basisWorkerPool';
import { createLazyTranscoder } from 'cleo/graphics/ktx2/transcoder';
import basisJsUrl from 'cleo/graphics/ktx2/basis/basis_transcoder.js?url';
import basisWasmUrl from 'cleo/graphics/ktx2/basis/basis_transcoder.wasm?url';

/** Let the texture manager turn KTX2 textures into the GPU's block formats. */
export function installKtx2Transcoder(): void {
  if (TextureManager.Instance.transcoder) return;
  TextureManager.Instance.setTranscoder(createLazyTranscoder(() => createBasisWorkerPool({ jsUrl: basisJsUrl, wasmUrl: basisWasmUrl })));
}
