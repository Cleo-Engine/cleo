import { DEFAULT_INPUT_MAP, featureOfNodeType, isPlayerTemplate, listScriptImports, type InputAction, type InputMap } from 'cleo'
import { deepClone } from '@cleo/app-kit/utils/deepClone'
import { BUNDLE_FORMAT_VERSION, type BundleAudio, type BundleData, type BundleLibraries, type BundleTexture } from '../../utils/bundle'
import { edgesOfAsset } from '../../utils/assetEdges'
import { hashAsset } from '../../utils/assetHash'
import { buildScriptGraphCtx, importClosure, moduleIdOfVfsPath, rewriteImportsForMoves } from '../../utils/scriptGraph'
import { upgradeScriptVar, type ScriptAsset, type ScriptVarSchema } from '../../utils/scripts'
import { dirOf, indexByAsset, isUnder, withAncestors, type VfsEntry, type VfsIndex } from '../../utils/vfs'
import type { AssetAuthor, AssetLicense } from '../assetSources/types'
import {
  PREFABS_ROOT, PREFAB_FORMAT, validatePrefabManifest,
  type PrefabCategory, type PrefabCompanion, type PrefabContent, type PrefabControl, type PrefabCredit, type PrefabEntry,
  type PrefabInputMap, type PrefabManifest, type PrefabPlacement, type PrefabRequirement, type RigLinkPosture,
} from './manifest'
import {
  KIND_FOLDER_NAME, LIBRARY_OF, PACK_KINDS, REMAP_OF, assetKeyOf, emptyRemaps, fallbackFileName, recordsOf, remapRecord,
  remapsEmpty, isPackKind, type AnyRecord, type PackKind,
} from './libraries'

// The packer: what a prefab carries, and the pack itself. One pure module for both the repo's build tool
// (tools/prefabs/pack.ts, which reads a prefab's project folder) and Studio ("Export as Prefab", later), so a
// prefab made either way installs the same.
//
// The CLOSURE starts at the templates the prefab offers and follows every reference: the asset graph's edges
// (utils/assetEdges.ts: materials, models, clips, sounds, nested copies, variant bases), every module a script
// imports (base classes come along), the templates a script field names by NAME (a `TemplateName` field: the
// muzzle flash a gun spawns), and the input actions its controllers and scripts read. An asset stamped as
// another prefab's (installed from a kit this one builds on) is not packed: it becomes a requirement.
//
// The PACK re-roots the prefab's own assets under /Prefabs/<folder>, the canonical place it installs to, and
// rewrites every import to the canonical paths: its own scripts', and the kits' (the paths their stamps
// recorded). The installer maps those to wherever the assets really land.

/** A project as the packer reads it: its libraries, folder index and payloads (a bundle without scenes). */
export interface PackProject {
  readonly libraries: BundleLibraries
  readonly vfs: VfsIndex
  readonly textures: readonly BundleTexture[]
  readonly audio?: readonly BundleAudio[]
}

/** What the prefab's author says about it; the packer works out the rest. */
export interface PrefabDraft {
  readonly id: string
  readonly version: string
  readonly name: string
  readonly summary: string
  readonly category: PrefabCategory
  readonly tags?: readonly string[]
  readonly author: { readonly name: string; readonly url?: string }
  readonly license: AssetLicense
  /** The folder under /Prefabs it installs to. Default: its name. */
  readonly folder?: string
  readonly minStudio?: string
  /** Templates by id or name. */
  readonly entries: readonly { template: string; label?: string; summary?: string; placement: PrefabPlacement; primary?: boolean }[]
  readonly companions?: readonly { template: string; label?: string; placement: PrefabPlacement; why: string }[]
  readonly controls?: readonly PrefabControl[]
  /** Art made by others; `assets` are folders (every asset filed under one) or asset ids. */
  readonly credits?: readonly { id: string; title: string; authors: readonly AssetAuthor[]; license: AssetLicense; url: string; assets: readonly string[] }[]
  /** Features to require beyond the ones its nodes show. */
  readonly features?: readonly string[]
  /** Input actions to carry beyond the ones its controllers and scripts are seen reading. */
  readonly actions?: readonly string[]
  /**
   * Assets to carry whether or not its templates use them: folders (every asset filed under one) or asset ids. A kit
   * names its folder, so a base class or a Health script no template of its own runs still goes with it.
   */
  readonly include?: readonly string[]
}

export interface ClosureAsset { readonly kind: PackKind; readonly id: string }

export interface PrefabClosure {
  /** The prefab's own assets, in the order they were reached. */
  readonly own: readonly ClosureAsset[]
  /** Kits it builds on: prefab id -> the version and name their stamps record. */
  readonly requires: ReadonlyMap<string, { version: string; name: string }>
  /** Assets of those kits it reaches: asset key -> the kit, the asset's key in it and its canonical path, as stamped. */
  readonly kitAssets: ReadonlyMap<string, { packId: string; packKey: string; packPath: string }>
  /** Texture ids with no texture record whose bytes the project holds (a bundle from before the image split). */
  readonly bareTextures: readonly string[]
  /** References to assets the project does not have. */
  readonly missing: readonly { kind: string; id: string }[]
  /** Template names script fields hold that no template has. */
  readonly unknownTemplateNames: readonly string[]
  /** Input actions read, as written (`Jump`, `Gameplay/Jump`). */
  readonly actions: ReadonlySet<string>
  /** Node types its templates and models use. */
  readonly nodeTypes: ReadonlySet<string>
  /** Modules imported that no script provides. */
  readonly missingModules: readonly string[]
  /** Its own clips linked to a skeleton a kit it builds on installed, by that skeleton (see PrefabRigLink). */
  readonly rigLinks: readonly {
    readonly prefab: string; readonly rig: string; readonly rigId: string; readonly animations: readonly string[]
    readonly postures?: Readonly<Record<string, RigLinkPosture>>
  }[]
}

/** A record's content, for hashing: what installing it writes, without the stamps saying where it came from. */
export function contentHash(kind: PackKind, rec: AnyRecord): string {
  // A script's line endings are not an edit: a project folder checked out or written on Windows holds CRLF where the
  // prefab packed LF, and an update took every script of it for one the user had changed, and kept the old.
  if (kind === 'script') return hashAsset({ source: typeof rec.source === 'string' ? rec.source.replace(/\r\n?/g, '\n') : rec.source })
  const { provenance: _p, prefab: _s, created: _c, updatedAt: _u, ...rest } = rec
  return hashAsset(rest)
}

/** Every node in a serialized tree, depth first. */
function forEachNode(node: any, visit: (n: any) => void): void {
  if (!node || typeof node !== 'object') return
  visit(node)
  for (const child of Array.isArray(node.children) ? node.children : []) forEachNode(child, visit)
}

const CONTROLLER_ACTION_KEYS = ['moveAction', 'lookAction', 'jumpAction', 'sprintAction', 'crouchAction'] as const

/** Input actions a script names in code: `Input.pressed('Jump')`, `@onAction('Fire')`, `Input.vector("Move")`. */
export function actionsInSource(source: string): string[] {
  const out = new Set<string>()
  const re = /(?:\bInput\.(?:pressed|started|released|value|vector|held|phase|state|axis|device|consume|wasPressed)|@onAction|@onHold|@onTap)\(\s*(['"])([^'"\n]+)\1/g
  for (const m of source.matchAll(re)) out.add(m[2])
  return [...out]
}

/** The field's type, or the list element's when it is a list. */
function nameKindOf(v: ScriptVarSchema): string | undefined {
  const t: any = upgradeScriptVar(v).type
  const inner = t?.kind === 'list' ? t.of : t
  return inner?.kind === 'name' ? inner.name : undefined
}

const stringsOf = (value: unknown): string[] =>
  typeof value === 'string' ? (value ? [value] : [])
    : Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string' && !!v) : []

/**
 * What a prefab starting at `seeds` (template ids, or any assets) carries, in `project`. `packId` is the prefab's own id:
 * assets stamped with it (a prefab re-packed from a project it was installed into) count as its own.
 */
export function prefabClosure(project: PackProject, seeds: readonly (string | ClosureAsset)[], packId: string): PrefabClosure {
  const libs = project.libraries
  const records = new Map<string, AnyRecord>()
  for (const kind of PACK_KINDS) for (const rec of recordsOf(libs, kind)) records.set(assetKeyOf(kind, rec.id), rec)
  const payloadIds = new Set(project.textures.map(t => t.id))
  const templatesByName = new Map<string, AnyRecord>()
  for (const t of libs.templates) if (!templatesByName.has(t.name)) templatesByName.set(t.name, t)
  const scripts = libs.scripts ?? []
  const scriptById = new Map(scripts.map(s => [s.id, s]))
  const paths = indexByAsset(project.vfs)
  const scriptPaths = new Map<string, string>()
  for (const s of scripts) { const e = paths.get(assetKeyOf('script', s.id)); if (e) scriptPaths.set(s.id, e.path) }
  const ctx = buildScriptGraphCtx(scriptPaths, scripts)

  const own: ClosureAsset[] = []
  const requires = new Map<string, { version: string; name: string }>()
  const kitAssets = new Map<string, { packId: string; packKey: string; packPath: string }>()
  const bareTextures: string[] = []
  const missing: { kind: string; id: string }[] = []
  const unknownTemplateNames = new Set<string>()
  const actions = new Set<string>()
  const nodeTypes = new Set<string>()
  const missingModules = new Set<string>()
  const seen = new Set<string>()

  const queue: ClosureAsset[] = seeds.map(s => (typeof s === 'string' ? { kind: 'template' as const, id: s } : s))
  drain()

  // Clips the prefab plays on a kit's skeleton: its own animations linked to a rig a kit it builds on installed (a
  // kit's rig is not walked, so nothing above reaches them). They go with it, and the installer links them again. So
  // do the postures the skeleton adds to clips from the prefab's own source skeletons, and their poses.
  const links = new Map<string, { prefab: string; rig: string; rigId: string; animations: string[]; postures?: Record<string, RigLinkPosture> }>()
  const ownRecord = (kind: PackKind, id: string) => { const r = records.get(assetKeyOf(kind, id)); return r && (!r.prefab || r.prefab.id === packId) ? r : undefined }
  for (let grew = true; grew;) {
    grew = false
    for (const rig of recordsOf(libs, 'rig')) {
      const stamp = rig.prefab
      if (!stamp || stamp.id === packId || !requires.has(stamp.id)) continue
      const linkOf = () => { const l = links.get(rig.id) ?? { prefab: stamp.id, rig: stamp.key, rigId: rig.id, animations: [] }; links.set(rig.id, l); return l }
      const want = (kind: PackKind, id: string) => { if (!seen.has(assetKeyOf(kind, id))) { queue.push({ kind, id }); grew = true } }
      for (const id of (rig.animationIds ?? []) as string[]) {
        if (!ownRecord('animation', id)) continue
        const link = linkOf()
        if (!link.animations.includes(id)) link.animations.push(id)
        want('animation', id)
      }
      for (const [source, posture] of Object.entries((rig.retargetPostures ?? {}) as Record<string, { assetId?: string; poseId: string; weight?: number }>)) {
        const pose = posture.assetId
        if (!pose || !ownRecord('rig', source) || !ownRecord('pose', pose)) continue
        const link = linkOf()
        link.postures = { ...(link.postures ?? {}), [source]: { pose, poseId: posture.poseId, ...(posture.weight !== undefined ? { weight: posture.weight } : {}) } }
        want('rig', source)
        want('pose', pose)
      }
    }
    if (grew) drain()
  }

  return {
    own, requires, kitAssets, bareTextures, missing, unknownTemplateNames: [...unknownTemplateNames], actions, nodeTypes,
    missingModules: [...missingModules], rigLinks: [...links.values()],
  }

  function drain(): void {
    while (queue.length) {
      const { kind, id } = queue.shift()!
      const key = assetKeyOf(kind, id)
      if (seen.has(key)) continue
      seen.add(key)
      const rec = records.get(key)
      if (!rec) {
        if ((kind === 'texture' || kind === 'image') && payloadIds.has(id)) bareTextures.push(id)
        else missing.push({ kind, id })
        continue
      }
      if (rec.prefab && rec.prefab.id !== packId) {
        const p = rec.prefab
        if (!requires.has(p.id)) requires.set(p.id, { version: p.version, name: p.name })
        kitAssets.set(key, { packId: p.id, packKey: p.key, packPath: p.path })
        continue
      }
      own.push({ kind, id })
      // A scan a template's node shows is not carried (PackKind): that node installs showing nothing until it is given one.
      for (const e of edgesOfAsset(kind, rec)) if (isPackKind(e.to.kind)) queue.push({ kind: e.to.kind, id: e.to.id })

      if (kind === 'script') {
        const { modules, missing: lost } = importClosure([{ source: rec.source, path: ctx.pathOf(rec.id) }], ctx)
        for (const m of modules.values()) queue.push({ kind: 'script', id: m.id })
        for (const m of lost) missingModules.add(m)
        for (const a of actionsInSource(rec.source)) actions.add(a)
        // A field's default names a template (`flash: TemplateName = 'Muzzle Flash'`), whichever node runs it.
        for (const v of (rec.variables ?? []) as ScriptVarSchema[]) nameRefs(v, v.default)
      }
      if (kind === 'template' || kind === 'model') {
        forEachNode(rec.nodeJson, n => {
          if (typeof n.type === 'string') nodeTypes.add(n.type)
          if (n.type === 'controller') for (const k of CONTROLLER_ACTION_KEYS) if (typeof n[k] === 'string' && n[k]) actions.add(n[k])
          // A List makes its entries from the template it names (its Item template): that template goes too.
          const item = n.type === 'uiList' ? (n.ui?.itemTemplate ?? n.itemTemplate) : undefined
          if (typeof item === 'string' && item) {
            const t = templatesByName.get(item)
            if (t) queue.push({ kind: 'template', id: t.id })
            else unknownTemplateNames.add(item)
          }
          const script = scriptById.get(n.variables?.__scriptId?.value)
          if (script && n.scriptVars && typeof n.scriptVars === 'object')
            for (const v of script.variables ?? []) if (v.name in n.scriptVars) nameRefs(v, n.scriptVars[v.name])
        })
        for (const source of Object.values(rec.scripts ?? {})) if (typeof source === 'string') for (const a of actionsInSource(source)) actions.add(a)
      }
    }
  }

  function nameRefs(v: ScriptVarSchema, value: unknown): void {
    const kind = nameKindOf(v)
    if (kind === 'template') {
      for (const name of stringsOf(value)) {
        const t = templatesByName.get(name)
        if (t) queue.push({ kind: 'template', id: t.id })
        else unknownTemplateNames.add(name)
      }
    } else if (kind === 'action') {
      for (const name of stringsOf(value)) actions.add(name)
    }
  }
}

/** The actions of `names` in `map`, grouped by the action map they are in. Unknown names are returned apart. */
export function inputActionsOf(map: InputMap, names: Iterable<string>): { maps: PrefabInputMap[]; unknown: string[] } {
  const byMap = new Map<string, InputAction[]>()
  const unknown: string[] = []
  for (const raw of names) {
    const slash = raw.indexOf('/')
    const mapName = slash > 0 ? raw.slice(0, slash) : undefined
    const actionName = slash > 0 ? raw.slice(slash + 1) : raw
    const home = map.maps.find(m => (!mapName || m.name === mapName) && m.actions.some(a => a.name === actionName))
    const action = home?.actions.find(a => a.name === actionName)
    if (!home || !action) { unknown.push(raw); continue }
    const list = byMap.get(home.name) ?? []
    if (!list.some(a => a.name === action.name)) list.push(deepClone(action))
    byMap.set(home.name, list)
  }
  // Keep each map's own order, so a merged map reads as the author's did.
  const maps = [...byMap].map(([name, actions]) => {
    const order = map.maps.find(m => m.name === name)!.actions.map(a => a.name)
    return { map: name, actions: actions.sort((a, b) => order.indexOf(a.name) - order.indexOf(b.name)) }
  })
  return { maps, unknown }
}

/** The deepest folder every path is under ('' when they share only the root). */
function commonFolder(paths: readonly string[]): string {
  if (!paths.length) return ''
  let parts = dirOf(paths[0]).split('/').filter(Boolean)
  for (const p of paths.slice(1)) {
    const q = dirOf(p).split('/').filter(Boolean)
    let i = 0
    while (i < parts.length && i < q.length && parts[i] === q[i]) i++
    parts = parts.slice(0, i)
  }
  return parts.length ? '/' + parts.join('/') : ''
}

export interface PackResult {
  readonly manifest: PrefabManifest
  /** The bundle to zip (format 2, kind 'assetpack'): the prefab's own assets at their canonical install paths. */
  readonly bundle: BundleData
  readonly closure: PrefabClosure
  /** What stops it being installable: a broken manifest, a spawn entry that is not a player. */
  readonly errors: readonly string[]
  /** What may surprise its users: missing references, unknown names, actions no map declares. */
  readonly warnings: readonly string[]
}

/** The folder a prefab installs to: /Prefabs/<folder>. */
export const prefabRoot = (folder: string) => `${PREFABS_ROOT}/${folder}`

/** Pack the prefab `draft` describes from `project`. `createdAt` is the bundle's stamp (fixed, for a reproducible pack). */
export function buildPrefabPack(project: PackProject, draft: PrefabDraft, opts: { createdAt?: number } = {}): PackResult {
  const libs = project.libraries
  const errors: string[] = []
  const warnings: string[] = []
  const templateOf = (ref: string) => libs.templates.find(t => t.id === ref) ?? libs.templates.find(t => t.name === ref)

  const entryRefs = draft.entries.map(e => ({ e, t: templateOf(e.template) }))
  const companionRefs = (draft.companions ?? []).map(c => ({ c, t: templateOf(c.template) }))
  for (const { e, t } of entryRefs) if (!t) errors.push(`The entry "${e.label ?? e.template}" names no template of the project.`)
  for (const { c, t } of companionRefs) if (!t) errors.push(`The companion "${c.label ?? c.template}" names no template of the project.`)
  const included: ClosureAsset[] = []
  for (const sel of draft.include ?? []) {
    const found = project.vfs.entries.filter(e => e.kind !== 'scene' && (e.assetId === sel || isUnder(e.path, sel)))
    if (!found.length) warnings.push(`"${sel}" names no asset to include.`)
    for (const e of found) {
      if (isPackKind(e.kind)) included.push({ kind: e.kind, id: e.assetId })
      else warnings.push(`"${e.path}" is a scan, which a prefab does not carry.`)
    }
  }
  const seeds = [...[...entryRefs, ...companionRefs].map(x => x.t?.id).filter((id): id is string => !!id), ...included]

  const closure = prefabClosure(project, seeds, draft.id)
  for (const m of closure.missing) warnings.push(`A ${m.kind} it uses (${m.id}) is not in the project.`)
  for (const n of closure.unknownTemplateNames) warnings.push(`A script field or a List names the template "${n}", which the project does not have.`)
  for (const m of closure.missingModules) warnings.push(`A script imports "${m}", which no script provides.`)

  // --- paths: the prefab's own assets, re-rooted under /Prefabs/<folder> ----------------------------
  const folder = (draft.folder ?? draft.name).trim()
  const root = prefabRoot(folder)
  const paths = indexByAsset(project.vfs)
  const authoredPath = new Map<string, string>()
  for (const a of closure.own) {
    const e = paths.get(assetKeyOf(a.kind, a.id))
    if (e) authoredPath.set(assetKeyOf(a.kind, a.id), e.path)
  }
  const base = commonFolder([...authoredPath.values()])
  const records = new Map<string, AnyRecord>()
  for (const a of closure.own) records.set(assetKeyOf(a.kind, a.id), recordsOf(libs, a.kind).find(r => r.id === a.id)!)
  const payloadOf = new Map(project.textures.map(t => [t.id, t]))
  const audioOf = new Map((project.audio ?? []).map(a => [a.id, a]))

  const installPath = new Map<string, string>()
  const taken = new Set<string>()
  for (const a of closure.own) {
    const key = assetKeyOf(a.kind, a.id)
    const from = authoredPath.get(key)
    let path = from
      ? root + from.slice(base.length)
      : `${root}/${KIND_FOLDER_NAME[a.kind]}/${fallbackFileName(a.kind, records.get(key)!, a.kind === 'image' ? payloadOf.get(a.id)?.mime : a.kind === 'audioSource' ? audioOf.get(a.id)?.mime : undefined)}`
    if (taken.has(path)) {
      const dot = path.lastIndexOf('.')
      const [stem, ext] = dot > path.lastIndexOf('/') ? [path.slice(0, dot), path.slice(dot)] : [path, '']
      let n = 2
      while (taken.has(`${stem} (${n})${ext}`)) n++
      path = `${stem} (${n})${ext}`
    }
    taken.add(path)
    installPath.set(key, path)
  }
  for (const id of closure.bareTextures) {
    const path = `${root}/Textures/${id}`
    installPath.set(assetKeyOf('image', id), path)
  }

  // --- scripts: imports rewritten to the canonical paths ----------------------------------------------
  const moved = new Map<string, string>()
  const scriptModule = (id: string) => {
    const key = assetKeyOf('script', id)
    const from = authoredPath.get(key) ?? paths.get(key)?.path
    return from ? moduleIdOfVfsPath(from) : undefined
  }
  for (const a of closure.own) if (a.kind === 'script') {
    const from = scriptModule(a.id), to = moduleIdOfVfsPath(installPath.get(assetKeyOf('script', a.id))!)
    if (from && from !== to) moved.set(from, to)
  }
  for (const [key, kit] of closure.kitAssets) if (key.startsWith('script:')) {
    const from = scriptModule(key.slice('script:'.length)), to = moduleIdOfVfsPath(kit.packPath)
    if (from && from !== to) moved.set(from, to)
  }
  const scriptMove = (id: string | undefined): [string | undefined, string | undefined] => {
    if (!id) return [undefined, undefined]
    const from = scriptModule(id)
    const kit = closure.kitAssets.get(assetKeyOf('script', id))
    const own = installPath.get(assetKeyOf('script', id))
    return [from, own ? moduleIdOfVfsPath(own) : kit ? moduleIdOfVfsPath(kit.packPath) : from]
  }

  // A kit's asset is named by its KEY in the kit, never by the id it has in this project: the installer finds it
  // in the target project by that key, wherever it landed there.
  const toKeys = emptyRemaps()
  for (const [key, kit] of closure.kitAssets) {
    const colon = key.indexOf(':')
    const kind = key.slice(0, colon) as PackKind, id = key.slice(colon + 1)
    if (id !== kit.packKey) toKeys[REMAP_OF[kind]].set(id, kit.packKey)
  }

  // --- records -----------------------------------------------------------------------------------------
  const out: Partial<Record<PackKind, AnyRecord[]>> = {}
  for (const a of closure.own) {
    const key = assetKeyOf(a.kind, a.id)
    const rec = deepClone(records.get(key)!) as AnyRecord
    // The stamps of an earlier install of this prefab are the installer's to write. Any other provenance (a model the
    // author downloaded from an asset source) is the asset's own history and travels with it.
    delete rec.prefab
    if (rec.provenance?.kind === 'prefab') delete rec.provenance
    if (!remapsEmpty(toKeys)) remapRecord(a.kind, rec, toKeys)
    if (a.kind === 'script') {
      const [from, to] = scriptMove(a.id)
      rec.source = rewriteImportsForMoves(rec.source, from, to, moved)
    }
    if (a.kind === 'template' && rec.scripts) {
      // The template's own copy of each node's script, rewritten the same way as the script it copies.
      const nodes = new Map<string, any>()
      forEachNode(rec.nodeJson, n => { if (n.id) nodes.set(n.id, n) })
      for (const [nodeId, source] of Object.entries(rec.scripts as Record<string, string>)) {
        const [from, to] = scriptMove(nodes.get(nodeId)?.variables?.__scriptId?.value)
        rec.scripts[nodeId] = rewriteImportsForMoves(source, from, to, moved)
      }
    }
    ;(out[a.kind] ??= []).push(rec)
  }

  // --- spawn entries must be players ---------------------------------------------------------------------
  for (const { e, t } of entryRefs) if (t && e.placement === 'spawn' && !isPlayerTemplate(t.nodeJson))
    errors.push(`"${e.label ?? t.name}" is placed by a Start Point but is no player: it needs a Controller with Source Player controlling a Character inside it.`)

  // --- input, features, credits ------------------------------------------------------------------------
  const inputMap = (libs.inputMap ?? DEFAULT_INPUT_MAP) as InputMap
  const input = inputActionsOf(inputMap, [...closure.actions, ...(draft.actions ?? [])])
  for (const name of input.unknown) warnings.push(`Its scripts read the input action "${name}", which the project's input map does not declare.`)
  const features = new Set(draft.features ?? [])
  for (const type of closure.nodeTypes) { const f = featureOfNodeType(type); if (f) features.add(f.id) }

  const rel = (key: string) => installPath.get(key)!.slice(root.length)
  const contents: PrefabContent[] = closure.own.map(a => {
    const key = assetKeyOf(a.kind, a.id)
    const rec = (out[a.kind] ?? []).find(r => r.id === a.id)!
    return { key: a.id, kind: a.kind, path: rel(key), hash: contentHash(a.kind, rec) }
  })
  for (const id of closure.bareTextures) contents.push({ key: id, kind: 'image', path: rel(assetKeyOf('image', id)), hash: hashAsset({ bytes: payloadOf.get(id)?.bytes.byteLength }) })

  const credits: PrefabCredit[] = (draft.credits ?? []).map(c => ({
    id: c.id, title: c.title, authors: c.authors, license: c.license, url: c.url,
    assets: closure.own.filter(a => c.assets.some(sel => sel === a.id || (authoredPath.has(assetKeyOf(a.kind, a.id)) && isUnder(authoredPath.get(assetKeyOf(a.kind, a.id))!, sel)))).map(a => a.id),
  }))
  for (const c of credits) if (!c.assets.length) warnings.push(`The credit "${c.title}" covers none of the prefab's assets.`)

  const requires: PrefabRequirement[] = [...closure.requires].map(([id, r]) => ({ id, range: `^${r.version}`, name: r.name }))
  // A kit's template (a target dummy the shooter offers beside its player) is named by its key in the kit.
  const keyOf = (t: AnyRecord) => (t.prefab && t.prefab.id !== draft.id ? { key: t.prefab.key, from: t.prefab.id } : { key: t.id })
  const entries: PrefabEntry[] = entryRefs.filter(x => x.t).map(({ e, t }) => ({
    ...keyOf(t!), label: e.label ?? t!.name, placement: e.placement,
    ...(e.summary ? { summary: e.summary } : {}), ...(e.primary ? { primary: true } : {}),
  }))
  const companions: PrefabCompanion[] = companionRefs.filter(x => x.t).map(({ c, t }) => ({ ...keyOf(t!), label: c.label ?? t!.name, placement: c.placement, why: c.why }))

  const manifest: PrefabManifest = {
    format: PREFAB_FORMAT,
    id: draft.id,
    version: draft.version,
    name: draft.name,
    summary: draft.summary,
    category: draft.category,
    tags: [...(draft.tags ?? [])],
    author: draft.author,
    license: draft.license,
    folder,
    cleo: { minStudio: draft.minStudio ?? '1.0.0' },
    entries,
    ...(companions.length ? { companions } : {}),
    ...(requires.length ? { requires } : {}),
    ...(input.maps.length ? { input: input.maps } : {}),
    ...(features.size ? { features: [...features].sort() } : {}),
    ...(draft.controls?.length ? { controls: draft.controls } : {}),
    ...(credits.length ? { credits } : {}),
    ...(closure.rigLinks.length ? { rigLinks: closure.rigLinks.map(l => ({
      prefab: l.prefab, rig: l.rig, animations: [...l.animations], ...(l.postures ? { postures: { ...l.postures } } : {}),
    })) } : {}),
    contents,
  }
  errors.push(...validatePrefabManifest(manifest))

  // --- the bundle ----------------------------------------------------------------------------------------
  const libraries = {} as BundleLibraries
  for (const kind of PACK_KINDS) (libraries as any)[LIBRARY_OF[kind]] = out[kind] ?? []
  libraries.inputMap = null
  const vfsEntries: VfsEntry[] = closure.own.map(a => ({ path: installPath.get(assetKeyOf(a.kind, a.id))!, kind: a.kind, assetId: a.id }))
  for (const id of closure.bareTextures) vfsEntries.push({ path: installPath.get(assetKeyOf('image', id))!, kind: 'image', assetId: id })
  const imageIds = new Set([...(out.image ?? []).map(r => r.id), ...closure.bareTextures])
  const soundIds = new Set((out.audioSource ?? []).map(r => r.id))
  const bundle: BundleData = {
    manifest: { formatVersion: BUNDLE_FORMAT_VERSION, kind: 'assetpack', createdAt: opts.createdAt ?? Date.now(), projectName: draft.name },
    scenes: {},
    libraries,
    vfs: { version: 1, folders: withAncestors(vfsEntries.map(e => dirOf(e.path))), entries: vfsEntries },
    textures: project.textures.filter(t => imageIds.has(t.id)).map(t => ({ ...t })),
    audio: (project.audio ?? []).filter(a => soundIds.has(a.id)).map(a => ({ ...a })),
  }
  return { manifest, bundle, closure, errors, warnings }
}

/** Module ids a script source imports, resolved against its module id: the same rule the runtime uses. */
export const importsOfSource = (source: string, moduleId?: string): string[] => listScriptImports(source, moduleId)

/** The prefab's own scripts, as a details pane lists them: name, path, line count. */
export function scriptsOf(bundle: BundleData): { name: string; path: string; lines: number }[] {
  const paths = indexByAsset(bundle.vfs)
  return (bundle.libraries.scripts ?? []).map((s: ScriptAsset) => ({
    name: s.name, path: paths.get(assetKeyOf('script', s.id))?.path ?? s.name, lines: s.source.split('\n').length,
  }))
}
