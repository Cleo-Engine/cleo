import type { Tilemap, TilemapLayer } from 'cleo'
import { toRuntimeTileset, type TilesetAsset } from '../../utils/tilesets'

// scene_edit's `layers` field: a tilemap's layer settings as the Tilemap Layers panel edits them (docs/studio/
// tilemap-2d.md › Layers), by layer id or name. An agent cannot paint tiles; it can light a layer, make it collide,
// hide it, give it a tileset, add one or remove one. Every spec is checked before anything changes.

/** One entry of `layers`: an existing layer (`layer`, its id or name) to change or `remove`, or a new one (`add`). */
export interface LayerEditSpec {
  layer?: string
  add?: string
  remove?: boolean
  name?: string
  visible?: boolean
  opacity?: number
  lit?: boolean
  collision?: boolean
  ySorted?: boolean
  locked?: boolean
  order?: number
  zOffset?: number
  parallax?: [number, number]
  tileset?: string | null
}

const SETTINGS = ['name', 'visible', 'opacity', 'lit', 'collision', 'ySorted', 'locked', 'order', 'zOffset', 'parallax', 'tileset'] as const
const KEYS = new Set<string>(['layer', 'add', 'remove', ...SETTINGS])

/** A layer by id, else by name (case-insensitive); throws listing the map's layers when none or several match. */
export function findLayer(map: Tilemap, ref: string): TilemapLayer {
  const byId = map.layerById(ref)
  if (byId) return byId
  const named = map.layers.filter(l => l.cfg.name.toLowerCase() === ref.toLowerCase())
  if (named.length === 1) return named[0]
  const list = map.layers.map(l => `"${l.cfg.name}" (${l.cfg.id})`).join(', ')
  throw new Error(named.length
    ? `${named.length} layers are called "${ref}": name one by its id. Layers: ${list}.`
    : `No layer "${ref}". Layers: ${list}.`)
}

const isBool = (v: unknown) => typeof v === 'boolean'
const isNum = (v: unknown) => typeof v === 'number' && Number.isFinite(v)

/** The settings of `spec`, checked; the tileset resolved against the library (null unlinks). */
function checkSettings(spec: LayerEditSpec, tilesets: readonly TilesetAsset[], where: string): { tileset?: TilesetAsset | null } {
  for (const k of ['visible', 'lit', 'collision', 'ySorted', 'locked'] as const)
    if (spec[k] !== undefined && !isBool(spec[k])) throw new Error(`${where}: ${k} takes true or false.`)
  for (const k of ['opacity', 'order', 'zOffset'] as const)
    if (spec[k] !== undefined && !isNum(spec[k])) throw new Error(`${where}: ${k} takes a number.`)
  if (spec.parallax !== undefined && !(Array.isArray(spec.parallax) && spec.parallax.length === 2 && spec.parallax.every(isNum)))
    throw new Error(`${where}: parallax takes [x, y] (1 moves with the world, 0 stays with the camera).`)
  if (spec.name !== undefined && (typeof spec.name !== 'string' || !spec.name.trim())) throw new Error(`${where}: name takes a non-empty string.`)
  if (spec.tileset === undefined) return {}
  if (spec.tileset === null) return { tileset: null }
  const ref = String(spec.tileset)
  const asset = tilesets.find(t => t.id === ref) ?? tilesets.find(t => t.name.toLowerCase() === ref.toLowerCase())
  if (!asset) throw new Error(`${where}: no tileset "${ref}". Tilesets: ${tilesets.map(t => t.name).join(', ') || 'none'}.`)
  return { tileset: asset }
}

/** Write the checked settings of `spec` into `layer` (of `map`); returns what changed, for the op's report. */
function applySettings(map: Tilemap, layer: TilemapLayer, spec: LayerEditSpec, tileset: TilesetAsset | null | undefined): string[] {
  const cfg = layer.cfg
  const did: string[] = []
  if (spec.name !== undefined) { cfg.name = spec.name.trim(); did.push('name') }
  if (spec.visible !== undefined) { cfg.visible = spec.visible; did.push('visible') }
  if (spec.opacity !== undefined) { cfg.opacity = Math.min(1, Math.max(0, spec.opacity)); did.push('opacity') }
  if (spec.lit !== undefined) { if (spec.lit) cfg.lit = true; else delete cfg.lit; did.push('lit') }
  if (spec.collision !== undefined) { cfg.collision = spec.collision; did.push('collision') }
  if (spec.ySorted !== undefined) { cfg.ySorted = spec.ySorted; did.push('ySorted') }
  if (spec.locked !== undefined) { if (spec.locked) cfg.locked = true; else delete cfg.locked; did.push('locked') }
  if (spec.order !== undefined) { cfg.order = Math.round(spec.order); did.push('order') }
  if (spec.zOffset !== undefined) { cfg.zOffset = spec.zOffset; did.push('zOffset') }
  if (spec.parallax !== undefined) { cfg.parallax = [spec.parallax[0], spec.parallax[1]]; did.push('parallax') }
  if (tileset !== undefined) {
    cfg.tilesetId = tileset?.id ?? null
    // The map draws from its embedded copy: a layer naming a tileset the map never embedded would draw nothing.
    if (tileset) map.registerTileset(toRuntimeTileset(tileset))
    did.push(`tileset=${tileset?.name ?? 'none'}`)
  }
  map.layersChanged()
  return did
}

/**
 * Check `specs` (scene_edit's `layers`) against `map` and the tileset library, and return the edit that makes them:
 * it changes the map and reports one line per layer. Throws, changing nothing, at the first spec that is wrong.
 */
export function planLayerEdits(map: Tilemap, specs: unknown, tilesets: readonly TilesetAsset[]): (map: Tilemap) => string[] {
  if (!Array.isArray(specs) || !specs.length) throw new Error('layers takes a list: [{layer: "<id or name>", lit: true}, {add: "<name>"}, {layer: "...", remove: true}].')
  const plan: ((m: Tilemap) => string)[] = []
  let remaining = map.layers.length
  specs.forEach((raw, i) => {
    const spec = raw as LayerEditSpec
    const where = `layers[${i}]`
    if (!spec || typeof spec !== 'object') throw new Error(`${where} is not an object.`)
    for (const k of Object.keys(spec)) if (!KEYS.has(k)) throw new Error(`${where}: unknown "${k}". A layer takes: ${[...KEYS].join(', ')}.`)
    if ((spec.layer === undefined) === (spec.add === undefined)) throw new Error(`${where}: give either layer (an existing one, by id or name) or add (a new one's name).`)
    const { tileset } = checkSettings(spec, tilesets, where)
    if (spec.add !== undefined) {
      if (spec.remove) throw new Error(`${where}: a layer being added cannot be removed.`)
      const name = String(spec.add).trim()
      if (!name) throw new Error(`${where}: add takes the new layer's name.`)
      remaining++
      plan.push(m => {
        // Over every layer, in the band above the top one; with the tileset given, else the top layer's.
        const top = m.layers.reduce<TilemapLayer | null>((a, l) => (!a || l.cfg.order >= a.cfg.order ? l : a), null)
        const layer = m.addLayer({ name, order: top ? top.cfg.order + 1 : 0, tilesetId: top?.cfg.tilesetId ?? null })
        const did = applySettings(m, layer, spec, tileset)
        return `added "${layer.cfg.name}" (${layer.cfg.id})${did.length ? `: ${did.join(', ')}` : ''}`
      })
      return
    }
    const id = findLayer(map, String(spec.layer)).cfg.id
    if (spec.remove) {
      if (SETTINGS.some(k => spec[k] !== undefined)) throw new Error(`${where}: remove takes no other settings.`)
      if (--remaining < 1) throw new Error(`${where}: a tilemap keeps at least one layer.`)
      plan.push(m => {
        const at = m.layerIndexById(id)
        const name = m.layers[at]?.cfg.name
        m.removeLayer(at)
        return `removed "${name}" (${id})`
      })
      return
    }
    if (!SETTINGS.some(k => spec[k] !== undefined)) throw new Error(`${where}: nothing to change. A layer takes: ${SETTINGS.join(', ')}.`)
    plan.push(m => {
      const layer = m.layerById(id)!
      return `"${layer.cfg.name}" (${id}): ${applySettings(m, layer, spec, tileset).join(', ')}`
    })
  })
  return m => plan.map(step => step(m))
}

/** A layer as node_get and scene reads report it. */
export function describeLayer(layer: TilemapLayer, tilesetName: (id: string) => string | undefined) {
  const c = layer.cfg
  return {
    id: c.id, name: c.name,
    tileset: c.tilesetId ? (tilesetName(c.tilesetId) ?? c.tilesetId) : null,
    tiles: layer.tileCount,
    ...(c.visible ? {} : { visible: false }),
    ...(c.opacity !== 1 ? { opacity: c.opacity } : {}),
    order: c.order,
    ...(c.lit ? { lit: true } : {}),
    ...(c.collision ? { collision: true } : {}),
    ...(c.ySorted ? { ySorted: true } : {}),
    ...(c.locked ? { locked: true } : {}),
    ...(c.parallax[0] !== 1 || c.parallax[1] !== 1 ? { parallax: [c.parallax[0], c.parallax[1]] } : {}),
  }
}
