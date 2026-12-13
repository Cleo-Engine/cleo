// A landscape material from a list of SURFACES, the way Cleo Creator's World draws its preview and Studio builds the
// landscape material a World arrives with -- one builder, so what the Creator shows is what Studio paints. The first
// surface is the ground (the material's own surface); every other one a paint-only slot whose id is the surface's id,
// so the masks a World bakes (by surface id) land on it.

import { Material, TerrainMaterial, setTerrainSurfaceFrom, type TerrainMaterialSlot } from 'cleo'
import { cloneBlendRule, defaultBlendRule, parseBlendRule, type TerrainBlendRule } from 'cleo/terrain/terrainLayers'

export type LandscapeMapKey = 'albedo' | 'normal' | 'orm' | 'height'
export const LANDSCAPE_MAP_KEYS: readonly LandscapeMapKey[] = ['albedo', 'normal', 'orm', 'height']

/** One surface: how it looks (its maps and how they repeat) and how it meets the others. */
export interface LandscapeSurfaceDesc {
  id: string
  name: string
  /** Linear RGB multiplier over the albedo map (the colour itself without one). */
  tint: [number, number, number]
  /** Metres one texture repeat covers on the ground. */
  tiling: number
  /** 0..1: transitions follow the height map (pebbles poke through sand). */
  heightBlend: number
  /** How far the normal map bends the surface; 1 as authored. */
  normalStrength: number
  /** 0..1: how much the texture is broken up so its repeats do not show. */
  antiTiling: number
  /** Whether a landscape material's foliage rules grow on it. */
  allowFoliage: boolean
  /** Texture ids by map; a missing map is left out. */
  textures: Partial<Record<LandscapeMapKey, string | null>>
  /**
   * Placed by this live rule (elevation, slope, edge noise, opacity) instead of a paint mask: its slot follows the
   * landscape as it is sculpted. Absent or null: a paint-only slot, its mask the World's. Ignored on the ground.
   */
  rule?: TerrainBlendRule | null
}

/** Defaults for the fields a document saved before them lacks. */
export const LANDSCAPE_SURFACE_DEFAULTS = { normalStrength: 1, antiTiling: 0.5 } as const

/** A surface's own material: PBR, its albedo tinted, its ORM map giving occlusion, roughness and metallic. */
export function landscapeSurfaceMaterial(s: LandscapeSurfaceDesc): Material {
  const t = s.textures
  const textures: Record<string, string> = {}
  if (t.albedo) textures.baseColorTexture = t.albedo
  if (t.normal) textures.normalMap = t.normal
  if (t.orm) { textures.roughnessMap = t.orm; textures.metallicMap = t.orm; textures.occlusionMap = t.orm }
  if (t.height) textures.displacementMap = t.height
  return Material.PBR({ baseColor: [s.tint[0], s.tint[1], s.tint[2]], metallic: 0, roughness: t.orm ? 1 : 0.9, textures })
}

/**
 * The landscape material of `surfaces` over a landscape `size` metres across. `materials` are the surfaces' own (as
 * {@link landscapeSurfaceMaterial} makes them, or a library copy of them) when the caller keeps them; `materialIds` the
 * library ids they link, when they are assets.
 */
export function buildLandscapeMaterial(size: number, surfaces: readonly LandscapeSurfaceDesc[],
                                       opts: { materials?: readonly Material[]; materialIds?: readonly (string | null)[] } = {}): TerrainMaterial {
  const materials = opts.materials ?? surfaces.map(landscapeSurfaceMaterial)
  const repeats = (s: LandscapeSurfaceDesc) => size / Math.max(0.25, s.tiling)
  const tm = TerrainMaterial.Create('pbr', { baseColor: [1, 1, 1], roughness: 1, metallic: 0 })
  const ground = surfaces[0]
  if (ground) {
    setTerrainSurfaceFrom(tm, materials[0])
    tm.surfaceMaterialId = opts.materialIds?.[0] ?? null
    tm.tiling = repeats(ground)
    tm.antiTiling = ground.antiTiling
    tm.normalStrength = ground.normalStrength
    tm.allowFoliage = ground.allowFoliage
  }
  tm.slots = surfaces.slice(1).map((s, k): TerrainMaterialSlot => ({
    id: s.id, name: s.name, material: materials[k + 1], surfaceMaterialId: opts.materialIds?.[k + 1] ?? null,
    tiling: repeats(s), rule: { ...(s.rule ? cloneBlendRule(s.rule) : defaultBlendRule()), heightBlend: s.heightBlend },
    allowFoliage: s.allowFoliage, manual: !s.rule, antiTiling: s.antiTiling, normalStrength: s.normalStrength,
  }))
  return tm
}

/** What a World export writes beside its maps (`world_material.json`): its surfaces' looks and their map files. */
export interface LandscapeMaterialFile {
  format: 'cleo-landscape-material'
  version: 1
  /** Ground first, then each paint-only slot, as the World's surfaces are stacked. */
  surfaces: (Omit<LandscapeSurfaceDesc, 'textures'> & { kind?: string; maps: Partial<Record<LandscapeMapKey, string>> })[]
}

/** Read a `world_material.json`, or null when it is not one. */
export function readLandscapeMaterialFile(raw: unknown): LandscapeMaterialFile | null {
  const j = raw as LandscapeMaterialFile | null
  if (!j || j.format !== 'cleo-landscape-material' || !Array.isArray(j.surfaces)) return null
  const num = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d)
  return {
    format: 'cleo-landscape-material', version: 1,
    surfaces: j.surfaces.filter(s => s && typeof s.id === 'string').map(s => ({
      id: s.id, name: typeof s.name === 'string' ? s.name : s.id, ...(typeof s.kind === 'string' ? { kind: s.kind } : {}),
      tint: Array.isArray(s.tint) && s.tint.length === 3 ? [num(s.tint[0], 1), num(s.tint[1], 1), num(s.tint[2], 1)] : [1, 1, 1],
      tiling: Math.max(0.25, num(s.tiling, 4)), heightBlend: Math.min(1, Math.max(0, num(s.heightBlend, 0))),
      normalStrength: Math.max(0, num(s.normalStrength, LANDSCAPE_SURFACE_DEFAULTS.normalStrength)),
      antiTiling: Math.min(1, Math.max(0, num(s.antiTiling, LANDSCAPE_SURFACE_DEFAULTS.antiTiling))),
      allowFoliage: s.allowFoliage === true,
      ...(s.rule && typeof s.rule === 'object' ? { rule: parseBlendRule(s.rule) } : {}),
      maps: Object.fromEntries(Object.entries(s.maps ?? {}).filter(([k, v]) => LANDSCAPE_MAP_KEYS.includes(k as LandscapeMapKey) && typeof v === 'string' && v)),
    })),
  }
}
