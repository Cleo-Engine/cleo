// What an Instanced Model draws (engine core/scene/nodes/instancedModelNode.ts `InstancedModelPrototype`): its Model
// asset flattened the way a foliage rule flattens one (utils/foliageRules.ts) — LOD0 and every level with their
// transforms baked into the vertices, the asset's impostor and cull distance — plus the pivot an instance stands and
// turns on, and a hash of everything it was flattened from, which tells a scene opened later that it is stale.
import { Material, hasExtras, type InstancedModelPrototype } from 'cleo'
import { buildFoliageRuleFromModelAsset } from '../../utils/foliageRules'
import { lodImpostorOf, lodLevelMaterialLinks, resolvedLods, type ModelAsset } from '../../utils/models'
import { nodeJsonTrs } from '../../utils/modelClips'
import type { MaterialAsset } from '../../utils/materials'
import { hashAsset } from '../../utils/assetHash'

/**
 * Whether a placed copy of `asset` is wrapped in a LOD group, as `instantiateModelAsset` (utils/models.ts) decides it:
 * LOD levels, a cull distance or an impostor. Such a copy stands on the wrapper's origin; a plain one on its own root's.
 */
export function isWrappedCopy(asset: ModelAsset, library: ModelAsset[]): boolean {
  return resolvedLods(asset, library).length > 0 || (asset.cullDistance ?? 0) > 0 || !!lodImpostorOf(asset)
}

/**
 * The point of the flattened model an instance's position names (in the prototype's own space): where a placed copy
 * of it would stand. A plain copy keeps the asset root's own transform with only its position replaced, so the root's
 * origin; a LOD-wrapped one stands on the wrapper, whose origin is the prototype's.
 */
export function prototypePivot(asset: ModelAsset, library: ModelAsset[]): [number, number, number] {
  if (isWrappedCopy(asset, library)) return [0, 0, 0]
  const trs = nodeJsonTrs(asset.nodeJson)
  return [trs[0], trs[1], trs[2]]
}

/** The material assets `asset` draws with, its LOD levels' included (linked by id; the asset's own copies are fallbacks). */
function linkedMaterialIds(asset: ModelAsset, library: ModelAsset[]): string[] {
  const ids = new Set<string>(asset.materialIds ?? [])
  for (const id of lodLevelMaterialLinks(asset).keys()) ids.add(id)
  for (const lod of asset.lods ?? []) {
    const level = lod.modelId ? library.find(m => m.id === lod.modelId) : null
    for (const id of level?.materialIds ?? []) ids.add(id)
  }
  return [...ids]
}

/**
 * A hash of everything {@link buildInstancedPrototype} reads: the model, the models its hand-picked LOD levels are,
 * and every material any of them links. A prototype carrying a different one was flattened from something since
 * edited.
 */
export function instancedSourceHash(asset: ModelAsset, library: ModelAsset[], materials: MaterialAsset[],
                                     hashOf: (a: any) => string = hashAsset): string {
  const levels = (asset.lods ?? []).map(l => l.modelId ? library.find(m => m.id === l.modelId) : null)
  const linked = linkedMaterialIds(asset, library).sort().map(id => materials.find(m => m.id === id))
  return hashAsset({
    model: hashOf(asset),
    levels: levels.map(l => (l ? hashOf(l) : null)),
    materials: linked.map(m => (m ? hashOf(m) : null)),
  })
}

/**
 * Flatten `asset` into what an Instanced Model draws. Throws when it cannot be instanced: a skinned model (its vertices
 * follow a skeleton) or one with no static geometry.
 */
export function buildInstancedPrototype(asset: ModelAsset, library: ModelAsset[], materials: MaterialAsset[],
                                        hashOf?: (a: any) => string): InstancedModelPrototype {
  const rule = buildFoliageRuleFromModelAsset(asset, undefined, library, materials)
  return {
    kind: 'mesh',
    name: asset.name,
    modelId: asset.id,
    models: rule.models ?? [],
    ...(rule.lods?.length ? { lods: rule.lods } : {}),
    billboard: rule.billboard ?? null,
    ...((rule.cullDistance ?? 0) > 0 ? { cullDistance: rule.cullDistance } : {}),
    pivot: prototypePivot(asset, library),
    sourceHash: instancedSourceHash(asset, library, materials, hashOf),
  }
}

/** Why a model cannot be an Instanced Model's, or null when it can (without flattening it). */
export function instancingRefusal(asset: ModelAsset | undefined | null): string | null {
  if (!asset) return 'That model is gone from the library.'
  let skinned = false, meshes = 0
  const walk = (json: any) => {
    if (!json || typeof json !== 'object') return
    if (json.type === 'model' && json.model) {
      meshes++
      if (json.model.skin || json.model.animations || json.model.jointIndices) skinned = true
    }
    for (const child of json.children ?? []) walk(child)
  }
  walk(asset.nodeJson)
  if (skinned) return `"${asset.name}" is skinned: instances are static models.`
  if (meshes === 0) return `"${asset.name}" has no mesh to draw.`
  return null
}

/** Each material of the prototype, parsed (LOD0 and every level). */
function prototypeMaterials(proto: InstancedModelPrototype): Material[] {
  const out: Material[] = []
  const levels = [proto.models, ...(proto.lods ?? []).map(l => l.models)]
  for (const models of levels)
    for (const m of models ?? []) {
      const list = Array.isArray(m?.materials) && m.materials.length ? m.materials : [m?.material]
      for (const json of list) if (json) { try { out.push(Material.parse(json)) } catch { /* unreadable: nothing to warn about */ } }
    }
  return out
}

/**
 * What draws differently in an Instanced Model than on a placed copy: the foliage renderer draws opaque and cutout
 * surfaces lit through its instanced programs, with no material extras. One line each, for the node's card.
 */
export function prototypeWarnings(proto: InstancedModelPrototype | null): string[] {
  if (!proto) return []
  const out = new Set<string>()
  for (const m of prototypeMaterials(proto)) {
    if (m.config.transparent) out.add('Transparent materials draw opaque.')
    if (m.type === 'basic') out.add('Unlit (Basic) materials draw lit.')
    if (m.type.startsWith('custom')) out.add('Custom materials draw as plain lit surfaces.')
    if (hasExtras(m)) out.add('Material extras (dissolve, subsurface, clearcoat and the like) are left out.')
    if (m.config.castShadow === false) out.add('A material set not to cast shadows casts them here when Cast shadows is on.')
  }
  return [...out]
}

/** How many draws one cell of instances costs per pass at full detail: one per material of LOD0. */
export function prototypeDrawCount(proto: InstancedModelPrototype | null): number {
  return proto?.models?.length ?? 0
}
