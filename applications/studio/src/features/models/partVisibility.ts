import { ModelNode, type Node, type Scene } from 'cleo'
import { isolatePlan, type PartIndex, type PartRef, type PartSelection } from './partSelection'

// Hiding parts of the open model: the model tab's H, Alt+H and Shift+H, and the eye on each row of the Parts panel.
// Studio-only, like the scene's isolation: it writes the engine's editor-only flags (Node.editorHidden, a mesh's
// hidden sub-meshes), which are never saved, never marked unsaved and never undone. A hidden part is not drawn,
// casts no shadow and is not picked, so a click goes through to what is behind it.

type Emitter = { emit(event: string, ...args: any[]): unknown }

/** Announced after every change, for the Parts panel's eyes (and nothing that would mark the tab unsaved). */
export const PART_VISIBILITY_CHANGED = 'MODEL_PART_VISIBILITY'

const meshNode = (scene: Scene, id: string): ModelNode | null => {
  const n = scene.getNodeById(id)
  return n instanceof ModelNode ? n : null
}

/** The meshes under `node` (itself included), in the model. */
function meshesUnder(node: Node): ModelNode[] {
  const out: ModelNode[] = []
  const walk = (n: Node) => {
    if (n.isEditorOwned) return
    if (n instanceof ModelNode) out.push(n)
    n.children.forEach(walk)
  }
  walk(node)
  return out
}

/** Hide (or show) `parts`: a whole mesh with the meshes under it, a sub-mesh alone. */
export function setPartsHidden(scene: Scene, parts: readonly PartRef[], hidden: boolean, emitter: Emitter): void {
  for (const p of parts) {
    const node = meshNode(scene, p.nodeId)
    if (!node) continue
    if (p.submesh === undefined) {
      for (const m of meshesUnder(node)) {
        m.editorHidden = hidden
        // Shown whole means every sub-mesh again; hidden whole is the node's own flag alone.
        if (!hidden) m.setHiddenSubmeshes(null)
      }
      continue
    }
    const now = new Set(node.hiddenSubmeshes ?? [])
    if (hidden) now.add(p.submesh)
    else now.delete(p.submesh)
    const count = node.model.submeshes.length
    if (hidden && count > 0 && now.size >= count) {
      // Every sub-mesh hidden is the mesh hidden.
      node.editorHidden = true
      node.setHiddenSubmeshes(null)
    } else if (!hidden && node.editorHidden) {
      // Showing one sub-mesh of a mesh hidden whole: the mesh comes back with that sub-mesh alone, the others staying
      // hidden one by one.
      node.editorHidden = false
      node.setHiddenSubmeshes(Array.from({ length: count }, (_, i) => i).filter(i => i !== p.submesh))
    } else {
      node.setHiddenSubmeshes(now)
    }
  }
  emitter.emit(PART_VISIBILITY_CHANGED)
}

/** Alt+H: everything in the model drawn again. */
export function showAllParts(levelRoot: Node | null | undefined, emitter: Emitter): void {
  if (!levelRoot) return
  for (const m of meshesUnder(levelRoot)) {
    m.editorHidden = false
    m.setHiddenSubmeshes(null)
  }
  emitter.emit(PART_VISIBILITY_CHANGED)
}

/** Shift+H: only `sel` drawn (everything else hidden), from everything shown. */
export function isolateParts(scene: Scene, levelRoot: Node, index: PartIndex, sel: PartSelection, emitter: Emitter): void {
  showAllParts(levelRoot, { emit: () => undefined })
  const plan = isolatePlan(index, sel)
  for (const id of plan.meshes) { const n = meshNode(scene, id); if (n) n.editorHidden = true }
  for (const [id, subs] of plan.submeshes) { const n = meshNode(scene, id); if (n) n.setHiddenSubmeshes(subs) }
  emitter.emit(PART_VISIBILITY_CHANGED)
}

/** Whether anything of the model is hidden. */
export function anyPartHidden(index: PartIndex): boolean {
  return index.some(m => m.hidden || m.submeshes.some(s => s.hidden))
}
