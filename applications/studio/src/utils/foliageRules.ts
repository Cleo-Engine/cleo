import {
  Node, ModelNode, AnimatedModel, TerrainFoliageRule, Vec, disposeModelSubtree,
  DEFAULT_FOLIAGE_DENSITY, FOLIAGE_DENSITY_UNIT, markEditorOwned, foliageRuleKey,
} from 'cleo'
import { ModelAsset, resolvedLods } from './models'
import { MaterialAsset, resolveMaterialRefs } from './materials'
import { parseByType, regenerateIds } from './nodeSubtree'
import { cryptoRandomId } from './ids'
import { deepClone } from '@cleo/app-kit/utils/deepClone'

// Builds engine-consumable foliage rules from mesh library assets. A TerrainFoliageRule must stay plain
// JSON (material.ts cannot import scene/foliage classes), so a mesh asset's subtree is flattened here:
// one Model.serialize() payload per sub-mesh with its level-relative transform BAKED into the geometry
// (foliage instancing has a single mat4 per instance — there is no room for per-sub-mesh transforms).

/**
 * Studio's dirty/history suppressor (`withoutDirty`), around {@link flattenLevel}'s throwaway parse. A
 * pass-through until Studio installs it, which keeps this module usable headless and in tests.
 */
let suppress: <T>(fn: () => T) => T = fn => fn()

/** Install Studio's dirty-suppressor. `setThumbnailDirtySuppressor` forwards it here. */
export function setFoliageFlattenSuppressor(fn: <T>(f: () => T) => T): void { suppress = fn }

/**
 * Flatten one LOD level's serialized subtree into a list of Model JSON payloads. The subtree is
 * re-instantiated through the engine's own parser (so transforms/eulers are interpreted exactly as the
 * renderer would), then each ModelNode's world transform — relative to the level root — is baked into a
 * cloned geometry. Skinned models are rejected: their vertices are bound to a skeleton.
 */
function flattenLevel(nodeJson: any, materials?: MaterialAsset[]): any[] {
  // Editor-owned: nothing parsed here is the user's work. It runs from terrain-material loads and the
  // foliage inspector, most of which have no bracket of their own, and every event it emits carries the
  // model's own node names. Nothing serializes the holder or its subtree — only each ModelNode's geometry
  // and material are read out — so the flag changes no output.
  const holder = markEditorOwned(new Node('__foliage_flatten'))
  const clone = deepClone(nodeJson)
  regenerateIds(clone, new Map())
  // Re-resolve `__materialId` against the CURRENT library before baking, exactly as openMeshTab and
  // instantiateModelAsset do. A model asset's embedded material is a fallback, not the source of truth,
  // and baking it verbatim is what left foliage showing an old material until the model happened to be
  // re-opened and re-saved. Resolving here covers every LOD level, since each one flattens through this.
  if (materials) resolveMaterialRefs(clone, materials)
  // Suppressed as well as owned, because the flag reaches only the holder's own attach. The parser attaches
  // bottom-up (`Node.finishParse` adds a node to its parent after its children), so every nested add, and
  // every transform the parse writes, fires while its parent is still detached and owned by nothing.
  suppress(() => parseByType(holder, clone))
  holder.updateTransforms()

  const models: any[] = []
  const visit = (node: Node) => {
    if (node instanceof ModelNode) {
      if (node.model instanceof AnimatedModel)
        throw new Error(`"${node.name}" is skinned — foliage models must be static`)
      models.push(...bakeModel(node))
    }
    for (const child of node.children) visit(child)
  }
  visit(holder)
  // The holder's ModelNodes are real: `new Model` allocates GPU buffers in its constructor, and this
  // subtree exists only to read baked vertices out of. Without this, every prototype resolve leaked a
  // mesh set per sub-mesh — the same leak the model-instance paths had.
  disposeModelSubtree(holder)
  return models
}

/**
 * A ModelNode's model with its world transform (== level-relative: the flatten holder sits at identity)
 * baked into positions, and the normal matrix into normals/tangents/bitangents.
 *
 * Emits FLAT TYPED ARRAYS, matching what `serializeGeometry` writes for every other model in the project.
 * It used to emit one `[x,y,z]` JS array per vertex per attribute — five array objects per vertex — which
 * for one tree with three sub-meshes across three LOD levels was ~1.05 MILLION array objects and ~60 MB
 * against ~16 MB flat. Baked nine times per rule, once per terrain material referencing the model, that
 * is what exhausted Studio on save. Nothing downstream needed the tuples: `Geometry`'s constructor
 * takes a `Float32Array` with no copy at all, and both packers convert to typed arrays as step one.
 */
function bakeModel(node: ModelNode): any[] {
  const g = node.model.geometry
  const world = node.worldTransform
  const normalMat = Vec.mat3.normalFromMat4(Vec.mat3.create(), world)

  const v = Vec.vec3.create()
  // Written straight into a pre-sized buffer — no push, no growth, no per-vertex object.
  const points = (arr: ArrayLike<number>) => {
    const out = new Float32Array(arr.length)
    for (let i = 0; i < arr.length; i += 3) {
      Vec.vec3.set(v, arr[i], arr[i + 1], arr[i + 2])
      Vec.vec3.transformMat4(v, v, world)
      out[i] = v[0]; out[i + 1] = v[1]; out[i + 2] = v[2]
    }
    return out
  }
  const directions = (arr: ArrayLike<number>) => {
    const out = new Float32Array(arr.length)
    for (let i = 0; i < arr.length; i += 3) {
      Vec.vec3.set(v, arr[i], arr[i + 1], arr[i + 2])
      if (normalMat) { Vec.vec3.transformMat3(v, v, normalMat); Vec.vec3.normalize(v, v) }
      out[i] = v[0]; out[i + 1] = v[1]; out[i + 2] = v[2]
    }
    return out
  }

  const geometry = {
    positions: points(g.positions),
    normals: directions(g.normals),
    tangents: directions(g.tangents),
    bitangents: directions(g.bitangents),
    // uvs are not transformed at all, so this is a straight copy.
    texCoords: new Float32Array(g.uvs),
    indices: new Uint32Array(g.indices),
  }

  // A foliage draw is one material over the WHOLE index buffer, so a multi-material model (a merged tree:
  // opaque bark + cutout needles in one mesh) must become one payload per material. Baking it whole drew
  // the needles with the bark's material — solid cards — or the bark with the needles' cutout.
  const submeshes = node.model.submeshes
  const materials = node.model.materials
  if (submeshes.length <= 1) return [{ geometry, material: materials[0].serialize() }]

  const byMaterial = new Map<string, { material: any; ranges: { start: number; count: number }[] }>()
  submeshes.forEach((range, i) => {
    const material = materials[i].serialize()
    const key = JSON.stringify(material)
    const entry = byMaterial.get(key)
    if (entry) entry.ranges.push(range)
    else byMaterial.set(key, { material, ranges: [range] })
  })
  return [...byMaterial.values()].map(({ material, ranges }) => ({
    geometry: compactRanges(geometry, ranges), material,
  }))
}

/** The vertices the index `ranges` reference, re-indexed from 0 — one material's share of a baked mesh. */
export function compactRanges(geo: { positions: Float32Array; normals: Float32Array; tangents: Float32Array;
                               bitangents: Float32Array; texCoords: Float32Array; indices: Uint32Array },
                       ranges: { start: number; count: number }[]) {
  const remap = new Map<number, number>()
  const total = ranges.reduce((n, r) => n + r.count, 0)
  const indices = new Uint32Array(total)
  let w = 0
  for (const r of ranges) {
    for (let i = r.start; i < r.start + r.count; i++) {
      const old = geo.indices[i]
      let idx = remap.get(old)
      if (idx === undefined) { idx = remap.size; remap.set(old, idx) }
      indices[w++] = idx
    }
  }
  const pick = (src: Float32Array, stride: number) => {
    if (src.length === 0) return new Float32Array(0) // an absent attribute stays absent
    const out = new Float32Array(remap.size * stride)
    for (const [old, idx] of remap) for (let k = 0; k < stride; k++) out[idx * stride + k] = src[old * stride + k]
    return out
  }
  return {
    positions: pick(geo.positions, 3), normals: pick(geo.normals, 3), tangents: pick(geo.tangents, 3),
    bitangents: pick(geo.bitangents, 3), texCoords: pick(geo.texCoords, 2), indices,
  }
}

/**
 * Build (or refresh) a terrain-material foliage rule from a model library asset: LOD0 plus every extra LOD
 * level flattened, the asset's cull distance, and `modelId` as the sync key. Scatter params and the
 * billboard impostor are authored on the RULE, so an existing rule's values are preserved on refresh.
 * `kind: 'mesh'` below is the rule's RENDERING MODE (real geometry vs a camera-facing 'billboard'), not an
 * asset type.
 */
export function buildFoliageRuleFromModelAsset(asset: ModelAsset, existing?: TerrainFoliageRule,
                                              library?: ModelAsset[], materials?: MaterialAsset[]): TerrainFoliageRule {
  const models = flattenLevel(asset.nodeJson, materials)
  if (models.length === 0) throw new Error(`Model "${asset.name}" has no static geometry`)
  // LOD levels are references into the model library, so the rule flattens the referenced asset's subtree.
  // A level whose model is gone is dropped by resolvedLods before this point.
  const lods = resolvedLods(asset, library)
    .map(l => ({ models: flattenLevel(l.nodeJson, materials), distance: l.distance }))
    .filter(l => l.models.length > 0)

  return {
    kind: 'mesh',
    // PRESERVED, never regenerated: this is what a live foliage layer is filed under, so minting a new
    // one on every re-derive would orphan the layer this rebuild exists to keep up to date.
    id: existing?.id ?? cryptoRandomId(),
    name: existing?.name ?? asset.name,
    modelId: asset.id,
    models,
    lods: lods.length ? lods : undefined,
    cullDistance: asset.cullDistance ?? 0,
    // The rule's own impostor wins; a model that came with one (Cleo Creator's trees) lends it otherwise.
    billboard: existing?.billboard ?? impostorBillboardOf(asset),
    impostorSize: existing?.impostorSize ?? (existing?.billboard ? undefined : asset.impostor?.size),
    // Which impostor the next bake makes: authored on the rule, so a re-sync keeps it.
    ...(existing?.impostorKind ? { impostorKind: existing.impostorKind } : {}),
    // Authored on the RULE like the impostor, not derived from the asset, so a re-sync must carry it.
    // Leaving it out silently cleared the inspector's own checkbox every time the button was pressed.
    castShadows: existing?.castShadows,
    // Authored on the rule as well: how each instance stands (upright, on the ground's normal, random).
    orientation: existing?.orientation,
    // `existing` is already migrated, so its density passes through untouched, but the unit marker must
    // still be stamped or the returned rule is re-divided on its next load.
    density: existing?.density ?? DEFAULT_FOLIAGE_DENSITY.mesh,
    densityUnit: FOLIAGE_DENSITY_UNIT,
    minScale: existing?.minScale ?? 0.8,
    maxScale: existing?.maxScale ?? 1.4,
    collision: existing?.collision ?? null,
  }
}

/** A foliage rule's billboard from the impostor a model asset carries, or null when it has none. */
export function impostorBillboardOf(asset: Pick<ModelAsset, 'impostor'>): TerrainFoliageRule['billboard'] {
  const imp = asset.impostor
  if (!imp) return null
  return { textureId: imp.textureId, distance: imp.distance, octahedral: imp.octahedral as any, textures: { normal: imp.normalId } } as TerrainFoliageRule['billboard']
}

// ---------------------------------------------------------------------------------------------------
// Resolving a rule's geometry from the model library
// ---------------------------------------------------------------------------------------------------

/** How {@link resolveFoliageRuleGeometry} reaches the libraries. Registered once by Studio. */
export type FoliageSourceResolver =
  (modelId: string) => { model: ModelAsset; library: ModelAsset[]; materials: MaterialAsset[] } | null

let sourceResolver: FoliageSourceResolver | null = null

/**
 * Give the foliage layer a way to look a model asset up by id.
 *
 * A module-level registration rather than a parameter threaded through
 * `parseTerrainMaterialAsset`/`applyTerrainMaterialToLayer` and their seven call sites — the same shape
 * `setGameHost` and `registerTemplates` already use for a cross-cutting dependency.
 */
export function registerFoliageSourceResolver(fn: FoliageSourceResolver | null): void {
  sourceResolver = fn
}

/**
 * Fill in a rule's prototype geometry from the model library, in place.
 *
 * A saved rule carries only its `modelId` and its authoring fields — the baked meshes are a DERIVED
 * cache and are no longer persisted, because storing them put a full copy of every tree in every terrain
 * material and a second copy in every scene blob that used one. This is where that cache is rebuilt, on
 * the way from a stored asset to a live `TerrainMaterial`.
 *
 * A rule that still carries embedded `models` (anything saved before this, and the shipped example
 * projects) is left exactly as it is — that is the legacy read path, and it costs nothing to keep.
 */
/** The prototype geometry of a mesh rule (rebuilt from its model asset if a save stripped it); [] for a texture rule. */
export function foliageRuleModels(rule: any): any[] {
  resolveFoliageRuleGeometry(rule)
  return rule?.models?.length ? rule.models : rule?.model ? [rule.model] : []
}

export function resolveFoliageRuleGeometry(rule: any): any {
  if (!rule || rule.kind !== 'mesh') return rule
  const modelId = rule.modelId ?? rule.meshId
  const source = modelId && sourceResolver ? sourceResolver(modelId) : null
  // The cull distance is the MODEL's (the rule only displays it), so it is re-read on every resolve.
  // It used to be copied once, when the rule was created: setting a grass model's cull to 20 m in the
  // model editor never reached the foliage, which went on drawing to wherever the stale copy said.
  if (source) rule.cullDistance = source.model.cullDistance ?? 0
  if (rule.models?.length || rule.model) return rule // already carries its geometry
  if (!source) return rule // the model was deleted; the layer keeps whatever it already had

  try {
    const models = flattenLevel(source.model.nodeJson, source.materials)
    if (!models.length) return rule
    // The library, not undefined: a LOD level is a REFERENCE to another model asset, so resolvedLods
    // needs it to find them — without it every level silently resolves to nothing.
    const lods = resolvedLods(source.model, source.library)
      .map(l => ({ models: flattenLevel(l.nodeJson, source.materials), distance: l.distance }))
      .filter(l => l.models.length > 0)
    rule.models = models
    if (lods.length) rule.lods = lods
  } catch {
    // A skinned or empty source throws in flattenLevel; leave the rule geometry-less rather than
    // half-populated, and the layer simply keeps its previous prototypes.
  }
  return rule
}

// ---- Plants added or swapped from a slot (features/terrainMaterials/FoliageSlot.tsx) ----------------------------

/**
 * A name for a new plant: `wanted` when no rule of the material has it (a plant deleted and added again keeps its
 * name, so the keep-off lists that name it still apply), else suffixed with how many rules there are.
 */
export function uniqueFoliageName(wanted: string, existing: readonly Pick<TerrainFoliageRule, 'name'>[]): string {
  return existing.some(r => r.name === wanted) ? `${wanted}_${existing.length}` : wanted
}

/** A new plant drawn with a library model (and its LOD levels), linked to it. */
export function newRuleFromModel(asset: ModelAsset, existing: readonly TerrainFoliageRule[],
                                 library?: ModelAsset[], materials?: MaterialAsset[]): TerrainFoliageRule {
  const rule = buildFoliageRuleFromModelAsset(asset, undefined, library, materials)
  rule.name = uniqueFoliageName(rule.name, existing)
  return rule
}

/** A new grass card: a billboard of `texture`, at the billboard density. */
export function newRuleFromTexture(texture: { id: string; name?: string }, existing: readonly TerrainFoliageRule[]): TerrainFoliageRule {
  return {
    // A billboard has no modelId to fall back on, so this id is what keeps its layer through a rename.
    id: cryptoRandomId(),
    kind: 'billboard',
    name: uniqueFoliageName(texture.name || texture.id, existing),
    textureId: texture.id,
    density: DEFAULT_FOLIAGE_DENSITY.billboard, densityUnit: FOLIAGE_DENSITY_UNIT,
    minScale: 0.8, maxScale: 1.4,
  }
}

/**
 * A new plant drawn with a model imported from a file, embedded in the rule (`model`: its Model.serialize()). Nothing
 * links it to a library asset, so its id is the only thing that keeps its layer through a rename.
 */
export function newRuleFromImported(model: any, name: string, existing: readonly TerrainFoliageRule[]): TerrainFoliageRule {
  return {
    id: cryptoRandomId(),
    kind: 'mesh', // rendering mode: real geometry, as opposed to 'billboard'
    name: uniqueFoliageName(name, existing),
    model,
    density: DEFAULT_FOLIAGE_DENSITY.mesh, densityUnit: FOLIAGE_DENSITY_UNIT,
    minScale: 0.8, maxScale: 1.4,
  }
}

/** What a plant is drawn with, for a swap. */
export type FoliageSource =
  | { kind: 'model'; asset: ModelAsset }
  | { kind: 'texture'; texture: { id: string; name?: string } }
  /** A model imported from a file: its Model.serialize() and the name it came with. */
  | { kind: 'imported'; model: any; name: string }

/**
 * The name a plant would have been given for what it is drawn with: its model asset's, its texture's (by name), or
 * its imported model's. A plant still called that was named automatically, so a swap renames it.
 */
export function foliageSourceName(rule: TerrainFoliageRule, library: readonly Pick<ModelAsset, 'id' | 'name'>[],
                                  textures: readonly { id: string; name: string }[]): string | undefined {
  if (rule.kind === 'billboard') return rule.textureId ? (textures.find(t => t.id === rule.textureId)?.name ?? rule.textureId) : undefined
  const modelId = rule.modelId ?? rule.meshId
  if (modelId) return library.find(m => m.id === modelId)?.name
  return undefined
}

/**
 * The plant `rule` drawn with something else. It stays the same plant: its id (so its scattered layer and every
 * placed instance), density, scale, orientation, shadows, wind and collider layer, and its name unless that was
 * still the old model's or texture's own. The impostor goes when the model changes (it is a picture of the old
 * one: bake again), and a collider is refitted to the new model, keeping its shape and layer.
 *
 * `refit` fits a collider of a shape to the new prototype (fitColliderToTrunk); `oldSourceName` is the name the
 * old model or texture had, to tell an automatic name from the user's.
 */
export function swapRuleSource(rule: TerrainFoliageRule, source: FoliageSource, opts: {
  library?: ModelAsset[]; materials?: MaterialAsset[]; oldSourceName?: string
  refit?: (models: any[], shape: Collision['shape']) => TerrainFoliageRule['collision'] | null
} = {}): TerrainFoliageRule {
  const keepName = !opts.oldSourceName || rule.name !== opts.oldSourceName
  const kept = {
    // The key its layer is filed under, made its id: a rule saved before rules had ids is filed under its model's
    // id, which a swap changes, so a fresh id would orphan everything it placed.
    id: rule.id ?? foliageRuleKey(rule),
    density: rule.density, densityUnit: FOLIAGE_DENSITY_UNIT,
    minScale: rule.minScale, maxScale: rule.maxScale,
    castShadows: rule.castShadows,
  }
  if (source.kind === 'texture') {
    return {
      ...kept,
      kind: 'billboard',
      name: keepName ? rule.name : (source.texture.name || source.texture.id),
      textureId: source.texture.id,
      windStrength: rule.windStrength, windStiffness: rule.windStiffness, windFlutter: rule.windFlutter,
    }
  }
  if (source.kind === 'imported') {
    const next: TerrainFoliageRule = {
      ...kept,
      kind: 'mesh',
      name: keepName ? rule.name : source.name,
      model: source.model,
      orientation: rule.orientation,
      collision: rule.collision ?? null,
    }
    if (rule.collision && opts.refit) next.collision = refitted(rule.collision, opts.refit([source.model], rule.collision.shape))
    return next
  }
  const sameModel = rule.modelId === source.asset.id
  // The rule passed as `existing` carries what the plant keeps; the impostor only when the model is the same.
  const base: TerrainFoliageRule = { ...rule, ...kept, billboard: sameModel ? rule.billboard : undefined, impostorSize: sameModel ? rule.impostorSize : undefined }
  const next = buildFoliageRuleFromModelAsset(source.asset, base, opts.library, opts.materials)
  next.name = keepName ? rule.name : source.asset.name
  if (!sameModel) {
    // A picture of the old model would stand in for the new one: the model's own impostor, if it has one, instead.
    next.billboard = impostorBillboardOf(source.asset)
    next.impostorSize = source.asset.impostor?.size
  }
  if (rule.collision && opts.refit && !sameModel) next.collision = refitted(rule.collision, opts.refit(next.models ?? [], rule.collision.shape))
  return next
}

type Collision = NonNullable<TerrainFoliageRule['collision']>

/** A collider fitted to a new model, on the layer the old one was on; the old one when nothing could be fitted. */
function refitted(old: Collision, fitted: TerrainFoliageRule['collision'] | null): Collision {
  if (!fitted) return old
  return old.layer !== undefined ? { ...fitted, layer: old.layer } : fitted
}

/**
 * A serialized landscape material (TerrainMaterialAsset.material) with the rule keyed `ruleKey` (foliageRuleKey)
 * patched, wherever it sits (the whole landscape, the Ground or a slot), or null when no rule has that key.
 * Copies only the lists on the way to the rule: a rule's baked prototype geometry is shared, never cloned.
 */
export function withFoliageRulePatched(material: any, ruleKey: string, patch: Partial<TerrainFoliageRule>): any | null {
  if (!material) return null
  let found = false
  const patchList = (list: any[] | undefined) => {
    if (!Array.isArray(list) || !list.some(r => r && foliageRuleKey(r) === ruleKey)) return list
    found = true
    return list.map(r => (r && foliageRuleKey(r) === ruleKey ? { ...r, ...patch } : r))
  }
  const next = { ...material }
  if ('foliageInclude' in material) next.foliageInclude = patchList(material.foliageInclude)
  if ('groundFoliageInclude' in material) next.groundFoliageInclude = patchList(material.groundFoliageInclude)
  if (Array.isArray(material.slots))
    next.slots = material.slots.map((s: any) => {
      const list = patchList(s?.foliageInclude)
      return list === s?.foliageInclude ? s : { ...s, foliageInclude: list }
    })
  return found ? next : null
}
