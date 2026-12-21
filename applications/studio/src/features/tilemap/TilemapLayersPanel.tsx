import { Button, DocScope, Hint, LockIcon, NameInput, NumberInput, PropertyRow, PropertyTable, Select, SoloIcon, StackCard,
  StackList, Toggle, cn } from '@cleo/app-kit/ui'
import { clamp } from '@cleo/app-kit/utils/math'
import type { ReactNode } from 'react'
import type { Tilemap, TilemapLayer } from 'cleo'
import { HiddenIcon, VisibleIcon } from '../sceneInspector/nodeIcons'
import { useActiveTilemap } from './useActiveTilemap'
import { setLayerHidden, setTargetLayer, setTilemapBrush, useTilemapBrush } from './tilemapBrushStore'
import { layersTopFirst, reorderLayers } from './layerState'
import { useTilemapEdit } from './useTilemapEdit'

// Tilemap Layers, the Landscape Layers of a 2D scene: the painted map's layer stack, listed the way it draws (top
// first) and reordered by dragging; the layer painted is the highlighted one. Each row hides its layer in Studio's view,
// solos it, or locks it against the brush; the painted layer's settings open under it. Every change to the map is one
// undo step that finds its layers by id (tilemapHistory); hiding, solo and dimming are the view's and are not.

export default function TilemapLayersPanel() {
  const { node, tilemaps, select, layer: active, selectLayer, revision } = useActiveTilemap()
  const brush = useTilemapBrush()
  const { layerEdit } = useTilemapEdit()

  if (!node) return <div className='p-2 text-ui text-muted'>This scene has no tilemap. Add one from the Scene Elements' 2D category.</div>

  const map = node.tilemap
  const list = layersTopFirst(map)
  /** One undo step on the layer `id` of this map. */
  const edit = (label: string, id: string, fn: (layer: TilemapLayer, map: Tilemap) => void, coalesceKey?: string) =>
    layerEdit(node.id, label, m => {
      const layer = m.layerById(id)
      if (!layer) return false
      fn(layer, m)
      return true
    }, { coalesceKey })

  const addLayer = () => {
    // Above the painted layer, in the band just over it, drawing with the same tileset.
    const created = layerEdit(node.id, 'Add layer', m => {
      const below = m.layerById(active?.cfg.id)
      const order = below ? below.cfg.order + 1 : m.layers.length
      for (const l of m.layers) if (l.cfg.order >= order) l.cfg.order++
      const layer = m.addLayer({ order, tilesetId: below?.cfg.tilesetId ?? null })
      const at = below ? m.layers.indexOf(below) + 1 : m.layers.length - 1
      m.moveLayer(m.layers.length - 1, at)
      return layer.cfg.id
    }, { cells: true })
    if (created) setTargetLayer(node.id, created)
  }

  const removeLayer = (id: string) => {
    layerEdit(node.id, 'Remove layer', m => {
      const i = m.layerIndexById(id)
      if (i < 0 || m.layers.length <= 1) return false
      m.removeLayer(i)
      return true
    }, { cells: true })
  }

  return (
    <DocScope page='studio/tilemap-2d' section='layers'>
      <div className='flex flex-col gap-2 p-2 text-fg' key={revision}>
        {tilemaps.length > 1 && (
          <Select value={node.id} onChange={e => select(e.target.value)} title='Which tilemap Tilemap mode paints (it is selected too)'>
            {tilemaps.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
          </Select>
        )}

        <StackList
          items={list}
          keyOf={l => l.cfg.id}
          onReorder={(from, to) => layerEdit(node.id, 'Reorder layers', m => reorderLayers(m, from, to))}
          footer={
            <Button size='sm' variant='ghost' className='self-start' onClick={addLayer} title='Add a layer over the one being painted'>
              + Layer
            </Button>
          }
          render={l => {
            const id = l.cfg.id
            const painted = l === active
            const hidden = brush.soloLayerId ? brush.soloLayerId !== id : brush.hiddenLayerIds.includes(id)
            const solo = brush.soloLayerId === id
            return (
              <div onClick={() => { if (!painted) selectLayer(id) }} className={cn(!painted && 'cursor-pointer')}>
                <StackCard
                  selected={painted}
                  title={<span className={cn(hidden && 'text-dim', !l.cfg.visible && 'line-through')}>{l.cfg.name}</span>}
                  onRemove={map.layers.length > 1 ? () => removeLayer(id) : undefined}
                  removeTitle='Remove this layer and its tiles'
                  actions={<>
                    <span className='text-ui-xs text-muted tabular-nums' title='Tiles painted on this layer'>{l.tileCount}</span>
                    <RowIcon active={!hidden} disabled={!!brush.soloLayerId}
                      title={brush.soloLayerId ? 'Another layer is soloed: end solo to show or hide layers'
                        : hidden ? 'Hidden in Studio: show it (the application draws it either way)' : 'Hide it in Studio (the application still draws it)'}
                      onClick={() => setLayerHidden(id, !hidden)}>{hidden ? <HiddenIcon /> : <VisibleIcon />}</RowIcon>
                    <RowIcon active={solo} title={solo ? 'End solo' : 'Solo: show only this layer in Studio'}
                      onClick={() => setTilemapBrush({ soloLayerId: solo ? null : id })}><SoloIcon /></RowIcon>
                    <RowIcon active={!!l.cfg.locked} title={l.cfg.locked ? 'Locked: the brush leaves it alone. Unlock it' : 'Lock it against the brush'}
                      onClick={() => edit(l.cfg.locked ? 'Unlock layer' : 'Lock layer', id, layer => {
                        if (layer.cfg.locked) delete layer.cfg.locked; else layer.cfg.locked = true
                      })}><LockIcon /></RowIcon>
                  </>}
                >
                  {painted ? <LayerSettings layer={l} map={map} edit={edit} /> : undefined}
                </StackCard>
              </div>
            )
          }}
        />

        <div className='flex items-center justify-between gap-2'>
          <span className='text-ui-sm' title='Draw the layers not being painted faded, in Tilemap mode only'>Dim other layers</span>
          <Toggle checked={brush.dimOthers} onChange={dimOthers => setTilemapBrush({ dimOthers })} />
        </div>
      </div>
    </DocScope>
  )
}

/** An icon switch on a layer's row; the click is the row's own, not a pick of the layer. */
function RowIcon({ active, title, onClick, disabled, children }: {
  active: boolean; title: string; onClick: () => void; disabled?: boolean; children: ReactNode
}) {
  return (
    <button type='button' aria-pressed={active} title={title} disabled={disabled}
      onClick={e => { e.stopPropagation(); onClick() }}
      className={cn('h-5 w-5 rounded p-0.5', active ? 'text-highlight' : 'text-dim hover:text-fg', disabled && 'opacity-40 pointer-events-none')}>
      {children}
    </button>
  )
}

type Edit = (label: string, id: string, fn: (layer: TilemapLayer, map: Tilemap) => void, coalesceKey?: string) => unknown

/** The painted layer's settings, under its row. */
function LayerSettings({ layer, map, edit }: { layer: TilemapLayer; map: Tilemap; edit: Edit }) {
  const id = layer.cfg.id
  const entity = map.layers[map.entityLayer] === layer
  return (
    <PropertyTable columns={['45%', '55%']}>
      <PropertyRow label='Name'>
        <NameInput value={layer.cfg.name} onCommit={name => edit('Rename layer', id, l => { l.cfg.name = name })} />
      </PropertyRow>
      <PropertyRow label='Visible in application'>
        <Toggle checked={layer.cfg.visible} onChange={v => edit(v ? 'Show layer' : 'Hide layer', id, l => { l.cfg.visible = v })} />
      </PropertyRow>
      <PropertyRow label='Opacity'>
        <NumberInput value={layer.cfg.opacity} step={0.05} min={0} max={1}
          onChange={v => edit('Layer opacity', id, l => { l.cfg.opacity = clamp(v, 0, 1); l.markAllMeshesDirty() }, `opacity:${id}`)} />
      </PropertyRow>
      <PropertyRow label='Draw band'>
        <NumberInput value={layer.cfg.order} step={1}
          onChange={v => edit('Layer draw band', id, l => { l.cfg.order = Math.round(v) }, `order:${id}`)} />
      </PropertyRow>
      <PropertyRow label='Z offset'>
        <NumberInput value={layer.cfg.zOffset} step={0.01}
          onChange={v => edit('Layer Z offset', id, l => { l.cfg.zOffset = v }, `z:${id}`)} />
      </PropertyRow>
      <PropertyRow label='Parallax'>
        <span className='flex gap-1'>
          <NumberInput value={layer.cfg.parallax[0]} step={0.05}
            onChange={v => edit('Layer parallax', id, (l, m) => { l.cfg.parallax = [v, l.cfg.parallax[1]]; m.layersChanged() }, `parallax:${id}`)} />
          <NumberInput value={layer.cfg.parallax[1]} step={0.05}
            onChange={v => edit('Layer parallax', id, (l, m) => { l.cfg.parallax = [l.cfg.parallax[0], v]; m.layersChanged() }, `parallax:${id}`)} />
        </span>
      </PropertyRow>
      <PropertyRow label='Y-sorted'>
        <Toggle checked={layer.cfg.ySorted} onChange={v => edit('Layer Y-sorting', id, l => { l.cfg.ySorted = v; l.markAllMeshesDirty() })} />
      </PropertyRow>
      <PropertyRow label='Lit'>
        <Toggle checked={layer.cfg.lit === true}
          onChange={v => edit(v ? 'Light layer' : 'Unlight layer', id, l => { if (v) l.cfg.lit = true; else delete l.cfg.lit })} />
      </PropertyRow>
      <PropertyRow label='Collision layer'>
        <Toggle checked={layer.cfg.collision} onChange={v => edit('Collision layer', id, (l, m) => { l.cfg.collision = v; m.layersChanged() })} />
      </PropertyRow>
      <PropertyRow label='Entity layer' divider={false}>
        <Toggle checked={entity} disabled={entity}
          onChange={v => { if (v) edit('Entity layer', id, (l, m) => { m.entityLayer = m.layers.indexOf(l) }) }} />
      </PropertyRow>
      {layer.cfg.collision && (layer.cfg.parallax[0] !== 1 || layer.cfg.parallax[1] !== 1) && (
        <tr><td colSpan={2}><Hint>A parallaxed layer is drawn at an offset that follows the camera, so it collides with
          nothing: its art and its collision could never line up.</Hint></td></tr>
      )}
    </PropertyTable>
  )
}
