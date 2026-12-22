import type { Node, Scene } from 'cleo'
import { isCameraType } from 'cleo'
import { subtreeBounds, type SubtreeBounds } from '../../viewport/frameNode'
import { getScriptIdOf, upgradeScriptVar, type ScriptAsset } from '../../../utils/scripts'
import { nodePath, userChildren, walkUserNodes } from '../nodeRefs'
import type { GetHost } from '../bridgeHost'
import { count, note, warn, type Effect } from './effects'
import { scriptFacts } from './scriptFacts'
import { copiesEffects } from './systemEffects'

// What a scene change does to the application, for the Effects of scene_edit (and of a material or asset linked to
// nodes): bodies that will fall, shapes that touch nothing, what the application camera will not see, a scene nothing
// lights, the scripts it starts and the names they look up, the scenes a template change reaches. Only the nodes the
// call touched (and what is under them) are looked at, so a big scene stays cheap. Bounds-based: each line says what it
// checked.

/** Most nodes looked at, the touched ones and what is under them. */
const NODES_MAX = 200
/** A body resting this close above a support stands on it (metres). */
const REST_GAP = 0.05
/** The aspect the application camera is checked at when the viewport says nothing: a wide screen, which sees the most. */
const CHECK_ASPECT = 16 / 9

export interface SceneEffectsInput {
  scene: Scene
  /** The nodes the call created or changed. */
  touched: readonly Node[]
  /** 2D or 3D: physics, the camera and lighting are checked for the scene's own dimension. */
  dimension: '2D' | '3D'
  scripts: readonly ScriptAsset[]
  /** The tab edits a template (its id): how far the change reaches. */
  template?: { id: string; name: string } | null
  /** The project's scenes: their saved references say which hold a template. */
  scenes?: readonly { id: string; name: string; refs?: { templateIds?: string[] } }[]
  /** Variants of the edited template. */
  variants?: readonly string[]
  /** The scene's GI Volumes that have a saved bake, and whether it still fits (giBakeStates). */
  giBakes?: readonly GiBakeState[]
}

/** A GI Volume with a saved bake, for the Effects: whether the scene's static geometry still fits it. */
export interface GiBakeState {
  path: string
  stale: boolean
  /** First seen stale this session (for this bake): said once, not after every edit that follows. */
  fresh: boolean
}

const isDynamic = (n: Node) => n.nodeType === 'collider' && (n as any).mass > 0 && (n as any).simulatePhysics !== false
const isSupport = (n: Node) => (n.nodeType === 'collider' && !((n as any).mass > 0)) || n.nodeType === 'landscape'
  || (n.nodeType === 'tilemap')
const has3DBounds = (n: Node) => ['model', 'instancedModel', 'sprite', 'animatedSprite', 'decal', 'landscape'].includes(n.nodeType)

/** The touched nodes still in the scene, and their user descendants, up to NODES_MAX. */
function inScope(scene: Scene, touched: readonly Node[]): Node[] {
  const out = new Set<Node>()
  for (const n of touched) {
    if (out.size >= NODES_MAX) break
    if (!scene.getNodeById(n.id)) continue
    out.add(n)
    walkUserNodes(n, c => { if (out.size < NODES_MAX) out.add(c) })
  }
  return [...out]
}

/** The camera the application starts with: the first active camera of the scene's own (user) nodes, breadth first. */
export function appCamera(scene: Scene, dimension: '2D' | '3D'): Node | null {
  const want = dimension === '2D' ? 'camera2D' : 'camera'
  let level: Node[] = [scene.root]
  while (level.length) {
    const next: Node[] = []
    for (const n of level) {
      for (const c of userChildren(n)) {
        const match = want === 'camera2D' ? c.nodeType === 'camera2D' : isCameraType(c.nodeType)
        if (match && (want === 'camera2D' || (c as any).active !== false)) return c
        next.push(c)
      }
    }
    level = next
  }
  return null
}

/** Whether the box `b` is out of a perspective camera's view (centre and radius against its cone, its near and far). */
export function outOfView(cam: { worldPosition: ArrayLike<number>; worldForward: ArrayLike<number>; camera?: any }, b: SubtreeBounds): boolean {
  const c = cam.camera
  if (!c || c.type === 'orthographic') return false
  const p = cam.worldPosition, f = cam.worldForward
  const v = [b.center[0] - p[0], b.center[1] - p[1], b.center[2] - p[2]]
  const r = Math.hypot(b.size[0], b.size[1], b.size[2]) / 2
  const d = v[0] * f[0] + v[1] * f[1] + v[2] * f[2]
  if (d + r < (c.near ?? 0.1) || d - r > (c.far ?? 1000)) return true
  const lateral = Math.hypot(v[0] - d * f[0], v[1] - d * f[1], v[2] - d * f[2])
  // The wider of the two half angles, so "not seen" is only said of what is clearly out.
  const halfV = ((c.fov ?? 60) * Math.PI) / 360
  const halfH = Math.atan(Math.tan(halfV) * Math.max(c.ratio || CHECK_ASPECT, 1))
  return lateral - r > Math.max(d, 0) * Math.tan(halfH)
}

/** What a body can come to rest on: static colliders, landscapes and tilemaps, with their world boxes. */
export type Supports = { node: Node; b: SubtreeBounds }[]

/** The scene's supports, measured once for a whole call. */
export function supportsOf(scene: Scene): Supports {
  const out: Supports = []
  walkUserNodes(scene.root, n => {
    if (!isSupport(n)) return
    const b = subtreeBounds(n)
    if (b) out.push({ node: n, b })
  })
  return out
}

/** What stands under `b` within its footprint: the highest support top at or below its bottom, and how far down. */
export function supportBelow(supports: Supports, b: SubtreeBounds, skip: (n: Node) => boolean): { node: Node; gap: number } | null {
  let best: { node: Node; gap: number } | null = null
  for (const { node, b: s } of supports) {
    if (skip(node)) continue
    const overlaps = s.min[0] <= b.max[0] && s.max[0] >= b.min[0] && s.min[2] <= b.max[2] && s.max[2] >= b.min[2]
    if (!overlaps || s.max[1] > b.min[1] + REST_GAP + Math.max(0.5, b.size[1])) continue
    const gap = Math.max(0, b.min[1] - s.max[1])
    if (!best || gap < best.gap) best = { node, gap }
  }
  return best
}

/** Most falling bodies measured in one call (a call placing hundreds of copies says it of the first ones). */
const FALLS_MAX = 20

export function sceneEffects(input: SceneEffectsInput): Effect[] {
  const { scene, dimension } = input
  const nodes = inScope(scene, input.touched)
  const out: Effect[] = []
  const path = (n: Node) => nodePath(n, scene.root)
  const inside = new Set(nodes)
  let supports: Supports | null = null
  let fallsChecked = 0

  for (const n of nodes) {
    const any = n as any
    // Physics (3D bodies; a 2D body's shapes are its size).
    if (n.nodeType === 'collider') {
      if (!any.shapes?.length) out.push(warn(`${path(n)}: a Collider with no shapes touches nothing. Give it shapes (scene_edit update shapes:"fit" boxes its meshes).`))
      if (any.mask === 0) out.push(warn(`${path(n)}: its mask is empty, so it collides with nothing.`))
      if (isDynamic(n) && any.linearConstraints?.[1] !== 0 && dimension === '3D' && fallsChecked++ < FALLS_MAX) {
        const b = subtreeBounds(n)
        if (b) {
          supports ??= supportsOf(scene)
          const under = supportBelow(supports, b, s => s === n || isUnder(s, n))
          if (!under) out.push(warn(`${path(n)} (mass ${any.mass}) falls: no static collider, landscape or tilemap under its footprint.`))
          else if (under.gap > 0.5) out.push(note(`${path(n)} (mass ${any.mass}) drops ${under.gap.toFixed(1)} m onto ${path(under.node)} when the application starts.`))
        }
      }
    }
    if (n.nodeType === 'trigger' && !any.is2D && !any.shapes?.length) out.push(warn(`${path(n)}: a Trigger with no shapes detects nothing. Give it shapes.`))
    if (n.nodeType === 'character' && n.parent?.nodeType !== 'collider') {
      out.push(warn(`${path(n)}: a Character not under a Collider has no body: it neither moves nor collides. Put it under a Collider holding its capsule.`))
    }
    // Seen or not.
    if (n.visible === false && inside.has(n) && input.touched.includes(n)) out.push(note(`${path(n)} is hidden (visible: false): the application does not show it.`))
    const sc = n.scale
    if (sc && (sc[0] === 0 || sc[1] === 0 || sc[2] === 0)) out.push(warn(`${path(n)} has a scale of 0: it is invisible and its shapes are flat.`))
  }

  out.push(...copiesEffects(input.touched, path))

  // The application camera: what of the touched nodes it will not see, or that the scene has none.
  if (dimension === '3D') {
    const visual = nodes.filter(n => has3DBounds(n) && n.visible !== false)
    if (visual.length) {
      const cam = appCamera(scene, '3D')
      if (!cam) {
        let spawn = false
        walkUserNodes(scene.root, c => { if (c.nodeType === 'startPoint') spawn = true })
        if (!spawn) out.push(warn('The scene has no camera and no Start Point: Play has nothing to look through. Add a Camera (or a Start Point whose template holds one).'))
      } else {
        const unseen = input.touched.filter(t => visual.includes(t) || walkSome(t, c => visual.includes(c)))
          .filter(t => { const b = subtreeBounds(t); return !!b && outOfView(cam as any, b) })
        if (unseen.length) {
          out.push(note(`The application camera (${path(cam)}) does not see ${unseen.slice(0, 3).map(path).join(', ')}${unseen.length > 3 ? ` and ${unseen.length - 3} more` : ''} where it starts. capture {"camera":"app"} shows its view.`))
        }
      }
      // Lighting: meshes and nothing to light them but the environment.
      let lit = false
      walkUserNodes(scene.root, c => { if (['light', 'skyLight', 'skyAtmosphere', 'skybox'].includes(c.nodeType)) lit = true })
      if (!lit) out.push(warn('Nothing lights this scene (no light, Sky Light or sky): its meshes show dark. Add a Directional light (the sun) or a Sky Light.'))
    }
  }

  // Scripts the call attached or touched: what they run, the names they look up that the scene lacks.
  const names = new Set<string>()
  walkUserNodes(scene.root, c => { names.add(c.name) })
  const told = new Set<string>()
  for (const n of nodes) {
    const id = getScriptIdOf(n)
    if (!id || told.has(`${id}:${n.id}`)) continue
    const asset = input.scripts.find(a => a.id === id)
    if (!asset) continue
    told.add(`${id}:${n.id}`)
    const f = scriptFacts(asset.source)
    if (input.touched.includes(n)) {
      const plays = [f.handlers.length ? f.handlers.join(', ') : 'no handlers', f.actions.length ? `reads ${f.actions.join(', ')}` : ''].filter(Boolean).join('; ')
      out.push(note(`${path(n)} runs ${asset.name}: ${plays}.`))
    }
    const missing = f.finds.filter(name => !name.includes('/') && !names.has(name))
    if (missing.length) out.push(warn(`${asset.name} on ${path(n)} looks up ${missing.map(m => `"${m}"`).join(', ')}, not in this scene: it gets nothing there.`))
    // Node and asset fields left empty.
    const empty = asset.variables.filter(v => !v.hidden).filter(v => {
      const t = upgradeScriptVar(v).type as any
      if (t?.kind !== 'node' && t?.kind !== 'asset') return false
      // A script's fields are properties of its node (scene_edit scriptFields and the inspector write them there).
      const value = (n as any)[v.name] ?? n.getVariable(v.name)
      return value === null || value === undefined || value === ''
    }).map(v => v.name)
    if (empty.length) out.push(warn(`${asset.name} on ${path(n)}: ${empty.join(', ')} ${empty.length === 1 ? 'is' : 'are'} empty (scene_edit scriptFields sets ${empty.length === 1 ? 'it' : 'them'}).`))
  }

  out.push(...giBakeEffects(input.giBakes ?? []))

  // A template's change reaches every placement and variant.
  if (input.template) {
    const placed = (input.scenes ?? []).filter(s => s.refs?.templateIds?.includes(input.template!.id)).map(s => s.name)
    const variants = input.variants ?? []
    if (placed.length || variants.length) {
      out.push(note(`Template "${input.template.name}" is placed in ${count(placed.length, 'scene')}${placed.length ? ` (${placed.slice(0, 4).join(', ')}${placed.length > 4 ? '…' : ''})` : ''}`
        + `${variants.length ? ` and has ${count(variants.length, 'variant')} (${variants.slice(0, 4).join(', ')})` : ''}: they all change once it is saved (scene_save).`))
    }
  }
  return out
}

/**
 * A saved GI bake the change has put out of step with the geometry round its volume: the volume captures again at every
 * reopen and Play until a new one is saved. Said the first time it is seen stale, with how to save a new one.
 */
export function giBakeEffects(states: readonly GiBakeState[]): Effect[] {
  return states.filter(s => s.stale && s.fresh).map(s => note(
    `GI Volume ${s.path}: its saved bake no longer fits the static geometry round it, so it captures again when the scene reopens or plays. `
    + `Once the scenery is placed, world_edit {node:"${s.path}", bake:"gi"} saves a new one (scene_save keeps it).`))
}

/** Bakes said stale already, by `<volume id>:<bake id>`: a later edit near the same volume says nothing new. */
const toldStale = new Set<string>()

/**
 * The open scene's GI Volumes with a saved bake, each checked against the geometry round it now (GiSystem.bakeStatus).
 * Empty when the renderer has none to check, or the scene has no baked volume.
 */
export function giBakeStates(getHost: GetHost, scene: Scene): GiBakeState[] {
  const gi = getHost().engine.instance?.renderer?.gi
  const volumes = [...(scene.giVolumes ?? [])].filter(v => v.bakeId)
  if (!gi || !volumes.length) return []
  // World matrices catch up with an edit only in the next frame's update: the check reads them now.
  scene.root.updateTransforms(null)
  return volumes.map(v => {
    const stale = gi.bakeStatus(v, scene) === 'stale'
    const key = `${v.id}:${v.bakeId}`
    const fresh = stale && !toldStale.has(key)
    if (fresh) toldStale.add(key)
    return { path: nodePath(v, scene.root), stale, fresh }
  })
}

function isUnder(n: Node, ancestor: Node): boolean {
  for (let p = n.parent; p; p = p.parent) if (p === ancestor) return true
  return false
}

function walkSome(root: Node, pred: (n: Node) => boolean): boolean {
  let found = false
  walkUserNodes(root, n => { if (!found && pred(n)) found = true })
  return found
}

/** The input for `scene` from Studio's state: its dimension, the scripts, and the template the tab edits, if any. */
export function sceneEffectsInput(getHost: GetHost, scene: Scene, touched: readonly Node[]): SceneEffectsInput {
  const e = getHost().engine
  const tab = e.activeTab
  const templateId = tab?.kind === 'template' ? tab.templateId ?? null : null
  return {
    scene, touched,
    dimension: e.sceneDimension === '2D' ? '2D' : '3D',
    scripts: e.scriptAssets,
    template: templateId ? { id: templateId, name: e.templates.find(t => t.id === templateId)?.name ?? tab!.title } : null,
    scenes: e.sceneList,
    variants: templateId ? e.templates.filter(t => t.variant?.baseTemplateId === templateId).map(t => t.name) : [],
    giBakes: giBakeStates(getHost, scene),
  }
}
