// Bake a GI Volume's maps (engine graphics/bake/): ambient occlusion per texel for the static PBR models in its box,
// in their lightmap uvs, against every static triangle round them -- and, opted into, their INDIRECT LIGHT. In order:
//
//   1. Pick the receivers (static, opaque PBR models whose bounds meet the box) and the occluders (static models,
//      the landscape's chunks included, within the box grown by the occlusion distance).
//   2. Give each receiver's mesh a lightmap uv set: its own when it has a clean one (in [0, 1], no overlap), else
//      xatlas' (features/gi/xatlasClient.ts). An unwrap re-indexes the mesh; it is applied to the live model and
//      carried in the bake (keyed by the mesh's content), so a model asset is never rewritten.
//   3. Size each receiver's map from its area (Texel density), pack the maps into 1024-texel pages, and trace them
//      on a pool of workers (workers/occlusionBakeClient.ts).
//   4. With indirect lighting on: each lighting receiver's map (a quarter of its occlusion map's side) casts rays on
//      the workers (bake/lightmapGather.ts), the GPU lights what they met as the volume's probes light their own
//      (GiSystem.gatherLightmap), and the texels' light is finished and packed into 256-texel pages. The occlusion
//      of the previous bake is kept when nothing it covers changed.
//   5. Save the `.cgao` in the bake store (utils/giBakeStore.ts) under a new id on the volume; the renderer picks
//      it up (render/gi/occlusionMaps.ts) and a publish ships it.

import {
  AnimatedModel, Logger, Model, isEditorOnlyNode, LodGroupNode, newGiBakeId, GiBakeRegistry, MathUtils,
  buildBakeBvh, packAtlas, receiverResolution, surfaceAreas, lightmapOverlap, encodeOcclusionBake, decodeOcclusionBake,
  occlusionSignature, geometryKey, applyLightmapUnwrap, appliedLightmapUnwrap, giMoves, hasLightingExtras,
  finishLightmap, gatherRays, LIGHTING_RATIO, photonIrradiance,
  type GIVolumeNode, type ModelNode, type Scene, type Geometry, type OcclusionEntry, type OcclusionUnwrap,
  type OcclusionBake, type OcclusionLighting, type LightmapHits, type LightmapGatherInput, type BakedLightInputs, type Material,
  type PhotonBatch, type PhotonLight, type EmitterPhotons,
} from 'cleo'
import { saveGiBake } from '../../utils/giBakeStore'
import { unwrapLightmap, unwrapResolution, UNWRAP_MAX_VERTICES } from '../../utils/lightmapUnwrap'
import { xatlasApi } from './xatlasClient'
import { BakePalette } from './bakePalette'
import { runOcclusionBake, runLightmapGather, runPhotons, runEmitterPhotons, type BakeRun } from '../../workers/occlusionBakeClient'
import type { OcclusionJob } from '../../workers/occlusionBakeJobs'

/** Atlas page size: the maps of a bake share pages this big (render/gi/occlusionMaps.ts reads them as layers). */
export const OCCLUSION_PAGE = 1024
/** The lighting maps' pages: the occlusion page over LIGHTING_RATIO, so both share one uv scale. */
export const LIGHTING_PAGE = OCCLUSION_PAGE / LIGHTING_RATIO
/** A lighting map smaller than this a side is not worth baking: the probes light the model. */
const MIN_LIGHTING_SIZE = 4
/** Photons shot from each lamp, and from all the glowing surfaces together (bake/lightmapPhotons.ts). */
const PHOTONS_PER_LAMP = 65536
const EMITTER_PHOTONS = 1 << 20
/** A texel takes the photons within this many of its texel sizes, within these bounds (metres). */
const PHOTON_RADIUS_TEXELS = 2
const PHOTON_RADIUS_MIN = 0.25
const PHOTON_RADIUS_MAX = 1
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
  /** Receivers given baked light (0 without indirect lighting). */
  lit: number
  /** The previous bake's occlusion was kept (nothing it covers changed). */
  keptOcclusion: boolean
}

/** What a bake needs of the renderer's GI (Renderer.gi): the light now, and the GPU half of the lighting gather. */
export interface BakeGi {
  enabled: boolean
  lightInputs(scene: Scene): { sunDir: ArrayLike<number> | null; sunIntensity: number; skyL0: number; lightSignature: number }
  gatherLightmap(node: GIVolumeNode, input: LightmapGatherInput, options?: { punctualLights?: boolean }): Promise<Float32Array | null>
  cancelLightmapGathers(node: GIVolumeNode): void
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

/** Whether a material can wear baked light: it glows nothing (the light rides in the emissive channel) and its
 *  lighting is the standard one (no lighting extras). */
function canTakeLight(m: Material): boolean {
  const p = m.properties
  const e = p.get('emissiveFactor') as ArrayLike<number> | undefined
  const intensity = Number(p.get('emissiveIntensity') ?? 1)
  const glows = !!p.get('hasEmissiveMap') || (!!e && intensity > 0 && (e[0] > 0 || e[1] > 0 || e[2] > 0))
  return !glows && !hasLightingExtras(m as any)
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
 * Bake `volume`'s maps over `scene`: occlusion, and with `volume.occlusion.indirect` its indirect light, lit through
 * `gi`. `onStep(detail, progress)` says what it is on. The result is null when cancelled; it rejects when nothing
 * could be baked (the reason in the error).
 */
export function bakeVolumeMaps(volume: GIVolumeNode, scene: Scene, gi: BakeGi,
                               onStep: (detail: string, progress?: number) => void): OcclusionBakeHandle {
  let cancelled = false
  let run: BakeRun<unknown> | null = null
  const result = (async (): Promise<OcclusionBakeReport | null> => {
    const started = performance.now()
    const settings = volume.occlusion
    const lighting = settings.indirect
    if (lighting && !gi.enabled) throw new Error('baking indirect lighting needs GI on (the volume lights the texels)')
    const box = volume.getBoundingBox()
    const bmin = [box.min[0], box.min[1], box.min[2]], bmax = [box.max[0], box.max[1], box.max[2]]
    // What the rays can reach: the occlusion distance, or with lighting as far as the volume's probes look.
    const reach = lighting ? Math.max(settings.distance, volume.maxRayDistance) : settings.distance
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

    // 2. Lightmap uvs. A mesh a previous bake unwrapped carries that unwrap again.
    const unwraps: OcclusionUnwrap[] = []
    const unwrapIndex = new Map<OcclusionUnwrap, number>()
    const recordUnwrap = (u: OcclusionUnwrap) => {
      let i = unwrapIndex.get(u)
      if (i === undefined) { i = unwraps.length; unwraps.push(u); unwrapIndex.set(u, i) }
      return i
    }
    const convertedFrom = new Map<Geometry, Geometry>()    // original -> re-indexed, applied to every model sharing it
    const ownChecked = new Map<Geometry, boolean>()
    const keep: { node: ModelNode; unwrap?: number }[] = []
    let unwrapped = 0
    // Charts two lighting texels apart when the light is baked too (its maps are LIGHTING_RATIO times coarser).
    const padding = lighting ? 2 * LIGHTING_RATIO : 2
    for (let i = 0; i < receivers.length; i++) {
      if (cancelled) return null
      const node = receivers[i]
      const model = node.model as Model
      let g = model.geometry
      // Another model sharing this mesh was unwrapped already.
      const already = convertedFrom.get(g)
      if (already) {
        model.setGeometry(already, model.shape)
        const u = appliedLightmapUnwrap(already)
        keep.push({ node, ...(u ? { unwrap: recordUnwrap(u) } : {}) })
        continue
      }
      if (g.hasLightmapUVs) {
        const previous = appliedLightmapUnwrap(g)
        if (previous) { keep.push({ node, unwrap: recordUnwrap(previous) }); continue }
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
          { resolution: unwrapResolution(world, settings.density), padding })
      } catch (e) {
        throw new Error(`lightmap uvs could not be made: ${(e as Error)?.message ?? e}`)
      }
      if (!unwrap) { skipped.push(`${node.name}: xatlas could not unwrap it`); continue }
      const original = g
      const keyed: OcclusionUnwrap = { key: geometryKey(original.positions, original.indices), ...unwrap }
      g = applyLightmapUnwrap(original, keyed)
      convertedFrom.set(original, g)
      model.setGeometry(g, model.shape)
      unwrapped++
      keep.push({ node, unwrap: recordUnwrap(keyed) })
    }
    if (!keep.length) throw new Error(`no receiver could be given lightmap uvs (${skipped.join('; ')})`)

    // 3. The scene's triangles, in world space, with their LOD group and level (and, for the light, material).
    onStep('Gathering the scene')
    const palette = new BakePalette()
    let triangles = 0
    for (const node of occluders) triangles += Math.floor(node.model.geometry.indices.length / 3)
    const positions = new Float32Array(triangles * 9)
    const groupOf = new Int32Array(triangles), levelOf = new Int32Array(triangles)
    const materialOf = lighting ? new Uint16Array(triangles) : undefined
    let t = 0
    for (const node of occluders) {
      const g = node.model.geometry
      const world = toWorld(g.positions, node.worldTransform)
      const { group, level } = lodOf(node, groups)
      const entries = lighting ? palette.entriesOf(node) : null
      const I = g.indices
      for (let k = 0; k + 2 < I.length; k += 3, t++) {
        for (let c = 0; c < 3; c++) {
          const v = I[k + c] * 3
          positions[t * 9 + c * 3] = world[v]; positions[t * 9 + c * 3 + 1] = world[v + 1]; positions[t * 9 + c * 3 + 2] = world[v + 2]
        }
        groupOf[t] = group; levelOf[t] = level
        if (materialOf && entries) materialOf[t] = entries[entries.length > 1 && node.model instanceof Model ? node.model.submeshOfTriangle(k / 3) : 0] ?? 0
      }
    }
    await new Promise(r => setTimeout(r, 0))
    if (cancelled) return null
    onStep(`Building the BVH over ${triangles.toLocaleString()} triangles`)
    await new Promise(r => setTimeout(r, 0))
    const bvh = buildBakeBvh({ positions, groups: groupOf, levels: levelOf, ...(materialOf ? { materials: materialOf } : {}) })

    // 4. The receivers' jobs and their places in the atlas.
    const jobs: OcclusionJob[] = []
    const sizes: number[] = []
    const signatures: string[] = []
    for (let i = 0; i < keep.length; i++) {
      const node = keep[i].node, g = node.model.geometry
      const world = toWorld(g.positions, node.worldTransform)
      const areas = surfaceAreas(world, g.lightmapUVs, g.indices)
      const size = Math.min(OCCLUSION_PAGE - 8, receiverResolution(areas.world, areas.uv, settings.density))
      sizes.push(size)
      signatures.push(occlusionSignature(node.worldTransform, g.vertexCount, g.indices.length, g.lightmapUVs))
      jobs.push({ id: i, positions: world, normals: normalsToWorld(g.normals, node.worldTransform), lightmapUVs: g.lightmapUVs,
                  indices: g.indices, size, owner: lodOf(node, groups) })
    }

    // The previous bake's occlusion, kept when every occluder and receiver is where and what it was, at the same size.
    const sceneKey = occluderKey(occluders, settings.distance)
    const previous = await previousBake(settings.bakeId)
    const reuse = previous && previous.pageSize === OCCLUSION_PAGE && previous.distance === settings.distance
      && previous.samples === settings.samples && previous.sceneKey === sceneKey
      && keep.every((k, i) => {
        const e = previous.entries.find(x => x.node === k.node.id)
        return !!e && e.signature === signatures[i] && e.w === sizes[i]
      })
    let pages: number
    let data: Uint8Array
    const placements: { page: number; x: number; y: number }[] = []
    if (reuse && previous) {
      onStep('Keeping the occlusion (nothing it covers changed)')
      pages = previous.pages
      data = previous.data.slice()
      for (const k of keep) { const e = previous.entries.find(x => x.node === k.node.id)!; placements.push({ page: e.page, x: e.x, y: e.y }) }
    } else {
      const packed = packAtlas(sizes.map(s => ({ width: s, height: s })), OCCLUSION_PAGE, 2)
      pages = packed.pages
      placements.push(...packed.placements)
      onStep(`Tracing ${keep.length} models`, 0)
      run = runOcclusionBake(bvh, jobs, { samples: settings.samples, distance: settings.distance },
        (done, total) => onStep(`Tracing ${done} of ${total} models`, done / total))
      const maps = await (run as BakeRun<Uint8Array>).result
      if (!maps || cancelled) return null
      const pageBytes = OCCLUSION_PAGE * OCCLUSION_PAGE
      data = new Uint8Array(pages * pageBytes).fill(255)
      for (let i = 0; i < keep.length; i++) {
        const map = maps.get(i)
        if (!map) continue
        const { page, x, y } = placements[i]
        const size = sizes[i]
        for (let row = 0; row < size; row++)
          data.set(map.subarray(row * size, (row + 1) * size), page * pageBytes + (y + row) * OCCLUSION_PAGE + x)
      }
    }

    // The GPU half of a gather (GiSystem.gatherLightmap), given up when the bake is cancelled.
    const gatherOnGpu = async (input: LightmapGatherInput, options: { punctualLights?: boolean } = {}) => {
      const pending = gi.gatherLightmap(volume, input, options)
      return Promise.race([pending, new Promise<null>(resolve => {
        const poll = setInterval(() => { if (cancelled) { clearInterval(poll); gi.cancelLightmapGathers(volume); resolve(null) } }, 200)
        pending.finally(() => clearInterval(poll))
      })])
    }

    // The photons' light on every gathered texel (E/pi, rgb, in the gather's texel order): their first hits lit on
    // the GPU by their own lamps, each carrying that light times the surface it stands for to where it lands.
    const photonsOnTexels = async (batches: PhotonBatch[], emitted: EmitterPhotons[], chosen: number[], hits: Map<number, LightmapHits>,
                                   firstTexel: Map<number, number>, texels: number): Promise<Float32Array | null> => {
      let count = 0, glows = 0
      for (const b of batches) count += b.count
      for (const e of emitted) glows += e.count
      if (!count && !glows) return new Float32Array(texels * 3)
      const landing = new Float32Array((count + glows) * 6), power = new Float32Array((count + glows) * 3)
      if (count) {
        const input: LightmapGatherInput = { rays: 1, texels: count, position: new Float32Array(count * 4),
          a: new Uint8Array(count * 4), b: new Uint8Array(count * 4), c: new Uint8Array(count * 4) }
        const area = new Float32Array(count)
        let at = 0
        for (const b of batches) {
          input.position.set(b.position, at * 4); input.a.set(b.a, at * 4); input.b.set(b.b, at * 4); input.c.set(b.c, at * 4)
          landing.set(b.landing, at * 6); area.set(b.area, at)
          at += b.count
        }
        onStep(`Lighting ${count.toLocaleString()} photons`)
        const lit = await gatherOnGpu(input)
        if (!lit) return null
        for (let i = 0; i < count; i++) for (let c = 0; c < 3; c++) power[i * 3 + c] = lit[i * 3 + c] * area[i]
      }
      // The glowing surfaces' photons carry their light already.
      let at = count
      for (const e of emitted) { landing.set(e.landing, at * 6); power.set(e.power, at * 3); at += e.count }
      const positions = new Float32Array(texels * 3), normals = new Float32Array(texels * 3), radius = new Float32Array(texels)
      for (const i of chosen) {
        const h = hits.get(i), first = firstTexel.get(i)
        if (!h || first === undefined) continue
        positions.set(h.positions, first * 3)
        normals.set(h.normals, first * 3)
        radius.fill(Math.min(PHOTON_RADIUS_MAX, Math.max(PHOTON_RADIUS_MIN, PHOTON_RADIUS_TEXELS * h.texelWorldSize)), first, first + h.texels.length)
      }
      onStep('Gathering the photons')
      await new Promise(r => setTimeout(r, 0))
      return photonIrradiance(landing, power, positions, normals, radius)
    }

    // 5. The indirect light, for the receivers that can take it.
    let lightingOut: OcclusionLighting | null = null
    const lightAt: ({ page: number; x: number; y: number } | null)[] = keep.map(() => null)
    let lit = 0
    if (lighting) {
      const chosen: number[] = []
      for (let i = 0; i < keep.length; i++) {
        const size = sizes[i] / LIGHTING_RATIO
        if (size < MIN_LIGHTING_SIZE || !keep[i].node.model.materials.every(canTakeLight)) continue
        chosen.push(i)
      }
      if (chosen.length) {
        const light = gi.lightInputs(scene)
        const rays = gatherRays(settings.indirectRays)
        onStep('Reading the materials')
        const colours = await palette.build()
        if (cancelled) return null
        onStep(`Casting the light rays of ${chosen.length} models`, 0)
        const ljobs = chosen.map(i => ({ ...jobs[i], size: sizes[i] / LIGHTING_RATIO }))
        run = runLightmapGather(bvh, ljobs, { samples: settings.samples, distance: settings.distance, rays,
                                             gatherDistance: volume.maxRayDistance, emissive: false }, colours,
          (done, total) => onStep(`Casting the light rays of ${done} of ${total} models`, done / total))
        const hits = await (run as BakeRun<LightmapHits>).result
        if (!hits || cancelled) return null
        // All of them in one gather, receiver after receiver.
        let texels = 0
        for (const i of chosen) texels += hits.get(i)?.texels.length ?? 0
        const input: LightmapGatherInput = {
          rays, texels, position: new Float32Array(texels * rays * 4),
          a: new Uint8Array(texels * rays * 4), b: new Uint8Array(texels * rays * 4), c: new Uint8Array(texels * rays * 4),
        }
        const firstTexel = new Map<number, number>()
        let at = 0
        for (const i of chosen) {
          const h = hits.get(i)
          if (!h) continue
          firstTexel.set(i, at)
          const o = at * rays * 4
          input.position.set(h.position, o); input.a.set(h.a, o); input.b.set(h.b, o); input.c.set(h.c, o)
          at += h.texels.length
        }
        // The lamps' first bounce comes from photons (bake/lightmapPhotons.ts); the rays take everything else.
        const lamps = photonLights(scene, rmin, rmax)
        const photonSettings = { samples: settings.samples, distance: settings.distance, gatherDistance: volume.maxRayDistance }
        let batches: PhotonBatch[] = []
        if (lamps.length) {
          onStep(`Shooting photons from ${lamps.length} lamps`, 0)
          run = runPhotons(bvh, lamps, PHOTONS_PER_LAMP, photonSettings, colours,
            (done, total) => onStep(`Shooting photons from ${done} of ${total} lamps`, done / total))
          const shot = await (run as BakeRun<PhotonBatch>).result
          if (!shot || cancelled) return null
          batches = [...shot.values()]
        }
        let emitted: EmitterPhotons[] = []
        if (settings.indirectEmissive) {
          onStep('Shooting photons from the glowing surfaces', 0)
          run = runEmitterPhotons(bvh, EMITTER_PHOTONS, 8, photonSettings, colours,
            (done, total) => onStep('Shooting photons from the glowing surfaces', done / total))
          const glows = await (run as BakeRun<EmitterPhotons>).result
          if (!glows || cancelled) return null
          emitted = [...glows.values()]
        }
        const fromPhotons = await photonsOnTexels(batches, emitted, chosen, hits, firstTexel, texels)
        if (!fromPhotons || cancelled) return null

        onStep(`Lighting ${texels.toLocaleString()} texels`)
        const gathered = await gatherOnGpu(input, { punctualLights: lamps.length === 0 })
        if (!gathered || cancelled) return null
        const irradiance = gathered
        for (let k = 0; k < irradiance.length; k++) irradiance[k] += fromPhotons[k]

        onStep('Saving the light')
        const lightSizes = chosen.map(i => sizes[i] / LIGHTING_RATIO)
        const packed = packAtlas(lightSizes.map(s => ({ width: s, height: s })), LIGHTING_PAGE, 1)
        const texelsPerPage = LIGHTING_PAGE * LIGHTING_PAGE
        const halves = new Uint16Array(packed.pages * texelsPerPage * 3)
        chosen.forEach((i, n) => {
          const h = hits.get(i), first = firstTexel.get(i)
          if (!h || first === undefined) return
          const map = finishLightmap(h, irradiance.subarray(first * 3, (first + h.texels.length) * 3))
          const { page, x, y } = packed.placements[n]
          const size = lightSizes[n]
          for (let row = 0; row < size; row++)
            for (let col = 0; col < size; col++) {
              const src = (row * size + col) * 3
              const dst = (page * texelsPerPage + (y + row) * LIGHTING_PAGE + x + col) * 3
              halves[dst] = MathUtils.floatToHalf(map[src]); halves[dst + 1] = MathUtils.floatToHalf(map[src + 1])
              halves[dst + 2] = MathUtils.floatToHalf(map[src + 2])
            }
          lightAt[i] = { page, x, y }
          lit++
        })
        const bakedLight: BakedLightInputs = {
          sunDir: light.sunDir ? [light.sunDir[0], light.sunDir[1], light.sunDir[2]] : null,
          sunIntensity: light.sunIntensity, skyL0: light.skyL0, lightSignature: light.lightSignature,
        }
        lightingOut = { pageSize: LIGHTING_PAGE, pages: packed.pages, rays, light: bakedLight, additive: volume.additive, data: halves }
      } else {
        skipped.push('no receiver can take baked light (each glows, has lighting extras or is too small): the probes light them')
      }
    }

    // 6. Entries, saved as the volume's new bake.
    onStep('Saving the bake')
    const entries: OcclusionEntry[] = []
    for (let i = 0; i < keep.length; i++) {
      const node = keep[i].node
      const { page, x, y } = placements[i]
      entries.push({
        node: node.id, signature: signatures[i], page, x, y, w: sizes[i], h: sizes[i],
        ...(keep[i].unwrap !== undefined ? { unwrap: keep[i].unwrap } : {}),
        ...(lightAt[i] ? { light: lightAt[i]! } : {}),
      })
    }
    const bytes = await encodeOcclusionBake({ pageSize: OCCLUSION_PAGE, pages, distance: settings.distance, samples: settings.samples,
                                              entries, data, unwraps, lighting: lightingOut, sceneKey })
    const id = newGiBakeId()
    await saveGiBake(id, bytes, settings.bakeId)
    settings.bakeId = id
    return {
      receivers: entries.length, occluders: occluders.length, triangles, pages, unwrapped, skipped,
      bytes: bytes.byteLength, seconds: (performance.now() - started) / 1000, lit, keptOcclusion: !!reuse,
    }
  })()
  result.catch(e => Logger.warn(`Baking the maps of ${volume.name} failed: ${(e as Error)?.message ?? e}`, 'Studio'))
  return { result, cancel: () => { cancelled = true; run?.cancel(); gi.cancelLightmapGathers(volume) } }
}

/**
 * A key of what the occlusion was traced against: each occluder near enough to darken the box (`distance`) by id,
 * world matrix and mesh size. A model added, removed, moved or edited there changes it.
 */
function occluderKey(occluders: ModelNode[], distance: number): string {
  const parts = occluders.map(n => `${n.id}:${occlusionSignature(n.worldTransform, n.model.geometry.vertexCount, n.model.geometry.indices.length, [])}`)
  parts.sort()
  let h1 = 0x811c9dc5, h2 = 0x9e3779b9
  const text = `${distance}|${parts.join('|')}`
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i)
    h1 = Math.imul(h1 ^ c, 0x01000193)
    h2 = Math.imul(h2 ^ c, 0x5bd1e995); h2 ^= h2 >>> 15
  }
  return `${occluders.length}:${(h1 >>> 0).toString(16)}${(h2 >>> 0).toString(16)}`
}

/**
 * The lamps whose light reaches the box `min`..`max`: every baked point and spot light, with its index in the
 * bake light grid -- the renderer's own count (render/gi/giSystem.ts `_lightIndices`: the scene's lights in order,
 * directional ones and unregistered ones skipped).
 */
function photonLights(scene: Scene, min: number[], max: number[]): PhotonLight[] {
  const out: PhotonLight[] = []
  let index = 0
  for (const node of scene.lights) {
    if (node.type === 'directional' || node.index < 0) continue
    const i = index++
    if (!node.bake || (node.type !== 'point' && node.type !== 'spotlight')) continue
    const l = node.light as any
    const range = Number(l.range ?? 0)
    if (!(range > 0)) continue
    const p = node.worldPosition
    if (p[0] + range < min[0] || p[0] - range > max[0] || p[1] + range < min[1] || p[1] - range > max[1]
        || p[2] + range < min[2] || p[2] - range > max[2]) continue
    const f = node.worldForward
    const len = Math.hypot(f[0], f[1], f[2]) || 1
    // A spot's photons fill its outer cone and a little past it (its falloff is the GPU's to apply).
    const outer = Math.min(89, Math.max(1, Number(l.outerCutOff ?? 45) + 2)) * Math.PI / 180
    out.push({
      index: i, position: [p[0], p[1], p[2]], direction: [f[0] / len, f[1] / len, f[2] / len],
      cone: node.type === 'spotlight' ? Math.cos(outer) : -1, range,
    })
  }
  return out
}

/** The bake `id` names, decoded, or null when there is none or it cannot be read. */
async function previousBake(id: string | null): Promise<OcclusionBake | null> {
  const bytes = id ? GiBakeRegistry.get(id) : null
  if (!bytes) return null
  try { return await decodeOcclusionBake(bytes) } catch { return null }
}
