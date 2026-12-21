import { describe, it, expect } from 'vitest'
import { Node, Scene, Tilemap, TilemapNode, Tileset, cellTile, chunkKey, stampAnchor, stampInto } from 'cleo'
import { TEMPLATE_ID_VAR } from '../src/utils/templates'
import { buildStampPreview, clearStampPreview, findTileStamps, findTileStampsJson, syncStampPreview } from '../src/utils/tileStamps'
import { bakeSceneTileStamps, convertTemplateStamps } from '../src/features/publish/bakeTileStamps'

// A tilemap inside a placed template copy is a stamp: Studio shows it laid onto the scene's own map, and a build lays
// it there for good, so the application gets one tilemap per scene.

const tileset = () => new Tileset({ id: 'world', textureId: 'world.png', imageWidth: 64, imageHeight: 64, tileWidth: 16, tileHeight: 16, columns: 4, rows: 4 })

function worldMap(): Tilemap {
  const tm = new Tilemap({ kind: 'orthogonal', cellWidth: 1, cellHeight: 1 })
  tm.registerTileset(tileset())
  tm.addLayer({ name: 'Ground', tilesetId: 'world' })
  tm.addLayer({ name: 'Walls', tilesetId: 'world' })
  tm.fillRect(0, -40, -40, 40, 40, 1)
  return tm
}

function houseMap(): Tilemap {
  const tm = new Tilemap({ kind: 'orthogonal', cellWidth: 1, cellHeight: 1 })
  tm.registerTileset(tileset())
  tm.addLayer({ name: 'Ground', tilesetId: 'world' })
  tm.addLayer({ name: 'Walls', tilesetId: 'world' })
  tm.addLayer({ name: 'Roof', tilesetId: 'world' })
  tm.fillRect(0, 0, 0, 3, 2, 2)
  tm.fillRect(1, 0, 0, 3, 0, 3)
  tm.setTile(2, 1, 1, 4)
  return tm
}

/** A scene with a world map and a House copy at `at`, holding its tilemap and an occluder stand-in. */
function sceneWithHouse(at: [number, number, number] = [30, 5, 0]) {
  const scene = new Scene()
  const world = new TilemapNode('World', worldMap())
  scene.addNode(world)
  const house = new Node('House')
  house.setVariable(TEMPLATE_ID_VAR, 'tpl-house', 'string', 'private')
  house.setPosition(at)
  scene.addNode(house)
  const tiles = new TilemapNode('Tiles', houseMap())
  house.addChild(tiles)
  house.addChild(new Node('Occluder'))
  scene.root.updateTransforms(null)
  return { scene, world, house, tiles }
}

describe('which tilemaps are stamps', () => {
  it('a tilemap in a copy is a stamp, the first one outside any copy the host', () => {
    const { scene, world, tiles } = sceneWithHouse()
    expect(findTileStamps(scene)).toEqual({ host: world, stamps: [tiles] })
    tiles.stamp = false
    expect(findTileStamps(scene).stamps).toEqual([])
  })

  it('in a template tab, the template\'s own root is not a copy', () => {
    const { scene, house, tiles } = sceneWithHouse()
    scene.removeNode(scene.root.children[0])
    expect(findTileStamps(scene, house.id)).toEqual({ host: null, stamps: [] })
    expect(findTileStamps(scene).stamps).toEqual([])
    expect(findTileStamps(scene, null).host).toBeNull()
    void tiles
  })

  it('reads the same off the serialized scene', async () => {
    const { scene, world, tiles } = sceneWithHouse()
    const json = (await scene.serialize(true)).scene
    const found = findTileStampsJson(json)
    expect(found.host.id).toBe(world.id)
    expect(found.stamps.map((s: any) => s.id)).toEqual([tiles.id])
  })
})

describe('the preview in the view', () => {
  it('is exactly the host with the stamps laid on it, in the chunks they touch', () => {
    const { scene, world, tiles } = sceneWithHouse([30, 5, 0])
    const { map, keys, anchors } = buildStampPreview(world, [tiles])
    // What a build makes: the whole host with the stamp laid on it.
    const full = Tilemap.deserialize(world.tilemap.serialize())
    full.setOrigin(world.worldPosition)
    tiles.tilemap.setOrigin(tiles.worldPosition)
    stampInto(full, tiles.tilemap, stampAnchor(full, tiles.tilemap))
    expect(anchors[0]).toEqual(stampAnchor(full, tiles.tilemap))
    // The house's 4 cells across sit astride two chunks.
    expect(keys.size).toBeGreaterThanOrEqual(2)
    for (const layer of map.layers) {
      // A layer the stamp added has an id of its own in each map: found by its name there.
      const byId = full.layerIndexById(layer.cfg.id)
      const i = byId >= 0 ? byId : full.layers.findIndex(l => l.cfg.name === layer.cfg.name)
      expect(i).toBeGreaterThanOrEqual(0)
      for (const chunk of layer.chunks.values()) {
        expect(keys.has(chunkKey(chunk.cx, chunk.cy))).toBe(true)
        const want = full.layers[i].chunkAt(chunk.cx, chunk.cy, false)!
        expect(Array.from(chunk.cells)).toEqual(Array.from(want.cells))
      }
    }
    // The Roof layer the world has not got is only the preview's: the world's own map is untouched.
    expect(map.layers.map(l => l.cfg.name)).toEqual(['Ground', 'Walls', 'Roof'])
    expect(world.tilemap.layers.length).toBe(2)
    const [ac, ar] = anchors[0]
    expect(cellTile(world.tilemap.getPacked(0, ac, ar))).toBe(1)
    void scene
  })

  it('is set on the host and the stamp, rebuilt only when something changed, and cleared', () => {
    const { scene, world, tiles } = sceneWithHouse()
    const sig = syncStampPreview(scene, null, '')
    expect(sig).not.toBe('')
    const preview = world.tilemap.editorPreview
    expect(preview).not.toBeNull()
    expect(tiles.editorStamp?.host).toBe(world)
    expect(syncStampPreview(scene, null, sig)).toBe(sig)
    expect(world.tilemap.editorPreview).toBe(preview)
    // Painting the world rebuilds it.
    world.tilemap.setTile(1, 0, 0, 5)
    expect(syncStampPreview(scene, null, sig)).not.toBe(sig)
    expect(world.tilemap.editorPreview).not.toBe(preview)
    clearStampPreview(scene)
    expect(world.tilemap.editorPreview).toBeNull()
    expect(tiles.editorStamp).toBeNull()
  })
})

describe('a build', () => {
  it('lays the stamps into the scene\'s tilemap, leaving one tilemap and the stamp as a plain node', async () => {
    const { scene, world, tiles } = sceneWithHouse([30, 5, 0])
    const json = (await scene.serialize(true)).scene
    expect(bakeSceneTileStamps(json, scene)).toBe(1)
    const maps: any[] = []
    const walk = (n: any) => { if (n.type === 'tilemap') maps.push(n); (n.children ?? []).forEach(walk) }
    walk(json)
    expect(maps.map(m => m.id)).toEqual([world.id])
    const houseJson = json.children.find((c: any) => c.name === 'House')
    const stampJson = houseJson.children.find((c: any) => c.id === tiles.id)
    expect(stampJson.type).toBe('node')
    expect(stampJson.tilemap).toBeUndefined()
    expect(houseJson.children.map((c: any) => c.name)).toEqual(['Tiles', 'Occluder'])

    const baked = Tilemap.deserialize(maps[0].tilemap)
    baked.setOrigin(world.worldPosition)
    tiles.tilemap.setOrigin(tiles.worldPosition)
    const [ac, ar] = stampAnchor(baked, tiles.tilemap)
    expect(cellTile(baked.getPacked(0, ac + 3, ar + 2))).toBe(2)
    expect(cellTile(baked.getPacked(0, ac + 4, ar))).toBe(1)
    expect(cellTile(baked.getPacked(1, ac + 2, ar))).toBe(3)
    expect(baked.layers.map(l => l.cfg.name)).toEqual(['Ground', 'Walls', 'Roof'])
    // The scene itself is not changed.
    expect(world.tilemap.layers.length).toBe(2)
  })

  it('ships a template\'s tilemaps as Tile Stamp nodes, except one with stamping off', () => {
    const root = {
      id: 'r', name: 'House', type: 'tilemap', tilemap: houseMap().serialize(), children: [
        { id: 'a', name: 'Kept', type: 'tilemap', stamp: false, tilemap: houseMap().serialize(), children: [] },
      ],
    }
    expect(convertTemplateStamps(root)).toBe(1)
    expect(root.type).toBe('tileStamp')
    expect((root as any).tileStamp.layers.length).toBe(3)
    expect((root as any).tilemap).toBeUndefined()
    expect(root.children[0].type).toBe('tilemap')
  })
})
