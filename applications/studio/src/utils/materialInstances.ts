// Material instances: a material asset that takes everything from a PARENT material asset except the properties it
// overrides. Pure JSON, no engine imports.
//
// An instance is an ordinary `MaterialAsset` in the materials library, with `instance` set and its `material` field
// MATERIALIZED -- the parent's serialized material with the overrides laid over it -- exactly as a template variant
// keeps its materialized nodeJson (templateVariants.ts). Everything downstream (applyMaterialAsset,
// resolveMaterialRefs, scene resync, hashing, publish, bundles) reads `material` and never needs to know instances
// exist; the overrides are only used to re-materialize when the parent changes and to tell what the instance changed.
//
// Keys are dotted paths over `Material.serialize()` JSON: `roughness`, `uvTiling`, `textures.normalMap`,
// `config.side`, a custom material's `properties.<uniform>` / `textures.<sampler>`, a water material's `look.<key>`.
// Arrays are values, never paths. The SERIALIZED names, not the live `Material.properties` names, which differ
// (`dispScale` is saved as `displacementScale`, `maskMap` as `mask`).

import type { MaterialAsset } from './materials'

/** Who an instance was made for: its name, and (for the migration) its deterministic id. */
export interface MaterialInstanceOwner {
  kind: 'model' | 'template' | 'scene' | 'node'
  id: string
  name: string
}

/** What makes a material asset an instance. */
export interface MaterialInstanceLink {
  /** The material asset this instance takes everything else from. Never an instance itself. */
  parentMaterialId: string
  /** Dotted key -> the instance's value. `null` = the instance cleared what the parent has (a texture slot). */
  overrides: Record<string, unknown>
  owner?: MaterialInstanceOwner
}

export type MaterialInstanceAsset = MaterialAsset & { instance: MaterialInstanceLink }

/** The extension an instance shows under in the explorer and on disk; its kind stays `material`. */
export const MATERIAL_INSTANCE_EXT = '.mati'

/**
 * What an instance can never change: the parent's always wins. The shading model and everything that decides the
 * shader (a custom material's source, mode and uniform declarations, the compiled WGSL), the kind of material, and
 * transparency -- the renderer picks a model's pass from its first material, so the sub-meshes of a merged model must
 * agree on it (src/graphics/modelMerge.ts `mergeBlocker`).
 */
const STRUCTURAL_ROOTS = new Set([
  'type', 'customMaterial', 'compiledWgsl', 'compiledWgslType', 'compiledWgslHash', 'renderMode', 'baseType',
  'fragmentSource', 'uniforms', 'waterMaterial', 'terrainMaterial',
])
// Foliage on a Blinn-Phong or Cel material (graphics/materialExtras.ts): PBR spells it in `type`, which is
// structural already, and every shading model keeps one rule. The other extras pick a shader VARIANT at draw time,
// as a height map does, so an instance may switch them.
const STRUCTURAL_KEYS = new Set(['config.transparent', 'extras.foliage', 'extras.foliage.on'])

/** True when `key` (or the object it sits in) is one an instance cannot change. */
export function isStructuralKey(key: string): boolean {
  if (STRUCTURAL_KEYS.has(key)) return true
  const root = key.split('.', 1)[0]
  return STRUCTURAL_ROOTS.has(root)
}

/** True when `key` is locked by `locked` (a parent's `lockedKeys`): itself, or anything under a locked object. */
export function isLockedKey(key: string, locked: readonly string[] | undefined): boolean {
  if (!locked?.length) return false
  for (const l of locked) if (key === l || key.startsWith(l + '.')) return true
  return false
}

export function isMaterialInstance(asset: MaterialAsset | null | undefined): asset is MaterialInstanceAsset {
  return !!asset && !!(asset as MaterialInstanceAsset).instance?.parentMaterialId
}

// --- JSON helpers -----------------------------------------------------------------------------------------------

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v) && !ArrayBuffer.isView(v)

/**
 * A deep, JSON-shaped copy: typed arrays become arrays, `undefined` members are dropped (as a JSON round trip drops
 * them), functions are dropped.
 */
export function plainJson<T = unknown>(value: T): T {
  if (ArrayBuffer.isView(value)) return Array.from(value as unknown as ArrayLike<number>) as unknown as T
  if (Array.isArray(value)) return value.map(v => plainJson(v)) as unknown as T
  if (isPlainObject(value)) {
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(value)) {
      if (v === undefined || typeof v === 'function') continue
      out[k] = plainJson(v)
    }
    return out as T
  }
  return value
}

/** Every leaf of a plain JSON object, by dotted key. Arrays and non-objects are leaves. */
function flatten(value: unknown, prefix = '', out = new Map<string, unknown>()): Map<string, unknown> {
  if (isPlainObject(value)) {
    for (const [k, v] of Object.entries(value)) flatten(v, prefix ? `${prefix}.${k}` : k, out)
    return out
  }
  if (prefix) out.set(prefix, value)
  return out
}

const isNil = (v: unknown) => v === undefined || v === null

/**
 * Equal as a material sees it: `undefined` and `null` are both "unset", and numbers within float32 noise are equal
 * (a value that went through a Float32Array on its way back must not read as an edit).
 */
export function sameValue(a: unknown, b: unknown): boolean {
  if (isNil(a) && isNil(b)) return true
  if (typeof a === 'number' && typeof b === 'number') {
    if (a === b) return true
    return Math.abs(a - b) <= 1e-6 * Math.max(1, Math.abs(a), Math.abs(b))
  }
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((v, i) => sameValue(v, b[i]))
  if (isPlainObject(a) && isPlainObject(b)) {
    const keys = new Set([...Object.keys(a), ...Object.keys(b)])
    for (const k of keys) if (!sameValue(a[k], b[k])) return false
    return true
  }
  return a === b
}

function setPath(target: Record<string, unknown>, key: string, value: unknown): void {
  const parts = key.split('.')
  let at: Record<string, unknown> = target
  for (let i = 0; i < parts.length - 1; i++) {
    const next = at[parts[i]]
    if (!isPlainObject(next)) at[parts[i]] = {}
    at = at[parts[i]] as Record<string, unknown>
  }
  const leaf = parts[parts.length - 1]
  if (value === null || value === undefined) delete at[leaf]
  else at[leaf] = plainJson(value)
}

function getPath(source: unknown, key: string): unknown {
  let at: unknown = source
  for (const part of key.split('.')) {
    if (!isPlainObject(at)) return undefined
    at = at[part]
  }
  return at
}

// --- Overrides ----------------------------------------------------------------------------------------------------

/**
 * What `edited` (a serialized material) changes from `parent`, as overrides: one entry per leaf that differs. A key
 * the parent sets and `edited` does not records `null` (cleared); structural keys are never recorded.
 */
export function diffMaterial(parent: unknown, edited: unknown): Record<string, unknown> {
  const a = flatten(plainJson(parent)), b = flatten(plainJson(edited))
  const out: Record<string, unknown> = {}
  for (const key of new Set([...a.keys(), ...b.keys()])) {
    if (isStructuralKey(key)) continue
    const va = a.get(key), vb = b.get(key)
    if (sameValue(va, vb)) continue
    out[key] = isNil(vb) ? null : vb
  }
  return out
}

/**
 * The instance's material: the parent's serialized material with every override that is neither structural nor
 * locked laid over it. Those two kinds stay in the record and are skipped here, so a lock lifted later brings the
 * instance's own value back.
 */
export function materialize(parent: unknown, overrides: Record<string, unknown> | undefined, locked?: readonly string[]): any {
  const out = plainJson(parent) as Record<string, unknown>
  for (const [key, value] of Object.entries(overrides ?? {})) {
    if (isStructuralKey(key) || isLockedKey(key, locked)) continue
    setPath(out, key, value)
  }
  return out
}

/** The overrides that are in effect: not structural, not locked by the parent. */
export function effectiveOverrides(overrides: Record<string, unknown> | undefined, locked?: readonly string[]): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(overrides ?? {}))
    if (!isStructuralKey(key) && !isLockedKey(key, locked)) out[key] = value
  return out
}

/** True when any of `keys` (or anything under one) is overridden. */
export function overridesAny(overrides: Record<string, unknown>, keys: readonly string[]): boolean {
  for (const k of Object.keys(overrides)) for (const key of keys) if (k === key || k.startsWith(key + '.')) return true
  return false
}

/**
 * `edited` with `keys` (and anything under them) put back to the parent's values: a revert. Structural keys always
 * come from the parent anyway.
 */
export function revertKeys(edited: unknown, parent: unknown, keys: readonly string[]): any {
  const out = plainJson(edited) as Record<string, unknown>
  const p = plainJson(parent)
  const flat = flatten(out)
  const parentFlat = flatten(p)
  for (const key of keys) {
    for (const k of new Set([...flat.keys(), ...parentFlat.keys()])) {
      if (k !== key && !k.startsWith(key + '.')) continue
      setPath(out, k, parentFlat.get(k) ?? null)
    }
    // A key the parent holds as a whole value (an array) under exactly this name.
    if (!flat.has(key) && parentFlat.has(key)) setPath(out, key, parentFlat.get(key))
  }
  return out
}

/** The parent's value of `key`, for a "Locked by …" read-out. */
export function parentValue(parent: unknown, key: string): unknown {
  return getPath(plainJson(parent), key)
}

// --- Records ------------------------------------------------------------------------------------------------------

/** Every instance of `parentId`, in library order. */
export function instancesOf(materials: readonly MaterialAsset[], parentId: string): MaterialInstanceAsset[] {
  return materials.filter((m): m is MaterialInstanceAsset => isMaterialInstance(m) && m.instance.parentMaterialId === parentId)
}

/**
 * The record `instance` becomes once its parent `parent` is as given: the same overrides, re-materialized. Returns
 * the SAME object when nothing changed, so a cascade can skip it.
 */
export function rematerialize(instance: MaterialInstanceAsset, parent: MaterialAsset): MaterialInstanceAsset {
  const material = materialize(parent.material, instance.instance.overrides, parent.lockedKeys)
  if (sameValue(plainJson(instance.material), material)) return instance
  return { ...instance, material, textureIds: textureIdsOfJson(material) }
}

/** An instance turned into a plain material: same material and everything else, no parent. */
export function flattenInstance(asset: MaterialAsset): MaterialAsset {
  if (!isMaterialInstance(asset)) return asset
  const { instance: _dropped, ...rest } = asset
  return rest
}

/** Every texture id a serialized material names (its `textures` object). */
export function textureIdsOfJson(material: any): string[] {
  const out = new Set<string>()
  const textures = material?.textures
  if (isPlainObject(textures)) for (const v of Object.values(textures)) if (typeof v === 'string' && v) out.add(v)
  return [...out]
}

/** "Bricks · Crate", or "Bricks Instance" with no owner; " 2", " 3"… until it is not in `taken`. */
export function instanceName(parentName: string, ownerName: string | undefined, taken: Iterable<string> = []): string {
  const used = new Set([...taken].map(n => n.toLowerCase()))
  const base = ownerName ? `${parentName} · ${ownerName}` : `${parentName} Instance`
  let name = base
  for (let i = 2; used.has(name.toLowerCase()); i++) name = `${base} ${i}`
  return name
}

/** A 32-hex id fixed by its inputs, so a migration run twice, or on two machines, makes the same instance. */
export function deterministicInstanceId(ownerKind: string, ownerId: string, parentId: string): string {
  const text = `material-instance:${ownerKind}:${ownerId}:${parentId}`
  let hex = ''
  for (const seed of [0x811c9dc5, 0x01000193, 0x9e3779b9, 0x85ebca6b]) {
    let h = seed >>> 0
    for (let i = 0; i < text.length; i++) {
      h ^= text.charCodeAt(i)
      h = Math.imul(h, 0x01000193) >>> 0
      h ^= h >>> 13
    }
    h = Math.imul(h ^ (h >>> 16), 0x85ebca6b) >>> 0
    hex += h.toString(16).padStart(8, '0')
  }
  return hex
}

/**
 * A new instance record of `parent`. `overrides` start it off (a "New instance" copies the slot's current ones).
 * No provenance: an instance is not what an asset source downloaded.
 */
export function buildInstanceAsset(parent: MaterialAsset, opts: {
  id: string
  name: string
  overrides?: Record<string, unknown>
  owner?: MaterialInstanceOwner
}): MaterialInstanceAsset {
  const overrides = plainJson(opts.overrides ?? {})
  const material = materialize(parent.material, overrides, parent.lockedKeys)
  return {
    id: opts.id,
    name: opts.name,
    material,
    textureIds: textureIdsOfJson(material),
    thumbnail: parent.thumbnail ?? '',
    instance: { parentMaterialId: parent.id, overrides, ...(opts.owner ? { owner: opts.owner } : {}) },
  }
}

/**
 * The record a save of an instance makes: what the user changed, measured against the parent AS IT WAS when the
 * editing began (`parentAtStart`), laid over the parent as it is NOW. A parent saved meanwhile is therefore taken in
 * for everything the instance did not touch (the 3-way of templateVariants `saveVariant`).
 */
export function saveInstance(instance: MaterialInstanceAsset, edited: unknown, parentAtStart: unknown, parentNow: MaterialAsset): MaterialInstanceAsset {
  const locked = parentNow.lockedKeys
  const overrides: Record<string, unknown> = {}
  // What the edit changed, except where the parent locks it: a locked row could not be edited, and a lock the parent
  // gained meanwhile wins.
  for (const [key, value] of Object.entries(diffMaterial(parentAtStart, edited)))
    if (!isLockedKey(key, locked)) overrides[key] = value
  // A locked key's own value stays recorded, dormant, for when the lock is lifted.
  for (const [key, value] of Object.entries(instance.instance.overrides))
    if (isLockedKey(key, locked)) overrides[key] = value
  const material = materialize(parentNow.material, overrides, parentNow.lockedKeys)
  return {
    ...instance,
    material,
    textureIds: textureIdsOfJson(material),
    instance: { ...instance.instance, overrides },
  }
}

/**
 * The record a write of `next` over `prev` stores. A writer that rebuilt the record from a live material
 * (buildMaterialAsset: the agent, a water edit) knows nothing of instances, so an instance stays one and what it
 * wrote becomes overrides of its parent. A write that carries `instance` (a rename, a thumbnail, an instance save)
 * is stored as is; so is any write to a plain material.
 */
export function resolveMaterialWrite(prev: MaterialAsset | undefined, next: MaterialAsset, parentOf: (id: string) => MaterialAsset | undefined): MaterialAsset {
  if (!isMaterialInstance(prev) || isMaterialInstance(next)) return next
  const parent = parentOf(prev.instance.parentMaterialId)
  if (!parent) return { ...next, instance: prev.instance }
  const saved = saveInstance(prev, next.material, parent.material, parent)
  return { ...saved, name: next.name, thumbnail: next.thumbnail || prev.thumbnail }
}
