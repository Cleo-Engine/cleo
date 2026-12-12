import { DEFAULT_HEAD_FOLLOW, type FaceProfile } from 'cleo'
import { ComboSelect, Field, SegmentedControl, Slider } from '@cleo/app-kit/ui'
import type { FaceBoneChoices } from './faceBones'
import { withFaceBone, withGaze, withHeadFollow } from './faceEdit'

const DOC = 'studio/models-and-materials#face::'
const BONES = [['head', 'Head bone'], ['eyeLeft', 'Left eye'], ['eyeRight', 'Right eye']] as const

// What a face's look turns (engine animation/faceController.ts): its head bone part of the way, and its eyes, by
// their bones or by the look slots' morphs. Shared by the Model tab's Face section and the Skeleton's default face.
// Renders away for a face on no skeleton.
export default function FaceLookControls(props: {
  profile: FaceProfile
  bones: FaceBoneChoices
  onEdit: (next: FaceProfile, label: string) => void
}) {
  const { profile, bones, onEdit } = props
  if (!bones.names.length) return null
  const choices = bones.names.map(value => ({ value }))
  const eyeBones = !!(bones.eyeLeft || bones.eyeRight)
  const gaze = profile.gaze ?? (eyeBones ? 'bones' : 'morphs')
  return (
    <div className='space-y-0.5'>
      <div className='text-ui-xs text-dim pt-1'>Look</div>
      {BONES.map(([which, label]) => (
        <Field key={which} label={label} doc={DOC + label} as='div'>
          <ComboSelect value={bones[which] ?? ''} choices={choices} noun='bone' allowCustom={false}
                       title={profile.bones?.[which] ? 'Picked by hand: (none) goes back to the bone its name gives' : 'Found by its name: pick another'}
                       onChange={v => onEdit(withFaceBone(profile, which, v || undefined), `Face ${label.toLowerCase()}`)} />
        </Field>
      ))}
      {eyeBones && (
        <Field label='Gaze' doc={DOC + 'Gaze'} as='div'>
          <SegmentedControl size='sm' grow value={gaze} onChange={v => onEdit(withGaze(profile, v), v === 'bones' ? 'Gaze by bones' : 'Gaze by morphs')}
                            options={[{ value: 'bones', label: 'Bones', title: 'The eye bones turn' }, { value: 'morphs', label: 'Morphs', title: "The look slots' morphs turn the eyes" }]} />
        </Field>
      )}
      {bones.head && (
        <Slider label='Follow' doc={DOC + 'Follow'} min={0} max={1} step={0.05} readout
                value={profile.headFollow ?? DEFAULT_HEAD_FOLLOW}
                onChange={v => onEdit(withHeadFollow(profile, v), 'Head follow')}
                onReset={() => onEdit(withHeadFollow(profile, undefined), 'Head follow')} />
      )}
    </div>
  )
}
