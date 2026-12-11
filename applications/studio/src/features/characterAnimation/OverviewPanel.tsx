import { useCleoEngine } from '../EngineContext'
import { useAssetLibrary } from '../AssetLibraryContext'
import { useEditorSessions } from '../EditorSessionsContext'
import { useRig } from '../rig/RigContext'
import { openNewAnimatorDialog } from './newAnimatorStore'
import { Button, DocScope, FileButton, Hint, Select, cn, hintClass } from '@cleo/app-kit/ui'
import { CheckCircleIcon } from '@cleo/app-kit/ui/icons'
import { ANIMATION_IMPORT_ACCEPT } from '../animation/ClipLibrary'

// The Character Animation workspace's Overview: the first thing a skeleton's workspace shows. In plain words, what the
// character has (its clips, its animators, its blend spaces), what it still needs (the setup checklist), and the one
// thing to do next, with the button that does it. Every row leads into the part that edits it, so a beginner never has
// to know where foot placement or a bone mask lives to find it. The character plays beside it (the transport).
//
// It is the rig tab's other view (rigView 'overview', EditorMode 'animOverview'): same tab, same preview character as
// the Skeleton part, which is why the checklist reads the rig's WORKING copy (RigContext).

/** One card: a title, a count, a row of actions, then its body. */
function Card({ title, count, actions, children, accent }: {
  title: string; count?: number; actions?: React.ReactNode; children?: React.ReactNode; accent?: boolean
}) {
  return (
    <section className={cn('flex flex-col gap-1.5 rounded-md border p-2', accent ? 'border-accent/50 bg-accent/10' : 'border-border bg-surface')}>
      <div className='flex items-center gap-2'>
        <h3 className='text-ui font-semibold text-fg'>{title}</h3>
        {count !== undefined && <span className='rounded bg-control px-1.5 text-ui-xs tabular-nums text-muted'>{count}</span>}
        <div className='ml-auto flex items-center gap-1'>{actions}</div>
      </div>
      {children}
    </section>
  )
}

/** A list of names, each a button into what it names, the overflow counted. */
function NameList({ items, max = 8, onOpen, empty }: {
  items: { id: string; name: string; hint?: string }[]; max?: number; onOpen: (id: string) => void; empty: string
}) {
  if (!items.length) return <p className={hintClass}>{empty}</p>
  return (
    <div className='flex flex-wrap gap-1'>
      {items.slice(0, max).map(i => (
        <button key={i.id} type='button' title={i.hint ?? `Open ${i.name}`} onClick={() => onOpen(i.id)}
          className='max-w-[180px] truncate rounded bg-control px-1.5 py-0.5 text-ui-sm text-fg hover:bg-control-hover'>
          {i.name}
        </button>
      ))}
      {items.length > max && <span className='px-1 py-0.5 text-ui-sm text-dim'>and {items.length - max} more</span>}
    </div>
  )
}

/** A row of the setup checklist: done or not, what it is, how it stands, and the way to it. */
function SetupRow({ done, label, status, hint, action, onClick }: {
  done: boolean; label: string; status: string; hint: string; action: string; onClick: () => void
}) {
  return (
    <div className='flex items-center gap-2 py-0.5' title={hint}>
      <span className={cn('h-4 w-4 shrink-0', done ? 'text-success-fg' : 'text-dim')}>
        {done ? <CheckCircleIcon /> : <svg viewBox='0 0 24 24' width='100%' height='100%' fill='none' stroke='currentColor' strokeWidth='1.8'><circle cx='12' cy='12' r='8' strokeDasharray='3 3' /></svg>}
      </span>
      <span className='w-[96px] shrink-0 text-ui text-fg'>{label}</span>
      <span className='min-w-0 flex-1 truncate text-ui-sm text-muted'>{status}</span>
      <Button size='sm' variant='ghost' className='shrink-0 px-1.5 py-0 text-ui-sm' onClick={onClick}>{action}</Button>
    </div>
  )
}

export default function OverviewPanel() {
  const { activeTab, setRigPreviewModel, rigPreviewModelId, modelsOnRig, eventEmitter } = useCleoEngine()
  const { animations, animControllers, animationFields, boneMasks, poseAssets } = useAssetLibrary()
  const {
    enterRigEditor, enterClipEditor, openAnimController, enterAnimationFieldEditor, createAnimationFieldForModel,
    importAnimationFiles,
  } = useEditorSessions()
  const { asset: rig } = useRig()

  if (!rig) return <div className={cn(hintClass, 'p-3')}>No skeleton open.</div>

  const characters = modelsOnRig(rig.id)
  const previewId = rigPreviewModelId(activeTab.id) ?? characters[0]?.id
  const linked = (rig.animationIds ?? []).map(id => animations.find(a => a.id === id)).filter((a): a is NonNullable<typeof a> => !!a)
  const clips = linked.flatMap(a => a.clips.map(c => ({ id: `${a.id}\u0000${c.name}`, name: c.name, animationId: a.id })))
  const animators = animControllers.filter(c => c.rigId === rig.id)
  const fields = animationFields.filter(f => f.rigId === rig.id)
  const masks = boneMasks.filter(m => m.rigId === rig.id)
  const poses = poseAssets.filter(p => p.rigId === rig.id)

  const skeletonTab = (kind?: string) => {
    enterRigEditor(rig.id, undefined, 'skeleton')
    if (kind) eventEmitter.emit('FOCUS_RIG_ASSET', { kind })
  }
  const importClips = (files: File[]) => { if (files.length) void importAnimationFiles(files, previewId ? { modelId: previewId } : undefined) }
  const newAnimator = () => openNewAnimatorDialog({ rigId: rig.id })

  // The one thing to do next, from what is missing.
  const next = !clips.length
    ? {
      title: 'Bring in its animation',
      text: 'Import clips from a file (glTF, GLB or FBX, from Mixamo for one), or make them in Cleo Creator ▸ Motion. Clips from another skeleton are matched to this one bone by bone, and you check the match before they are added.',
      action: <FileButton variant='primary' multiple accept={ANIMATION_IMPORT_ACCEPT} onFiles={importClips}>Import clips…</FileButton>,
    }
    : !animators.length
      ? {
        title: 'Make it move',
        text: 'An animator decides which clip plays when. Start from one that idles, walks, runs and jumps as the character moves: your clips are matched by name, and nothing needs a script.',
        action: <Button variant='primary' onClick={newAnimator}>Set up movement…</Button>,
      }
      : {
        title: 'Test it',
        text: `Open the animator to see its graph beside the character, and press Test to run it. Drive its parameters by hand to see every way it can go.`,
        action: <Button variant='primary' onClick={() => openAnimController(animators[0].id)}>Open {animators[0].name}</Button>,
      }

  const legs = rig.ikRig?.feet?.length ?? 0
  const sockets = rig.sockets?.length ?? 0
  const reactionSets = rig.reactions?.sets?.length ?? 0
  const retargets = Object.keys(rig.retargets ?? {}).length

  return (
    <DocScope page='studio/animation' section='the-overview'>
      <div className='flex flex-col gap-2 p-2'>
        <div className='flex flex-col gap-1'>
          <div className='text-ui-lg font-semibold text-fg truncate' title={rig.name}>{rig.name}</div>
          <div className='flex items-center gap-2 text-ui-sm text-muted'>
            <span>{rig.skin.joints?.length ?? 0} bones</span>
            {characters.length > 1 ? (
              <label className='flex min-w-0 items-center gap-1' title='Every character built on this skeleton plays its clips; this one is shown'>
                <span className='shrink-0'>shown on</span>
                <Select className='min-w-0 flex-1 py-0' value={previewId ?? ''} onChange={e => e.target.value && setRigPreviewModel(activeTab.id, e.target.value)}>
                  {characters.map(m => <option key={m.id} value={m.id}>{m.name}</option>)}
                </Select>
              </label>
            ) : characters.length === 1 ? (
              <span className='truncate'>· {characters[0].name}</span>
            ) : (
              <span>· no character yet: only the bones are shown</span>
            )}
          </div>
        </div>

        <Card title={next.title} accent actions={next.action}>
          <p className='text-ui-sm text-muted'>{next.text}</p>
        </Card>

        <Card title='Clips' count={clips.length}
          actions={<>
            <FileButton variant='ghost' size='sm' multiple accept={ANIMATION_IMPORT_ACCEPT} onFiles={importClips}
              title='Import clips from glTF, GLB or FBX files: each is matched to this skeleton, and you check the match'>Import…</FileButton>
            {linked.length > 0 && <Button size='sm' variant='ghost' onClick={() => enterClipEditor(linked[0].id, undefined, rig.id)}
              title='Play each clip, place its events, set its root motion'>Browse</Button>}
          </>}>
          <NameList items={clips} max={10} empty='None yet. Every character built on this skeleton plays the clips linked to it.'
            onOpen={id => { const [animationId, clip] = id.split('\u0000'); enterClipEditor(animationId, undefined, rig.id, clip) }} />
        </Card>

        <Card title='Animators' count={animators.length}
          actions={<Button size='sm' variant='ghost' onClick={newAnimator} title='A new animator from a starting point, or empty'>New…</Button>}>
          <NameList items={animators.map(a => ({ id: a.id, name: a.name, hint: `Open ${a.name}: its graph, its parameters, Test` }))}
            onOpen={openAnimController}
            empty='None yet. An animator picks the clip that plays from what the character is doing: standing, walking, in the air.' />
        </Card>

        <Card title='Blend spaces' count={fields.length}
          actions={previewId && <Button size='sm' variant='ghost' onClick={() => createAnimationFieldForModel(previewId)}
            title='Mix this skeleton’s clips by speed, direction or any number'>New</Button>}>
          <NameList items={fields.map(f => ({ id: f.id, name: f.name }))} onOpen={enterAnimationFieldEditor}
            empty='None yet. A blend space mixes clips by a number, a walk into a run by speed: one state in the animator.' />
        </Card>

        <Card title='Setup'>
          <SetupRow done={legs > 0} label='Foot placement' status={legs ? `${legs} leg${legs === 1 ? '' : 's'}: feet stand on uneven ground` : 'Off: feet go through slopes and steps'}
            hint='Plants the feet on the ground under them, and keeps a planted foot from sliding' action={legs ? 'Edit' : 'Set up'} onClick={() => skeletonTab('footPlacement')} />
          <SetupRow done={sockets > 0} label='Sockets' status={sockets ? `${sockets}: ${rig.sockets!.slice(0, 3).map(s => s.name).join(', ')}${sockets > 3 ? '…' : ''}` : 'None: nothing to hold a sword or a hat'}
            hint='Named attach points on bones, where held items and worn ones go' action={sockets ? 'Edit' : 'Add'} onClick={() => skeletonTab('sockets')} />
          <SetupRow done={!!rig.ragdoll} label='Ragdoll' status={rig.ragdoll ? 'Its own' : 'Automatic, from the bone names'}
            hint='The bodies and joints the character falls as' action='Edit' onClick={() => skeletonTab('ragdoll')} />
          <SetupRow done={reactionSets > 0} label='Reactions' status={reactionSets ? `${reactionSets} set${reactionSets === 1 ? '' : 's'}` : 'The built-in set'}
            hint='How the body takes hits, shoves and falls' action='Edit' onClick={() => skeletonTab('reactions')} />
          <SetupRow done={masks.length > 0} label='Bone masks' status={masks.length ? masks.map(m => m.name).join(', ') : 'None: layers move the whole body'}
            hint='Which bones an animator layer moves: an upper body that aims while the legs walk' action={masks.length ? 'Edit' : 'Add'} onClick={() => skeletonTab('boneMasks')} />
          <SetupRow done={poses.length > 0} label='Poses' status={poses.length ? `${poses.reduce((n, p) => n + p.poses.length, 0)} in ${poses.length} asset${poses.length === 1 ? '' : 's'}` : 'None'}
            hint='Held poses: a grip, a weapon hold, an aim' action='Edit' onClick={() => skeletonTab('poses')} />
          {retargets > 0 && (
            <SetupRow done label='Retargeting' status={`Corrections for clips from ${retargets} other skeleton${retargets === 1 ? '' : 's'}`}
              hint='Bone-by-bone corrections for clips made on another skeleton' action='Edit' onClick={() => skeletonTab('retarget')} />
          )}
        </Card>

        {!characters.length && (
          <Hint>No character is built on this skeleton yet. Link one from a model’s Skeleton section to see it here.</Hint>
        )}
      </div>
    </DocScope>
  )
}
