import { FACE_DEFAULTS, type FaceDef } from 'cleo'
import { ComboSelect, Field, SegmentedControl, Slider } from '@cleo/app-kit/ui'
import type { FaceBoneChoices } from './faceBones'
import { patchFace } from './faceEdit'

const DOC = 'studio/faces#look::'
const BONES = [['head', 'Head bone'], ['eyeLeft', 'Left eye'], ['eyeRight', 'Right eye']] as const

// What a face's look turns (engine animation/faceController.ts): its head bone part of the way, and its eyes, by
// their bones or by the look controls' morphs; and how far each turns. The Face tab's Look section.
export default function FaceLookControls(props: {
  face: FaceDef
  bones: FaceBoneChoices
  onEdit: (next: FaceDef, label: string) => void
}) {
  const { face, bones, onEdit } = props
  const look = face.look ?? {}
  const limits = { ...FACE_DEFAULTS.limits, ...look.limits }
  const choices = bones.names.map(value => ({ value }))
  const eyeBones = !!(bones.eyeLeft || bones.eyeRight)
  const gaze = look.gaze ?? 'auto'
  const setLimit = (key: keyof typeof limits, v: number | undefined) =>
    onEdit(patchFace(face, 'look', { limits: { ...look.limits, [key]: v } }), 'Look limits')
  return (
    <div className='space-y-0.5'>
      {bones.names.length > 0 && BONES.map(([which, label]) => (
        <Field key={which} label={label} doc={DOC + label} as='div'>
          <ComboSelect value={bones[which] ?? ''} choices={choices} noun='bone' allowCustom={false}
                       title={look.bones?.[which] ? 'Picked by hand: (none) goes back to the bone its name gives' : 'Found by its name: pick another'}
                       onChange={v => onEdit(patchFace(face, 'look', { bones: { ...look.bones, [which]: v || undefined } }), `Face ${label.toLowerCase()}`)} />
        </Field>
      ))}
      <Field label='Gaze' doc={DOC + 'Gaze'} as='div'>
        <SegmentedControl size='sm' grow value={gaze} onChange={v => onEdit(patchFace(face, 'look', { gaze: v === 'auto' ? undefined : v }), 'Gaze')}
                          options={[
                            { value: 'auto', label: 'Auto', title: eyeBones ? 'The eye bones turn (the skeleton has some)' : 'The look controls move the eyes (no eye bones here)' },
                            { value: 'bones', label: 'Bones', title: 'The eye bones turn' },
                            { value: 'morphs', label: 'Morphs', title: "The look controls' morphs move the eyes" },
                          ]} />
      </Field>
      <Slider label='Follow' doc={DOC + 'Follow'} min={0} max={1} step={0.05} readout
              value={look.follow ?? FACE_DEFAULTS.follow}
              onChange={v => onEdit(patchFace(face, 'look', { follow: v }), 'Head follow')}
              onReset={() => onEdit(patchFace(face, 'look', { follow: undefined }), 'Head follow')} />
      <Slider label='Eyes side' doc={DOC + 'Eyes side'} min={0} max={60} step={1} readout value={limits.yaw}
              onChange={v => setLimit('yaw', v)} onReset={() => setLimit('yaw', undefined)} />
      <Slider label='Eyes up' doc={DOC + 'Eyes up'} min={0} max={45} step={1} readout value={limits.pitch}
              onChange={v => setLimit('pitch', v)} onReset={() => setLimit('pitch', undefined)} />
      <Slider label='Head side' doc={DOC + 'Head side'} min={0} max={90} step={1} readout value={limits.headYaw}
              onChange={v => setLimit('headYaw', v)} onReset={() => setLimit('headYaw', undefined)} />
      <Slider label='Head up' doc={DOC + 'Head up'} min={0} max={60} step={1} readout value={limits.headPitch}
              onChange={v => setLimit('headPitch', v)} onReset={() => setLimit('headPitch', undefined)} />
    </div>
  )
}
