import { quat, vec3 } from 'gl-matrix'
import type { Node, Scene } from 'cleo'
import type { OpHistory } from './sceneNodeOps'
import { localTrsOf, pushTransformStep, refreshWorld, setWorldPose, worldPoseOf, type WorldPose } from './multiTransform'

// Copy transform / Paste transform: one node's place in the world (position and rotation) and its own scale, onto any
// number of others. In the world, so a node under another parent lands exactly where the copied one stands.

let copied: { from: string; world: WorldPose; scale: vec3 } | null = null

/** Keep `node`'s place in the world and its scale for a paste. */
export function copyTransform(node: Node): void {
  refreshWorld(node)
  copied = { from: node.name, world: worldPoseOf(node), scale: vec3.clone(node.scale as vec3) }
}

/** The name of the node whose transform was copied, or null when none was. */
export function copiedTransformFrom(): string | null {
  return copied?.from ?? null
}

/** Put every one of `nodes` where the copied node stood, turned and scaled as it was: one undo step. */
export function pasteTransform(nodes: readonly Node[], history: OpHistory, scene: Scene | null): boolean {
  const c = copied
  if (!c || !nodes.length) return false
  const before = nodes.map(localTrsOf)
  history.silently(() => {
    for (const n of nodes) setWorldPose(n, { position: vec3.clone(c.world.position), quaternion: quat.clone(c.world.quaternion) }, c.scale)
  })
  return pushTransformStep(history, scene, nodes.length === 1 ? `Paste transform onto ${nodes[0].name}` : 'Paste transform',
    nodes.map((n, i) => ({ node: n, before: before[i], after: localTrsOf(n) })))
}

/** For tests. */
export function clearCopiedTransform(): void { copied = null }
