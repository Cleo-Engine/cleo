import { useEffect, useState } from 'react'
import { setMorphs } from 'cleo'
import type { Node } from 'cleo'
import { useEventBus } from '../EventBusContext'
import Collapsable from '@cleo/app-kit/ui/Collapsable'
import { Button, Slider, TextInput, Hint, cn, ICON_CATEGORY_TEXT } from '@cleo/app-kit/ui'
import { CloseIcon, RestartIcon } from '@cleo/app-kit/ui/icons'
import { MorphsIcon } from '../nodeInspector/sectionIcons'
import { modelInstanceRootOf } from '../../utils/models'
import { filterMorphNames, morphModelsOf, morphNamesOf } from './morphRows'

// The node inspector's Morphs slot: this placement's own morph values (ModelNode.setMorph, saved with the scene),
// held over the asset's defaults and its animation, on every model of the placed character that has the morph.
// A row shows the weight drawn now; one this placement holds has a clear button. Renders away for a node with no
// morphs at or under its placed model.
export default function MorphsSlot(props: { node: Node }) {
  const eventEmitter = useEventBus()
  const [, setVersion] = useState(0)
  const [query, setQuery] = useState('')
  useEffect(() => {
    const bump = () => setVersion(v => v + 1)
    eventEmitter.on('SCENE_CHANGED', bump)
    return () => { eventEmitter.off('SCENE_CHANGED', bump) }
  }, [eventEmitter])

  const root = modelInstanceRootOf(props.node) ?? props.node
  // Only on the placed model's own node (its root, or the model itself): never on whatever sits around it.
  if (root !== props.node && !morphModelsOf(props.node).length) return null
  const models = morphModelsOf(root)
  const names = morphNamesOf(models)
  if (!names.length) return null
  const shown = filterMorphNames(names, query)
  const held = (name: string) => models.some(m => m.morphOverrides.has(name))
  const heldCount = names.filter(held).length

  const changed = () => {
    for (const m of models) eventEmitter.emit('SCENE_CHANGED', { kind: 'component', node: m })
    setVersion(v => v + 1)
  }
  const set = (name: string, weight: number | null) => { setMorphs(root, name, weight); changed() }
  const clearAll = () => { for (const m of models) m.clearMorph(); changed() }
  const valueOf = (name: string) => models.find(m => m.morphNames.includes(name))?.getMorph(name) ?? 0

  return (
    <Collapsable title='Morphs' icon={<MorphsIcon />} iconClassName={ICON_CATEGORY_TEXT.animation} persistKey='morphsSlot'
                 badge={heldCount || undefined}>
      <div className='p-2 space-y-1'>
        <div className='flex items-center gap-1'>
          {names.length > 8 ? <TextInput value={query} onChange={setQuery} placeholder='Search morphs' /> : <span className='flex-1' />}
          <Button size='icon' variant='ghost' title='Let go of every value this placement holds' disabled={!heldCount} onClick={clearAll}>
            <span className='block w-3.5 h-3.5'><RestartIcon /></span>
          </Button>
        </div>
        <div className='space-y-0.5 max-h-[360px] overflow-y-auto'>
          {shown.map(name => (
            <div key={name} className='flex items-center gap-1'>
              <Slider className={cn('flex-1', !held(name) && 'opacity-70')} label={name} doc={false} min={0} max={1} step={0.01} hardMax={2}
                      value={valueOf(name)} readout onChange={v => set(name, v)} onReset={() => set(name, null)} />
              <Button size='icon' variant='ghost' title='Let go: back to the asset and its animation' disabled={!held(name)} onClick={() => set(name, null)}>
                <span className='block w-3 h-3'><CloseIcon /></span>
              </Button>
            </div>
          ))}
          {!shown.length && <Hint>No morph matches.</Hint>}
        </div>
      </div>
    </Collapsable>
  )
}
