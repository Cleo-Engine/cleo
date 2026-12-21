import { describe, it, expect } from 'vitest'
import { Node, ModelNode, Model } from 'cleo'
import type { Scene } from 'cleo'
import {
  MOTION_TRAILS, MAX_TRAIL_CHARACTERS, dropMotionTrails, ensureMotionTrails, motionMatchedModels,
} from '../src/utils/motionTrailsOverlay'

// Motion-matching trails: drawn while the application runs for each character a motion-matching state plays on, and for
// no other. These pin who gets lines and what the wanted and animation layers hold, without a GPU: the wire builder is
// stubbed and records its uploads.

/** The little of a scene the overlay reads: its nodes, and adding, finding and removing its root. */
function newScene(): Scene {
  const nodes: Node[] = []
  const root = new Node('root')
  return {
    nodes,
    // Under a root, as a scene's nodes are: one taken out of the scene has no parent, and is drawn no more.
    addNode: (n: Node) => { root.addChild(n); nodes.push(n) },
    removeNode: (n: Node) => { const i = nodes.indexOf(n); if (i >= 0) nodes.splice(i, 1) },
    getNodesByName: (name: string) => nodes.filter(n => n.name === name),
  } as unknown as Scene
}

function stubBuilder() {
  const uploads = new Map<string, Float32Array>()
  const build = (name: string) => {
    const node: any = new Node(name)
    node.vertexAttributes = ['position', 'uv']
    node.initialized = true
    node.model = { mesh: { updateVertexData: (d: Float32Array) => uploads.set(name, d.slice()) } }
    node.dispose = () => { node.disposed = true }
    return node as ModelNode
  }
  return { build, uploads }
}

/** A model node whose animator is a stand-in: motion matching or playing an ordinary clip. */
function character(name: string, matching: boolean): ModelNode {
  const model = Object.create(Model.prototype)
  Object.assign(model, { _materials: [], _submeshes: [], _geometryVersion: 0 })
  const node = new ModelNode(name, model)
  const ahead = (n: number, step: number) => Array.from({ length: n }, (_, i) => [0, (i + 1) * step]).flat()
  ;(node as any)._animator = {
    motionDebug: matching ? { search: { switched: true } } : null,
    motionTrajectories: () => matching ? {
      times: [1 / 3, 2 / 3, 1],
      wanted: { positions: ahead(3, 0.5), directions: [0, 1, 0, 1, 0, 1] },
      animation: { positions: ahead(15, 0.1), directions: Array.from({ length: 15 }, () => [0, 1]).flat(), times: Array.from({ length: 15 }, (_, i) => (i + 1) / 15) },
    } : null,
  }
  return node
}

/** The lines written for character slot `slot` of a layer (pairs of world points), dropping collapsed ones. */
function linesOf(data: Float32Array, perCharacter: number, slot: number): number[][] {
  const stride = 5 // position + uv, as the stub's layout
  const out: number[][] = []
  for (let v = slot * perCharacter * 2; v < (slot + 1) * perCharacter * 2; v += 2) {
    const a = [data[v * stride], data[v * stride + 1], data[v * stride + 2]]
    const b = [data[(v + 1) * stride], data[(v + 1) * stride + 1], data[(v + 1) * stride + 2]]
    if (a.some(x => x !== 0) || b.some(x => x !== 0)) out.push([...a, ...b])
  }
  return out
}

describe('motion trails', () => {
  it('finds only the characters motion matching is playing on', () => {
    const scene = newScene()
    scene.addNode(character('Hero', true))
    scene.addNode(character('Villager', false))
    expect(motionMatchedModels(scene).map(n => n.name)).toEqual(['Hero'])
  })

  it('draws the wanted path to the predicted position, and the frames\' own path, for that character alone', () => {
    const scene = newScene()
    scene.addNode(character('Villager', false))
    scene.addNode(character('Hero', true))
    const { build, uploads } = stubBuilder()
    const root = ensureMotionTrails(scene, { buildWire: build })
    expect(ensureMotionTrails(scene, { buildWire: build })).toBe(root)
    root.onUpdate?.(1 / 60, 0)
    const wanted = uploads.get('__debug__motion_trails_wanted')!
    const perWanted = wanted.length / 5 / 2 / MAX_TRAIL_CHARACTERS
    const lines = linesOf(wanted, perWanted, 0)
    // Its path ahead, a facing tick at each of its three points, and the cross at its predicted position.
    expect(lines.length).toBe(3 + 3 + 2)
    const far = Math.max(...lines.flatMap(l => [l[2], l[5]]))
    expect(far).toBeGreaterThan(1.5)
    // Nobody else drew: the next slot is empty.
    expect(linesOf(wanted, perWanted, 1)).toEqual([])
    const animation = uploads.get('__debug__motion_trails_animation')!
    expect(linesOf(animation, animation.length / 5 / 2 / MAX_TRAIL_CHARACTERS, 0).length).toBeGreaterThan(10)
  })

  it('leaves the scene when the switch is off', () => {
    const scene = newScene()
    const { build } = stubBuilder()
    ensureMotionTrails(scene, { buildWire: build })
    dropMotionTrails(scene)
    expect(scene.getNodesByName(MOTION_TRAILS)).toEqual([])
  })
})
