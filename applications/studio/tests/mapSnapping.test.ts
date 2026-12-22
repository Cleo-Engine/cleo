import { beforeEach, describe, expect, it } from 'vitest'
import { MapTilesNode, Node, Scene } from 'cleo'
import { planDrop } from '../src/features/viewport/dropToGround'
import { surfaceAlong, surfaceHitAlong } from '../src/features/viewport/snapping'

// A map's ground is a surface like a landscape's: things are set down on it, and the wheel zooms to it.

const NOTHING: ReadonlySet<Node> = new Set()

describe('a map under the cursor', () => {
  let scene: Scene, map: MapTilesNode

  beforeEach(async () => {
    scene = new Scene()
    map = new MapTilesNode('Map')
    // Flat ground, with nothing to read: 100 m above the scene's zero.
    map.imagery = map.terrain = ''
    map.radius = 2000
    scene.addNode(map)
    map.setPosition([0, 100, 0])
    scene.root.updateTransforms(null)
    const view = { eye: [0, 1000, 0], projScale: 500, orthographic: false, inView: () => true } as Parameters<MapTilesNode['chooseTiles']>[0]
    for (let i = 0; i < 20; i++) { map.chooseTiles(view, i); await new Promise(done => setTimeout(done, 0)) }
    expect(map.drawnTiles).toBeGreaterThan(0)
  })

  it('stops a ray, unless the map itself is what moves', () => {
    expect(surfaceAlong(scene, [50, 1000, 50], [0, -1, 0], NOTHING)![1]).toBeCloseTo(100, 1)
    expect(surfaceAlong(scene, [50, 1000, 50], [0, -1, 0], new Set([map]))).toBeNull()
    map.visible = false
    expect(surfaceAlong(scene, [50, 1000, 50], [0, -1, 0], NOTHING)).toBeNull()
  })

  it('gives its slope', () => {
    const hit = surfaceHitAlong(scene, [50, 1000, 50], [0, -1, 0], NOTHING)!
    expect(hit.point[1]).toBeCloseTo(100, 1)
    expect(hit.normal[1]).toBeGreaterThan(0.999)
  })

  it('is what a node drops onto', () => {
    const house = new Node('House')
    scene.addNode(house)
    house.setPosition([20, 400, 0])
    scene.root.updateTransforms(null)
    const [plan] = planDrop(scene, [house])
    // Down to the ground, from the bottom of its bounds.
    expect(plan.dy).toBeLessThan(-298)
    expect(plan.dy).toBeGreaterThan(-301)
  })
})
