import { ModelNode, type Node } from 'cleo'
import type { SubtreeBounds } from '../viewport/frameNode'
import { subtreeBounds } from '../viewport/frameNode'
import { partKey, type PartIndex, type PartRef, type PartSelection } from './partSelection'

// The model tab's viewport finding parts: the finest part under a ray (a sub-mesh of a mesh drawn in several, else
// the mesh), on each mesh's own triangles -- a skinned one's too, which a scene pick only boxes -- through what the
// editor hid; and the box F frames round a part selection.

/** The part under a world ray among the model's meshes under `levelRoot`, nearest first; null for none. */
export function pickPart(levelRoot: Node | null | undefined, ray: Parameters<ModelNode['raycastGeometry']>[0])
  : { part: PartRef; distance: number } | null {
  if (!levelRoot) return null
  let best: { part: PartRef; distance: number } | null = null
  const walk = (n: Node) => {
    if (n.isEditorOwned || !n.branchVisible) return
    if (n instanceof ModelNode && n.model) {
      const hit = n.raycastGeometry(ray)
      if (hit && hit.distance > 0 && (!best || hit.distance < best.distance)) {
        const part: PartRef = n.model.submeshes.length > 1 ? { nodeId: n.id, submesh: hit.submesh } : { nodeId: n.id }
        best = { part, distance: hit.distance }
      }
    }
    n.children.forEach(walk)
  }
  levelRoot.updateTransforms(levelRoot.parent?.worldTransform ?? null)
  walk(levelRoot)
  return best
}

/** The world box round a part selection: a whole mesh with the meshes under it, a sub-mesh alone. */
export function partsBounds(scene: { getNodeById(id: string): Node | null | undefined }, sel: PartSelection): SubtreeBounds | null {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity]
  const grow = (lo: ArrayLike<number>, hi: ArrayLike<number>) => {
    for (let i = 0; i < 3; i++) { min[i] = Math.min(min[i], lo[i]); max[i] = Math.max(max[i], hi[i]) }
  }
  for (const p of sel.parts) {
    const node = scene.getNodeById(p.nodeId)
    if (!node) continue
    if (p.submesh !== undefined && node instanceof ModelNode) {
      const b = node.getSubmeshBounds([p.submesh])
      if (b) grow(b.min, b.max)
    } else {
      const b = subtreeBounds(node)
      if (b) grow(b.min, b.max)
    }
  }
  if (!Number.isFinite(min[0])) return null
  const center = [0, 1, 2].map(i => (min[i] + max[i]) / 2)
  const size = [0, 1, 2].map(i => max[i] - min[i])
  return { min, max, center, size, radius: Math.max(0.05, Math.hypot(size[0], size[1], size[2]) / 2) }
}

/**
 * What a box (Ctrl+drag in the view) can take: every part the view shows -- each sub-mesh of a mesh drawn in several,
 * else the mesh -- with the middle of its own bounds as the point the box must hold. Hidden parts are left out.
 */
export function partBoxCandidates(scene: { getNodeById(id: string): Node | null | undefined }, index: PartIndex)
  : { id: string; part: PartRef; point: number[] }[] {
  const out: { id: string; part: PartRef; point: number[] }[] = []
  const middle = (b: { min: ArrayLike<number>; max: ArrayLike<number> }) => [0, 1, 2].map(i => (b.min[i] + b.max[i]) / 2)
  for (const mesh of index) {
    const node = scene.getNodeById(mesh.nodeId)
    if (!(node instanceof ModelNode) || mesh.hidden || !node.visible) continue
    if (mesh.submeshes.length) {
      for (const sub of mesh.submeshes) {
        if (sub.hidden) continue
        const b = node.getSubmeshBounds([sub.index])
        const part = { nodeId: mesh.nodeId, submesh: sub.index }
        if (b) out.push({ id: partKey(part), part, point: middle(b) })
      }
    } else {
      const b = node.getSubmeshBounds()
      const part = { nodeId: mesh.nodeId }
      if (b) out.push({ id: partKey(part), part, point: middle(b) })
    }
  }
  return out
}
