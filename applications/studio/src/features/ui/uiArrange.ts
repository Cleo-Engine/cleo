import { UINode, UIRootNode, type Node, type Scene } from 'cleo'
import { copyLockApplies, isLockedInCopy } from '../../utils/copyEditing'
import { actionTargets } from '../sceneInspector/panelSelection'
import type { EditorMode } from '../engineContextTypes'
import { planAlign, planDistribute, unionBox, type AlignEdge, type Box } from './uiSelectionOps'

// UI mode's arrange commands on the selected elements: align, distribute and the arrow keys' nudge. Each moves offsets
// only (the anchors stay), and is bracketed by GIZMO_DRAG_START / GIZMO_DRAG_END like a grip drag, so it undoes in one
// step. The arithmetic is uiSelectionOps.ts's, in the UI layer's pixels; a move becomes offsets through each element's
// root scale.

type Emitter = { emit(event: string, ...args: any[]): unknown }

const boxOf = (r: { x: number; y: number; width: number; height: number }): Box => ({ x: r.x, y: r.y, width: r.width, height: r.height })

function rootScale(node: Node): number {
  for (let n: Node | null = node; n; n = n.parent) if (n instanceof UIRootNode) return n.scaleFactor > 0 ? n.scaleFactor : 1
  return 1
}

/**
 * The selected elements the arrange commands move: UI elements that are not roots, not inside a placed template copy
 * (in a mode where that lock applies), and not under another selected one (which carries them).
 */
export function arrangeTargets(scene: Scene | null, selectedNode: string | null, mode: EditorMode, editingTemplate: boolean): UINode[] {
  const picked = actionTargets(selectedNode).map(id => scene?.getNodeById(id))
    .filter((n): n is UINode => n instanceof UINode && !(n instanceof UIRootNode)
      && !(copyLockApplies(mode, editingTemplate) && isLockedInCopy(n)))
  return picked.filter(n => !picked.some(o => o !== n && n.isDescendantOf(o)))
}

/** Move each element by its delta in the UI layer's pixels, as one undo step. */
function moveBy(emitter: Emitter, nodes: readonly UINode[], deltas: readonly [number, number][], label: string): boolean {
  if (!nodes.length || deltas.every(([x, y]) => Math.abs(x) < 1e-6 && Math.abs(y) < 1e-6)) return false
  emitter.emit('GIZMO_DRAG_START', { axis: label, nodeId: nodes[0].id })
  nodes.forEach((node, i) => {
    const k = rootScale(node)
    const [dx, dy] = deltas[i]
    if (!dx && !dy) return
    node.offsetMin = [node.offsetMin[0] + dx / k, node.offsetMin[1] + dy / k]
    node.offsetMax = [node.offsetMax[0] + dx / k, node.offsetMax[1] + dy / k]
  })
  emitter.emit('GIZMO_DRAG_END', { axis: null, nodeId: nodes[0].id })
  return true
}

/**
 * Line the elements up on an edge or centre: of the box round them all when several are selected, of the parent when
 * one is. Returns whether anything moved.
 */
export function alignUI(emitter: Emitter, nodes: readonly UINode[], edge: AlignEdge): boolean {
  if (!nodes.length) return false
  const boxes = nodes.map(n => boxOf(n.screenRect))
  const parent = nodes[0].parent instanceof UINode ? nodes[0].parent : null
  const to = nodes.length > 1 ? unionBox(boxes) : parent ? boxOf(parent.screenRect) : null
  if (!to) return false
  return moveBy(emitter, nodes, planAlign(boxes, edge, to), 'align')
}

/** Equal gaps between three or more elements along an axis, the outer two staying. */
export function distributeUI(emitter: Emitter, nodes: readonly UINode[], axis: 'x' | 'y'): boolean {
  return moveBy(emitter, nodes, planDistribute(nodes.map(n => boxOf(n.screenRect)), axis), 'distribute')
}

/** How far a duplicated element's copy sits from it, in reference pixels: down and right, so both are seen. */
export const DUPLICATE_OFFSET = 10

/** Shift elements by reference pixels, recorded as one entry of `history` (inside its open batch). */
export function shiftUIElements(nodes: readonly UINode[], dx: number, dy: number,
  history: { silently<T>(fn: () => T): T; push(e: { label: string; undo(): void; redo(): void }): void }, label: string): void {
  const items = nodes.filter(n => !(n instanceof UIRootNode))
  if (!items.length) return
  const ids = items.map(n => n.id)
  const scene = items[0].scene
  const live = (i: number): UINode => (scene?.getNodeById(ids[i]) as UINode | undefined) ?? items[i]
  const move = (sign: number) => items.forEach((_, i) => {
    const n = live(i)
    n.offsetMin = [n.offsetMin[0] + sign * dx, n.offsetMin[1] + sign * dy]
    n.offsetMax = [n.offsetMax[0] + sign * dx, n.offsetMax[1] + sign * dy]
  })
  history.silently(() => move(1))
  history.push({ label, undo: () => move(-1), redo: () => move(1) })
}

/**
 * Put a new element's centre at a point of the UI layer (a drop at the cursor), on each axis its anchors pin; a
 * stretched axis keeps its insets. Nothing moves while its parent has not been laid out yet.
 */
export function placeUIAt(node: UINode, x: number, y: number): void {
  const parent = node.parent
  if (!(parent instanceof UINode)) return
  const pr = parent.screenRect
  if (!(pr.width > 0 && pr.height > 0)) return
  const k = rootScale(parent)
  // The point and the parent's size in the parent's reference units, from its top left.
  const px = (x - pr.x) / k, py = (y - pr.y) / k
  const pw = pr.width / k, ph = pr.height / k
  const min = [...node.offsetMin] as [number, number]
  const max = [...node.offsetMax] as [number, number]
  for (const axis of [0, 1] as const) {
    if (node.anchorMin[axis] !== node.anchorMax[axis]) continue
    const size = max[axis] - min[axis]
    const anchor = node.anchorMin[axis] * (axis === 0 ? pw : ph)
    min[axis] = (axis === 0 ? px : py) - anchor - size / 2
    max[axis] = min[axis] + size
  }
  node.offsetMin = min
  node.offsetMax = max
}

/**
 * A client point as the UI layer's pixels: through the device frame when one is drawn (its box is scaled), else from
 * the layer's corner. Null when no UI layer is on the page.
 */
export function clientToUI(clientX: number, clientY: number): { x: number; y: number } | null {
  if (typeof document === 'undefined') return null
  const frame = document.querySelector<HTMLElement>('[data-ui-frame]')
  if (frame) {
    const r = frame.getBoundingClientRect()
    const s = frame.offsetWidth > 0 ? r.width / frame.offsetWidth : 1
    return { x: (clientX - r.left) / s, y: (clientY - r.top) / s }
  }
  const layer = document.querySelector<HTMLElement>('[data-ui-editor-layer]')
  if (!layer) return null
  const r = layer.getBoundingClientRect()
  return { x: clientX - r.left, y: clientY - r.top }
}

/** The arrow keys' step, in the UI's reference pixels: one, or ten with Shift. */
export const NUDGE_STEP = 1
export const NUDGE_BIG_STEP = 10

let nudging: string | null = null

/**
 * Nudge the elements one reference pixel along `dir` (x right, y up, as the arrows name them; the UI's y runs down),
 * ten with `big`. Presses and repeats until {@link endUINudge} make one undo step.
 */
export function nudgeUI(emitter: Emitter, nodes: readonly UINode[], dir: readonly [number, number], big: boolean): boolean {
  if (!nodes.length) return false
  if (!nudging) {
    nudging = nodes[0].id
    emitter.emit('GIZMO_DRAG_START', { axis: 'nudge', nodeId: nudging })
  }
  const step = big ? NUDGE_BIG_STEP : NUDGE_STEP
  const dx = dir[0] * step, dy = -dir[1] * step
  for (const node of nodes) {
    node.offsetMin = [node.offsetMin[0] + dx, node.offsetMin[1] + dy]
    node.offsetMax = [node.offsetMax[0] + dx, node.offsetMax[1] + dy]
  }
  return true
}

/** The arrows are let go: the nudge's undo step closes. */
export function endUINudge(emitter: Emitter): void {
  if (!nudging) return
  emitter.emit('GIZMO_DRAG_END', { axis: null, nodeId: nudging })
  nudging = null
}
