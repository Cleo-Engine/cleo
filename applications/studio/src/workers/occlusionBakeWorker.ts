// A GI Volume bake worker (workers/occlusionBakeClient.ts runs several): given the scene's BVH (and its material
// palette) once, it bakes the receivers it is sent -- occlusion maps, or lighting maps' rays -- and posts each back
// as it finishes.
import { runOcclusionJob, tracerFor, transferablesOf, type OcclusionJob, type OcclusionJobSettings } from './occlusionBakeJobs'
import type { BakeTracer, BakeBvhData } from 'cleo/graphics/bake/bakeBvh'

let tracer: BakeTracer | null = null
let settings: OcclusionJobSettings = { samples: 128, distance: 1.5 }
let palette: Float32Array = new Float32Array(0)

type Message =
  | { kind: 'init'; bvh: BakeBvhData; settings: OcclusionJobSettings; palette?: Float32Array }
  | { kind: 'bake'; job: OcclusionJob }

self.onmessage = (event: MessageEvent<Message>) => {
  const message = event.data
  try {
    if (message.kind === 'init') {
      tracer = tracerFor(message.bvh)
      settings = message.settings
      palette = message.palette ?? new Float32Array(0)
      return
    }
    if (!tracer) throw new Error('the bake worker was not given its scene')
    const result = runOcclusionJob(tracer, message.job, settings, palette)
    ;(self as any).postMessage({ id: message.job.id, result }, transferablesOf(result))
  } catch (e) {
    ;(self as any).postMessage({ id: (message as any).job?.id ?? -1, error: e instanceof Error ? e.message : String(e) })
  }
}
