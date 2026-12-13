import { ModelNode, type Node } from 'cleo'
import { getMaterialIdsOf, type MaterialAsset } from '../../utils/materials'
import type { PartIndex, PartMesh } from './partSelection'

// Reading an open model into the Parts panel's list (partSelection.ts PartIndex): its meshes in tree order, each with
// its material sub-meshes, their triangles and materials, and what the editor has hidden.

/** A key for a material that is not linked to an asset, stable for as long as the material object lives. */
const objectKeys = new WeakMap<object, string>()
let nextKey = 0
const keyOfObject = (o: object): string => {
  let k = objectKeys.get(o)
  if (!k) { k = `material#${++nextKey}`; objectKeys.set(o, k) }
  return k
}

/** The model's meshes under `levelRoot` (the root too, when it is one), skipping Studio's own nodes. */
export function buildPartIndex(levelRoot: Node | null | undefined, materials: readonly MaterialAsset[]): PartIndex {
  if (!levelRoot) return []
  const out: PartMesh[] = []
  const nameOf = (id: string | undefined) => (id ? materials.find(m => m.id === id)?.name : undefined)
  const walk = (n: Node, depth: number, parentMeshId: string | null) => {
    if (n.isEditorOwned) return
    let childDepth = depth, childParent = parentMeshId
    if (n instanceof ModelNode && n.model) {
      const model = n.model
      const ids = getMaterialIdsOf(n)
      const keys = model.materials.map((mat, i) => ids[i] ?? keyOfObject(mat))
      const ranges = model.submeshes
      out.push({
        nodeId: n.id,
        name: n.name || 'Mesh',
        depth,
        parentMeshId,
        triangles: Math.floor(model.geometry.indices.length / 3),
        materialKeys: ranges.length > 1 ? ranges.map((_, i) => keys[i] ?? keys[0]) : [keys[0] ?? keyOfObject(model.material)],
        submeshes: ranges.length > 1
          ? ranges.map((r, i) => ({
              index: i,
              triangles: Math.floor(r.count / 3),
              materialKey: keys[i] ?? keys[0],
              materialId: ids[i],
              name: nameOf(ids[i]) ?? `Sub-mesh ${i + 1}`,
              hidden: n.isSubmeshHidden(i),
            }))
          : [],
        hidden: n.editorHidden,
      })
      childDepth = depth + 1
      childParent = n.id
    }
    for (const c of n.children) walk(c, childDepth, childParent)
  }
  walk(levelRoot, 0, null)
  return out
}
