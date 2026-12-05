import { Hint, Select, DocScope, labelClass } from '@cleo/app-kit/ui'
import { ToolGrid } from '../../components/ToolGrid'
import { useKeyBindings } from '../keymap/studioKeymap'
import { TILEMAP_TOOLS } from './tilemapTools'
import { setTilemapBrush, useTilemapBrush } from './tilemapBrushStore'
import { useActiveTilemap } from './useActiveTilemap'
import { useCleoEngine } from '../EngineContext'
import TilePalette from './TilePalette'
import TurnControls from './TurnControls'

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
          <TurnControls />
        </div>

        {brush.tool === 'randomize' && (
          <div className='space-y-1'>
            <Select value={brush.variantSetId ?? ''} title='The variant set Random paints from'
              onChange={e => setTilemapBrush({ variantSetId: e.target.value === '' ? null : Number(e.target.value) })}>
              <option value=''>The tiles picked in the palette</option>
              {(tileset?.variantSets ?? []).map(v => <option key={v.id} value={v.id}>{v.name}</option>)}
            </Select>
            {brush.variantSetId === null && <Hint>Pick several tiles in the palette (drag across them): Random paints one of them in each cell.</Hint>}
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

      </div>
    </DocScope>
  )
}
