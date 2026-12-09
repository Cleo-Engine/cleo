// The node a script tab writes references FROM: the anchor. A path like `../Gate/Lamp` only means something from
// a node, and a script runs on every node that links it, so the tab picks one: the selected node when it runs
// the script, else the one the "Used by" chip was set to, else the first node that runs it. They are looked for
// in the tree beside the editor: the scene, or the template the script was opened from. A script no node there
// runs has no anchor: a dropped node is then found by name, scene-wide.
//
// Also the names a string argument can be (stringChoices), which the completion list asks for through
// tsCompletions' string source: a node's name for `findNode`, a path from the anchor for `getNode`, an action
// for `Input.pressed`, a clip for a ClipName parameter (pickSources.ts).
//
// The tab keeps the module state below current (setScriptAnchor, setScriptPickContext), so the drop handler and
// the completion provider, which run outside React, read the same anchor the chip shows.
import { isEditorOwnedName, relativeNodePath, type NameKind, type Node, type Scene } from 'cleo'
import type { StringArgument } from '@cleo/app-kit/code/cleoTsAnalysis'
import type { StringChoice } from '@cleo/app-kit/code/tsCompletions'
import { getScriptIdOf } from '../../../utils/scripts'
import { eventChoices, pickChoices, type PickContext } from './pickSources'
import { nodeClassName, pathFrom } from './scriptDrops'

/** Every node of `scenes` that runs `scriptId`, in tree order. */
export function usersOf(scenes: readonly Scene[], scriptId: string): Node[] {
  const out: Node[] = []
  const walk = (n: Node) => {
    if (isEditorOwnedName(n.name)) return
    if (getScriptIdOf(n) === scriptId) out.push(n)
    for (const c of n.children) walk(c)
  }
  for (const scene of scenes) if (scene?.root) walk(scene.root)
  return out
}

/** The anchor among `users`: the selected one, else the pinned one, else the first. */
export function chooseAnchor(users: readonly Node[], selectedId: string | null, pinnedId: string | null): Node | null {
  return users.find(n => n.id === selectedId) ?? users.find(n => n.id === pinnedId) ?? users[0] ?? null
}

/* ------------------------------------------------------------------------------------------------ */
/* The state the editor keeps for code outside React                                                  */
/* ------------------------------------------------------------------------------------------------ */

const anchors = new Map<string, Node | null>()
let pickContext: PickContext | null = null
/** The scene shown when the script runs on no node (for scene-wide names). */
let fallbackScene: Scene | null = null
/** The root of the tree shown, when it is not its scene's: a template's root node. */
let shownRoot: Node | null = null

export function setScriptAnchor(scriptId: string, node: Node | null): void { anchors.set(scriptId, node) }
export function scriptAnchor(scriptId: string): Node | null { return anchors.get(scriptId) ?? null }
export function setScriptPickContext(ctx: PickContext | null, scene: Scene | null, root: Node | null = null): void {
  pickContext = ctx
  fallbackScene = scene
  shownRoot = root
}

/** What a string argument of the script `scriptId` can be, from its anchor and the project as the tab last saw them. */
export function scriptStringChoices(arg: StringArgument, scriptId: string | null): StringChoice[] {
  return stringChoices(arg, scriptId ? scriptAnchor(scriptId) : null, pickContext, fallbackScene, shownRoot)
}

/* ------------------------------------------------------------------------------------------------ */
/* Names a string argument can be                                                                     */
/* ------------------------------------------------------------------------------------------------ */

/** Engine calls whose string parameter is a name of a kind, though typed a plain string. */
const CALL_KINDS: Readonly<Record<string, NameKind>> = {
  'Input.vector': 'action', 'Input.value': 'action', 'Input.pressed': 'action', 'Input.started': 'action',
  'Input.released': 'action', 'Input.heldSeconds': 'action', 'Input.phase': 'action', 'Input.state': 'action', 'Input.device': 'action',
  'Game.loadScene': 'scene',
  instantiate: 'template',
  playAnimationByName: 'clip',
  '@onAction': 'action', '@onTap': 'action', '@onHold': 'action',
}

/**
 * Engine calls whose string parameter is an event's name (`channel:Name`): those that listen (which may name a whole
 * channel, `channel:*`) and those that send.
 */
const EVENT_CALLS: Readonly<Record<string, 'listen' | 'send'>> = {
  '@onEvent': 'listen', '@eventListener': 'listen', 'Events.on': 'listen', 'Events.once': 'listen', 'Events.off': 'listen',
  'Events.next': 'listen', 'Events.hasListeners': 'listen', 'Events.route': 'listen', 'GameEvents.on': 'listen',
  'GameEvents.off': 'listen', listen: 'listen', addEventListener: 'listen', removeEventListener: 'listen',
  '@eventDispatch': 'send', 'Events.emit': 'send', 'Events.publish': 'send', 'Events.post': 'send', 'Events.send': 'send',
  'Events.emitAsync': 'send', 'GameEvents.emit': 'send', dispatchEvent: 'send', sendEvent: 'send',
}

/** Whether `arg` is an event name a call listens to or sends, as {@link kindOf} reads its call. */
export function eventCallOf(arg: StringArgument): 'listen' | 'send' | null {
  if (!arg.engine || arg.argIndex !== 0) return null
  const key = arg.decorator ? `@${arg.callee}` : arg.receiver && /^[A-Z]/.test(arg.receiver) ? `${arg.receiver}.${arg.callee}` : arg.callee
  return EVENT_CALLS[key] ?? null
}

const MAX_PATHS = 400

function nodesOf(root: Node): Node[] {
  const out: Node[] = []
  const walk = (n: Node) => {
    if (isEditorOwnedName(n.name)) return
    out.push(n)
    for (const c of n.children) walk(c)
  }
  walk(root)
  return out
}

/** The kind of name `arg` takes, read from its parameter's type, else from the call. */
export function kindOf(arg: StringArgument): NameKind | null {
  if (arg.pick) return arg.pick as NameKind
  if (!arg.engine || arg.argIndex !== 0) return null
  const key = arg.decorator ? `@${arg.callee}` : arg.receiver && /^[A-Z]/.test(arg.receiver) ? `${arg.receiver}.${arg.callee}` : arg.callee
  return CALL_KINDS[key] ?? CALL_KINDS[arg.callee] ?? null
}

/**
 * What `arg` can be, from where `anchor` sits (or, with no anchor, the scene `scene`): the choices of its name
 * kind, or nodes for the calls that find one. `treeRoot` is the root of the tree shown when it is not the
 * scene's: a template's root node, so its nodes are offered and the preview rig around it is not.
 */
export function stringChoices(arg: StringArgument, anchor: Node | null, ctx: PickContext | null, scene: Scene | null, treeRoot: Node | null = null): StringChoice[] {
  if (!arg.engine && !arg.pick) return []
  const root = treeRoot ?? anchor?.scene?.root ?? scene?.root ?? null
  // The node finders take the name or path first.
  const finder = arg.argIndex === 0 ? arg.callee : ''

  // Scene-wide by name: findNode, getNodesByName, @find.
  if ((!arg.decorator && (finder === 'findNode' || finder === 'getNodesByName')) || (arg.decorator && finder === 'find')) {
    if (!root) return []
    const seen = new Set<string>()
    const out: StringChoice[] = []
    for (const n of nodesOf(root)) {
      // A scene's root is no node of the game's own; a template's root is.
      if (!n.parent || seen.has(n.name)) continue
      seen.add(n.name)
      out.push({ value: n.name, detail: nodeClassName(n) })
    }
    return out
  }

  // A path from the anchor: getNode, @node. From a template's node, only to nodes of the same copy (pathFrom).
  if ((!arg.decorator && finder === 'getNode') || (arg.decorator && finder === 'node')) {
    if (!anchor || !root) return []
    const out: { c: StringChoice; depth: number }[] = []
    for (const n of nodesOf(root)) {
      if (n === anchor || !n.parent) continue
      const path = pathFrom(anchor, n)
      if (!path) continue
      out.push({ c: { value: path, detail: nodeClassName(n) }, depth: path.split('/').length })
    }
    // Nearest first: a child before a cousin.
    return out.sort((a, b) => a.depth - b.depth).slice(0, MAX_PATHS).map(x => x.c)
  }

  // @child: under the anchor, by the nearest name.
  if (arg.decorator && finder === 'child') {
    if (!anchor) return []
    return nodesOf(anchor).filter(n => n !== anchor).map(n => ({ value: relativeNodePath(anchor, n) ?? n.name, detail: nodeClassName(n) }))
  }

  // An event's name: what the tree's music, rhythm, dialogue and animators fire.
  const eventCall = eventCallOf(arg)
  if (eventCall) return root ? eventChoices(root, eventCall === 'listen').map(c => ({ value: c.value, label: c.label, detail: c.group })) : []

  const kind = kindOf(arg)
  const on = anchor ?? root
  if (!kind || !on || !ctx) return []
  return pickChoices(kind, on, ctx).map(c => ({ value: c.value, label: c.label, detail: c.group }))
}
