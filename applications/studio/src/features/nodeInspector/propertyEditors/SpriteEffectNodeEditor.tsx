import { useState } from 'react'
import { SpriteEffectNode } from 'cleo'
import Collapsable from '@cleo/app-kit/ui/Collapsable'
import { Button, DocScope, Field, Hint, SectionTitle, Select, Slider, Toggle, ICON_CATEGORY_TEXT, cn, valueClass } from '@cleo/app-kit/ui'
import { SpriteEffectIcon } from '../sectionIcons'
import { useCleoEngine } from '../../EngineContext'
import { useAssetDrop } from '../../../utils/useAssetDrop'
import { SPRITE_EFFECT_DRAG_MIME } from '../../../utils/spriteEffects'
import { useInspectorLock } from '../inspectorLock'

// The Sprite Effect node inspector: which `.spritefx` this node plays (copied onto it, like a particle system's
// effect: a published application needs no library) and how THIS copy plays it. What the effect is (its look, its size,
// how it is lit) belongs to the asset, edited in its tab through the ✎.

export default function SpriteEffectNodeEditor(props: { node: SpriteEffectNode }) {
  const { spriteEffects, enterSpriteEffectEditor, linkSpriteEffectToNode, eventEmitter } = useCleoEngine()
  const lock = useInspectorLock()
  const [, force] = useState(0)
  const node = props.node
  const changed = () => { eventEmitter.emit('SCENE_CHANGED', { kind: 'component', node }); force(x => x + 1) }
  const linkedId = node.spriteEffectId
  const asset = linkedId ? spriteEffects.find(e => e.id === linkedId) : undefined
  const assign = (id: string | undefined) => {
    if (!id || !spriteEffects.some(e => e.id === id)) return
    linkSpriteEffectToNode(node, id)
    changed()
  }
  const { dragOver, dropProps } = useAssetDrop(SPRITE_EFFECT_DRAG_MIME, assign)
  const effect = node.effect

  return (
    <DocScope page='studio/sprite-effects' section='in-a-scene'>
      <Collapsable title='Sprite Effect' doc='studio/sprite-effects#in-a-scene' icon={<SpriteEffectIcon />}
        iconClassName={ICON_CATEGORY_TEXT.effects} persistKey='spriteEffectNodeEditor'>
        <fieldset disabled={lock.locked} title={lock.locked ? lock.reason : undefined} className='border-0 m-0 p-2 min-w-0 w-full flex flex-col gap-2'>
          <div className='w-full' {...dropProps}>
            <SectionTitle title='Effect' className='mb-1' />
            {asset ? (
              <div className={`flex items-center gap-2 p-2 bg-control border rounded ${dragOver ? 'border-selected' : 'border-border'}`}>
                <div className='flex-1 min-w-0'>
                  <div className={cn(valueClass, 'truncate')} title={asset.name}>{asset.name}</div>
                  <Hint>Sprite effect · {effect.lighting === 'sixWay' ? 'six-way lit' : effect.lighting === 'surface' ? 'surface lit' : effect.lighting === 'lit' ? 'lit' : 'unlit'}{effect.views ? ' · multi-view' : ''}{effect.stain ? ' · stain' : ''}</Hint>
                </div>
                <Button variant='ghost' size='icon' className='text-highlight' title='Edit this effect in its tab'
                  onClick={() => enterSpriteEffectEditor(asset.id)}>✎</Button>
                <Button variant='remove' size='icon' title='Unlink. The node keeps playing what it plays now; only the link goes.'
                  onClick={() => { linkSpriteEffectToNode(node, null); changed() }}>✕</Button>
              </div>
            ) : (
              <div className={`flex flex-col gap-2 p-2 border-2 border-dashed rounded ${dragOver ? 'border-selected bg-border/30' : 'border-border'}`}>
                {linkedId && <Hint className='text-warning'>This node’s effect is missing from the library. It still plays the copy it holds.</Hint>}
                <Select value='' onChange={e => assign(e.target.value)}>
                  <option value=''>{spriteEffects.length ? 'Use a sprite effect…' : 'No sprite effects in the project yet'}</option>
                  {spriteEffects.map(e => <option key={e.id} value={e.id}>{e.name}</option>)}
                </Select>
                <Hint>Or drag a sprite effect from the <b>Assets</b> tab here.</Hint>
              </div>
            )}
          </div>
          <div className='flex flex-wrap items-center gap-1'>
            <Button size='sm' variant='subtle' onClick={() => { node.restart(); force(x => x + 1) }} title='Play it again from its first frame'>⟲ Restart</Button>
            <Button size='sm' variant='subtle' onClick={() => { node.stop(true); force(x => x + 1) }} title='Stop and clear it'>■ Stop</Button>
          </div>
          <Field label='Autoplay'>
            <Toggle checked={node.playOnStart} onChange={v => { node.playOnStart = v; changed() }} />
          </Field>
          <Slider label='Speed' min={0} max={3} step={0.05} value={node.speed} onChange={v => { node.speed = v; changed() }} />
          {effect.stain && (
            <Field label='Lay stain'>
              <Toggle checked={node.stain} onChange={v => { node.stain = v; changed() }} />
            </Field>
          )}
          <Field label='Remove when done'>
            <Toggle checked={node.removeWhenDone} onChange={v => { node.removeWhenDone = v; changed() }} />
          </Field>
        </fieldset>
      </Collapsable>
    </DocScope>
  )
}
