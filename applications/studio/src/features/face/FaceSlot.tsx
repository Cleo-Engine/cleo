import { memo, useEffect, useRef, useState } from 'react'
import type { Node } from 'cleo'
import { useEventBus } from '../EventBusContext'
import Collapsable from '@cleo/app-kit/ui/Collapsable'
import { Button, TextInput, ICON_CATEGORY_TEXT } from '@cleo/app-kit/ui'
import { RestartIcon } from '@cleo/app-kit/ui/icons'
import { FaceIcon } from '../nodeInspector/sectionIcons'
import MorphRowList from '../morphs/MorphRowList'
import { filterMorphNames } from '../morphs/morphRows'
import { boundSlotsInOrder } from './faceEdit'

// The node inspector's Face slot: what this placement holds its face's slots at (FaceController.hold, saved with the
// scene as the node's `faceHeld`), under what scripts set and the living face adds. Shown on the node that carries
// the face (a placed model's root), never around it. The face itself (its slots, look and life) is the model's:
// the Model tab's Face section.
// Memoized on its node: the inspector re-renders on every step of a gizmo drag, and the rows need not.
export default memo(function FaceSlot(props: { node: Node }) {
  const eventEmitter = useEventBus()
  const [, setVersion] = useState(0)
  const [query, setQuery] = useState('')
  const signatureOf = (n: Node) => {
    const face = n.faceProfile ? n.face : null
    if (!face) return ''
    return `${Object.keys(face.profile.slots).join(',')}|${[...face.held].map(([s, w]) => `${s}=${w}`).join(',')}`
  }
  const seen = useRef({ node: props.node, signature: '' })
  seen.current = { node: props.node, signature: signatureOf(props.node) }
  useEffect(() => {
    const onChange = () => {
      if (signatureOf(seen.current.node) !== seen.current.signature) setVersion(v => v + 1)
    }
    eventEmitter.on('SCENE_CHANGED', onChange)
    return () => { eventEmitter.off('SCENE_CHANGED', onChange) }
  }, [eventEmitter])

  const face = props.node.faceProfile ? props.node.face : null
  if (!face) return null
  const slots = boundSlotsInOrder(face.profile)
  if (!slots.length) return null
  const shown = filterMorphNames(slots, query)
  const changed = () => {
    eventEmitter.emit('SCENE_CHANGED', { kind: 'component', node: props.node })
    setVersion(v => v + 1)
  }
  const hold = (slot: string, weight: number | null) => { face.hold(slot, weight); changed() }
  const letGoAll = () => { for (const slot of [...face.held.keys()]) face.hold(slot, null); changed() }

  return (
    <Collapsable title='Face' icon={<FaceIcon />} iconClassName={ICON_CATEGORY_TEXT.animation} persistKey='faceSlot'
                 badge={face.held.size || undefined}>
      <div className='p-2 space-y-1'>
        <div className='flex items-center gap-1'>
          {slots.length > 8 ? <TextInput value={query} onChange={setQuery} placeholder='Search slots' /> : <span className='flex-1' />}
          <Button size='icon' variant='ghost' title='Let go of every slot this placement holds' disabled={!face.held.size} onClick={letGoAll}>
            <span className='block w-3.5 h-3.5'><RestartIcon /></span>
          </Button>
        </div>
        <MorphRowList className='max-h-[360px]' names={shown} resetKey={`${props.node.id}:${query}`}
                      valueOf={slot => face.held.get(slot) ?? 0} heldOf={slot => face.held.has(slot)}
                      onSet={hold} onReset={slot => hold(slot, null)} />
      </div>
    </Collapsable>
  )
})
