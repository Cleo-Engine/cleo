import { useMemo, useState } from 'react'
import { useCleoEngine } from '../EngineContext'
import { useAssetLibrary } from '../AssetLibraryContext'
import { useEditorSessions } from '../EditorSessionsContext'
import { useStateMachine } from './StateMachineContext'
import { useClip } from '../clip/ClipContext'
import AnimationAssetPicker from './AnimationAssetPicker'
import { writeClipDrag } from './clipDrag'
import { requestClipPlay } from '../clip/clipSelection'
import { ClipIcon } from './groupIcons'
import { useAssetDrop } from '../../utils/useAssetDrop'
import { workspaceRigIdOf } from '../../utils/animationWorkspace'
import type { StoredClip } from '../../utils/animationAssets'
import { ContextMenu, FileButton, Popover, SearchIcon, TextInput, cn, hintClass, type MenuEntry } from '@cleo/app-kit/ui'
import { promptDialog } from '@cleo/app-kit/feedback/dialogStore'

// The Clips panel: every clip a skeleton owns, in one list, on the left of the Clips, Animator and Blend Space parts.
//
// A skeleton owns its clips through the `.anim` assets linked to it (rig.animationIds), every character built on it
// playing them; a character can also carry clips of its own (embedded when it was imported), listed after them in the
// Animator. What a row does follows the part:
// - Clips: a click shows that clip in the clip player (the workspace's one Clips tab, re-pointed to its `.anim`).
// - Animator: a click plays it on the character (the transport leaves Test); drag it onto the graph for a state.
// - Blend Space: drag it onto the plot for a sample.
// Double-click opens a clip in the Clips part from anywhere; right-click for the rest (unlink, rename, delete).

export const ANIMATION_IMPORT_ACCEPT = '.gltf,.glb,.fbx,.bin,.bvh'

/** A clip's length in seconds: the last key of its longest curve. */
export function storedClipLength(clip: Pick<StoredClip, 'samplers'> & Pick<Partial<StoredClip>, 'curves'>): number {
  let end = 0
  for (const s of clip.samplers) if (s.input.length) end = Math.max(end, s.input[s.input.length - 1])
  // Named curves count too: a clip of curves alone (a face's) is as long as its last key.
  for (const c of clip.curves ?? []) if (c.input.length) end = Math.max(end, c.input[c.input.length - 1])
  return end
}

interface Row {
  key: string
  clip: string
  /** The `.anim` holding it, or undefined for a clip on the character itself. */
  animationId?: string
  assetName?: string
  length?: number
  events: number
}

export default function ClipLibrary() {
  const { activeTab, editorMode, eventEmitter, modelsOnRig } = useCleoEngine()
  const { rigs, animations, animationFields } = useAssetLibrary()
  const { enterClipEditor, importAnimationFiles, linkAnimationToRig, unlinkAnimationFromRig } = useEditorSessions()
  const machine = useStateMachine()
  const clipSession = useClip()
  const [query, setQuery] = useState('')
  const [menu, setMenu] = useState<{ x: number; y: number; row: Row } | null>(null)

  const rigId = workspaceRigIdOf(activeTab, { rigs, animations, animationFields })
  const rig = rigId ? rigs.find(r => r.id === rigId) : undefined
  const inAnimator = editorMode === 'stateMachine'

  const rows = useMemo<Row[]>(() => {
    const out: Row[] = []
    for (const id of rig?.animationIds ?? []) {
      const a = animations.find(x => x.id === id)
      if (!a) continue
      for (const c of a.clips) {
        out.push({ key: `${a.id}\u0000${c.name}`, clip: c.name, animationId: a.id, assetName: a.name, length: storedClipLength(c), events: c.events?.length ?? 0 })
      }
    }
    // The Animator's character may carry clips of its own (embedded at import), which no `.anim` holds.
    if (inAnimator && machine.target) {
      for (const a of machine.target.model.animations) {
        if (!a.assetId && !out.some(r => r.clip === a.name)) out.push({ key: `own\u0000${a.name}`, clip: a.name, events: a.events?.length ?? 0 })
      }
    }
    return out
  }, [rig?.animationIds, animations, inAnimator, machine.target])

  const { dragOver, dropProps } = useAssetDrop('text/cleo-animation', id => { if (rigId) linkAnimationToRig(rigId, id) },
    { dropEffect: 'copy', stopPropagation: true })

  if (!rig) return <div className={cn(hintClass, 'p-3')}>No skeleton: open a character’s animation to see its clips.</div>

  const q = query.trim().toLowerCase()
  const shown = q ? rows.filter(r => r.clip.toLowerCase().includes(q) || r.assetName?.toLowerCase().includes(q)) : rows

  // What is "current": the clip on screen in the Clips part; the clips the selected state plays in the Animator.
  const sel = machine.selection
  const selectedState = inAnimator && sel?.kind === 'state' ? machine.sm.states.find(s => s.name === sel.name) : undefined
  const isCurrent = (r: Row) => editorMode === 'animation'
    ? r.animationId === clipSession.asset?.id && r.clip === clipSession.clipName
    : !!selectedState && selectedState.clipName === r.clip

  const importTarget = (inAnimator ? machine.modelId : null) ?? modelsOnRig(rig.id)[0]?.id
  const importFiles = (files: File[]) => { if (files.length) void importAnimationFiles(files, importTarget ? { modelId: importTarget } : undefined) }

  const openInClips = (r: Row) => { if (r.animationId) enterClipEditor(r.animationId, undefined, rig.id, r.clip) }
  const onClick = (r: Row) => {
    if (editorMode === 'animation') { if (!isCurrent(r)) { requestClipPlay(); openInClips(r) } }
    else if (inAnimator) eventEmitter.emit('ANIM_PREVIEW_CLIP', { clip: r.clip })
  }

  const rename = async (r: Row) => {
    const name = await promptDialog({ title: 'Rename clip', message: 'States and blend spaces that play it follow the new name.', defaultValue: r.clip,
      validate: v => (v.trim() ? null : 'Give the clip a name.') })
    if (name?.trim() && name.trim() !== r.clip) machine.renameClip(r.clip, name.trim())
  }
  const menuItems = (r: Row): MenuEntry[] => [
    ...(r.animationId ? [
      { kind: 'item' as const, label: 'Open in Clips', title: 'Play it, place its events, set its root motion', onSelect: () => openInClips(r) },
      { kind: 'item' as const, label: `Unlink “${r.assetName}”`, title: 'Every character on this skeleton stops playing its clips. The asset stays in the project.',
        onSelect: () => unlinkAnimationFromRig(rig.id, r.animationId!) },
    ] : []),
    // A clip in a linked asset is renamed in Cleo Creator or the asset; one on the character, here.
    ...(!r.animationId && inAnimator ? [
      { kind: 'item' as const, label: 'Rename…', onSelect: () => void rename(r) },
      { kind: 'item' as const, label: 'Delete', danger: true, onSelect: () => machine.deleteClip(r.clip) },
    ] : []),
  ]

  const hint = inAnimator ? 'Click to play on the character · drag onto the graph for a state'
    : editorMode === 'animationField' ? 'Drag onto the plot for a sample'
      : 'Click to play · double-click from any part to open it here'

  return (
    <div className={cn('flex h-full w-full flex-col overflow-hidden bg-surface-raised text-fg', dragOver && 'ring-2 ring-inset ring-accent/60')} {...dropProps}>
      <div className='flex items-center gap-1 border-b border-border p-1.5'>
        <div className='relative min-w-0 flex-1'>
          <span className='pointer-events-none absolute left-1.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-dim'><SearchIcon /></span>
          <TextInput className='w-full py-0.5 pl-6' value={query} onChange={setQuery} placeholder={`Search ${rows.length} clips`}
            onKeyDown={e => { if (e.key === 'Escape') setQuery('') }} />
        </div>
        <FileButton variant='ghost' size='sm' multiple accept={ANIMATION_IMPORT_ACCEPT} onFiles={importFiles}
          title='Import clips from glTF, GLB or FBX files: each is matched to this skeleton, and you check the match'>Import…</FileButton>
        <Popover trigger={<span className='text-ui'>Link…</span>} triggerClassName='px-1.5 py-0.5 rounded hover:bg-control text-muted hover:text-fg'
          title='Link an animation already in the project to this skeleton' className='w-[300px] p-1.5'>
          {() => <AnimationAssetPicker rigId={rig.id} />}
        </Popover>
      </div>

      {inAnimator && machine.target && !machine.hasBoneNames && (
        <FileButton variant='subtle' className='m-1.5 border-warning text-warning' multiple accept={ANIMATION_IMPORT_ACCEPT}
          title='This character has no bone names, so imported clips would land on the wrong bones. Load the ORIGINAL file it was imported from to add them.'
          onFiles={machine.importSkeletonNames}>
          Add bone names from file…
        </FileButton>
      )}

      <div className='min-h-0 flex-1 overflow-y-auto p-1'>
        {rows.length === 0 && (
          <p className={cn(hintClass, 'p-2')}>
            No clips yet. Import a file above, drop an animation here from Assets, or make one in Cleo Creator ▸ Motion.
          </p>
        )}
        {rows.length > 0 && shown.length === 0 && <p className={cn(hintClass, 'p-2')}>No clip matches “{query}”.</p>}
        {shown.map(r => (
          <div key={r.key} draggable
            onDragStart={e => writeClipDrag(e.dataTransfer, { clip: r.clip, animationId: r.animationId })}
            onClick={() => onClick(r)}
            onDoubleClick={() => openInClips(r)}
            onContextMenu={e => { e.preventDefault(); if (menuItems(r).length) setMenu({ x: e.clientX, y: e.clientY, row: r }) }}
            title={[r.assetName && r.assetName !== r.clip ? `In ${r.assetName}` : '', r.animationId ? '' : 'On the character itself', hint].filter(Boolean).join(' · ')}
            className={cn('group flex cursor-grab items-center gap-1.5 rounded px-1.5 py-1 text-ui active:cursor-grabbing',
              isCurrent(r) ? 'bg-accent/20 text-accent-fg' : 'hover:bg-control')}>
            <span className={cn('h-3.5 w-3.5 shrink-0', r.animationId ? 'text-dim' : 'text-warning')}><ClipIcon /></span>
            <span className='min-w-0 flex-1 truncate'>{r.clip}</span>
            {r.events > 0 && <span className='shrink-0 text-ui-xs text-highlight' title={`${r.events} event${r.events === 1 ? '' : 's'}`}>{r.events}◆</span>}
            {r.length !== undefined && <span className='shrink-0 text-ui-xs tabular-nums text-dim'>{r.length.toFixed(1)}s</span>}
          </div>
        ))}
      </div>
      <div className='shrink-0 border-t border-border px-2 py-1 text-ui-xs text-dim'>{hint}</div>

      <ContextMenu at={menu ? { x: menu.x, y: menu.y } : null} onClose={() => setMenu(null)} label={menu?.row.clip}
        items={menu ? menuItems(menu.row) : undefined} />
    </div>
  )
}

