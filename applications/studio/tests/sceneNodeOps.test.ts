import { describe, it, expect, afterEach } from 'vitest'
import { CleoEngine, HistoryManager, Node, Scene, UIPanelNode, UIRootNode } from 'cleo'
import type { SceneChange } from 'cleo'
import { structureEntry } from '../src/utils/historyRecording'
import { TEMPLATE_ID_VAR } from '../src/utils/templates'
import {
  swapWithParent, swapRefusal, groupUnderNewNode, groupRefusal, moveToTopLevel, topLevelRefusal, topLevelOf,
  uniqueChildName, namePathFrom,
} from '../src/utils/sceneNodeOps'

/**
 * The Scene panel's structural edits (its right-click menu): every node keeps where it stands in the world, and
 * each edit is ONE undo step that undoes and redoes exactly.
 */

const scenes: Scene[] = []
let listener: ((e: SceneChange) => void) | null = null
afterEach(() => {
  if (listener) CleoEngine.eventEmitter.off('SCENE_CHANGED', listener)
  listener = null
  while (scenes.length) scenes.pop()!.dispose()
})

/** A scene whose structure changes are recorded the way the editor's recorder records them. */
function recordedScene() {
  const scene = new Scene()
  scenes.push(scene)
  const history = new HistoryManager({ limit: 200, coalesceMs: 0 })
  listener = (e: SceneChange) => {
    const step = structureEntry(e, scene)
    if (step) history.push({ ...step, time: Date.now() })
  }
  CleoEngine.eventEmitter.on('SCENE_CHANGED', listener)
  return { scene, history }
}

const node = (name: string, pos: [number, number, number], yaw = 0) =>
  new Node(name).setPosition(pos).setRotation([0, yaw, 0])

const world = (n: Node) => { n.scene?.root.updateTransforms(); return Array.from(n.worldPosition) }

/** G > P > [A, S > C, B], with turns and offsets so a move that kept LOCAL transforms would show. */
function hierarchy(scene: Scene) {
  const G = node('G', [5, 0, 0], 30)
  const P = node('P', [1, 2, 0], 90)
  const A = node('A', [0, 0, 1])
  const S = node('S', [0, 0, 2], -45)
  const C = node('C', [1, 0, 0])
  const B = node('B', [0, 1, 0])
  scene.addNode(G)
  G.addChild(P)
  P.addChild(A); P.addChild(S); P.addChild(B)
  S.addChild(C)
  return { G, P, A, S, C, B }
}

const close = (a: number[], b: number[]) => a.forEach((v, i) => expect(v).toBeCloseTo(b[i], 4))

describe('Swap with parent', () => {
  it('puts the node in its parent\'s place and the parent under it, with every node where it stood', () => {
    const { scene, history } = recordedScene()
    const { G, P, A, S, C, B } = hierarchy(scene)
    const before = [P, A, S, C, B].map(world)
    const depth = history.depth

    swapWithParent(S, history)

    expect(G.children).toEqual([S])
    expect(S.children).toEqual([C, P])
    expect(P.children).toEqual([A, B])
    ;[P, A, S, C, B].map(world).forEach((w, i) => close(w, before[i]))
    expect(history.depth).toBe(depth + 1)
  })

  it('is undone and redone exactly, poses included', () => {
    const { scene, history } = recordedScene()
    const { G, P, A, S, C, B } = hierarchy(scene)
    const before = [P, A, S, C, B].map(world)
    const localS = Array.from(S.position)
    swapWithParent(S, history)

    history.undo()
    expect(G.children).toEqual([P])
    expect(P.children).toEqual([A, S, B])
    expect(S.children).toEqual([C])
    close(Array.from(S.position), localS)
    ;[P, A, S, C, B].map(world).forEach((w, i) => close(w, before[i]))

    history.redo()
    expect(G.children).toEqual([S])
    expect(S.children).toEqual([C, P])
    ;[P, A, S, C, B].map(world).forEach((w, i) => close(w, before[i]))
  })

  it('keeps the parent\'s slot among its siblings', () => {
    const { scene, history } = recordedScene()
    const first = new Node('first'), last = new Node('last')
    scene.addNode(first)
    const { G, P, S } = hierarchy(scene)
    scene.addNode(last)
    void G
    swapWithParent(S, history)
    expect(scene.root.children.map(n => n.name).filter(n => !n.startsWith('__'))).toEqual(['first', 'G', 'last'])
    expect(S.parent?.name).toBe('G')
    expect(P.parent).toBe(S)
  })

  it('is refused where the parent is the root, inside a placed template, or would leave a UI element out of its UI', () => {
    const { scene } = recordedScene()
    const { G, P, S } = hierarchy(scene)
    const ctx = { treeRoot: scene.root, sceneMode: true }
    expect(swapRefusal(G, ctx)).toBe('Its parent is the root')
    expect(swapRefusal(S, ctx)).toBeNull()
    expect(swapRefusal(scene.root, ctx)).toBe('The root stays where it is')

    P.setVariable(TEMPLATE_ID_VAR, 'tpl-1', 'string')
    expect(swapRefusal(S, ctx)).toMatch(/placed template/)
    // A template tab edits the template itself: nothing in it is locked.
    expect(swapRefusal(S, { treeRoot: scene.root, sceneMode: false })).toBeNull()

    // A panel straight under its UI root would go above it: out of the UI subtree, where nothing lays it out.
    const ui = new UIRootNode('UI', 'screen')
    G.addChild(ui)
    const panel = new UIPanelNode('Panel')
    ui.addChild(panel)
    expect(swapRefusal(panel, ctx)).toMatch(/UI element/)
    // Two panels swap freely: both stay in the UI.
    const inner = new UIPanelNode('Inner')
    panel.addChild(inner)
    expect(swapRefusal(inner, ctx)).toBeNull()
  })
})

describe('Group under new node', () => {
  it('puts a new node where the first stood and the nodes under it, every one where it stood, in one step', () => {
    const { scene, history } = recordedScene()
    const { P, A, B } = hierarchy(scene)
    const before = [A, B].map(world)
    const depth = history.depth
    const group = groupUnderNewNode([B, A], history)!
    expect(group.parent).toBe(P)
    expect(P.children.indexOf(group)).toBe(0)
    expect(group.children).toEqual([A, B])
    ;[A, B].map(world).forEach((w, i) => close(w, before[i]))
    expect(history.depth).toBe(depth + 1)

    history.undo()
    expect(group.parent).toBeNull()
    expect(P.children.map(n => n.name)).toEqual(['A', 'S', 'B'])
    ;[A, B].map(world).forEach((w, i) => close(w, before[i]))
  })

  it('takes a node and its child as the node alone', () => {
    const { scene } = recordedScene()
    const { S, C } = hierarchy(scene)
    expect(topLevelOf([C, S])).toEqual([S])
    expect(groupRefusal([], { treeRoot: scene.root, sceneMode: true })).toBe('Nothing selected')
  })
})

describe('Move to top level', () => {
  it('moves nodes under the tree root keeping their world transforms', () => {
    const { scene, history } = recordedScene()
    const { S, C } = hierarchy(scene)
    const before = world(C)
    const ctx = { treeRoot: scene.root, sceneMode: true }
    expect(topLevelRefusal([C], ctx)).toBeNull()
    moveToTopLevel([C], scene.root, history)
    expect(C.parent).toBe(scene.root)
    close(world(C), before)
    history.undo()
    expect(C.parent).toBe(S)
    close(world(C), before)
  })
})

describe('names and paths', () => {
  it('numbers a name a sibling already has', () => {
    const parent = new Node('p')
    parent.addChild(new Node('Crate'))
    parent.addChild(new Node('Crate 2'))
    expect(uniqueChildName(parent, 'Crate')).toBe('Crate 3')
    expect(uniqueChildName(parent, 'Barrel')).toBe('Barrel')
  })

  it('reads a node\'s path below the root', () => {
    const { scene } = recordedScene()
    const { C } = hierarchy(scene)
    expect(namePathFrom(scene.root, C)).toBe('G/P/S/C')
  })
})
