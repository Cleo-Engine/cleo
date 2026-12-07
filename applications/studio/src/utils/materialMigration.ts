import type { Node } from 'cleo'
import {
  applyMaterialAsset, getMaterialIdsOf, LOD_MATERIAL_ID_VAR, LOD_MATERIAL_IDS_VAR, MATERIAL_ID_VAR, MATERIAL_IDS_VAR,
  takesMaterialInstances, type MaterialAsset,
} from './materials'
import {
  buildInstanceAsset, deterministicInstanceId, instanceName, isMaterialInstance, rematerialize,
  type MaterialInstanceAsset, type MaterialInstanceOwner,
} from './materialInstances'
import { clearOwnSlot, markOwnSlot, ownSlots, relinkLodLevels } from './copyMaterials'
import type { ModelAsset } from './models'
import type { Template } from './templates'

// Every model link becomes a material instance (the user's rule): a model that links a plain material wears an
// instance of it instead. New links do it as they are made (EngineContext linkMaterialToNode); this converts the links
// a project already has, when it opens:
//  - LIBRARIES, before anything indexes them: each model asset and template gets one instance per plain material it
//    links, owned by it ("Bricks · Crate"); every existing instance is re-materialized from its parent.
//  - SCENES, as each opens in the editor and before it is resynced: loose models get the scene's instance of each
//    plain material; a placed model copy that wears what its model asset gives it takes the model's instance, one that
//    wears something of its own gets the scene's and keeps it as its own (copyMaterials.ts).
//
// Instance ids are deterministic (owner + parent), so a run that is repeated -- the scene was not saved, or a second
// machine opens the same folder project -- makes the same instances rather than more of them. Only links to PLAIN
// materials are converted, so a run over migrated data changes nothing. A link left direct is still valid: an
// instance with no overrides looks exactly like its parent.

/** Material link variables a serialized node carries: the slot links and a generated LOD level's. */
const SLOT_VARS = [MATERIAL_ID_VAR, MATERIAL_IDS_VAR] as const
const LOD_VARS = [LOD_MATERIAL_ID_VAR, LOD_MATERIAL_IDS_VAR] as const
const LIST_VARS = new Set<string>([MATERIAL_IDS_VAR, LOD_MATERIAL_IDS_VAR])

/** The ids a serialized `variables` entry names: one, or a JSON list (holes kept as null). */
function idsOfVar(name: string, raw: unknown): (string | null)[] {
  if (typeof raw !== 'string' || !raw) return []
  if (!LIST_VARS.has(name)) return [raw]
  try {
    const list = JSON.parse(raw)
    return Array.isArray(list) ? list.map(x => (typeof x === 'string' ? x : null)) : []
  } catch { return [] }
}

function readVar(variables: any, name: string): unknown {
  const v = variables?.[name]
  return v && typeof v === 'object' ? v.value : v
}

function writeVar(variables: any, name: string, value: string): void {
  const v = variables[name]
  if (v && typeof v === 'object') v.value = value
  else variables[name] = { type: 'string', value }
}

/**
 * Every object holding `variables` anywhere in `json` (a node tree, a variant diff's merge patches and added
 * subtrees), in document order.
 */
function forEachVariables(json: unknown, visit: (variables: any) => void): void {
  if (!json || typeof json !== 'object') return
  if (Array.isArray(json)) { for (const x of json) forEachVariables(x, visit); return }
  const obj = json as Record<string, unknown>
  if (obj.variables && typeof obj.variables === 'object' && !Array.isArray(obj.variables)) visit(obj.variables)
  for (const [key, value] of Object.entries(obj)) {
    if (key === 'variables' || !value || typeof value !== 'object') continue
    // Vertex data and other typed payloads carry no links.
    if (ArrayBuffer.isView(value)) continue
    forEachVariables(value, visit)
  }
}

/** Every material id the slot links (and, with `lods`, the LOD level links) under `json` name. */
export function linkedMaterialIds(json: unknown, lods = true): Set<string> {
  const out = new Set<string>()
  forEachVariables(json, variables => {
    for (const name of lods ? [...SLOT_VARS, ...LOD_VARS] : SLOT_VARS)
      for (const id of idsOfVar(name, readVar(variables, name))) if (id) out.add(id)
  })
  return out
}

/** Rewrite every link under `json` through `map` (null = keep). Returns whether anything changed. */
export function rewriteMaterialLinks(json: unknown, map: (id: string) => string | null): boolean {
  let changed = false
  forEachVariables(json, variables => {
    for (const name of [...SLOT_VARS, ...LOD_VARS]) {
      const raw = readVar(variables, name)
      if (typeof raw !== 'string' || !raw) continue
      if (LIST_VARS.has(name)) {
        const ids = idsOfVar(name, raw)
        const next = ids.map(id => (id ? map(id) ?? id : id))
        if (next.some((id, i) => id !== ids[i])) { writeVar(variables, name, JSON.stringify(next)); changed = true }
      } else {
        const next = map(raw)
        if (next && next !== raw) { writeVar(variables, name, next); changed = true }
      }
    }
  })
  return changed
}

/**
 * Whether an asset is Cleo Creator's. A Creator MODEL's links are written by its sync -- which gives a foliage model
 * its own instance of each Creator material (creatorSync.ts) -- so the library pass leaves the model alone; and as the
 * sync runs after a scene or library opens, a copy of it whose model instance is not made yet keeps its direct link
 * (still valid: an instance with no overrides looks exactly like its parent) until the sync's rebuild relinks it.
 */
export const isCreatorAssetId = (id: string) => id.startsWith('cr_')

/** A link on a copy of Creator model `modelId` to Creator material `parentId`, whose model instance the sync makes. */
const awaitsCreatorSync = (modelId: string | undefined, parentId: string) =>
  !!modelId && isCreatorAssetId(modelId) && isCreatorAssetId(parentId)

export interface LibraryMigration {
  /** The materials library after the pass: instances re-materialized, new instances appended. */
  materials: MaterialAsset[]
  models: ModelAsset[]
  templates: Template[]
  /** How many instances were made, and how many assets now link them. */
  made: number
  relinked: number
}

/**
 * The library half of the migration (see the header). Pure: returns new arrays (the same objects where nothing
 * changed) and never touches its inputs.
 */
export function migrateLibraries(input: { materials: readonly MaterialAsset[]; models: readonly ModelAsset[]; templates: readonly Template[] }): LibraryMigration {
  const byId = new Map(input.materials.map(m => [m.id, m]))
  // Instances first: a parent edited outside Studio (a git pull) is taken in.
  const materials: MaterialAsset[] = input.materials.map(m => {
    if (!isMaterialInstance(m)) return m
    const parent = byId.get(m.instance.parentMaterialId)
    return parent && !isMaterialInstance(parent) ? rematerialize(m, parent) : m
  })
  for (const m of materials) byId.set(m.id, m)
  const taken = materials.map(m => m.name)
  let made = 0, relinked = 0

  /** The instance of `parentId` owned by `owner`, made if it is not there yet. Null for a link that is not a plain material. */
  const instanceFor = (parentId: string, owner: MaterialInstanceOwner): string | null => {
    const parent = byId.get(parentId)
    if (!parent || isMaterialInstance(parent)) return null
    const id = deterministicInstanceId(owner.kind, owner.id, parentId)
    if (!byId.has(id)) {
      const inst = buildInstanceAsset(parent, { id, name: instanceName(parent.name, owner.name, taken), owner })
      taken.push(inst.name)
      materials.push(inst)
      byId.set(id, inst)
      made++
    }
    return id
  }
  const isPlain = (id: string) => { const m = byId.get(id); return !!m && !isMaterialInstance(m) }

  // --- Model assets ---
  const models = input.models.map(asset => {
    if (isCreatorAssetId(asset.id)) return asset
    const plain = [...linkedMaterialIds(asset.nodeJson), ...(asset.lods ?? []).flatMap(l => [...linkedMaterialIds(l.nodeJson)])]
      .filter(isPlain)
    if (!plain.length) return asset
    const owner: MaterialInstanceOwner = { kind: 'model', id: asset.id, name: asset.name }
    const map = (id: string) => (isPlain(id) ? instanceFor(id, owner) : null)
    const nodeJson = structuredClone(asset.nodeJson)
    rewriteMaterialLinks(nodeJson, map)
    const lods = asset.lods?.map(l => {
      if (!l.nodeJson) return l
      const json = structuredClone(l.nodeJson)
      rewriteMaterialLinks(json, map)
      return { ...l, nodeJson: json }
    })
    relinked++
    return {
      ...asset, nodeJson,
      ...(lods ? { lods } : {}),
      materialIds: asset.materialIds.map(id => map(id) ?? id),
    }
  })
  const modelById = new Map(models.map(m => [m.id, m]))

  // --- Templates, bases before variants ---
  const order = [...input.templates].sort((a, b) => Number(!!a.variant) - Number(!!b.variant))
  const done = new Map<string, Template>()
  for (const tpl of order) {
    const plain = [...linkedMaterialIds(tpl.nodeJson)].filter(isPlain)
    if (!plain.length) { done.set(tpl.id, tpl); continue }
    const owner: MaterialInstanceOwner = { kind: 'template', id: tpl.id, name: tpl.name }
    // A model copy embedded in the template that wears its model asset's material takes the MODEL's instance, so an
    // edit to that instance still reaches the template's copies.
    const modelInstanceOf = (parentId: string, modelId: string | undefined): string | null => {
      const model = modelId ? modelById.get(modelId) : undefined
      if (!model) return null
      const id = deterministicInstanceId('model', model.id, parentId)
      return byId.has(id) ? id : null
    }
    const baseId = tpl.variant?.baseTemplateId
    // A variant inherits its base's links: the base's instance where the base links that material, unless the
    // variant's own changes (its diff) link it, which get the variant's.
    const ownInDiff = tpl.variant ? linkedMaterialIds(tpl.variant.diff) : new Set<string>()
    const baseOwned = (parentId: string): string | null => {
      if (!baseId) return null
      const id = deterministicInstanceId('template', baseId, parentId)
      return byId.has(id) ? id : null
    }
    const nodeJson = structuredClone(tpl.nodeJson)
    rewriteTemplateLinks(nodeJson, (parentId, modelId) => {
      if (!isPlain(parentId)) return null
      if (!ownInDiff.has(parentId)) {
        const inherited = baseOwned(parentId)
        if (inherited) return inherited
      }
      const fromModel = modelInstanceOf(parentId, modelId)
      if (fromModel) return fromModel
      return awaitsCreatorSync(modelId, parentId) ? null : instanceFor(parentId, owner)
    })
    let variant = tpl.variant
    if (variant) {
      const diff = structuredClone(variant.diff)
      rewriteMaterialLinks(diff, id => (isPlain(id) ? instanceFor(id, owner) : null))
      variant = { ...variant, diff }
    }
    relinked++
    done.set(tpl.id, { ...tpl, nodeJson, ...(variant ? { variant } : {}) })
  }
  const templates = input.templates.map(t => done.get(t.id) ?? t)
  return { materials, models, templates, made, relinked }
}

/** `rewriteMaterialLinks` over a template's tree, telling `map` which model asset (if any) each node's copy is of. */
function rewriteTemplateLinks(json: any, map: (parentId: string, modelId: string | undefined) => string | null, modelId?: string): void {
  if (!json || typeof json !== 'object') return
  const own = readVar(json.variables, '__modelId') ?? readVar(json.variables, '__meshId')
  const inModel = typeof own === 'string' && own ? own : modelId
  if (json.variables && typeof json.variables === 'object') {
    // This node only: its children are visited below with their own model context.
    const shallow = { variables: json.variables }
    rewriteMaterialLinks(shallow, id => map(id, inModel))
  }
  for (const child of Array.isArray(json.children) ? json.children : []) rewriteTemplateLinks(child, map, inModel)
}

// --- Scenes ----------------------------------------------------------------------------------------------------

export interface SceneMigrationContext {
  scene: { id: string; name: string }
  /** The library as it is now (after the library pass). */
  materialOf: (id: string) => MaterialAsset | undefined
  /** Add an instance (EngineContext createMaterialInstance with an explicit id): returns it, existing or new. */
  createInstance: (parent: MaterialAsset, opts: { id: string; owner: MaterialInstanceOwner }) => MaterialAsset | null
  /** The node's model copy root and its asset id, when it is inside a placed model copy (outside templates). */
  modelCopyOf: (node: Node) => { root: Node; modelId: string } | null
  /** True for a node inside a placed template copy, whose links come from its template. */
  inTemplateCopy: (node: Node) => boolean
}

/**
 * The scene half of the migration, on a live scene, before it is resynced. Returns how many slots were relinked.
 */
export function migrateSceneMaterialLinks(nodes: Iterable<Node>, ctx: SceneMigrationContext): number {
  let count = 0
  const sceneOwner: MaterialInstanceOwner = { kind: 'scene', id: ctx.scene.id, name: ctx.scene.name }
  for (const node of nodes) {
    if (!takesMaterialInstances(node) || ctx.inTemplateCopy(node)) continue
    const ids = getMaterialIdsOf(node)
    ids.forEach((id, slot) => {
      if (!id) return
      const parent = ctx.materialOf(id)
      if (!parent || isMaterialInstance(parent)) return
      const copy = ctx.modelCopyOf(node)
      // The copy wears what its model asset gives it: the model's instance, which its rebuild gives it anyway.
      const modelsOwn = copy ? ctx.materialOf(deterministicInstanceId('model', copy.modelId, id)) : undefined
      let target: MaterialAsset | null | undefined = modelsOwn
      let own = false
      if (!target) {
        if (awaitsCreatorSync(copy?.modelId, id)) return
        target = ctx.createInstance(parent, { id: deterministicInstanceId('scene', ctx.scene.id, id), owner: sceneOwner })
        // Inside a copy, a material its model does not give it is the copy's own: kept through rebuilds.
        own = !!copy
      }
      if (!target || !applyMaterialAsset(node, target, slot)) return
      if (own) markOwnSlot(node, slot)
      count++
    })
  }
  return count
}

/**
 * Copies of Creator models that a scene migration from before the sync made model instances gave a SCENE instance of
 * the Creator material, kept as the copy's own: each such slot, when that instance changes nothing and the model's
 * own instance now exists, wears the model's instead and is no longer the copy's own -- so it follows the model again.
 * A scene instance the user edited is a choice and stays. `modelId` limits it to copies of one model. Returns how many
 * slots moved.
 */
export function relinkCreatorCopies(nodes: Iterable<Node>, ctx: Pick<SceneMigrationContext, 'materialOf' | 'modelCopyOf' | 'inTemplateCopy'>,
                                    modelId?: string): number {
  let count = 0
  for (const node of nodes) {
    const slots = ownSlots(node)
    if (!slots.length || ctx.inTemplateCopy(node)) continue
    const copy = ctx.modelCopyOf(node)
    if (!copy || !isCreatorAssetId(copy.modelId) || (modelId && copy.modelId !== modelId)) continue
    const ids = getMaterialIdsOf(node)
    for (const slot of slots) {
      const current = ids[slot] ? ctx.materialOf(ids[slot]!) : undefined
      if (!isMaterialInstance(current) || current.instance.owner?.kind !== 'scene') continue
      if (Object.keys(current.instance.overrides ?? {}).length) continue
      const parentId = current.instance.parentMaterialId
      if (!isCreatorAssetId(parentId)) continue
      const target = ctx.materialOf(deterministicInstanceId('model', copy.modelId, parentId))
      if (!target || !applyMaterialAsset(node, target, slot)) continue
      clearOwnSlot(node, slot)
      relinkLodLevels(copy.root, current.id, target)
      count++
    }
  }
  return count
}

export type { MaterialInstanceAsset }
