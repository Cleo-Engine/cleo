import { drivenNodeJsonKeys, rewriteNodeTreeRefs } from 'cleo'
import { assignCopyIds } from './copyIds'
import { holdsCopyLinks } from './copyLinkMark'
import { cloneJson, emptyDiff, jsonPathMap, pathSegment, upgradeControlDiff, upgradeControlTree, type NodePatch, type TemplateDiff } from './templateVariants'

// A placed template copy as a scene STORES it: a stub with the copy's own id, name and placement, plus one diff
// against its template, instead of the whole subtree. Godot stores a placed scene the same way. The copy is rebuilt
// from the template and the diff whenever its scene is read, so a template edit reaches every scene without
// rewriting it, and a scene file holds only what is its own.
//
// This module is the pure half: JSON in, JSON out.
//
// - `captureCopy` compares a copy, as a scene save serializes it, with a BASE: the same template placed fresh and
//   serialized the same way (templateBase.ts makes it). The base matters: compared with the raw template JSON, a copy
//   differs in what the engine fills in on parse (an older template's missing material defaults, null fields), and
//   those values would be frozen into the diff, so later template edits to them would never reach the copy.
// - `expandCopy` rebuilds a copy from the RAW template (materials resolved) plus its diff. Parsing that gives the copy
//   back: what the base has that the raw template lacks is what parsing fills in anyway.
//
// Nodes of the template are matched by id (a copy's ids are derived from its root and their place, copyIds.ts),
// falling back to their name among same-named siblings for a copy built before ids were derived. Ids follow the
// template's: a copy rebuilt from its stub gets back the ids its nodes had, and references into it hold.
//
// The variable names are spelled out: templates.ts imports what imports this module.

const TEMPLATE_ID_VAR = '__templateId'
const SCRIPT_ID_VAR = '__scriptId'

/** Root variables that belong to the placement, not to the template's content: kept on the stub, never diffed. */
export const LINK_VARS = ['__templateId', '__editableChildren'] as const
/** Where an expanded copy keeps the patches its template has no node for (see `expandCopy`). */
export const STALE_PATCH_VAR = '__stalePatch'
/**
 * Never compared, and never kept on a stub: the patches waiting on a copy (kept in its diff instead), and the override
 * record of copies saved before links (templateOverrides.ts), whose values the copy itself now holds and its diff
 * keeps. A model's `__modelBaseTRS` is NOT among them: a model rebuilt inside a copy records the asset transform it was
 * built from, which the next rebuild applies a model edit against, so the copy keeps its own.
 */
const IGNORED_VARS = [STALE_PATCH_VAR, '__overrides']
/** Fields of a copy's ROOT that place it: kept on the stub, never diffed. */
export const PLACEMENT_KEYS = ['position', 'rotation', 'scale', 'quaternion', 'spawnOnStart', 'saved'] as const
/** Identity and structure: never part of a node's compared view. */
const SKIP_KEYS = new Set(['id', '__sourceId', 'children', 'instance'])

/** A copy's link: which template it places, and what it changes. */
export interface CopyLink { template: string; patch: TemplateDiff }

/** A placed copy as a scene stores it. */
export interface CopyStub {
  id: string
  name: string
  type: 'node'
  position?: number[]
  rotation?: number[]
  scale?: number[]
  quaternion?: number[]
  spawnOnStart?: boolean
  saved?: unknown
  variables?: Record<string, unknown>
  instance: CopyLink
}

/** The template fields expansion reads. Studio's `Template` satisfies it. */
export interface CopySource { id: string; nodeJson: any; scripts?: Record<string, string> }

// ── values ───────────────────────────────────────────────────────────────────────────────────────────────

const isPlain = (v: unknown): v is Record<string, any> =>
  !!v && typeof v === 'object' && !Array.isArray(v) && !ArrayBuffer.isView(v)
const isList = (v: unknown): v is ArrayLike<unknown> => Array.isArray(v) || (ArrayBuffer.isView(v) && !(v instanceof DataView))

/** Numbers equal to float32 precision: a value round-tripped through a Float32Array, or recomposed from a matrix. */
const EPSILON = 1e-5
function sameNumber(a: number, b: number): boolean {
  if (a === b || (a !== a && b !== b)) return true
  return Math.abs(a - b) <= EPSILON * Math.max(1, Math.abs(a), Math.abs(b))
}

/**
 * Whether two stored values are the same: numbers to float32 precision, a typed array equal to a plain array of the
 * same numbers, objects key by key (a key holding `undefined` counts as absent, as it does once written as JSON).
 */
export function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (typeof a === 'number' && typeof b === 'number') return sameNumber(a, b)
  if (isList(a) && isList(b)) {
    if (a.length !== b.length) return false
    for (let i = 0; i < a.length; i++) if (!sameValue(a[i], b[i])) return false
    return true
  }
  if (isPlain(a) && isPlain(b)) {
    for (const k of Object.keys(a)) if (a[k] !== undefined && !sameValue(a[k], b[k])) return false
    for (const k of Object.keys(b)) if (b[k] !== undefined && a[k] === undefined) return false
    return true
  }
  return false
}

// ── a node's compared view ───────────────────────────────────────────────────────────────────────────────

const hasScriptAsset = (json: any): boolean => {
  const v = json?.variables?.[SCRIPT_ID_VAR]?.value
  return typeof v === 'string' && !!v
}

/**
 * What of a serialized node a copy and its base are compared on: not its identity or children, not what the engine
 * drives every frame (drivenFields.ts), not bookkeeping, not the cached source of a shared script, and not an empty
 * `scriptVars`. On the copy's root, not its name or placement either, nor the link variables: the stub keeps those.
 */
function nodeView(json: any, parent: any, isRoot: boolean): Record<string, unknown> {
  const skip = new Set<string>([...SKIP_KEYS, ...drivenNodeJsonKeys(json, parent)])
  if (isRoot) { skip.add('name'); for (const k of PLACEMENT_KEYS) skip.add(k) }
  if (hasScriptAsset(json)) skip.add('script')
  const out: Record<string, unknown> = {}
  for (const key of Object.keys(json ?? {})) {
    if (skip.has(key) || json[key] === undefined) continue
    out[key] = json[key]
  }
  if (isPlain(out.scriptVars) && !Object.keys(out.scriptVars).length) delete out.scriptVars
  if (isPlain(out.variables)) {
    const vars = { ...out.variables }
    for (const name of IGNORED_VARS) delete vars[name]
    if (isRoot) for (const name of LINK_VARS) delete vars[name]
    if (Object.keys(vars).length) out.variables = vars
    else delete out.variables
  }
  return out
}

function setAt(target: Record<string, unknown>, keys: string[], value: unknown): void {
  let t: any = target
  for (let i = 0; i < keys.length - 1; i++) {
    if (!isPlain(t[keys[i]])) t[keys[i]] = {}
    t = t[keys[i]]
  }
  t[keys[keys.length - 1]] = value
}

/** What `b` changes relative to `a`, as a deep merge-patch plus removed key paths. */
function diffViews(a: Record<string, unknown>, b: Record<string, unknown>, prefix: string[], patch: Required<NodePatch>): void {
  for (const key of Object.keys(b)) {
    if (b[key] === undefined) continue
    const keys = [...prefix, key]
    if (a[key] === undefined) { setAt(patch.merge, keys, cloneJson(b[key])); continue }
    if (isPlain(a[key]) && isPlain(b[key])) { diffViews(a[key] as any, b[key] as any, keys, patch); continue }
    if (!sameValue(a[key], b[key])) setAt(patch.merge, keys, cloneJson(b[key]))
  }
  for (const key of Object.keys(a)) if (a[key] !== undefined && b[key] === undefined) patch.unset.push([...prefix, key])
}

function applyMerge(target: any, merge: Record<string, unknown>): void {
  for (const [key, value] of Object.entries(merge)) {
    if (isPlain(value) && isPlain(target[key])) applyMerge(target[key], value)
    else target[key] = cloneJson(value)
  }
}

function applyUnset(target: any, keys: string[]): void {
  let t = target
  for (let i = 0; i < keys.length - 1; i++) { t = t?.[keys[i]]; if (!isPlain(t)) return }
  if (isPlain(t)) delete t[keys[keys.length - 1]]
}

// ── pairing a copy with its base ─────────────────────────────────────────────────────────────────────────

interface PairVisitor {
  pair(base: any, copy: any, path: string, baseParent: any, copyParent: any): void
  removed(path: string): void
  added(parentPath: string, index: number, copy: any): void
}

/**
 * Walk a copy and its base together. The roots pair; below a pair, each child of the base pairs with the copy's child
 * of the same id and type, or else the next unpaired copy child of the same name and type. Base children left over
 * are removed; copy children left over are added (subtrees, recorded at their top).
 */
function walkPairs(base: any, copy: any, visit: PairVisitor): void {
  const walk = (b: any, c: any, path: string, bParent: any, cParent: any) => {
    visit.pair(b, c, path, bParent, cParent)
    const bKids: any[] = Array.isArray(b.children) ? b.children : []
    const cKids: any[] = Array.isArray(c.children) ? c.children : []
    const partner = new Map<any, any>()
    const taken = new Set<any>()
    for (const bc of bKids) {
      const m = cKids.find(cc => !taken.has(cc) && cc?.id && cc.id === bc?.id && cc.type === bc?.type)
      if (m) { partner.set(bc, m); taken.add(m) }
    }
    for (const bc of bKids) {
      if (partner.has(bc)) continue
      const m = cKids.find(cc => !taken.has(cc) && cc?.name === bc?.name && cc?.type === bc?.type)
      if (m) { partner.set(bc, m); taken.add(m) }
    }
    for (const bc of bKids) {
      const here = path ? `${path}/${pathSegment(bKids, bc)}` : pathSegment(bKids, bc)
      const cc = partner.get(bc)
      if (cc) walk(bc, cc, here, b, c)
      else visit.removed(here)
    }
    cKids.forEach((cc, i) => { if (!taken.has(cc)) visit.added(path, i, cc) })
  }
  walk(base, copy, '', null, null)
}

/**
 * The ids a copy's nodes must take to match its base's (old -> new), for each node that pairs with one of the base's
 * under a different id: a copy built before its ids were derived. Rewrite the whole scene through it (the copy's ids
 * and every reference to them) before `captureCopy`.
 */
export function alignCopyIds(copy: any, base: any): Map<string, string> {
  const remap = new Map<string, string>()
  walkPairs(base, copy, {
    pair: (b, c, path) => { if (path !== '' && c.id && b.id && c.id !== b.id) remap.set(c.id, b.id) },
    removed: () => {},
    added: () => {},
  })
  return remap
}

/**
 * What a copy changes relative to its base: a patch per base node path, the template's nodes the copy no longer has,
 * and the subtrees it adds (kept whole, ids and all). Its ids must already match the base's (`alignCopyIds`). Patches
 * the copy kept for nodes its template no longer has (`STALE_PATCH_VAR`) go back in.
 */
export function captureCopy(copy: any, base: any): TemplateDiff {
  const patch = emptyDiff()
  walkPairs(base, copy, {
    pair: (b, c, path, bParent, cParent) => {
      const p: Required<NodePatch> = { merge: {}, unset: [] }
      diffViews(nodeView(b, bParent, path === ''), nodeView(c, cParent, path === ''), [], p)
      const out: NodePatch = {}
      if (Object.keys(p.merge).length) out.merge = p.merge
      if (p.unset.length) out.unset = p.unset
      if (out.merge || out.unset) patch.nodes[path] = out
    },
    removed: path => {
      if (!patch.removed.some(r => path.startsWith(r + '/'))) patch.removed.push(path)
    },
    added: (parent, index, node) => patch.added.push({ parent, index, node: cloneJson(node) }),
  })
  const stale = readStale(copy)
  if (stale) {
    const known = jsonPathMap(base)
    for (const [path, p] of Object.entries(stale.nodes ?? {})) if (!known.has(path) && !(path in patch.nodes)) patch.nodes[path] = p
    for (const path of stale.removed ?? []) if (!known.has(path) && !patch.removed.includes(path)) patch.removed.push(path)
    for (const a of stale.added ?? []) if (!known.has(a.parent)) patch.added.push(a)
  }
  return patch
}

function readStale(copy: any): Partial<TemplateDiff> | null {
  const raw = copy?.variables?.[STALE_PATCH_VAR]?.value
  if (typeof raw !== 'string' || !raw) return null
  try { return JSON.parse(raw) } catch { return null }
}

/** Whether a patch changes nothing. */
export function isEmptyPatch(patch: TemplateDiff): boolean {
  return !Object.keys(patch.nodes).length && !patch.added.length && !patch.removed.length &&
    !Object.keys(patch.scripts ?? {}).length
}

// ── expanding ────────────────────────────────────────────────────────────────────────────────────────────

/**
 * A template placed fresh as copy `rootId`, as JSON: its content with materials resolved (`resolveMaterials`), each
 * node's cached script source on the node, the ids a copy of it takes (copyIds.ts) and the link to it on the root.
 */
export function copyBaseJson(template: CopySource, rootId: string, resolveMaterials?: (json: any) => void): any {
  const json = upgradeControlTree(cloneJson(template.nodeJson))
  resolveMaterials?.(json)
  const scripts = template.scripts ?? {}
  const putScripts = (n: any) => {
    if (n?.id && typeof scripts[n.id] === 'string' && typeof n.script !== 'string') n.script = scripts[n.id]
    for (const c of n?.children ?? []) putScripts(c)
  }
  putScripts(json)
  const ids = new Map<string, string>()
  assignCopyIds(json, rootId, ids)
  rewriteNodeTreeRefs(json, id => ids.get(id) ?? id)
  const strip = (n: any) => { delete n.__sourceId; for (const c of n?.children ?? []) strip(c) }
  strip(json)
  json.variables = { ...(json.variables ?? {}), [TEMPLATE_ID_VAR]: { type: 'string', value: template.id } }
  return json
}

/**
 * Lay `patch` over a copy's base, in place, and return what the base had no node for (stale: a template edit removed
 * the node a patch was for), or null. Every target is found in the base before anything moves: removing one
 * `Light` renumbers its `#k` siblings, and an added `Light` would too.
 */
export function applyCopyPatch(base: any, savedPatch: TemplateDiff): Partial<TemplateDiff> | null {
  const patch = upgradeControlDiff(savedPatch)
  const map = jsonPathMap(base)
  const stale: Partial<TemplateDiff> = {}
  const removals = patch.removed.map(p => {
    const e = map.get(p)
    if (!e) (stale.removed ??= []).push(p)
    return e
  }).filter(e => e && e.path !== '')
  const patches = Object.entries(patch.nodes).map(([p, np]) => {
    const e = map.get(p)
    if (!e) (stale.nodes ??= {})[p] = np
    return [e, np] as const
  })
  const parents = patch.added.map(a => {
    const e = map.get(a.parent)
    if (!e) (stale.added ??= []).push(a)
    return e?.node
  })
  for (const e of removals) {
    const kids: any[] = e!.parent?.children ?? []
    const i = kids.indexOf(e!.node)
    if (i >= 0) kids.splice(i, 1)
  }
  const removed = new Set(removals.map(e => e!.node))
  for (const [e, np] of patches) {
    if (!e || removed.has(e.node)) continue
    if (np.merge) applyMerge(e.node, np.merge)
    for (const keys of np.unset ?? []) applyUnset(e.node, keys)
  }
  patch.added.forEach((a, i) => {
    const parent = parents[i]
    if (!parent || removed.has(parent)) return
    if (!Array.isArray(parent.children)) parent.children = []
    parent.children.splice(Math.min(Math.max(0, a.index), parent.children.length), 0, cloneJson(a.node))
  })
  return Object.keys(stale).length ? stale : null
}

/** The copy a stub stores, rebuilt from its template (`template` must be the one `stub.instance.template` names). */
export function expandCopy(stub: CopyStub, template: CopySource, resolveMaterials?: (json: any) => void): any {
  const json = copyBaseJson(template, stub.id, resolveMaterials)
  const stale = applyCopyPatch(json, stub.instance.patch)
  json.name = stub.name
  for (const key of PLACEMENT_KEYS) {
    if ((stub as any)[key] !== undefined) json[key] = cloneJson((stub as any)[key])
    else delete json[key]
  }
  json.variables = { ...(json.variables ?? {}), ...cloneJson(stub.variables ?? {}) }
  if (stale) json.variables[STALE_PATCH_VAR] = { type: 'string', value: JSON.stringify(stale), access: 'private' }
  return json
}

// ── a copy as stored ─────────────────────────────────────────────────────────────────────────────────────

/** Whether a serialized node is a stub (a copy stored as its link). */
export const isCopyStub = (json: any): json is CopyStub =>
  isPlain(json) && isPlain(json.instance) && typeof json.instance.template === 'string'

const templateIdOf = (json: any): string | null => {
  const v = json?.variables?.[TEMPLATE_ID_VAR]?.value
  return typeof v === 'string' && v ? v : null
}

/** The stub that stores `copy` with `patch`. */
export function stubOf(copy: any, patch: TemplateDiff): CopyStub {
  const stub: CopyStub = { id: copy.id, name: copy.name, type: 'node', instance: { template: templateIdOf(copy) ?? '', patch } }
  for (const key of PLACEMENT_KEYS) if (copy[key] !== undefined) (stub as any)[key] = cloneJson(copy[key])
  const vars: Record<string, unknown> = {}
  for (const name of LINK_VARS) if (copy.variables?.[name] !== undefined) vars[name] = cloneJson(copy.variables[name])
  if (Object.keys(vars).length) stub.variables = vars
  return stub
}

/** Whether two copies are the same where it counts: every node's compared view, and the same structure. */
export function sameCopy(a: any, b: any): boolean {
  let same = true
  walkPairs(a, b, {
    pair: (x, y, path, xp, yp) => {
      if (!same) return
      if (x.id !== y.id || !sameValue(nodeView(x, xp, path === ''), nodeView(y, yp, path === ''))) same = false
    },
    removed: () => { same = false },
    added: () => { same = false },
  })
  return same
}

/** A rough stored size: typed arrays count their bytes, so a mesh is never turned into a string to be measured. */
export function storedSize(v: unknown): number {
  if (v === null || v === undefined) return 4
  if (typeof v === 'string') return v.length + 2
  if (typeof v !== 'object') return 8
  if (ArrayBuffer.isView(v)) return (v as ArrayBufferView).byteLength
  if (Array.isArray(v)) return v.reduce((n: number, x) => n + storedSize(x) + 1, 2)
  let n = 2
  for (const [k, x] of Object.entries(v as object)) if (x !== undefined) n += k.length + 4 + storedSize(x)
  return n
}

/** Every copy's root in a serialized tree that is not inside another copy, with its parent. */
export function topLevelCopies(root: any): { node: any; parent: any }[] {
  const out: { node: any; parent: any }[] = []
  const walk = (node: any) => {
    for (const child of Array.isArray(node?.children) ? node.children : []) {
      if (isCopyStub(child) || templateIdOf(child)) out.push({ node: child, parent: node })
      else walk(child)
    }
  }
  walk(root)
  return out
}

/** Why a copy stayed whole in a compacted scene. */
export interface InlineCopy { id: string; name: string; reason: 'no-base' | 'no-round-trip' | 'not-smaller' }

export interface CompactResult {
  /** Copies now stored as stubs. */
  stubs: number
  /** Copies left whole, and why. */
  inline: InlineCopy[]
}

/**
 * Store each placed copy in a serialized scene tree (`root`, in place) as a stub. `baseFor` gives a copy's base: its
 * template placed fresh as that copy (same root id) and serialized the way the scene was (templateBase.ts), or null
 * when it has none (its template is gone).
 *
 * First every copy built before ids were derived takes the ids its base has, and every reference in the scene to
 * them follows. Then each copy becomes a stub, unless laying its patch back over its base would not give it back
 * (`sameCopy`), or the stub would not be meaningfully smaller: those stay whole, as before.
 */
export async function compactSceneJson(root: any, baseFor: (copy: any) => Promise<any | null>): Promise<CompactResult> {
  const result: CompactResult = { stubs: 0, inline: [] }
  const copies = topLevelCopies(root).filter(c => !isCopyStub(c.node))
  const bases = await Promise.all(copies.map(c => baseFor(c.node).catch(() => null)))

  const remap = new Map<string, string>()
  copies.forEach((c, i) => { if (bases[i]) for (const [from, to] of alignCopyIds(c.node, bases[i])) remap.set(from, to) })
  if (remap.size) {
    const renumber = (n: any) => {
      if (n?.id && remap.has(n.id)) n.id = remap.get(n.id)
      for (const child of n?.children ?? []) renumber(child)
    }
    renumber(root)
    rewriteNodeTreeRefs(root, id => remap.get(id) ?? id)
  }

  copies.forEach((c, i) => {
    const base = bases[i]
    const keep = (reason: InlineCopy['reason']) => result.inline.push({ id: c.node.id, name: c.node.name, reason })
    if (!base) { keep('no-base'); return }
    const patch = captureCopy(c.node, base)
    const check = cloneJson(base)
    applyCopyPatch(check, patch)
    if (!sameCopy(check, c.node)) { keep('no-round-trip'); return }
    const stub = stubOf(c.node, patch)
    if (storedSize(stub) > 0.9 * storedSize(c.node)) { keep('not-smaller'); return }
    const kids: any[] = c.parent.children
    kids[kids.indexOf(c.node)] = stub
    result.stubs++
  })
  return result
}

export interface ExpandResult {
  /** Stubs rebuilt into copies. */
  expanded: number
  /** The rebuilt copies' root ids: built from the current templates, they need no rebuild from them. */
  ids: string[]
  /** Stubs whose template is gone, left as they are. */
  missing: { id: string; name: string; template: string }[]
}

/**
 * Rebuild every stub in a serialized scene tree (`root`, in place) into its copy. A stub whose template is gone stays
 * a stub, so nothing it stores is lost (the engine parses it as a placeholder and saves it back as it was).
 */
export function expandSceneJson(
  root: any, templateOf: (id: string) => CopySource | undefined, resolveMaterials?: (json: any) => void,
): ExpandResult {
  const result: ExpandResult = { expanded: 0, ids: [], missing: [] }
  const walk = (node: any) => {
    const kids: any[] = Array.isArray(node?.children) ? node.children : []
    for (let i = 0; i < kids.length; i++) {
      const child = kids[i]
      if (isCopyStub(child)) {
        const template = templateOf(child.instance.template)
        if (!template) { result.missing.push({ id: child.id, name: child.name, template: child.instance.template }); continue }
        kids[i] = expandCopy(child, template, resolveMaterials)
        result.expanded++
        result.ids.push(child.id)
      }
      walk(kids[i])
    }
  }
  walk(root)
  return result
}

/** Whether a serialized scene tree holds any stub. */
export const hasCopyStubs: (root: any) => boolean = holdsCopyLinks
