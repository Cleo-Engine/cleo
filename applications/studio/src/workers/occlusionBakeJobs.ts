// The per-receiver halves of a GI Volume's baked maps (engine graphics/bake/): rasterize the receiver in its lightmap
// uvs, then either trace its texels' occlusion against the scene's BVH and hand back the map, or cast its lighting
// texels' rays and hand back what they met (bake/lightmapGather.ts; the GPU lights them). No DOM and no `cleo` barrel
// import, so it runs in workers/occlusionBakeWorker.ts and, without a worker, on this thread.

import { BakeTracer, type BakeBvhData, type RayOwner } from 'cleo/graphics/bake/bakeBvh'
import { rasterizeUv } from 'cleo/graphics/bake/uvRaster'
import { bakeOcclusion } from 'cleo/graphics/bake/occlusionBake'
import { gatherLightmapHits, type LightmapHits } from 'cleo/graphics/bake/lightmapGather'
import { tracePhotons, traceEmitterPhotons, type PhotonBatch, type PhotonLight, type EmitterPhotons } from 'cleo/graphics/bake/lightmapPhotons'

/** One receiver to bake: its mesh in world space, its map's size, its LOD group and level. */
export interface OcclusionJob {
  id: number
  positions: Float32Array
  normals: Float32Array
  lightmapUVs: Float32Array
  indices: Uint32Array
  size: number
  owner: RayOwner
  /** 'gather': cast the lighting map's rays (`size` is then the lighting map's) instead of baking occlusion;
   *  'photons': shoot `photons.count` photons from `photons.light` (the mesh fields are then empty). */
  kind?: 'occlusion' | 'gather' | 'photons' | 'emitters'
  photons?: { light: PhotonLight; count: number }
  /** 'emitters': this many photons from the glowing surfaces (`id` seeds them). */
  emitters?: number
}

export interface OcclusionJobSettings {
  samples: number
  distance: number
  /** A gather's rays a texel and how far they look (the volume's max ray distance). */
  rays?: number
  gatherDistance?: number
  /** A gather's hits glow (false: photons from the glowing surfaces carry their light). */
  emissive?: boolean
}

/** What a job hands back: an occlusion map (`size` x `size` bytes), a lighting map's rays, or a lamp's photons. */
export type OcclusionJobResult = Uint8Array | LightmapHits | PhotonBatch | EmitterPhotons

/** Bake `job` against `tracer`. `palette` is the bake's materials, for a gather's hits. */
export function runOcclusionJob(tracer: BakeTracer, job: OcclusionJob, settings: OcclusionJobSettings,
                                palette: Float32Array = new Float32Array(0)): OcclusionJobResult {
  if (job.kind === 'photons' && job.photons)
    return tracePhotons(tracer, job.photons.light, job.photons.count, palette, settings.gatherDistance ?? 50, job.id)
  if (job.kind === 'emitters')
    return traceEmitterPhotons(tracer, palette, job.emitters ?? 0, settings.gatherDistance ?? 50, job.id + 1)
  const raster = rasterizeUv(job, job.size, job.size)
  if (job.kind === 'gather') {
    return gatherLightmapHits(tracer, tracer.bvh, raster, job.owner, palette,
      { rays: settings.rays ?? 64, distance: settings.gatherDistance ?? 50, emissive: settings.emissive }, job.id)
  }
  return bakeOcclusion(tracer, raster, job.owner, settings, job.id).data
}

/** The buffers of a result, to transfer it. */
export function transferablesOf(result: OcclusionJobResult): ArrayBuffer[] {
  if (result instanceof Uint8Array) return [result.buffer as ArrayBuffer]
  if ('area' in result)
    return [result.position, result.a, result.b, result.c, result.area, result.landing].map(a => a.buffer as ArrayBuffer)
  if ('power' in result) return [result.landing.buffer as ArrayBuffer, result.power.buffer as ArrayBuffer]
  return [result.texels, result.normals, result.positions, result.inside, result.position, result.a, result.b, result.c].map(a => a.buffer as ArrayBuffer)
}

export function tracerFor(bvh: BakeBvhData): BakeTracer {
  return new BakeTracer(bvh)
}
