import { memo, useMemo, useState } from 'react'
import { DEFAULT_WRINKLE_REGIONS, FACE_CONTROL_GROUPS, FACE_DEFAULTS, FACE_REGIONS, STANDARD_FACE_ID, faceControlInfo, isControlName } from 'cleo'
import type { FaceControlDef, FaceController, FaceOverride, FaceRegion, FaceWrinklesDef } from 'cleo'
import Collapsable from '@cleo/app-kit/ui/Collapsable'
import { Button, ComboSelect, CurveInput, DocScope, Field, Hint, NumberInput, RangeInput, SegmentedControl, Select, Slider, TextInput, Toggle, cn } from '@cleo/app-kit/ui'
import { CloseIcon, RestartIcon, StopIcon, TargetIcon } from '@cleo/app-kit/ui/icons'
import { useCleoEngine } from '../EngineContext'
import { useAssetLibrary } from '../AssetLibraryContext'
import type { FaceAsset } from '../../utils/faces'
import type { FaceBoneChoices } from './faceBones'
import { boundControlsInOrder, mirrorControl, patchControl, patchFace, withControl, withCustom } from './faceEdit'
import FaceLookControls from './FaceLookControls'
import { faceClipAsset, facePosesAssetOf, freePoseName, poseControlsOf, withFacePose } from './facePoses'
import { facePoses, resolvePoseControls } from '../../utils/poseAssets'
import { uniqueName } from '../../utils/spriteClipEdits'
import { Logger } from 'cleo'

const DOC = 'studio/faces#'
const GROUP_LABEL: Record<string, string> = { expressions: 'Expressions', visemes: 'Visemes', eyes: 'Blinks and looks', channels: 'Standard channels', custom: 'Its own' }

/** What the Face tab's preview offers the panel: its face, the characters it can show, what they have. */
export interface FacePreview {
  controller: FaceController | null
  characters: { id: string; name: string }[]
  character: string | null
  choose: (id: string) => void
  /** The morph names of the preview and of every model that follows this face. */
  morphNames: string[]
  bones: FaceBoneChoices
  /** Clips the preview character has with control curves. */
  clips: string[]
  /** The normal maps (texture ids) of the preview's parts with morphs: what wrinkle maps can go over. */
  normalMaps: string[]
  lookingAtCamera: boolean
  lookAtCamera: (on: boolean) => void
}

// The Face tab's panel (docs: studio/faces.md): try the face on a character, its controls grouped with what each
// binds, the selected control's binding (morphs by name, other controls, poses, a response curve, what it holds
// back), the face's own controls, its look, life and speech, and what it extends.
export default function FaceProperties(props: { face: FaceAsset; onEdit: (next: FaceAsset, label: string) => void; preview: FacePreview | null }) {
  const { face, onEdit, preview } = props
  const { faces, models, linkAnimationToRig, enterClipEditor } = useCleoEngine()
  const { poseAssets, addPoseAsset, updatePoseAsset, animations, addAnimation } = useAssetLibrary()
  const [selected, setSelected] = useState<string | null>(null)
  const [poseName, setPoseName] = useState('')
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<'all' | 'bound' | 'unbound'>('all')
  const [tried, setTried] = useState<Record<string, number>>({})
  const ctl = preview?.controller ?? null

  const groups = useMemo(() => {
    const custom = (face.custom ?? []).map(c => c.name)
    const extra = Object.keys(face.controls).filter(c => !faceControlInfo(c, face.custom))
    return [...FACE_CONTROL_GROUPS.map(g => ({ group: g.group as string, controls: [...g.controls] })), { group: 'custom', controls: [...custom, ...extra] }]
  }, [face.custom, face.controls])
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  const shows = (c: string) => (!words.length || words.every(w => c.toLowerCase().includes(w)))
    && (filter === 'all' || (filter === 'bound') === !!face.controls[c])
  const tryControl = (c: string, w: number) => {
    ctl?.set(c, w, 0)
    setTried(t => ({ ...t, [c]: w }))
  }
  const resetTries = () => { ctl?.clear(undefined, 0); setTried({}) }
  // Face poses: what is tried here kept by name, and any kept one tried again.
  const poses = useMemo(() => facePoses(poseAssets), [poseAssets])
  const triedControls = poseControlsOf(tried)
  const anyTried = Object.keys(triedControls).length > 0
  const tryPose = (id: string) => {
    const hit = poses.find(p => p.pose.id === id)
    if (!hit) return
    const values = resolvePoseControls(poseAssets, hit.pose) ?? {}
    ctl?.clear(undefined, 0)
    for (const [c, w] of Object.entries(values)) ctl?.set(c, w, 0)
    setTried(values)
    setPoseName(hit.pose.name)
  }
  const savePose = () => {
    const existing = facePosesAssetOf(poseAssets, face.id)
    const name = poseName.trim() || freePoseName(existing, 'Expression')
    const { asset } = withFacePose(existing, face, name, triedControls)
    if (existing) updatePoseAsset(existing.id, asset)
    else addPoseAsset(asset)
    setPoseName(name)
    Logger.info(`Face pose "${name}" kept in ${asset.name} (${Object.keys(triedControls).length} controls)`, 'Faces')
  }
  // A clip of this face's curves alone, on the tried character's skeleton, opened in the Clip editor.
  const newFaceClip = () => {
    const model = models.find(m => m.id === preview?.character)
    const rigId = model?.rigId
    const name = uniqueName(`${face.name} clip`, animations.map(a => a.name))
    const asset = faceClipAsset(name, rigId, triedControls)
    addAnimation(asset)
    if (rigId) linkAnimationToRig(rigId, asset.id)
    enterClipEditor(asset.id, undefined, rigId ?? null, name)
  }
  const extendChoices = [{ value: '', label: 'None' }, { value: STANDARD_FACE_ID, label: 'Standard (from the morph names)' },
    ...faces.filter(f => f.id !== face.id).map(f => ({ value: f.id, label: f.name }))]

  return (
    <DocScope page='studio/faces' section='the-face-tab'>
      <div className='flex flex-col'>
        {preview && (
          <Collapsable title='Try it' doc={DOC + 'try-it'} persistKey='face.try'>
            <div className='p-2 space-y-1.5'>
              <Field label='Character' doc={DOC + 'try-it::Character'} as='div'>
                <ComboSelect value={preview.character ?? ''} choices={preview.characters.map(c => ({ value: c.id, label: c.name }))} noun='model'
                             allowEmpty={false} allowCustom={false} title='The character the face is tried on' onChange={preview.choose} />
              </Field>
              <div className='flex flex-wrap items-center gap-1'>
                <Button size='sm' variant='subtle' disabled={!ctl} title='Blink now' onClick={() => ctl?.blink()}>Blink</Button>
                <Button size='icon' variant={preview.lookingAtCamera ? 'subtle' : 'ghost'} className={cn(preview.lookingAtCamera && 'text-highlight')}
                        title={preview.lookingAtCamera ? 'Stop looking at the camera' : 'Look at the camera: orbit to see the head and eyes follow'}
                        onClick={() => preview.lookAtCamera(!preview.lookingAtCamera)}>
                  <span className='block w-3.5 h-3.5'><TargetIcon /></span>
                </Button>
                <span className='flex-1' />
                <Button size='icon' variant='ghost' title='Let go of every control tried here' onClick={resetTries}>
                  <span className='block w-3.5 h-3.5'><RestartIcon /></span>
                </Button>
              </div>
              <div className='flex items-center gap-1'>
                <Select value='' className='flex-1 min-w-0' disabled={!ctl || !poses.length}
                        title={poses.length ? 'Try a face pose on the preview: its controls are tried here' : 'No face poses yet: try some controls, then Save as pose'}
                        onChange={e => tryPose(e.target.value)}>
                  <option value=''>{poses.length ? 'Try a face pose…' : 'No face poses yet'}</option>
                  {poses.map(p => <option key={p.pose.id} value={p.pose.id}>{p.pose.name}</option>)}
                </Select>
              </div>
              <div className='flex items-center gap-1'>
                <TextInput value={poseName} onChange={setPoseName} placeholder='Pose name' />
                <Button size='sm' variant='subtle' className='shrink-0 whitespace-nowrap' disabled={!anyTried}
                        title={anyTried ? 'Keep the controls tried here as a face pose (a pose of that name is updated)' : 'Try some controls first'}
                        onClick={savePose}>Save as pose</Button>
              </div>
              <Button size='sm' variant='subtle' disabled={!preview.character}
                      title='A new clip of face curves alone, on this character’s skeleton, opened in the Clip editor: what is tried here rises and falls over two seconds'
                      onClick={newFaceClip}>New face clip</Button>
              {preview.clips.length > 0 && (
                <div className='flex items-center gap-1'>
                  <ComboSelect className='flex-1 min-w-0' value='' choices={preview.clips.map(value => ({ value }))} noun='clip' allowEmpty={false}
                               allowCustom={false} title='Play a clip of control curves on the face' onChange={name => name && ctl?.play(name)} />
                  <Button size='icon' variant='ghost' title='Stop the face clips' onClick={() => ctl?.stop()}>
                    <span className='block w-3.5 h-3.5'><StopIcon /></span>
                  </Button>
                </div>
              )}
            </div>
          </Collapsable>
        )}

        <Collapsable title='Controls' doc={DOC + 'controls'} persistKey='face.controls' badge={Object.keys(face.controls).length}>
          <div className='p-2 space-y-1'>
            <div className='flex items-center gap-1'>
              <TextInput value={query} onChange={setQuery} placeholder='Search controls' />
              <SegmentedControl size='sm' value={filter} onChange={setFilter}
                                options={[{ value: 'all', label: 'All' }, { value: 'bound', label: 'Bound' }, { value: 'unbound', label: 'Unbound' }]} />
            </div>
            <div className='max-h-[420px] overflow-y-auto space-y-1 pr-0.5'>
            {groups.map(g => {
              const list = g.controls.filter(shows)
              if (!list.length) return null
              const bound = g.controls.filter(c => face.controls[c]).length
              return (
                <div key={g.group} className='space-y-0.5'>
                  <div className='flex items-center text-ui-xs text-dim pt-1'>
                    <span className='flex-1'>{GROUP_LABEL[g.group]}</span>
                    <span title='Bound of the group'>{bound}/{g.controls.length}</span>
                  </div>
                  {list.map(c => (
                    <ControlRow key={c} control={c} bound={!!face.controls[c]} selected={selected === c} weight={tried[c] ?? 0}
                                canTry={!!ctl} onSelect={setSelected} onTry={tryControl} />
                  ))}
                </div>
              )
            })}
            </div>
          </div>
        </Collapsable>

        {selected && (
          <BindingEditor key={selected} face={face} control={selected} morphNames={preview?.morphNames ?? []} onEdit={onEdit}
                         onClose={() => setSelected(null)} />
        )}

        <CustomControls face={face} onEdit={onEdit} onSelect={setSelected} />

        <Collapsable title='Look' doc={DOC + 'look'} persistKey='face.look'>
          <div className='p-2'>
            <FaceLookControls face={face} bones={preview?.bones ?? { names: [] }} onEdit={onEdit} />
          </div>
        </Collapsable>

        <Collapsable title='Life' doc={DOC + 'life'} persistKey='face.life'>
          <div className='p-2 space-y-1.5'>
            <div className='flex items-center gap-1'>
              <Toggle label='Blink' doc={DOC + 'life::Blink'} checked={face.life?.blink !== false}
                      onChange={v => onEdit(patchFace(face, 'life', { blink: v ? undefined : false }), v ? 'Blinking on' : 'Blinking off')} />
              <Toggle label='Eye movement' doc={DOC + 'life::Eye movement'} checked={face.life?.eyes !== false}
                      onChange={v => onEdit(patchFace(face, 'life', { eyes: v ? undefined : false }), v ? 'Eye movement on' : 'Eye movement off')} />
            </div>
            <Field label='Blink every' doc={DOC + 'life::Blink every'} as='div'>
              <RangeInput value={face.life?.every ?? FACE_DEFAULTS.blinkEvery} min={0.2} max={30} step={0.5}
                          onChange={v => onEdit(patchFace(face, 'life', { every: v }), 'Blink every')} />
            </Field>
          </div>
        </Collapsable>

        <Collapsable title='Speech' doc={DOC + 'speech'} persistKey='face.speech'>
          <div className='p-2'>
            <Slider label='Mouth blend' doc={DOC + 'speech::Mouth blend'} min={0} max={1} step={0.05} readout
                    value={face.speech?.mouthBlend ?? FACE_DEFAULTS.mouthBlend}
                    onChange={v => onEdit(patchFace(face, 'speech', { mouthBlend: v }), 'Mouth blend')}
                    onReset={() => onEdit(patchFace(face, 'speech', { mouthBlend: undefined }), 'Mouth blend')} />
          </div>
        </Collapsable>

        <Collapsable title='Wrinkles' doc={DOC + 'wrinkles'} persistKey='face.wrinkles'>
          <WrinklesSection face={face} onEdit={onEdit} normalMaps={preview?.normalMaps ?? []} />
        </Collapsable>

        <Collapsable title='Extends' doc={DOC + 'extends'} persistKey='face.extends'>
          <div className='p-2 space-y-1'>
            <Field label='Extends' doc={DOC + 'extends::Extends'} as='div'>
              <ComboSelect value={face.extends ?? ''} choices={extendChoices} noun='face' allowEmpty={false} allowCustom={false}
                           title='A face this one starts from: every control it does not bind comes from there'
                           onChange={v => { const { extends: _old, ...rest } = face; onEdit(v ? { ...rest, extends: v } : rest, 'Extends') }} />
            </Field>
          </div>
        </Collapsable>
      </div>
    </DocScope>
  )
}

/** One control in the list: whether it is bound, a slider to try it, a click to edit its binding. */
const ControlRow = memo(function ControlRow(props: {
  control: string; bound: boolean; selected: boolean; weight: number; canTry: boolean
  onSelect: (c: string) => void; onTry: (c: string, w: number) => void
}) {
  const { control, bound, selected, weight, canTry, onSelect, onTry } = props
  return (
    <div className={cn('flex items-center gap-1 rounded px-0.5', selected && 'bg-highlight/15')}>
      <button type='button' className={cn('w-[118px] shrink-0 truncate text-left text-ui-xs', bound ? 'text-fg' : 'text-dim')}
              title={bound ? `${control}: edit its binding` : `${control}: not bound; click to bind it`} onClick={() => onSelect(control)}>
        <span className={cn('inline-block w-1.5 h-1.5 rounded-full mr-1 align-middle', bound ? 'bg-highlight' : 'bg-border')} />
        {control}
      </button>
      <Slider className='flex-1' doc={false} min={0} max={1} step={0.01} value={weight} readout editable={canTry}
              title={canTry ? 'Try it on the preview (not saved)' : 'Open a character to try it on'}
              onChange={v => canTry && onTry(control, v)} onReset={() => canTry && onTry(control, 0)} />
    </div>
  )
})

/** The selected control's binding. */
function BindingEditor(props: { face: FaceAsset; control: string; morphNames: string[]; onEdit: (next: FaceAsset, label: string) => void; onClose: () => void }) {
  const { face, control, morphNames, onEdit, onClose } = props
  const { poseAssets } = useAssetLibrary()
  const def: FaceControlDef = face.controls[control] ?? {}
  const info = faceControlInfo(control, face.custom)
  const isCustom = !info || info.group === 'custom'
  const label = `Bind ${control}`
  const patch = (p: Partial<FaceControlDef>) => onEdit(patchControl(face, control, p), label)
  const morphChoices = useMemo(() => morphNames.map(value => ({ value })), [morphNames])
  const controlChoices = useMemo(() => boundControlsInOrder([
    ...FACE_CONTROL_GROUPS.flatMap(g => g.controls), ...(face.custom ?? []).map(c => c.name), ...Object.keys(face.controls),
  ]).filter(c => c !== control).map(value => ({ value })), [face.custom, face.controls, control])
  const poseChoices = useMemo(() => poseAssets.flatMap(a => a.poses.map(p => ({ value: `${a.id}/${p.id}`, label: p.name, group: a.name }))), [poseAssets])
  const pairs = (key: 'morphs' | 'controls', choices: { value: string }[], noun: string) => {
    const list = def[key] ?? []
    const set = (next: [string, number][]) => patch({ [key]: next })
    return (
      <div className='space-y-0.5'>
        {list.map(([name, w], i) => (
          <div key={i} className='flex items-center gap-1'>
            <ComboSelect className='flex-1 min-w-0' value={name} choices={choices} noun={noun} allowEmpty={false}
                         onChange={v => set(list.map((x, k) => (k === i ? [v, x[1]] : x)))} />
            <NumberInput className='w-[56px]' step={0.05} value={w} onChange={v => set(list.map((x, k) => (k === i ? [x[0], v] : x)))} />
            <Button size='icon' variant='ghost' title={`Take this ${noun} out`} onClick={() => set(list.filter((_, k) => k !== i))}>
              <span className='block w-3 h-3'><CloseIcon /></span>
            </Button>
          </div>
        ))}
        <ComboSelect value='' choices={choices} noun={noun} allowEmpty={false} title={`Add a ${noun}`} onChange={v => v && set([...list, [v, 1]])} />
      </div>
    )
  }
  const poses = def.poses ?? []
  const overrideRow = (key: 'blink' | 'look' | 'mouth', name: string) => (
    <Field key={key} label={name} doc={`${DOC}bindings::${name}`} as='div'>
      <SegmentedControl size='sm' grow value={def.overrides?.[key] ?? 'none'}
                        options={[{ value: 'none', label: 'None' }, { value: 'blend', label: 'Blend', title: 'Eased back as this control rises' }, { value: 'block', label: 'Block', title: 'Off while this control is past half' }]}
                        onChange={(v: 'none' | FaceOverride) => patch({ overrides: { ...def.overrides, [key]: v === 'none' ? undefined : v } })} />
    </Field>
  )

  return (
    <Collapsable title={`Binding: ${control}`} doc={DOC + 'bindings'} persistKey='face.binding'
                 right={<Button size='icon' variant='ghost' title='Close the binding' onClick={onClose}><span className='block w-3 h-3'><CloseIcon /></span></Button>}>
      <div className='p-2 space-y-1.5'>
        {!face.controls[control] && <Hint>Not bound: whatever is added below binds it.</Hint>}
        {isCustom && (
          <Field label='Region' doc={DOC + 'bindings::Region'} as='div'>
            <Select value={def.region ?? info?.region ?? 'other'} onChange={e => patch({ region: e.target.value as FaceRegion })}>
              {FACE_REGIONS.map(r => <option key={r} value={r}>{r}</option>)}
            </Select>
          </Field>
        )}
        <div className='text-ui-xs text-dim'>Morphs</div>
        {pairs('morphs', morphChoices, 'morph')}
        <div className='text-ui-xs text-dim pt-1'>Controls</div>
        {pairs('controls', controlChoices, 'control')}
        <div className='text-ui-xs text-dim pt-1'>Poses</div>
        <div className='space-y-0.5'>
          {poses.map((p, i) => (
            <div key={i} className='flex items-center gap-1'>
              <ComboSelect className='flex-1 min-w-0' value={p.ref ? `${p.ref.asset}/${p.ref.pose}` : ''} choices={poseChoices} noun='pose' allowEmpty={false}
                           onChange={v => { const [asset, pose] = v.split('/'); patch({ poses: poses.map((x, k) => (k === i ? { ...x, ref: { asset, pose } } : x)) }) }} />
              <NumberInput className='w-[56px]' step={0.05} value={p.weight} onChange={v => patch({ poses: poses.map((x, k) => (k === i ? { ...x, weight: v } : x)) })} />
              <Button size='icon' variant='ghost' title='Take this pose out' onClick={() => patch({ poses: poses.filter((_, k) => k !== i) })}>
                <span className='block w-3 h-3'><CloseIcon /></span>
              </Button>
            </div>
          ))}
          <ComboSelect value='' choices={poseChoices} noun='pose' allowEmpty={false} title='Add a pose: its bones move as the control rises'
                       onChange={v => { if (!v) return; const [asset, pose] = v.split('/'); patch({ poses: [...poses, { bones: [], weight: 1, ref: { asset, pose } }] }) }} />
        </div>
        <div className='flex items-center gap-1 pt-1'>
          <Toggle label='Response' doc={DOC + 'bindings::Response'} checked={!!def.response}
                  onChange={v => patch({ response: v ? { keys: [{ t: 0, v: 0 }, { t: 1, v: 1 }] } : undefined })} />
          {def.response && <CurveInput className='flex-1' value={def.response} min={0} max={1} title='The control reshaped: its value at each input'
                                       onChange={curve => patch({ response: curve })} />}
        </div>
        <div className='text-ui-xs text-dim pt-1'>While it is on, it holds back</div>
        {overrideRow('blink', 'Blinks')}
        {overrideRow('look', 'Look')}
        {overrideRow('mouth', 'Speech')}
        <div className='flex items-center gap-1 pt-1'>
          {info?.mirror && (
            <Button size='sm' variant='subtle' disabled={!face.controls[control]} title={`Copy this binding onto ${info.mirror}, each side's name swapped`}
                    onClick={() => { const next = mirrorControl(face, control, info.mirror); if (next) onEdit(next, `Mirror ${control}`) }}>
              Mirror to {info.mirror}
            </Button>
          )}
          <span className='flex-1' />
          <Button size='sm' variant='ghost' disabled={!face.controls[control]} title='Unbind the control' onClick={() => onEdit(withControl(face, control, null), `Unbind ${control}`)}>
            Unbind
          </Button>
        </div>
      </div>
    </Collapsable>
  )
}

/** The controls this face declares for itself: added by name with a region, removed with their binding. */
function CustomControls(props: { face: FaceAsset; onEdit: (next: FaceAsset, label: string) => void; onSelect: (c: string) => void }) {
  const { face, onEdit, onSelect } = props
  const [name, setName] = useState('')
  const [region, setRegion] = useState<FaceRegion>('other')
  const custom = face.custom ?? []
  const valid = isControlName(name) && !faceControlInfo(name, custom)
  const add = () => {
    if (!valid) return
    onEdit(withControl(withCustom(face, [...custom, { name, region }]), name, {}), `Add ${name}`)
    onSelect(name)
    setName('')
  }
  return (
    <Collapsable title='Its own controls' doc={DOC + 'its-own-controls'} persistKey='face.custom' badge={custom.length || undefined}>
      <div className='p-2 space-y-1'>
        {custom.map(c => (
          <div key={c.name} className='flex items-center gap-1 text-ui-xs'>
            <button type='button' className='flex-1 min-w-0 truncate text-left' title='Edit its binding' onClick={() => onSelect(c.name)}>{c.name}</button>
            <span className='text-dim'>{c.region}</span>
            <Button size='icon' variant='ghost' title='Remove the control and its binding'
                    onClick={() => onEdit(withControl(withCustom(face, custom.filter(x => x.name !== c.name)), c.name, null), `Remove ${c.name}`)}>
              <span className='block w-3 h-3'><CloseIcon /></span>
            </Button>
          </div>
        ))}
        <div className='flex items-center gap-1'>
          <TextInput value={name} onChange={setName} placeholder='New control, e.g. snarl' />
          <Select value={region} onChange={e => setRegion(e.target.value as FaceRegion)} title='The part of the face it moves'>
            {FACE_REGIONS.map(r => <option key={r} value={r}>{r}</option>)}
          </Select>
          <Button size='sm' variant='subtle' disabled={!valid} title={valid ? 'Add the control' : 'A new name: letters, digits, _ or -'} onClick={add}>Add</Button>
        </div>
      </div>
    </Collapsable>
  )
}

const REGION_LABEL = ['Red', 'Green', 'Blue', 'Alpha']

/**
 * A face's wrinkle maps: a wrinkled normal map faded in over the head's own where the face moves, by region (the
 * mask's channels), each region creased by the controls listed for it.
 */
function WrinklesSection({ face, onEdit, normalMaps }: { face: FaceAsset; onEdit: (next: FaceAsset, label: string) => void; normalMaps: string[] }) {
  const { textures } = useAssetLibrary()
  const w = face.wrinkles
  const textureChoices = useMemo(() => textures.map(t => ({ value: t.id, label: t.name })), [textures])
  const labelOf = (id: string) => textures.find(t => t.id === id)?.name ?? id
  const set = (next: FaceWrinklesDef | undefined, label: string) => {
    const { wrinkles: _old, ...rest } = face
    onEdit(next ? { ...rest, wrinkles: next } : rest, label)
  }
  const patch = (p: Partial<FaceWrinklesDef>, label: string) => { if (w) set({ ...w, ...p }, label) }
  const regions = w ? (w.mask ? 4 : 1) : 0
  const controls = useMemo(() => {
    const out: string[] = []
    for (const g of FACE_CONTROL_GROUPS) out.push(...g.controls)
    for (const c of face.custom ?? []) out.push(c.name)
    return out
  }, [face.custom])
  return (
    <div className='p-2 space-y-1.5'>
      <Field label='Wrinkle map' doc={DOC + 'wrinkles::Wrinkle map'} as='div'>
        <ComboSelect value={w?.normal ?? ''} choices={textureChoices} noun='texture' allowCustom={false}
                     title='A normal map with the creases, in the same layout as the head’s own'
                     onChange={v => set(v ? { ...(w ?? { regions: DEFAULT_WRINKLE_REGIONS.map(r => [...r]) }), normal: v } : undefined, 'Wrinkle map')} />
      </Field>
      {w && (
        <>
          <Field label='Regions' doc={DOC + 'wrinkles::Regions'} as='div'>
            <ComboSelect value={w.mask ?? ''} choices={textureChoices} noun='texture' allowCustom={false}
                         title='A mask whose red, green, blue and alpha each mark a region; none: one region everywhere'
                         onChange={v => patch({ mask: v || undefined }, 'Wrinkle regions')} />
          </Field>
          <Field label='Over' doc={DOC + 'wrinkles::Over'} as='div'>
            <Select value={w.base ?? ''} title='The normal map it goes over: the head’s (any: every part the face moves with a normal map)'
                    onChange={e => patch({ base: e.target.value || undefined }, 'Wrinkles over')}>
              <option value=''>Any normal map</option>
              {[...new Set([...normalMaps, ...(w.base ? [w.base] : [])])].map(id => <option key={id} value={id}>{labelOf(id)}</option>)}
            </Select>
          </Field>
          <Slider label='Strength' doc={DOC + 'wrinkles::Strength'} min={0} max={2} step={0.05} readout value={w.strength ?? 1}
                  onChange={v => patch({ strength: v }, 'Wrinkle strength')} onReset={() => patch({ strength: undefined }, 'Wrinkle strength')} />
          {Array.from({ length: regions }, (_, r) => (
            <div key={r} className='space-y-0.5'>
              <div className='text-ui-xs text-dim'>{w.mask ? `${REGION_LABEL[r]} region` : 'Everywhere'}: creased by</div>
              <div className='flex flex-wrap items-center gap-1'>
                {(w.regions[r] ?? []).map(c => (
                  <span key={c} className='inline-flex items-center gap-0.5 rounded-sm bg-control px-1 text-ui-xs text-fg'>
                    {c}
                    <button type='button' className='text-muted hover:text-fg' title={`Stop ${c} creasing this region`}
                            onClick={() => patch({ regions: w.regions.map((list, k) => (k === r ? list.filter(x => x !== c) : list)) }, 'Wrinkle region')}>
                      <span className='block w-2.5 h-2.5'><CloseIcon /></span>
                    </button>
                  </span>
                ))}
                <Select value='' className='w-32' title='A control that creases this region'
                        onChange={e => {
                          const c = e.target.value
                          if (!c) return
                          const lists = Array.from({ length: 4 }, (_, k) => w.regions[k] ?? [])
                          patch({ regions: lists.map((list, k) => (k === r && !list.includes(c) ? [...list, c] : list)) }, 'Wrinkle region')
                        }}>
                  <option value=''>Add a control…</option>
                  {controls.filter(c => !(w.regions[r] ?? []).includes(c)).map(c => <option key={c} value={c}>{c}</option>)}
                </Select>
              </div>
            </div>
          ))}
        </>
      )}
    </div>
  )
}
