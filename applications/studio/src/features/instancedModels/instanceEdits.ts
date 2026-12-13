import type { InstancedModelNode, Node, Scene } from 'cleo'
import { isInstancedModel } from './instancedModelOps'
import { setInstanceSelection } from './instanceStore'

// One undo step for an edit of an Instanced Model's instances: the list before it and after it, put back by node id
// (an unrelated undo can re-parse the node). The edit itself is made with the history recorder unaware of it — the
// node's list changes without an event — so this pushes the step, marks the tab unsaved, and moves the node's
// snapshot baseline on, or the next inspector edit of the node would undo this one with it.

export interface InstanceEditHost {
  /** The scene the node is in, read when the step runs. */
  scene: () => Scene | null | undefined
  emitter: { emit(event: string, ...args: any[]): unknown }
  history: {
    push(entry: { label: string; undo: () => void; redo: () => void }): void
    rebaseline(nodes: readonly Node[]): void
  }
}

/** Record `node`'s change from `before` to what it holds now as one step labelled `label`. Nothing when unchanged. */
export function recordInstanceEdit(host: InstanceEditHost, node: InstancedModelNode, before: Float32Array, label: string): void {
  const after = node.getRecords()
  if (sameRecords(before, after)) return
  const id = node.id
  const put = (records: Float32Array) => {
    const n = host.scene()?.getNodeById(id)
    if (!isInstancedModel(n)) return
    n.setRecords(records)
    // The indices a selection holds may no longer exist, or name other instances.
    setInstanceSelection(null, [])
    host.emitter.emit('SCENE_CHANGED')
    host.history.rebaseline([n])
  }
  host.history.push({ label, undo: () => put(before), redo: () => put(after) })
  // Payload-less: marks the tab unsaved without opening a snapshot interaction (the step above is the record).
  host.emitter.emit('SCENE_CHANGED')
  host.history.rebaseline([node])
}

function sameRecords(a: Float32Array, b: Float32Array): boolean {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false
  return true
}
