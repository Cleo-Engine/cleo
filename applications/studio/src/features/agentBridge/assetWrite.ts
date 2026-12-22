import * as cleo from 'cleo'
import type { Node } from 'cleo'
import { BASE_CLASS, getScriptIdOf } from '../../utils/scripts'
import { moduleIdOfVfsPath } from '../../utils/scriptGraph'
import { byName, editScene, inSceneTab, notFound, ready, refIn, until, type BridgeHost, type CommandResult, type GetHost } from './bridgeHost'
import { nodePath, walkUserNodes } from './nodeRefs'
import { elide } from './inspect'
import { describeMaterial, formatMaterial } from './materials'
import { LIBRARIES, OPENERS } from './libraries'
import { isLockedInCopy } from '../../utils/copyEditing'
import { captureBefore, withCapture } from './shots'
import { isCustomJson } from '../../utils/compileShader'
import { shaderExample } from './customShader'
import { CODECS, LINKS, applySet, droppedFields, type AssetCodec } from './assetCodecs'
import { filedNote, folderFor, moveTo, pathOf, placeNew } from './placement'
import { effectsBlock } from './effects/effects'
import { assetUseEffects } from './effects/assetEffects'
import { brainSystemEffects } from './effects/systemEffects'
import { sceneEffects, sceneEffectsInput } from './effects/sceneEffects'

// asset_read and asset_write: any of the project's assets as data. asset_write makes or changes the data-backed
// kinds (assetCodecs.ts: pieces of music, dialogue, AI brains, particle effects, sequences, sprite animations, tilesets,
// sound surfaces, landscape materials, animators, blend spaces; a texture's or a sound's settings), checked by the engine's own
// parsers, filed in a folder, saved the way the asset's tab saves it (so every node linking it updates) and
// linked to nodes, all as ONE undo step. asset_read answers with what asset_write takes.

type Engine = BridgeHost['engine']

/** The tabs editing an asset (its id in one of the tab's link fields). */
function tabsOf(e: Engine, id: string) {
  return e.tabs.filter(t => Object.entries(t).some(([k, v]) => k !== 'id' && k !== 'title' && v === id))
}

/** A one-line description of an asset, as asset_list shows it. */
function noteOf(e: Engine, kind: string, id: string): string {
  const item = LIBRARIES[kind]?.(e).find(x => x.id === id)
  return item?.note ? ` (${item.note})` : ''
}

// --- asset_read --------------------------------------------------------------------------------------------

function readScript(h: BridgeHost, name: string): CommandResult {
  const asset = byName(h.engine.scriptAssets, name)
  if (!asset) throw notFound('script', name, h.engine.scriptAssets)
  const scene = h.engine.mainScene
  const users: string[] = []
  walkUserNodes(scene.root, n => { if (getScriptIdOf(n) === asset.id) users.push(nodePath(n, scene.root)) })
  const fields = asset.variables.filter(v => !v.hidden).map(v => `${v.name}: ${typeof v.type === 'string' ? v.type : cleo.propertyTypeLabel(v.type)} = ${JSON.stringify(v.default)}`)
  const vfsPath = h.engine.scriptPaths.get(asset.id)
  return {
    text: `Script "${asset.name}" (${asset.kind === 'module' ? 'module' : `extends ${BASE_CLASS[asset.baseType] ?? asset.baseType}`}), `
      + `${vfsPath ? `filed as ${vfsPath}, imported as '@${moduleIdOfVfsPath(vfsPath)}'` : 'not in a folder'}\n`
      + `Fields: ${fields.join('; ') || 'none'}\nUsed by (open scene): ${users.join(', ') || 'none'}\n\n${asset.source}`,
  }
}

/** Everything but the data-backed kinds: what there is to know, as JSON with the bulk elided. */
function readOther(h: BridgeHost, kind: string, name: string): CommandResult {
  const e = h.engine
  const lists: Record<string, { id: string; name: string }[]> = {
    template: e.templates, model: e.models, material: e.materials, animation: e.animations,
    animationField: e.animationFields, rig: e.rigs, pointCloud: e.pointClouds, splats: e.splatAssets, volumeScan: e.volumeScanAssets,
    video: e.videoAssets, pose: e.poseAssets,
  }
  const list = lists[kind]
  if (!list) throw new Error(`asset_read cannot read a ${kind}.`)
  const asset = list.find(a => a.id === name) ?? byName(list, name)
  if (!asset) throw notFound(kind, name, list)
  if (kind === 'material') {
    const m = asset as any
    return { text: `Material "${m.name}"\n${formatMaterial(describeMaterial(m, e.textures, e.materials))}`
      + (isCustomJson(m.material) ? `\nuniforms: ${(m.material.uniforms ?? []).map((u: any) => `${u.type} ${u.name}`).join(', ') || 'none'}\n\n${m.material.fragmentSource}` : '') }
  }
  const { thumbnail: _t, ...rest } = asset as any
  return { text: `${kind} "${asset.name}" (#${asset.id})`, data: elide(rest) }
}

export async function assetRead(p: any, getHost: GetHost): Promise<CommandResult> {
  const h = ready(getHost)
  const e = h.engine
  const kind = String(p.kind)
  if (kind === 'script') {
    if (!p.name) throw new Error('asset_read {kind:"script"} needs the script\'s name.')
    return readScript(h, String(p.name))
  }
  const codec = CODECS[kind]
  if (!codec) {
    if (p.example && kind === 'material') return { text: `The usual materials take material_write's own fields. A custom shader: ${shaderExample()}` }
    if (p.example) throw new Error(`${kind} has no example data: asset_write makes ${Object.keys(CODECS).join(', ')}.`)
    if (!p.name) throw new Error(`asset_read needs a name (asset_list {kind:"${kind}"} lists them).`)
    return readOther(h, kind, String(p.name))
  }
  if (p.example) {
    return {
      text: `A new ${codec.label}'s data (asset_write {kind:"${kind}", name, data} takes this shape; set:{"path": value} patches it). `
        + 'Every format: engine_api {"doc":"reference/file-formats.md"}.'
        + (codec.guide ? `\n${codec.guide(e)}` : ''),
      data: codec.example(e),
    }
  }
  if (!p.name) {
    const list = codec.list(e)
    return { text: list.length ? list.map(a => `${a.name}${noteOf(e, kind, a.id)}`).join('\n') : `The project has no ${codec.label}s.` }
  }
  const asset = codec.list(e).find(a => a.id === p.name) ?? byName(codec.list(e), String(p.name))
  if (!asset) throw notFound(codec.label, String(p.name), codec.list(e))
  const where = await pathOf(kind, asset.id, 0)
  return { text: `${codec.label} "${asset.name}" (#${asset.id})${where ? `, filed as ${where}` : ''}${noteOf(e, kind, asset.id)}`, data: elide(codec.data(e, asset)) }
}

// --- asset_write -------------------------------------------------------------------------------------------

export async function assetWrite(p: any, getHost: GetHost, signal?: AbortSignal): Promise<CommandResult> {
  const h = ready(getHost)
  const e = h.engine
  const kind = String(p.kind)
  const codec: AssetCodec | undefined = CODECS[kind]
  if (!codec) throw new Error(`asset_write writes ${Object.keys(CODECS).join(', ')}; a ${kind} has its own tool (scripts: script_write, materials: material_write, templates: scene_edit makeTemplate).`)
  const name = String(p.name ?? '').trim()
  if (!name) throw new Error('asset_write needs the asset\'s name.')
  if (p.data !== undefined && p.set) throw new Error('Give data (the whole content) or set (paths to change), not both.')

  if (p.preset !== undefined && !codec.preset) throw new Error(`A ${codec.label} has no presets: ${Object.keys(CODECS).filter(k => CODECS[k].preset).join(', ')} have.`)
  if (p.preset !== undefined && p.data !== undefined) throw new Error('Give preset (a starting point; set changes it) or data (the whole content), not both.')

  const list = codec.list(e)
  const existing = list.find(a => a.id === name) ?? byName(list, name)
  if (!existing && codec.importOnly && !codec.makes?.(p.data)) throw notFound(`${codec.label} (one comes from asset_import)`, name, list)
  if (existing && p.folder === undefined && p.data === undefined && p.preset === undefined && !p.set && !p.rename && !p.assignTo?.length)
    throw new Error(`Nothing to change: give data, set, rename, folder or assignTo (asset_read {kind:"${kind}", name:"${existing.name}"} shows its data).`)

  // An open tab holds a working copy, which its next save would write over this: refuse while it has unsaved edits.
  const open = existing ? tabsOf(e, existing.id) : []
  const dirty = open.find(t => e.dirtyTabs[t.id])
  if (dirty) throw new Error(`The ${codec.label} "${existing!.name}" has unsaved edits in its tab "${dirty.title}": save or close it first (workspace {action:"closeTab", tab:"${dirty.title}", unsaved:"save"}).`)

  // The new content, checked by the kind's parser before anything changes.
  const before = p.preset !== undefined ? codec.preset!(e, String(p.preset), p.set ?? {}) : existing ? codec.data(e, existing) : codec.example(e)
  const input = p.set ? applySet(before, p.set) : p.data !== undefined ? p.data : before
  let next = existing ? codec.with(e, existing, input) : codec.build(e, name, input)
  if (p.data !== undefined || p.set) {
    const dropped = droppedFields(input, codec.data(e, next))
    if (dropped.length) {
      throw new Error(`Not fields of a ${codec.label}, so nothing was written: ${dropped.slice(0, 10).join('; ')}${dropped.length > 10 ? ` and ${dropped.length - 10} more` : ''}. `
        + `asset_read {kind:"${kind}", example:true} shows the shape.`)
    }
  }
  if (p.rename !== undefined) {
    const to = String(p.rename).trim()
    if (!to) throw new Error('rename needs a name.')
    if (list.some(a => a.id !== next.id && a.name.toLowerCase() === to.toLowerCase())) throw new Error(`A ${codec.label} named "${to}" exists already.`)
    next = codec.rename(next, to)
  }
  const folder = p.folder !== undefined ? folderFor(kind, p.folder) : undefined

  // Links: which nodes, checked before anything changes.
  const link = LINKS[kind]
  if (p.assignTo?.length && !link) throw new Error(`A ${codec.label} is not linked to nodes.`)
  const scene = p.assignTo?.length ? editScene(h) : null
  const targets: Node[] = (p.assignTo ?? []).map((ref: string) => {
    const node = refIn(h, scene!, ref)
    if (!link!.fits(node)) throw new Error(`"${node.name}" is a ${node.nodeType}: a ${codec.label} links to ${link!.takes}.`)
    if (inSceneTab(h) && isLockedInCopy(node)) throw new Error(`"${node.name}" is inside a placed template copy: link it in the template's tab (workspace openAsset).`)
    return node
  })

  const label = `${existing ? 'Edit' : 'New'} ${codec.label} ${next.name}`
  const asset = next
  const linked: string[] = []
  let filed = ''
  // Close the asset's (clean) tabs first: they would show the old copy. Reopened afterwards.
  for (const t of open) await e.closeTab(t.id)
  const beforeShot = await captureBefore(getHost, p.capture)
  await h.history.transaction(label, async track => {
    if (existing) {
      const prev = existing
      codec.save(e, asset)
      h.history.pushFirst({ label, undo: () => codec.save(getHost().engine, prev), redo: () => codec.save(getHost().engine, asset) })
    } else {
      filed = placeNew(kind, asset.id, p.folder)
      codec.add(e, asset)
      h.history.pushFirst({ label, undo: () => codec.remove(getHost().engine, asset.id), redo: () => codec.add(getHost().engine, asset) })
      // Links read the library, which takes the new asset in on its next render.
      if (targets.length) await until(() => codec.list(getHost().engine).some(a => a.id === asset.id), 5000, `the new ${codec.label} to reach its library`, signal)
    }
    for (const node of targets) {
      await track(node)
      linked.push(`${nodePath(node, scene!.root)} ${link!.apply(getHost().engine, node, asset)}`)
      getHost().engine.eventEmitter.emit('SCENE_CHANGED', { kind: 'asset', node })
    }
  }, { atomic: true })
  if (existing && folder) filed = moveTo(kind, asset.id, folder)
  // The tabs that were open on it come back, showing the new version.
  if (open.length) { try { OPENERS[kind]?.(getHost().engine, asset.id) } catch { /* the asset is saved either way */ } }

  // The library takes the asset in on its next render: its one-line note reads it from there.
  try { await until(() => codec.list(getHost().engine).find(a => a.id === asset.id) === asset, 1500, 'the library') } catch { /* the note may lag */ }
  const where = await filedNote(kind, asset.id)
  const lines = [
    `${existing ? 'Updated' : 'Created'} ${codec.label} "${asset.name}"${noteOf(getHost().engine, kind, asset.id)}, ${where}${existing && folder ? ` (moved to ${filed})` : ''}. One undo step.`,
  ]
  if (existing && !codec.importOnly) lines.push('Every node linking it has the new version.')
  if (linked.length) lines.push(`Linked: ${linked.join('; ')}.`)
  if (!existing && !p.folder) lines.push(`No folder given: it went to ${filed}. Pass folder to file it with its feature (e.g. "/Characters/Enemies/Goblin").`)
  // What the change reaches: the scenes using it, and the nodes it was linked to.
  try {
    const block = effectsBlock([
      ...(kind === 'aiBrain' ? brainSystemEffects(asset as any) : []),
      ...assetUseEffects(kind, asset.id, !!existing, getHost().engine.sceneList as any),
      ...(scene && targets.length ? sceneEffects(sceneEffectsInput(getHost, scene, targets)) : []),
    ])
    if (block) lines.push(block)
  } catch { /* an effect that cannot be measured is left out */ }
  return withCapture({ text: lines.join('\n') }, p.capture, getHost, undefined, signal, beforeShot)
}
