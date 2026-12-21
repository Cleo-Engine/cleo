// The project's Element Model assets (imported IFC files, `.model` assets whose node is an Element Model) as a Data
// Binding names them while the application runs: by id or name, read only when asked for (engine
// src/core/assets/elementModelAssets.ts). Studio's Play finds them in its model library; a publish ships them as records
// of their own (publish/buildMultiSceneGameData.ts, publish/pack.ts) when a scene or template binds an Element Model's
// content, and the player reads one when a binding first names it (player/gameContent.ts).

import type { ElementModelAssetResolver } from 'cleo'
import type { ModelAsset } from './models'

/** Whether model asset `m` is an Element Model (its node one, with batches of its own). */
export function isElementModelAsset(m: Pick<ModelAsset, 'nodeJson'> | null | undefined): boolean {
  const node = m?.nodeJson
  return !!node && node.type === 'elementModel' && !!node.elementModel && Array.isArray(node.elementModel.models)
}

/** The library's Element Model asset `key`: by id, then by name (the first of that name). */
export function findElementModelAsset<T extends Pick<ModelAsset, 'id' | 'name' | 'nodeJson'>>(models: readonly T[], key: string): T | undefined {
  return models.find(m => m.id === key && isElementModelAsset(m)) ?? models.find(m => m.name === key && isElementModelAsset(m))
}

/** A resolver over a model library read afresh each time (Studio's Play: the library as it is when a binding asks). */
export function libraryElementModelResolver(models: () => readonly Pick<ModelAsset, 'id' | 'name' | 'nodeJson'>[]): ElementModelAssetResolver {
  return async key => findElementModelAsset(models(), key)?.nodeJson.elementModel ?? null
}

/** Whether a serialized tree has a Data Binding showing content in an Element Model (`mode: 'asset'` under one). */
export function bindsElementModelContent(node: any, depth = 0): boolean {
  if (!node || typeof node !== 'object' || depth > 512) return false
  const children: any[] = Array.isArray(node.children) ? node.children : []
  if (node.type === 'elementModel' && children.some(c => c?.type === 'dataBinding' && c.mode === 'asset')) return true
  return children.some(c => bindsElementModelContent(c, depth + 1))
}

/**
 * What an application ships of the library's Element Model assets: every one, when any of `roots` (serialized scenes
 * and templates) binds an Element Model's content, since a record may name any of them; none otherwise. Each `node` is
 * the asset's Element Model alone, in a node of its own: the packer moves its geometry out of that node, never out of
 * the library's.
 */
export function shippedElementModels(roots: readonly unknown[], models: readonly Pick<ModelAsset, 'id' | 'name' | 'nodeJson'>[]):
  { id: string; name: string; node: any }[] {
  if (!roots.some(r => bindsElementModelContent(r))) return []
  return models.filter(m => isElementModelAsset(m))
    .map(m => ({ id: m.id, name: m.name, node: { type: 'elementModel', name: m.name, elementModel: m.nodeJson.elementModel } }))
}
