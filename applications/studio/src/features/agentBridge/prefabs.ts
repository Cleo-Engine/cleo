import type { SourceItemDetails, SourcePrefabDetails } from '../assetSources/types'
import { committedVfs } from '../assets/VfsContext'
import { installedPrefabs, installedTemplate, type InstalledPrefab } from '../prefabs/installed'
import { compareVersions } from '../prefabs/manifest'
import { placePrefab, type PrefabPlaced } from '../prefabs/placePrefab'
import { projectPrefabLibraries } from '../prefabs/projectLibraries'
import type { PrefabIngestResult } from '../prefabs/usePrefabIngest'
import { editScene, inSceneTab, type GetHost } from './bridgeHost'

// Prefabs, for the agent: what a prefab offers (the templates it places and how, its controls, the kits it brings, its
// docs), told in asset_search's list so the agent can pick a game mode to build on, and the install placed in the
// scene in the same call, as a drop of its card places it (features/prefabs/placePrefab.ts), with the agent's answers
// in place of the dialog. Nothing here names a prefab: the catalogue is the source's, and it grows.

const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s)

/** The project's installed prefabs, by prefab id. */
export function projectPrefabs(): Map<string, InstalledPrefab> {
  return installedPrefabs(projectPrefabLibraries())
}

/** The docs an agent reads a prefab's page through, or ''. */
function docsOf(p: SourcePrefabDetails): string {
  return p.docsPage ? `engine_api {doc:"${p.docsPage}.md"}` : ''
}

const controlsOf = (p: SourcePrefabDetails, n = 8) =>
  p.controls.slice(0, n).map(c => `${c.action} (${c.keys})`).join(', ') + (p.controls.length > n ? ', …' : '')

/** The indented lines asset_search shows under a prefab: what it is, what it places, what it brings. */
export function prefabSearchLines(details: SourceItemDetails, installed: ReadonlyMap<string, InstalledPrefab>): string[] {
  const p = details.prefab
  if (!p) return []
  const lines: string[] = []
  if (details.description) lines.push(cut(details.description.replace(/\s+/g, ' '), 220))
  const entries = p.entries.filter(e => !e.why)
  const companions = p.entries.filter(e => e.why)
  if (entries.length) lines.push(`places: ${entries.map(e => `${e.label} (${e.placement}${e.primary ? ', primary' : ''}; entry "${e.key}")`).join(', ')}`)
  if (companions.length) lines.push(`companions: ${companions.map(e => `${e.label} (${e.placement}): ${cut(e.why!, 80)}`).join('; ')}`)
  if (p.requires.length) lines.push(`brings: ${p.requires.map(r => r.name).join(', ')}`)
  if (p.controls.length) lines.push(`controls: ${controlsOf(p)}`)
  const docs = docsOf(p)
  if (docs) lines.push(`docs: ${docs}`)
  const have = installed.get(details.id)
  if (have) lines.push(compareVersions(have.version, p.version) >= 0 ? `installed (${have.version})` : `installed ${have.version}; ${p.version} is out (importing updates it)`)
  return lines
}

/** asset_import source's `place` and `at`, for a prefab. */
export interface PrefabPlaceSpec {
  readonly place?: boolean | 'replace'
  readonly at?: readonly number[]
}

/**
 * Put an installed prefab's template in the open scene as its placement says, as ONE undo step: a player through a
 * Start Point (the scene's own is pointed at it only with place "replace"), anything else a copy at `at`, an autoload
 * into the application's autoloads. Returns the answer's lines.
 */
export async function placeForAgent(getHost: GetHost, res: PrefabIngestResult, spec: PrefabPlaceSpec): Promise<string[]> {
  const h = getHost()
  if (!inSceneTab(h)) return ['not placed: the active tab is not a scene (workspace switchTab, then import again: the install is reused)']
  const scene = editScene(h)
  const said: string[] = []
  let refused = false
  const templates = () => committedVfs()?.depsRef.current.templates ?? getHost().engine.templates
  const placed: PrefabPlaced = await h.history.transaction(`Place ${res.name}`, async () => placePrefab(res, {
    scene,
    editorMode: h.engine.editorMode ?? 'scene',
    parent: scene.root,
    point: spec.at && spec.at.length === 3 ? spec.at : null,
    templates: templates(),
    materials: getHost().engine.materials,
    scripts: getHost().engine.scripts,
    emit: (event, payload) => h.engine.eventEmitter.emit(event as any, payload),
    addAutoload: id => {
      const before: string[] = getHost().engine.projectSettings.autoloads ?? []
      if (before.includes(id)) return false
      const after = [...before, id]
      const put = (value: string[]) => getHost().engine.setProjectSettings((prev: any) => ({ ...prev, autoloads: value }))
      put(after)
      h.history.push({ label: `Autoload ${res.name}`, undo: () => put(before), redo: () => put(after) })
      return true
    },
    ask: async () => { refused = spec.place !== 'replace'; return spec.place === 'replace' },
    say: line => { said.push(line) },
  }))
  switch (placed.kind) {
    case 'spawn': return [`placed: a Start Point making "${placed.template}"${spec.at ? ` at [${spec.at.join(', ')}]` : ' at the origin'} (one undo step; move it with scene_edit)`]
    case 'spawnRepointed': return [`placed: the scene's Start Point now makes "${placed.template}" (one undo step)`]
    case 'spawnHad': return [`placed already: the scene's Start Point makes "${placed.template}"`]
    case 'copy': return [`placed: a copy of "${placed.template}" (#${placed.nodeId}; one undo step)`]
    case 'autoload': return [placed.added ? `placed: "${placed.template}" is an autoload now (made once when the application starts)` : `"${placed.template}" is an autoload already`]
    default:
      return refused
        ? [`not placed: the scene's Start Point makes another player. place: "replace" points it at this one (only when the user wants it), or keep both and pick per scene.`]
        : [`not placed: ${said[said.length - 1] ?? placed.reason}`]
  }
}

/** The import answer's middle lines for a prefab: its templates now in the project, its controls, its docs. */
export function prefabImportLines(details: SourceItemDetails, prefabId: string, templateName: (id: string) => string | undefined): string[] {
  const p = details.prefab
  if (!p) return []
  const installed = projectPrefabs()
  const lines: string[] = []
  const templates = p.entries.map(e => {
    const id = installedTemplate(installed, e.from ?? prefabId, e.key)
    const name = id ? templateName(id) : undefined
    return name ? `"${name}" (${e.placement}${e.primary ? ', primary' : ''}${e.why ? `: ${cut(e.why, 70)}` : ''})` : null
  }).filter((x): x is string => !!x)
  if (templates.length) lines.push(`templates: ${templates.join(', ')}`)
  if (p.requires.length) lines.push(`with: ${p.requires.map(r => r.name).join(', ')}`)
  if (p.controls.length) lines.push(`controls: ${controlsOf(p, 12)}`)
  const docs = docsOf(p)
  if (docs) lines.push(`docs: ${docs} (how it is built and what to change)`)
  else if (p.readme) lines.push(`its README:\n${cut(p.readme.trim(), 1500)}`)
  lines.push('next: build on it, not around it: change its template (workspace openAsset, then scene_edit), or makeVariant for your own kinds; play_control to try it')
  return lines
}
