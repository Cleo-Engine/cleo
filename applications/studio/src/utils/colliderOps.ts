import { ColliderNode, TriggerNode, type HullQuality, type Node } from 'cleo'
import type { ShapeDescription } from '../features/engineContextTypes'
import { hasFitMesh } from './editorHelpers'
import { DEFAULT_HULL_QUALITY, buildConvexShape } from './hullShapes'
import { groupRefusal, groupUnderNewNode, namePathFrom, topLevelOf, type OpContext, type OpHistory } from './sceneNodeOps'
import { isLockedInCopy } from './copyEditing'

// A convex hull from chosen models, from the node menu: "Add convex hull" when they are under a Collider (the hull goes
// into it, covering just them), "Group under collider and add convex hull" when they are under none (a new static
// Collider takes their place, they go under it keeping where they stand, and it gets a hull of them). Each is one undo
// step, at the highest definition. Free of React so it runs headless.

/** Whether `node` is a model the hull rows are for: it holds a mesh a hull can take (not skinned) and is not a body itself. */
export function isHullModel(node: Node): boolean {
  return !(node instanceof ColliderNode) && !(node instanceof TriggerNode) && hasFitMesh(node, false)
}

/** The Collider `node` is part of: its nearest Collider ancestor, or null. */
export function colliderAbove(node: Node): ColliderNode | null {
  for (let p = node.parent; p; p = p.parent) if (p instanceof ColliderNode) return p
  return null
}

export type HullPlan =
  | { kind: 'add'; collider: ColliderNode; models: Node[] }
  | { kind: 'group'; models: Node[] }
  | { kind: 'refused'; why: string; underCollider: boolean }

/**
 * What the hull rows do for `nodes`, or null when the rows do not apply at all (not every node is a model). A plan
 * that cannot be carried out says why, for the row's tooltip.
 */
export function hullPlan(nodes: readonly Node[], ctx: OpContext): HullPlan | null {
  if (!nodes.length || !nodes.every(isHullModel)) return null
  const models = topLevelOf(nodes)
  const colliders = new Set(models.map(colliderAbove))
  if (colliders.size > 1) {
    return colliders.has(null)
      ? { kind: 'refused', why: 'Some of them are under a Collider and some are not', underCollider: true }
      : { kind: 'refused', why: 'They are under different Colliders', underCollider: true }
  }
  const [collider] = colliders
  if (collider) {
    if (ctx.sceneMode && isLockedInCopy(collider)) {
      return { kind: 'refused', why: 'Inside a placed template: add it in the template, or turn on Editable Children', underCollider: true }
    }
    return { kind: 'add', collider, models }
  }
  const why = groupRefusal(models, ctx)
  return why ? { kind: 'refused', why, underCollider: false } : { kind: 'group', models }
}

/** A Collider's shapes changed (Studio's event bus): the wireframes rebuild and the tab is marked unsaved. */
export type ShapesChanged = (collider: ColliderNode) => void

/**
 * Add one convex hull to `collider` covering `models` (by their name paths from it: see hullSources.ts), as one undo
 * step. The shape list is written with recording off and the step pushed whole, since the collider is usually not the
 * selected node (the recorder only diffs that one). Returns the hull, or null when there is nothing to hull.
 */
export function addConvexHull(collider: ColliderNode, models: readonly Node[], history: OpHistory, changed: ShapesChanged,
                              quality: HullQuality = DEFAULT_HULL_QUALITY): ShapeDescription | null {
  const sources = [...new Set(topLevelOf(models).map(m => namePathFrom(collider, m)).filter(Boolean))]
  if (!sources.length) return null
  collider.updateTransforms(collider.parent ? collider.parent.worldTransform : null)
  const shape = buildConvexShape(collider, collider, quality, sources)
  if (!shape) return null
  const before = [...collider.shapes] as ShapeDescription[]
  const after = [...before, shape]
  const id = collider.id
  const put = (shapes: ShapeDescription[]) => {
    const live = (collider.scene?.getNodeById(id) as ColliderNode | null) ?? collider
    live.shapes = [...shapes] as any
    changed(live)
  }
  history.silently(() => put(after))
  history.push({ label: `Add convex hull to ${collider.name}`, undo: () => put(before), redo: () => put(after) })
  return shape
}

/**
 * A new static Collider where the first of `models` stands, the models moved under it keeping their world transforms,
 * and a convex hull of them in it: one undo step. Returns the Collider, or null when there was nothing to group.
 */
export function groupUnderColliderWithHull(models: readonly Node[], history: OpHistory, changed: ShapesChanged,
                                           quality: HullQuality = DEFAULT_HULL_QUALITY): ColliderNode | null {
  const top = topLevelOf(models)
  if (!top.length) return null
  const name = top.length === 1 ? `${top[0].name} Collider` : 'Collider'
  history.beginBatch(`Group under ${name}`)
  try {
    const collider = groupUnderNewNode(top, history, name, n => new ColliderNode(n)) as ColliderNode | null
    if (!collider) return null
    // Every mesh it now holds: exactly the models, and whatever is added under it later.
    collider.updateTransforms(collider.parent ? collider.parent.worldTransform : null)
    const shape = buildConvexShape(collider, collider, quality)
    if (shape) {
      const id = collider.id
      const put = (shapes: ShapeDescription[]) => {
        const live = (collider.scene?.getNodeById(id) as ColliderNode | null) ?? collider
        live.shapes = [...shapes] as any
        changed(live)
      }
      history.silently(() => put([shape]))
      history.push({ label: `Add convex hull to ${collider.name}`, undo: () => put([]), redo: () => put([shape]) })
    }
    return collider
  } finally {
    history.endBatch()
  }
}
