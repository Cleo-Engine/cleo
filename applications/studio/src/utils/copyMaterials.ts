import { Node, Material } from 'cleo'
import {
  applyMaterialAsset, getMaterialIdsOf, LOD_LEVEL_VAR, LOD_MATERIAL_ID_VAR, LOD_MATERIAL_IDS_VAR, type MaterialAsset,
} from './materials'
import { lodLevelMaterial } from './lodTextures'
import { modelInstanceRootOf } from './models'
import { nodeAtPath, pathOf } from './templateOverrides'
import { isWithinTemplateInstance } from './templates'

// A placed model copy's OWN material links: the slots where this copy wears something other than what its model asset
// gives it (a "New instance" made for just this copy). A copy is rebuilt from its asset whenever the asset changes
// (sceneResync, EngineContext syncModelInstances), and a rebuild takes every link from the asset, so these are
// captured before it and put back after it.
//
// The marker lives on the node that holds the link, not on the copy's root: undo, copy/paste and duplicate all keep a
// node's variables together, and a multi-part model's links sit on its child meshes, below a holder root.

/** JSON list of the slots on this node linked for this copy only. */
export const MATERIAL_OWN_VAR = '__materialOwn'

/** The slots of `node` linked for its copy only. */
export function ownSlots(node: Node): number[] {
  const raw = node.getVariable(MATERIAL_OWN_VAR)
  if (typeof raw !== 'string' || !raw) return []
  try {
    const list = JSON.parse(raw)
    return Array.isArray(list) ? list.filter((s): s is number => Number.isInteger(s) && s >= 0) : []
  } catch { return [] }
}

function writeOwnSlots(node: Node, slots: number[]): void {
  const sorted = [...new Set(slots)].sort((a, b) => a - b)
  if (sorted.length) node.setVariable(MATERIAL_OWN_VAR, JSON.stringify(sorted), 'string')
  else node.removeVariable(MATERIAL_OWN_VAR)
}

export function markOwnSlot(node: Node, slot: number): void {
  writeOwnSlots(node, [...ownSlots(node), slot])
}

export function clearOwnSlot(node: Node, slot: number): void {
  writeOwnSlots(node, ownSlots(node).filter(s => s !== slot))
}

/**
 * The placed model copy `node` belongs to, when a link made on it must be marked as the copy's own: inside a model
 * copy, and not inside a template copy (those are read-only; their links come from the template).
 */
export function copyRootFor(node: Node): Node | null {
  if (isWithinTemplateInstance(node)) return null
  return modelInstanceRootOf(node)
}

/** Each marked slot under `root` and the material it links, by name path: what a rebuild must put back. */
export type CopyMaterials = { path: string; slot: number; id: string }[]

export function captureCopyMaterials(root: Node): CopyMaterials {
  const out: CopyMaterials = []
  const walk = (node: Node) => {
    const slots = ownSlots(node)
    if (slots.length) {
      const path = pathOf(root, node)
      const ids = getMaterialIdsOf(node)
      if (path !== null) for (const slot of slots) { const id = ids[slot]; if (id) out.push({ path, slot, id }) }
    }
    for (const child of node.children as Node[]) walk(child)
  }
  walk(root)
  return out
}

/**
 * Put captured links back on a rebuilt copy, and mark them again. A link whose material is gone, or whose node the
 * asset no longer has, is dropped: that slot keeps what the asset gave it. Returns how many were put back.
 */
export function replayCopyMaterials(root: Node, captured: CopyMaterials, materialOf: (id: string) => MaterialAsset | undefined): number {
  let count = 0
  for (const { path, slot, id } of captured) {
    const node = nodeAtPath(root, path)
    const asset = materialOf(id)
    if (!node || !asset) continue
    const before = getMaterialIdsOf(node)[slot]
    if (applyMaterialAsset(node, asset, slot)) {
      markOwnSlot(node, slot)
      if (before && before !== id) relinkLodLevels(root, before, asset)
      count++
    }
  }
  return count
}

/**
 * The generated LOD levels under `root` that draw `fromId`, drawn with `to` instead: so a copy's own material holds
 * at a distance too. Levels name their material by id (`__lodMaterialId(s)`), not by the slot they reduce, so every
 * level part drawing `fromId` follows.
 */
export function relinkLodLevels(root: Node, fromId: string, to: MaterialAsset): void {
  const walk = (node: Node) => {
    const level = Number(node.getVariable(LOD_LEVEL_VAR))
    const model = (node as any).model
    if (level > 0 && model) {
      const one = node.getVariable(LOD_MATERIAL_ID_VAR)
      if (one === fromId) {
        node.setVariable(LOD_MATERIAL_ID_VAR, to.id, 'string')
        model.material = Material.parse(lodLevelMaterial(to.material, level))
      }
      const raw = node.getVariable(LOD_MATERIAL_IDS_VAR)
      if (typeof raw === 'string' && raw) {
        try {
          const ids = JSON.parse(raw)
          if (Array.isArray(ids) && ids.includes(fromId)) {
            ids.forEach((id: unknown, i: number) => {
              if (id !== fromId || i >= model.materials.length) return
              const reduced = Material.parse(lodLevelMaterial(to.material, level))
              if (i === 0) model.material = reduced
              else model.materials[i] = reduced
            })
            node.setVariable(LOD_MATERIAL_IDS_VAR, JSON.stringify(ids.map((id: unknown) => (id === fromId ? to.id : id))), 'string')
          }
        } catch { /* a corrupt list keeps the level's own copies */ }
      }
    }
    for (const child of node.children as Node[]) walk(child)
  }
  walk(root)
}
