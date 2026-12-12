import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { autoFaceProfile, FACE_SLOT_GROUPS, type FaceProfile } from 'cleo'
import type { Node } from 'cleo'
import { useCleoEngine } from '../EngineContext'
import { useHistory } from '../HistoryContext'
import Collapsable from '@cleo/app-kit/ui/Collapsable'
import { Button, ComboSelect, Hint, NumberInput, Slider, Toggle, cn } from '@cleo/app-kit/ui'
import { BoneIcon, ChevronRightIcon, CloseIcon, LinkIcon, RestartIcon } from '@cleo/app-kit/ui/icons'
import { morphModelsOf, morphNamesOf } from '../morphs/morphRows'
import { parseFaceProfileOrNull, withBinding, withLife, withoutSlot } from './faceEdit'
import { faceBoneChoices, skeletonsUnder } from './faceBones'
import FaceLookControls from './FaceLookControls'

const GROUP_LABEL: Record<string, string> = { expressions: 'Expressions', visemes: 'Visemes', eyes: 'Blinks and looks', channels: 'Facial channels' }

// The Model tab's Face section: the model's face profile (engine animation/faceProfile.ts), stored on its root and so
// on every placement. Slots (expressions, visemes, blinks, looks, the standard facial channels) are bound to the
// model's morphs, each previewed with a slider; blinking and eye movement switch on or off for the game; a look
// turns the head and eye bones its skeleton names (FaceLookControls). Shown for a model with morphs, or with a
// skeleton that has a head or eye bones.
export default function FaceSection(props: { rigId?: string }) {
  const { modelSession, editorScene, eventEmitter, rigs, updateRig } = useCleoEngine()
  const { push } = useHistory()
  const rootId = modelSession?.levelIds[0]
  const root: Node | null = (rootId ? editorScene?.getNodeById(rootId) : null) ?? null
  const [, setVersion] = useState(0)
  const seen = useRef<{ root: Node | null; profile: FaceProfile | null }>({ root: null, profile: null })
  seen.current = { root, profile: root?.faceProfile ?? null }
  useEffect(() => {
    const onChange = () => {
      const r = seen.current.root
      if ((r?.faceProfile ?? null) !== seen.current.profile) setVersion(v => v + 1)
    }
    eventEmitter.on('SCENE_CHANGED', onChange)
    return () => { eventEmitter.off('SCENE_CHANGED', onChange) }
  }, [eventEmitter])
  // Leaving the model ends its previews.
  useEffect(() => () => { root?.face?.clear(undefined, 0) }, [rootId])

  const [open, setOpen] = useState<string | null>(null)
  const [preview, setPreview] = useState<Record<string, number>>({})
  const models = morphModelsOf(root)
  const morphNames = useMemo(() => morphNamesOf(models), [models.map(m => m.id).join(',')])
  const morphChoices = useMemo(() => morphNames.map(n => ({ value: n })), [morphNames])
  const rig = rigs.find(r => r.id === props.rigId)
  const rigFace = parseFaceProfileOrNull(rig?.face)

  if (!root) return null
  const profile = root.faceProfile
  const bones = faceBoneChoices(skeletonsUnder(root), profile?.bones)
  if (!morphNames.length && !bones.head && !bones.eyeLeft && !bones.eyeRight) return null

  const apply = (next: FaceProfile | null, label: string) => {
    const before = root.faceProfile
    const set = (p: FaceProfile | null) => {
      root.faceProfile = p
      eventEmitter.emit('SCENE_CHANGED', { kind: 'component', node: root })
      setVersion(v => v + 1)
    }
    set(next)
    push({ label, undo: () => set(before), redo: () => set(next) })
  }
  const fromNames = autoFaceProfile(morphNames)

  if (!profile) {
    return (
      <Collapsable title='Face'>
        <div className='p-2 space-y-1.5'>
          <Hint>No face yet: nothing blinks or answers a script's face calls.</Hint>
          <div className='flex flex-wrap gap-1'>
            <Button size='sm' disabled={!fromNames} title={fromNames ? 'Bind the slots the morph names give' : 'No morph name is a face slot: start an empty face and bind them by hand'}
                    onClick={() => fromNames && apply(fromNames, 'Face from morph names')}>From morph names</Button>
            {rigFace && <Button size='sm' title="Start from the skeleton's default face" onClick={() => apply(rigFace, "Skeleton's face")}>Skeleton's face</Button>}
            <Button size='sm' variant='ghost' title='A face with no slots bound yet' onClick={() => apply({ version: 1, slots: {} }, 'Empty face')}>Empty</Button>
          </div>
        </div>
      </Collapsable>
    )
  }

  const bound = new Set(Object.keys(profile.slots))
  const unbound = FACE_SLOT_GROUPS.flatMap(g => g.slots.filter(s => !bound.has(s)).map(s => ({ value: s, group: GROUP_LABEL[g.group] })))
  const setPreviewSlot = (slot: string, weight: number) => {
    root.face?.set(slot, weight, 0)
    setPreview(p => ({ ...p, [slot]: weight }))
  }

  return (
    <Collapsable title='Face' badge={bound.size}>
      <div className='p-2 space-y-1.5'>
        <div className='flex items-center gap-1'>
          <Toggle label='Blink' doc='studio/models-and-materials#face::Blink' checked={profile.life?.blink !== false}
                  onChange={v => apply(withLife(profile, 'blink', v), v ? 'Blinking on' : 'Blinking off')} />
          <Toggle label='Eye movement' doc='studio/models-and-materials#face::Eye movement' checked={profile.life?.eyes !== false}
                  onChange={v => apply(withLife(profile, 'eyes', v), v ? 'Eye movement on' : 'Eye movement off')} />
          <span className='flex-1' />
          <Button size='icon' variant='ghost' title='Bind the slots again from the morph names' disabled={!fromNames}
                  onClick={() => { if (fromNames) { const { slots: _slots, version: _version, ...kept } = profile; apply({ ...fromNames, ...kept }, 'Face from morph names') } }}>
            <span className='block w-3.5 h-3.5'><RestartIcon /></span>
          </Button>
          {rig && (
            <Button size='icon' variant='ghost' title="Make this the skeleton's default face, for the models on it that have none"
                    onClick={() => updateRig(rig.id, { ...rig, face: JSON.parse(JSON.stringify(profile)) })}>
              <span className='block w-3.5 h-3.5'><BoneIcon /></span>
            </Button>
          )}
          {rigFace && (
            <Button size='icon' variant='ghost' title="Replace this face with the skeleton's default" onClick={() => apply(rigFace, "Skeleton's face")}>
              <span className='block w-3.5 h-3.5'><LinkIcon /></span>
            </Button>
          )}
          <Button size='icon' variant='ghost' title='Remove the face' onClick={() => apply(null, 'Remove face')}>
            <span className='block w-3.5 h-3.5'><CloseIcon /></span>
          </Button>
        </div>
        <FaceLookControls profile={profile} bones={bones} onEdit={apply} />
        {FACE_SLOT_GROUPS.map(g => {
          const slots = g.slots.filter(s => bound.has(s))
          if (!slots.length) return null
          return (
            <div key={g.group} className='space-y-0.5'>
              <div className='text-ui-xs text-dim pt-1'>{GROUP_LABEL[g.group]}</div>
              {slots.map(slot => (
                <FaceSlotRow key={slot} slot={slot} profile={profile} open={open === slot} weight={preview[slot] ?? 0}
                             morphChoices={morphChoices} onToggle={() => setOpen(o => (o === slot ? null : slot))}
                             onPreview={setPreviewSlot} onEdit={apply} />
              ))}
            </div>
          )
        })}
        {!bound.size && morphNames.length > 0 && <Hint>No slot bound yet.</Hint>}
        {morphNames.length > 0 && <ComboSelect value='' choices={unbound} noun='slot' allowEmpty={false} allowCustom={false} title='Bind another slot'
                     onChange={slot => { if (slot) { apply(withBinding(profile, slot, []), `Bind ${slot}`); setOpen(slot) } }} />}
      </div>
    </Collapsable>
  )
}

interface RowProps {
  slot: string
  profile: FaceProfile
  open: boolean
  weight: number
  morphChoices: readonly { value: string }[]
  onToggle: () => void
  onPreview: (slot: string, weight: number) => void
  onEdit: (next: FaceProfile | null, label: string) => void
}

/** One bound slot: its preview slider, and (open) the morphs it moves, each at its weight. */
const FaceSlotRow = memo(function FaceSlotRow({ slot, profile, open, weight, morphChoices, onToggle, onPreview, onEdit }: RowProps) {
  const morphs = profile.slots[slot]?.morphs ?? []
  const edit = useCallback((next: [string, number][], label: string) => onEdit(withBinding(profile, slot, next), label), [profile, slot, onEdit])
  return (
    <div>
      <div className='flex items-center gap-1'>
        <Button size='icon' variant='ghost' title={open ? 'Hide its morphs' : 'Show the morphs it moves'} onClick={onToggle}>
          <span className={cn('block w-3 h-3 transition-transform', open && 'rotate-90')}><ChevronRightIcon /></span>
        </Button>
        <Slider className='flex-1' label={slot} doc={false} min={0} max={1} step={0.01} value={weight} readout
                onChange={v => onPreview(slot, v)} onReset={() => onPreview(slot, 0)} />
      </div>
      {open && (
        <div className='pl-6 space-y-0.5'>
          {morphs.map(([morph, w], i) => (
            <div key={i} className='flex items-center gap-1'>
              <ComboSelect className='flex-1 min-w-0' value={morph} choices={morphChoices} noun='morph' allowEmpty={false}
                           onChange={m => edit(morphs.map((x, k) => (k === i ? [m, x[1]] : x)), `Bind ${slot}`)} />
              <NumberInput className='w-[56px]' step={0.05} value={w}
                           onChange={v => edit(morphs.map((x, k) => (k === i ? [x[0], v] : x)), `Bind ${slot}`)} />
              <Button size='icon' variant='ghost' title='Take this morph out of the slot' onClick={() => edit(morphs.filter((_, k) => k !== i), `Bind ${slot}`)}>
                <span className='block w-3 h-3'><CloseIcon /></span>
              </Button>
            </div>
          ))}
          <div className='flex items-center gap-1'>
            <ComboSelect className='flex-1 min-w-0' value='' choices={morphChoices} noun='morph' allowEmpty={false} title='Add a morph to the slot'
                         onChange={m => m && edit([...morphs, [m, 1]], `Bind ${slot}`)} />
            <Button size='icon' variant='ghost' title='Unbind the slot' onClick={() => onEdit(withoutSlot(profile, slot), `Unbind ${slot}`)}>
              <span className='block w-3 h-3'><CloseIcon /></span>
            </Button>
          </div>
        </div>
      )}
    </div>
  )
})
