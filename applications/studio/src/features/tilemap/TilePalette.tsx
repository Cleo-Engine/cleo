import { useMemo, useState } from 'react'
import { useCleoEngine } from '../EngineContext'
import { Button, Hint, Select, cn } from '@cleo/app-kit/ui'
import { toRuntimeTileset } from '../../utils/tilesets'
import TileGrid from '../tileset/TileGrid'
import { ToolbarIconButton } from '../../components/ToolGrid'
import { setHideEmpty, useEmptyTiles, useHideEmpty } from '../tileset/emptyTiles'
import { HideEmptyIcon } from '../tileset/tilesetIcons'
import { useActiveTilemap } from './useActiveTilemap'
import { useAssetDrop } from '../../utils/useAssetDrop'
import { token } from '@cleo/app-kit/utils/cssTokens'
import { setTilemapBrush, useTilemapBrush } from './tilemapBrushStore'
import { useTilemapEdit } from './useTilemapEdit'

// The tile palette, in Tilemap Tools: the painted layer's tileset, and what the brush paints from it. Dragging a
// rectangle across the atlas picks a block, which the brush lays as a block. A tileset dropped here, or picked in the
// list, becomes the layer's (one undo step).

export default function TilePalette({ className }: { className?: string }) {
  const { tilesets, enterTilesetEditor } = useCleoEngine()
  const { node, layer, revision } = useActiveTilemap()
  const brush = useTilemapBrush()
  const { layerEdit } = useTilemapEdit()
  const [zoom, setZoom] = useState(2)

  const tilesetId = layer?.cfg.tilesetId ?? null
  const asset = useMemo(
    () => tilesets.find(t => t.id === tilesetId),
    // `revision` is in the deps because the layer's tileset id lives in engine state, not React state.
    [tilesets, tilesetId, revision],
  )

  const assign = (id: string) => {
    if (!node || !layer) return
    const found = tilesets.find(t => t.id === id)
    if (!found || layer.cfg.tilesetId === id) return
    const layerId = layer.cfg.id
    layerEdit(node.id, `Layer tileset: ${found.name}`, map => {
      const target = map.layerById(layerId)
      if (!target) return false
      target.cfg.tilesetId = id
      // Register (or refresh) the embedded copy the map draws from: a layer pointing at a tileset the map has
      // never embedded would draw nothing.
      map.registerTileset(toRuntimeTileset(found))
      target.markAllMeshesDirty()
      return true
    })
    // The old tileset's picks mean nothing in the new one.
    setTilemapBrush({ stamp: { w: 1, h: 1, tiles: [0] }, variantSetId: null, terrainId: null })
  }

  const hideEmpty = useHideEmpty()
  const empty = useEmptyTiles(asset ?? null, hideEmpty)
  const { dragOver, dropProps } = useAssetDrop('text/cleo-tileset', assign)
  // Marker colours from the design tokens, read once per mount (not per tile, not at module scope).
  const markers = useMemo(() => ({ solid: token('--danger'), animated: token('--warning') }), [])

  if (!node || !layer) return null

  return (
    <div className={cn('flex flex-col min-h-0 rounded border border-control bg-surface-raised text-fg', dragOver && 'ring-1 ring-selected', className)}
      {...dropProps}>
      <div className='h-[26px] shrink-0 flex items-center gap-1 px-1.5 border-b border-border'>
        <Select className='flex-1 min-w-0' value={tilesetId ?? ''}
          onChange={(e) => { if (e.target.value) assign(e.target.value) }}
          title={`The tileset “${layer.cfg.name}” paints from: pick one, or drop one here from Assets`}>
          <option value=''>No tileset…</option>
          {tilesets.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
        </Select>
        {asset && (
          <Button size='sm' variant='ghost' title='Edit this tileset' onClick={() => enterTilesetEditor(asset.id)}>✎</Button>
        )}
        <ToolbarIconButton active={hideEmpty} title={hideEmpty ? 'Show the empty tiles' : 'Hide the empty tiles: those with no visible pixel'}
          onClick={() => setHideEmpty(!hideEmpty)}><HideEmptyIcon /></ToolbarIconButton>
        <Button size='sm' variant='ghost' onClick={() => setZoom(z => Math.max(0.5, z / 1.5))} title='Zoom out (or the wheel over the tiles)'>-</Button>
        <Button size='sm' variant='ghost' onClick={() => setZoom(z => Math.min(12, z * 1.5))} title='Zoom in (or the wheel over the tiles)'>+</Button>
      </div>

      {asset ? (
        <TileGrid
          className='flex-1 min-h-[120px] p-1.5'
          asset={asset}
          selection={brush.stamp.tiles}
          zoom={zoom}
          hidden={empty ?? undefined}
          onZoomChange={setZoom}
          onSelect={(indices, rect) => {
            // A pick is something to paint: from the eraser or the picker, back to the brush.
            const tool = brush.tool === 'eraser' || brush.tool === 'eyedropper' ? 'brush' : brush.tool
            setTilemapBrush({ stamp: { w: rect.w, h: rect.h, tiles: indices }, tool })
          }}
          markerOf={(index) => {
            const meta = asset.tiles[index]
            if (!meta) return null
            if (meta.solid) return markers.solid
            if (meta.animation && meta.animation.frames.length > 1) return markers.animated
            return null
          }}
        />
      ) : (
        <div className='flex-1 flex items-center justify-center p-3'>
          <Hint>“{layer.cfg.name}” has no tileset: pick one above, or drag one in from Assets.</Hint>
        </div>
      )}
    </div>
  )
}
