import type { Node } from 'cleo'
import { buildScriptGraphCtx, dependentsOf } from '../../../utils/scriptGraph'
import { getScriptIdOf, type ScriptAsset, type ScriptVarSchema } from '../../../utils/scripts'
import { walkUserNodes } from '../nodeRefs'
import { count, note, warn, type Effect } from './effects'
import { scriptSystemEffects } from './systemEffects'
import { actionNames, scriptFacts, unsentChannels } from './scriptFacts'

// What writing a script does to the application, for script_write's Effects: who runs it (nodes here, other scenes,
// templates), the scripts built on it, what its field changes do to the nodes that already store values, the input
// actions it reads that the project lacks, and the events it waits for that nothing sends.

export interface ScriptEffectsInput {
  asset: ScriptAsset
  /** The fields before this write (null: a new script). */
  before: readonly ScriptVarSchema[] | null
  /** Every script of the project, this one as written. */
  library: readonly ScriptAsset[]
  scriptPaths: ReadonlyMap<string, string>
  /** The open scene's root, and its name. */
  root: Node | null
  openScene: string
  /** The project's scenes, with the scripts their saves reference. */
  scenes: readonly { name: string; refs?: { scriptIds?: string[] } }[]
  templates: readonly { name: string; nodeJson?: unknown }[]
  inputMap: unknown
}

const visible = (vars: readonly ScriptVarSchema[]) => vars.filter(v => !v.hidden)

export function scriptEffects(input: ScriptEffectsInput): Effect[] {
  const { asset } = input
  const out: Effect[] = []
  const facts = scriptFacts(asset.source)

  // What it does by hand that the engine has a system for.
  out.push(...scriptSystemEffects(asset))

  // Who runs it.
  let here = 0
  if (input.root) walkUserNodes(input.root, n => { if (getScriptIdOf(n) === asset.id) here++ })
  const scenes = input.scenes.filter(s => s.name !== input.openScene && s.refs?.scriptIds?.includes(asset.id)).map(s => s.name)
  const templates = input.templates.filter(t => {
    try { return JSON.stringify(t.nodeJson ?? null).includes(asset.id) } catch { return false }
  }).map(t => t.name)
  const users = [
    here ? `${count(here, 'node')} in ${input.openScene}` : null,
    scenes.length ? `${count(scenes.length, 'other scene')} (${scenes.slice(0, 4).join(', ')}${scenes.length > 4 ? '…' : ''})` : null,
    templates.length ? `${count(templates.length, 'template')} (${templates.slice(0, 4).join(', ')}${templates.length > 4 ? '…' : ''})` : null,
  ].filter(Boolean)
  if (input.before) out.push(note(users.length ? `Runs on ${users.join(', ')}: every one takes this version.` : 'Nothing uses it yet: attach it (attach, or scene_edit attachScript).'))

  // Scripts built on it (they extend or import it).
  try {
    const deps = dependentsOf(asset.id, input.library, buildScriptGraphCtx(input.scriptPaths, input.library))
    if (deps.length) out.push(note(`${count(deps.length, 'script')} extend or import it (${deps.slice(0, 4).map(d => d.name).join(', ')}${deps.length > 4 ? '…' : ''}): their inherited fields follow; a renamed member breaks them.`))
  } catch { /* the graph cannot be read: say nothing */ }

  // What its field changes do to nodes that already store values.
  if (input.before) {
    const was = new Map(visible(input.before).map(v => [v.name, v]))
    const now = new Map(visible(asset.variables).map(v => [v.name, v]))
    const added = [...now.keys()].filter(k => !was.has(k))
    const removed = [...was.keys()].filter(k => !now.has(k))
    const changed = [...now.values()].filter(v => was.has(v.name) && JSON.stringify(was.get(v.name)!.default) !== JSON.stringify(v.default)).map(v => v.name)
    if (added.length) out.push(note(`New field${added.length === 1 ? '' : 's'} ${added.join(', ')}: the nodes using it start at the default.`))
    if (removed.length) out.push(note(`Field${removed.length === 1 ? '' : 's'} ${removed.join(', ')} removed: the values nodes stored for ${removed.length === 1 ? 'it are' : 'them are'} dropped.`))
    if (changed.length && (here || scenes.length || templates.length)) {
      out.push(warn(`New default for ${changed.join(', ')}: nodes keep the value they stored. Set them with scene_edit scriptFields if the new value should apply.`))
    }
  }

  // Input actions it reads that the project does not have.
  const actions = actionNames(input.inputMap as any)
  const unknown = facts.actions.filter(a => !actions.has(a))
  if (unknown.length) out.push(warn(`It reads input action${unknown.length === 1 ? '' : 's'} ${unknown.map(a => `"${a}"`).join(', ')}, which the project lacks: add ${unknown.length === 1 ? 'it' : 'them'} with project {section:"input", actions:[...]}.`))

  // Events it waits for that no script sends.
  const sent = new Set(input.library.flatMap(a => scriptFacts(a.source).sends))
  const unsent = unsentChannels(facts.listens, sent)
  if (unsent.length) out.push(note(`It listens for ${unsent.map(c => `"${c}"`).join(', ')}, which no script sends yet.`))
  return out
}
