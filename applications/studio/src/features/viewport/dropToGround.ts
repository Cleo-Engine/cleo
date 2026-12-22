import type { Node, Scene } from 'cleo'
import { subtreeBounds } from './frameNode'
import { surfaceAlong } from './snapping'

// End: drop the selection onto what is under it. Each node is lowered (or raised, when it is sunk into the ground) so
// the bottom of its bounds rests on the first surface straight below its bounds: a mesh of the scene, a landscape or a map.
// The selection itself, the Studio's own nodes and anything not drawn are never a surface.

/** Where a ray straight down from `origin` first meets a surface, as a world height, or null. */
export function surfaceBelow(scene: Scene, origin: ArrayLike<number>, excluded: ReadonlySet<Node>): number | null {
  const hit = surfaceAlong(scene, origin, [0, -1, 0], excluded)
  return hit ? hit[1] : null
}

/**
 * How far each of `nodes` moves up (positive) or down to rest on the surface below it; a node with nothing below is
 * left out. Measured from the bottom of its bounds (its position when it has none), from just above their top so a
 * node half sunk into the ground still finds it.
 */
export function planDrop(scene: Scene, nodes: readonly Node[]): { node: Node; dy: number }[] {
  const excluded = new Set(nodes)
  const out: { node: Node; dy: number }[] = []
  for (const node of nodes) {
    const b = subtreeBounds(node)
    const p = node.worldPosition
    const bottom = b ? b.min[1] : p[1]
    const top = b ? b.max[1] : p[1]
    const cx = b ? b.center[0] : p[0], cz = b ? b.center[2] : p[2]
    const ground = surfaceBelow(scene, [cx, top + 0.01, cz], excluded)
    if (ground === null) continue
    const dy = ground - bottom
    if (Math.abs(dy) > 1e-5) out.push({ node, dy })
  }
  return out
}
