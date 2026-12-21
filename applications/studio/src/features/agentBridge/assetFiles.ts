import { assetGraph, assetKey } from 'cleo'
import { committedVfs } from '../assets/VfsContext'
import { commitAssetMoves, createAssetFolder, removeEmptyAssetFolder, type AssetOpsEnv } from '../assets/assetOps'
import { deleteAsset, deleteConsequence, findAsset, type AssetDeps } from '../assets/assetKinds'
import { planDelete } from '../assets/deleteFlow'
import { planAssetMoves, type AssetMove } from '../../utils/assetMoves'
import { applyDelete, baseOf, isUnder, KIND_LABEL, type AssetKind, type VfsEntry, type VfsIndex } from '../../utils/vfs'
import { isCreatorLinked } from '../creator/creatorPins'
import { createRefusal, deleteRefusal } from '../../utils/assetRoots'
import { collectStartPointTemplateIds, collectReferencedMaterialIds, collectReferencedModelIds, collectReferencedScriptIds, collectReferencedTemplateIds } from '../../utils/references'
import { folderSink } from '../projectFolder/folderSink'
import { ready, type GetHost } from './bridgeHost'
import type { CommandResult } from './bridgeClient'

// The agent's hands on the Assets explorer (asset_files, asset_list's tree): moves, renames, new folders and
// deletes, done as the explorer's own handlers do them (assetOps.ts), with no file manager on screen. Everything is
// planned against the index first and refused whole when any part cannot be done. Moves and new folders are one
// undo step on the active tab; a delete is not undoable, as in the explorer, and says so.

/** The MCP kind names (catalog.mjs ASSET_KINDS) where they differ from the explorer's. */
const TOOL_KIND: Partial<Record<AssetKind, string>> = { soundSample: 'sound' }
const EXPLORER_KIND: Record<string, AssetKind> = { sound: 'soundSample' }

function explorer(): { env: AssetOpsEnv; ctx: NonNullable<ReturnType<typeof committedVfs>> } {
  const ctx = committedVfs()
  if (!ctx || !ctx.ready) throw new Error('The Assets explorer is still loading the project; try again in a few seconds.')
  const env: AssetOpsEnv = { vfs: () => committedVfs()?.vfs ?? ctx.vfs, setVfs: ctx.setVfs, deps: () => (committedVfs() ?? ctx).depsRef.current }
  return { env, ctx }
}

/** One frame, so the explorer's state has rendered what the last change set. */
const settle = () => new Promise<void>(r => requestAnimationFrame(() => setTimeout(r, 0)))

const kindLabel = (k: AssetKind) => KIND_LABEL[k] ?? k

/** asset_list `{tree: true}`: the explorer's folders and files as paths, under `folder`, filtered by kind. */
export function assetTree(p: { folder?: string; kind?: string; query?: string; ids?: boolean }, getHost: GetHost): CommandResult {
  ready(getHost)
  const ctx = committedVfs()
  if (!ctx) throw new Error('The Assets explorer is not loaded.')
  const vfs = ctx.vfs
  const root = p.folder ? (p.folder.startsWith('/') ? p.folder : `/${p.folder}`).replace(/\/$/, '') || '/' : '/'
  if (root !== '/' && !vfs.folders.includes(root)) throw new Error(`There is no folder "${root}". Folders: ${vfs.folders.slice(0, 40).join(', ') || 'none'}`)
  const kind = p.kind ? (EXPLORER_KIND[p.kind] ?? p.kind) as AssetKind : null
  const q = p.query?.toLowerCase()
  const under = (path: string) => root === '/' || isUnder(path, root)
  const entries = vfs.entries
    .filter(e => under(e.path) && (!kind || e.kind === kind) && (!q || e.path.toLowerCase().includes(q)))
    .sort((a, b) => a.path.localeCompare(b.path))
  const folders = kind || q ? [] : vfs.folders.filter(f => f !== root && under(f)).sort()
  const shown = entries.slice(0, 400)
  const lines = [
    ...folders.map(f => `${f}/`),
    ...shown.map(e => `${e.path} (${TOOL_KIND[e.kind] ?? e.kind})${p.ids ? ` #${e.assetId}` : ''}`),
  ]
  if (entries.length > shown.length) lines.push(`… and ${entries.length - shown.length} more (narrow with folder, kind or query)`)
  return { text: lines.join('\n') || `Nothing under ${root}.` }
}

/** Whether something still uses an asset: the reference graph (closed scenes too) and the open scene. */
function inUse(entry: VfsEntry, batch: ReadonlySet<string>, getHost: GetHost, deps: AssetDeps): string[] {
  const users: string[] = []
  for (const edge of assetGraph.incoming(assetKey(entry.kind, entry.assetId))) {
    if (batch.has(edge.from)) continue
    const from = assetGraph.refOf(edge.from)
    const name = from ? (findAsset(from.kind as any, from.id, deps) as { name?: string } | undefined)?.name ?? from.id : edge.from
    if (!users.includes(name)) users.push(name)
  }
  if (users.length) return users
  const scene = getHost().engine.editorScene
  const id = entry.assetId
  const inScene = entry.kind === 'template' ? collectReferencedTemplateIds(scene).has(id) || collectStartPointTemplateIds(scene).has(id)
    : entry.kind === 'model' ? collectReferencedModelIds(scene).has(id)
    : entry.kind === 'material' ? collectReferencedMaterialIds(scene, deps.models).has(id)
    : entry.kind === 'script' ? collectReferencedScriptIds(scene).has(id)
    : false
  return inScene ? ['the open scene'] : []
}

export async function assetFiles(p: any, getHost: GetHost): Promise<CommandResult> {
  const h = ready(getHost)
  const { env, ctx } = explorer()
  const action: string = p.action

  if (action === 'move') {
    const moves: AssetMove[] = Array.isArray(p.moves) ? p.moves : []
    if (!moves.length) throw new Error('move needs `moves`: [{ from, to }]. `to` is a folder ("/Props/") or a new path.')
    // Poly Haven and Creator: out into the application's folders, never in (utils/assetRoots.ts).
    const plan = planAssetMoves(env.vfs(), moves, { roots: ctx.externalRoots, isLinked: e => isCreatorLinked(e.kind, e.assetId) })
    if (plan.errors.length) throw new Error(`Nothing was moved: ${plan.errors.join('; ')}.`)
    if (!plan.pairs.length) return { text: 'Nothing to move: every asset is where it was asked to go.' }
    const result = commitAssetMoves(env, plan.pairs)
    const undo = () => { commitAssetMoves(env, result.inverse) }
    const redo = () => { commitAssetMoves(env, plan.pairs) }
    h.history.push({ label: plan.pairs.length === 1 ? `Move ${baseOf(plan.pairs[0][0])}` : `Move ${plan.pairs.length} assets`, undo, redo })
    await settle()
    const lines = plan.pairs.map(([from, to]) => `${from} -> ${to}`)
    if (result.renamed.length) lines.push(`Renamed: ${result.renamed.join(', ')}`)
    if (result.rewritten.length) lines.push(`Imports rewritten in: ${result.rewritten.join(', ')}`)
    return { text: [...lines, 'One undo step (history undo).', ...heldNote()].join('\n') }
  }

  if (action === 'newFolder') {
    const raw: string = typeof p.path === 'string' ? p.path.trim() : ''
    if (!raw) throw new Error('newFolder needs `path`, e.g. "/Characters/Enemies".')
    const path = (raw.startsWith('/') ? raw : `/${raw}`).replace(/\/+$/, '')
    const closed = createRefusal(path.slice(0, path.lastIndexOf('/')) || '/', ctx.externalRoots)
    if (closed) throw new Error(closed)
    const v = env.vfs()
    if (v.folders.includes(path)) return { text: `${path}/ is there already.` }
    if (v.entries.some(e => e.path === path)) throw new Error(`"${path}" is an asset, not a folder.`)
    createAssetFolder(env, path)
    h.history.push({ label: `New folder ${baseOf(path)}`, undo: () => { removeEmptyAssetFolder(env, path) }, redo: () => createAssetFolder(env, path) })
    await settle()
    return { text: `${path}/ made. One undo step (history undo), while it is still empty.` }
  }

  if (action === 'delete') {
    const raw: string[] = Array.isArray(p.paths) ? p.paths : []
    if (!raw.length) throw new Error('delete needs `paths`.')
    const vfs: VfsIndex = env.vfs()
    const known = new Set([...vfs.folders, ...vfs.entries.map(e => e.path)])
    const paths = raw.map(x => (x.startsWith('/') ? x : `/${x}`).replace(/\/+$/, ''))
      .map(x => known.has(x) || !x.endsWith('.ts') ? x : `${x.slice(0, -3)}.script`)
    const missing = paths.filter(x => !known.has(x))
    if (missing.length) throw new Error(`Nothing was deleted: nothing is at ${missing.map(m => `"${m}"`).join(', ')}.`)
    const linkedUnder = (x: string) => vfs.entries.some(e => isUnder(e.path, x) && isCreatorLinked(e.kind, e.assetId))
    const closed = deleteRefusal(paths, ctx.externalRoots, linkedUnder)
    if (closed) throw new Error(`Nothing was deleted: ${closed}`)
    const deps = env.deps()
    const plan = planDelete(vfs, paths, x => known.has(x), (entry, batch) => inUse(entry, batch, getHost, deps).length > 0)
    if (plan.inUse.length && p.inUse !== true) {
      const batch = new Set(plan.entries.map(e => `${e.kind}:${e.assetId}`))
      const why = plan.inUse.map(e => `${e.path} (used by ${inUse(e, batch, getHost, deps).slice(0, 4).join(', ')})`)
      throw new Error(`Nothing was deleted: ${why.join('; ')}. Pass inUse: true to delete them anyway (${plan.inUse.map(e => deleteConsequence(e.kind)).filter((c, i, a) => a.indexOf(c) === i).join('; ')}).`)
    }
    for (const e of plan.entries) deleteAsset(e.kind, e.assetId, deps)
    env.setVfs(v => applyDelete(v, plan.ids))
    await settle()
    const counts = new Map<string, number>()
    for (const e of plan.entries) counts.set(kindLabel(e.kind), (counts.get(kindLabel(e.kind)) ?? 0) + 1)
    const what = [...counts].map(([k, n]) => `${n} ${k}${n === 1 ? '' : 's'}`).join(', ') || 'empty folders'
    return { text: [`Deleted ${plan.ids.join(', ')} (${what}). Not undoable.`, ...heldNote()].join('\n') }
  }

  throw new Error(`Unknown action "${action}": move, newFolder or delete.`)
}

/** A desktop project folder holds a mass delete for the user's confirmation: say so, never confirm it. */
function heldNote(): string[] {
  const held = folderSink.getStatus().heldDeletes
  return held ? [`The project folder is holding ${held} file deletion${held === 1 ? '' : 's'} until the user confirms them on its status chip.`] : []
}
