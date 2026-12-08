// Bake a GI Volume's occlusion maps (engine graphics/bake/): ambient occlusion per texel for the static PBR models
// in its box, in their lightmap uvs, against every static triangle round them. What it does, in order:
//
//   1. Pick the receivers (static, opaque PBR models whose bounds meet the box) and the occluders (static models,
//      the landscape's chunks included, within the box grown by the occlusion distance).
//   2. Give each receiver's mesh a lightmap uv set: its own when it has a clean one (in [0, 1], no overlap), else
//      xatlas' (features/gi/xatlasClient.ts). An unwrap re-indexes the mesh; it is applied to the live model and
//      carried in the bake (keyed by the mesh's content), so a model asset is never rewritten.
//   3. Size each receiver's map from its area (Texel density), pack the maps into 1024-texel pages, and trace them
//      on a pool of workers (workers/occlusionBakeClient.ts).
//   4. Save the `.cgao` in the bake store (utils/giBakeStore.ts) under a new id on the volume; the renderer picks
//      it up (render/gi/occlusionMaps.ts) and a publish ships it.

import {
  AnimatedModel, Logger, Model, isEditorOnlyNode, LodGroupNode, newGiBakeId,
  buildBakeBvh, packAtlas, receiverResolution, surfaceAreas, lightmapOverlap, encodeOcclusionBake,
  occlusionSignature, geometryKey, applyLightmapUnwrap, giMoves,
  type GIVolumeNode, type ModelNode, type Scene, type Geometry, type OcclusionEntry, type OcclusionUnwrap,
} from 'cleo'
import { saveGiBake } from '../../utils/giBakeStore'
import { unwrapLightmap, unwrapResolution, UNWRAP_MAX_VERTICES } from '../../utils/lightmapUnwrap'
import { xatlasApi } from './xatlasClient'
import { runOcclusionBake, type OcclusionBakeRun } from '../../workers/occlusionBakeClient'
import type { OcclusionJob } from '../../workers/occlusionBakeJobs'

/** Atlas page size: the maps of a bake share pages this big (render/gi/occlusionMaps.ts reads them as layers). */
export const OCCLUSION_PAGE = 1024
/** A file's own lightmap uvs are used when less than this share of their texels overlap. */
const OWN_UV_OVERLAP = 0.01

export interface OcclusionBakeReport {
  receivers: number
  occluders: number
  triangles: number
  pages: number
  /** Meshes given lightmap uvs by xatlas. */
  unwrapped: number
  /** Receivers left out, and why. */
  skipped: string[]
  bytes: number
  seconds: number
}

export interface OcclusionBakeHandle {
  result: Promise<OcclusionBakeReport | null>
  cancel: () => void
}

/** Whether `node` is static scenery a bake sees (the GI capture's own rule: render/gi/giSystem.ts `inCapture`). */
function isStaticScenery(node: ModelNode): boolean {
  if (!node.authoredVisible || node.shadowOnly || isEditorOnlyNode(node)) return false
  if (node.name.startsWith('__editor__') || node.name.startsWith('__debug__')) return false
  if (node.model instanceof AnimatedModel) return false
  if (node.model.material.config.transparent) return false
  if (node.model.material.config.probeable === false) return false
  return !giMoves(node)
}

/** Whether `node` can wear a map: the static G-buffer draws it (opaque PBR). */
function canReceive(node: ModelNode): boolean {
  return node.model instanceof Model && node.model.materials.every(m => m.type === 'pbr' && !m.config.transparent)
}

/** The LOD group `node` is a level of, and which level, or (-1, 0). */
function lodOf(node: ModelNode, groups: Map<LodGroupNode, number>): { group: number; level: number } {
  let child: any = node
  for (let p: any = node.parent; p; child = p, p = p.parent) {
    if (p instanceof LodGroupNode) {
      let id = groups.get(p)
      if (id === undefined) { id = groups.size; groups.set(p, id) }
      return { group: id, level: Math.max(0, p.children.indexOf(child)) }
    }
  }
  return { group: -1, level: 0 }
}

const overlaps = (a: { min: ArrayLike<number>; max: ArrayLike<number> }, min: number[], max: number[]) =>
  a.min[0] <= max[0] && a.max[0] >= min[0] && a.min[1] <= max[1] && a.max[1] >= min[1] && a.min[2] <= max[2] && a.max[2] >= min[2]

/** `positions` (object space) through the world matrix `m` (column-major). */
function toWorld(positions: Float32Array, m: ArrayLike<number>): Float32Array {
  const out = new Float32Array(positions.length)
  for (let i = 0; i < positions.length; i += 3) {
    const x = positions[i], y = positions[i + 1], z = positions[i + 2]
    out[i] = m[0] * x + m[4] * y + m[8] * z + m[12]
    out[i + 1] = m[1] * x + m[5] * y + m[9] * z + m[13]
    out[i + 2] = m[2] * x + m[6] * y + m[10] * z + m[14]
  }
  return out
}

/** `normals` through the inverse transpose of `m`'s upper 3x3 (unnormalized: the raster normalizes). */
function normalsToWorld(normals: Float32Array, m: ArrayLike<number>): Float32Array {
  const a = m[0], b = m[1], c = m[2], d = m[4], e = m[5], f = m[6], g = m[8], h = m[9], k = m[10]
  // Cofactor matrix = inverse transpose times the determinant (its sign kept, so mirrored nodes stay right).
  const c00 = e * k - f * h, c01 = -(d * k - f * g), c02 = d * h - e * g
  const c10 = -(b * k - c * h), c11 = a * k - c * g, c12 = -(a * h - b * g)
  const c20 = b * f - c * e, c21 = -(a * f - c * d), c22 = a * e - b * d
  const det = a * c00 + b * c01 + c * c02
  const s = det < 0 ? -1 : 1
  const out = new Float32Array(normals.length)
  for (let i = 0; i < normals.length; i += 3) {
    const x = normals[i], y = normals[i + 1], z = normals[i + 2]
    out[i] = s * (c00 * x + c10 * y + c20 * z)
    out[i + 1] = s * (c01 * x + c11 * y + c21 * z)
    out[i + 2] = s * (c02 * x + c12 * y + c22 * z)
  }
  return out
}

/**
 * Bake `volume`'s occlusion maps over `scene`. `onStep(detail, progress)` says what it is on. The result is null
 * when cancelled; it rejects when nothing could be baked (the reason in the error).
 */
export function bakeVolumeOcclusion(volume: GIVolumeNode, scene: Scene,
                                    onStep: (detail: string, progress?: number) => void): OcclusionBakeHandle {
  let cancelled = false
  let run: OcclusionBakeRun | null = null
  const result = (async (): Promise<OcclusionBakeReport | null> => {
    const started = performance.now()
    const settings = volume.occlusion
    const box = volume.getBoundingBox()
    const bmin = [box.min[0], box.min[1], box.min[2]], bmax = [box.max[0], box.max[1], box.max[2]]
    const reach = settings.distance
    const rmin = bmin.map(v => v - reach), rmax = bmax.map(v => v + reach)

    // 1. Who receives, who occludes.
    onStep('Finding the static models')
    const groups = new Map<LodGroupNode, number>()
    const receivers: ModelNode[] = []
    const occluders: ModelNode[] = []
    const skipped: string[] = []
    for (const node of scene.models) {
      if (!isStaticScenery(node)) continue
      const bounds = node.getBoundingBox()
      if (overlaps(bounds, rmin, rmax)) occluders.push(node)
      if (overlaps(bounds, bmin, bmax) && canReceive(node)) receivers.push(node)
    }
    if (!receivers.length) throw new Error('no static PBR model is inside the volume')

    // 2. Lightmap uvs.
    const unwraps: OcclusionUnwrap[] = []
    const unwrapOf = new Map<Geometry, number>()           // original geometry -> its unwrap
    const convertedFrom = new Map<Geometry, Geometry>()    // original -> re-indexed, applied to every model sharing it
    const ownChecked = new Map<Geometry, boolean>()
    const keep: { node: ModelNode; unwrap?: number }[] = []
    let unwrapped = 0
    for (let i = 0; i < receivers.length; i++) {
      if (cancelled) return null
      const node = receivers[i]
      const model = node.model as Model
      let g = model.geometry
      // Another model sharing this mesh was unwrapped already.
      const already = convertedFrom.get(g)
      if (already) { model.setGeometry(already); keep.push({ node, unwrap: unwrapOf.get(g) }); continue }
      if (g.hasLightmapUVs) {
        let fine = ownChecked.get(g)
        if (fine === undefined) {
          const { overlap, outside } = lightmapOverlap(g.lightmapUVs, g.indices, 256)
          fine = !outside && overlap < OWN_UV_OVERLAP
          ownChecked.set(g, fine)
        }
        if (fine) { keep.push({ node }); continue }
      }
      if (g.vertexCount > UNWRAP_MAX_VERTICES) { skipped.push(`${node.name}: too many vertices to unwrap (${g.vertexCount})`); continue }
      onStep(`Making lightmap uvs (${i + 1} of ${receivers.length})`, i / receivers.length)
      const world = surfaceAreas(toWorld(g.positions, node.worldTransform), g.uvs.length ? g.uvs : new Float32Array(g.vertexCount * 2), g.indices).world
      let unwrap
      try {
        unwrap = await unwrapLightmap(await xatlasApi(), g.positions, g.indices,
          { resolution: unwrapResolution(world, settings.density), padding: 2 })
      } catch (e) {
        throw new Error(`lightmap uvs could not be made: ${(e as Error)?.message ?? e}`)
      }
      if (!unwrap) { skipped.push(`${node.name}: xatlas could not unwrap it`); continue }
      const original = g
      const index = unwraps.length
      unwraps.push({ key: geometryKey(original.positions, original.indices), ...unwrap })
      g = applyLightmapUnwrap(original, unwrap)
      convertedFrom.set(original, g)
      unwrapOf.set(original, index)
      model.setGeometry(g)
      unwrapped++
      keep.push({ node, unwrap: index })
    }
    if (!keep.length) throw new Error(`no receiver could be given lightmap uvs (${skipped.join('; ')})`)

    // 3. The scene's triangles, in world space, with their LOD group and level.
    onStep('Gathering the scene')
    let triangles = 0
    for (const node of occluders) triangles += Math.floor(node.model.geometry.indices.length / 3)
    const positions = new Float32Array(triangles * 9)
    const groupOf = new Int32Array(triangles), levelOf = new Int32Array(triangles)
    let t = 0
    for (const node of occluders) {
      const g = node.model.geometry
      const world = toWorld(g.positions, node.worldTransform)
      const { group, level } = lodOf(node, groups)
      const I = g.indices
      for (let k = 0; k + 2 < I.length; k += 3, t++) {
        for (let c = 0; c < 3; c++) {
          const v = I[k + c] * 3
          positions[t * 9 + c * 3] = world[v]; positions[t * 9 + c * 3 + 1] = world[v + 1]; positions[t * 9 + c * 3 + 2] = world[v + 2]
        }
        groupOf[t] = group; levelOf[t] = level
      }
    }
    await new Promise(r => setTimeout(r, 0))
    if (cancelled) return null
    onStep(`Building the BVH over ${triangles.toLocaleString()} triangles`)
    await new Promise(r => setTimeout(r, 0))
    const bvh = buildBakeBvh({ positions, groups: groupOf, levels: levelOf })

    // 4. The receivers' jobs and their places in the atlas.
    const jobs: OcclusionJob[] = []
    const sizes: number[] = []
    for (let i = 0; i < keep.length; i++) {
      const node = keep[i].node, g = node.model.geometry
      const world = toWorld(g.positions, node.worldTransform)
      const areas = surfaceAreas(world, g.lightmapUVs, g.indices)
      const size = Math.min(OCCLUSION_PAGE - 8, receiverResolution(areas.world, areas.uv, settings.density))
      sizes.push(size)
      jobs.push({ id: i, positions: world, normals: normalsToWorld(g.normals, node.worldTransform), lightmapUVs: g.lightmapUVs,
                  indices: g.indices, size, owner: lodOf(node, groups) })
    }
    const { placements, pages } = packAtlas(sizes.map(s => ({ width: s, height: s })), OCCLUSION_PAGE, 2)

    onStep(`Tracing ${keep.length} models`, 0)
    run = runOcclusionBake(bvh, jobs, { samples: settings.samples, distance: settings.distance },
      (done, total) => onStep(`Tracing ${done} of ${total} models`, done / total))
    const maps = await run.result
    if (!maps || cancelled) return null

    // 5. Pages and entries, saved as the volume's new bake.
    onStep('Saving the bake')
    const pageBytes = OCCLUSION_PAGE * OCCLUSION_PAGE
    const data = new Uint8Array(pages * pageBytes).fill(255)
    const entries: OcclusionEntry[] = []
    for (let i = 0; i < keep.length; i++) {
      const map = maps.get(i)
      if (!map) continue
      const { page, x, y } = placements[i]
      const size = sizes[i]
      for (let row = 0; row < size; row++)
        data.set(map.subarray(row * size, (row + 1) * size), page * pageBytes + (y + row) * OCCLUSION_PAGE + x)
      const node = keep[i].node, g = node.model.geometry
      entries.push({
        node: node.id, signature: occlusionSignature(node.worldTransform, g.vertexCount, g.indices.length, g.lightmapUVs),
        page, x, y, w: size, h: size, ...(keep[i].unwrap !== undefined ? { unwrap: keep[i].unwrap } : {}),
      })
    }
    const bytes = await encodeOcclusionBake({ pageSize: OCCLUSION_PAGE, pages, distance: settings.distance, samples: settings.samples,
                                              entries, data, unwraps })
    const id = newGiBakeId()
    await saveGiBake(id, bytes, settings.bakeId)
    settings.bakeId = id
    return {
      receivers: entries.length, occluders: occluders.length, triangles, pages, unwrapped, skipped,
      bytes: bytes.byteLength, seconds: (performance.now() - started) / 1000,
    }
  })()
  result.catch(e => Logger.warn(`Occlusion bake of ${volume.name} failed: ${(e as Error)?.message ?? e}`, 'Studio'))
  return { result, cancel: () => { cancelled = true; run?.cancel() } }
}
