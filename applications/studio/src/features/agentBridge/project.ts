import * as cleo from 'cleo'
import { dataSourcesOf, mapSourcesOf, embedOf, parseProjectSettings, renderLayersOf, type ProjectSettings } from '../options/projectSettings'
import { checkPublishSettings, type PublishIconState, type PublishTarget } from '../publish/publishChecks'
import { readBackendPreference } from '@cleo/app-kit/renderer/backendPreference'
import { editScene, readScene, ready, type BridgeHost, type CommandResult, type GetHost } from './bridgeHost'
import { effectsBlock } from './effects/effects'
import { projectEffects } from './effects/projectEffects'
import { applySet, droppedFields } from './assetCodecs'
import { applyActions, type ActionSpec } from './inputBinds'
import { elide } from './inspect'
import { projectInfo } from './status'
import { cryptoRandomId } from '../../utils/ids'

// project: the project's own settings, a section at a time, read or changed as data, each change one undo step:
// its input actions (with a short binding grammar, inputBinds.ts), collision layers, physics, audio, the open
// scene's render settings, UI theme and text, autoloads, 2D, splash, identity and the published application's options.
// Every section is checked by the parse Studio itself loads it with, and a field it does not have is named.
// Reading `publish` also runs the Publish window's checks; a build opens that window for the user to accept.

type Engine = BridgeHost['engine']

interface Section {
  /** What the section is, in a list. */
  about: string
  get(h: BridgeHost): unknown
  /** The value as it would be stored, from what the agent gave (throws when it cannot be). */
  parse(h: BridgeHost, input: unknown): unknown
  put(h: BridgeHost, value: unknown): void
  /** Said after a change. */
  note?: string
}

/** A key of ProjectSettings as a section, checked by parseProjectSettings with the rest of the settings. */
function settingsKey(key: keyof ProjectSettings, about: string, note?: string, read?: (s: ProjectSettings) => unknown): Section {
  return {
    about, note,
    get: h => (read ? read(h.engine.projectSettings) : (h.engine.projectSettings as any)[key]) ?? null,
    parse: (h, input) => (parseProjectSettings({ ...h.engine.projectSettings, [key]: input }) as any)[key] ?? null,
    put: (h, value) => h.engine.setProjectSettings(prev => {
      const next = { ...prev } as any
      if (value === null || value === undefined) delete next[key]
      else next[key] = value
      return next
    }),
  }
}

/** The project's own map sources as they would be stored, likewise. */
function mapSourcesFrom(h: BridgeHost, list: any[]): unknown[] {
  const now = mapSourcesOf(h.engine.projectSettings)
  const maps = list.map((s: any) => {
    const name = String(s?.name ?? '').trim()
    if (!name) throw new Error('Every map source has a name.')
    for (const [key, all] of [['holds', cleo.MAP_SOURCE_HOLDS], ['heights', cleo.MAP_HEIGHT_ENCODINGS], ['rows', cleo.MAP_TILE_ROWS]] as const)
      if (s[key] !== undefined && !(all as readonly string[]).includes(s[key])) throw new Error(`Map source "${name}": ${key} is ${all.join(', ')}; got "${s[key]}".`)
    if (!/\{z\}/.test(String(s.url ?? '')) || !/\{x\}/.test(s.url) || !/\{-?y\}/.test(s.url)) throw new Error(`Map source "${name}": url has {z}, {x} and {y} where a tile's numbers go.`)
    return cleo.parseMapSourceDef({ ...s, id: s.id ?? now.find(x => x.name.toLowerCase() === name.toLowerCase())?.id ?? cryptoRandomId() })
  })
  if (new Set(maps.map(s => s!.name.toLowerCase())).size !== maps.length) throw new Error('Two map sources have the same name.')
  return maps
}

/** The live data sources as they would be stored: each parsed whole by the engine, one with no id given its own. */
function dataSources(h: BridgeHost, input: unknown): unknown {
  const given = input as { sources?: unknown; maps?: unknown } | null
  if (!Array.isArray(given?.sources) && !Array.isArray(given?.maps))
    throw new Error('data is {"sources":[{"name","transport","url","fields":[{"name","path","type"}],...}],"maps":[{"name","url","holds",...}]}.')
  const now = dataSourcesOf(h.engine.projectSettings)
  // The one of the two lists that is not given stays as it is.
  const maps = Array.isArray(given.maps) ? mapSourcesFrom(h, given.maps) : mapSourcesOf(h.engine.projectSettings)
  const sources = (Array.isArray(given.sources) ? given.sources : now).map((s: any) => {
    const name = String(s?.name ?? '').trim()
    if (!name) throw new Error('Every data source has a name.')
    for (const [key, all] of [['transport', cleo.DATA_TRANSPORTS], ['auth', cleo.DATA_AUTH_KINDS]] as const)
      if (s[key] !== undefined && !(all as readonly string[]).includes(s[key])) throw new Error(`Source "${name}": ${key} is ${all.join(', ')}; got "${s[key]}".`)
    for (const f of Array.isArray(s.fields) ? s.fields : [])
      if (f?.type !== undefined && !(cleo.DATA_FIELD_TYPES as readonly string[]).includes(f.type)) throw new Error(`Source "${name}", field "${f.name}": type is ${cleo.DATA_FIELD_TYPES.join(', ')}; got "${f.type}".`)
    const id = s.id ?? now.find(x => x.name.toLowerCase() === name.toLowerCase())?.id ?? cryptoRandomId()
    // A recording is kept as it is: what the parse rounds of it is not a field the agent got wrong.
    return cleo.parseDataSourceDef({ ...s, id })
  })
  if (new Set(sources.map(s => s!.name.toLowerCase())).size !== sources.length) throw new Error('Two data sources have the same name.')
  return parseProjectSettings({ ...h.engine.projectSettings, data: { sources, maps } } as any).data
}

/** The engine features a project leaves out, each one the catalog has. */
function leftOut(h: BridgeHost, input: unknown): unknown {
  const ids = (input as any)?.disabled
  if (!Array.isArray(ids)) throw new Error('features is {"disabled":["weather",...]}: the ids the published application leaves out.')
  for (const id of ids) {
    if (id === 'webgl2') throw new Error('The WebGL2 fallback is the publish section\'s: project {"section":"publish","set":{"webgl2Fallback":false}}.')
    if (!cleo.featureById(id)) throw new Error(`No feature "${id}": ${cleo.FEATURES.map(f => f.id).filter(x => x !== 'webgl2').join(', ')}.`)
  }
  return parseProjectSettings({ ...h.engine.projectSettings, features: { disabled: ids } }).features
}

const templatesNamed = (e: Engine, names: unknown): string[] => {
  if (!Array.isArray(names)) throw new Error('autoloads is a list of template names.')
  return names.map(n => {
    const t = e.templates.find(x => x.id === n) ?? e.templates.find(x => x.name.toLowerCase() === String(n).toLowerCase())
    if (!t) throw new Error(`No template named "${n}" to autoload. Templates: ${e.templates.map(x => x.name).slice(0, 20).join(', ') || 'none'}.`)
    return t.id
  })
}

export const SECTIONS: Record<string, Section> = {
  input: {
    about: 'input actions (maps of actions, each bound to keys, buttons, sticks...); `actions` adds and binds them in short form',
    get: h => h.engine.inputMap,
    parse: (_h, input) => cleo.parseInputMap(input),
    put: (h, value) => h.engine.setInputMap(value as cleo.InputMap),
    note: 'Play picks it up at once.',
  },
  layers: {
    about: 'the 16 collision layer names (index 0 is layer 1); the first four are the engine\'s',
    get: h => h.engine.projectSettings.collisionLayers,
    parse: (h, input) => {
      const now = h.engine.projectSettings.collisionLayers
      const next = parseProjectSettings({ ...h.engine.projectSettings, collisionLayers: input }).collisionLayers
      for (let i = 0; i < 4; i++) if (Array.isArray(input) && input[i] !== undefined && input[i] !== now[i])
        throw new Error(`Layer ${i + 1} is the engine's "${now[i]}" and keeps its name: name layers 5 to 16 (set {"4": "Enemies"}).`)
      return next
    },
    put: (h, value) => h.engine.setProjectSettings(prev => ({ ...prev, collisionLayers: value as string[] })),
    note: 'Scripts find a layer by its name (physics.layer("Enemies")); colliders and triggers pick them by number (props layer, mask).',
  },
  physics: settingsKey('engine', 'physics: gravity, substeps, backend, worker, simulation range', 'A backend change applies when the project opens again.'),
  audio: {
    about: 'the mixer (buses, sends, ducking, snapshots), spatial budget, environment reverb, default surface, captions',
    get: h => h.engine.audioSettings,
    parse: (_h, input) => cleo.parseAudioProjectSettings(input),
    put: (h, value) => h.engine.setAudioSettings(value as any),
  },
  render: {
    about: 'the open scene\'s render settings (exposure, tone mapping, bloom, shadows, fog...): saved with the scene',
    get: h => h.engine.instance?.renderer.getRenderSettings() ?? null,
    parse: (h, input) => {
      editScene(h)
      if (!input || typeof input !== 'object') throw new Error('Render settings are an object (project {section:"render"} shows them).')
      return input
    },
    put: (h, value) => {
      h.engine.instance?.renderer.applyRenderSettings(value as any)
      h.engine.eventEmitter.emit('SCENE_CHANGED')
    },
    note: 'They are the scene\'s: scene_save keeps them. Exposure is the art control (docs: reference/render-settings.md).',
  },
  uiTheme: settingsKey('uiTheme', 'the UI theme: named styles UI elements point at, tokens, fonts'),
  strings: settingsKey('strings', 'string tables: languages and each key\'s text (UI text names keys)'),
  autoloads: {
    about: 'templates the application makes once at start and carries into every scene (a game manager, a HUD), by name',
    get: h => (h.engine.projectSettings.autoloads ?? []).map(id => h.engine.templates.find(t => t.id === id)?.name ?? id),
    parse: (h, input) => templatesNamed(h.engine, input),
    put: (h, value) => h.engine.setProjectSettings(prev => ({ ...prev, autoloads: value as string[] })),
  },
  twoD: settingsKey('twoD', 'how the project\'s 2D art is made: pixels per unit, pixel art, sprite order'),
  splash: settingsKey('splash', 'the published application\'s splash, loading screens and intro cards'),
  identity: settingsKey('identity', 'the application\'s version, app id, icon and cover'),
  data: {
    ...settingsKey('data', 'live data sources (WebSocket, SSE, HTTP, MQTT, the page): url, records, key, time, fields; Data Binding nodes and Data.get read them. A token is never kept. maps: the project\'s own map sources for mapTiles nodes (name, url with {z} {x} {y} and {date}, holds imagery or terrain, heights, tileSize, minZoom, maxZoom, rows, bounds, attribution, attributionUrl)',
      'A dataBinding node writes readings into nodes; scripts read Data.get (docs: scripting/data.md).', s => ({ sources: dataSourcesOf(s), maps: mapSourcesOf(s) })),
    parse: dataSources,
  },
  saves: settingsKey('saves', 'player saves: the version written into each (Saves.onMigrate upgrades older ones) and the folder they are kept in',
    'Changing the folder of a released application loses its players\' saves.'),
  renderLayers: settingsKey('renderLayers', 'the 32 render layer names (index 0 is Default): a node is on some, a camera draws some',
    'A node\'s layers and a camera\'s are props of theirs.', s => renderLayersOf(s)),
  netsync: settingsKey('netsync', 'online play: enabled, playerTemplate (by name), maxPeers, tickRate, spawn, trust (coop or versus)'),
  features: {
    ...settingsKey('features', 'engine features the published application leaves out (`disabled`), to be smaller'),
    parse: leftOut,
  },
  embed: settingsKey('embed', 'whether a web page may embed and drive the published application: enabled, allowedOrigins, permissions', undefined, s => embedOf(s)),
  publish: settingsKey('publish', 'the published application\'s title, window, graphics and left-out scenes; reading it runs the Publish window\'s checks'),
}

/** The icon's state for the publish checks, as the Publish window measures it. */
function iconState(e: Engine): PublishIconState {
  const id = e.projectSettings.identity.icon
  if (!id) return { state: 'none' }
  const t = cleo.TextureManager.Instance.getTexture(id)
  if (!t) return e.textures.some(x => x.id === id) ? { state: 'loading' } : { state: 'missing' }
  return t.width > 0 ? { state: 'ready', width: t.width, height: t.height } : { state: 'loading' }
}

async function publishChecks(h: BridgeHost, target: PublishTarget): Promise<string> {
  const e = h.engine
  const projectName = (await projectInfo().catch(() => null))?.name ?? ''
  const checks = checkPublishSettings({
    target, scenes: e.sceneList, hasOpenScene: !!e.editorScene, mainSceneId: e.mainSceneId, settings: e.projectSettings,
    projectName, scripts: e.scriptAssets, templates: e.templates, editorBackend: readBackendPreference(), icon: iconState(e),
  })
  if (!checks.length) return `Publish checks (${target}): nothing to fix.`
  return `Publish checks (${target}; downloaded assets' licences are checked in the Publish window):\n`
    + checks.map(c => `  ${c.severity}: ${c.message}`).join('\n')
}

export async function project(p: any, getHost: GetHost): Promise<CommandResult> {
  const h = ready(getHost)
  if (!p.section) {
    return { text: `Sections (project {section, ...}):\n${Object.entries(SECTIONS).map(([k, s]) => `  ${k}: ${s.about}`).join('\n')}` }
  }
  const section = SECTIONS[p.section]
  if (!section) throw new Error(`No section "${p.section}": ${Object.keys(SECTIONS).join(', ')}.`)
  if (p.actions && p.section !== 'input') throw new Error('actions are for section "input".')
  if ([p.data !== undefined, !!p.set, !!p.actions].filter(Boolean).length > 1) throw new Error('Give one of data (the whole section), set (paths to change) or actions (input).')

  // A publish build: the Publish window opens, checked, for the user to accept (MenuBar's own flow).
  if (p.build) {
    if (p.section !== 'publish') throw new Error('build is for section "publish".')
    const target = p.build as PublishTarget
    window.dispatchEvent(new CustomEvent('cleo:agent-publish', { detail: { target } }))
    return { text: `The Publish window is open for a ${target} build, with its checks: the user reviews and accepts it there (or cancels). Publish only when the user asked to.\n${await publishChecks(h, target)}` }
  }

  const before = section.get(h)
  if (p.data === undefined && !p.set && !p.actions) {
    const extra = p.section === 'publish' ? `\n${await publishChecks(h, 'web')}` : ''
    return { text: `${p.section}: ${section.about}${extra}`, data: elide(before) }
  }

  let input: unknown
  let lines: string[] = []
  if (p.actions) {
    const res = applyActions(before as cleo.InputMap, p.actions as ActionSpec[])
    input = res.map
    lines = res.lines
  } else input = p.set ? applySet(before ?? {}, p.set) : p.data
  const next = section.parse(h, input)
  if (!p.actions) {
    // A render settings object is checked against the keys the renderer has; the others against their parse.
    const dropped = droppedFields(input, p.section === 'render' ? before : next)
    if (dropped.length) throw new Error(`Not fields of ${p.section}, so nothing changed: ${dropped.slice(0, 10).join('; ')}. project {section:"${p.section}"} shows them.`)
  }
  const label = `Project ${p.section}`
  section.put(h, next)
  h.history.push({ label, undo: () => section.put(getHost(), before), redo: () => section.put(getHost(), next) })
  // What the change does to the application (effects/projectEffects.ts).
  let effects = ''
  try {
    const e = h.engine
    effects = effectsBlock(projectEffects({
      section: p.section, before, after: next, scripts: e.scriptAssets,
      root: e.instance ? readScene(h).root : null,
      openScene: e.sceneList.find(sc => sc.id === e.openSceneId)?.name ?? 'the open scene',
      templates: e.templates,
    }))
  } catch { /* an effect that cannot be measured is left out */ }
  return {
    text: [`Changed ${p.section}${lines.length ? `: ${lines.join('; ')}` : ''}. One undo step.`, section.note, effects].filter(Boolean).join('\n'),
  }
}
