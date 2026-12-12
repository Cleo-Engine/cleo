import { Button, ComboSelect, Field, SectionTitle } from '@cleo/app-kit/ui'
import { ExternalLinkIcon } from '@cleo/app-kit/ui/icons'
import { useCleoEngine } from '../EngineContext'
import { useRig } from '../rig/RigContext'
import { rigFaceOf } from './faceAssets'

// The Skeleton part's Face: the face the models on this skeleton follow when they name none of their own (NPC heads
// on one skeleton can each name theirs). Saved with the skeleton.
export default function RigFaceField() {
  const { faces, enterFaceEditor } = useCleoEngine()
  const { asset, patch } = useRig()
  if (!asset) return null
  const current = rigFaceOf(asset)
  const choices = [{ value: '', label: 'None' }, ...faces.map(f => ({ value: f.id, label: f.name }))]
  const openable = !!current && faces.some(f => f.id === current)
  return (
    <div>
      <SectionTitle title='Face' className='mb-1' />
      <Field label='Default face' doc='studio/faces#models-and-skeletons::Default face' as='div'>
        <div className='flex items-center gap-1 min-w-0'>
          <ComboSelect className='flex-1 min-w-0' value={current ?? ''} choices={choices} noun='face' allowEmpty={false} allowCustom={false}
                       title='The face the models on this skeleton follow when they name none'
                       onChange={v => { const { face: _old, ...rest } = asset; patch(v ? { ...rest, face: v } : rest) }} />
          <Button size='icon' variant='ghost' disabled={!openable} title='Open the face' onClick={() => current && openable && enterFaceEditor(current)}>
            <span className='block w-3.5 h-3.5'><ExternalLinkIcon /></span>
          </Button>
        </div>
      </Field>
    </div>
  )
}
