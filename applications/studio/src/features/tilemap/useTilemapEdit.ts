import { useCallback } from 'react'
import type { TileEdit, Tilemap } from 'cleo'
import { useCleoEngine } from '../EngineContext'
import { useHistory } from '../HistoryContext'
import { recordLayerEdit, recordTileStroke } from './tilemapHistory'

// The tilemap edits Tilemap mode makes (the layers panel, the palette, the brush, the right-click menu), in one place:
// each is one undo step, each finds its map by node id and its layer by id when it runs (see tilemapHistory), and each
// tells Studio the same way.

export function useTilemapEdit() {
  const { eventEmitter, editorScene } = useCleoEngine()
  const { push } = useHistory()

  // Payload-less SCENE_CHANGED marks the tab unsaved without opening a snapshot step (the edit records its own);
  // TERRAIN_EDITED moves the history's baseline for the node, or the next rename's undo would revert this too.
  const notify = useCallback((nodeId: string) => {
    eventEmitter.emit('SCENE_CHANGED')
    eventEmitter.emit('TERRAIN_EDITED', nodeId)
  }, [eventEmitter])

  /** A layer edit of the map on `nodeId` as one undo step. `cells`: it adds, removes or clears layers. */
  const layerEdit = useCallback(<T,>(nodeId: string, label: string, fn: (map: Tilemap) => T,
                                     opts: { cells?: boolean; coalesceKey?: string } = {}): T | undefined =>
    recordLayerEdit({ scene: editorScene, nodeId, label, push, notify, ...opts }, fn), [editorScene, push, notify])

  /** A finished stroke on `layerId` of the map on `nodeId`, as one undo step. */
  const stroke = useCallback((nodeId: string, layerId: string, label: string, edits: TileEdit[]) => {
    if (!edits.length) return
    recordTileStroke({ scene: editorScene, nodeId, layerId, label, push, notify }, edits)
    notify(nodeId)
  }, [editorScene, push, notify])

  return { layerEdit, stroke, notify }
}
