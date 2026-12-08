// A baked occlusion map worker (workers/occlusionBakeClient.ts runs several): given the scene's BVH once, it bakes
// the receivers it is sent and posts each map back as it finishes.
import { runOcclusionJob, tracerFor, type OcclusionJob, type OcclusionJobSettings } from './occlusionBakeJobs'
import type { BakeTracer, BakeBvhData } from 'cleo/graphics/bake/bakeBvh'

let tracer: BakeTracer | null = null
let settings: OcclusionJobSettings = { samples: 128, distance: 1.5 }

type Message =
  | { kind: 'init'; bvh: BakeBvhData; settings: OcclusionJobSettings }
  | { kind: 'bake'; job: OcclusionJob }

self.onmessage = (event: MessageEvent<Message>) => {
  const message = event.data
  try {
    if (message.kind === 'init') {
      tracer = tracerFor(message.bvh)
      settings = message.settings
      return
    }
    if (!tracer) throw new Error('the bake worker was not given its scene')
    const map = runOcclusionJob(tracer, message.job, settings)
    ;(self as any).postMessage({ id: message.job.id, map }, [map.buffer])
  } catch (e) {
    ;(self as any).postMessage({ id: (message as any).job?.id ?? -1, error: e instanceof Error ? e.message : String(e) })
  }
}
