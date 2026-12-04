import { Hint, Select } from '@cleo/app-kit/ui'
import { FLOATING_TOOLBAR_CLASS, ToolIcons, ToolbarDivider, ToolbarIconButton, toolTitle } from '../../components/ToolGrid'
import { ORIENT_ACTIONS, TILEMAP_TOOLS } from './tilemapTools'
import { setTilemapBrush, useTilemapBrush } from './tilemapBrushStore'
import { useActiveTilemap } from './useActiveTilemap'
import { paintRefusal } from './layerState'

// The slim toolbar Tilemap mode floats over the viewport, as Landscape mode's does: the tools as icons, how the brush
// turns what it places, and the layer it paints into, with why it cannot when it cannot. Everything else is in the
// Tilemap Tools and Tilemap Layers panels; this bar only saves a trip there.

export default function TilemapToolbar() {
  const brush = useTilemapBrush()
  const { node, layer, selectLayer, revision } = useActiveTilemap()

  if (!node || !layer) {
    return (
      <div data-cleo-overlay className={`${FLOATING_TOOLBAR_CLASS} max-w-[18rem]`} onMouseDown={e => e.stopPropagation()}>
        <Hint>No tilemap in this scene. Add one from the Scene Elements' 2D category.</Hint>
      </div>
    )
  }

  const refusal = paintRefusal(layer, brush)
  // Topmost first, as the Layers panel lists them.
  const layers = [...node.tilemap.layers].reverse()
  return (
    <div data-cleo-overlay className={FLOATING_TOOLBAR_CLASS} onMouseDown={e => e.stopPropagation()}>
      <ToolIcons tools={TILEMAP_TOOLS} value={brush.tool} onChange={tool => setTilemapBrush({ tool })} />
      <ToolbarDivider />
      {ORIENT_ACTIONS.map(o => (
        <ToolbarIconButton key={o.id} active={brush.orient[o.id]} title={toolTitle(o)}
          onClick={() => setTilemapBrush({ orient: { ...brush.orient, [o.id]: !brush.orient[o.id] } })}><o.icon /></ToolbarIconButton>
      ))}
      <ToolbarDivider />
      <Select className='w-36' value={layer.cfg.id} key={revision} title='The layer the brush paints into'
        onChange={e => selectLayer(e.target.value)}>
        {layers.map(l => <option key={l.cfg.id} value={l.cfg.id}>{l.cfg.name}</option>)}
      </Select>
      {refusal && <span className='rounded border border-warning px-1.5 py-0.5 text-ui-xs text-warning' title={refusal}>{refusalChip(refusal)}</span>}
    </div>
  )
}

function refusalChip(why: string): string {
  if (why.includes('locked')) return 'Locked'
  if (why.includes('hidden')) return 'Hidden'
  return 'No tileset'
}
