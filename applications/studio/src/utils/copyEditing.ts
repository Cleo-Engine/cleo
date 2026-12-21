import type { Node } from 'cleo'
import { TEMPLATE_ID_VAR } from './templates'
import { pathOf } from './templateOverrides'
import { derivedNodeId } from './templateVariants'

// EDITABLE CHILDREN: what of a placed template copy may be edited in the scene.
//
// A copy's insides are its template's, so by default only the copy itself is the placement's: where it stands, its
// name, the script attributes its scripts make public and the properties its template exposes. Switched on for a copy
// (a private variable on its root, saved with its link), every node inside it can be edited too: their
// properties, transforms, materials and colliders, and nodes can be added under them. A copy keeps what it changes in
// its link (templateInstances.ts), so all of it survives every rebuild from the template.
//
// The template's own nodes keep their names and places (a copy is matched to its template by them): they cannot be
// renamed, deleted or moved. Nodes the copy added are its own in every way. A node's id tells them apart: the
// template's nodes take the ids their places give them in the copy (copyIds.ts), and an added node keeps its own.
// Private and protected script attributes stay locked either way: they belong to the behaviour, not the copy.

export const EDITABLE_CHILDREN_VAR = '__editableChildren'

/** The copy `node` is inside: its nearest ANCESTOR that is a placed copy's root (not `node` itself), or null. */
export function copyAround(node: Node | null | undefined): Node | null {
  for (let n = node?.parent ?? null; n; n = n.parent) if (n.getVariable(TEMPLATE_ID_VAR)) return n
  return null
}

/** Whether a copy's insides may be edited in the scene. */
export function hasEditableChildren(root: Node | null | undefined): boolean {
  return root?.getVariable(EDITABLE_CHILDREN_VAR) === true
}

/** Switch a copy's Editable Children on or off. Nothing is left on a copy that has it off. */
export function setEditableChildren(root: Node, on: boolean): void {
  if (on) root.setVariable(EDITABLE_CHILDREN_VAR, true, 'boolean', 'private')
  else root.removeVariable(EDITABLE_CHILDREN_VAR)
}

/** Whether `node` is inside a copy and came from its template (not a node the copy added). */
export function isTemplateNode(node: Node): boolean {
  const root = copyAround(node)
  if (!root) return false
  const path = pathOf(root, node)
  return path !== null && node.id === derivedNodeId(root.id, path)
}

/**
 * Whether a copy's nodes are on the ids its places give them (copyIds.ts): any copy built or rebuilt since ids were
 * derived. One built before has random ids, which cannot tell its template's nodes from what it adds.
 */
export function copyIdsDerived(root: Node): boolean {
  for (const child of root.children as Node[]) {
    if (child.isEditorOwned) continue
    const path = pathOf(root, child)
    if (path !== null) return child.id === derivedNodeId(root.id, path)
  }
  return true
}

/**
 * Whether `node`'s properties are locked in the scene: it is a placed copy's root, or inside one, whose children are
 * not editable. (The copy decides is the nearest one at or above `node`.) A copy's root keeps what is the placement's
 * own editable regardless: its transform, name, public attributes and exposed properties.
 */
export function isLockedInCopy(node: Node | null | undefined): boolean {
  for (let n = node ?? null; n; n = n.parent) if (n.getVariable(TEMPLATE_ID_VAR)) return !hasEditableChildren(n)
  return false
}

/**
 * Whether the placed-copy lock applies in editor `mode`. Scene and UI mode both edit a scene's own nodes, so a
 * copy's insides are its template's in either. Never in a template tab, in either of its modes (Scene, UI): it edits
 * the template itself, and its root carries the copy marker, so there every node would read as locked.
 */
export function copyLockApplies(mode: string, editingTemplate: boolean): boolean {
  return !editingTemplate && (mode === 'scene' || mode === 'ui')
}

/** Why nodes cannot be added under `parent` in the scene, or null when they can. */
export function addChildRefusal(parent: Node | null | undefined): string | null {
  return isLockedInCopy(parent) ? 'Inside a placed template: turn on Editable Children, or change it in the template' : null
}

/** Why `node` itself cannot be renamed, deleted, moved or re-parented in the scene, or null when it can. */
export function restructureRefusal(node: Node): string | null {
  const root = copyAround(node)
  if (!root) return null
  if (!hasEditableChildren(root)) return 'Inside a placed template: change it in the template'
  if (isTemplateNode(node)) return 'From the template: rename, move or delete it in the template'
  return null
}

/**
 * What a click on `node` in the viewport selects in the scene: the copy it is locked inside of (its root), or the node
 * itself when it is free or inside a copy whose children are editable.
 *
 * A second click goes inside: while `selected` is that copy, or a node inside it, the click selects `node` itself, so a
 * copy's parts can be looked at (their properties read-only) without opening the copy for editing. The hover card asks
 * the same, so it names the part a click would select.
 */
export function pickTarget(node: Node, selected?: Node | null): Node {
  // An Element Model's batch, or a part of a model read from a URL (never in the tree), picks the model.
  if ((node.name.startsWith('__element_chunk__') || node.name.startsWith('__content_part__')) && node.parent) node = node.parent
  for (let n = node.parent; n; n = n.parent) {
    if (!n.getVariable(TEMPLATE_ID_VAR)) continue
    if (hasEditableChildren(n)) return node
    return selected && (selected === n || isWithin(selected, n)) ? node : n
  }
  return node
}

/** Whether `ancestor` is above `node`. */
function isWithin(node: Node, ancestor: Node): boolean {
  for (let p = node.parent; p; p = p.parent) if (p === ancestor) return true
  return false
}

/**
 * The placed copies whose locked insides the scene tree opens because `selected` is inside them: every copy above it
 * whose children are not editable (a copy inside another, both). Its own root is not among them, unless it is inside
 * another copy: a selected copy stays one row.
 */
export function lockedCopiesAround(selected: Node | null | undefined): Node[] {
  const out: Node[] = []
  for (let n = selected?.parent ?? null; n; n = n.parent)
    if (n.getVariable(TEMPLATE_ID_VAR) && !hasEditableChildren(n)) out.push(n)
  return out
}
