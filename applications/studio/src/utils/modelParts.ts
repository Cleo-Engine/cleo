import { ModelNode, Node, type Scene } from 'cleo'
import { parseByType } from './nodeSubtree'
import { submeshNodeJson } from './models'

// Taking parts out of the open model (the model tab's Extract and Delete): a whole mesh node is removed with what is
// under it; some sub-meshes of a mesh are cut out of it, the mesh rebuilt in place without them. Done through the
// scene's own structure changes (remove, then add the rebuilt node with the same id at the same index), which the
// tab's history records with exact inverses, so a caller that runs this inside one transaction gets one undo step.
//
// Nothing removed is disposed: the undo step holds it, and puts it back as it was.

/** One node to take out: the whole node, or those sub-meshes of it. */
export interface RemoveEntry { nodeId: string; submeshes: readonly number[] | null }

/** Take `plan` out of the model in `scene`. Resolves to how many nodes it changed. */
export async function removeModelParts(scene: Scene, plan: readonly RemoveEntry[]): Promise<number> {
  let changed = 0
  for (const entry of plan) {
    const node = scene.getNodeById(entry.nodeId)
    const parent = node?.parent
    if (!node || !parent) continue
    if (!entry.submeshes) {
      parent.removeChild(node)
      changed++
      continue
    }
    if (!(node instanceof ModelNode)) continue
    // Rebuilt from JSON, apart from the scene first: keeps the node's id, transform, variables and children.
    const json = await submeshNodeJson(node, entry.submeshes, 'without')
    const holder = new Node('__part_rebuild__')
    parseByType(holder, json)
    const rebuilt = holder.children[holder.children.length - 1]
    if (!rebuilt) continue
    holder.removeChild(rebuilt, true)
    const index = parent.children.indexOf(node)
    parent.removeChild(node)
    parent.addChild(rebuilt, index)
    changed++
  }
  return changed
}
