// Speech to mouth shapes in Studio: lip-sync-engine (MIT; a WebAssembly build of an MIT lip sync tool, with
// PocketSphinx's speech recognition and English models), run in a worker of its own so a bake never blocks Studio.
// Loaded the first time a line is baked, never before: its speech models are about 40 MB. Its files are served by
// Studio itself (they are assets beside this module), never fetched from the network, so a bake works offline.
// Only Studio bakes: an application ships the baked shapes, not this.

import { WorkerPool, float32ToInt16 } from 'lip-sync-engine'
import wasmPath from 'lip-sync-engine/dist/wasm/lip-sync-engine.wasm?url'
import dataPath from 'lip-sync-engine/dist/wasm/lip-sync-engine.data?url'
import jsPath from 'lip-sync-engine/dist/wasm/lip-sync-engine.js?url'
import workerScriptUrl from 'lip-sync-engine/dist/worker.js?url'

let pool: Promise<WorkerPool> | null = null

const absolute = (url: string) => new URL(url, location.href).href

/** The worker, started once (its speech decoder built as it starts). Rejects when it cannot start. */
function engine(): Promise<WorkerPool> {
  pool ??= (async () => {
    const p = WorkerPool.getInstance(1, absolute(workerScriptUrl))
    await p.init({
      wasmPath: absolute(wasmPath), dataPath: absolute(dataPath), jsPath: absolute(jsPath),
      workerScriptUrl: absolute(workerScriptUrl), prewarm: 'first',
    })
    return p
  })()
  pool.catch(() => { pool = null })
  return pool
}

/** A timed mouth shape: A-H, or X at rest. */
export interface SpeechCue { start: number; end: number; value: string }

/**
 * The mouth shapes `samples` (mono, `sampleRate` Hz, 16 kHz or more) say, timed in seconds from their start. `words`,
 * the line as written, guides the recognizer.
 */
export async function analyzeSpeech(samples: Float32Array, sampleRate: number, words: string): Promise<SpeechCue[]> {
  const p = await engine()
  const result = await p.analyze(float32ToInt16(samples), { sampleRate, ...(words.trim() ? { dialogText: words.trim() } : {}) })
  return result.mouthCues
}
