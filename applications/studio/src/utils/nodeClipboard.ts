import type { Node } from 'cleo'
import { buildTemplateFromNode, instantiateTemplate, TEMPLATE_ID_VAR, type EngineMaps, type Template } from './templates'
import { setNameOverride } from './templateOverrides'
import type { ScriptAsset } from './scripts'
import { topLevelOf, uniqueChildName, type OpHistory } from './sceneNodeOps'

// Copy, cut, paste and duplicate in the Scene panel. A copied node is held the way a template holds one (its
// serialized subtree, its scripts by node id, its texture ids), so it pastes into another scene or tab too, and a
// paste regenerates every id. A placed template copy stays one: the copy keeps what it is a placement of and its
// overrides. The clipboard is the editor's own, not the system's: a subtree carries its geometry, and its text can
// run past what a string holds.

/** A node held the way a template holds one, and what it was a placed copy of. */
export interface CopiedNode {
  template: Template
  /** The template the copied node was a placed copy of, if it was one. */
  instanceOf: string | null
}
type Copied = CopiedNode

let clipboard: Copied[] = []

/** Whether there is something to paste. */
export function hasCopiedNodes(): boolean {
  return clipboard.length > 0
}

/** The names on the clipboard (for a menu row's tooltip). */
export function copiedNames(): string[] {
  return clipboard.map(c => c.template.name)
}

/** The topmost of `nodes`, each with everything under it, as the clipboard holds them (the clipboard untouched). */
export async function captureNodes(nodes: readonly Node[], maps: EngineMaps, scriptAssets: ScriptAsset[]): Promise<CopiedNode[]> {
  const out: Copied[] = []
  for (const node of topLevelOf(nodes)) {
    const tid = node.getVariable(TEMPLATE_ID_VAR)
    out.push({ template: await buildTemplateFromNode(node, maps, scriptAssets), instanceOf: typeof tid === 'string' ? tid : null })
  }
  return out
}

/** Put `nodes` (the topmost of them, with everything under them) on the clipboard. */
export async function copyNodes(nodes: readonly Node[], maps: EngineMaps, scriptAssets: ScriptAsset[]): Promise<void> {
  const copied = await captureNodes(nodes, maps, scriptAssets)
  if (copied.length) clipboard = copied
}

function place(copied: readonly Copied[], parent: Node, index: number | undefined, maps: EngineMaps, history: OpHistory, label: string): Node[] {
  const made: Node[] = []
  history.beginBatch(label)
  try {
    let at = index
    for (const c of copied) {
      const name = uniqueChildName(parent, c.template.name)
      const id = instantiateTemplate(c.template, parent, maps, undefined, { instanceOf: c.instanceOf, name })
      const node = parent.children.find(n => n.id === id)
      if (!node) continue
      // A placement's name is its override: a rebuild from the template would put the copied one's back.
      if (c.instanceOf) setNameOverride(node, name)
      if (at !== undefined && at < parent.children.length - 1) { parent.addChild(node, at); at++ }
      made.push(node)
    }
  } finally {
    history.endBatch()
  }
  return made
}

/** The clipboard's nodes under `parent` (at `index` among its children, else last), as one undo step. */
export function pasteNodes(parent: Node, maps: EngineMaps, history: OpHistory, index?: number): Node[] {
  if (!clipboard.length) return []
  return place(clipboard, parent, index, maps, history, clipboard.length === 1 ? `Paste ${clipboard[0].template.name}` : 'Paste')
}

/** A copy of each of `nodes` right after it, under the same parent, as one undo step. The clipboard is untouched. */
export async function duplicateNodes(nodes: readonly Node[], maps: EngineMaps, scriptAssets: ScriptAsset[], history: OpHistory): Promise<Node[]> {
  const made: Node[] = []
  const top = topLevelOf(nodes).filter(n => n.parent)
  if (!top.length) return made
  const copies = await Promise.all(top.map(n => captureNodes([n], maps, scriptAssets)))
  history.beginBatch(top.length === 1 ? `Duplicate ${top[0].name}` : 'Duplicate')
  try {
    top.forEach((node, i) => {
      const parent = node.parent!
      made.push(...place(copies[i], parent, parent.children.indexOf(node) + 1, maps, history, 'Duplicate'))
    })
  } finally {
    history.endBatch()
  }
  return made
}

/** For tests: empty the clipboard. */
export function clearCopiedNodes(): void {
  clipboard = []
}
