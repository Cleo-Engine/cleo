import { memo, useEffect, useRef, useState } from 'react'
import { setMorphs } from 'cleo'
import type { Node } from 'cleo'
import { useEventBus } from '../EventBusContext'
import Collapsable from '@cleo/app-kit/ui/Collapsable'
import { Button, TextInput, ICON_CATEGORY_TEXT } from '@cleo/app-kit/ui'
import { RestartIcon } from '@cleo/app-kit/ui/icons'
import { MorphsIcon } from '../nodeInspector/sectionIcons'
import { modelInstanceRootOf } from '../../utils/models'
import { filterMorphNames, morphModelsOf, morphNamesOf, morphOwners, morphRowsSignature } from './morphRows'
import MorphRowList from './MorphRowList'

// The node inspector's Morphs slot: this placement's own morph values (ModelNode.setMorph, saved with the scene),
// held over the asset's defaults and its animation, on every model of the placed character that has the morph.
// A row shows the weight drawn now; one this placement holds has a clear button. Renders away for a node with no
// morphs at or under its placed model.
// Memoized on its node: the inspector re-renders on every step of a gizmo drag, and the rows need not.
export default memo(function MorphsSlot(props: { node: Node }) {
  const eventEmitter = useEventBus()
  const [, setVersion] = useState(0)
  const [query, setQuery] = useState('')
  const root = modelInstanceRootOf(props.node) ?? props.node
  const models = morphModelsOf(root)
  // Only a change to what the rows show re-renders them: a gizmo drag emits a scene change every frame, and
  // re-rendering hundreds of sliders on each one made moving a character with a face take seconds.
  const seen = useRef({ root, signature: '' })
  seen.current = { root, signature: morphRowsSignature(models) }
  useEffect(() => {
    const onChange = () => {
      const now = morphRowsSignature(morphModelsOf(seen.current.root))
      if (now !== seen.current.signature) setVersion(v => v + 1)
    }
    eventEmitter.on('SCENE_CHANGED', onChange)
    return () => { eventEmitter.off('SCENE_CHANGED', onChange) }
  }, [eventEmitter])

  // Only on the placed model's own node (its root, or the model itself): never on whatever sits around it.
  if (root !== props.node && !morphModelsOf(props.node).length) return null
  const names = morphNamesOf(models)
  if (!names.length) return null
  const shown = filterMorphNames(names, query)
  const owners = morphOwners(models)
  const heldNames = new Set<string>()
  for (const m of models) for (const name of m.morphOverrides.keys()) heldNames.add(name)
  const heldCount = heldNames.size
  const held = (name: string) => heldNames.has(name)

  const changed = () => {
    for (const m of models) eventEmitter.emit('SCENE_CHANGED', { kind: 'component', node: m })
    setVersion(v => v + 1)
  }
  const set = (name: string, weight: number | null) => { setMorphs(root, name, weight); changed() }
  const clearAll = () => { for (const m of models) m.clearMorph(); changed() }
  const valueOf = (name: string) => owners.get(name)?.getMorph(name) ?? 0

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
        <MorphRowList className='max-h-[360px]' names={shown} resetKey={`${root.id}:${query}`} valueOf={valueOf} heldOf={held}
                      onSet={set} onReset={name => set(name, null)} />
      </div>
    </Collapsable>
  )
})
