import { parseNodeJson, collectNodeIds, remapNodeRefs as engineRemapNodeRefs, isEditorOwnedName } from 'cleo'
import { cryptoRandomId } from './ids'
import { assignCopyIds, assignFreshIds } from './copyIds'
import { isBinaryPayload } from './binaryPayload'

// Shared helpers for serialized node subtrees, used by both the Template and Model asset systems, so
// template instances and imported meshes reconstruct identically.
//
// The type dispatch and id renumbering live in the ENGINE (core/scene/nodeJson.ts + node.ts) because
// scene.instantiate needs the same operations; the exports below are thin re-exports of those.

/** @see parseNodeJson — reconstructs a serialized subtree under `parent`, dispatching on its `type`. */
export const parseByType = parseNodeJson

/** @see remapNodeRefs — rewrites node-reference fields (camera rig pins) through an id map. */
export const remapNodeRefs = engineRemapNodeRefs

/**
 * Remove editor/debug helper children so an asset only contains user content. Works on JSON, so it can
 * only go by name (`isEditorOwnedName`): the `editorOwned` flag is never serialized. `Node.serialize`
 * already drops self-owned children; this still catches marked names in older saved JSON.
 */
export function stripDebug(nodeJson: any): void {
  if (Array.isArray(nodeJson.children)) {
    nodeJson.children = nodeJson.children.filter((c: any) => !isEditorOwnedName(String(c.name)))
    nodeJson.children.forEach(stripDebug)
  }
}

/** @see collectNodeIds — every node id present in a serialized subtree. */
export const collectIds = collectNodeIds

/** Collect every texture id referenced anywhere in the subtree (material.textures maps). */
export function collectTextureIds(obj: any, set: Set<string>): void {
  if (!obj || typeof obj !== 'object') return
  // A vertex buffer holds no texture ids, and descending into one is millions of wasted calls — or, for a
  // typed array, millions of materialised string keys. See utils/binaryPayload.
  if (isBinaryPayload(obj)) return
  if (Array.isArray(obj)) { obj.forEach(o => collectTextureIds(o, set)); return }
  // A foliage-style impostor (an Instanced Model's prototype, a foliage rule): its view atlas is a bare id beside the
  // `textures` map that holds its normals.
  if (obj.billboard && typeof obj.billboard === 'object' && typeof obj.billboard.textureId === 'string' && obj.billboard.textureId)
    set.add(obj.billboard.textureId)
  for (const key of Object.keys(obj)) {
    const val = obj[key]
    if (isBinaryPayload(val)) continue
    if (key === 'textures' && val && typeof val === 'object' && !Array.isArray(val)) {
      for (const t of Object.values(val)) if (typeof t === 'string' && t) set.add(t)
    } else {
      collectTextureIds(val, set)
    }
  }
}

/**
 * Recursively assign fresh ids to a serialized subtree, filling `map` with oldId -> newId, then re-point the node
 * references inside it. Studio's own id factory gives every plain node the id shape Studio creates elsewhere; a
 * placed copy found inside gets a fresh root id and the ids its rebuilds reproduce (copyIds.ts).
 */
export function regenerateIds(nodeJson: any, map: Map<string, string>): void {
  assignFreshIds(nodeJson, map, cryptoRandomId)
  engineRemapNodeRefs(nodeJson, map)
}

/**
 * Ids for a copy being built from its asset: the root takes `rootId` (a rebuild passes the copy's own id, so it keeps
 * it) and every node below it the id derived from its place (copyIds.ts). References inside are re-pointed.
 * `owner`/`basePath`: the copy the subtree is rebuilt inside of, and where in it.
 */
export function copyIds(nodeJson: any, rootId: string, map: Map<string, string>, owner?: string, basePath?: string): void {
  assignCopyIds(nodeJson, rootId, map, owner, basePath)
  engineRemapNodeRefs(nodeJson, map)
}
