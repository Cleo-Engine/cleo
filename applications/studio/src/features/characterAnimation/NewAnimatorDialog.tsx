import { useMemo, useState } from 'react'
import { useAssetLibrary } from '../AssetLibraryContext'
import { useEditorSessions } from '../EditorSessionsContext'
import { useCleoEngine } from '../EngineContext'
import { closeNewAnimatorDialog, useNewAnimatorRequest, type NewAnimatorRequest } from './newAnimatorStore'
import { ANIMATION_IMPORT_ACCEPT, storedClipLength } from '../animation/ClipLibrary'
import {
  ANIMATOR_TEMPLATES, buildFromTemplate, guessClipSlots, missingRequired, templateById, type TemplateId,
} from '../../utils/animatorTemplates'
import {
  ACTIVE_TINT, Button, DocScope, FileButton, Modal, ModalFooter, ModalHeader, PlayIcon, Select, TextInput, cn, hintClass,
} from '@cleo/app-kit/ui'

// The New Animator dialog: a skeleton's clips into a working animator in one step. Pick a starting point (Movement,
// Movement + one-shots, Empty), check the clip each of its slots got (guessed from the clip names; every one can be
// changed, and played on the character first), name it, Create. It is made as a shared animator on the skeleton, so
// every character built on it can use it, and opens in the workspace's Animator part with its graph beside the
// character, ready to Test. From a character's "Set up animation" it is also put on that character.

export default function NewAnimatorDialog() {
  const request = useNewAnimatorRequest()
  if (!request) return null
  // Keyed by the skeleton, so a second request starts from its own guesses.
  return <Dialog key={request.rigId} request={request} />
}

function Dialog({ request }: { request: NewAnimatorRequest }) {
  const { rigs, animations } = useAssetLibrary()
  const { createAnimatorForRig, importAnimationFiles } = useEditorSessions()
  const { eventEmitter, modelsOnRig } = useCleoEngine()
  const rig = rigs.find(r => r.id === request.rigId)

  // Every clip the skeleton owns, with its length (a one-shot's way back is timed by it).
  const clipLengths = useMemo(() => {
    const out: Record<string, number> = {}
    for (const id of rig?.animationIds ?? []) {
      for (const c of animations.find(a => a.id === id)?.clips ?? []) if (!(c.name in out)) out[c.name] = storedClipLength(c)
    }
    return out
  }, [rig?.animationIds, animations])
  const clipNames = Object.keys(clipLengths)

  const [templateId, setTemplateId] = useState<TemplateId>(clipNames.length ? 'movement' : 'empty')
  const template = templateById(templateId)
  // A pick survives a template switch while the clip exists; an empty string is a slot cleared on purpose.
  const [picks, setPicks] = useState<Record<string, string>>({})
  const guessed = useMemo(() => guessClipSlots(template, clipNames), [template, clipNames.join('\n')])
  const assigned: Record<string, string | undefined> = {}
  for (const s of template.slots) {
    const p = picks[s.key]
    assigned[s.key] = p === '' ? undefined : p !== undefined && clipNames.includes(p) ? p : guessed[s.key]
  }
  const missing = missingRequired(template, assigned)
  const [name, setName] = useState(rig ? `${request.forName ?? rig.name} Animator` : 'Animator')

  if (!rig) return null

  const built = buildFromTemplate(template, assigned, rig.id, { name: name.trim() || rig.name, clipLengths })
  const states = built.machine.states.length + (built.machine.layers ?? []).reduce((n, l) => n + l.states.length, 0)

  const create = () => {
    const asset = createAnimatorForRig(rig.id, name.trim() || `${rig.name} Animator`, { machine: built.machine, fields: built.fields }, !request.onCreated)
    if (asset) request.onCreated?.(asset, built.fields)
    closeNewAnimatorDialog()
  }

  const importTarget = modelsOnRig(rig.id)[0]?.id

  return (
    <DocScope page='studio/animation' section='starting-an-animator'>
      <Modal onClose={closeNewAnimatorDialog} className='w-[620px]'>
        <ModalHeader title='New animator' aside={request.forName ?? rig.name} doc='studio/animation#starting-an-animator' />
        <div className='flex flex-col gap-4 px-4 py-3'>
          <section className='flex flex-col gap-1.5'>
            <span className='text-ui-sm text-muted'>Start from</span>
            <div className='grid grid-cols-3 gap-2'>
              {ANIMATOR_TEMPLATES.map(t => (
                <button key={t.id} type='button' onClick={() => setTemplateId(t.id)}
                  className={cn('flex flex-col gap-1 rounded-md border p-2 text-left', t.id === templateId ? ACTIVE_TINT : 'border-control hover:bg-control')}>
                  <span className='text-ui font-medium'>{t.name}</span>
                  <span className='text-ui-xs text-dim'>{t.description}</span>
                </button>
              ))}
            </div>
          </section>

          {template.slots.length > 0 && (
            <section className='flex flex-col gap-1.5'>
              <div className='flex items-center'>
                <span className='flex-1 text-ui-sm text-muted'>Clips, matched by name: check each, and change any</span>
                <FileButton variant='subtle' size='sm' multiple accept={ANIMATION_IMPORT_ACCEPT}
                  title='Import clips from glTF, GLB or FBX files (Mixamo works): each is matched to this skeleton, and you check the match'
                  onFiles={files => { if (files.length) void importAnimationFiles(files, importTarget ? { modelId: importTarget } : undefined) }}>
                  Import clips…
                </FileButton>
              </div>
              {clipNames.length === 0 && (
                <p className='text-ui-sm text-warning'>This skeleton has no clips yet. Import some: an idle is the least, a walk and a run make it move.</p>
              )}
              <div className='grid grid-cols-[110px_1fr_auto] items-center gap-x-2 gap-y-1'>
                {template.slots.map(s => (
                  <div key={s.key} className='contents'>
                    <span className='text-ui' title={s.hint}>{s.label}{s.required && <span className='text-warning'> *</span>}</span>
                    <Select className='min-w-0' value={assigned[s.key] ?? ''} title={s.hint}
                      onChange={e => setPicks(p => ({ ...p, [s.key]: e.target.value }))}>
                      <option value=''>{s.required ? '(choose a clip)' : '(none)'}</option>
                      {clipNames.map(c => <option key={c} value={c}>{c}</option>)}
                    </Select>
                    <Button size='icon' variant='ghost' disabled={!assigned[s.key]} title='Play it on the character'
                      onClick={() => assigned[s.key] && eventEmitter.emit('ANIM_PREVIEW_CLIP', { clip: assigned[s.key] })}>
                      <span className='block h-3.5 w-3.5'><PlayIcon /></span>
                    </Button>
                  </div>
                ))}
              </div>
            </section>
          )}

          <section className='flex flex-col gap-1'>
            <label className='flex items-center gap-2'>
              <span className='w-[110px] shrink-0 text-ui-sm text-muted'>Name</span>
              <TextInput className='min-w-0 flex-1' value={name} onChange={setName} />
            </label>
            <p className={hintClass}>
              {template.id === 'empty'
                ? 'An empty graph: drag clips onto it from the Clips panel to add states.'
                : <>Makes {states} state{states === 1 ? '' : 's'}{built.fields.length ? `, a blend space (${built.fields[0].name})` : ''}
                  {built.machine.layers?.length ? ' and an Actions layer' : ''}. Its parameters follow how the character moves by themselves.
                  {built.triggers.length > 0 && <> A script fires {built.triggers.map((t, k) => <span key={t}>{k ? ', ' : ''}<b>{t}</b></span>)} by name.</>}</>}
            </p>
          </section>
        </div>
        <ModalFooter>
          <Button variant='ghost' onClick={closeNewAnimatorDialog}>Cancel</Button>
          <Button variant='primary' disabled={missing.length > 0} onClick={create}
            title={missing.length ? `Pick a clip for ${missing.map(s => s.label).join(', ')}` : request.onCreated ? 'Make it, and put it on the character' : 'Make it, and open it to Test'}>
            Create
          </Button>
        </ModalFooter>
      </Modal>
    </DocScope>
  )
}
