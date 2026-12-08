// What a Cleo Creator WORLD becomes in Studio, besides its heightmap and mask textures: a Landscape Geometry (the
// shape -- heights and each surface's paint mask) and the landscape material it is painted with (a paint-only slot
// per surface, the slot id the surface's id, so the geometry's masks land on them), with a material per surface. So a
// world drops into a scene ready: a landscape of its shape, wearing its surfaces. All three are the Creator's,
// read-only in /Creator/World/<Name>; a scene's landscape keeps its own sculpting and paint on top of the geometry.
//
// The surfaces' looks come from the export's `world_material.json` (the World Creator's Surfaces ▸ Material), built
// with the builder the Creator's preview uses (app-kit landscape/landscapeMaterial.ts), so Studio paints what the
// Creator showed. A world exported before the Creator wrote one gets each surface's colour hint.
//
// Pure: the Creator sync (creatorSync.ts) reads the files and commits what this returns.

import { heightsFromImage } from 'cleo'
import { defaultBlendRule } from 'cleo/terrain/terrainLayers'
import type { WorldManifestLayer } from 'cleo/terrain/splatmapIO'
import {
  buildLandscapeMaterial, landscapeSurfaceMaterial, LANDSCAPE_SURFACE_DEFAULTS,
  type LandscapeMapKey, type LandscapeMaterialFile, type LandscapeSurfaceDesc,
} from '@cleo/app-kit/landscape/landscapeMaterial'
import type { TerrainShape } from 'cleo/terrain/terrainLink'
import { buildLandscapeGeometryAsset, hillshadeThumbnail, type LandscapeGeometryAsset } from '../../utils/landscapeGeometry'
import { buildMaterialAsset, type MaterialAsset } from '../../utils/materials'
import { buildTerrainMaterialAsset, type TerrainMaterialAsset } from '../../utils/terrainMaterials'
import { DEFAULT_ORIENTATION, GROUND, kindAllowsFoliage, planWorldImport, type ImportSlot } from '../landscape/worldImport'
import type { LoadedWorld } from '../landscape/worldSources'
import { creatorIds } from './creatorLinks'

/** Metres one texture repeat covers on a surface whose material is still the world's colour hint. */
const HINT_REPEAT_METRES = 4
/** The finest paint mask a world brings (texels per side). */
const MAX_MASK_RES = 2048

export interface WorldProducts {
  geometry: LandscapeGeometryAsset
  terrainMaterial: TerrainMaterialAsset
  /** One per surface: the ground's first, then each paint-only slot's. */
  materials: MaterialAsset[]
}

/** The file names the export's `world_material.json` gives the surfaces' maps, as texture ids (null: not synced). */
export type WorldTextureOf = (fileName: string) => string | null

/** A surface with nothing but the world's colour hint (a world exported before its material was). */
function hintSurface(layer: WorldManifestLayer | undefined): LandscapeSurfaceDesc {
  const c = layer?.color
  return {
    id: layer?.id ?? 'ground', name: layer?.name ?? 'Ground', tint: c ? [c[0], c[1], c[2]] : [0.5, 0.5, 0.5],
    tiling: HINT_REPEAT_METRES, heightBlend: 0, normalStrength: LANDSCAPE_SURFACE_DEFAULTS.normalStrength,
    antiTiling: LANDSCAPE_SURFACE_DEFAULTS.antiTiling, allowFoliage: kindAllowsFoliage(layer?.kind), textures: {},
  }
}

/**
 * Each of the world's surfaces as the landscape-material builder takes it, in the manifest's order (the ground
 * first): its look from `look` (`world_material.json`) by surface id, its maps as texture ids; the colour hint where
 * the file has no entry for it.
 */
export function worldSurfaces(layers: readonly WorldManifestLayer[], look: LandscapeMaterialFile | null, textureOf: WorldTextureOf): LandscapeSurfaceDesc[] {
  const byId = new Map((look?.surfaces ?? []).map(s => [s.id, s]))
  const list = layers.length ? layers : [undefined]
  return list.map(layer => {
    const s = layer ? byId.get(layer.id) : undefined
    if (!s) return hintSurface(layer)
    const { kind: _kind, maps, ...desc } = s
    const textures: Partial<Record<LandscapeMapKey, string | null>> = {}
    for (const [k, file] of Object.entries(maps) as [LandscapeMapKey, string][]) {
      const id = textureOf(file)
      if (id) textures[k] = id
    }
    return { ...desc, name: layer?.name ?? desc.name, textures }
  })
}

/**
 * The world's shape: heights at its own resolution, and each surface above the base as an over-alpha mask (but the
 * `live` ones, which a rule places instead).
 */
export function worldShape(world: LoadedWorld, live: ReadonlySet<string> = new Set()): TerrainShape {
  const m = world.manifest
  const heights = heightsFromImage(world.height, m.resolution, { min: m.minHeight, max: m.maxHeight })
  const masks = new Map<string, Uint8Array>()
  let maskRes = 0
  const layers = m.layers
  if (world.weights && layers.length > 1) {
    maskRes = Math.min(MAX_MASK_RES, world.weights.size)
    const slots: ImportSlot[] = layers.slice(1).map(l => ({ id: l.id, name: l.name, manual: true, rule: defaultBlendRule() }))
    // The base surface is the landscape material's Ground; every other surface its own slot.
    const mapping = Object.fromEntries(layers.map((l, i) => [l.id, i === 0 ? GROUND : l.id]))
    const plan = planWorldImport({
      layers, planes: world.weights.planes, size: world.weights.size, slots, mapping, orientation: DEFAULT_ORIENTATION, maskResolution: maskRes,
    })
    for (const c of plan.channels) if (!live.has(c.slotId)) masks.set(c.slotId, c.alpha)
  }
  return { size: m.size, resolution: m.resolution, heights, maskRes: masks.size ? maskRes : 0, masks }
}

/**
 * The geometry, landscape material and surface materials of a Creator world. `existing` holds what a previous
 * revision made (same ids): the geometry's revision moves only when its shape does, and thumbnails carry over.
 */
export function worldProducts(meta: { id: string; name: string; revision: number }, world: LoadedWorld, existing: {
  geometry?: LandscapeGeometryAsset | null; terrainMaterial?: TerrainMaterialAsset | null; materials?: readonly MaterialAsset[]
  exportHash?: string
} = {}, look: { material: LandscapeMaterialFile | null; textureOf: WorldTextureOf } = { material: null, textureOf: () => null }): WorldProducts {
  const size = world.manifest.size
  const tmId = creatorIds.terrainMaterial(meta.id)
  const thumbOf = (id: string) => existing.materials?.find(x => x.id === id)?.thumbnail ?? ''

  const surfaces = worldSurfaces(world.manifest.layers, look.material, look.textureOf)
  const own = surfaces.map(landscapeSurfaceMaterial)
  const materialIds = surfaces.map(s => creatorIds.surface(meta.id, s.id))
  const materials = surfaces.map((s, i) => buildMaterialAsset(own[i], `${meta.name} ${s.name}`, thumbOf(materialIds[i]), materialIds[i]))
  const tm = buildLandscapeMaterial(size, surfaces, { materials: own, materialIds })
  const terrainMaterial = buildTerrainMaterialAsset(tm, `${meta.name} landscape`, existing.terrainMaterial?.thumbnail ?? '', tmId)

  const shape = worldShape(world, new Set(surfaces.filter(s => s.rule).map(s => s.id)))
  const geometry = buildLandscapeGeometryAsset({
    shape, name: meta.name, id: creatorIds.landscapeGeometry(meta.id), previous: existing.geometry ?? null,
    defaultMaterialId: tmId,
    provenance: { kind: 'creator', creatorId: meta.id, revision: meta.revision, ...(existing.exportHash ? { exportHash: existing.exportHash } : {}) },
  })
  // A new shape gets a new relief picture; the same shape keeps the one it has.
  if (!geometry.thumbnail || geometry.revision !== existing.geometry?.revision) geometry.thumbnail = hillshadeThumbnail(shape) || geometry.thumbnail
  return { geometry, terrainMaterial, materials }
}
