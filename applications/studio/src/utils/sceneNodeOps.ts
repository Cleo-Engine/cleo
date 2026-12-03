import { mat4, quat, vec3 } from 'gl-matrix'
import { Node, UINode, UIRootNode, decomposeTRS } from 'cleo'
import { isWithinTemplateInstance } from './templates'

// The Scene panel's structural edits (its right-click menu, the menu bar, their shortcuts): swap a node with its
// parent, group nodes under a new one, move them to the top level. Free of React so they run headless.
//
// Every move keeps where the nodes stand in the WORLD, and the whole edit is one undo step. Two traps decide how:
// - `Node.reparent(…, keepWorld)` cannot be used. Its transform writes are ordinary transform events, which the
//   undo recorder diffs against the snapshot it took when the node was selected; undoing that step re-parses the
//   node's OLD subtree, which for a swap no longer holds the parent now under it, and drops it from the scene.
//   So the structure changes are recorded (their exact inverses), the transform writes are made with recording
//   off, and one entry of this module's own sets the local transforms back and forth.
// - After a structural edit the caller re-selects the node through null (see useSceneNodeActions): the selection
//   snapshot taken before it would otherwise be what the next edit of the node is undone to.

/** What the operations need of the undo history (Studio's HistoryContext, or a bare HistoryManager). */
export interface OpHistory {
  beginBatch(label: string): void
  endBatch(): void
  silently<T>(fn: () => T): T
  push(entry: { label: string; undo(): void; redo(): void }): void
}

/** One node going under `parent`, at `index` among its real children (appended when omitted). */
export interface NodeMove {
  node: Node
  parent: Node
  index?: number
}

type LocalTrs = { p: vec3; q: quat; s: vec3 }

const localOf = (n: Node): LocalTrs => ({ p: vec3.clone(n.position), q: quat.clone(n.quaternion), s: vec3.clone(n.scale) })

const applyLocal = (n: Node, t: LocalTrs) => { n.setPosition(vec3.clone(t.p)); n.setQuaternion(quat.clone(t.q)); n.setScale(vec3.clone(t.s)) }

/** The topmost ancestor of `node` (the scene root, or the root of a tree not in a scene). */
function topOf(node: Node): Node {
  let n = node
  while (n.parent) n = n.parent
  return n
}

/**
 * Move nodes, each keeping its world transform, as ONE undo step labelled `label`. The moves run in order, so a
 * later one may go under a node an earlier one moved (a swap: the child up first, then the parent under it).
 */
export function reparentKeepWorld(moves: readonly NodeMove[], history: OpHistory, label: string): void {
  if (!moves.length) return
  // World poses before anything moves, from up-to-date world matrices.
  const tops = new Set(moves.map(m => topOf(m.node)))
  for (const t of tops) t.updateTransforms()
  const worlds = moves.map(m => mat4.clone(m.node.worldTransform))
  const before = moves.map(m => localOf(m.node))
  // By id when the step replays: a snapshot undo can rebuild a node in place under the same id.
  const ids = moves.map(m => m.node.id)
  const scene = moves[0].node.scene
  const live = (i: number): Node => scene?.getNodeById(ids[i]) ?? moves[i].node

  history.beginBatch(label)
  try {
    moves.forEach((m, i) => {
      m.parent.addChild(m.node, m.index)
      history.silently(() => {
        const inv = mat4.invert(mat4.create(), m.parent.worldTransform)
        const local = inv ? mat4.multiply(mat4.create(), inv, worlds[i]) : worlds[i]
        const t = vec3.create(), r = quat.create(), s = vec3.create()
        decomposeTRS(local, t, r, s)
        m.node.setPosition(t)
        m.node.setQuaternion(r)
        m.node.setScale(s)
        m.node.updateTransforms(m.parent.worldTransform)
      })
    })
    const after = moves.map(m => localOf(m.node))
    // Pushed last, so it undoes FIRST: the local transforms go back while the nodes still stand where the move
    // put them, then the structure inverses carry them home, where those transforms mean what they meant.
    history.push({
      label,
      undo: () => moves.forEach((_, i) => applyLocal(live(i), before[i])),
      redo: () => moves.forEach((_, i) => applyLocal(live(i), after[i])),
    })
  } finally {
    history.endBatch()
  }
}

/** The tree the Scene panel shows: its root, and whether placed template copies are locked (scene mode). */
export interface OpContext {
  /** The tree's root row: the scene root, or the template's root in a template tab. Never moves. */
  treeRoot: Node
  /** Scene mode: a placed template's interior is the template's, not the scene's. */
  sceneMode: boolean
}

/** Why a UI element may not go under `parent`, or null: only a UI subtree is laid out (addCatalog's rule). */
export function uiPlacementRefusal(node: Node, parent: Node): string | null {
  if (!(node instanceof UINode) || node instanceof UIRootNode || parent instanceof UINode) return null
  return `"${node.name}" is a UI element: it only works under a UI node`
}

/** Why `node` may not be moved by the panel at all, or null. */
export function moveRefusal(node: Node, ctx: OpContext): string | null {
  if (node === ctx.treeRoot || !node.parent) return 'The root stays where it is'
  if (node.isEditorOwned) return 'Studio owns this node'
  if (ctx.sceneMode && isWithinTemplateInstance(node.parent)) return 'Inside a placed template: change it in the template'
  return null
}

/** Why `swapWithParent(node)` cannot run, or null. */
export function swapRefusal(node: Node, ctx: OpContext): string | null {
  const own = moveRefusal(node, ctx)
  if (own) return own
  const parent = node.parent!
  const grand = parent.parent
  if (parent === ctx.treeRoot || !grand) return 'Its parent is the root'
  if (parent.isEditorOwned) return 'Studio owns its parent'
  if (ctx.sceneMode && isWithinTemplateInstance(parent)) return 'Its parent is a placed template: change it in the template'
  return uiPlacementRefusal(node, grand) ?? uiPlacementRefusal(parent, node)
}

/**
 * The selected node takes its parent's place (the parent's slot among the grandparent's children), and the parent
 * goes under it as its last child, keeping its other children; the node keeps its own. Both keep their world
 * transforms. One undo step.
 */
export function swapWithParent(node: Node, history: OpHistory): void {
  const parent = node.parent
  const grand = parent?.parent
  if (!parent || !grand) return
  const slot = grand.children.indexOf(parent)
  reparentKeepWorld([
    { node, parent: grand, index: slot },
    { node: parent, parent: node },
  ], history, `Swap ${node.name} with ${parent.name}`)
}

/** The nodes among `nodes` that no other one of them contains, in tree order. */
export function topLevelOf(nodes: readonly Node[]): Node[] {
  const set = new Set(nodes)
  const kept = nodes.filter(n => { for (let p = n.parent; p; p = p.parent) if (set.has(p)) return false; return true })
  const order = new Map<Node, number>()
  let k = 0
  const roots = new Set(kept.map(topOf))
  const walk = (n: Node) => { order.set(n, k++); for (const c of n.children) walk(c) }
  for (const r of roots) walk(r)
  return kept.sort((a, b) => (order.get(a) ?? 0) - (order.get(b) ?? 0))
}

/** `base` if no child of `parent` has that name, else `base 2`, `base 3`… (a trailing number of `base` is replaced). */
export function uniqueChildName(parent: Node | null, base: string): string {
  const taken = new Set((parent?.children ?? []).map(c => c.name))
  if (!taken.has(base)) return base
  const stem = base.replace(/\s+\d+$/, '')
  for (let k = 2; ; k++) if (!taken.has(`${stem} ${k}`)) return `${stem} ${k}`
}

/** Why the nodes cannot be grouped under a new node, or null. */
export function groupRefusal(nodes: readonly Node[], ctx: OpContext): string | null {
  const top = topLevelOf(nodes)
  if (!top.length) return 'Nothing selected'
  for (const n of top) {
    const why = moveRefusal(n, ctx)
    if (why) return why
    if (n instanceof UINode && !(n instanceof UIRootNode)) return 'UI elements are grouped in a UI panel'
  }
  return null
}

/**
 * A new empty node where the first of `nodes` stands (its parent, its slot, its position), and every one of them
 * moved under it keeping its world transform. One undo step. Returns the new node. `make` builds it (a plain Node by
 * default): a Collider for "Group under collider".
 */
export function groupUnderNewNode(nodes: readonly Node[], history: OpHistory, name = 'Group',
                                  make: (name: string) => Node = n => new Node(n)): Node | null {
  const top = topLevelOf(nodes)
  const first = top[0]
  const parent = first?.parent
  if (!first || !parent) return null
  const group = make(uniqueChildName(parent, name))
  group.setPosition(vec3.clone(first.position))
  history.beginBatch(`Group under ${group.name}`)
  try {
    parent.addChild(group, parent.children.indexOf(first))
    reparentKeepWorld(top.map(node => ({ node, parent: group })), history, `Group under ${group.name}`)
  } finally {
    history.endBatch()
  }
  return group
}

/** Why the nodes cannot go to the top level, or null. */
export function topLevelRefusal(nodes: readonly Node[], ctx: OpContext): string | null {
  const top = topLevelOf(nodes)
  if (!top.length) return 'Nothing selected'
  if (top.every(n => n.parent === ctx.treeRoot)) return 'Already at the top level'
  for (const n of top) {
    const why = moveRefusal(n, ctx) ?? uiPlacementRefusal(n, ctx.treeRoot)
    if (why) return why
  }
  return null
}

/** Every one of `nodes` moved under the tree root, after its last child, keeping its world transform. One step. */
export function moveToTopLevel(nodes: readonly Node[], treeRoot: Node, history: OpHistory): void {
  const top = topLevelOf(nodes).filter(n => n.parent !== treeRoot)
  reparentKeepWorld(top.map(node => ({ node, parent: treeRoot })), history, top.length === 1 ? `Move ${top[0].name} to the top level` : 'Move to the top level')
}

/** The node's name path below `root` (`Player/Camera/Gun`), as `getChildByName` chains and template overrides read it. */
export function namePathFrom(root: Node, node: Node): string {
  const parts: string[] = []
  for (let n: Node | null = node; n && n !== root; n = n.parent) parts.unshift(n.name)
  return parts.join('/')
}
