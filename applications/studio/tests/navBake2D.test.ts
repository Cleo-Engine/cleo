import { describe, it, expect } from 'vitest'
import { CharacterBody2DNode, EDGE_JUMP, NavMeshNode, Scene, Tilemap, TilemapNode, Tileset } from 'cleo'
import {
  agentFromBody, agentMatchesBody, bakeNav2D, levelBounds2D, nav2DIsStale, navGraph2DLines,
} from '../src/utils/navBake2D'

// A Nav Mesh's 2D bake from Studio: the agent taken from a Character Body 2D, the box fitted round the level, the bake
// stored on the node and told stale when the level changes, and the lines the view draws for it.

// The map sits at y = rows - 1: the floor's top is y = 0, a platform's top y = 3 (x 8..14).
const ROWS = [
  '                    ',
  '                    ',
  '                    ',
  '        ######      ',
  '                    ',
  '                    ',
  '####################',
]

function level() {
  const scene = new Scene()
  scene.dimension = '2D'
  const ts = new Tileset({ id: 'ts', textureId: 'ts.png', imageWidth: 16, imageHeight: 16, tileWidth: 16, tileHeight: 16, columns: 1, rows: 1 })
  ts.setMeta(0, { solid: true })
  const map = new Tilemap({ kind: 'orthogonal', cellWidth: 1, cellHeight: 1 })
  map.registerTileset(ts)
  map.addLayer({ tilesetId: 'ts' })
  ROWS.forEach((row, r) => [...row].forEach((ch, c) => { if (ch === '#') map.setTile(0, c, r, 0) }))
  const node = new TilemapNode('Map', map)
  node.setPosition([0, ROWS.length - 1, 0])
  scene.addNode(node)
  const hero = new CharacterBody2DNode('Hero')
  hero.jumpHeight = 4
  scene.addNode(hero)
  const nav = new NavMeshNode('Nav')
  nav.space = '2D'
  scene.addNode(nav)
  scene.root.updateTransforms(null)
  return { scene, map, hero, nav }
}

describe('a 2D Nav Mesh baked in Studio', () => {
  it('takes its agent from a character body, and knows while the two agree', () => {
    const { hero, nav } = level()
    nav.agent2D = agentFromBody(hero)
    expect(nav.agent2D.width).toBeCloseTo(hero.size[0], 6)
    expect(nav.agent2D.jumpHeight).toBe(4)
    expect(agentMatchesBody(nav.agent2D, hero)).toBe(true)
    hero.jumpHeight = 2
    expect(agentMatchesBody(nav.agent2D, hero)).toBe(false)
  })

  it('fits its box round the level with room above for jumps', () => {
    const { scene } = level()
    const b = levelBounds2D(scene)!
    expect(b[0]).toBeLessThan(0)
    expect(b[2]).toBeGreaterThan(20)
    // The platform's top (y 3), and three units above it for jumps.
    expect(b[3]).toBeCloseTo(6, 6)
  })

  it('bakes the platforms and a jump onto them, the whole level with no box, and goes stale with the level', () => {
    const { scene, map, hero, nav } = level()
    nav.agent2D = agentFromBody(hero)
    expect(nav.bounded).toBe(false)
    const stats = bakeNav2D(scene, nav)!
    expect(stats.nodes).toBeGreaterThan(0)
    expect(nav.isBaked).toBe(true)
    expect([...nav.graph2DData.kinds]).toContain(EDGE_JUMP)
    expect(nav2DIsStale(scene, nav)).toBe(false)
    map.setTile(0, 3, 3, 0)
    expect(nav2DIsStale(scene, nav)).toBe(true)
  })

  it('draws the points, walks and jumps as lines', () => {
    const { scene, hero, nav } = level()
    nav.agent2D = agentFromBody(hero)
    bakeNav2D(scene, nav)
    const lines = navGraph2DLines(nav.graph2DData)
    expect(lines.walk.indices.length).toBeGreaterThan(0)
    expect(lines.jump.indices.length).toBeGreaterThan(0)
    expect(lines.walk.indices.length % 2).toBe(0)
    expect(lines.air.indices).toEqual([])
  })

  it('draws a flier\'s open air as its outline', () => {
    const { scene, nav } = level()
    nav.agent2D = { ...nav.agent2D, movement: 'fly', width: 0.8, height: 0.8, oneWayPlatforms: false }
    nav.setPosition([10, 3, 0])
    nav.size = [20, 6, 1]
    scene.root.updateTransforms(null)
    bakeNav2D(scene, nav)
    expect(nav.movement2D).toBe('fly')
    expect(navGraph2DLines(nav.graph2DData).air.indices.length).toBeGreaterThan(0)
  })
})
