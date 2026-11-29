import {
  DecalNode, Geometry, Material, Model, ModelNode, Node, markEditorOnly,
  playerTemplateProblem, spawnClearance, spawnWorldOf, spawnWorldSignature, templateFootprint,
} from 'cleo'
import type { DecalColor, PlayerSpawnNode, Scene, SpawnFootprint } from 'cleo'
import { playerSpawnStatus, type PlayerSpawnState, type PlayerSpawnStatus } from './playerSpawnStatus'

// A Player Spawn's viewport marker, while the scene is edited: an arrow pointing down at the spot, floating just over
// where the template's head will be, and a disc on the ground under it as wide as the template. Both are green when
// the template fits there and red when it would start inside something solid (spawnClearance, from node data:
// an edited scene builds no bodies); grey while there is no template a player can be made from, in a 2D scene,
// or when the template has no colliders.
//
// Top-level nodes (not children of the spawn): the arrow points down world -Y and the disc lies on the ground
// whatever the spawn's tilt or scale. Each places itself every frame from its onUpdate; the fit is recomputed
// only when something it reads changed, at most every RECHECK_MS, and the colours are written only when it flips.

export const PLAYER_SPAWN_ARROW = '__debug__playerspawn_'
export const PLAYER_SPAWN_DISC = '__debug__playerspawndisc_'
/** The arrow's two parts, under its group. Not under the arrow's prefix, so the sweep never takes them for one. */
const ARROW_SHAFT = '__debug__playerspawnshaft'
const ARROW_HEAD = '__debug__playerspawnhead'

type Tone = 'clear' | 'blocked' | 'neutral'
const TONE: Record<Tone, [number, number, number]> = {
  clear: [0.2, 0.9, 0.35],
  blocked: [1, 0.25, 0.2],
  neutral: [0.6, 0.6, 0.6],
}
/** The marker's size without a template's colliders to go by: a person. */
const DEFAULT_EXTENT = { radius: 0.4, bottom: 0, top: 1.8 }
const RECHECK_MS = 100

/** What the marker's tick needs about a template: the editor library's record. */
export interface MarkerTemplate { name: string; nodeJson: unknown }
export type MarkerTemplateOf = (id: string) => MarkerTemplate | null

interface MarkerState {
  material: Material
  tone: Tone | null
  sig: string
  checkedAt: number
  extent: { radius: number; bottom: number; top: number }
  /** The disc's last placement, so an unmoved one is not written every frame. */
  discAt: string
}
const states = new WeakMap<Node, MarkerState>()

/** A number per JSON object, so a template saved (a new nodeJson) reads as changed. */
const jsonIds = new WeakMap<object, number>()
let nextJsonId = 1
const jsonId = (o: unknown): number => {
  if (!o || typeof o !== 'object') return 0
  let n = jsonIds.get(o)
  if (!n) { n = nextJsonId++; jsonIds.set(o, n) }
  return n
}

function buildArrow(name: string): { group: Node; material: Material } {
  const material = Material.Basic({ color: TONE.neutral }, { castShadow: false })
  const group = new Node(name)
  // Unit shapes, scaled per template: a resize never rebuilds geometry.
  const shaft = new ModelNode(ARROW_SHAFT, new Model(Geometry.Cylinder(12, 1, 1), material))
  const head = new ModelNode(ARROW_HEAD, new Model(Geometry.Cone(16, 1, 1), material))
  head.setRotation([180, 0, 0])   // the cone's apex is +Y: down it points
  group.addChild(shaft)
  group.addChild(head)
  markEditorOnly(group)
  return { group, material }
}

/** Size the arrow for a template `top` metres tall: its tip just over the head, pointing at the spot. */
function shapeArrow(group: Node, extent: { radius: number; top: number }): number {
  const length = Math.min(1.5, Math.max(0.4, 0.5 * extent.top))
  const tip = extent.top + 0.1
  const headLength = 0.4 * length, headRadius = Math.max(0.12, 0.6 * extent.radius)
  const shaftRadius = Math.max(0.03, 0.2 * extent.radius)
  const [shaft, head] = group.children
  shaft?.setScale([shaftRadius, length - headLength, shaftRadius])
  shaft?.setPosition([0, tip + headLength + (length - headLength) / 2, 0])
  head?.setScale([headRadius, headLength, headRadius])
  head?.setPosition([0, tip + headLength / 2, 0])
  return tip + length
}

function buildDisc(name: string): DecalNode {
  const disc = new DecalNode(name, { pattern: 'radial', receivers: 'all', angleFade: 0, depthFade: 0 })
  markEditorOnly(disc)
  return disc
}

function discStyle(tone: Tone) {
  const [r, g, b] = TONE[tone]
  const c = (a: number): DecalColor => [r, g, b, a]
  return { innerColor: c(0.28), outerColor: c(0.12), curve: 'power' as const, exponent: 0, falloff: 0, shape: 'circle' as const, ringColor: c(0.95), ringWidthPx: 2, emissive: 0 }
}

/** The spawn's finding: what the card shows, and the marker's tone. */
function judge(scene: Scene, spawn: PlayerSpawnNode, template: MarkerTemplate | null, footprint: SpawnFootprint | null): PlayerSpawnStatus {
  const base = { templateName: template?.name ?? null, blockedBy: null, problem: null }
  if (!spawn.templateId) return { ...base, state: 'none' }
  if (!template) return { ...base, state: 'missing' }
  const problem = playerTemplateProblem(template.nodeJson)
  if (problem) return { ...base, state: 'notPlayer', problem }
  if (scene.dimension === '2D') return { ...base, state: 'flat' }
  if (!footprint) return { ...base, state: 'noColliders' }
  const result = spawnClearance(footprint, { position: spawn.worldPosition, yawDeg: spawn.spawnYaw },
    spawnWorldOf(scene, (n) => n === spawn))
  return result.clear ? { ...base, state: 'clear' } : { ...base, state: 'blocked', blockedBy: result.blockedBy }
}

const toneOf = (state: PlayerSpawnState): Tone => state === 'clear' ? 'clear' : state === 'blocked' ? 'blocked' : 'neutral'

/** Build (once) and bind the marker of `spawn`. Called from reconcileEditorHelpers on every pass. */
export function ensurePlayerSpawnMarker(scene: Scene, spawn: PlayerSpawnNode, templateOf: MarkerTemplateOf | undefined): void {
  const arrowName = `${PLAYER_SPAWN_ARROW}${spawn.id}`
  const discName = `${PLAYER_SPAWN_DISC}${spawn.id}`
  let group = scene.getNodesByName(arrowName)[0]
  if (!group || !states.has(group)) {
    if (group) scene.removeNode(group)
    const built = buildArrow(arrowName)
    group = built.group
    states.set(group, { material: built.material, tone: null, sig: '', checkedAt: -Infinity, extent: { ...DEFAULT_EXTENT }, discAt: '' })
    scene.addNode(group)
  }
  const flat = scene.dimension === '2D'
  let disc = scene.getNodesByName(discName)[0] as DecalNode | undefined
  if (!disc && !flat) { disc = buildDisc(discName); scene.addNode(disc) }
  const arrow = group
  const state = states.get(arrow)!

  const tick = () => {
    if (!spawn.scene || spawn.markForRemoval) return
    const p = spawn.worldPosition
    arrow.setPosition([p[0], p[1], p[2]])

    // The fit: only when what it reads changed, and not more often than RECHECK_MS.
    const now = performance.now()
    if (now - state.checkedAt >= RECHECK_MS) {
      state.checkedAt = now
      const template = spawn.templateId ? templateOf?.(spawn.templateId) ?? null : null
      const sig = `${spawn.transformVersion}|${spawn.templateId}|${jsonId(template?.nodeJson)}|${flat ? 0 : spawnWorldSignature(scene)}`
      if (sig !== state.sig) {
        state.sig = sig
        const footprint = template ? templateFootprint(template.nodeJson) : null
        const status = judge(scene, spawn, template, footprint)
        playerSpawnStatus.set(spawn.id, status)
        state.extent = footprint && status.state !== 'notPlayer'
          ? { radius: Math.max(0.15, footprint.radius), bottom: footprint.bottom, top: Math.max(0.3, footprint.top) }
          : { ...DEFAULT_EXTENT }
        const height = shapeArrow(arrow, state.extent)
        spawn._setSpawnMarkerExtent(state.extent.radius, height)
        const tone = toneOf(status.state)
        if (tone !== state.tone) {
          state.tone = tone
          state.material.properties.set('color', TONE[tone])
          if (disc) disc.radial = discStyle(tone)
        }
      }
    }
    if (disc) {
      // The disc spans the ground around the feet: a spawn standing on (or just above) the floor marks it.
      const r = state.extent.radius * 1.15, y = p[1] + state.extent.bottom - 0.1
      const at = `${p[0]},${y},${p[2]},${r}`
      if (at !== state.discAt) {
        state.discAt = at
        disc.setPosition([p[0], y, p[2]])
        disc.size = [2 * r, 1, 2 * r]
      }
    }
  }
  tick()
  arrow.onUpdate = tick
}

/** Whether `node` is one of the markers, and whose (the spawn's id), for the reconciler's sweep. */
export function playerSpawnMarkerOwner(node: Node): string | null {
  if (node.name.startsWith(PLAYER_SPAWN_DISC)) return node.name.slice(PLAYER_SPAWN_DISC.length)
  if (node.name.startsWith(PLAYER_SPAWN_ARROW)) return node.name.slice(PLAYER_SPAWN_ARROW.length)
  return null
}

/** Take a marker node away, its geometry with it. */
export function dropPlayerSpawnMarkerNode(scene: Scene, node: Node): void {
  const owner = playerSpawnMarkerOwner(node)
  scene.removeNode(node)
  for (const child of node.children) if (child instanceof ModelNode) child.dispose()
  if (owner && node.name.startsWith(PLAYER_SPAWN_ARROW)) playerSpawnStatus.delete(owner)
}
