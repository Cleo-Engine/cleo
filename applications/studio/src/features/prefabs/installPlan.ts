import { DEFAULT_INPUT_MAP, cloneInputMap, featureById, listScriptImports, type InputMap } from 'cleo'
import { stableHexId } from 'cleo/core/math'
import { deepClone } from '@cleo/app-kit/utils/deepClone'
import type { BundleAudio, BundleData, BundleLibraries, BundleTexture } from '../../utils/bundle'
import type { Remaps } from '../../utils/bundleMerge'
import { regenerateIds } from '../../utils/nodeSubtree'
import { moduleIdOfVfsPath, rewriteImportsForMoves } from '../../utils/scriptGraph'
import { upgradeScriptVar, type ScriptVarSchema } from '../../utils/scripts'
import { materializeVariant } from '../../utils/templateVariants'
import { dirOf, isUnder, stemOf, withAncestors, type VfsIndex } from '../../utils/vfs'
import type { AssetProvenance } from '../assetSources/types'
import {
  INSTALL_ORDER, PACK_KINDS, REMAP_OF, assetKeyOf, emptyRemaps, isRandomId, recordsOf, remapRecord,
  type AnyRecord, type PackKind,
} from './libraries'
import { compareVersions, satisfiesRange, validatePrefabManifest, type PrefabInputMap, type PrefabManifest, type PrefabStamp } from './manifest'
import { contentHash, prefabRoot } from './pack'

// The installer's plan: what dropping a prefab (and the kits it builds on) does to a project, worked out before
// anything is touched, so the browser can show it and the live apply (applyInstall.ts) is a plain list of adds.
// Pure: the unit tests drive it with plain records.
//
// Rules, in the order they are decided:
// - An asset the prefab installed before (stamped with its id and key) stays where it is. If the prefab's copy of it
//   has not changed, nothing happens; if it has and the project's copy is untouched (its hash is the one installed),
//   it is replaced; if the project's copy was edited, it is KEPT and the plan says so. Edits are never overwritten.
// - A new asset keeps the prefab's id when the project has none of that id. A byte asset (image, audio) with the same
//   bytes already there is reused; a record that is an earlier install of it which lost its stamp is reused when
//   unchanged. Anything else of that id is someone else's: the asset gets an id derived from the prefab and its key.
// - New assets go under /Prefabs/<folder>. When any of their paths is taken by an asset that is not this prefab's,
//   the WHOLE prefab moves to /Prefabs/<folder> (2), and its scripts' imports follow: files are never renamed one by
//   one, which would break the `@/` imports and the rule that a base class's file is named as its class.
// - Imports are rewritten from the canonical paths the pack names (its own, and its kits') to where those scripts
//   really are in the project.
// - A new template whose name another template already has is renamed "<Name> (<Prefab>)", and the template names
//   the prefab's script fields hold follow (templates are found by name at runtime).
// - Input actions the prefab reads that the project lacks are added to its map; an action the project already has is
//   left exactly as the project binds it.

export interface PackToInstall {
  readonly manifest: PrefabManifest
  readonly bundle: Pick<BundleData, 'libraries' | 'vfs' | 'textures' | 'audio'>
  /** The source that served it (AssetSource.id), for the stamps. */
  readonly sourceId?: string
}

/** What the planner needs of the project. */
export interface InstallTarget {
  readonly libraries: Partial<BundleLibraries>
  readonly vfs: VfsIndex
  /** The project's input map, null for the engine default. */
  readonly inputMap: InputMap | null
  readonly disabledFeatures?: readonly string[]
  /** Stored image bytes by id: size and type, to tell an identical image from another of the same id. */
  readonly textures?: ReadonlyMap<string, { size: number; mime: string }>
  readonly audio?: ReadonlyMap<string, { size: number; mime: string }>
}

export interface PlannedAsset {
  readonly kind: PackKind
  readonly op: 'add' | 'update'
  /** The record to write, stamped. */
  readonly record: AnyRecord
  /** Its folder-index path: where a new one is filed, where an updated one already is. */
  readonly path: string
}

export interface PackPlan {
  readonly id: string
  readonly name: string
  readonly version: string
  /** `install`: not in the project yet. `update`: an older version is. `current`: this version (or a newer one) is. */
  readonly status: 'install' | 'update' | 'current'
  readonly previous?: string
  /** The folder its new assets go in. */
  readonly root: string
}

export interface PrefabInstallPlan {
  readonly packs: readonly PackPlan[]
  /** In the order they must be added: what a record names comes before it. */
  readonly assets: readonly PlannedAsset[]
  /** Installed assets the project edited, kept as they are although the prefab changed them. */
  readonly kept: readonly { kind: PackKind; id: string; name: string; prefab: string }[]
  /** Image and audio bytes to register, under their ids in the project. */
  readonly textures: readonly BundleTexture[]
  readonly audio: readonly BundleAudio[]
  /** Folders to create. */
  readonly folders: readonly string[]
  /** The input map after the install, or null when it does not change. */
  readonly inputMap: InputMap | null
  /** Actions added (`Gameplay/Crouch`), actions left as the project has them although the prefab's differ in kind. */
  readonly inputAdded: readonly string[]
  readonly inputConflicts: readonly string[]
  /** Disabled project features to turn back on. */
  readonly features: readonly string[]
  /** Templates renamed because their name was taken. */
  readonly renamed: readonly { from: string; to: string; prefab: string }[]
  /** `<prefab id>/<kind>:<key>` -> the asset's id in the project afterwards. */
  readonly ids: ReadonlyMap<string, string>
  readonly warnings: readonly string[]
}

/** `<prefab id>/<kind>:<key>`: how the plan and the stamps index a prefab's assets (an image and its texture share a key). */
export const stampKeyOf = (prefabId: string, kind: string, key: string) => `${prefabId}/${kind}:${key}`

/** The id the prefab's asset `key` (a template, unless `kind` says otherwise) has in the project once `plan` is applied. */
export const plannedIdOf = (plan: Pick<PrefabInstallPlan, 'ids'>, prefabId: string, key: string, kind: PackKind = 'template') =>
  plan.ids.get(stampKeyOf(prefabId, kind, key))

/** Whether applying the plan changes anything. */
export const planChangesNothing = (plan: PrefabInstallPlan) =>
  !plan.assets.length && !plan.textures.length && !plan.audio.length && !plan.inputMap && !plan.features.length

// ---------------------------------------------------------------------------------------------------
// Input
// ---------------------------------------------------------------------------------------------------

/**
 * `wanted` merged into `map`: actions the map lacks are added with the prefab's bindings, a map it lacks is added;
 * an action it has is never changed. A binding already used by another action of the same map is reported.
 */
export function mergeInputActions(map: InputMap | null, wanted: readonly PrefabInputMap[]): {
  next: InputMap | null; added: string[]; conflicts: string[]; warnings: string[]
} {
  const added: string[] = [], conflicts: string[] = [], warnings: string[] = []
  if (!wanted.length) return { next: null, added, conflicts, warnings }
  const next = cloneInputMap((map ?? DEFAULT_INPUT_MAP) as InputMap)
  for (const want of wanted) {
    let home = next.maps.find(m => m.name === want.map)
    if (!home) { home = { name: want.map, enabled: true, actions: [] }; next.maps.push(home) }
    const used = new Map<string, string>()
    for (const a of home.actions) for (const b of a.bindings) used.set(JSON.stringify([b.source, b.part ?? null, b.modifiers ?? []]), a.name)
    for (const action of want.actions) {
      const have = home.actions.find(a => a.name === action.name)
      if (have) {
        if (have.kind !== action.kind) conflicts.push(`${want.map}/${action.name}`)
        continue
      }
      home.actions.push(deepClone(action))
      added.push(`${want.map}/${action.name}`)
      for (const b of action.bindings) {
        const other = used.get(JSON.stringify([b.source, b.part ?? null, b.modifiers ?? []]))
        if (other && other !== action.name) warnings.push(`${action.name} shares a key or button with ${other} in ${want.map}.`)
      }
    }
  }
  return { next: added.length ? next : null, added, conflicts, warnings }
}

// ---------------------------------------------------------------------------------------------------
// Ordering
// ---------------------------------------------------------------------------------------------------

/** `items` so that each comes after the ones `deps` names (among them): a depth-first post-order, cycles broken. */
function topological<T>(items: readonly T[], keyOf: (t: T) => string, deps: (t: T) => readonly string[]): T[] {
  const byKey = new Map(items.map(t => [keyOf(t), t]))
  const out: T[] = [], state = new Map<string, 1 | 2>()
  const visit = (t: T) => {
    const k = keyOf(t)
    if (state.get(k)) return
    state.set(k, 1)
    for (const d of deps(t)) { const dt = byKey.get(d); if (dt && state.get(d) !== 1) visit(dt) }
    state.set(k, 2)
    out.push(t)
  }
  for (const t of items) visit(t)
  return out
}

function templateDeps(rec: AnyRecord): string[] {
  const out: string[] = []
  if (rec.variant?.baseTemplateId) out.push(rec.variant.baseTemplateId)
  const walk = (n: any) => {
    if (!n || typeof n !== 'object') return
    const t = n.variables?.__templateId?.value
    if (typeof t === 'string') out.push(t)
    for (const c of Array.isArray(n.children) ? n.children : []) walk(c)
  }
  walk(rec.nodeJson)
  return out
}

// ---------------------------------------------------------------------------------------------------
// Template names
// ---------------------------------------------------------------------------------------------------

const isTemplateNameField = (v: ScriptVarSchema) => {
  const t: any = upgradeScriptVar(v).type
  const inner = t?.kind === 'list' ? t.of : t
  return inner?.kind === 'name' && inner.name === 'template'
}

const renameIn = (value: unknown, names: ReadonlyMap<string, string>): unknown =>
  typeof value === 'string' ? (names.get(value) ?? value)
    : Array.isArray(value) ? value.map(v => (typeof v === 'string' ? (names.get(v) ?? v) : v)) : value

/** A script's source with the template names its `TemplateName` fields default to renamed. */
export function renameTemplateDefaults(source: string, names: ReadonlyMap<string, string>): string {
  if (!names.size) return source
  return source.split('\n').map(line => {
    if (!/\bTemplateName\b/.test(line)) return line
    let out = line
    for (const [from, to] of names) {
      const esc = from.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      out = out.replace(new RegExp(`(['"])${esc}\\1`, 'g'), (_m, q: string) => `${q}${to.replace(/\\/g, '\\\\').replace(new RegExp(q, 'g'), '\\' + q)}${q}`)
    }
    return out
  }).join('\n')
}

// ---------------------------------------------------------------------------------------------------
// The plan
// ---------------------------------------------------------------------------------------------------

type Op = 'add' | 'update' | 'same' | 'kept' | 'reuse'

/**
 * A skeleton as its kit installed it: only the clips the kit itself put on it (`prefabId`'s), and only the postures for
 * its own source skeletons; the rest unlinked.
 */
function withKitClipsOnly(rig: AnyRecord, prefabId: string, records: ReadonlyMap<string, AnyRecord>): AnyRecord {
  const ids = (rig.animationIds ?? []) as string[]
  const out: AnyRecord = { ...rig, animationIds: ids.filter(a => records.get(assetKeyOf('animation', a))?.prefab?.id === prefabId) }
  if (rig.retargetPostures) {
    const kept = Object.fromEntries(Object.entries(rig.retargetPostures as Record<string, unknown>)
      .filter(([source]) => records.get(assetKeyOf('rig', source))?.prefab?.id === prefabId))
    if (Object.keys(kept).length) out.retargetPostures = kept
    else delete out.retargetPostures
  }
  return out
}

/**
 * The plan for installing `packs` (kits first: each pack's requirements must come before it in the list or be in the
 * project already). Throws when a pack's manifest is broken or a requirement is missing.
 */
export function planPrefabInstall(packs: readonly PackToInstall[], target: InstallTarget, opts: { now?: number } = {}): PrefabInstallPlan {
  const now = opts.now ?? Date.now()
  // The project as the plan builds it up, so a later pack sees an earlier one's assets.
  const records = new Map<string, AnyRecord>()
  const stamps = new Map<string, { kind: PackKind; id: string }>()
  const pathOf = new Map<string, string>()
  const ownerOfPath = new Map<string, string>()
  for (const kind of PACK_KINDS) for (const rec of recordsOf(target.libraries, kind)) {
    records.set(assetKeyOf(kind, rec.id), rec)
    if (rec.prefab) stamps.set(stampKeyOf(rec.prefab.id, kind, rec.prefab.key), { kind, id: rec.id })
  }
  for (const e of target.vfs.entries) { pathOf.set(assetKeyOf(e.kind, e.assetId), e.path); ownerOfPath.set(e.path, assetKeyOf(e.kind, e.assetId)) }
  const templateNames = new Set((target.libraries.templates ?? []).map(t => t.name))
  const versions = new Map<string, string>()
  for (const rec of records.values()) if (rec.prefab) {
    const v = versions.get(rec.prefab.id)
    if (!v || compareVersions(rec.prefab.version, v) > 0) versions.set(rec.prefab.id, rec.prefab.version)
  }

  const out = {
    packs: [] as PackPlan[], assets: [] as PlannedAsset[], kept: [] as PrefabInstallPlan['kept'][number][],
    textures: [] as BundleTexture[], audio: [] as BundleAudio[], folders: new Set<string>(),
    inputs: [] as PrefabInputMap[], features: new Set<string>(), renamed: [] as PrefabInstallPlan['renamed'][number][],
    ids: new Map<string, string>(), warnings: [] as string[],
  }

  for (const pack of packs) {
    const m = pack.manifest
    const problems = validatePrefabManifest(m)
    if (problems.length) throw new Error(`${m?.name ?? 'The prefab'} cannot be installed: ${problems[0]}`)
    for (const r of m.requires ?? []) {
      const have = versions.get(r.id)
      if (!have) throw new Error(`${m.name} needs ${r.name ?? r.id}, which is not installed.`)
      if (!satisfiesRange(have, r.range)) out.warnings.push(`${m.name} was made for ${r.name ?? r.id} ${r.range}; the project has ${have}.`)
    }
    const previous = versions.get(m.id)
    const status: PackPlan['status'] = !previous ? 'install' : compareVersions(previous, m.version) < 0 ? 'update' : 'current'
    if (previous && compareVersions(previous, m.version) > 0)
      out.warnings.push(`The project has ${m.name} ${previous}, newer than ${m.version}: nothing of it is changed.`)

    const packRecs = new Map<string, AnyRecord>()
    for (const kind of PACK_KINDS) for (const rec of recordsOf(pack.bundle.libraries, kind)) packRecs.set(assetKeyOf(kind, rec.id), rec)
    const payload = new Map((pack.bundle.textures ?? []).map(t => [t.id, t]))
    const sound = new Map((pack.bundle.audio ?? []).map(a => [a.id, a]))

    // --- what happens to each asset, and its id ------------------------------------------------------------
    const ops = new Map<string, { op: Op; id: string }>()
    const newer = status === 'current' && previous && compareVersions(previous, m.version) > 0
    for (const c of m.contents) {
      const kind = c.kind as PackKind
      const where = stamps.get(stampKeyOf(m.id, kind, c.key))
      if (where) {
        const ex = records.get(assetKeyOf(where.kind, where.id))!
        // An edit that is what the new version has (the fix made in the project first) is no edit to keep. Nor are
        // clips linked to a kit's skeleton, by the user, by another prefab or in the project a prefab is made in:
        // without them it is as installed, so the update replaces it and keeps them (below).
        const now = contentHash(kind, ex)
        const untouched = now === ex.prefab!.installed
          || (kind === 'rig' && contentHash(kind, withKitClipsOnly(ex, m.id, records)) === ex.prefab!.installed)
        const op: Op = newer || ex.prefab!.hash === c.hash ? 'same'
          : !untouched && now !== c.hash ? 'kept' : 'update'
        ops.set(`${kind}:${c.key}`, { op, id: where.id })
        if (op === 'kept') out.kept.push({ kind, id: where.id, name: ex.name ?? where.id, prefab: m.name })
        continue
      }
      const ex = records.get(assetKeyOf(kind, c.key))
      if (!ex) { ops.set(`${kind}:${c.key}`, { op: 'add', id: c.key }); continue }
      const bytes = kind === 'image' ? payload.get(c.key) : kind === 'audioSource' ? sound.get(c.key) : undefined
      const stored = kind === 'image' ? target.textures?.get(c.key) : kind === 'audioSource' ? target.audio?.get(c.key) : undefined
      if (bytes && stored && stored.size === bytes.bytes.byteLength && stored.mime === bytes.mime) { ops.set(`${kind}:${c.key}`, { op: 'reuse', id: c.key }); continue }
      if (!bytes && isRandomId(c.key) && !ex.prefab && contentHash(kind, ex) === c.hash) { ops.set(`${kind}:${c.key}`, { op: 'reuse', id: c.key }); continue }
      let id = stableHexId(`prefab/${m.id}/${c.key}`), n = 2
      while (records.has(assetKeyOf(kind, id))) id = stableHexId(`prefab/${m.id}/${c.key}/${n++}`)
      ops.set(`${kind}:${c.key}`, { op: 'add', id })
    }
    const opOf = (c: { kind: string; key: string }) => ops.get(`${c.kind}:${c.key}`)!

    // --- the folder: the whole prefab moves when any new path is someone else's -------------------------------
    const canonical = prefabRoot(m.folder)
    let root = canonical
    for (let n = 2; ; n++) {
      const clash = m.contents.some(c => {
        if (opOf(c).op !== 'add') return false
        const owner = ownerOfPath.get(root + c.path)
        return owner !== undefined && records.get(owner)?.prefab?.id !== m.id
      }) || [...ownerOfPath].some(([path, owner]) => isUnder(path, root) && !!records.get(owner)?.prefab && records.get(owner)!.prefab!.id !== m.id)
      if (!clash) break
      root = `${canonical} (${n})`
    }
    if (root !== canonical && m.contents.some(c => opOf(c).op === 'add'))
      out.warnings.push(`${prefabRoot(m.folder)} holds other files, so ${m.name} goes in ${root}.`)

    // --- id remaps: the pack names its own assets and its kits' by their keys ---------------------------------
    const r: Remaps = emptyRemaps()
    for (const c of m.contents) { const { id } = opOf(c); if (id !== c.key) r[REMAP_OF[c.kind as PackKind]].set(c.key, id) }
    const kitIds = new Set((m.requires ?? []).map(q => q.id))
    for (const [stampKey, where] of stamps) {
      const slash = stampKey.indexOf('/')
      if (!kitIds.has(stampKey.slice(0, slash))) continue
      const key = stampKey.slice(stampKey.indexOf(':', slash) + 1)
      if (key !== where.id) r[REMAP_OF[where.kind]].set(key, where.id)
    }

    // --- imports: from the canonical paths the pack names to where those scripts are ----------------------------
    const moved = new Map<string, string>()
    const canonicalModule = new Map<string, string>()
    const actualModule = new Map<string, string>()
    for (const c of m.contents) if (c.kind === 'script') {
      const { op, id } = opOf(c)
      const from = moduleIdOfVfsPath(canonical + c.path)
      const to = op === 'add' ? moduleIdOfVfsPath(root + c.path) : moduleIdOfVfsPath(pathOf.get(assetKeyOf('script', id)) ?? canonical + c.path)
      canonicalModule.set(id, from); actualModule.set(id, to)
      if (from !== to) moved.set(from, to)
    }
    for (const [stampKey, where] of stamps) {
      if (where.kind !== 'script' || !kitIds.has(stampKey.slice(0, stampKey.indexOf('/')))) continue
      const rec = records.get(assetKeyOf('script', where.id))!
      const from = moduleIdOfVfsPath(rec.prefab!.path)
      const to = moduleIdOfVfsPath(pathOf.get(assetKeyOf('script', where.id)) ?? rec.prefab!.path)
      canonicalModule.set(where.id, from); actualModule.set(where.id, to)
      if (from !== to) moved.set(from, to)
    }
    const rewrite = (source: string, scriptId: string | undefined) =>
      moved.size ? rewriteImportsForMoves(source, scriptId ? canonicalModule.get(scriptId) : undefined, scriptId ? actualModule.get(scriptId) : undefined, moved) : source

    // --- template names ----------------------------------------------------------------------------------------
    const names = new Map<string, string>()
    for (const c of m.contents) if (c.kind === 'template' && opOf(c).op === 'add') {
      const name = packRecs.get(assetKeyOf('template', c.key))?.name
      if (!name || !templateNames.has(name)) { if (name) templateNames.add(name); continue }
      let next = `${name} (${m.name})`, n = 2
      while (templateNames.has(next)) next = `${name} (${m.name} ${n++})`
      templateNames.add(next)
      names.set(name, next)
      out.renamed.push({ from: name, to: next, prefab: m.name })
    }
    // The fields that hold template names: the pack's own scripts' and the project's (kits').
    const nameFields = new Map<string, Set<string>>()
    const fieldsOf = (scriptId: string) => {
      let set = nameFields.get(scriptId)
      if (set) return set
      const s = packRecs.get(assetKeyOf('script', [...r.script].find(([, v]) => v === scriptId)?.[0] ?? scriptId)) ?? records.get(assetKeyOf('script', scriptId))
      set = new Set(((s?.variables ?? []) as ScriptVarSchema[]).filter(isTemplateNameField).map(v => v.name))
      nameFields.set(scriptId, set)
      return set
    }
    const renameNodes = (node: any) => {
      if (!node || typeof node !== 'object') return
      const sid = node.variables?.__scriptId?.value
      if (names.size && typeof sid === 'string' && node.scriptVars && typeof node.scriptVars === 'object')
        for (const f of fieldsOf(sid)) if (f in node.scriptVars) node.scriptVars[f] = renameIn(node.scriptVars[f], names)
      for (const child of Array.isArray(node.children) ? node.children : []) renameNodes(child)
    }

    // --- the records ---------------------------------------------------------------------------------------------
    const credits = new Map<string, NonNullable<PrefabManifest['credits']>[number]>()
    for (const cr of m.credits ?? []) for (const key of cr.assets) credits.set(key, cr)
    const planned = new Map<string, PlannedAsset>()
    const byKind = new Map<PackKind, typeof m.contents[number][]>()
    for (const c of m.contents) { const k = c.kind as PackKind; byKind.set(k, [...(byKind.get(k) ?? []), c]) }
    const ordered: typeof m.contents[number][] = []
    for (const kind of INSTALL_ORDER) {
      const list = byKind.get(kind) ?? []
      if (kind === 'script') ordered.push(...topological(list, c => moduleIdOfVfsPath(canonical + c.path), c => {
        const rec = packRecs.get(assetKeyOf('script', c.key))
        return rec ? listScriptImports(rec.source, moduleIdOfVfsPath(canonical + c.path)) : []
      }))
      else if (kind === 'template') ordered.push(...topological(list, c => c.key, c => templateDeps(packRecs.get(assetKeyOf('template', c.key)) ?? { id: c.key })))
      else ordered.push(...list)
    }

    for (const c of ordered) {
      const kind = c.kind as PackKind
      const { op, id } = opOf(c)
      out.ids.set(stampKeyOf(m.id, kind, c.key), id)
      if (op !== 'add' && op !== 'update') continue
      const source = packRecs.get(assetKeyOf(kind, c.key))
      const bytes = kind === 'image' ? payload.get(c.key) : kind === 'audioSource' ? sound.get(c.key) : undefined
      const rec: AnyRecord = source ? deepClone(source) : bareRecord(kind, c, bytes, now)
      rec.id = id
      remapRecord(kind, rec, r)
      const existing = op === 'update' ? records.get(assetKeyOf(kind, id)) : undefined
      // A skeleton keeps the clips linked to it that are not the kit's own (other prefabs' rigLinks, the user's): an
      // update of the kit is no reason to take them away. The kit's own are its new list.
      if (kind === 'rig' && existing) {
        const ids: string[] = [...(rec.animationIds ?? [])]
        for (const a of (existing.animationIds ?? []) as string[]) {
          const clip = records.get(assetKeyOf('animation', a))
          if (clip && clip.prefab?.id !== m.id && !ids.includes(a)) ids.push(a)
        }
        rec.animationIds = ids
        // And the postures it gives clips from other source skeletons than the kit's own.
        for (const [source, posture] of Object.entries((existing.retargetPostures ?? {}) as Record<string, unknown>)) {
          const src = records.get(assetKeyOf('rig', source))
          if (src && src.prefab?.id !== m.id && !(rec.retargetPostures && source in rec.retargetPostures))
            rec.retargetPostures = { ...(rec.retargetPostures ?? {}), [source]: posture }
        }
      }
      if (kind === 'script') rec.source = renameTemplateDefaults(rewrite(rec.source, id), names)
      if (kind === 'script' && names.size) rec.variables = (rec.variables ?? []).map((v: ScriptVarSchema) =>
        isTemplateNameField(v) ? { ...v, default: renameIn(v.default, names) } : v)
      if (kind === 'template') {
        if (rec.name && names.has(rec.name)) rec.name = names.get(rec.name)
        if (existing) rec.name = existing.name
        renameNodes(rec.nodeJson)
        if (rec.variant?.diff?.scripts) for (const [p, s] of Object.entries(rec.variant.diff.scripts as Record<string, string | null>))
          if (typeof s === 'string') rec.variant.diff.scripts[p] = rewrite(s, undefined)
        if (rec.variant?.diff?.added) for (const a of rec.variant.diff.added) renameNodes(a.node)
        if (id !== c.key) {
          // A template on a new id needs node ids of its own: ids are unique across templates.
          if (rec.variant) {
            const base = planned.get(assetKeyOf('template', rec.variant.baseTemplateId))?.record ?? records.get(assetKeyOf('template', rec.variant.baseTemplateId))
            if (base) Object.assign(rec, materializeVariant(base as any, id, rec.variant.diff))
          } else {
            const map = new Map<string, string>()
            regenerateIds(rec.nodeJson, map)
            rec.scripts = Object.fromEntries(Object.entries(rec.scripts ?? {}).map(([nid, s]) => [map.get(nid) ?? nid, s]))
          }
        }
        // Each node's copy of its script, rewritten like the script.
        const nodes = new Map<string, any>()
        const walk = (n: any) => { if (n?.id) nodes.set(n.id, n); for (const ch of Array.isArray(n?.children) ? n.children : []) walk(ch) }
        walk(rec.nodeJson)
        rec.scripts = Object.fromEntries(Object.entries(rec.scripts ?? {}).map(([nid, s]) => {
          const sid = nodes.get(nid)?.variables?.__scriptId?.value
          return [nid, typeof s === 'string' ? renameTemplateDefaults(rewrite(s, sid), names) : s]
        }))
      }
      // Art someone else made says so the way a download does (features/assetSources/credits.ts): one credit each,
      // keyed by the prefab AND the credit, so a published application's CREDITS.txt names every author it ships.
      const credit = credits.get(c.key)
      if (credit && !rec.provenance) rec.provenance = {
        sourceId: pack.sourceId ?? 'prefab', sourceName: m.name, kind: 'prefab', assetId: `${m.id}/${credit.id}`, name: credit.title,
        variant: m.version, pageUrl: credit.url, license: credit.license, authors: credit.authors, downloadedAt: now, part: credit.id,
      } satisfies AssetProvenance
      const stamp: PrefabStamp = {
        id: m.id, name: m.name, version: m.version, key: c.key, path: canonical + c.path, hash: c.hash, installed: '',
        ...(pack.sourceId ? { sourceId: pack.sourceId } : {}),
      }
      rec.prefab = { ...stamp, installed: contentHash(kind, rec) }
      const path = op === 'add' ? root + c.path : (pathOf.get(assetKeyOf(kind, id)) ?? root + c.path)
      const item: PlannedAsset = { kind, op, record: rec, path }
      planned.set(assetKeyOf(kind, id), item)
      out.assets.push(item)
      if (op === 'add') {
        out.folders.add(dirOf(path))
        if (bytes && kind === 'image') out.textures.push({ ...(bytes as BundleTexture), id })
        if (bytes && kind === 'audioSource') out.audio.push({ ...(bytes as BundleAudio), id })
      } else if (bytes && kind === 'image' && (bytes as BundleTexture).bytes.byteLength !== target.textures?.get(id)?.size) {
        out.textures.push({ ...(bytes as BundleTexture), id })
      }
      // The project as it stands after this asset.
      records.set(assetKeyOf(kind, id), rec)
      stamps.set(stampKeyOf(m.id, kind, c.key), { kind, id })
      pathOf.set(assetKeyOf(kind, id), path)
      ownerOfPath.set(path, assetKeyOf(kind, id))
    }
    // --- clips it plays on a kit's skeleton: linked to that skeleton, as its author's project had them --------------
    for (const link of m.rigLinks ?? []) {
      const where = stamps.get(stampKeyOf(link.prefab, 'rig', link.rig))
      const key = where ? assetKeyOf('rig', where.id) : ''
      const base = where ? records.get(key) : undefined
      if (!where || !base) { out.warnings.push(`${m.name} plays clips on a skeleton of ${link.prefab} the project does not have.`); continue }
      const have: string[] = base.animationIds ?? []
      const add = link.animations.map(k => ops.get(`animation:${k}`)?.id).filter((a): a is string => !!a && !have.includes(a))
      // Its postures for clips from this prefab's own source skeletons, on the ids those got here.
      const postures: Record<string, { assetId: string; poseId: string; weight?: number }> = {}
      for (const [source, p] of Object.entries(link.postures ?? {})) {
        const rigId = ops.get(`rig:${source}`)?.id, poseAsset = ops.get(`pose:${p.pose}`)?.id
        if (rigId && poseAsset) postures[rigId] = { assetId: poseAsset, poseId: p.poseId, ...(p.weight !== undefined ? { weight: p.weight } : {}) }
      }
      const havePostures = (base.retargetPostures ?? {}) as Record<string, unknown>
      const newPostures = Object.keys(postures).filter(k => JSON.stringify(havePostures[k]) !== JSON.stringify(postures[k]))
      if (!add.length && !newPostures.length) continue
      const rec: AnyRecord = {
        ...base, animationIds: [...have, ...add],
        ...(newPostures.length ? { retargetPostures: { ...havePostures, ...postures } } : {}),
      }
      // The skeleton is the kit's. A link the installer makes is no edit of the project's, so a kit update still
      // replaces it (keeping the link, above); a skeleton the project HAD edited stays edited.
      if (rec.prefab && contentHash('rig', base) === rec.prefab.installed) rec.prefab = { ...rec.prefab, installed: contentHash('rig', rec) }
      // After the clips it names, whichever pack planned it first.
      const at = out.assets.findIndex(x => x.kind === 'rig' && x.record.id === where.id)
      const earlier = at >= 0 ? out.assets.splice(at, 1)[0] : undefined
      out.assets.push({ kind: 'rig', op: earlier?.op ?? 'update', record: rec, path: earlier?.path ?? pathOf.get(key) ?? rec.prefab?.path ?? '' })
      records.set(key, rec)
    }
    versions.set(m.id, previous && compareVersions(previous, m.version) > 0 ? previous : m.version)
    out.packs.push({ id: m.id, name: m.name, version: m.version, status, ...(previous ? { previous } : {}), root })
    out.inputs.push(...(m.input ?? []))
    for (const f of m.features ?? []) out.features.add(f)
  }

  // --- input and features ---------------------------------------------------------------------------------------
  const input = mergeInputActions(target.inputMap, out.inputs)
  const disabled = new Set(target.disabledFeatures ?? [])
  const enable = new Set<string>()
  const want = (id: string) => {
    if (enable.has(id) || !disabled.has(id)) return
    enable.add(id)
    for (const d of featureById(id)?.dependsOn ?? []) want(d)
  }
  for (const f of out.features) {
    want(f)
    for (const d of featureById(f)?.dependsOn ?? []) want(d)
  }

  return {
    packs: out.packs, assets: out.assets, kept: out.kept, textures: out.textures, audio: out.audio,
    folders: withAncestors(out.folders), inputMap: input.next, inputAdded: input.added, inputConflicts: input.conflicts,
    features: [...enable], renamed: out.renamed, ids: out.ids, warnings: [...out.warnings, ...input.warnings],
  }
}

/** A record for a byte asset the pack carries without one (images from before the image split). */
function bareRecord(kind: PackKind, c: { key: string; path: string }, bytes: BundleTexture | BundleAudio | undefined, now: number): AnyRecord {
  const name = stemOf(c.path)
  if (kind === 'image') return { id: c.key, name, mime: bytes?.mime ?? 'image/png', width: 0, height: 0, byteSize: bytes?.bytes.byteLength ?? 0, origin: 'import', created: now }
  if (kind === 'audioSource') return { id: c.key, name, mime: bytes?.mime ?? 'audio/wav', duration: 0, sampleRate: 0, channels: 0, byteSize: bytes?.bytes.byteLength ?? 0, origin: 'import', created: now }
  return { id: c.key, name }
}
