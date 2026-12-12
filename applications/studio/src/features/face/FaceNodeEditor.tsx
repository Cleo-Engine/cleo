import { useEffect, useRef, useState } from 'react'
import type { FaceNode } from 'cleo'
import { STANDARD_FACE_ID } from 'cleo'
import Collapsable from '@cleo/app-kit/ui/Collapsable'
import { Button, ComboSelect, DocScope, Field, Hint, SegmentedControl, TextInput, ICON_CATEGORY_TEXT } from '@cleo/app-kit/ui'
import { ExternalLinkIcon, RestartIcon } from '@cleo/app-kit/ui/icons'
import { useCleoEngine } from '../EngineContext'
import { useHistory } from '../HistoryContext'
import { FaceIcon } from '../nodeInspector/sectionIcons'
import MorphRowList from '../morphs/MorphRowList'
import { filterMorphNames } from '../morphs/morphRows'
import { boundControlsInOrder } from './faceEdit'

const DOC = 'studio/faces#the-face-node::'
type Tri = 'face' | 'on' | 'off'
const triOf = (v: boolean | null): Tri => (v === null ? 'face' : v ? 'on' : 'off')
const valueOf = (t: Tri): boolean | null => (t === 'face' ? null : t === 'on')

// The Face node's card: which face it uses (Automatic: the one its models link, else the Standard face), its say over
// the character's blinking and eye darts, the controls this placement holds (saved with the scene), and what its
// scope holds (the models it drives, a second Face node that does nothing, morphs the face binds that no part has).
export default function FaceNodeEditor(props: { node: FaceNode }) {
  const { faces, enterFaceEditor, eventEmitter } = useCleoEngine()
  const { push } = useHistory()
  const node = props.node
  const face = node.controller
  const [, setVersion] = useState(0)
  const [query, setQuery] = useState('')
  // The scope is looked at again every half second at run time: the report follows on a slow poll, and held
  // controls on a scene change.
  const signature = () => `${face.asset}|${face.active}|${face.controls.length}|${JSON.stringify(face.report())}|${[...face.held].join()}`
  const seen = useRef('')
  seen.current = signature()
  useEffect(() => {
    const check = () => { if (signature() !== seen.current) setVersion(v => v + 1) }
    eventEmitter.on('SCENE_CHANGED', check)
    const timer = window.setInterval(check, 1000)
    return () => { eventEmitter.off('SCENE_CHANGED', check); window.clearInterval(timer) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [eventEmitter, node])

  const changed = () => {
    face.rescan()
    eventEmitter.emit('SCENE_CHANGED', { kind: 'component', node })
    setVersion(v => v + 1)
  }
  const edit = <T,>(label: string, get: () => T, set: (v: T) => void, next: T) => {
    const before = get()
    set(next); changed()
    push({ label, undo: () => { set(before); changed() }, redo: () => { set(next); changed() } })
  }

  const report = face.report()
  const usedName = report.asset === STANDARD_FACE_ID ? 'Standard' : faces.find(f => f.id === report.asset)?.name ?? report.asset
  const choices = [{ value: '', label: `Automatic (${usedName})` }, ...faces.map(f => ({ value: f.id, label: f.name }))]
  const controls = boundControlsInOrder(face.controls)
  const shown = filterMorphNames(controls, query)
  const hold = (control: string, weight: number | null) => { face.hold(control, weight); changed() }
  const letGoAll = () => { for (const c of [...face.held.keys()]) face.hold(c, null); changed() }
  const openable = report.asset !== STANDARD_FACE_ID && faces.some(f => f.id === report.asset)

  return (
    <DocScope page='studio/faces' section='the-face-node'>
      <Collapsable title='Face' doc='studio/faces#the-face-node' icon={<FaceIcon />} iconClassName={ICON_CATEGORY_TEXT.animation} persistKey='faceNode'
                   badge={face.held.size || undefined}>
        <div className='p-2 space-y-1.5'>
          {!report.active && (
            <Hint className='text-warning'>Another Face node under the same parent drives these models: this one does nothing.</Hint>
          )}
          <Field label='Face' doc={DOC + 'Face'} as='div'>
            <div className='flex items-center gap-1 min-w-0'>
              <ComboSelect className='flex-1 min-w-0' value={node.asset ?? ''} choices={choices} noun='face' allowEmpty={false} allowCustom={false}
                           title='The face it uses: Automatic takes the one its models follow, else the Standard face made from their morph names'
                           onChange={v => edit('Face', () => node.asset, x => { node.asset = x }, v || null)} />
              <Button size='icon' variant='ghost' disabled={!openable} title='Open the face it uses'
                      onClick={() => openable && enterFaceEditor(report.asset)}>
                <span className='block w-3.5 h-3.5'><ExternalLinkIcon /></span>
              </Button>
            </div>
          </Field>
          {(['blink', 'eyeMovement'] as const).map(key => (
            <Field key={key} label={key === 'blink' ? 'Blink' : 'Eye movement'} doc={DOC + (key === 'blink' ? 'Blink' : 'Eye movement')} as='div'>
              <SegmentedControl size='sm' grow value={triOf(node[key])}
                                options={[{ value: 'face', label: "Face's", title: 'As its face says' }, { value: 'on', label: 'On' }, { value: 'off', label: 'Off' }]}
                                onChange={(t: Tri) => edit(key === 'blink' ? 'Blink' : 'Eye movement', () => node[key], v => { node[key] = v }, valueOf(t))} />
            </Field>
          ))}
          <Hint>
            {report.morphModels.length || report.rigs.length
              ? `Drives ${[...new Set([...report.morphModels, ...report.rigs])].join(', ')}.`
              : 'No model under its parent has morphs or a skeleton yet.'}
          </Hint>
          {report.missingMorphs.length > 0 && (
            <Hint className='text-warning'>
              <span title={report.missingMorphs.join(', ')}>
                {`${report.missingMorphs.length} morph${report.missingMorphs.length === 1 ? '' : 's'} the face moves ${report.missingMorphs.length === 1 ? 'is' : 'are'} on no model here.`}
              </span>
            </Hint>
          )}
          {controls.length > 0 && (
            <>
              <div className='flex items-center gap-1 pt-1'>
                <span className='text-ui-xs text-dim'>Held</span>
                {controls.length > 8 ? <TextInput value={query} onChange={setQuery} placeholder='Search controls' /> : <span className='flex-1' />}
                <Button size='icon' variant='ghost' title='Let go of every control this placement holds' disabled={!face.held.size} onClick={letGoAll}>
                  <span className='block w-3.5 h-3.5'><RestartIcon /></span>
                </Button>
              </div>
              <MorphRowList className='max-h-[320px]' names={shown} resetKey={`${node.id}:${query}`}
                            valueOf={c => face.held.get(c) ?? 0} heldOf={c => face.held.has(c)}
                            onSet={hold} onReset={c => hold(c, null)} />
            </>
          )}
        </div>
      </Collapsable>
    </DocScope>
  )
}
