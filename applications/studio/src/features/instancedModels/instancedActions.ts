import { Logger, type InstancedModelNode, type Node, type Scene } from 'cleo'
import { brokenOutCopies, mergedInstancedModel, type InstancingLibs, type MergePlan } from './instancedModelOps'
import { withoutIndices } from './instancePlacement'
import { setInstanceSelection } from './instanceStore'
import { recordInstanceEdit, type InstanceEditHost } from './instanceEdits'

// The two Instanced Model actions that change the scene's structure, each one undo step: merging placed copies of a
// model into one Instanced Model (the copies go), and breaking instances back out into placed copies (the instances
// go). The node menu (sceneInspector/useSceneNodeActions.tsx) and the node's card (InstancedModelEditor) share them.

export interface InstancedActionHost extends InstanceEditHost {
  history: InstanceEditHost['history'] & { beginBatch(label: string): void; endBatch(): void }
  libs: InstancingLibs
}

/** Merge the copies `plan` names into a new Instanced Model in their place. Returns it, or null when it failed. */
export function mergeIntoInstancedModel(host: InstancedActionHost, plan: Extract<MergePlan, { kind: 'merge' }>): InstancedModelNode | null {
  const scene = host.scene()
  if (!scene) return null
  const label = plan.copies.length === 1 ? 'Convert to Instanced Model' : 'Merge into Instanced Model'
  host.history.beginBatch(label)
  try {
    const node = mergedInstancedModel(plan, host.libs)
    // removeNode, not Node.remove(): the scene unwinds its own bookkeeping round the tree link.
    for (const copy of plan.copies) scene.removeNode(copy)
    host.emitter.emit('TEXTURES_CHANGED')
    host.emitter.emit('SCENE_CHANGED')
    return node
  } catch (err) {
    Logger.warn(err instanceof Error ? err.message : String(err), 'Studio')
    return null
  } finally {
    host.history.endBatch()
  }
}

/** Break instances `indices` of `node` out into placed copies of its model. Returns the copies. */
export function breakOutInstances(host: InstancedActionHost, node: InstancedModelNode, indices: readonly number[]): Node[] {
  if (!indices.length) return []
  const label = indices.length === 1 ? 'Break out instance' : 'Break out instances'
  host.history.beginBatch(label)
  try {
    const copies = brokenOutCopies(node, indices, host.libs)
    const before = node.getRecords()
    node.setRecords(withoutIndices(before, indices))
    setInstanceSelection(null, [])
    recordInstanceEdit(host, node, before, label)
    host.emitter.emit('TEXTURES_CHANGED')
    return copies
  } catch (err) {
    Logger.warn(err instanceof Error ? err.message : String(err), 'Studio')
    return []
  } finally {
    host.history.endBatch()
  }
}

/** A host from Studio's pieces. */
export function instancedActionHost(scene: () => Scene | null | undefined, emitter: InstanceEditHost['emitter'],
                                    history: InstancedActionHost['history'], libs: InstancingLibs): InstancedActionHost {
  return { scene, emitter, history, libs }
}
