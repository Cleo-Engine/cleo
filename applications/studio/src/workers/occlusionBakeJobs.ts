// The per-receiver half of a baked occlusion map (engine graphics/bake/): rasterize the receiver in its lightmap
// uvs, trace its texels against the scene's BVH, and hand back the map. No DOM and no `cleo` barrel import, so it
// runs in workers/occlusionBakeWorker.ts and, without a worker, on this thread.

import { BakeTracer, type BakeBvhData, type RayOwner } from 'cleo/graphics/bake/bakeBvh'
import { rasterizeUv } from 'cleo/graphics/bake/uvRaster'
import { bakeOcclusion } from 'cleo/graphics/bake/occlusionBake'

/** One receiver to bake: its mesh in world space, its map's size, its LOD group and level. */
export interface OcclusionJob {
  id: number
  positions: Float32Array
  normals: Float32Array
  lightmapUVs: Float32Array
  indices: Uint32Array
  size: number
  owner: RayOwner
}

export interface OcclusionJobSettings {
  samples: number
  distance: number
}

/** Bake `job` against `tracer`: its map, `size` x `size` bytes. */
export function runOcclusionJob(tracer: BakeTracer, job: OcclusionJob, settings: OcclusionJobSettings): Uint8Array {
  const raster = rasterizeUv(job, job.size, job.size)
  return bakeOcclusion(tracer, raster, job.owner, settings, job.id).data
}

export function tracerFor(bvh: BakeBvhData): BakeTracer {
  return new BakeTracer(bvh)
}
