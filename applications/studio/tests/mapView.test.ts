import { describe, expect, it } from 'vitest'
import { Camera, CameraNode, MapTilesNode, Node, Scene } from 'cleo'
import { fitViewToMaps, mapClip } from '../src/features/mapTiles/mapView'

// Studio's camera over a Map Tiles node: it sees past the map's edge, and tells far ridges apart as it climbs.

function setUp(height: number) {
  const scene = new Scene()
  const camera = new CameraNode('__editor__Camera', new Camera({ far: 10000 }))
  scene.addNode(camera)
  camera.setPosition([0, height, 0])
  const look = () => { scene.root.updateTransforms(null); for (let i = 0; i < 10; i++) fitViewToMaps(scene, camera); return camera.camera }
  return { scene, camera, look }
}

const flatMap = (radius: number) => {
  const map = new MapTilesNode('Map')
  // No heights to read: the ground is flat, at the node's origin.
  map.terrain = ''
  map.radius = radius
  return map
}

describe('Studio\'s camera over a map', () => {
  it('stays as it is in a scene without one', () => {
    const { look } = setUp(5000)
    expect([look().near, look().far]).toEqual([0.1, 10000])
  })

  it('sees the whole of a map 50 km round, from far enough back to frame it', () => {
    const { scene, look } = setUp(2)
    scene.addNode(flatMap(50000))
    expect(look().far).toBeGreaterThanOrEqual(250000)
    expect(look().near).toBe(0.1)
  })

  it('starts further out as it climbs, and never past what is close to it', () => {
    const { scene, look } = setUp(4000)
    scene.addNode(flatMap(50000))
    expect(look().near).toBeGreaterThan(5)
    const plane = new Node('Plane')
    scene.addNode(plane)
    plane.setPosition([0, 3995, 0])
    expect(look().near).toBe(0.1)
  })

  it('gets its own range back when the map goes', () => {
    const { scene, look } = setUp(4000)
    const map = flatMap(50000)
    scene.addNode(map)
    look()
    map.remove()
    expect([look().near, look().far]).toEqual([0.1, 10000])
  })

  it('changes in steps, always short of the nearest thing', () => {
    for (const metres of [0, 1, 19, 21, 100, 2500, 40000, 1e6]) {
      const { near } = mapClip(metres, 10000, 20000)
      expect(near).toBeLessThanOrEqual(Math.max(0.1, metres / 200))
      expect(near).toBeGreaterThanOrEqual(0.1)
    }
    expect(mapClip(2500, 10000, 20000)).toEqual(mapClip(2600, 10000, 20000))
  })
})
