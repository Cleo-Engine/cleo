import * as cleo from 'cleo'
import { compileScript } from 'cleo'
import { BASE_CLASS, buildScriptAsset, getScriptIdOf, type ScriptAsset, applyScriptAsset, unlinkScript } from '../../utils/scripts'
import { buildScriptGraphCtx, deriveBaseType, moduleIdOfVfsPath, resolveScriptVariables } from '../../utils/scriptGraph'
import { byName, editScene, notFound, readScene, ready, refIn, sleep, until, type CommandResult, type GetHost } from './bridgeHost'
import { effectsBlock } from './effects/effects'
import { scriptEffects } from './effects/scriptEffects'
import { nodePath } from './nodeRefs'
import { applyTextEdits } from './textEdits'
import { typecheckScript } from './scriptCheck'
import { scriptsMapStep } from './sceneEdit'
import { folderFor, moveTo, placeNew } from './placement'

// script_write: one script, or several in one call (`scripts`), each created or replaced (or patched with exact
// `edits`), filed in its folder, attached to nodes, and checked: the runtime's own compile and Studio's type check
// against the engine API and the project's other scripts. A batch is ONE undo step, written base classes first
// (a script importing another of the same call is written after it, so its `extends` resolves), and type-checked
// once every script of it is in the library.

interface Plan {
  name: string
  existing?: ScriptAsset
  source: string
  edits?: number
  folder?: string
  /** An existing script's new folder: only when this script's own entry (or a one-script call) names one. */
  moveFolder?: string
  attach: string[]
  asset?: ScriptAsset
  compileError?: string | null
  attached: string[]
  attachErrors: string[]
  typeReport: string
}

/** Lines past which a script gets a design note; handlers and actions past which too. */
const LONG_SCRIPT = 300
const MANY_HANDLERS = 6

/** The script's import path ('@/Characters/Player/Scripts/Player'), once the explorer has filed it. */
function importPathOf(getHost: GetHost, id: string): string | undefined {
  const vfsPath = getHost().engine.scriptPaths.get(id)
  return vfsPath ? `@${moduleIdOfVfsPath(vfsPath)}` : undefined
}

/** Order a batch so a script comes after the scripts of the same call it imports (by their folder and name). */
function ordered(plans: Plan[]): Plan[] {
  // Where a new script of the call will be imported from, once filed.
  const planned = (pl: Plan) => (pl.existing ? undefined : `@${folderFor('script', pl.folder)}/${pl.name}`.toLowerCase())
  const out: Plan[] = []
  const placed = new Set<Plan>()
  const visit = (pl: Plan, stack: Set<Plan>) => {
    if (placed.has(pl) || stack.has(pl)) return
    stack.add(pl)
    for (const m of pl.source.matchAll(/from\s+['"](@\/[^'"]+)['"]/g)) {
      const dep = plans.find(o => o !== pl && planned(o) === m[1].toLowerCase())
      if (dep) visit(dep, stack)
    }
    stack.delete(pl)
    placed.add(pl)
    out.push(pl)
  }
  for (const pl of plans) visit(pl, new Set())
  return out
}

/** A note when a script is taking on too much: what the design rule asks instead. */
function designNote(source: string): string | null {
  const lines = source.split('\n').length
  const handlers = (source.match(/^\s*@(onAction|onEvent|eventListener|onInput)\b/gm)?.length ?? 0)
    + (source.match(/^\s*(?:public\s+|private\s+|protected\s+|async\s+)*on[A-Z]\w*\s*\(/gm)?.length ?? 0)
  if (lines <= LONG_SCRIPT && handlers <= MANY_HANDLERS) return null
  return `Design: ${lines} lines and ${handlers} handlers in one script. Split it by job: a script on each node it is about `
    + '(Health, Mover, Weapon, HudBinding...), shared behaviour in a base class the others extend, repeated things as templates.'
}

export async function scriptWrite(p: any, getHost: GetHost): Promise<CommandResult> {
  const h = ready(getHost)
  if (p.scripts && (p.name || p.source || p.edits || p.attach)) throw new Error('Give scripts (several) or name with source/edits (one), not both.')
  const specs: any[] = p.scripts ?? [{ name: p.name, source: p.source, edits: p.edits, attach: p.attach }]
  if (!specs.length) throw new Error('script_write needs a script: name and source, or scripts:[{name, source}].')
  const lib = h.engine.scriptAssets
  const seen = new Set<string>()
  const plans: Plan[] = specs.map(s => {
    const name = String(s.name ?? '').trim()
    if (!name) throw new Error('Every script needs a name.')
    if (seen.has(name.toLowerCase())) throw new Error(`"${name}" is twice in the call.`)
    seen.add(name.toLowerCase())
    const existing = byName(lib, name)
    if (s.source && s.edits) throw new Error(`${name}: give source (the whole script) or edits (replacements), not both.`)
    if (!s.source && !s.edits) throw new Error(`${name}: needs source, or edits to patch an existing script.`)
    if (s.edits && !existing) throw notFound('script to patch', name, lib)
    const folder = s.folder ?? p.folder
    if (!existing) folderFor('script', folder)
    const own = s.folder ?? (p.scripts ? undefined : p.folder)
    return {
      name, existing, source: s.edits ? applyTextEdits(existing!.source, s.edits) : String(s.source), edits: s.edits?.length,
      folder, moveFolder: existing && own !== undefined ? own : undefined, attach: s.attach ?? [], attached: [], attachErrors: [], typeReport: 'Type check: skipped.',
    }
  })
  // Attaching changes the scene, so where it would land is checked before anything is saved.
  const scene = plans.some(pl => pl.attach.length) ? editScene(h) : null
  const batch = ordered(plans)

  const label = plans.length === 1 ? `${plans[0].existing ? 'Edit' : 'New'} script ${plans[0].existing?.name ?? plans[0].name}` : `Scripts: ${plans.map(pl => pl.name).join(', ')}`
  await h.history.transaction(label, async track => {
    for (const pl of batch) {
      const e = getHost().engine
      const graph = buildScriptGraphCtx(e.scriptPaths, e.scriptAssets)
      const vfs = pl.existing ? e.scriptPaths.get(pl.existing.id) : undefined
      const modulePath = vfs ? moduleIdOfVfsPath(vfs) : `${folderFor('script', pl.folder)}/${pl.name}`
      // The runtime's own compile: syntax and the module shapes it supports, exactly as Play will run it.
      try { compileScript(pl.source, { path: modulePath }); pl.compileError = null } catch (err) { pl.compileError = err instanceof Error ? err.message : String(err) }
      if (pl.existing) {
        const existing = pl.existing
        const before = existing.source, source = pl.source
        // saveScriptSource re-derives the asset (and the scripts that extend it) and re-seeds every node using it.
        e.saveScriptSource(existing.id, source)
        const ownPath = vfs ? moduleIdOfVfsPath(vfs) : undefined
        const derived = deriveBaseType(source, ownPath, graph)
        pl.asset = buildScriptAsset(existing.name, existing.baseType === 'node' && derived !== 'node' ? derived : existing.baseType, source, existing.id,
          resolveScriptVariables(source, ownPath, graph))
        h.history.pushFirst({ label, undo: () => getHost().engine.saveScriptSource(existing.id, before), redo: () => getHost().engine.saveScriptSource(existing.id, source) })
        if (pl.moveFolder !== undefined) moveTo('script', existing.id, pl.moveFolder)
      } else {
        // Its fields include those it inherits from a base-class script (the batch writes the base first), as
        // Studio's own save derives them: a subclass's scriptFields may set the base's speed.
        const made = buildScriptAsset(pl.name, deriveBaseType(pl.source, modulePath, graph), pl.source, undefined,
          resolveScriptVariables(pl.source, modulePath, graph))
        placeNew('script', made.id, pl.folder)
        e.addScriptAsset(made)
        h.history.pushFirst({ label, undo: () => getHost().engine.removeScriptAsset(made.id), redo: () => getHost().engine.addScriptAsset(made) })
        pl.asset = made
        // Filed and indexed before the next script of the call, which may import it by its path.
        try { await until(() => getHost().engine.scriptPaths.has(made.id), 2000, 'the script to be filed') } catch { /* typed against its planned path */ }
      }
    }
    for (const pl of batch) {
      const asset = pl.asset!
      for (const ref of pl.attach) {
        try {
          const node = refIn(h, scene!, ref)
          await track(node)
          const record = scriptsMapStep(h, node.id, label)
          const previous = getScriptIdOf(node)
          if (previous && previous !== asset.id) unlinkScript(node, lib.find(a => a.id === previous), h.engine.scripts)
          const ok = applyScriptAsset(node, asset, h.engine.scripts)
          record()
          if (!ok) { pl.attachErrors.push(`${ref}: a ${node.nodeType} node cannot take a script that extends ${asset.baseType}`); continue }
          h.engine.eventEmitter.emit('SCENE_CHANGED', { kind: 'script', node })
          pl.attached.push(nodePath(node, scene!.root))
        } catch (err) { pl.attachErrors.push(`${ref}: ${err instanceof Error ? err.message : String(err)}`) }
      }
    }
  })

  // The type check, once the whole batch is in the library (a script and the base class it extends check together).
  const e = getHost().engine
  const library = e.scriptAssets.map(a => plans.find(pl => pl.asset?.id === a.id)?.asset ?? a)
  for (const pl of plans) if (pl.asset && !library.some(a => a.id === pl.asset!.id)) library.push(pl.asset)
  const modulePathOf = (id: string) => {
    const vfsPath = getHost().engine.scriptPaths.get(id)
    return vfsPath ? moduleIdOfVfsPath(vfsPath) : undefined
  }
  for (const pl of plans) {
    if (p.check === false || pl.compileError || !pl.asset) continue
    try {
      const moduleId = modulePathOf(pl.asset.id) ?? `${folderFor('script', pl.folder)}/${pl.asset.name}`
      const diags = await Promise.race([
        typecheckScript(pl.source, moduleId, library, modulePathOf),
        sleep(45000).then(() => { throw new Error('the type checker did not answer within 45 s') }),
      ])
      const errors = diags.filter(d => d.severity === 'error')
      pl.typeReport = diags.length
        ? `Type check: ${errors.length} error(s), ${diags.length - errors.length} warning(s). Fix them and call script_write again:\n`
          + diags.slice(0, 30).map(d => `  ${d.line}:${d.column} TS${d.code} ${d.severity}: ${d.message}`).join('\n')
        : 'Type check: no errors.'
    } catch (err) {
      pl.typeReport = `Type check unavailable (${err instanceof Error ? err.message : String(err)}); the runtime compile passed.`
    }
  }

  const blocks = plans.map(pl => {
    const asset = pl.asset!
    const fields = asset.variables.filter(v => !v.hidden)
    const where = importPathOf(getHost, asset.id)
    const lines = [
      `${pl.existing ? (pl.edits ? `Patched (${pl.edits} edit${pl.edits === 1 ? '' : 's'})` : 'Updated') : 'Created'} script "${asset.name}" `
        + `(${asset.kind === 'module' ? 'module' : `class extends ${BASE_CLASS[asset.baseType] ?? asset.baseType}, attaches to ${asset.baseType === 'node' ? 'any node' : `${asset.baseType} nodes`}`})`
        + `${where ? `, imported as '${where}'` : ''}.`,
      fields.length ? `Public fields (per-node inspector values): ${fields.map(v => `${v.name}: ${typeof v.type === 'string' ? v.type : cleo.propertyTypeLabel(v.type)} = ${JSON.stringify(v.default)}`).join('; ')}` : 'No public fields.',
      pl.compileError ? `Runtime compile FAILED: ${pl.compileError}` : 'Runtime compile: ok.',
      pl.typeReport,
    ]
    if (pl.attached.length) lines.push(`Attached to: ${pl.attached.join(', ')}.`)
    if (pl.attachErrors.length) lines.push(`Not attached: ${pl.attachErrors.join('; ')}`)
    const note = designNote(pl.source)
    if (note) lines.push(note)
    // What this version does to the application: who runs it, what its field changes do, actions and events it relies
    // on.
    const block = effectsBlock(scriptEffects({
      asset, before: pl.existing ? pl.existing.variables : null, library, scriptPaths: e.scriptPaths,
      root: e.instance ? readScene(getHost()).root : null,
      openScene: e.sceneList.find(sc => sc.id === e.openSceneId)?.name ?? 'the open scene',
      scenes: e.sceneList, templates: e.templates, inputMap: e.inputMap,
    }))
    if (block) lines.push(block)
    if (!pl.existing && pl.folder === undefined) lines.push(`No folder given: it went to ${folderFor('script')}. Pass folder to file it with its feature (e.g. "/Characters/Player/Scripts").`)
    return lines.join('\n')
  })
  const failed = plans.some(pl => pl.compileError || pl.attachErrors.length)
  return { text: `${blocks.join('\n\n')}\n${plans.length > 1 ? `${plans.length} scripts, one undo step.` : 'One undo step.'}`, isError: failed }
}
