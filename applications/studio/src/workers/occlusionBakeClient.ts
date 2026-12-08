// Bake many receivers' occlusion maps on a pool of workers (workers/occlusionBakeWorker.ts), each given the scene's
// BVH once and receivers one at a time, biggest first. Without workers, the same jobs run on this thread, a
// receiver per slice. `cancel()` stops everything; the result is then null.

import type { BakeBvhData } from 'cleo/graphics/bake/bakeBvh'
import { runOcclusionJob, tracerFor, type OcclusionJob, type OcclusionJobSettings } from './occlusionBakeJobs'

export interface OcclusionBakeRun {
  result: Promise<Map<number, Uint8Array> | null>
  cancel: () => void
}

/** `onProgress(done, total)` counts receivers. */
export function runOcclusionBake(bvh: BakeBvhData, jobs: OcclusionJob[], settings: OcclusionJobSettings,
                                 onProgress: (done: number, total: number) => void): OcclusionBakeRun {
  const order = [...jobs].sort((a, b) => b.size * b.size - a.size * a.size)
  const cores = typeof navigator !== 'undefined' ? navigator.hardwareConcurrency || 4 : 4
  const count = Math.max(1, Math.min(8, cores - 1, order.length))
  const workers: Worker[] = []
  try {
    for (let i = 0; i < count; i++)
      workers.push(new Worker(new URL('./occlusionBakeWorker.ts', import.meta.url), { type: 'module' }))
  } catch {
    for (const w of workers) w.terminate()
    return runHere(bvh, order, settings, onProgress)
  }

  const maps = new Map<number, Uint8Array>()
  let next = 0, done = 0, cancelled = false
  let settle: (m: Map<number, Uint8Array> | null) => void = () => {}
  let fail: (e: Error) => void = () => {}
  const result = new Promise<Map<number, Uint8Array> | null>((resolve, reject) => { settle = resolve; fail = reject })
  const stop = () => { for (const w of workers) w.terminate() }
  const feed = (w: Worker) => {
    if (next >= order.length) return
    const job = order[next++]
    // Copies, not transfers: the caller keeps its meshes.
    w.postMessage({ kind: 'bake', job })
  }
  for (const w of workers) {
    w.onmessage = (event: MessageEvent<{ id: number; map?: Uint8Array; error?: string }>) => {
      if (cancelled) return
      const { id, map, error } = event.data
      if (error) { cancelled = true; stop(); fail(new Error(error)); return }
      maps.set(id, map!)
      done++
      onProgress(done, order.length)
      if (done === order.length) { stop(); settle(maps); return }
      feed(w)
    }
    w.onerror = (e) => { if (cancelled) return; cancelled = true; stop(); fail(new Error(e.message || 'a bake worker failed')) }
    w.postMessage({ kind: 'init', bvh, settings })
    feed(w)
  }
  if (order.length === 0) { stop(); settle(maps) }
  return { result, cancel: () => { if (!cancelled) { cancelled = true; stop(); settle(null) } } }
}

/** The same bake on this thread, a receiver per slice, so Studio keeps drawing. */
function runHere(bvh: BakeBvhData, jobs: OcclusionJob[], settings: OcclusionJobSettings,
                 onProgress: (done: number, total: number) => void): OcclusionBakeRun {
  let cancelled = false
  const result = (async () => {
    const tracer = tracerFor(bvh)
    const maps = new Map<number, Uint8Array>()
    for (const job of jobs) {
      if (cancelled) return null
      maps.set(job.id, runOcclusionJob(tracer, job, settings))
      onProgress(maps.size, jobs.length)
      await new Promise(r => setTimeout(r, 0))
    }
    return maps
  })()
  return { result, cancel: () => { cancelled = true } }
}
