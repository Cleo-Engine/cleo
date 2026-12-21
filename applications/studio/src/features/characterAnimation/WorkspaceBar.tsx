import { useMemo } from 'react'
import { useDocument } from '../DocumentContext'
import { useAssetLibrary } from '../AssetLibraryContext'
import { useEditorSessions } from '../EditorSessionsContext'
import { usePlayback } from '../PlaybackContext'
import { Button, DocHover, MenuItem, Popover, TAB_ACTIVE, TAB_BASE, cn, useDocEntry } from '@cleo/app-kit/ui'
import {
  PART_LABEL, WORKSPACE_PARTS, groupTabStrip, partOfTab, type WorkspacePart,
} from '../../utils/animationWorkspace'
import { openNewAnimatorDialog } from './newAnimatorStore'

// The Character Animation workspace's own header: one row under the tab strip, shown while any part of a
// skeleton's animation is open. It is what makes the separate editors read as ONE document — a fixed set
// of parts, in the order a character is put together: Overview (what it has, what it still needs), Clips,
// Animator, Blend Spaces, and Skeleton underneath — and one Save for everything unsaved in the workspace.

/**
 * Each part's hover card, from docs/studio/animation.md: the table of parts at the top of that page (Blend
 * Spaces finds its own section there instead, which says the same and how to make one). Written as `doc:`
 * keys so the docs coverage test checks every one of them.
 */
const PART_DOC: Record<WorkspacePart, { doc: string }> = {
  overview: { doc: 'studio/animation::Overview' },
  clips: { doc: 'studio/animation::Clips' },
  animator: { doc: 'studio/animation::Animator' },
  blendSpace: { doc: 'studio/animation::Blend Spaces' },
  motion: { doc: 'studio/animation::Motion Matching' },
  skeleton: { doc: 'studio/animation::Skeleton' },
}

/** A part's name with its docs card. A component, so each part's lookup is its own hook. */
function PartLabel({ part }: { part: WorkspacePart }) {
  const entry = useDocEntry(PART_LABEL[part], PART_DOC[part].doc)
  return <DocHover entry={entry}>{PART_LABEL[part]}</DocHover>
}

export default function WorkspaceBar() {
  const { tabs, activeTabId, setActiveTab, dirtyTabs, saveTabs, closeTabs } = useDocument()
  const { rigs, animations, animationFields, motionDatabases, animControllers } = useAssetLibrary()
  const {
    enterRigEditor, enterClipEditor, openAnimController,
    enterAnimationFieldEditor, createAnimationFieldForModel, modelsOnRig,
    enterMotionDatabaseEditor, createMotionDatabaseForRig,
  } = useEditorSessions()
  const { isPlayMode } = usePlayback()

  const workspace = useMemo(() => {
    const entry = groupTabStrip(tabs, { rigs, animations, animationFields, motionDatabases })
      .find(e => e.type === 'workspace' && e.memberIds.includes(activeTabId))
    return entry?.type === 'workspace' ? entry : null
  }, [tabs, rigs, animations, animationFields, motionDatabases, activeTabId])

  if (!workspace) return null
  const rig = rigs.find(r => r.id === workspace.rigId)
  if (!rig) return null

  const members = workspace.memberIds.map(id => tabs.find(t => t.id === id)!).filter(Boolean)
  const activeTab = tabs.find(t => t.id === activeTabId)
  const activePart = activeTab ? partOfTab(activeTab) : null
  const dirty = workspace.memberIds.filter(id => dirtyTabs[id])

  const linkedAnimations = (rig.animationIds ?? []).map(id => animations.find(a => a.id === id)).filter(Boolean) as typeof animations
  const animators = animControllers.filter(c => c.rigId === rig.id)
  const characterAnimators = members.filter(t => t.kind === 'stateMachine' && !t.controllerId)
  const fields = animationFields.filter(f => f.rigId === rig.id)
  const databases = motionDatabases.filter(d => d.rigId === rig.id)
  const previewModel = modelsOnRig(rig.id)[0]

  /** The open member for an item, if any — focusing it keeps its unsaved work instead of reopening. */
  const openMember = (pred: (t: (typeof members)[number]) => boolean) => members.find(pred)
  const focusOr = (pred: (t: (typeof members)[number]) => boolean, open: () => void) => {
    const m = openMember(pred)
    if (m) setActiveTab(m.id); else open()
  }
  const clipTab = openMember(t => t.kind === 'animation')

  /** What a plain part button does: the Overview and Skeleton are the rig tab's two views; Clips is the clip player. */
  const openPart = (part: WorkspacePart) => {
    if (part === 'overview' || part === 'skeleton') { enterRigEditor(rig.id, undefined, part); return }
    // The workspace's clip player as it was left, or on the skeleton's first clip. Which clip plays is picked in its
    // Clips list (the left rail), not here.
    if (part === 'clips') focusOr(t => t.kind === 'animation', () => { if (linkedAnimations[0]) enterClipEditor(linkedAnimations[0].id, undefined, rig.id) })
  }

  const partButton = (part: WorkspacePart, menu?: (close: () => void) => React.ReactNode) => {
    const isActive = activePart === part
    const partDirty = members.some(t => partOfTab(t) === part && dirtyTabs[t.id])
    const label = (
      <span className='flex items-center gap-1'>
        <PartLabel part={part} />
        {partDirty && <span className='text-warning text-ui-xs leading-none' title='Unsaved'>●</span>}
        {menu && <span className='text-dim text-ui-xs'>▾</span>}
      </span>
    )
    // The parts read as tabs: flat, the one in front marked by the accent's bar (app-kit ui/activeStyles.ts).
    const cls = cn('h-[26px] px-3 rounded-t-md text-ui', isActive ? TAB_ACTIVE : TAB_BASE)
    if (!menu) {
      const disabled = part === 'clips' && !linkedAnimations.length && !clipTab
      return (
        <button key={part} type='button' className={cn(cls, disabled && 'opacity-50')} disabled={disabled}
          title={disabled ? 'No clips on this skeleton yet: import some from the Overview' : undefined}
          onClick={() => openPart(part)}>
          {label}
        </button>
      )
    }
    return (
      <Popover key={part} trigger={label} triggerClassName={cls} className='min-w-[240px] max-h-[60vh] overflow-y-auto p-1'>
        {close => menu(close)}
      </Popover>
    )
  }

  const empty = (text: string) => <div className='px-2 py-1 text-ui-xs text-dim'>{text}</div>

  // The parts with more than one thing to open list them; the rest are plain buttons.
  const menus: Partial<Record<WorkspacePart, (close: () => void) => React.ReactNode>> = {
    animator: close => (
      <>
        {characterAnimators.map(t => (
          <MenuItem key={t.id} active={t.id === activeTabId} hint='This character’s own animator'
            onClick={() => { close(); setActiveTab(t.id) }}>
            {t.title}
          </MenuItem>
        ))}
        {animators.map(c => (
          <MenuItem key={c.id} active={!!openMember(t => t.kind === 'stateMachine' && t.controllerId === c.id)}
            hint='Shared by every character that uses it'
            onClick={() => { close(); focusOr(t => t.kind === 'stateMachine' && t.controllerId === c.id, () => openAnimController(c.id)) }}>
            {c.name}
          </MenuItem>
        ))}
        {!animators.length && !characterAnimators.length && empty('No animator yet.')}
        <div className='border-t border-control my-1' />
        <MenuItem onClick={() => { close(); openNewAnimatorDialog({ rigId: rig.id }) }}
          hint='From a starting point (movement, one-shots) with this skeleton’s clips, or empty'>
          + New animator…
        </MenuItem>
      </>
    ),
    blendSpace: close => (
      <>
        {fields.map(f => (
          <MenuItem key={f.id} active={!!openMember(t => t.kind === 'animationField' && t.animationFieldId === f.id)}
            onClick={() => { close(); focusOr(t => t.kind === 'animationField' && t.animationFieldId === f.id, () => enterAnimationFieldEditor(f.id)) }}>
            {f.name}
          </MenuItem>
        ))}
        {!fields.length && empty('No blend spaces yet.')}
        <div className='border-t border-control my-1' />
        <MenuItem disabled={!previewModel}
          hint={previewModel ? 'Mix this skeleton’s clips on a 1D or 2D plot' : 'Needs a character on this skeleton to preview on'}
          onClick={() => { close(); if (previewModel) createAnimationFieldForModel(previewModel.id) }}>
          + New blend space
        </MenuItem>
      </>
    ),
    motion: close => (
      <>
        {databases.map(d => (
          <MenuItem key={d.id} active={!!openMember(t => t.kind === 'motionDatabase' && t.motionDatabaseId === d.id)}
            onClick={() => { close(); focusOr(t => t.kind === 'motionDatabase' && t.motionDatabaseId === d.id, () => enterMotionDatabaseEditor(d.id)) }}>
            {d.name}
          </MenuItem>
        ))}
        {!databases.length && empty('No motion databases yet.')}
        <div className='border-t border-control my-1' />
        <MenuItem disabled={!previewModel}
          hint={previewModel ? 'Long captures of this skeleton, played by whichever frame fits where the character goes' : 'Needs a character on this skeleton to drive'}
          onClick={() => { close(); createMotionDatabaseForRig(rig.id, `${rig.name} Motion`) }}>
          + New motion database
        </MenuItem>
      </>
    ),
  }

  return (
    <div className={cn('shrink-0 h-[32px] w-full flex items-center gap-1 px-2 bg-surface border-b border-control', isPlayMode && 'opacity-60 pointer-events-none')}>
      <span className='text-ui font-medium text-fg mr-2 truncate max-w-[200px]' title={`${rig.name} — Character Animation`}>{rig.name}</span>

      {WORKSPACE_PARTS.map(part => partButton(part, menus[part]))}

      <div className='ml-auto flex items-center gap-1'>
        <Button size='sm' variant={dirty.length ? 'primary' : 'subtle'} disabled={!dirty.length}
          title={dirty.length ? `Save everything unsaved in ${rig.name}’s animation (Ctrl+S)` : 'Nothing to save'}
          onClick={() => void saveTabs(dirty, `Saving ${rig.name}`)}>
          Save{dirty.length > 1 ? ` (${dirty.length})` : ''}
        </Button>
        <Button size='sm' variant='ghost' title='Close this character’s animation'
          onClick={() => void closeTabs(workspace.memberIds, rig.name)}>Close</Button>
      </div>
    </div>
  )
}
