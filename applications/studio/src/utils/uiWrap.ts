import { UINode, UIPanelNode, UIRootNode, type Node } from 'cleo'
import { moveRefusal, topLevelOf, uniqueChildName, type OpContext, type OpHistory } from './sceneNodeOps'

// Group for game UI: the selected elements into a new Panel round them, each staying exactly where it was on screen.
// What Ctrl+G and "Group under new node" do to UI elements, which a plain node would cut off from their layout (a
// screen element is laid out by its UI parent, never by a transform).

type Rect = { x: number; y: number; width: number; height: number }

/** Why the elements cannot be wrapped in a panel, or null. */
export function wrapRefusal(nodes: readonly Node[], ctx: OpContext): string | null {
  const top = topLevelOf(nodes)
  if (!top.length) return 'Nothing selected'
  const parent = top[0].parent
  for (const n of top) {
    if (!(n instanceof UINode) || n instanceof UIRootNode) return 'Only UI elements are wrapped in a panel'
    if (n.parent !== parent) return 'The elements are under different parents'
    const why = moveRefusal(n, ctx)
    if (why) return why
  }
  if (!(parent instanceof UINode)) return 'The elements are not in a Canvas'
  return null
}

/** The panel's offsets for a rect, anchored at its parent's top left: its rect is that rect. */
export function panelOffsets(parent: Rect, box: Rect): { min: [number, number]; max: [number, number] } {
  const min: [number, number] = [box.x - parent.x, box.y - parent.y]
  return { min, max: [min[0] + box.width, min[1] + box.height] }
}

/** The offsets that keep an element's rect where it is under a new parent rect, its anchors unchanged. */
export function offsetsKeepingRect(rect: Rect, anchorMin: readonly [number, number], anchorMax: readonly [number, number], parent: Rect):
  { min: [number, number]; max: [number, number] } {
  const ax0 = parent.x + anchorMin[0] * parent.width, ay0 = parent.y + anchorMin[1] * parent.height
  const ax1 = parent.x + anchorMax[0] * parent.width, ay1 = parent.y + anchorMax[1] * parent.height
  return {
    min: [rect.x - ax0, rect.y - ay0],
    // On a pinned axis the far offset is the near one plus the size (the solve's `minX + width`), on a stretched one
    // the inset from the far anchor.
    max: [
      anchorMin[0] === anchorMax[0] ? rect.x - ax0 + rect.width : rect.x + rect.width - ax1,
      anchorMin[1] === anchorMax[1] ? rect.y - ay0 + rect.height : rect.y + rect.height - ay1,
    ],
  }
}

function union(rects: readonly Rect[]): Rect {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
  for (const r of rects) { x0 = Math.min(x0, r.x); y0 = Math.min(y0, r.y); x1 = Math.max(x1, r.x + r.width); y1 = Math.max(y1, r.y + r.height) }
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 }
}

const copyRect = (r: Rect): Rect => ({ x: r.x, y: r.y, width: r.width, height: r.height })

/**
 * A new transparent Panel round the elements, in their parent at the first one's place, and the elements moved into it
 * keeping their rects (and their anchors). One undo step. Returns the panel.
 */
export function wrapInPanel(nodes: readonly Node[], history: OpHistory, name = 'Panel'): UIPanelNode | null {
  const top = topLevelOf(nodes) as UINode[]
  const parent = top[0]?.parent
  if (!top.length || !(parent instanceof UINode)) return null
  const rects = top.map(n => copyRect(n.rect))
  const box = union(rects)
  const parentRect = copyRect(parent.rect)
  const panel = new UIPanelNode(uniqueChildName(parent, name))
  // Transparent: wrapping changes nothing that shows.
  panel.tint = [0, 0, 0, 0]
  const at = panelOffsets(parentRect, box)
  panel.offsetMin = at.min
  panel.offsetMax = at.max
  const ids = top.map(n => n.id)
  const scene = top[0].scene
  const live = (i: number): UINode => (scene?.getNodeById(ids[i]) as UINode | undefined) ?? top[i]
  const before = top.map(n => ({ min: [...n.offsetMin] as [number, number], max: [...n.offsetMax] as [number, number] }))
  const after = top.map((n, i) => offsetsKeepingRect(rects[i], n.anchorMin, n.anchorMax, box))
  const label = `Wrap in ${panel.name}`
  history.beginBatch(label)
  try {
    parent.addChild(panel, parent.children.indexOf(top[0]))
    top.forEach(n => panel.addChild(n))
    history.silently(() => top.forEach((n, i) => { n.offsetMin = after[i].min; n.offsetMax = after[i].max }))
    // Pushed last, so it undoes first: the offsets go back while the elements are still in the panel, then the
    // structure's inverses carry them home.
    history.push({
      label,
      undo: () => top.forEach((_, i) => { const n = live(i); n.offsetMin = before[i].min; n.offsetMax = before[i].max }),
      redo: () => top.forEach((_, i) => { const n = live(i); n.offsetMin = after[i].min; n.offsetMax = after[i].max }),
    })
  } finally {
    history.endBatch()
  }
  return panel
}
