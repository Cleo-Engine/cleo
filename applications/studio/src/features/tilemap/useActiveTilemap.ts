import { useCallback, useEffect, useState } from 'react'
import { TilemapNode, type TilemapLayer } from 'cleo'
import { useCleoEngine } from '../EngineContext'
import { resolveTargetLayer, resolveTargetMap, setTargetLayer, setTilemapBrush, useTilemapBrush } from './tilemapBrushStore'

// Which tilemap and layer the Tilemap-mode panels act on, and a re-render trigger for the map's (non-React) contents.
// A Tilemap is plain engine state, so the panels poll its `version` counter rather than mirroring the grid into React
// state, which would copy thousands of cells on every stroke. The target itself is the brush store's.

export function useActiveTilemap(): {
  node: TilemapNode | null
  tilemaps: TilemapNode[]
  /** Paint this map from now on, and select it in the scene. */
  select: (id: string) => void
  /** The painted layer's index on `node`, or -1. */
  layerIndex: number
  layer: TilemapLayer | null
  /** Paint this layer of `node` from now on. */
  selectLayer: (layerId: string) => void
  /** Bumped whenever the scene changes or the map is painted; use it as a render dependency. */
  revision: number
  refresh: () => void
} {
  const { editorScene, eventEmitter } = useCleoEngine()
  const brush = useTilemapBrush()
  const [revision, setRevision] = useState(0)
  const refresh = useCallback(() => setRevision(r => r + 1), [])

  useEffect(() => {
    eventEmitter.on('SCENE_CHANGED', refresh)
    return () => { eventEmitter.off('SCENE_CHANGED', refresh) }
  }, [eventEmitter, refresh])

  // A template's tilemap shown stamped onto the scene's map (utils/tileStamps.ts) is painted in its template.
  const tilemaps = (Array.from(editorScene.tilemaps) as TilemapNode[]).filter(t => !t.markForRemoval && !t.editorStamp)
  const active = resolveTargetMap(tilemaps, brush)
  // A paint stroke mutates the map without touching the scene graph, so nothing on the bus fires; poll the map's
  // version instead.
  useEffect(() => {
    if (!active) return
    let last = active.tilemap.version
    const timer = window.setInterval(() => {
      if (active.tilemap.version === last) return
      last = active.tilemap.version
      refresh()
    }, 200)
    return () => window.clearInterval(timer)
  }, [active, refresh])

  const select = useCallback((id: string) => {
    setTilemapBrush({ activeTilemapId: id })
    eventEmitter.emit('SELECT_NODE', id)
  }, [eventEmitter])

  const layerIndex = resolveTargetLayer(active, brush)
  const layer = active && layerIndex >= 0 ? active.tilemap.layers[layerIndex] : null
  const selectLayer = useCallback((layerId: string) => { if (active) setTargetLayer(active.id, layerId) }, [active])

  return { node: active, tilemaps, select, layerIndex, layer, selectLayer, revision, refresh }
}
