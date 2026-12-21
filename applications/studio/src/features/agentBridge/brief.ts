import * as cleo from 'cleo'
import { moduleIdOfVfsPath } from '../../utils/scriptGraph'
import { getScriptIdOf, scriptKindOfAsset, type ScriptAsset } from '../../utils/scripts'
import { readScene, type GetHost } from './bridgeHost'
import { walkUserNodes } from './nodeRefs'
import { scriptFacts } from './effects/scriptFacts'

// editor_status {brief: true}: the whole project in one answer, so an agent new to it reads one call instead of
// touring it (asset_list, asset_read of every script, scene_tree of every scene). Each script on one line with what
// it plays (base, fields, handlers, the actions and events it uses) and where it is used; then the templates, the
// input actions and their bindings, the named layers and the autoloads.

/** Most lines one section lists; the rest is counted. */
const SECTION_MAX = 80
/** The brief as a whole: a big project's is cut, with how to read the rest. */
const BRIEF_MAX = 24_000

const list = <T>(items: readonly T[], line: (t: T) => string, max = SECTION_MAX): string[] => {
  const out = items.slice(0, max).map(line)
  if (items.length > max) out.push(`  … and ${items.length - max} more (asset_list narrows by kind and name)`)
  return out
}

/** A field's value as the brief shows it: short. */
function short(v: unknown): string {
  const s = JSON.stringify(v)
  return s === undefined ? 'unset' : s.length > 24 ? `${s.slice(0, 22)}…` : s
}

export async function projectBrief(getHost: GetHost): Promise<string> {
  const h = getHost()
  const e = h.engine
  const lines: string[] = []

  // Scenes, and where each script and template is used (the scenes' saved references, the open one live).
  const sceneName = new Map(e.sceneList.map(s => [s.id, s.name]))
  const scriptScenes = new Map<string, Set<string>>()
  const templateScenes = new Map<string, Set<string>>()
  for (const s of e.sceneList) {
    for (const id of s.refs?.scriptIds ?? []) (scriptScenes.get(id) ?? scriptScenes.set(id, new Set()).get(id)!).add(s.name)
    for (const id of s.refs?.templateIds ?? []) (templateScenes.get(id) ?? templateScenes.set(id, new Set()).get(id)!).add(s.name)
  }
  const openUsers = new Map<string, number>()
  const scene = e.instance ? readScene(h) : null
  if (scene) {
    walkUserNodes(scene.root, node => {
      const id = getScriptIdOf(node)
      if (id) openUsers.set(id, (openUsers.get(id) ?? 0) + 1)
    })
  }
  const openName = sceneName.get(e.openSceneId) ?? '(unsaved)'
  lines.push(`Scenes (${e.sceneList.length}): ${e.sceneList.map(s => `${s.name}${s.id === e.mainSceneId ? ' [main]' : ''}${s.id === e.openSceneId ? ' [open]' : ''}${s.dimension === '2D' ? ' 2D' : ''}`).join(', ') || 'none'}.`)

  // Scripts: node scripts first, modules after.
  const pathOf = (a: ScriptAsset) => {
    const vfs = e.scriptPaths.get(a.id)
    return vfs ? `@${moduleIdOfVfsPath(vfs)}` : a.name
  }
  const classes = e.scriptAssets.filter(a => scriptKindOfAsset(a) === 'class').sort((a, b) => pathOf(a).localeCompare(pathOf(b)))
  const modules = e.scriptAssets.filter(a => scriptKindOfAsset(a) === 'module').sort((a, b) => pathOf(a).localeCompare(pathOf(b)))
  lines.push('', `Scripts (${classes.length}): name [extends] fields · handlers · actions · events · used`)
  lines.push(...list(classes, a => {
    const f = scriptFacts(a.source)
    const fields = a.variables.filter(v => !v.hidden).map(v => `${v.name}=${short(v.default)}`)
    // The open scene counted live when it is; its saved references otherwise (and every other scene's).
    const live = openUsers.get(a.id) ?? 0
    const used = [
      live ? `${live} node${live === 1 ? '' : 's'} in ${openName}` : null,
      ...[...(scriptScenes.get(a.id) ?? [])].filter(n => !live || n !== openName).map(n => `in ${n}`),
    ].filter(Boolean)
    const parts = [
      `  ${pathOf(a)} [${a.baseType}]`,
      fields.length ? `fields ${fields.join(', ')}` : null,
      f.handlers.length ? f.handlers.join(' ') : null,
      f.actions.length ? `actions ${f.actions.join(', ')}` : null,
      f.listens.length ? `hears ${f.listens.join(', ')}` : null,
      f.sends.length ? `sends ${f.sends.join(', ')}` : null,
      used.length ? `used ${used.join(', ')}` : 'unused (or only in templates)',
    ].filter(Boolean)
    return parts.join(' · ')
  }))
  if (modules.length) {
    lines.push('', `Modules (${modules.length}, imported by scripts): ${modules.map(pathOf).join(', ')}`)
  }

  // Templates and their variants.
  const byId = new Map(e.templates.map(t => [t.id, t]))
  const bases = e.templates.filter(t => !t.variant)
  lines.push('', `Templates (${e.templates.length}): name [root type] variants · placed in`)
  lines.push(...list(bases, t => {
    const variants = e.templates.filter(v => v.variant?.baseTemplateId === t.id).map(v => v.name)
    const scenes = [...(templateScenes.get(t.id) ?? [])]
    return [
      `  ${t.name} [${t.nodeJson?.type ?? 'node'}]`,
      variants.length ? `variants ${variants.join(', ')}` : null,
      scenes.length ? `in ${scenes.join(', ')}` : 'not placed',
    ].filter(Boolean).join(' · ')
  }))
  const orphans = e.templates.filter(t => t.variant && !byId.has(t.variant.baseTemplateId))
  if (orphans.length) lines.push(`  (variants of a missing template: ${orphans.map(t => t.name).join(', ')})`)

  // Input actions with their bindings, per map.
  const maps = e.inputMap?.maps ?? []
  lines.push('', `Input actions (${maps.reduce((n, m) => n + m.actions.length, 0)}):`)
  for (const m of maps) {
    lines.push(`  ${m.name}${m.enabled === false ? ' (off)' : ''}: ${m.actions.map(a => {
      const binds = a.bindings.map(b => {
        try { return cleo.sourceLabel(b.source) } catch { return '?' }
      })
      return `${a.name} (${a.kind}: ${[...new Set(binds)].join(', ') || 'unbound'})`
    }).join('; ') || 'none'}`)
  }

  // Named collision layers, and the autoloads.
  const layers = (e.projectSettings.collisionLayers ?? []).map((n, i) => (n ? `${i} ${n}` : null)).filter(Boolean)
  lines.push('', `Collision layers: ${layers.join(', ') || 'unnamed'}.`)
  const autoloads = (e.projectSettings.autoloads ?? []).map(id => byId.get(id)?.name ?? id)
  lines.push(`Autoloads (made in every scene): ${autoloads.join(', ') || 'none'}.`)

  const text = lines.join('\n')
  return text.length > BRIEF_MAX ? `${text.slice(0, BRIEF_MAX)}\n… (cut: asset_list and asset_read show the rest)` : text
}
