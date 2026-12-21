import { ElementModelNode, Input, type Node } from 'cleo'

/** Where the pointer meets an element. */
export interface ElementHit {
  model: ElementModelNode
  index: number
  point: [number, number, number]
}

/**
 * What is hidden in a model, from both sides of the viewer: the browser's levels and types, the inspector's elements
 * hidden one by one, and the one set shown alone. An element shows when none of them hides it.
 */
export interface ElementView {
  hiddenLevels: Set<string>
  hiddenTypes: Set<string>
  hiddenElements: Set<number>
  /** Shown alone (null: no isolation). */
  isolated: Set<number> | null
  /** The element data it is of (ElementModelNode.elementVersion): another model shown starts a view of its own. */
  version: number
}

const views = new WeakMap<ElementModelNode, ElementView>()

/** The view of `model` both panels share: of the model it shows now (a new one shown, everything shows again). */
export function viewOf(model: ElementModelNode): ElementView {
  let view = views.get(model)
  if (!view || view.version !== model.elementVersion)
    views.set(model, view = { hiddenLevels: new Set(), hiddenTypes: new Set(), hiddenElements: new Set(), isolated: null, version: model.elementVersion })
  return view
}

/** Show and hide `model`'s elements as its view says. */
export function applyView(model: ElementModelNode): void {
  const view = viewOf(model)
  const table = model.elements
  const hide: number[] = [], show: number[] = []
  for (let i = 0; i < model.elementCount; i++) {
    const level = table.storey[i] >= 0 ? table.storeys[table.storey[i]] : ''
    const hidden = view.hiddenElements.has(i) || view.hiddenTypes.has(table.types[i]) || (!!level && view.hiddenLevels.has(level))
      || (view.isolated !== null && !view.isolated.has(i))
    ;(hidden ? hide : show).push(i)
  }
  if (show.length) model.setVisible(show, true)
  if (hide.length) model.setVisible(hide, false)
}

/** Show everything again: no level, type or element hidden, nothing alone. */
export function resetView(model: ElementModelNode): void {
  const view = viewOf(model)
  view.hiddenLevels.clear()
  view.hiddenTypes.clear()
  view.hiddenElements.clear()
  view.isolated = null
  applyView(model)
}

/** The scene's Element Models. */
export function elementModels(root: Node | null): ElementModelNode[] {
  const out: ElementModelNode[] = []
  const walk = (node: Node) => {
    if (node instanceof ElementModelNode) out.push(node)
    for (const child of node.children) walk(child)
  }
  if (root) walk(root)
  return out
}

/** The element under the pointer, or null (over UI, outside the view, over nothing or a hidden element). */
export function pickElement(): ElementHit | null {
  const mouse = Input.mouse
  if (mouse.overUI || !mouse.overCanvas) return null
  const hit = mouse.pick({ filter: (n: Node) => n.parent instanceof ElementModelNode && n.visible && n.name.startsWith('__element_chunk__') && !n.name.startsWith('__element_chunk__ghost_') })
  const model = hit?.node.parent
  if (!hit || !(model instanceof ElementModelNode)) return null
  const index = model.elementOfHit(hit.node, hit.triangle)
  return index >= 0 ? { model, index, point: [hit.point[0], hit.point[1], hit.point[2]] } : null
}

/** An element's level ('' for none). */
export function levelOf(model: ElementModelNode, index: number): string {
  const s = model.elements.storey[index]
  return s >= 0 ? model.elements.storeys[s] ?? '' : ''
}

/** An IFC class as a reader would name it: `IfcWallStandardCase` is "Wall standard case". */
export function typeLabel(type: string): string {
  const bare = type.replace(/^Ifc/i, '')
  const words = bare.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase()
  return words ? words[0].toUpperCase() + words.slice(1) : type
}
