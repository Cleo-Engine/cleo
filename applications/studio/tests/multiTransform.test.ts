import { describe, it, expect, afterEach } from 'vitest'
import { quat, vec3 } from 'gl-matrix'
import { HistoryManager, Node, Scene } from 'cleo'
import {
  beginGroupDrag, followPrimary, followersOf, localTrsOf, pushTransformStep, refreshWorld, setWorldPose, worldPoseOf,
} from '../src/utils/multiTransform'

// Several selected nodes moved by the gizmo as one: the others follow the primary, keeping where they stand
// relative to it, and the whole drag is one undo step.

const scenes: Scene[] = []
afterEach(() => { while (scenes.length) scenes.pop()!.dispose() })

function setup() {
  const scene = new Scene()
  scenes.push(scene)
  const P = new Node('P').setPosition([1, 0, 0])
  const A = new Node('A').setPosition([3, 0, 0])
  // B sits under a turned, offset parent: its writes must come out in that parent's local space.
  const G = new Node('G').setPosition([0, 0, 5]).setRotation([0, 90, 0])
  const B = new Node('B').setPosition([0, 1, 0])
  scene.addNode(P); scene.addNode(A); scene.addNode(G)
  G.addChild(B)
  scene.root.updateTransforms(null)
  return { scene, P, A, G, B }
}

const close = (a: ArrayLike<number>, b: ArrayLike<number>, d = 4) => Array.from(b).forEach((v, i) => expect(a[i]).toBeCloseTo(v, d))

describe('following the primary', () => {
  it('takes the topmost movable nodes, never the primary\'s own line', () => {
    const { P, A, G, B } = setup()
    const C = new Node('C'); P.addChild(C)
    expect(followersOf(P, [P, A, G, B, C], () => true)).toEqual([A, G])
    expect(followersOf(P, [P, A, G], n => n !== A)).toEqual([G])
    // The primary's ancestor would carry the primary twice.
    expect(followersOf(C, [C, P, A], () => true)).toEqual([A])
  })

  it('carries the others by the same world move', () => {
    const { P, A, B } = setup()
    const before = Array.from(worldPoseOf(B).position)
    const drag = beginGroupDrag('position', P, [A, B])
    P.setPosition([1, 2, 3])
    followPrimary(drag)
    refreshWorld(A); refreshWorld(B)
    close(A.worldPosition, [3, 2, 3])
    close(B.worldPosition, [before[0], before[1] + 2, before[2] + 3])
  })

  it('turns the others about the primary\'s pivot, positions and orientations alike', () => {
    const { P, A } = setup()
    const drag = beginGroupDrag('rotation', P, [A])
    P.setQuaternion(quat.setAxisAngle(quat.create(), [0, 1, 0], Math.PI / 2))
    followPrimary(drag)
    refreshWorld(A)
    // A was 2 m along +X from P; a quarter turn about +Y puts it 2 m along -Z.
    close(A.worldPosition, [1, 0, -2])
    const fwd = vec3.transformQuat(vec3.create(), [1, 0, 0], A.worldQuaternion)
    close(fwd, [0, 0, -1])
  })

  it('scales the others\' offsets from the pivot and their own scale by the same ratio', () => {
    const { P, A } = setup()
    const drag = beginGroupDrag('scale', P, [A])
    P.setScale([2, 2, 2])
    followPrimary(drag)
    refreshWorld(A)
    close(A.worldPosition, [5, 0, 0])
    close(A.scale, [2, 2, 2])
  })

  it('writes a world pose under a turned parent', () => {
    const { B } = setup()
    setWorldPose(B, { position: vec3.fromValues(1, 1, 1), quaternion: quat.create() })
    close(B.worldPosition, [1, 1, 1])
    close(B.worldQuaternion, [0, 0, 0, 1])
  })
})

describe('the undo step', () => {
  it('sets every node back and forth at once, and skips what did not move', () => {
    const { scene, P, A } = setup()
    const history = new HistoryManager({ limit: 50, coalesceMs: 0 })
    const before = [localTrsOf(P), localTrsOf(A)]
    P.setPosition([9, 9, 9])
    expect(pushTransformStep(history, scene, 'Move 2 nodes', [
      { node: P, before: before[0], after: localTrsOf(P) },
      { node: A, before: before[1], after: localTrsOf(A) },
    ])).toBe(true)
    history.undo()
    close(P.position, [1, 0, 0])
    history.redo()
    close(P.position, [9, 9, 9])
    expect(pushTransformStep(history, scene, 'Nothing', [{ node: A, before: before[1], after: localTrsOf(A) }])).toBe(false)
  })
})
