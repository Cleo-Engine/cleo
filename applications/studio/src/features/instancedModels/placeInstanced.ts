import { Logger, type Node, type Scene } from 'cleo'
import { placeAt } from '../viewportPlacement'
import type { ModelAsset } from '../../utils/models'
import type { MaterialAsset } from '../../utils/materials'
import { isInstancedModel, newInstancedModel } from './instancedModelOps'
import { placedRecord, withAppended } from './instancePlacement'
import { getInstanceTool } from './instanceStore'
import { recordInstanceEdit, type InstanceEditHost } from './instanceEdits'

// A model put down as an INSTANCE rather than a placed copy: an Alt-drop from the Assets panel, or the model's "Place as
// Instanced Model". With an Instanced Model of that model selected, it gains an instance at the point; otherwise a new
// Instanced Model of the model stands there with one instance. One undo step either way.

/** The event a model's "Place as Instanced Model" sends, with its id: EngineViewport places it at the middle of the view. */
export const PLACE_INSTANCED_MODEL = 'PLACE_INSTANCED_MODEL'

export interface PlaceInstancedContext {
  scene: Scene
  emitter: InstanceEditHost['emitter']
  history: InstanceEditHost['history']
  models: readonly ModelAsset[]
  materials: readonly MaterialAsset[]
}

/** Put `asset` down at `point` (world; null: the parent's origin) under `parent`. Returns the node it went into, or null. */
export function placeInstancedModelAsset(ctx: PlaceInstancedContext, asset: ModelAsset, parent: Node,
                                         point: ArrayLike<number> | null, selected: Node | null | undefined): Node | null {
  if (isInstancedModel(selected) && selected.modelId === asset.id) {
    const before = selected.getRecords()
    const at = point ?? selected.worldPosition
    selected.setRecords(withAppended(before, placedRecord(selected.worldTransform, at, null, getInstanceTool().settings)))
    recordInstanceEdit({ scene: () => ctx.scene, emitter: ctx.emitter, history: ctx.history }, selected, before, 'Place instance')
    return selected
  }
  let node
  try {
    node = newInstancedModel(asset, { models: ctx.models, materials: ctx.materials })
  } catch (err) {
    Logger.warn(err instanceof Error ? err.message : String(err), 'Studio')
    return null
  }
  // The first instance stands on the node's origin, as the model it replaces would.
  node.addInstance([0, 0, 0])
  if (point) placeAt(node, point, parent)
  parent.addChild(node)
  ctx.emitter.emit('TEXTURES_CHANGED')
  ctx.emitter.emit('SCENE_CHANGED')
  ctx.emitter.emit('SELECT_NODE', node.id)
  return node
}
