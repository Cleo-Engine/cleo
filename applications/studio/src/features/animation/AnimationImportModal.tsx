import { useEffect, useMemo, useState } from 'react'
import { applyManualMapping } from 'cleo'
import type { BoneMapping } from 'cleo'
import { useEditorSessions } from '../EditorSessionsContext'
import { Button, cn, DocScope, hintClass, Modal, ModalHeader, ModalFooter, SectionTitle, Select, TextInput, Toggle } from '@cleo/app-kit/ui'
import RetargetMapper from '../rig/RetargetMapper'
import { retargetView } from '../../utils/retargetView'
// Shared with the model-import route: a placeholder clip name is renamed after its file in BOTH
// places, so the same download names its clip the same way whichever door it came in through.
import { clipNameFromFile } from '../../utils/clipNaming'
import type { AnimationImportDestination, AnimationImportGroupView } from '../engineContextTypes'

// Review modal for importing animation clips: every file of one selection at once, grouped by skeleton (files exported
// from one character are one group, however each numbers its bones). Each group has its SKELETON mapping (which source
// bone drives which character joint), where its clips are stored, and its CLIP list. Clip counts are recomputed from the
// live mapping, so a mapping fix shows its effect before Accept, which is where EngineContext stores the clips.

export default function AnimationImportModal() {
  // Raised from the Studio root, outside every panel's docs scope: the import flow is documented here.
  return (
    <DocScope page='studio/models-and-materials' section='animation-import-and-retargeting'>
      <ImportReview />
    </DocScope>
  )
}

/** One group's review state: what is included and named, its working mapping, and where it goes. */
interface GroupState {
  include: boolean[]
  // Per-clip name, editable before commit. Animation Field samples reference clips by name and are NOT
  // rewritten by a later rename, so renaming must happen here.
  names: string[]
  // Working copy of the mapping; committed back on Accept.
  mapping: BoneMapping
  destination: AnimationImportDestination
}

const destinationKey = (d: AnimationImportDestination) => d.kind === 'existing' ? `existing:${d.rigId}` : d.kind

function ImportReview() {
  const { pendingAnimationImport, resolveAnimationImport } = useEditorSessions()
  const [groups, setGroups] = useState<GroupState[]>([])
  // The group whose bone mapper is open, or null.
  const [mapperOf, setMapperOf] = useState<number | null>(null)

  useEffect(() => {
    setGroups(pendingAnimationImport ? pendingAnimationImport.groups.map(g => ({
      include: g.clips.map(c => c.report.compatible),
      names: g.clips.map(c => clipNameFromFile(c.name, c.file)),
      mapping: g.mapping,
      destination: g.destination,
    })) : [])
    setMapperOf(null)
  }, [pendingAnimationImport])

  if (!pendingAnimationImport || groups.length !== pendingAnimationImport.groups.length) return null
  const info = pendingAnimationImport
  const clipCount = info.groups.reduce((n, g) => n + g.clips.length, 0)
  const chosen = groups.reduce((n, g) => n + g.include.filter(Boolean).length, 0)

  const edit = (g: number, change: (s: GroupState) => GroupState) => setGroups(prev => prev.map((s, i) => (i === g ? change(s) : s)))
  const accept = () => resolveAnimationImport({
    groups: groups.map(s => ({ include: s.include, names: s.names, mapping: s.mapping, destination: s.destination })),
  })
  const cancel = () => resolveAnimationImport(null)

  // Names that two or more SELECTED clips share, across the whole batch: the second to be added silently becomes
  // "name (2)".
  const selectedNames = groups.flatMap(s => s.names.map((n, i) => (s.include[i] ? n.trim().toLowerCase() : '')))
  const duplicated = new Set(selectedNames.filter((n, i, all) => n !== '' && all.indexOf(n) !== i))

  return (
    <Modal onClose={cancel} className='w-[680px]'>
      <ModalHeader title='Import animation' doc='studio/models-and-materials#animation-import-and-retargeting'>
        <div className='text-ui-lg font-bold truncate' title={info.files.join('\n')}>
          {info.files.length === 1 ? info.files[0] : `${info.files.length} files`}
        </div>
        <div className={cn(hintClass, 'mt-0.5')}>
          {clipCount} clip{clipCount === 1 ? '' : 's'} for {info.targetName}
          {info.groups.length > 1 ? ` · ${info.groups.length} skeletons` : ''}
        </div>
      </ModalHeader>

      <div className='px-4 py-3 space-y-4 text-ui max-h-[64vh] overflow-y-auto'>
        {info.groups.map((group, g) => (
          <GroupReview key={g} group={group} state={groups[g]} single={info.groups.length === 1} duplicated={duplicated}
            targetName={info.targetName} mapperOpen={mapperOf === g}
            onMapper={open => setMapperOf(open ? g : null)}
            onEdit={change => edit(g, change)}
            targetSkin={info.targetSkin} />
        ))}
      </div>

      <ModalFooter className='justify-between items-center'>
        <span className='text-ui-sm text-muted'>{chosen} selected</span>
        <div className='flex gap-2'>
          <Button onClick={cancel}>Cancel</Button>
          <Button variant='success' className='font-semibold'
            disabled={chosen === 0} onClick={accept}>Add {chosen > 0 ? `${chosen} ` : ''}clip{chosen === 1 ? '' : 's'}</Button>
        </div>
      </ModalFooter>
    </Modal>
  )
}

/** One skeleton's files: where they go, their bone mapping, and their clips. */
function GroupReview({ group, state, single, duplicated, targetName, targetSkin, mapperOpen, onMapper, onEdit }: {
  group: AnimationImportGroupView
  state: GroupState
  single: boolean
  duplicated: Set<string>
  targetName: string
  targetSkin: AnimationImportGroupView['sourceSkin']
  mapperOpen: boolean
  onMapper: (open: boolean) => void
  onEdit: (change: (s: GroupState) => GroupState) => void
}) {
  const { mapping } = state
  // What the retarget will do with every bone of the LIVE mapping: merged bones play too.
  const view = useMemo(() => retargetView(mapping, group.sourceSkin, targetSkin), [mapping, group.sourceSkin, targetSkin])
  const anyIndexMode = mapping.matchMode === 'index'

  const toggle = (i: number) => onEdit(s => ({ ...s, include: s.include.map((v, idx) => (idx === i ? !v : v)) }))
  const rename = (i: number, value: string) => onEdit(s => ({ ...s, names: s.names.map((v, idx) => (idx === i ? value : v)) }))
  const remap = (sourceNode: number, targetNode: number | null) => onEdit(s => ({ ...s, mapping: applyManualMapping(s.mapping, sourceNode, targetNode) }))
  /** One bone back to what the automatic match chose for it. */
  const restoreAuto = (sourceNode: number) => onEdit(s => {
    const auto = group.mapping.entries.find(e => e.sourceNode === sourceNode)
    return { ...s, mapping: { ...s.mapping, entries: s.mapping.entries.map(e => (e.sourceNode === sourceNode && auto ? { ...auto } : e)) } }
  })
  const choose = (key: string) => {
    const picked = group.destinations.find(d => destinationKey(d) === key)
    if (picked) onEdit(s => ({ ...s, destination: picked.kind === 'new' && s.destination.kind === 'new' ? s.destination : picked }))
  }

  // A bone PLAYS when the retarget will use its motion: mapped, or merged into a mapped bone below it.
  const plays = (n: number) => { const st = view.source.get(n); return st === 'auto' || st === 'manual' || st === 'merged' }
  /** Source bones in `nodes` whose motion the LIVE mapping loses, by name. */
  const lostNames = (nodes: number[]): string[] =>
    nodes.filter(n => !plays(n)).map(n => group.sourceBones.find(b => b.node === n)?.name ?? `node ${n}`)
  const compatibleOf = (i: number) => group.clips[i].animatedNodes.some(plays)
  const c = view.counts
  const baked = state.destination.kind === 'bake'

  return (
    <section className='space-y-2'>
      {!single && (
        <div className='text-ui-sm text-muted truncate' title={group.files.join('\n')}>
          {group.files.length === 1 ? group.files[0] : `${group.files.length} files: ${group.files.join(', ')}`}
        </div>
      )}

      {anyIndexMode ? (
        <p className='text-ui-sm text-warning bg-warning/15 rounded px-2 py-1'>
          This model has no stored bone names, so clips are matched by node index (only works for the same export).
          Re-import the model to enable name-based matching and retargeting.
        </p>
      ) : (
        <div className='rounded border border-control p-2 space-y-2'>
          <div className='flex items-center gap-2'>
            <SectionTitle title='Skeleton' />
            {mapping.sameRig
              ? <span className='text-ui-sm text-success-fg flex-1'>same skeleton — no retargeting needed</span>
              : <span className='text-ui-sm text-muted flex-1'>
                  {c.mapped} mapped
                  {c.merged ? ` · ${c.merged} merged` : ''}
                  {c.lost ? <span className='text-danger-fg'> · {c.lost} lost</span> : ''}
                  {c.dropped ? ` · ${c.dropped} off` : ''}
                  {c.shared ? ` · ${c.shared} sharing` : ''}
                </span>}
            <Button size='sm' variant={c.lost ? 'primary' : 'subtle'} onClick={() => onMapper(true)}
              title='See both skeletons side by side and drag bones from one to the other'>Map bones…</Button>
          </div>
          {/* Where the clips are kept: on a skeleton the project has that holds their bones, on a new one made from
              theirs, or retargeted now onto the character's. */}
          <div className='flex items-center gap-2'>
            <span className='text-ui-sm text-muted shrink-0 w-[64px]'>Store on</span>
            <Select className='flex-1' value={destinationKey(state.destination)} onChange={e => choose(e.target.value)}
              title='Where the clips are kept. On their own skeleton they retarget onto every character later linked to them; baked, they are in this character’s bones.'>
              {group.destinations.map(d => (
                <option key={destinationKey(d)} value={destinationKey(d)}>
                  {d.kind === 'existing' ? `${d.rigName} — same skeleton, already in the project`
                    : d.kind === 'new' ? 'A new skeleton'
                    : `${targetName}’s skeleton — retargeted now`}
                </option>
              ))}
            </Select>
            {state.destination.kind === 'new' && (
              <TextInput className='w-[160px]' value={state.destination.name}
                onChange={v => onEdit(s => ({ ...s, destination: { kind: 'new', name: v } }))}
                title='The new skeleton asset’s name' />
            )}
          </div>
          {baked && (
            <p className={cn(hintClass, 'text-ui-sm')}>
              No skeleton is added. The clips are converted to {targetName}’s bones, your bone mapping included, and other
              characters play them through {targetName}’s skeleton.
            </p>
          )}
          {mapperOpen && (
            <RetargetMapper
              sourceLabel={group.files.length === 1 ? group.files[0] : `${group.files.length} files`}
              targetLabel={targetName}
              sourceSkin={group.sourceSkin}
              targetSkin={targetSkin}
              mapping={mapping}
              onRemap={remap}
              onAuto={restoreAuto}
              onResetAll={() => onEdit(s => ({ ...s, mapping: group.mapping }))}
              onClose={() => onMapper(false)}
            />
          )}
        </div>
      )}

      {group.clips.length > 1 && (
        <div className='flex items-center gap-2 text-ui-sm'>
          <span className='text-muted'>{state.include.filter(Boolean).length} of {group.clips.length}</span>
          <Button size='sm' variant='ghost' onClick={() => onEdit(s => ({ ...s, include: s.include.map((_, i) => compatibleOf(i)) }))}>All</Button>
          <Button size='sm' variant='ghost' onClick={() => onEdit(s => ({ ...s, include: s.include.map(() => false) }))}>None</Button>
        </div>
      )}

      {group.clips.map((clip, i) => {
        // Recount this clip's bones against the LIVE mapping, so a fix above updates the card at once.
        const animated = clip.animatedNodes.length
        const matched = clip.animatedNodes.filter(plays).length
        const compatible = matched > 0
        const name = state.names[i] ?? ''
        return (
          <div key={i} className={`rounded border p-2 ${compatible ? 'border-control' : 'border-danger-border bg-danger/10'}`}>
            <div className='flex items-center gap-2'>
              <span title={compatible ? 'Include this clip' : 'No matching bones — cannot import'}>
                <Toggle checked={!!state.include[i]} disabled={!compatible} onChange={() => toggle(i)} />
              </span>
              <TextInput
                className='flex-1 min-w-0 font-semibold disabled:opacity-50'
                value={name}
                disabled={!compatible}
                onChange={v => rename(i, v)}
                title={`Imported as this name. Parsed from ${clip.file} as "${clip.name}".`}
              />
              <span className={`text-ui-sm px-1.5 py-0.5 rounded ${compatible ? 'bg-success/15 text-success-fg' : 'bg-danger-surface text-danger-fg'}`}>
                {compatible ? (mapping.sameRig ? '✓ compatible' : '✓ retargeted') : '✗ incompatible'}
              </span>
            </div>
            <div className='mt-1 text-ui-sm text-muted flex gap-2'>
              <span>{matched}/{animated} bones mapped</span>
              {group.files.length > 1 && <span className='truncate text-dim' title={clip.file}>· {clip.file}</span>}
            </div>
            {/* A lost bone's curve is DROPPED at commit and the target bone silently keeps its rest pose,
                which reads as a limb rotated by a fixed amount rather than as a missing channel. Naming them
                here is the difference between noticing that in the modal and chasing it in the viewport. */}
            {compatible && matched < animated && (
              <div className='mt-1 text-ui-sm text-warning' title={lostNames(clip.animatedNodes).join(', ')}>
                {animated - matched} bone{animated - matched === 1 ? '' : 's'} not played (lost or turned off):{' '}
                {lostNames(clip.animatedNodes).slice(0, 4).join(', ')}
                {animated - matched > 4 ? `, +${animated - matched - 4} more` : ''}
              </div>
            )}
            {compatible && state.include[i] && !name.trim() && (
              <div className='mt-1 text-ui-sm text-warning'>
                A blank name imports as “clip”. Type one to keep it findable.
              </div>
            )}
            {compatible && state.include[i] && duplicated.has(name.trim().toLowerCase()) && (
              <div className='mt-1 text-ui-sm text-warning'>
                Another selected clip has this name — the second will be imported as “{name.trim()} (2)”.
              </div>
            )}
            {!compatible && (
              <div className='mt-1 text-ui-sm text-danger-fg'>
                No source bone maps to the skeleton. Press <b>Map bones…</b> above and map at least the hips.
              </div>
            )}
          </div>
        )
      })}
    </section>
  )
}
