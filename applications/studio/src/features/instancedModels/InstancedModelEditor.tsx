import { useEffect, useMemo, useState } from 'react'
import { Logger, type FoliageCollision, type InstancedModelNode, type TerrainFoliageRule } from 'cleo'
import Collapsable from '@cleo/app-kit/ui/Collapsable'
import {
  ButtonWithConfirm, Button, ComboSelect, Hint, NumberInput, PropertyRow, PropertyTable, Toggle, ACTIVE_TINT, JOINED_GROUP_CLASS,
  JOINED_DIVIDER_CLASS, ICON_CATEGORY_TEXT, cn,
} from '@cleo/app-kit/ui'
import { Glyph as S } from '../sceneInspector/iconBase'
import { InstancedModelIcon } from '../sceneInspector/nodeIcons'
import { useCleoEngine } from '../EngineContext'
import { useEventBus } from '../EventBusContext'
import { useEditorSessions } from '../EditorSessionsContext'
import { useHistory } from '../HistoryContext'
import { useAssetDrop } from '../../utils/useAssetDrop'
import { useModelThumb } from '../terrainMaterials/FoliageSlot'
import FoliageColliderModal from '../terrainMaterials/FoliageColliderModal'
import { setInstancedModelAsset } from './instancedModelOps'
import { instancingRefusal, prototypeDrawCount, prototypeWarnings } from './instancedPrototype'
import { breakOutInstances, instancedActionHost } from './instancedActions'
import {
  selectedInstancesOf, setInstanceSelection, setInstanceToolKind, setInstanceToolSettings, useInstanceTool, type InstanceToolKind,
} from './instanceStore'

// The Instanced Model inspector: the model every instance draws (picked, or dropped from the Assets panel), how many
// instances there are, the tools that place them (Place, Paint, Erase in the viewport: InstanceTool) and how they
// stand, the selected instances (Break out makes them placed copies again), and how the set is drawn and collides.

const PencilGlyph = () => (
  <svg viewBox='0 0 24 24' fill='none' stroke='currentColor' strokeWidth='1.8' strokeLinecap='round' strokeLinejoin='round' className='h-3.5 w-3.5'>
    <path d='M4 20h4L19 9l-4-4L4 16z' /><path d='M13.5 6.5l4 4' />
  </svg>
)
/** Place: an arrow down onto a box on the ground. */
const PlaceGlyph = () => (
  <S><path d='M12 2.5v7M9 7l3 3 3-3' /><path d='M12 12.5 18.5 15.8 12 19.1 5.5 15.8Z' fill='currentColor' fillOpacity='0.3' /><path d='M5.5 15.8v2.4L12 21.5l6.5-3.3v-2.4' /></S>
)
/** Paint: a brush with dots scattered from it. */
const PaintGlyph = () => (
  <S><path d='M14.5 3.5 20.5 9.5 12 18l-6-6Z' /><path d='M6 12c-2.4.6-3 2.6-3 5.5 2.9 0 4.9-.6 5.5-3' /><circle cx='18.5' cy='16.5' r='1' fill='currentColor' /><circle cx='15.5' cy='20' r='1' fill='currentColor' /></S>
)
/** Erase: an eraser over a line. */
const EraseGlyph = () => (
  <S><path d='M8.5 18.5 3.8 13.8a1.6 1.6 0 0 1 0-2.3l7.7-7.7a1.6 1.6 0 0 1 2.3 0l5.4 5.4a1.6 1.6 0 0 1 0 2.3L12 18.5Z' /><path d='M7.5 9.5l7 7' /><path d='M12 20.5h8.5' /></S>
)

const TOOLS: { kind: Exclude<InstanceToolKind, 'none'>; icon: () => JSX.Element; title: string }[] = [
  { kind: 'place', icon: PlaceGlyph, title: 'Place: click a surface in the view to put one instance there' },
  { kind: 'paint', icon: PaintGlyph, title: 'Paint: drag over surfaces to scatter instances (Shift erases)' },
  { kind: 'erase', icon: EraseGlyph, title: 'Erase: drag to take away the instances under the brush' },
]

const DEFAULT_COLLISION: FoliageCollision = { shape: 'box', width: 0.5, depth: 0.5, height: 1 }

export default function InstancedModelEditor({ node }: { node: InstancedModelNode }) {
  const { models, materials, animations, editorScene, eventEmitter: engineEmitter } = useCleoEngine()
  const eventEmitter = useEventBus()
  const { enterModelEditor } = useEditorSessions()
  const history = useHistory()
  const tool = useInstanceTool()
  const [, force] = useState(0)
  const [editingCollider, setEditingCollider] = useState(false)

  // The count, the selection and the prototype change from the viewport, without telling the card.
  const [count, setCount] = useState(node.instanceCount)
  useEffect(() => {
    const id = window.setInterval(() => setCount(node.instanceCount), 200)
    return () => window.clearInterval(id)
  }, [node])
  // A tool belongs to the node it was turned on for: selecting another puts it down.
  useEffect(() => () => setInstanceToolKind('none'), [node])

  /** A change to the node itself, announced with the node so it is one undo step. */
  const changed = () => { eventEmitter.emit('SCENE_CHANGED', { kind: 'component', node }); force(v => v + 1) }

  const choices = useMemo(() => models.filter(m => !m.lodSource).map(m => ({ value: m.id, label: m.name })), [models])
  const asset = models.find(m => m.id === node.modelId)
  const thumb = useModelThumb(asset)

  const pickModel = (id: string) => {
    const next = models.find(m => m.id === id)
    if (!next || next.id === node.modelId) return
    try {
      setInstancedModelAsset(node, next, { models, materials })
      engineEmitter.emit('TEXTURES_CHANGED')
      changed()
    } catch (err) {
      Logger.warn(err instanceof Error ? err.message : String(err), 'Studio')
    }
  }
  const { dragOver, dropProps } = useAssetDrop('text/cleo-model', pickModel, { dropEffect: 'link', stopPropagation: true })
  const refusal = asset ? instancingRefusal(asset) : null
  const warnings = useMemo(() => prototypeWarnings(node.prototype), [node.prototype])

  const selected = tool.selection.nodeId === node.id ? tool.selection.indices : []
  const s = tool.settings

  const breakOut = () => {
    const host = instancedActionHost(() => editorScene, engineEmitter, history, { models, materials, animations })
    const copies = breakOutInstances(host, node, [...selectedInstancesOf(node.id)])
    if (copies.length) eventEmitter.emit('SELECT_NODE', copies[copies.length - 1].id)
  }

  const clearAll = async () => {
    await history.transaction('Clear instances', async track => {
      await track(node)
      node.clearInstances()
      setInstanceSelection(null, [])
      eventEmitter.emit('SCENE_CHANGED')
    })
  }

  // The collider modal reads a foliage rule: the prototype is one, with the node's collision on it.
  const colliderRule = node.prototype ? ({ ...node.prototype, collision: node.collision ?? DEFAULT_COLLISION, minScale: 1, maxScale: 1 } as unknown as TerrainFoliageRule) : null
  const shapeLabel = node.collision ? `${node.collision.shape[0].toUpperCase()}${node.collision.shape.slice(1)}` : 'None'

  return (
    <Collapsable title='Instanced Model' doc='studio/node-inspector#instanced-model' icon={<InstancedModelIcon />}
      iconClassName={ICON_CATEGORY_TEXT.geometry} persistKey='instancedModel'>
      <div className='w-full p-2 flex flex-col gap-2'>
        {/* The model: a thumbnail, the pick list (or a drop from Assets), and the way into the model editor. */}
        <div className={cn('flex items-center gap-2 rounded', dragOver && 'ring-1 ring-highlight')} {...dropProps}>
          <span className='w-10 h-10 rounded bg-surface-raised border border-border overflow-hidden grid place-items-center shrink-0'>
            {thumb
              ? <img src={thumb} alt='' className='w-full h-full object-contain pointer-events-none' />
              : <span className={cn('inline-flex w-5 h-5', ICON_CATEGORY_TEXT.geometry)}><InstancedModelIcon /></span>}
          </span>
          <div className='min-w-0 flex-1'>
            <ComboSelect value={node.modelId ?? ''} choices={choices} noun='model' allowEmpty={false} allowCustom={false} onChange={pickModel}
              title='The model every instance draws (drop one from the Assets panel)' />
          </div>
          <button type='button' className='p-1 text-dim hover:text-fg disabled:opacity-40' disabled={!asset}
            title={asset ? `Open "${asset.name}" in the model editor` : 'Pick a model first'}
            onClick={() => { if (asset) enterModelEditor(asset.id) }}>
            <PencilGlyph />
          </button>
        </div>
        {!node.modelId && <Hint>Pick a model, or drop one here, then place instances with the tools below.</Hint>}
        {node.modelId && !asset && <Hint>Its model is gone from the library: the instances keep drawing what they had.</Hint>}
        {refusal && <Hint>{refusal}</Hint>}

        {/* The tools, and the instances there are. */}
        <div className='flex items-center gap-2'>
          <div className={JOINED_GROUP_CLASS}>
            {TOOLS.map((t, i) => {
              const on = tool.tool === t.kind
              const Icon = t.icon
              return (
                <button key={t.kind} type='button' disabled={!node.prototype}
                  className={cn(i > 0 && JOINED_DIVIDER_CLASS, 'px-2 py-1 text-dim hover:text-fg disabled:opacity-40', on && ACTIVE_TINT)}
                  aria-pressed={on} title={`${t.title}. Esc puts the tool down.`}
                  onClick={() => setInstanceToolKind(on ? 'none' : t.kind)}>
                  <span className='block h-4 w-4'><Icon /></span>
                </button>
              )
            })}
          </div>
          <span className='text-ui-sm text-dim tabular-nums flex-1' title='Instances, and the draws one cell of them costs at full detail'>
            {count} instance{count === 1 ? '' : 's'}{node.prototype ? ` · ${prototypeDrawCount(node.prototype)} draw${prototypeDrawCount(node.prototype) === 1 ? '' : 's'}` : ''}
          </span>
          {count > 0 && <ButtonWithConfirm variant='subtle' className='py-1 px-2 text-ui-sm'
            title='Remove every instance' onClick={() => void clearAll()}>Clear</ButtonWithConfirm>}
        </div>

        {tool.tool !== 'none' && (
          <PropertyTable>
            {tool.tool !== 'place' && <PropertyRow label='Radius'>
              <NumberInput className='flex-1' value={s.radius} min={0.25} max={100} step={0.25}
                onChange={v => setInstanceToolSettings({ radius: Math.min(100, Math.max(0.25, v)) })} />
            </PropertyRow>}
            {tool.tool === 'paint' && <>
              <PropertyRow label='Density'>
                <NumberInput className='flex-1' value={s.density} min={0.01} max={20} step={0.05}
                  onChange={v => setInstanceToolSettings({ density: Math.min(20, Math.max(0.01, v)) })} />
              </PropertyRow>
              <PropertyRow label='Spacing'>
                <NumberInput className='flex-1' value={s.spacing} min={0} max={50} step={0.1}
                  onChange={v => setInstanceToolSettings({ spacing: Math.min(50, Math.max(0, v)) })} />
              </PropertyRow>
            </>}
            {tool.tool !== 'erase' && <>
              <PropertyRow label='Size'>
                <div className='flex items-center gap-1 flex-1'>
                  <NumberInput className='flex-1' value={s.scaleMin} min={0.01} max={100} step={0.05}
                    onChange={v => setInstanceToolSettings({ scaleMin: Math.max(0.01, v) })} />
                  <span className='text-dim'>to</span>
                  <NumberInput className='flex-1' value={s.scaleMax} min={0.01} max={100} step={0.05}
                    onChange={v => setInstanceToolSettings({ scaleMax: Math.max(0.01, v) })} />
                </div>
              </PropertyRow>
              <PropertyRow label='Random turn'>
                <Toggle checked={s.randomYaw} onChange={v => setInstanceToolSettings({ randomYaw: v })} />
              </PropertyRow>
              <PropertyRow label='Align to surface' divider={false}>
                <Toggle checked={s.alignToSurface} onChange={v => setInstanceToolSettings({ alignToSurface: v })} />
              </PropertyRow>
            </>}
          </PropertyTable>
        )}

        {selected.length > 0 && (
          <div className='flex items-center gap-2'>
            <span className='text-ui-sm flex-1'>{selected.length} selected</span>
            <Button variant='subtle' className='py-1 px-2 text-ui-sm' disabled={!asset}
              title='Make the selected instances placed copies of the model, each a node of its own (for a script, children, a different material)'
              onClick={breakOut}>Break out</Button>
          </div>
        )}

        <PropertyTable>
          <PropertyRow label='Cast shadows'>
            <Toggle checked={node.castShadows} onChange={v => { node.castShadows = v; changed() }} />
          </PropertyRow>
          <PropertyRow label='Cull distance'>
            <NumberInput className='flex-1' value={node.cullDistance} min={0} step={5}
              title='Hide instances further than this from the camera, in metres; 0 draws them at any distance'
              onChange={v => { node.cullDistance = Math.max(0, v); changed() }} />
          </PropertyRow>
          <PropertyRow label='Collision' divider={false}>
            <div className='flex items-center gap-1 flex-1'>
              <span className='text-ui-sm flex-1 truncate'>{shapeLabel}</span>
              <Button variant='subtle' className='py-0.5 px-2 text-ui-sm' disabled={!colliderRule}
                title='Shape the one collider every instance stands in' onClick={() => setEditingCollider(true)}>Edit…</Button>
              {node.collision && <Button variant='subtle' className='py-0.5 px-2 text-ui-sm' title='No collider: instances are drawn only'
                onClick={() => { node.collision = null; changed() }}>Remove</Button>}
            </div>
          </PropertyRow>
        </PropertyTable>
        {warnings.map(w => <Hint key={w}>{w}</Hint>)}
      </div>
      {editingCollider && colliderRule && (
        <FoliageColliderModal rule={colliderRule}
          onApply={col => { node.collision = col; changed(); setEditingCollider(false) }}
          onClose={() => setEditingCollider(false)} />
      )}
    </Collapsable>
  )
}
