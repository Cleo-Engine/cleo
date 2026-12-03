import type { Node } from 'cleo'
import { subtreeBounds } from '../features/viewport/frameNode'

// Align and distribute: how far each node moves (world space) so the selection lines up on an axis with the node the
// gizmo is on, or spreads evenly along it. Measured by each node's bounds (its position when it has none). Pure, so
// the moves can be tested and recorded as one step (multiTransform.applyWorldMoves).

export type Axis = 0 | 1 | 2
export type AlignEdge = 'min' | 'center' | 'max'

const boxOf = (n: Node): { min: number[]; max: number[]; center: number[] } => {
  const b = subtreeBounds(n)
  if (b) return b
  const p = n.worldPosition
  return { min: [p[0], p[1], p[2]], max: [p[0], p[1], p[2]], center: [p[0], p[1], p[2]] }
}

const pick = (b: { min: number[]; max: number[]; center: number[] }, edge: AlignEdge, axis: Axis) =>
  edge === 'min' ? b.min[axis] : edge === 'max' ? b.max[axis] : b.center[axis]

/** The moves putting every node's `edge` on `axis` where `to`'s is (its centre, its bottom...). `to` stays. */
export function planAlign(nodes: readonly Node[], to: Node, axis: Axis, edge: AlignEdge = 'center'): { node: Node; delta: number[] }[] {
  const target = pick(boxOf(to), edge, axis)
  return nodes.filter(n => n !== to).map(node => {
    const delta = [0, 0, 0]
    delta[axis] = target - pick(boxOf(node), edge, axis)
    return { node, delta }
  })
}

/**
 * The moves spreading the nodes' centres evenly along `axis`, between the two that are furthest apart (which stay),
 * in the order they already stand. Nothing for fewer than three.
 */
export function planDistribute(nodes: readonly Node[], axis: Axis): { node: Node; delta: number[] }[] {
  if (nodes.length < 3) return []
  const sorted = nodes.map(node => ({ node, c: boxOf(node).center[axis] })).sort((a, b) => a.c - b.c)
  const first = sorted[0].c, last = sorted[sorted.length - 1].c
  const step = (last - first) / (sorted.length - 1)
  return sorted.slice(1, -1).map((e, i) => {
    const delta = [0, 0, 0]
    delta[axis] = first + step * (i + 1) - e.c
    return { node: e.node, delta }
  })
}
