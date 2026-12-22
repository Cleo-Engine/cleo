import * as cleo from 'cleo'
import { Camera2DNode, compileScript, type Node } from 'cleo'
import { TEMPLATE_ID_VAR } from '../../utils/templates'
import { MODEL_ID_VAR } from '../../utils/models'
import { getMaterialIdOf, MATERIAL_ID_VAR, applyMaterialAsset } from '../../utils/materials'
import { BASE_CLASS, buildScriptAsset, getScriptIdOf, type ScriptAsset, applyScriptAsset, unlinkScript } from '../../utils/scripts'
import { buildScriptGraphCtx, deriveBaseType, moduleIdOfVfsPath } from '../../utils/scriptGraph'
import { agentBridge, type ProgressReporter } from './bridgeClient'
import {
  CancelledError, byName, editScene, inSceneTab, notFound, readScene, ready, refIn, sleep, vec,
  type BridgeHost, type CommandResult, type GetHost,
} from './bridgeHost'
import { NodeRefError, isHiddenNode, nodePath, userChildren, walkUserNodes } from './nodeRefs'
import { elide, inspectorRows, outline, round, settableProps, simpleValue } from './inspect'
import { subtreeBounds } from '../viewport/frameNode'
import { formatLogs, logCursor, readLogs } from './agentLogs'
import { typecheckScript, warmTypecheck } from './scriptCheck'
import { compileShader } from '../../utils/compileShader'
import { readyMadeEffect } from './customShader'
import { presetsOf } from './nodePresets'
import { describeMaterial, findMaterial, formatMaterial, linkMaterialForAgent, materialKind, upsertInstance, upsertMaterial } from './materials'
import { filedNote } from './placement'
import type { MaterialAsset } from '../../utils/materials'
import { captureBefore, takeCapture, withCapture } from './shots'
import { normalizeShape, sceneEdit, scriptsMapStep } from './sceneEdit'
import { playControl } from './play'
import { appUi } from './ui'
import { workspace } from './workspace'
import { LIBRARIES } from './libraries'
import { statusData } from './status'
import { projectBrief } from './brief'
import { applyTextEdits } from './textEdits'
import { enginePack } from './engineFiles'
import { assetFiles, assetTree } from './assetFiles'
import { assetRead, assetWrite } from './assetWrite'
import { scriptWrite } from './scriptWrite'
import { project } from './project'
import { worldEdit } from './worldEdit'
import { assetImport } from './imports'
import { assetSearch } from './sources'
import { startPointStatus } from '../../utils/startPointStatus'
import { describeLayer } from './tilemapLayers'
import { effectsBlock, warn } from './effects/effects'
import { assetUseEffects } from './effects/assetEffects'
import { sceneEffects, sceneEffectsInput } from './effects/sceneEffects'

// The Studio side of every MCP tool (applications/mcp/src/tools.mjs names the methods). The bigger
// commands live beside this file (sceneEdit.ts, play.ts, workspace.ts, materials.ts, shots.ts); this is the
// registry and the small ones. Every command reads Studio through `getHost()` (bridgeHost.ts).

export type { BridgeHost, GetHost } from './bridgeHost'
export { projectInfo } from './status'

/** `progress` tells the agent's server the call is still moving (a download): bridgeClient.ts ProgressReporter. */
type Command = (params: any, getHost: GetHost, signal?: AbortSignal, progress?: ProgressReporter) => Promise<CommandResult>

/**
 * Methods that only read Studio: no history, no renderer, no camera, no selection. The bridge runs them
 * as they arrive instead of queueing them behind changes (bridgeClient.ts dispatch), so an agent's look at
 * the scene never waits on a capture, a Play run or a cold type check.
 */
export const CONCURRENT_METHODS = ['status', 'scene.tree', 'node.get', 'asset.list', 'asset.read', 'asset.search', 'logs.read', 'engine.files'] as const

// --- reading nodes ---------------------------------------------------------------------------------------

/** Name tags for the outline: what the scene tree's icons say, plus what `with` asks for. */
function flagsFor(h: BridgeHost, withs: ReadonlySet<string>) {
  const { scriptAssets, scripts, templates, models, materials, tilesets, sequences, particleSystems } = h.engine
  return (n: Node): string[] => {
    const out: string[] = []
    const sid = getScriptIdOf(n)
    if (sid) out.push(`script=${scriptAssets.find(a => a.id === sid)?.name ?? '?'}`)
    else if (scripts.has(n.id)) out.push('script=(inline)')
    // A collider's type is in the outline already; whether it falls is not.
    if (n instanceof cleo.ColliderNode || n instanceof cleo.Body2DNode) out.push(n.mass > 0 ? `mass=${n.mass}` : 'static')
    if (n instanceof cleo.Body2DNode && n.shape !== 'box') out.push(`shape=${n.shape}`)
    // A light occluder's outline, and whether what it covers is in its shadow or off altogether.
    if (n instanceof cleo.LightOccluder2DNode) {
      if (n.shape !== 'box') out.push(`shape=${n.shape}`)
      if (!n.insideLit) out.push('dark inside')
      if (!n.enabled) out.push('off')
    }
    const tid = n.getVariable(TEMPLATE_ID_VAR)
    if (typeof tid === 'string') out.push(`template=${templates.find(t => t.id === tid)?.name ?? '?'}`)
    const mid = n.getVariable(MODEL_ID_VAR)
    if (typeof mid === 'string') out.push(`model=${models.find(m => m.id === mid)?.name ?? '?'}`)
    const matId = n.getVariable(MATERIAL_ID_VAR)
    if (typeof matId === 'string') out.push(`material=${materials.find(m => m.id === matId)?.name ?? '?'}`)
    if (n instanceof cleo.SpriteNode && n.tileset) out.push(`tileset=${tilesets.find(t => t.id === n.tileset!.id)?.name ?? n.tileset.id}`)
    if (n instanceof cleo.SequenceNode && n.sequenceId) out.push(`sequence=${sequences.find(q => q.id === n.sequenceId)?.name ?? '?'}`)
    // A Start Point: the template its player is made from, and whether it fits there (its viewport marker's finding).
    if (n instanceof cleo.StartPointNode) {
      const s = startPointStatus.get(n.id)
      out.push(`player=${n.templateId ? templates.find(t => t.id === n.templateId)?.name ?? '(missing)' : 'none'}`)
      if (s?.state === 'clear') out.push('fits')
      else if (s?.state === 'blocked') out.push(`blocked by ${s.blockedBy}`)
      else if (s?.state === 'notPlayer') out.push('not a player template')
    }
    if (n instanceof cleo.ParticleSystemNode && n.particleSystemId) out.push(`particles=${particleSystems.find(q => q.id === n.particleSystemId)?.name ?? '?'}`)
    if (!n.visible) out.push('hidden')
    if (withs.has('pos')) out.push(`@[${Array.from(n.worldPosition, x => round(x, 2)).join(',')}]`)
    if (withs.has('size')) {
      const b = subtreeBounds(n)
      if (b) out.push(`size=[${b.size.map(x => round(x, 2)).join(',')}]`)
    }
    return out
  }
}

/** A value from a script or an `execute`, safe to JSON: nodes become refs, cycles and depth are cut. */
function toSafe(v: unknown, root: Node | null, depth = 0, seen = new WeakSet<object>()): unknown {
  if (v === undefined) return null
  if (v === null || typeof v === 'boolean' || typeof v === 'string') return v
  if (typeof v === 'number') return Number.isFinite(v) ? round(v) : String(v)
  if (typeof v === 'function') return '<function>'
  if (typeof v !== 'object') return String(v)
  if (v instanceof cleo.Node) return { node: root ? nodePath(v, root) : v.name, id: v.id, type: v.nodeType }
  if (ArrayBuffer.isView(v)) return elide(v)
  if (seen.has(v)) return '<cycle>'
  seen.add(v)
  if (depth > 6) return '<…>'
  if (v instanceof Map) return Object.fromEntries([...v].slice(0, 100).map(([k, x]) => [String(k), toSafe(x, root, depth + 1, seen)]))
  if (v instanceof Set) return [...v].slice(0, 100).map(x => toSafe(x, root, depth + 1, seen))
  if (Array.isArray(v)) return v.slice(0, 200).map(x => toSafe(x, root, depth + 1, seen))
  const out: Record<string, unknown> = {}
  for (const k of Object.keys(v).slice(0, 100)) out[k] = toSafe((v as any)[k], root, depth + 1, seen)
  return out
}

const NODE_FIELDS = ['transform', 'bounds', 'children', 'script', 'material', 'shapes', 'variables', 'props', 'inspector', 'assets'] as const

/** What a node links and plays from the libraries: tileset, clips, sequence, effect, tilemap layers. */
function nodeAssets(h: BridgeHost, node: Node): Record<string, unknown> | null {
  const e = h.engine
  const out: Record<string, unknown> = {}
  const tid = node.getVariable(TEMPLATE_ID_VAR)
  if (typeof tid === 'string') out.template = e.templates.find(t => t.id === tid)?.name ?? tid
  const mid = node.getVariable(MODEL_ID_VAR)
  if (typeof mid === 'string') out.model = e.models.find(m => m.id === mid)?.name ?? mid
  if (node instanceof cleo.SpriteNode) out.tileset = node.tileset ? (e.tilesets.find(t => t.id === node.tileset!.id)?.name ?? node.tileset.id) : null
  if (node instanceof cleo.AnimatedSpriteNode && node.animationSetId)
    out.spriteAnim = e.spriteAnimAssets.find(a => a.id === node.animationSetId)?.name ?? node.animationSetId
  if (node instanceof cleo.AnimatedSpriteNode && node.clipNames.length)
    out.clips = { names: node.clipNames, playing: node.clip, state: node.state }
  if (node instanceof cleo.SequenceNode)
    out.sequence = { name: node.sequenceId ? (e.sequences.find(q => q.id === node.sequenceId)?.name ?? node.sequenceId) : '(embedded copy)', duration: round(node.sequence?.duration ?? 0, 2) }
  if (node instanceof cleo.ParticleSystemNode)
    out.particleSystem = node.particleSystemId ? (e.particleSystems.find(q => q.id === node.particleSystemId)?.name ?? node.particleSystemId) : '(embedded copy)'
  // The face a Face node uses (Automatic: the one its models link), and the face a placed model's morphs follow.
  if (node instanceof cleo.FaceNode) out.face = node.asset ? (e.faces.find(f => f.id === node.asset)?.name ?? node.asset) : 'Automatic'
  else if (node.faceAsset) out.face = e.faces.find(f => f.id === node.faceAsset)?.name ?? node.faceAsset
  if (node instanceof cleo.TilemapNode)
    out.layers = node.tilemap.layers.map(l => describeLayer(l, id => e.tilesets.find(t => t.id === id)?.name))
  return Object.keys(out).length ? out : null
}

async function describeNode(h: BridgeHost, node: Node, fields: ReadonlySet<string>, json: boolean): Promise<Record<string, unknown>> {
  const scene = readScene(h)
  const data: Record<string, unknown> = {
    path: nodePath(node, scene.root), id: node.id, name: node.name, type: node.nodeType,
    parent: node.parent ? nodePath(node.parent, scene.root) : null,
  }
  if (fields.has('transform')) Object.assign(data, {
    position: vec(node.position), rotation: vec(node.rotation), scale: vec(node.scale), visible: node.visible,
    worldPosition: vec(node.worldPosition),
  })
  if (fields.has('bounds')) {
    // World-space box of the node and its children: what placing things next to it needs.
    const b = subtreeBounds(node)
    data.bounds = b ? { center: vec(b.center), size: vec(b.size), min: vec(b.min), max: vec(b.max) } : null
  }
  if (fields.has('children')) data.children = userChildren(node).map(c => `${c.name} [${c.nodeType}]`)
  if (fields.has('script')) {
    const sid = getScriptIdOf(node)
    const asset = sid ? h.engine.scriptAssets.find(a => a.id === sid) : undefined
    data.script = asset
      ? { name: asset.name, extends: BASE_CLASS[asset.baseType] ?? asset.baseType, fields: Object.fromEntries(asset.variables.filter(v => !v.hidden).map(v => [v.name, simpleValue((node as any)[v.name]) ?? toSafe((node as any)[v.name], scene.root)])) }
      : (h.engine.scripts.has(node.id) ? { inline: true } : null)
  }
  if (fields.has('shapes') && (node instanceof cleo.ColliderNode || node instanceof cleo.TriggerNode)) data.shapes = elide(node.shapes)
  if (fields.has('material')) {
    const matId = getMaterialIdOf(node)
    const asset = matId ? h.engine.materials.find(m => m.id === matId) : undefined
    data.material = asset ? describeMaterial(asset, h.engine.textures, h.engine.materials) : (matId ?? null)
  }
  if (fields.has('assets')) { const a = nodeAssets(h, node); if (a) data.assets = a }
  if (fields.has('variables')) {
    // Straight from the node: serializing it would walk (and copy the buffers of) its whole subtree.
    data.variables = Object.fromEntries([...node.variables].filter(([k]) => !k.startsWith('__')).map(([k, v]) => [k, simpleValue(v?.value) ?? toSafe(v?.value, scene.root)]))
  }
  if (fields.has('props')) {
    data.props = settableProps(node)
    const presets = presetsOf(node, h.engine.sceneDimension === '2D' ? '2D' : '3D').map(x => x.id)
    if (presets.length) data.presets = presets
  }
  if (fields.has('inspector')) { const rows = inspectorRows(node); if (Object.keys(rows).length) data.inspector = rows }
  if (json) {
    const j = await node.serialize()
    data.json = elide({ ...j, children: (j.children ?? []).map((c: any) => `${c.name} [${c.type}]`) })
  }
  return data
}

// --- scripts ---------------------------------------------------------------------------------------------


// --- commands ------------------------------------------------------------------------------------------

const commands: Record<string, Command> = {
  async status(p, getHost) {
    // brief: the whole project in one answer (brief.ts), after the usual status.
    if (p?.brief) return { data: await statusData(getHost), text: await projectBrief(getHost) }
    return { data: await statusData(getHost) }
  },

  // The engine's declarations and docs, for a host with no engine checkout (the Cleo Companion: engineFiles.ts).
  // `since`: the stamp the host has; the same one means nothing changed, and nothing is sent.
  async 'engine.files'(p) {
    const pack = await enginePack()
    return { data: p.since === pack.stamp ? { stamp: pack.stamp, unchanged: true } : pack }
  },

  async 'scene.tree'(p, getHost) {
    const h = ready(getHost)
    const e = h.engine
    const scene = readScene(h)
    const root = p.root ? refIn(h, scene, p.root) : scene.root
    const withs = new Set<string>(p.with ?? [])
    const { text } = outline(scene, {
      root, depth: p.depth ?? 4, limit: p.limit ?? 300, type: p.type, name: p.name, flags: flagsFor(h, withs), ids: withs.has('id'),
    })
    // The header answers what editor_status would, for the questions a look at the tree comes with.
    const where = e.isPlayMode ? `the running application (${e.isSimulating ? 'simulate' : 'play'})` : `"${e.activeTab?.title ?? 'scene'}"`
    const selected = e.selectedNode ? scene.getNodeById(e.selectedNode) : null
    const head = [`Scene tree of ${where}`, `${e.sceneDimension} scene`, `selected: ${selected ? nodePath(selected, scene.root) : 'nothing'}`]
    if (!e.isPlayMode && e.dirtyTabs[e.activeTabId]) head.push('unsaved changes')
    return { text: `${head.join(' · ')}\n${text}` }
  },

  async 'node.get'(p, getHost) {
    const h = ready(getHost)
    const scene = readScene(h)
    if (p.node && p.nodes) throw new Error('Give node or nodes, not both.')
    const refs: string[] = p.nodes ?? (p.node ? [p.node] : [])
    if (!refs.length) throw new Error('node_get needs node (or nodes).')
    const fields = new Set<string>(p.fields ?? NODE_FIELDS)
    if (!p.nodes) return { data: await describeNode(h, refIn(h, scene, refs[0]), fields, !!p.json) }
    const out: unknown[] = []
    for (const ref of refs) {
      try { out.push(await describeNode(h, refIn(h, scene, ref), fields, !!p.json)) } catch (err) {
        if (!(err instanceof NodeRefError)) throw err
        out.push({ ref, error: err.message })
      }
    }
    return { data: out }
  },

  'scene.edit': sceneEdit,

  'script.write': scriptWrite,

  // Any asset as data (scripts' source, materials, pieces of music, brains...), and the data-backed kinds written: assetWrite.ts.
  'asset.read': assetRead,
  'asset.write': assetWrite,
  // The project's settings by section (input actions, layers, physics, audio, render, UI theme...): project.ts.
  project,
  // Tiles, landscape sculpting and painting, and the world's bakes: worldEdit.ts.
  'world.edit': worldEdit,
  // Files, URLs and asset sources into the project: imports.ts.
  'asset.import': assetImport,
  'asset.search': assetSearch,

  async 'material.write'(p, getHost, signal) {
    const h = ready(getHost)
    // Assigning changes the scene; the library change alone may happen from any tab.
    const scene = p.assignTo?.length ? editScene(h) : null
    const label = `Material ${p.name}`
    let res!: { asset: MaterialAsset; created: boolean; retyped?: boolean }
    const assigned: string[] = []
    const assignedNodes: Node[] = []
    const { name: _n, assignTo: _a, capture: _c, folder: _f, instanceOf: _i, ...spec } = p
    // A custom shader is compiled before anything changes: one that does not is an error, and nothing is written.
    let compiled: Awaited<ReturnType<typeof compileShader>> | null = null
    const { resolution, ...shader } = spec.shader ?? {}
    let added: 'art' | 'screen' | undefined   // where a ready-made effect runs on a camera it is new to
    if (spec.shader && !p.instanceOf) {
      if (spec.type && spec.type !== 'custom') throw new Error(`shader is for type "custom", not "${spec.type}".`)
      spec.type = 'custom'
      const camera = (p.assignTo ?? []).map((ref: any) => refIn(h, scene!, ref)).find((n: Node) => n instanceof Camera2DNode) as Camera2DNode | undefined
      const ready = shader.effect !== undefined ? readyMadeEffect(shader, camera?.referenceResolution[1]) : null
      added = ready?.resolution
      compiled = !ready && !Object.keys(shader).length ? null   // only where it runs
        : await compileShader(ready ? null : findMaterial(h, p.name)?.material ?? null, ready?.shader ?? shader)
      spec.shader = shader
    }
    const before = await captureBefore(getHost, p.capture)
    await h.history.transaction(label, async track => {
      res = p.instanceOf
        ? upsertInstance(h, getHost, p.name, p.instanceOf, spec, { label, folder: p.folder })
        : upsertMaterial(h, getHost, p.name, spec, { label, folder: p.folder, compiled: compiled?.json })
      for (const ref of p.assignTo ?? []) {
        const node = refIn(h, scene!, ref)
        await track(node)
        linkMaterialForAgent(h, getHost, node, res.asset, label, inSceneTab(h), { resolution, added })
        h.engine.eventEmitter.emit('SCENE_CHANGED', { kind: 'material', node })
        assigned.push(nodePath(node, scene!.root))
        assignedNodes.push(node)
      }
    }, { atomic: true })
    h.engine.eventEmitter.emit('TEXTURES_CHANGED')
    // What the change reaches: the scenes using it, and the nodes it was assigned to.
    let effects = ''
    try {
      effects = effectsBlock([
        ...(compiled?.warning ? [warn(compiled.warning)] : []),
        ...assetUseEffects('material', res.asset.id, !res.created, h.engine.sceneList as any),
        ...(scene && assignedNodes.length ? sceneEffects(sceneEffectsInput(getHost, scene, assignedNodes)) : []),
      ])
    } catch { /* an effect that cannot be measured is left out */ }
    const kind = materialKind(res.asset.material)
    const filed = res.created ? `, ${await filedNote('material', res.asset.id)}` : ''
    return withCapture({
      text: `${res.created ? 'Created' : 'Updated'} material ${p.instanceOf ? 'instance ' : ''}"${res.asset.name}" (${kind}${p.instanceOf ? `, an instance of "${p.instanceOf}"` : ''}${res.retyped ? `, was another type: its colour was kept` : ''})${filed}; `
        + `${res.created ? '' : 'every node using it shows the change; '}one undo step.`
        + (assigned.length ? ` Assigned to ${assigned.join(', ')}.` : '')
        + `\n${formatMaterial(describeMaterial(res.asset, h.engine.textures, h.engine.materials))}`
        + (effects ? `\n${effects}` : ''),
    }, p.capture, getHost, undefined, signal, before)
  },

  async 'asset.list'(p, getHost) {
    // The explorer's folders and paths, rather than the libraries' names.
    if (p.tree || p.folder) return assetTree(p, getHost)
    const h = ready(getHost)
    const q = p.query?.toLowerCase()
    const lines: string[] = []
    for (const [kind, list] of Object.entries(LIBRARIES)) {
      if (p.kind && kind !== p.kind) continue
      const items = list(h.engine)
      const hits = q ? items.filter(i => i.name.toLowerCase().includes(q)) : items
      if (!hits.length && !p.kind) continue
      const shown = hits.slice(0, 200).map(i => `${i.name}${i.note ? ` (${i.note})` : ''}${p.ids ? ` #${i.id}` : ''}`)
      lines.push(`${kind} (${hits.length}): ${shown.join(', ') || 'none'}${hits.length > 200 ? ', …' : ''}`)
    }
    return { text: lines.join('\n') || 'No assets match.' }
  },

  async 'view.capture'(p, getHost, signal) {
    // After a camera jump, temporal AA and motion blur smear the old view in for a few frames: takeCapture
    // lets them settle when it frames a node.
    const shot = await takeCapture(getHost, p, { defaultMax: 1024, signal })
    return { text: shot.text, images: shot.images }
  },

  async 'logs.read'(p) {
    const entries = readLogs({ since: p.since, level: p.level, scope: p.scope, limit: p.limit ?? 60 })
    const cursor = logCursor()
    return { text: `${entries.length ? formatLogs(entries) : 'No log entries' + (p.since !== undefined ? ' since that cursor.' : '.')}\ncursor: ${cursor}` }
  },

  'play.control': playControl,

  'app.ui': appUi,

  workspace,

  'asset.files': assetFiles,

  async history(p, getHost) {
    // Undo acts on the edited scene, which the running application is a copy of: Ctrl+Z is off during Play too.
    if (p.action !== 'status' && getHost().engine.isPlayMode)
      throw new Error('The application is running: undo and redo act on the edited scene, so stop first (play_control {"action":"stop"}).')
    const steps = p.steps ?? 1
    const done: string[] = []
    for (let i = 0; i < (p.action === 'status' ? 0 : steps); i++) {
      const hist = getHost().history
      const label = p.action === 'undo' ? hist.undoLabel : hist.redoLabel
      if (p.action === 'undo' ? !hist.canUndo : !hist.canRedo) break
      if (p.action === 'undo') hist.undo(); else hist.redo()
      done.push(label ?? 'step')
      await sleep(30) // let the stack's re-render land before reading the next label
    }
    const after = getHost().history
    return {
      text: `${done.length ? `${p.action === 'undo' ? 'Undid' : 'Redid'}: ${done.join(', ')}. ` : ''}`
        + `Next undo: ${after.undoLabel ?? 'none'}; next redo: ${after.redoLabel ?? 'none'}.`,
    }
  },

  async 'scene.save'(_p, getHost) {
    const h = ready(getHost)
    if (h.engine.isPlayMode) throw new Error('Stop the application before saving.')
    const ok = await h.engine.saveActiveTab()
    return { text: ok ? `Saved "${getHost().engine.activeTab?.title}".` : 'Nothing was saved (no changes, or the save was cancelled).' }
  },

  async execute(p, getHost) {
    if (!agentBridge.executeAllowed)
      throw new Error('Code execution is turned off in this Studio (menu bar Agent chip > Allow code execution).')
    const h = ready(getHost)
    const scene = readScene(h)
    const logs: string[] = []
    const log = (...args: unknown[]) => { logs.push(args.map(a => typeof a === 'string' ? a : JSON.stringify(toSafe(a, scene.root))).join(' ')) }
    const find = (ref: string) => refIn(h, scene, ref)
    const AsyncFunction = Object.getPrototypeOf(async function () { /* */ }).constructor
    let fn: (...args: unknown[]) => Promise<unknown>
    try { fn = new AsyncFunction('cleo', 'engine', 'scene', 'editor', 'find', 'log', 'track', String(p.code)) } catch (err) {
      throw new Error(`The code does not parse: ${err instanceof Error ? err.message : String(err)}`)
    }
    const timeoutMs = p.timeoutMs ?? 30000
    const result = await Promise.race([
      // `track(node)` snapshots a node before the code changes it, so its property changes undo with the run.
      h.history.transaction('Claude script', async track => fn(cleo, h.engine.instance, scene, h.engine, find, log, track)),
      sleep(timeoutMs).then(() => { throw new Error(`The code did not finish within ${timeoutMs} ms (it may still be running).`) }),
    ])
    h.engine.eventEmitter.emit('SCENE_CHANGED')
    const out = JSON.stringify(toSafe(result, scene.root), null, 1)
    return { text: `${logs.length ? `log:\n${logs.join('\n')}\n` : ''}result: ${out ?? 'undefined'}` }
  },
}

/** The methods this Studio answers; the MCP side's tools must name only these (tests check it). */
export const COMMAND_METHODS = Object.keys(commands)

let warmScheduled = false

/** Run one relayed tool call. Unknown methods and thrown errors come back as the call's error. */
export async function runCommand(method: string, params: unknown, getHost: GetHost, signal?: AbortSignal, progress?: ProgressReporter): Promise<CommandResult> {
  const command = commands[method]
  if (!command) throw new Error(`This Studio does not know the command "${method}". Is it older than the MCP server? Reload Studio.`)
  // An agent is at work: load the script type checker in the background, so its first script_write does not
  // spend seconds on it. Not at link time: a dev editor links whether or not any agent ever calls.
  // The companion's own fetch of the engine files (on every link) is no agent at work.
  if (!warmScheduled && method !== 'engine.files') {
    warmScheduled = true
    window.setTimeout(() => {
      const e = getHost().engine
      const pathOf = (id: string) => { const p = e.scriptPaths.get(id); return p ? moduleIdOfVfsPath(p) : undefined }
      void warmTypecheck(e.scriptAssets, pathOf)
    }, 1500)
  }
  try {
    return await command(params ?? {}, getHost, signal, progress)
  } catch (err) {
    // A bad node reference is the agent's to fix, not a crash: answer it as a tool error with the hint.
    if (err instanceof NodeRefError || err instanceof CancelledError) return { text: err.message, isError: true }
    throw err
  }
}

// Exposed for tests.
export const __test = { normalizeShape, toSafe, isHiddenNode }
