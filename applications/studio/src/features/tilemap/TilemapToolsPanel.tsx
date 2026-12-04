import React from 'react'
import { Hint, Select, DocScope, labelClass } from '@cleo/app-kit/ui'
import Collapsable from '@cleo/app-kit/ui/Collapsable'
import { ToolGrid, toolTitle } from '../../components/ToolGrid'
import { ToolbarIconButton } from '../../components/ToolGrid'
import { chordLabel, useKeyBindings } from '../keymap/studioKeymap'
import { ORIENT_ACTIONS, TILEMAP_TOOLS } from './tilemapTools'
import { setTilemapBrush, useTilemapBrush } from './tilemapBrushStore'
import { useActiveTilemap } from './useActiveTilemap'
import { useCleoEngine } from '../EngineContext'
import TilePalette from './TilePalette'

// Tilemap Tools, the Landscape Tools of a 2D scene: the map painted, the tool, how the brush turns what it places,
// what the tool needs (a variant set, a terrain), and the palette of the painted layer's tileset. Everything writes the
// brush store, which the viewport brush reads on every cell.

const row = 'flex items-center justify-between gap-2'

export default function TilemapToolsPanel() {
  const brush = useTilemapBrush()
  const { node, layer } = useActiveTilemap()
  const { tilesets } = useCleoEngine()
  useKeyBindings()

  if (!node) {
    return <div className='p-2 text-ui text-muted'>This scene has no tilemap. Add one from the Scene Elements' 2D category.</div>
  }
  const tileset = tilesets.find(t => t.id === layer?.cfg.tilesetId)

  return (
    <DocScope page='studio/tilemap-2d' section='tilemap-mode'>
      <div className='flex h-full min-h-0 flex-col gap-2 p-2 text-fg'>
        <ToolGrid tools={TILEMAP_TOOLS} value={brush.tool} onChange={tool => setTilemapBrush({ tool })} />

        <div className={row}>
          <span className={labelClass}>Turn</span>
          <span className='flex items-center gap-1'>
            {ORIENT_ACTIONS.map(o => (
              <ToolbarIconButton key={o.id} active={brush.orient[o.id]} title={toolTitle(o)}
                onClick={() => setTilemapBrush({ orient: { ...brush.orient, [o.id]: !brush.orient[o.id] } })}><o.icon /></ToolbarIconButton>
            ))}
          </span>
        </div>

        {brush.tool === 'randomize' && (
          <div className='space-y-1'>
            <Select value={brush.variantSetId ?? ''} title='The variant set Random paints from'
              onChange={e => setTilemapBrush({ variantSetId: e.target.value === '' ? null : Number(e.target.value) })}>
              <option value=''>Variant set…</option>
              {(tileset?.variantSets ?? []).map(v => <option key={v.id} value={v.id}>{v.name}</option>)}
            </Select>
            {(!tileset || tileset.variantSets.length === 0) && <Hint>This layer's tileset has no variant sets: make one in the tileset's tab.</Hint>}
          </div>
        )}
        {brush.tool === 'autotile' && (
          <div className='space-y-1'>
            <Select value={brush.terrainId ?? ''} title='The terrain Terrain paints'
              onChange={e => setTilemapBrush({ terrainId: e.target.value === '' ? null : Number(e.target.value) })}>
              <option value=''>Terrain…</option>
              {(tileset?.terrains ?? []).map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
            </Select>
            {(!tileset || tileset.terrains.length === 0) && <Hint>This layer's tileset has no terrains: make one in the tileset's tab.</Hint>}
          </div>
        )}

        <TilePalette className='flex-1 min-h-[180px]' />

        <Collapsable title='Shortcuts' persistKey='tilemap.shortcuts'>
          <div className='p-1 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-ui-sm'>
            {[
              [`${chordLabel('tileBrush') || '—'} … ${chordLabel('tileTerrain') || '—'}`, 'Pick a tool'],
              [ORIENT_ACTIONS.map(o => chordLabel(o.keyAction) || '—').join(' / '), 'Flip across / flip up and down / turn'],
              ['Shift + drag', 'Erase instead'],
              ['Right-drag, middle-drag', 'Pan the view'],
              ['Right-click', 'Pick the tile, choose its layer, fill, erase'],
              [chordLabel('toggleEditMode') || '—', 'Back to Scene mode'],
              ['Ctrl + Z', 'Undo a whole stroke'],
            ].map(([k, v]) => (
              <React.Fragment key={k}><span className='text-muted whitespace-nowrap'>{k}</span><span>{v}</span></React.Fragment>
            ))}
          </div>
        </Collapsable>
      </div>
    </DocScope>
  )
}
