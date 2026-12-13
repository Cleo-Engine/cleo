import type { HistoryEntry, Scene, TileEdit, Tilemap, TilemapLayersSnapshot } from 'cleo'

// Undo for tilemaps, the way landscape/stackHistory.ts does it for landscapes. A stroke records the cells it changed;
// a layer edit (add, remove, reorder, rename, show, lock, assign a tileset, any layer setting) records the stack before
// and after it.
//
// Every entry finds its map BY NODE ID, and a stroke its layer BY LAYER ID, when it runs, never through a captured
// reference or index: undoing an unrelated edit of the node re-parses it (a new Tilemap, new layers), and layers move.
// An entry whose node or layer is gone does nothing.

type Push = (entry: Omit<HistoryEntry, 'time'>) => void

interface Target {
  scene: Scene
  nodeId: string
  label: string
  push: Push
  /** Tell Studio the map changed: the tab is unsaved, the panels redraw, the history moves its baseline. */
  notify: (nodeId: string) => void
}

function mapOf(scene: Scene, nodeId: string): Tilemap | null {
  const node = scene.getNodeById(nodeId) as { tilemap?: Tilemap } | null
  return node?.tilemap ?? null
}

/** Push a finished stroke on `layerId` as one undo step. Nothing is pushed for a stroke that changed nothing. */
export function recordTileStroke(opts: Target & { layerId: string }, edits: TileEdit[]): void {
  if (edits.length === 0) return
  const { scene, nodeId, layerId, notify } = opts
  const replay = (undo: boolean) => {
    const map = mapOf(scene, nodeId)
    const layer = map?.layerIndexById(layerId) ?? -1
    if (!map || layer < 0) return
    map.applyEdits(edits, undo, layer)
    notify(nodeId)
  }
  opts.push({ label: opts.label, undo: () => replay(true), redo: () => replay(false) })
}

/**
 * Run `edit` against a tilemap's layer stack as ONE undo step. `cells`: the edit adds, removes or clears layers, so
 * their cells are saved on both sides (a settings edit leaves the cells, and keeps them out of the step). Returns what
 * `edit` returned; nothing is recorded when it returns false, or when the node is not a tilemap.
 */
export function recordLayerEdit<T>(
  opts: Target & { cells?: boolean; coalesceKey?: string },
  edit: (map: Tilemap) => T,
): T | undefined {
  const map = mapOf(opts.scene, opts.nodeId)
  if (!map) return undefined
  const cells = !!opts.cells
  const before = map.snapshotLayers(cells)
  const result = edit(map)
  if (result === false) return result
  const after = map.snapshotLayers(cells)
  const { scene, nodeId, notify } = opts
  const put = (snapshot: TilemapLayersSnapshot) => {
    const m = mapOf(scene, nodeId)
    if (!m) return
    m.restoreLayers(snapshot)
    notify(nodeId)
  }
  opts.push({ label: opts.label, coalesceKey: opts.coalesceKey, undo: () => put(before), redo: () => put(after) })
  notify(nodeId)
  return result
}
