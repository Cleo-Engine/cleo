import { describe, expect, it } from 'vitest'
import { Tilemap } from 'cleo'
import { buildTilesetAsset, toRuntimeTileset } from '../src/utils/tilesets'
import { checkOpFields } from '../src/features/agentBridge/sceneEdit'
import { describeLayer, findLayer, planLayerEdits } from '../src/features/agentBridge/tilemapLayers'

// scene_edit's `layers`: an agent sets a tilemap's layers as the Tilemap Layers panel does, by layer id or name. Every
// spec is checked before anything changes.

const ruins = buildTilesetAsset('Ruins', 'ruins.png', 64, 64, { tileWidth: 16, tileHeight: 16 })
const props = buildTilesetAsset('Props', 'props.png', 32, 32, { tileWidth: 16, tileHeight: 16 })

function map() {
  const tm = new Tilemap({ kind: 'orthogonal', cellWidth: 1, cellHeight: 1 })
  tm.addLayer({ name: 'Ground', tilesetId: ruins.id, order: 0 })
  tm.addLayer({ name: 'Detail', tilesetId: ruins.id, order: 1 })
  tm.registerTileset(toRuntimeTileset(ruins))
  tm.setTile(0, 0, 0, 1)
  return tm
}

describe('scene_edit layers', () => {
  it('is a field update and create take', () => {
    expect(() => checkOpFields({ op: 'update', node: 'Map', layers: [{ layer: 'Ground', lit: true }] })).not.toThrow()
  })

  it('finds a layer by id or name, and lists the layers when it cannot', () => {
    const tm = map()
    expect(findLayer(tm, 'ground').cfg.name).toBe('Ground')
    expect(findLayer(tm, tm.layers[1].cfg.id).cfg.name).toBe('Detail')
    expect(() => findLayer(tm, 'Walls')).toThrow(/No layer "Walls"\. Layers: "Ground" \(l_/)
  })

  it('lights a layer, makes another collide, and reports both', () => {
    const tm = map()
    const before = tm.version
    const report = planLayerEdits(tm, [{ layer: 'Ground', lit: true, opacity: 2 }, { layer: 'Detail', collision: true, parallax: [0.5, 1] }], [ruins])(tm)
    expect(tm.layers[0].cfg.lit).toBe(true)
    expect(tm.layers[0].cfg.opacity).toBe(1)
    expect(tm.layers[1].cfg.collision).toBe(true)
    expect(tm.layers[1].cfg.parallax).toEqual([0.5, 1])
    expect(report[0]).toMatch(/^"Ground" \(l_\w+\): opacity, lit$/)
    // The 2D physics' cached view of the map lets go.
    expect(tm.version).toBeGreaterThan(before)
    planLayerEdits(tm, [{ layer: 'Ground', lit: false }], [ruins])(tm)
    expect('lit' in tm.layers[0].cfg).toBe(false)
  })

  it('adds a layer over the top one with a tileset from the library, and removes one', () => {
    const tm = map()
    const report = planLayerEdits(tm, [{ add: 'Props', tileset: 'props' }, { layer: 'Detail', remove: true }], [ruins, props])(tm)
    expect(tm.layers.map(l => l.cfg.name)).toEqual(['Ground', 'Props'])
    expect(tm.layers[1].cfg.order).toBe(2)
    expect(tm.layers[1].cfg.tilesetId).toBe(props.id)
    expect(tm.tilesetById(props.id)).toBeTruthy()
    expect(report).toEqual([expect.stringMatching(/^added "Props" \(l_\w+\): tileset=Props$/), expect.stringMatching(/^removed "Detail"/)])
  })

  it('refuses a wrong spec before changing anything', () => {
    const tm = map()
    const plan = (specs: unknown) => () => planLayerEdits(tm, specs, [ruins])
    expect(plan([{ layer: 'Ground', lit: 'yes' }])).toThrow(/layers\[0\]: lit takes true or false/)
    expect(plan([{ layer: 'Ground', glow: 1 }])).toThrow(/unknown "glow"/)
    expect(plan([{ layer: 'Ground' }])).toThrow(/nothing to change/)
    expect(plan([{ add: 'X', tileset: 'Nope' }])).toThrow(/no tileset "Nope"\. Tilesets: Ruins/)
    expect(plan([{ layer: 'Ground', remove: true }, { layer: 'Detail', remove: true }])).toThrow(/keeps at least one layer/)
    expect(plan([{ layer: 'Ground', lit: true }, { layer: 'Walls', lit: true }])).toThrow(/No layer "Walls"/)
    expect(tm.layers[0].cfg.lit).toBeUndefined()
    expect(tm.layers.length).toBe(2)
  })

  it('reads a layer back with its id and only the settings that are not the default', () => {
    const tm = map()
    tm.layers[0].cfg.lit = true
    expect(describeLayer(tm.layers[0], id => (id === ruins.id ? 'Ruins' : undefined)))
      .toEqual({ id: tm.layers[0].cfg.id, name: 'Ground', tileset: 'Ruins', tiles: 1, order: 0, lit: true })
  })
})
