import * as cleo from 'cleo'
import type { Node, Scene } from 'cleo'
import { recordTileStroke } from '../tilemap/tilemapHistory'
import { recordStackEdit } from '../landscape/stackHistory'
import { applyHeightsTo } from '../landscape/heightmapImport'
import { setTerrainHeights } from '../../utils/terrainAccess'
import { gatherNavSoup } from '../../utils/navBakeSources'
import { bakeNav2D } from '../../utils/navBake2D'
import { saveGiBake } from '../../utils/giBakeStore'
import { editScene, ready, refIn, sleep, throwIfAborted, type BridgeHost, type CommandResult, type GetHost } from './bridgeHost'
import type { ProgressReporter } from './bridgeClient'
import { findLayer } from './tilemapLayers'
import { planTiles, type TilesSpec } from './tilePlan'
import { captureBefore, withCapture } from './shots'
import { nearestNames } from './inspect'
import { startWaterBake, waterBakeJobOf, waterBakeJobs } from '../water/waterBakeJobs'
import { effectsBlock } from './effects/effects'
import { giBakeEffects, giBakeStates } from './effects/sceneEffects'

// world_edit: the painted and baked world, as data. A tilemap's tiles (tilePlan.ts: a picture of rows and a legend,
// cells, filled rectangles, terrains autotiled), a landscape's ground (sculpt strokes, painted layers, foliage
// scattered from its materials) and the bakes the world needs (a nav mesh, 2D or 3D; light probes; a GI volume's
// capture). Each edit is recorded the way Studio's own brushes record theirs, and the whole call is ONE undo step
// (foliage excepted, as with the brush). Done with Studio's own code: the tilemap and landscape undo helpers, the nav
// mesh inspector's bake, the GI inspector's save.

const SCULPT_TOOLS = ['raise', 'lower', 'smooth', 'flatten', 'setHeight', 'ramp', 'noise', 'terrace', 'erode', 'hydro'] as const

/** Tell Studio a world node changed: the tab is unsaved and the history moves its baseline (useTilemapEdit's notify). */
function notifier(h: BridgeHost) {
  return (nodeId: string) => {
    h.engine.eventEmitter.emit('SCENE_CHANGED')
    h.engine.eventEmitter.emit('TERRAIN_EDITED', nodeId)
  }
}

// --- tiles ---------------------------------------------------------------------------------------------------

function editTiles(h: BridgeHost, scene: Scene, node: Node, spec: TilesSpec & { layer?: string }, label: string): string {
  if (!(node instanceof cleo.TilemapNode)) throw new Error(`"${node.name}" is a ${node.nodeType}: tiles are painted on a tilemap.`)
  const map = node.tilemap
  // Without a name: the first layer that has a tileset to paint from (a new map's own layer has none yet).
  const layer = spec.layer !== undefined ? findLayer(map, String(spec.layer)) : map.layers.find((_, i) => map.tilesetOf(i)) ?? map.layers[0]
  if (!layer) throw new Error(`"${node.name}" has no layers: add one first (scene_edit update {layers: [{add: "Ground", tileset: "<tileset>"}]}).`)
  const li = map.layerIndexById(layer.cfg.id)
  const plan = planTiles(spec)
  const tileset = map.tilesetOf(li)
  if (!tileset) throw new Error(`Layer "${layer.cfg.name}" has no tileset: give it one (scene_edit layers [{layer: "${layer.cfg.name}", tileset: "<name>"}]).`)
  const count = tileset.tileCount
  for (const w of [...plan.writes, ...plan.rects]) if (w.tile !== null && w.tile >= count)
    throw new Error(`Tile ${w.tile} is past the tileset's ${count} tiles (0-${count - 1}).`)
  const terrains = new Map<string, number>()
  for (const name of plan.terrains.keys()) {
    const t = tileset.terrains.find(x => x.name === name) ?? tileset.terrains.find(x => x.name.toLowerCase() === name.toLowerCase())
    if (!t) throw new Error(`The tileset has no terrain "${name}".${tileset.terrains.length ? ` Terrains: ${tileset.terrains.map(x => x.name).join(', ')}.` : ' It has none: give its tiles a terrain set (asset_write tileset terrains) or paint tile indexes.'}`)
    terrains.set(name, t.id)
  }
  const { edits } = map.recordEdits(() => {
    for (const r of plan.rects) map.fillRect(li, r.c0, r.r0, r.c1, r.r1, r.tile ?? -1)
    for (const w of plan.writes) if (w.tile === null) map.eraseTile(li, w.col, w.row); else map.setTile(li, w.col, w.row, w.tile)
    for (const [name, cells] of plan.terrains) map.paintTerrainRegion(li, cells, terrains.get(name)!)
  })
  const notify = notifier(h)
  recordTileStroke({ scene, nodeId: node.id, layerId: layer.cfg.id, label, push: h.history.push, notify }, edits)
  notify(node.id)
  return `tiles: ${edits.length} cell${edits.length === 1 ? '' : 's'} changed on layer "${layer.cfg.name}"`
}

// --- landscape ---------------------------------------------------------------------------------------------------

interface Stroke { at: number[]; radius: number; falloff?: number; shape?: 'circle' | 'square' }
interface TerrainSpec {
  sculpt?: (Stroke & { tool: string; amount?: number; target?: number; times?: number; noiseScale?: number; seed?: number; step?: number })[]
  paint?: (Stroke & { layer: string; amount?: number; target?: number; times?: number })[]
  foliage?: (Stroke & { erase?: boolean })[]
}

const point = (s: Stroke, what: string): [number, number, number] => {
  if (!Array.isArray(s.at) || s.at.length !== 2) throw new Error(`${what}: at is [x, z] in world metres.`)
  if (!(s.radius > 0)) throw new Error(`${what}: radius is metres, above 0.`)
  return [s.at[0], 0, s.at[1]]
}

function editTerrain(h: BridgeHost, scene: Scene, node: Node, spec: TerrainSpec, label: string): string[] {
  if (!(node instanceof cleo.LandscapeNode)) throw new Error(`"${node.name}" is a ${node.nodeType}: sculpt, paint and foliage go on a landscape.`)
  const terrain = node.terrain
  const stack = terrain.layerStack
  // Checked whole before anything moves.
  for (const [i, s] of (spec.sculpt ?? []).entries()) {
    point(s, `sculpt[${i}]`)
    if (!(SCULPT_TOOLS as readonly string[]).includes(s.tool)) throw new Error(`sculpt[${i}].tool is one of ${SCULPT_TOOLS.join(', ')}.`)
    if ((s.tool === 'flatten' || s.tool === 'setHeight') && typeof s.target !== 'number') throw new Error(`sculpt[${i}]: ${s.tool} needs target, a height in metres.`)
  }
  const slotOf = (ref: string) => {
    const slots = [...stack.paintSlots, ...stack.paintLayers] as { id: string; name?: string }[]
    const hit = slots.find(x => x.id === ref) ?? slots.find(x => (x.name ?? '').toLowerCase() === ref.toLowerCase())
    if (!hit) {
      const names = slots.map(x => x.name ?? x.id)
      throw new Error(`The landscape has no paint layer "${ref}".${names.length ? ` Layers: ${names.join(', ')}.` : ' Add one in its Layers panel (a road, a path) first.'}`)
    }
    return hit.id
  }
  const paints = (spec.paint ?? []).map((s, i) => ({ s, id: slotOf(String(s.layer)), p: point(s, `paint[${i}]`) }))
  for (const [i, s] of (spec.foliage ?? []).entries()) point(s, `foliage[${i}]`)

  const lines: string[] = []
  const notify = notifier(h)
  const putHeights = (t: cleo.Terrain, heights: Float32Array) => { applyHeightsTo({ terrain: t }, heights, setTerrainHeights) }
  recordStackEdit({
    scene, nodeId: node.id, label, push: h.history.push, notify: () => notify(node.id), channels: stack.usedChannels(), heights: putHeights,
  }, (_stack, t) => {
    for (const s of spec.sculpt ?? []) {
      const shape = { radius: s.radius, falloff: s.falloff ?? 0.5, shape: s.shape ?? 'circle' }
      // The amount is a rate per application (Studio's brush: per frame); `times` repeats it.
      const params: any = {
        tool: s.tool, amount: s.amount ?? (s.tool === 'raise' || s.tool === 'lower' || s.tool === 'noise' ? 1 : 0.5),
        target: s.target, noiseScale: s.noiseScale, noiseSeed: s.seed, terraceStep: s.step,
      }
      for (let k = 0; k < Math.max(1, Math.min(200, s.times ?? 1)); k++) t.sculptWith(point(s, 'sculpt'), shape, params)
      lines.push(`sculpt ${s.tool} at [${s.at.join(', ')}] r ${s.radius}${s.times && s.times > 1 ? ` x${s.times}` : ''}`)
    }
    for (const { s, id, p } of paints) {
      const shape = { radius: s.radius, falloff: s.falloff ?? 0.5, shape: s.shape ?? 'circle' }
      for (let k = 0; k < Math.max(1, Math.min(50, s.times ?? 1)); k++) t.paintLayerMask(id, p, shape, s.amount ?? 1, s.target ?? 1)
      lines.push(`paint ${s.layer} at [${s.at.join(', ')}] r ${s.radius}`)
    }
    // Foliage follows the ground as painted now (the landscape material's rules), as the brush does; not undone.
    for (const s of spec.foliage ?? []) {
      const p = point(s, 'foliage') as any
      const changed = s.erase ? t.eraseAllFoliage(p, s.radius) : t.scatterFoliageFromMaterials(p, s.radius)
      lines.push(`${s.erase ? 'erase' : 'scatter'} foliage at [${s.at.join(', ')}] r ${s.radius}${changed ? '' : ' (nothing to place: the materials there grow none)'}`)
    }
    return true
  })
  if (spec.foliage?.length) lines.push('(Foliage is not part of the undo step, as with the brush.)')
  return lines
}

// --- bakes ---------------------------------------------------------------------------------------------------------

async function bake(h: BridgeHost, getHost: GetHost, scene: Scene, node: Node, what: string, track: (n: Node) => Promise<void>, signal?: AbortSignal,
                    progress?: ProgressReporter): Promise<string> {
  switch (what) {
    case 'navmesh': {
      if (!(node instanceof cleo.NavMeshNode)) throw new Error(`"${node.name}" is a ${node.nodeType}: a nav mesh bake runs on a Nav Mesh node.`)
      await track(node)
      if (node.space === '2D') {
        const stats = bakeNav2D(scene, node)
        if (!stats) throw new Error('Nothing to bake over: paint a tilemap or add a Collider 2D first.')
        h.engine.eventEmitter.emit('SCENE_CHANGED', { kind: 'component', node })
        return `nav mesh (2D) baked: ${JSON.stringify(stats).slice(0, 200)}`
      }
      const started = performance.now()
      const gathered = gatherNavSoup(scene.root, { includeTerrain: true, terrainStep: 2, volume: node.invVolumeMatrix })
      const result = cleo.bakeNavMesh(gathered.soup, node.bake, { obstacles: gathered.obstacles, agentRadius: node.agentRadius })
      node.setData(result.data)
      node.bakedVolume = node.volumeBounds()
      h.engine.eventEmitter.emit('SCENE_CHANGED')
      return `nav mesh baked: ${result.regions} region${result.regions === 1 ? '' : 's'}, ${result.walkableTriangles} walkable triangles from ${gathered.colliders} collider${gathered.colliders === 1 ? '' : 's'}`
        + `${gathered.terrains ? ` and ${gathered.terrains} landscape${gathered.terrains === 1 ? '' : 's'}` : ''}, ${Math.round(performance.now() - started)} ms`
        + (result.walkableTriangles ? '' : '. Nothing walkable: give the floor a Collider (static), and check the bake settings (agent radius, max slope).')
    }
    case 'probes': {
      const probes: cleo.LightProbeNode[] = []
      const visit = (n: Node) => { if (n instanceof cleo.LightProbeNode) probes.push(n); for (const c of n.children) visit(c) }
      visit(node)
      if (!probes.length) throw new Error(`No Light Probe at or under "${node.name}".`)
      for (const p of probes) p.bake()
      return `light probes: ${probes.length} re-captured on the next frames (${probes.map(p => p.name).slice(0, 6).join(', ')})`
    }
    case 'gi': {
      if (!(node instanceof cleo.GIVolumeNode)) throw new Error(`"${node.name}" is a ${node.nodeType}: a GI bake saves a GI Volume's capture.`)
      const renderer = h.engine.instance?.renderer
      const live = h.engine.instance?.scene
      if (!renderer || !live) throw new Error('The renderer is not ready.')
      // The renderer captures a volume over some frames; the bake saves it once it is complete. A big volume takes
      // minutes: what is given up on is a capture that has not moved for 90 s.
      let end = Date.now() + 90_000
      let captured = -1
      let bytes: Uint8Array | ArrayBuffer | null = null
      while (!bytes) {
        throwIfAborted(signal)
        bytes = await renderer.gi.exportBake(node, live) as any
        if (bytes) break
        const state = renderer.gi.describe().find(d => d.id === node.id)
        if (state && state.captured > captured) { captured = state.captured; end = Date.now() + 90_000 }
        if (Date.now() > end) throw new Error('The GI capture made no progress for 90 s: try again in a moment.')
        // The capture moving is the call moving: the agent's server keeps waiting for it.
        if (state) progress?.({ message: state.loading ? 'Loading the saved capture' : 'Capturing the probes', progress: state.captured, total: state.probes })
        await sleep(1000)
      }
      await track(node)
      const id = cleo.newGiBakeId()
      await saveGiBake(id, bytes as any, node.bakeId)
      node.bakeId = id
      getHost().engine.eventEmitter.emit('SCENE_CHANGED', { kind: 'environment', node })
      return `GI bake saved for ${node.name} (${((bytes as any).byteLength / 1048576).toFixed(1)} MB): the scene and a published application load it instead of capturing`
    }
    case 'water': {
      if (!(node instanceof cleo.WaterVolumeNode)) throw new Error(`"${node.name}" is a ${node.nodeType}: a water bake settles a Water node's flow.`)
      if (!cleo.bakeable(node)) throw new Error('An endless ocean has no flow to settle: bake a river, a lake, or a sea with a shape.')
      // Everything joined to it is baked with it, as one system.
      for (const n of cleo.waterBakeGroup(node)) await track(n)
      const running = () => waterBakeJobOf(waterBakeJobs.getSnapshot(), node)
      const done = startWaterBake(node, 512, () => getHost().engine.eventEmitter.emit('SCENE_CHANGED', { kind: 'environment', node }))
      const stop = () => running()?.cancel()
      signal?.addEventListener('abort', stop)
      const timer = setInterval(() => { const job = running(); if (job) progress?.({ message: `${Math.round(job.seconds)} s of flow simulated`, progress: job.fraction, total: 1 }) }, 1000)
      try {
        const res = await done
        throwIfAborted(signal)
        if (res.error !== undefined) throw new Error(`Water bake: ${res.error}`)
        return `water flow baked (${res.waters.join(', ')}; ${res.cells.join(' x ')} cells). ${res.lines.map(l => `${l.warn ? 'Problem: ' : ''}${l.text}`).join(' ')}`
      } finally {
        clearInterval(timer)
        signal?.removeEventListener('abort', stop)
      }
    }
    default:
      throw new Error(`bake is ${['navmesh', 'probes', 'gi', 'water'].join(', ')} (lightmaps and occlusion maps are baked from a GI Volume's inspector).`)
  }
}

// --- the command -------------------------------------------------------------------------------------------------

export async function worldEdit(p: any, getHost: GetHost, signal?: AbortSignal, progress?: ProgressReporter): Promise<CommandResult> {
  const h = ready(getHost)
  const scene = editScene(h)
  const node = refIn(h, scene, p.node)
  if (!p.tiles && !p.terrain && !p.bake) throw new Error('world_edit needs tiles (a tilemap), terrain (a landscape) or bake.')
  for (const key of Object.keys(p.terrain ?? {})) if (!['sculpt', 'paint', 'foliage'].includes(key)) {
    throw new Error(`terrain.${key}: terrain takes ${['sculpt', 'paint', 'foliage'].join(', ')}${nearestNames(key, ['sculpt', 'paint', 'foliage']).length ? ` (did you mean ${nearestNames(key, ['sculpt', 'paint', 'foliage']).join(', ')}?)` : ''}.`)
  }
  const TILE_KEYS = ['layer', 'rows', 'legend', 'origin', 'cells', 'fill']
  for (const key of Object.keys(p.tiles ?? {})) if (!TILE_KEYS.includes(key)) {
    const near = nearestNames(key, TILE_KEYS)
    throw new Error(`tiles.${key}: tiles takes ${TILE_KEYS.join(', ')}${near.length ? ` (did you mean ${near.join(', ')}?)` : ''}.`)
  }
  const label = p.label || `World edit ${node.name}`
  const lines: string[] = []
  const before = await captureBefore(getHost, p.capture)
  await h.history.transaction(label, async track => {
    if (p.tiles) lines.push(editTiles(h, scene, node, p.tiles, label))
    if (p.terrain) lines.push(...editTerrain(h, scene, node, p.terrain, label))
    if (p.bake) lines.push(await bake(h, getHost, scene, node, String(p.bake), track, signal, progress))
  }, { atomic: true })
  // A sculpt or a repaint of the plants is a change a GI bake saw (effects/sceneEffects.ts).
  let effects = ''
  if (p.terrain) {
    try { effects = effectsBlock(giBakeEffects(giBakeStates(getHost, scene))) } catch { /* an effect that cannot be measured is left out */ }
  }
  return withCapture({ text: `${lines.join('\n')}\nOne undo step.${effects ? `\n${effects}` : ''}` }, p.capture, getHost, undefined, signal, before)
}
