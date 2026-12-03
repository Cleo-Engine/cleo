import { mat4, quat, vec3 } from 'gl-matrix'
import type { Node, Scene } from 'cleo'
import type { OpHistory } from './sceneNodeOps'

// Moving several nodes as one: the gizmo drags the primary (the selected node it hangs on), and every other node of
// the selection follows it (`followPrimary`), keeping where it stands relative to the primary:
// - a move carries the others by the same world translation;
// - a rotate turns them about the primary's pivot, their positions orbiting it and their orientations turning with it;
// - a scale scales their offsets from the pivot along the primary's axes, and their own scale by the same ratio.
// Also the transform half of other multi-node edits (End: drop to the ground), all recorded as ONE undo step of
// local transforms (`pushTransformStep`). Free of React so it runs headless.

/** A node's local transform, as the inspector and the undo step hold it. */
export interface LocalTrs { position: vec3; quaternion: quat; scale: vec3 }

/** A node's world pose, as the follow math reads it. */
export interface WorldPose { position: vec3; quaternion: quat }

export const localTrsOf = (n: Node): LocalTrs =>
  ({ position: vec3.clone(n.position as vec3), quaternion: quat.clone(n.quaternion as quat), scale: vec3.clone(n.scale as vec3) })

/** Write a local transform (its physics body's rotation too, as the gizmo does: setQuaternion skips it). */
export function applyLocalTrs(n: Node, t: LocalTrs): void {
  n.setPosition(vec3.clone(t.position))
  n.setQuaternion(quat.clone(t.quaternion))
  n.setScale(vec3.clone(t.scale))
  ;(n as any).body?.setQuaternion?.(quat.clone(t.quaternion))
}

export const worldPoseOf = (n: Node): WorldPose =>
  ({ position: vec3.clone(n.worldPosition as vec3), quaternion: quat.clone(n.worldQuaternion as quat) })

/**
 * Bring `n`'s world matrix (and everything under it) up to date with its local transform now. A setter only marks the
 * local matrices; the world ones follow on the next frame's transform pass, too late for a follower placed off them.
 */
export function refreshWorld(n: Node): void {
  n.updateTransforms(n.parent ? (n.parent.worldTransform as mat4) : null)
}

/**
 * Put `n` at a world position and rotation, written as its local transform under its parent (whose world transform is
 * assumed free of shear, as the gizmo assumes). Its local scale is `scale`, or left as it is.
 */
export function setWorldPose(n: Node, pose: WorldPose, scale?: vec3): void {
  const parent = n.parent
  let position = pose.position
  let rotation = pose.quaternion
  if (parent) {
    const inv = mat4.invert(mat4.create(), parent.worldTransform as mat4)
    if (inv) position = vec3.transformMat4(vec3.create(), pose.position, inv)
    rotation = quat.multiply(quat.create(), quat.invert(quat.create(), parent.worldQuaternion as quat), pose.quaternion)
    quat.normalize(rotation, rotation)
  }
  n.setPosition(position)
  n.setQuaternion(rotation)
  ;(n as any).body?.setQuaternion?.(quat.clone(rotation))
  if (scale) n.setScale(vec3.clone(scale))
  refreshWorld(n)
}

/** One node following the primary: where it stood when the drag began. */
export interface Follower { node: Node; world: WorldPose; scale: vec3 }

/** A multi-node gizmo drag: the primary's pose when it began, and the followers. */
export interface GroupDrag {
  mode: 'position' | 'rotation' | 'scale'
  primary: Node
  start: WorldPose
  startScale: vec3
  followers: Follower[]
}

/**
 * The nodes that follow `primary` in a drag of `selection`: the topmost of them (a node under another one moves with
 * it already), never the primary itself nor its ancestors or descendants (which the primary's own move carries, or
 * which would carry the primary twice). `canMove` leaves out what may not move (the root, a placed template's inside).
 */
export function followersOf(primary: Node, selection: readonly Node[], canMove: (n: Node) => boolean): Node[] {
  const set = new Set(selection)
  const related = (n: Node) => {
    for (let p: Node | null = n; p; p = p.parent) if (p === primary) return true
    for (let p: Node | null = primary; p; p = p.parent) if (p === n) return true
    return false
  }
  return selection.filter(n => {
    if (related(n) || !canMove(n)) return false
    for (let p = n.parent; p; p = p.parent) if (set.has(p)) return false
    return true
  })
}

export function beginGroupDrag(mode: GroupDrag['mode'], primary: Node, followers: readonly Node[]): GroupDrag {
  return {
    mode, primary,
    start: worldPoseOf(primary),
    startScale: vec3.clone(primary.scale as vec3),
    followers: followers.map(node => ({ node, world: worldPoseOf(node), scale: vec3.clone(node.scale as vec3) })),
  }
}

/** The followers' poses for where the primary is now. Pure: `followPrimary` writes them. */
export function followerPoses(drag: GroupDrag, primaryNow: WorldPose, primaryScaleNow: ArrayLike<number>)
  : { node: Node; world: WorldPose; scale: vec3 }[] {
  const pivot = drag.start.position
  if (drag.mode === 'position') {
    const delta = vec3.subtract(vec3.create(), primaryNow.position, drag.start.position)
    return drag.followers.map(f => ({
      node: f.node, scale: f.scale,
      world: { position: vec3.add(vec3.create(), f.world.position, delta), quaternion: quat.clone(f.world.quaternion) },
    }))
  }
  if (drag.mode === 'rotation') {
    const turn = quat.multiply(quat.create(), primaryNow.quaternion, quat.invert(quat.create(), drag.start.quaternion))
    quat.normalize(turn, turn)
    return drag.followers.map(f => {
      const offset = vec3.subtract(vec3.create(), f.world.position, pivot)
      vec3.transformQuat(offset, offset, turn)
      const q = quat.multiply(quat.create(), turn, f.world.quaternion)
      return { node: f.node, scale: f.scale, world: { position: vec3.add(offset, offset, pivot), quaternion: quat.normalize(q, q) } }
    })
  }
  // Scale: the ratio along the primary's own axes (the gizmo scales in local space only).
  const ratio = vec3.fromValues(
    ratioOf(primaryScaleNow[0], drag.startScale[0]), ratioOf(primaryScaleNow[1], drag.startScale[1]), ratioOf(primaryScaleNow[2], drag.startScale[2]))
  const axes = drag.start.quaternion
  const inverse = quat.invert(quat.create(), axes)
  return drag.followers.map(f => {
    const offset = vec3.subtract(vec3.create(), f.world.position, pivot)
    vec3.transformQuat(offset, offset, inverse)
    vec3.multiply(offset, offset, ratio)
    vec3.transformQuat(offset, offset, axes)
    return {
      node: f.node,
      scale: vec3.multiply(vec3.create(), f.scale, ratio),
      world: { position: vec3.add(offset, offset, pivot), quaternion: quat.clone(f.world.quaternion) },
    }
  })
}

const ratioOf = (now: number, start: number) => (Math.abs(start) > 1e-9 ? now / start : 1)

/** Move the followers to where the primary now is. */
export function followPrimary(drag: GroupDrag): void {
  refreshWorld(drag.primary)
  const now = worldPoseOf(drag.primary)
  for (const { node, world, scale } of followerPoses(drag, now, drag.primary.scale)) {
    setWorldPose(node, world, drag.mode === 'scale' ? scale : undefined)
  }
}

/**
 * One undo step setting each node's local transform from `before` to `after` (by id, in `scene`: a snapshot undo can
 * rebuild a node in place under the same id). Pushed as it stands; the caller made the change itself, with recording
 * off. Nodes whose transform did not change are left out; nothing is pushed when none did.
 */
export function pushTransformStep(history: OpHistory, scene: Scene | null, label: string,
                                  changes: readonly { node: Node; before: LocalTrs; after: LocalTrs }[]): boolean {
  const moved = changes.filter(c => !sameTrs(c.before, c.after))
  if (!moved.length) return false
  const ids = moved.map(c => c.node.id)
  const live = (i: number): Node => scene?.getNodeById(ids[i]) ?? moved[i].node
  history.push({
    label,
    undo: () => moved.forEach((c, i) => applyLocalTrs(live(i), c.before)),
    redo: () => moved.forEach((c, i) => applyLocalTrs(live(i), c.after)),
  })
  return true
}

function sameTrs(a: LocalTrs, b: LocalTrs): boolean {
  return vec3.equals(a.position, b.position) && quat.equals(a.quaternion, b.quaternion) && vec3.equals(a.scale, b.scale)
}

/** "Move", "Rotate" or "Scale", for an undo label. */
export function dragVerb(mode: GroupDrag['mode']): string {
  return mode === 'position' ? 'Move' : mode === 'rotation' ? 'Rotate' : 'Scale'
}

/**
 * Move nodes in the world by their own `delta` each, keeping their rotations, as ONE undo step labelled `label`. The
 * writes go with recording off and the step is pushed whole; the caller rebaselines (history.rebaseline). Returns the
 * nodes that moved.
 */
export function applyWorldMoves(history: OpHistory, scene: Scene | null, label: string,
                                moves: readonly { node: Node; delta: ArrayLike<number> }[]): Node[] {
  const real = moves.filter(m => Math.hypot(m.delta[0], m.delta[1], m.delta[2]) > 1e-7)
  if (!real.length) return []
  const before = real.map(m => localTrsOf(m.node))
  history.silently(() => {
    for (const { node, delta } of real) {
      refreshWorld(node)
      const pose = worldPoseOf(node)
      setWorldPose(node, { position: vec3.add(vec3.create(), pose.position, delta as vec3), quaternion: pose.quaternion })
    }
  })
  pushTransformStep(history, scene, label, real.map((m, i) => ({ node: m.node, before: before[i], after: localTrsOf(m.node) })))
  return real.map(m => m.node)
}
