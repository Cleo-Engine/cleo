// Bake many receivers' maps on a pool of workers (workers/occlusionBakeWorker.ts), each given the scene's BVH once
// and receivers one at a time, biggest first: occlusion maps (runOcclusionBake) or lighting maps' rays
// (runLightmapGather). Without workers, the same jobs run on this thread, a receiver per slice. `cancel()` stops
// everything; the result is then null.

import type { BakeBvhData } from 'cleo/graphics/bake/bakeBvh'
import type { LightmapHits } from 'cleo/graphics/bake/lightmapGather'
import type { PhotonBatch, PhotonLight, EmitterPhotons } from 'cleo/graphics/bake/lightmapPhotons'
import { runOcclusionJob, tracerFor, type OcclusionJob, type OcclusionJobResult, type OcclusionJobSettings } from './occlusionBakeJobs'

export interface BakeRun<T> {
  result: Promise<Map<number, T> | null>
  cancel: () => void
}

export type OcclusionBakeRun = BakeRun<Uint8Array>

/** `onProgress(done, total)` counts receivers. */
export function runOcclusionBake(bvh: BakeBvhData, jobs: OcclusionJob[], settings: OcclusionJobSettings,
                                 onProgress: (done: number, total: number) => void): OcclusionBakeRun {
  return runPool(bvh, jobs.map(j => ({ ...j, kind: 'occlusion' as const })), settings, new Float32Array(0), onProgress) as OcclusionBakeRun
}

/** Cast `jobs`' lighting texels' rays (each job's `size` its lighting map's), with `palette` the materials they meet. */
export function runLightmapGather(bvh: BakeBvhData, jobs: OcclusionJob[], settings: OcclusionJobSettings, palette: Float32Array,
                                  onProgress: (done: number, total: number) => void): BakeRun<LightmapHits> {
  return runPool(bvh, jobs.map(j => ({ ...j, kind: 'gather' as const })), settings, palette, onProgress) as BakeRun<LightmapHits>
}

/** Shoot `count` photons from each of `lights` (one job a lamp), with `palette` the materials they strike. */
export function runPhotons(bvh: BakeBvhData, lights: PhotonLight[], count: number, settings: OcclusionJobSettings, palette: Float32Array,
                           onProgress: (done: number, total: number) => void): BakeRun<PhotonBatch> {
  const empty = { positions: new Float32Array(0), normals: new Float32Array(0), lightmapUVs: new Float32Array(0), indices: new Uint32Array(0) }
  const jobs: OcclusionJob[] = lights.map((light, id) => ({ id, ...empty, size: 0, owner: { group: -1, level: 0 }, kind: 'photons' as const,
                                                           photons: { light, count } }))
  return runPool(bvh, jobs, settings, palette, onProgress) as BakeRun<PhotonBatch>
}

/** Shoot `count` photons from the glowing surfaces, in `chunks` jobs (each seeded apart). */
export function runEmitterPhotons(bvh: BakeBvhData, count: number, chunks: number, settings: OcclusionJobSettings, palette: Float32Array,
                                  onProgress: (done: number, total: number) => void): BakeRun<EmitterPhotons> {
  const empty = { positions: new Float32Array(0), normals: new Float32Array(0), lightmapUVs: new Float32Array(0), indices: new Uint32Array(0) }
  const per = Math.ceil(count / Math.max(1, chunks))
  const jobs: OcclusionJob[] = Array.from({ length: Math.max(1, chunks) }, (_, id) => ({ id, ...empty, size: 0, owner: { group: -1, level: 0 },
                                                                                       kind: 'emitters' as const, emitters: per }))
  return runPool(bvh, jobs, settings, palette, onProgress) as BakeRun<EmitterPhotons>
}

function runPool(bvh: BakeBvhData, jobs: OcclusionJob[], settings: OcclusionJobSettings, palette: Float32Array,
                 onProgress: (done: number, total: number) => void): BakeRun<OcclusionJobResult> {
  const order = [...jobs].sort((a, b) => b.size * b.size - a.size * a.size)
  const cores = typeof navigator !== 'undefined' ? navigator.hardwareConcurrency || 4 : 4
  const count = Math.max(1, Math.min(8, cores - 1, order.length))
  const workers: Worker[] = []
  try {
    for (let i = 0; i < count; i++)
      workers.push(new Worker(new URL('./occlusionBakeWorker.ts', import.meta.url), { type: 'module' }))
  } catch {
    for (const w of workers) w.terminate()
    return runHere(bvh, order, settings, palette, onProgress)
  }

  const results = new Map<number, OcclusionJobResult>()
  let next = 0, done = 0, cancelled = false
  let settle: (m: Map<number, OcclusionJobResult> | null) => void = () => {}
  let fail: (e: Error) => void = () => {}
  const result = new Promise<Map<number, OcclusionJobResult> | null>((resolve, reject) => { settle = resolve; fail = reject })
  const stop = () => { for (const w of workers) w.terminate() }
  const feed = (w: Worker) => {
    if (next >= order.length) return
    const job = order[next++]
    // Copies, not transfers: the caller keeps its meshes.
    w.postMessage({ kind: 'bake', job })
  }
  for (const w of workers) {
    w.onmessage = (event: MessageEvent<{ id: number; result?: OcclusionJobResult; error?: string }>) => {
      if (cancelled) return
      const { id, result: value, error } = event.data
      if (error) { cancelled = true; stop(); fail(new Error(error)); return }
      results.set(id, value!)
      done++
      onProgress(done, order.length)
      if (done === order.length) { stop(); settle(results); return }
      feed(w)
    }
    w.onerror = (e) => { if (cancelled) return; cancelled = true; stop(); fail(new Error(e.message || 'a bake worker failed')) }
    w.postMessage({ kind: 'init', bvh, settings, palette })
    feed(w)
  }
  if (order.length === 0) { stop(); settle(results) }
  return { result, cancel: () => { if (!cancelled) { cancelled = true; stop(); settle(null) } } }
}

/** The same bake on this thread, a receiver per slice, so Studio keeps drawing. */
function runHere(bvh: BakeBvhData, jobs: OcclusionJob[], settings: OcclusionJobSettings, palette: Float32Array,
                 onProgress: (done: number, total: number) => void): BakeRun<OcclusionJobResult> {
  let cancelled = false
  const result = (async () => {
    const tracer = tracerFor(bvh)
    const results = new Map<number, OcclusionJobResult>()
    for (const job of jobs) {
      if (cancelled) return null
      results.set(job.id, runOcclusionJob(tracer, job, settings, palette))
      onProgress(results.size, jobs.length)
      await new Promise(r => setTimeout(r, 0))
    }
    return results
  })()
  return { result, cancel: () => { cancelled = true } }
}
