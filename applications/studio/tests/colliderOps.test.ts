import { describe, it, expect, afterEach } from 'vitest'
import { CleoEngine, ColliderNode, Geometry, HistoryManager, Material, Model, ModelNode, Node, Scene } from 'cleo'
import type { SceneChange } from 'cleo'
import { structureEntry } from '../src/utils/historyRecording'
import { addConvexHull, colliderAbove, groupUnderColliderWithHull, hullPlan, isHullModel } from '../src/utils/colliderOps'
import { TEMPLATE_ID_VAR } from '../src/utils/templates'

// "Add convex hull" / "Group under collider and add convex hull" from the node menu: a hull covering exactly the
// chosen models, at the highest definition, each as one undo step.

/** A box of eight corners, `size` across, centred on the node. */
const box = (size: number) => {
  const h = size / 2
  const corners: number[][] = []
  for (const x of [-h, h]) for (const y of [-h, h]) for (const z of [-h, h]) corners.push([x, y, z])
  return new Geometry(corners, corners.map(() => [0, 1, 0]), corners.map(() => [0, 0]), [], [], [0, 1, 2, 1, 3, 2])
}
/** A mesh node, its Model built without its constructor (which would allocate a GPU mesh: there is no device). */
const mesh = (name: string, size = 1) => {
  const m = Object.create(Model.prototype)
  Object.assign(m, { _geometry: box(size), _materials: [Material.PBR({ baseColor: [1, 1, 1], roughness: 0.5, metallic: 0 })], _submeshes: [], _geometryVersion: 0 })
  return new ModelNode(name, m)
}

const scenes: Scene[] = []
let listener: ((e: SceneChange) => void) | null = null
afterEach(() => {
  if (listener) CleoEngine.eventEmitter.off('SCENE_CHANGED', listener)
  listener = null
  // The meshes were built without a GPU mesh, which a dispose would try to free: drop the scenes instead.
  scenes.length = 0
})

function recordedScene() {
  const scene = new Scene()
  scenes.push(scene)
  const history = new HistoryManager({ limit: 200, coalesceMs: 0 })
  listener = (e: SceneChange) => {
    if (history.suspended) return
    const step = structureEntry(e, scene)
    if (step) history.push({ ...step, time: Date.now() })
  }
  CleoEngine.eventEmitter.on('SCENE_CHANGED', listener)
  return { scene, history }
}

const ctx = (scene: Scene) => ({ treeRoot: scene.root, sceneMode: true })
const hullsOf = (c: ColliderNode) => (c.shapes as any[]).filter(s => s.type === 'convex')

describe('the hull rows', () => {
  it('apply to models only, and know which Collider they are under', () => {
    const { scene } = recordedScene()
    const wall = new ColliderNode('Wall')
    const brick = mesh('Brick'), rock = mesh('Rock'), empty = new Node('Empty')
    scene.addNode(wall); wall.addChild(brick); scene.addNode(rock); scene.addNode(empty)
    expect(isHullModel(brick)).toBe(true)
    expect(isHullModel(empty)).toBe(false)
    expect(isHullModel(wall)).toBe(false)
    expect(colliderAbove(brick)).toBe(wall)
    expect(hullPlan([brick, empty], ctx(scene))).toBeNull()
    expect(hullPlan([brick], ctx(scene))).toMatchObject({ kind: 'add', collider: wall })
    expect(hullPlan([rock], ctx(scene))).toMatchObject({ kind: 'group' })
    expect(hullPlan([brick, rock], ctx(scene))).toMatchObject({ kind: 'refused', underCollider: true })
  })

  it('refuse a Collider inside a placed template, in a scene', () => {
    const { scene } = recordedScene()
    const copy = new Node('Copy')
    copy.setVariable(TEMPLATE_ID_VAR, 't1')
    const inner = new ColliderNode('Inner')
    const part = mesh('Part')
    scene.addNode(copy); copy.addChild(inner); inner.addChild(part)
    expect(hullPlan([part], ctx(scene))).toMatchObject({ kind: 'refused' })
    expect(hullPlan([part], { treeRoot: scene.root, sceneMode: false })).toMatchObject({ kind: 'add' })
  })
})

describe('Add convex hull', () => {
  it('adds one Very High hull covering just the chosen models, undone and redone as one step', () => {
    const { scene, history } = recordedScene()
    const wall = new ColliderNode('Wall')
    wall.shapes = [{ type: 'box', width: 1, height: 1, depth: 1, offset: [0, 0, 0], rotation: [0, 0, 0] }] as any
    const a = mesh('A', 1), b = mesh('B', 1), far = mesh('Far', 1)
    a.setPosition([-2, 0, 0]); b.setPosition([2, 0, 0]); far.setPosition([0, 10, 0])
    scene.addNode(wall); wall.addChild(a); wall.addChild(b); wall.addChild(far)
    scene.root.updateTransforms(null)
    let changed = 0
    const shape = addConvexHull(wall, [a, b], history, () => changed++) as any
    expect(shape).toBeTruthy()
    expect(shape.quality).toBe('veryHigh')
    expect(shape.sources).toEqual(['A', 'B'])
    // It spans A and B (x from -2.5 to 2.5) but not Far, 10 m up.
    const ys = shape.vertices.map((v: number[]) => v[1] + shape.offset[1])
    const xs = shape.vertices.map((v: number[]) => v[0] + shape.offset[0])
    expect(Math.max(...ys)).toBeLessThan(1)
    expect(Math.min(...xs)).toBeCloseTo(-2.5, 3)
    expect(Math.max(...xs)).toBeCloseTo(2.5, 3)
    expect(wall.shapes).toHaveLength(2)
    expect(changed).toBe(1)
    history.undo()
    expect(wall.shapes).toHaveLength(1)
    history.redo()
    expect(hullsOf(wall)).toHaveLength(1)
  })
})

describe('Group under collider and add convex hull', () => {
  it('puts a static Collider in their place, them under it where they stood, and a hull of them in it, as one step', () => {
    const { scene, history } = recordedScene()
    const a = mesh('Rock', 2)
    a.setPosition([5, 1, 0])
    scene.addNode(a)
    scene.root.updateTransforms(null)
    const collider = groupUnderColliderWithHull([a], history, () => {})!
    expect(collider).toBeInstanceOf(ColliderNode)
    expect(collider.name).toBe('Rock Collider')
    expect(collider.mass).toBe(0)
    expect(a.parent).toBe(collider)
    scene.root.updateTransforms(null)
    Array.from(a.worldPosition).forEach((v, i) => expect(v).toBeCloseTo([5, 1, 0][i], 4))
    const [hull] = hullsOf(collider)
    expect(hull.quality).toBe('veryHigh')
    expect(hull.sources).toBeUndefined()
    history.undo()
    expect(a.parent).toBe(scene.root)
    expect(scene.root.children.includes(collider)).toBe(false)
    history.redo()
    expect(a.parent?.name).toBe('Rock Collider')
    expect(hullsOf(a.parent as ColliderNode)).toHaveLength(1)
  })
})
