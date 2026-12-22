import {
  ModelNode, AnimatedModel, AnimatedSpriteNode, SoundNode, MusicNode, DialogueNode, JointNode, DataBindingNode, ownedSoundsGroup, isEditorOwnedName,
  dataHub, keyableProperties, mapSources, OPEN_MAP_SOURCES,
  splitEventName, eventChannelOr, MUSIC_EVENTS, DIALOGUE_EVENTS, JOINT_EVENTS, ANIMATION_CHANNEL,
  type Node, type AnimationStateMachine, type NameKind, type MapSourceDef,
} from 'cleo'
import { skinnedModelNodeOf } from '../../../utils/models'
import type { AnimationAsset } from '../../../utils/animationAssets'
import type { RigAsset } from '../../../utils/rigAssets'
import type { Template } from '../../../utils/templates'

// Where a typed name field's choices come from (`clip: ClipName`, `sound: SoundName`, ... — see
// src/core/scripting/fieldTypes.ts), for a script's field and an engine node's declared property alike. Every source reads the node's SURROUNDINGS the way the script will at
// runtime: the clips of the character the node belongs to, the cues of its nearest `Sounds` group, the
// sockets on its skeleton. The value stays a plain string, so a choice the list cannot see is still kept
// (the inspector flags it rather than dropping it).

/** One offered value, optionally under a group header (e.g. the rig a clip belongs to). */
export type PickChoice = { value: string; group?: string; label?: string }

export type PickContext = {
  /** The scene the node lives in: owner walks stop BELOW its root, which would mean "the whole level". */
  sceneRoot: Node | null | undefined
  rigs: RigAsset[]
  animations: AnimationAsset[]
  templates: Template[]
  /** Shared animators, for a trigger field with no character above it (a weapon's move). */
  animControllers?: { name: string; machine: AnimationStateMachine }[]
  /** The project's input actions, bare names (an `ActionName`). */
  actions?: readonly string[]
  /** The project's scenes, by name (a `SceneName`). */
  scenes?: readonly string[]
  /** The project's collision layer names, index 0 being layer 1 (a `LayerName`); unnamed ones are skipped. */
  layers?: readonly string[]
  /** The project's sound surfaces (a `SurfaceName` holds the id, shown by name). */
  surfaces?: readonly { id: string; name: string }[]
  /** The project's live data sources (a `DataSourceName` holds the id, shown by name), with the fields each declares. */
  dataSources?: readonly { id: string; name: string; fields: readonly { name: string }[] }[]
  /** The mixer's buses (a `BusName` holds the id, shown by name). */
  buses?: readonly { id: string; name: string }[]
  /** The project's videos (a `VideoName` holds the id, shown by name). */
  videos?: readonly { id: string; name: string }[]
}

const isHelper = (n: Node) => isEditorOwnedName(n.name)

/** `node` and its ancestors up to (not including) the scene root, nearest first. */
function ownersOf(node: Node, sceneRoot: Node | null | undefined): Node[] {
  const out: Node[] = []
  for (let a: Node | null = node; a && a !== sceneRoot && a.parent; a = a.parent) out.push(a)
  // A node with no parent at all (a template tab's own root) is still its own owner.
  if (!node.parent) out.push(node)
  return out
}

const unique = (choices: PickChoice[]): PickChoice[] => {
  const seen = new Set<string>()
  return choices.filter(c => {
    const key = `${c.group ?? ''}\u0000${c.value}`
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

/** The skinned model of the character `node` belongs to: the nearest one at or under an ancestor. */
function ownerSkinnedModel(node: Node, ctx: PickContext): ModelNode | null {
  for (const a of ownersOf(node, ctx.sceneRoot)) {
    const found = skinnedModelNodeOf(a)
    if (found) return found
  }
  return null
}

/** Every clip in the project, grouped by the rig that plays it. */
function allClips(ctx: PickContext): PickChoice[] {
  const byId = new Map(ctx.animations.map(a => [a.id, a]))
  const out: PickChoice[] = []
  const placed = new Set<string>()
  for (const rig of ctx.rigs) {
    const ids = new Set([...(rig.animationIds ?? []), ...ctx.animations.filter(a => a.rigId === rig.id).map(a => a.id)])
    for (const id of ids) {
      const anim = byId.get(id)
      if (!anim) continue
      placed.add(id)
      for (const clip of anim.clips) out.push({ value: clip.name, group: rig.name })
    }
  }
  for (const anim of ctx.animations) {
    if (placed.has(anim.id)) continue
    for (const clip of anim.clips) out.push({ value: clip.name, group: 'Other clips' })
  }
  return out
}

function clipChoices(node: Node, ctx: PickContext): PickChoice[] {
  const model = ownerSkinnedModel(node, ctx)
  const live = model?.model instanceof AnimatedModel ? model.model.animations : null
  if (live?.length) {
    const group = modelOwnerName(model!)
    return live.map(a => ({ value: a.name, group }))
  }
  // No character above: a weapon's move, say, which is only put in a hand at runtime. Offer everything.
  return allClips(ctx)
}

/** The name to head a character's clips with: the model's holder (the template/instance), not "Mesh_0". */
function modelOwnerName(model: ModelNode): string {
  for (let a: Node | null = model; a; a = a.parent) {
    if (a.parent && !(a instanceof ModelNode)) return a.name
  }
  return model.name
}

const triggersOf = (sm: AnimationStateMachine | null | undefined): string[] =>
  (sm?.parameters ?? []).filter(p => p.type === 'trigger').map(p => p.name)

const paramsOf = (sm: AnimationStateMachine | null | undefined): string[] =>
  (sm?.parameters ?? []).filter(p => p.type !== 'trigger').map(p => p.name)

/** The parameters (not triggers) of the animator of the character `node` belongs to; else every shared animator's. */
function paramChoices(node: Node, ctx: PickContext): PickChoice[] {
  const model = ownerSkinnedModel(node, ctx)
  const own = paramsOf(model?.animator?.getStateMachine())
  if (own.length) return own.map(value => ({ value, group: modelOwnerName(model!) }))
  return (ctx.animControllers ?? []).flatMap(c => paramsOf(c.machine).map(value => ({ value, group: c.name })))
}

/**
 * The triggers of the animator of the character `node` belongs to — what its script fires to play an
 * Actions-layer state. A weapon's move has no character above it: every shared animator's, by animator.
 */
function triggerChoices(node: Node, ctx: PickContext): PickChoice[] {
  const model = ownerSkinnedModel(node, ctx)
  const own = triggersOf(model?.animator?.getStateMachine())
  if (own.length) return own.map(value => ({ value, group: modelOwnerName(model!) }))
  return (ctx.animControllers ?? []).flatMap(c => triggersOf(c.machine).map(value => ({ value, group: c.name })))
}

function soundChoices(node: Node): PickChoice[] {
  const group = ownedSoundsGroup(node)
  if (!group) return []
  return group.children.filter(c => c.nodeType === 'sound' && !isHelper(c)).map(c => ({ value: c.name }))
}

function socketChoices(node: Node, ctx: PickContext): PickChoice[] {
  for (const a of ownersOf(node, ctx.sceneRoot)) {
    const names = new Set<string>()
    const queue: Node[] = [a]
    while (queue.length) {
      const n = queue.shift()!
      if (isHelper(n)) continue
      if (n instanceof ModelNode) n.socketNames.forEach(s => names.add(s))
      queue.push(...n.children)
    }
    if (names.size) return [...names].map(value => ({ value }))
  }
  return []
}

function nodeChoices(node: Node): PickChoice[] {
  const out: PickChoice[] = []
  const walk = (n: Node) => {
    for (const c of n.children) {
      if (isHelper(c)) continue
      out.push({ value: c.name, group: 'Inside' })
      walk(c)
    }
  }
  walk(node)
  for (const s of node.parent?.children ?? []) {
    if (s !== node && !isHelper(s)) out.push({ value: s.name, group: 'Beside' })
  }
  return out
}

/**
 * The clips and machine states of the sprite animation set on `node` or under it (a character body's sprite
 * child), or beside it: what `AnimatedSpriteNode.play` takes.
 */
function spriteClipChoices(node: Node): PickChoice[] {
  const out: PickChoice[] = []
  const add = (s: AnimatedSpriteNode) => {
    const set = s.animationSet
    if (!set) return
    for (const c of set.clips) out.push({ value: c.name, group: `Clips of ${s.name}` })
    for (const st of set.machine?.states ?? []) out.push({ value: st.name, group: `States of ${s.name}` })
  }
  const walk = (n: Node) => { if (n instanceof AnimatedSpriteNode) add(n); for (const c of n.children) if (!isHelper(c)) walk(c) }
  walk(node)
  if (out.length === 0 && node.parent) walk(node.parent)
  return out
}

/**
 * The slices of the sample a Sound node plays: the node's own (its Slice row), or for a script's field, those of the
 * Sound nodes under it, by node.
 */
function sliceChoices(node: Node): PickChoice[] {
  if (node instanceof SoundNode) return node.slices.map(value => ({ value }))
  const out: PickChoice[] = []
  const walk = (n: Node) => {
    for (const c of n.children) {
      if (isHelper(c)) continue
      if (c instanceof SoundNode) for (const value of c.slices) out.push({ value, group: `Slices of ${c.name}` })
      walk(c)
    }
  }
  walk(node)
  return out
}

/** The values a name field of `kind` can take on `node`. Empty when there is nothing to offer. */
export function pickChoices(kind: NameKind, node: Node, ctx: PickContext): PickChoice[] {
  switch (kind) {
    case 'clip': return unique(clipChoices(node, ctx))
    case 'sound': return unique(soundChoices(node))
    case 'socket': return unique(socketChoices(node, ctx))
    case 'template': return unique(ctx.templates.map(t => ({ value: t.name })))
    case 'node': return unique(nodeChoices(node))
    case 'trigger': return unique(triggerChoices(node, ctx))
    case 'spriteClip': return unique(spriteClipChoices(node))
    case 'param': return unique(paramChoices(node, ctx))
    case 'action': return unique((ctx.actions ?? []).map(value => ({ value })))
    case 'scene': return unique((ctx.scenes ?? []).map(value => ({ value })))
    case 'layer': return unique((ctx.layers ?? []).filter(Boolean).map(value => ({ value })))
    case 'slice': return unique(sliceChoices(node))
    case 'surface': return (ctx.surfaces ?? []).map(s => ({ value: s.id, label: s.name }))
    case 'dataSource': return (ctx.dataSources ?? []).map(s => ({ value: s.id, label: s.name }))
    case 'dataField': return unique(dataFieldChoices(node, ctx))
    case 'propertyPath': return unique(propertyPathChoices(node))
    case 'bus': return (ctx.buses ?? []).map(b => ({ value: b.id, label: b.name }))
    case 'video': return (ctx.videos ?? []).map(v => ({ value: v.id, label: v.name }))
    case 'mapImagery': return mapSourceChoices('imagery')
    case 'mapTerrain': return mapSourceChoices('terrain')
  }
}

/**
 * A Data Binding's (or a script's) data field: the fields its source declares, then those its latest readings carry
 * (a source that keeps every value names none of them until one arrives, in Options ▸ Project ▸ Data's Connect or Play).
 */
function dataFieldChoices(node: Node, ctx: PickContext): PickChoice[] {
  const sourceId = node instanceof DataBindingNode ? node.source : ''
  const sources = sourceId ? (ctx.dataSources ?? []).filter(s => s.id === sourceId || s.name === sourceId) : (ctx.dataSources ?? [])
  const out: PickChoice[] = []
  for (const s of sources) {
    for (const f of s.fields) out.push({ value: f.name, group: s.name })
    for (const name of Object.keys(dataHub().state(s.id)?.last?.values ?? {})) out.push({ value: name, group: s.name })
  }
  return out
}

/**
 * The properties a property path can name: those of the node a Data Binding writes to (its parent, the node it names,
 * or the first it would match), else of the node itself. What the Sequencer keys (keyableProperties).
 */
function propertyPathChoices(node: Node): PickChoice[] {
  let target: Node | null | undefined = node
  if (node instanceof DataBindingNode) {
    if (node.target === 'node') target = node.targetId ? node.scene?.getNodeById(node.targetId) : null
    else if (node.target === 'match') {
      const isCandidate = (n: Node) => !(n instanceof DataBindingNode) && !isHelper(n) && !n.name.startsWith('__')
      if (node.matchIn === 'group') target = node.scene?.nodesInGroup(node.matchGroup).find(isCandidate)
      else {
        const root = node.matchRootId ? node.scene?.getNodeById(node.matchRootId) : node.parent
        target = root?.children.find(isCandidate)
      }
    } else target = node.parent
  }
  if (!target) return []
  return keyableProperties(target).map(p => ({ value: p.path, label: p.label ? `${p.label} (${p.path})` : p.path }))
}

/** The map sources that hold `holds`: the open ones, then the project's (the engine has them: EngineContext sets them). */
function mapSourceChoices(holds: MapSourceDef['holds']): PickChoice[] {
  const open = new Set(OPEN_MAP_SOURCES.map(s => s.id))
  return mapSources().filter(s => s.holds === holds).map(s => ({ value: s.id, label: s.name, group: open.has(s.id) ? 'Open data' : 'This project' }))
}

/** Header text for a field's picker, e.g. "Clips of Player". */
export const PICK_LABEL: Record<NameKind, string> = {
  clip: 'clip', sound: 'sound cue', socket: 'socket', template: 'template', node: 'node', trigger: 'animator trigger',
  spriteClip: 'sprite clip', param: 'animator parameter', action: 'input action', scene: 'scene', layer: 'collision layer',
  slice: 'sound slice', surface: 'surface', dataSource: 'data source', dataField: 'data field', propertyPath: 'property',
  bus: 'mixer bus', video: 'video', mapImagery: 'map source', mapTerrain: 'map source',
}

/** Names only those the project declares can be: picked from the list, never typed. */
export const PICK_ONLY: ReadonlySet<NameKind> = new Set<NameKind>(['trigger', 'action', 'scene', 'layer', 'surface', 'dataSource', 'bus', 'video', 'mapImagery', 'mapTerrain'])

/** What an animator fires of its own on the animation channel, besides its clips' markers. */
const ANIMATION_EVENTS = ['StateEnter', 'StateExit', 'ActionFinished', 'ClipFinished', 'TriggerStarted', 'TriggerEnded'] as const

/**
 * The events a script can listen to (or send), as `channel:Name`, from what the tree under `root` holds: each Music
 * node's events and its music's event-track events, each Dialogue node's (a line's own event too), the
 * animators' events and their clips' markers. Grouped by the node they come from. With `listening`, each channel's
 * `channel:*` too (sending `*` is refused).
 */
export function eventChoices(root: Node, listening: boolean): PickChoice[] {
  const out: PickChoice[] = []
  const seen = new Set<string>()
  const channels = new Set<string>()
  const add = (channel: string, name: string, group: string) => {
    const [c, n] = splitEventName(name, channel)
    if (n === '*' || !n) return
    channels.add(c)
    const value = `${c}:${n}`
    if (seen.has(value)) return
    seen.add(value)
    out.push({ value, group })
  }
  const walk = (n: Node) => {
    if (isHelper(n)) return
    if (n instanceof MusicNode) {
      const ch = n.eventChannel
      for (const e of MUSIC_EVENTS) add(ch, e, n.name)
      for (const track of n.music.eventTracks ?? []) {
        const tch = eventChannelOr(track.channel, ch)
        for (const e of track.events) add(tch, e.name, `${n.name} · ${track.name}`)
      }
    } else if (n instanceof JointNode) {
      for (const e of JOINT_EVENTS) add(n.eventChannel, e, n.name)
    } else if (n instanceof DialogueNode) {
      for (const e of DIALOGUE_EVENTS) add(n.eventChannel, e, n.name)
      for (const line of n.dialogue.lines) if (line.event) add(n.eventChannel, line.event, n.name)
    } else if (n instanceof ModelNode && n.model instanceof AnimatedModel) {
      for (const clip of n.model.animations) for (const m of clip.events ?? []) add(ANIMATION_CHANNEL, m.name, n.name)
      if (n.animator) for (const e of ANIMATION_EVENTS) add(ANIMATION_CHANNEL, e, 'Animators')
    }
    for (const c of n.children) walk(c)
  }
  walk(root)
  if (listening) for (const c of [...channels].sort()) out.push({ value: `${c}:*`, group: 'Whole channels', label: `${c}:*` })
  return out
}
