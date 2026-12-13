import { describe, it, expect, afterEach } from 'vitest'
import { Scene, Tilemap, TilemapNode, type HistoryEntry } from 'cleo'
import { recordLayerEdit, recordTileStroke } from '../src/features/tilemap/tilemapHistory'
import { reorderLayers } from '../src/features/tilemap/layerState'

// Tilemap undo by ids: every entry finds its map by node id and a stroke its layer by layer id WHEN IT RUNS. Undoing
// an unrelated edit of the node re-parses it (a new Tilemap), and layers move, so an entry holding the Tilemap or a
// layer index it captured would write into a detached map, or onto the wrong layer.

const scenes: Scene[] = []
afterEach(() => { while (scenes.length) scenes.pop()!.dispose() })

function setup() {
  const scene = new Scene()
  scenes.push(scene)
  const tm = new Tilemap({ kind: 'orthogonal', cellWidth: 1, cellHeight: 1 })
  tm.addLayer({ name: 'Ground', tilesetId: 'ts' })
  tm.addLayer({ name: 'Walls', tilesetId: 'ts' })
  const node = new TilemapNode('Map', tm)
  scene.addNode(node)
  const entries: Omit<HistoryEntry, 'time'>[] = []
  const notified: string[] = []
  const target = { scene, nodeId: node.id, push: (e: Omit<HistoryEntry, 'time'>) => { entries.push(e) }, notify: (id: string) => { notified.push(id) } }
  return { scene, node, entries, notified, target }
}

const tileAt = (node: TilemapNode, layerName: string, col: number, row: number) => {
  const tm = node.tilemap
  const i = tm.layers.findIndex(l => l.cfg.name === layerName)
  return tm.getTile(i, col, row)?.tileIndex ?? -1
}

/** Paint `tile` at (col, row) of the named layer, recorded as one stroke. */
function stroke(t: ReturnType<typeof setup>, layerName: string, col: number, row: number, tile: number) {
  const tm = t.node.tilemap
  const i = tm.layers.findIndex(l => l.cfg.name === layerName)
  const { edits } = tm.recordEdits(() => tm.setTile(i, col, row, tile))
  recordTileStroke({ ...t.target, label: 'Paint tiles', layerId: tm.layers[i].cfg.id }, edits)
}

describe('tilemap strokes undo by ids', () => {
  it('undoes and redoes a stroke, telling Studio each time', () => {
    const t = setup()
    stroke(t, 'Walls', 2, 3, 7)
    expect(t.entries).toHaveLength(1)
    t.entries[0].undo()
    expect(tileAt(t.node, 'Walls', 2, 3)).toBe(-1)
    t.entries[0].redo()
    expect(tileAt(t.node, 'Walls', 2, 3)).toBe(7)
    expect(t.notified).toEqual([t.node.id, t.node.id])
  })

  it('pushes nothing for a stroke that changed nothing', () => {
    const t = setup()
    recordTileStroke({ ...t.target, label: 'Paint tiles', layerId: t.node.tilemap.layers[0].cfg.id }, [])
    expect(t.entries).toHaveLength(0)
  })

  it('still undoes after the node was re-parsed (a snapshot undo of an unrelated edit)', () => {
    const t = setup()
    stroke(t, 'Walls', 1, 1, 4)
    // What the inspector's snapshot undo does: a new Tilemap from the saved JSON.
    t.node.setTilemap(Tilemap.deserialize(JSON.parse(JSON.stringify(t.node.tilemap.serialize()))))
    t.entries[0].undo()
    expect(tileAt(t.node, 'Walls', 1, 1)).toBe(-1)
  })

  it('lands on the layer it painted after the layers were reordered', () => {
    const t = setup()
    stroke(t, 'Walls', 0, 0, 9)
    reorderLayers(t.node.tilemap, 0, 1) // Walls (top) below Ground
    expect(t.node.tilemap.layers.map(l => l.cfg.name)).toEqual(['Walls', 'Ground'])
    t.entries[0].undo()
    expect(tileAt(t.node, 'Walls', 0, 0)).toBe(-1)
    t.entries[0].redo()
    expect(tileAt(t.node, 'Walls', 0, 0)).toBe(9)
    expect(tileAt(t.node, 'Ground', 0, 0)).toBe(-1)
  })

  it('does nothing once its node or its layer is gone', () => {
    const t = setup()
    stroke(t, 'Walls', 0, 0, 9)
    t.node.tilemap.removeLayer(1)
    expect(() => t.entries[0].undo()).not.toThrow()
    expect(t.notified).toEqual([])
  })
})

describe('tilemap layer edits undo by ids', () => {
  it('brings a removed layer back with its cells, and takes it away again', () => {
    const t = setup()
    stroke(t, 'Walls', 5, 5, 3)
    recordLayerEdit({ ...t.target, label: 'Remove layer', cells: true }, map => map.removeLayer(1))
    const edit = t.entries[1]
    expect(t.node.tilemap.layers.map(l => l.cfg.name)).toEqual(['Ground'])
    edit.undo()
    expect(t.node.tilemap.layers.map(l => l.cfg.name)).toEqual(['Ground', 'Walls'])
    expect(tileAt(t.node, 'Walls', 5, 5)).toBe(3)
    // The stroke before it still finds its layer: the same id came back.
    t.entries[0].undo()
    expect(tileAt(t.node, 'Walls', 5, 5)).toBe(-1)
    t.entries[0].redo()
    edit.redo()
    expect(t.node.tilemap.layers.map(l => l.cfg.name)).toEqual(['Ground'])
  })

  it('records a settings edit without the cells, and nothing when the edit declines', () => {
    const t = setup()
    stroke(t, 'Ground', 0, 0, 1)
    recordLayerEdit({ ...t.target, label: 'Lock layer' }, map => { map.layers[0].cfg.locked = true })
    expect(recordLayerEdit({ ...t.target, label: 'Nothing' }, () => false)).toBe(false)
    expect(t.entries).toHaveLength(2)
    t.entries[1].undo()
    expect(t.node.tilemap.layers[0].cfg.locked).toBeFalsy()
    // Its cells were left alone.
    expect(tileAt(t.node, 'Ground', 0, 0)).toBe(1)
    t.entries[1].redo()
    expect(t.node.tilemap.layers[0].cfg.locked).toBe(true)
  })

  it('puts back the order and the draw bands of a reorder', () => {
    const t = setup()
    const before = t.node.tilemap.layers.map(l => [l.cfg.name, l.cfg.order])
    recordLayerEdit({ ...t.target, label: 'Reorder layers' }, map => reorderLayers(map, 0, 1))
    t.entries[0].undo()
    expect(t.node.tilemap.layers.map(l => [l.cfg.name, l.cfg.order])).toEqual(before)
  })
})
