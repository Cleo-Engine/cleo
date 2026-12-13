import { describe, it, expect, beforeEach } from 'vitest'
import { Tilemap } from 'cleo'
import {
  DIMMED_ALPHA, getTilemapBrush, layerViewFlags, resetTilemapBrushForTests, resolveTargetLayer, resolveTargetMap,
  setLayerHidden, setTargetLayer, setTilemapBrush, subscribeTilemapBrush,
} from '../src/features/tilemap/tilemapBrushStore'
import { layersTopFirst, paintRefusal, reorderLayers } from '../src/features/tilemap/layerState'

// Tilemap mode's brush state, outside React like Landscape's: the choices persist, the target (map and layer, by id)
// falls back when what it named is gone, and the view's hide / solo / dim flags come from one rule. The layer list is
// top first, and a reorder keeps the map's set of draw bands.

function map(): Tilemap {
  const tm = new Tilemap({ kind: 'orthogonal', cellWidth: 1, cellHeight: 1 })
  tm.addLayer({ name: 'Ground', tilesetId: 'ts' })
  tm.addLayer({ name: 'Walls', tilesetId: 'ts' })
  tm.addLayer({ name: 'Decor' })
  return tm
}
const names = (layers: readonly { cfg: { name: string } }[]) => layers.map(l => l.cfg.name)

beforeEach(() => resetTilemapBrushForTests())

describe('the tilemap brush store', () => {
  it('notifies only on a real change, and replaces the snapshot', () => {
    let calls = 0
    const off = subscribeTilemapBrush(() => calls++)
    const before = getTilemapBrush()
    setTilemapBrush({ tool: before.tool })
    expect(calls).toBe(0)
    setTilemapBrush({ tool: 'bucket' })
    expect(calls).toBe(1)
    expect(getTilemapBrush()).not.toBe(before)
    off()
  })

  it('starts on the Brush with the other layers dimmed', () => {
    expect(getTilemapBrush().tool).toBe('brush')
    expect(getTilemapBrush().dimOthers).toBe(true)
  })

  it('paints the remembered map and layer while they exist, else the first', () => {
    const tm = map()
    const node = { id: 'n1', tilemap: tm }
    const other = { id: 'n2', tilemap: map() }
    expect(resolveTargetMap([node, other])).toBe(node)
    expect(resolveTargetLayer(node)).toBe(0)
    setTargetLayer('n2', other.tilemap.layers[2].cfg.id)
    expect(resolveTargetMap([node, other])).toBe(other)
    expect(resolveTargetLayer(other)).toBe(2)
    // The layer moves: still found, by id.
    other.tilemap.moveLayer(2, 0)
    expect(resolveTargetLayer(other)).toBe(0)
    // Removed: the first layer; a map with none: -1; a map that left the scene: the first map.
    other.tilemap.removeLayer(0)
    expect(resolveTargetLayer(other)).toBe(0)
    expect(resolveTargetLayer({ id: 'n3', tilemap: new Tilemap({ kind: 'orthogonal', cellWidth: 1, cellHeight: 1 }) })).toBe(-1)
    expect(resolveTargetMap([node])).toBe(node)
    expect(resolveTargetMap([])).toBeNull()
  })

  it('hides, solos and dims layers for the view only', () => {
    const ids = ['a', 'b', 'c']
    expect(layerViewFlags(ids, 1)).toEqual([
      { hidden: false, alpha: DIMMED_ALPHA }, { hidden: false, alpha: 1 }, { hidden: false, alpha: DIMMED_ALPHA },
    ])
    setTilemapBrush({ dimOthers: false })
    setLayerHidden('c', true)
    expect(layerViewFlags(ids, 1).map(f => f.hidden)).toEqual([false, false, true])
    // A solo shows that layer alone, undimmed, whatever was hidden; one of another map is ignored here.
    setTilemapBrush({ soloLayerId: 'a', dimOthers: true })
    expect(layerViewFlags(ids, 1)).toEqual([
      { hidden: false, alpha: 1 }, { hidden: true, alpha: 1 }, { hidden: true, alpha: 1 },
    ])
    setTilemapBrush({ soloLayerId: 'elsewhere' })
    expect(layerViewFlags(ids, 1).map(f => f.hidden)).toEqual([false, false, true])
    setLayerHidden('c', false)
    expect(getTilemapBrush().hiddenLayerIds).toEqual([])
  })
})

describe('what stops the brush', () => {
  it('refuses a locked layer, a hidden one and one with no tileset, and says why', () => {
    const tm = map()
    const [ground, walls, decor] = tm.layers
    const b = { ...getTilemapBrush() }
    expect(paintRefusal(ground, b)).toBeNull()
    walls.cfg.locked = true
    expect(paintRefusal(walls, b)).toMatch(/locked/)
    expect(paintRefusal(ground, { ...b, hiddenLayerIds: [ground.cfg.id] })).toMatch(/hidden/)
    expect(paintRefusal(ground, { ...b, soloLayerId: walls.cfg.id })).toMatch(/hidden/)
    expect(paintRefusal(decor, b)).toMatch(/no tileset/)
    // The eraser, the picker and Select need no tileset.
    expect(paintRefusal(decor, { ...b, tool: 'eraser' })).toBeNull()
    expect(paintRefusal(decor, { ...b, tool: 'eyedropper' })).toBeNull()
    expect(paintRefusal(decor, { ...b, tool: 'select' })).toBeNull()
    expect(paintRefusal(walls, { ...b, tool: 'select' })).toMatch(/locked/)
    // A Room is drawn over any layer: it lays no tiles.
    expect(paintRefusal(walls, { ...b, tool: 'room' })).toBeNull()
  })
})

describe('the layer list', () => {
  it('lists the top layer first, by draw band and then by place in the stack', () => {
    const tm = map()
    expect(names(layersTopFirst(tm))).toEqual(['Decor', 'Walls', 'Ground'])
    tm.layers[0].cfg.order = 5
    expect(names(layersTopFirst(tm))).toEqual(['Ground', 'Decor', 'Walls'])
  })

  it('moves a layer and keeps the set of bands, the stack following the list', () => {
    const tm = map()
    tm.layers[0].cfg.order = 0
    tm.layers[1].cfg.order = 0
    tm.layers[2].cfg.order = 5
    // Top first: Decor (5), Walls, Ground. Ground to the top.
    expect(reorderLayers(tm, 2, 0)).toBe(true)
    expect(names(layersTopFirst(tm))).toEqual(['Ground', 'Decor', 'Walls'])
    expect(names(tm.layers)).toEqual(['Walls', 'Decor', 'Ground'])
    expect(tm.layers.map(l => l.cfg.order)).toEqual([0, 0, 5])
    expect(reorderLayers(tm, 1, 1)).toBe(false)
    expect(reorderLayers(tm, 7, 0)).toBe(false)
  })
})
