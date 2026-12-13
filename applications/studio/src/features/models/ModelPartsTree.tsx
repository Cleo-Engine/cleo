import { useState } from 'react'
import {
  ACTIVE_TINT, Button, Hint, JOINED_DIVIDER_CLASS, JOINED_GROUP_CLASS, cn, useContextMenu, ICON_CATEGORY_TEXT,
} from '@cleo/app-kit/ui'
import { useCleoEngine } from '../EngineContext'
import { EjectIcon, IsolateIcon } from '../sceneInspector/menuIcons'
import { HiddenIcon, ModelIcon, VisibleIcon } from '../sceneInspector/nodeIcons'
import { DeleteIcon, FrameIcon } from '../topbarIcons'
import { MaterialIcon } from '../nodeInspector/sectionIcons'
import { isCovered, isPartHidden, materialKeyOf, partsSummary, samePart, savePlan, type PartMesh, type PartRef, type PartSub } from './partSelection'
import { useModelParts } from './useModelParts'

// The model tab's Parts panel, in the Scene panel's place (DockLayout keeps it in model mode; panelTitle names it):
// every mesh of the model, and every material sub-mesh of a mesh drawn in several. Selected here or in the view --
// the two stay in step, hover included -- parts are shown, hidden, framed, deleted, and saved as models of their own.

const TRIS = (n: number) => `${n.toLocaleString()} tris`

export default function ModelPartsTree() {
  const parts = useModelParts()
  const { setActiveModelLevel, modelSession, materials } = useCleoEngine()
  const menu = useContextMenu('Part')
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set())
  const { index, state, editable } = parts
  const sel = state.sel

  if (!parts.active) return null
  if (!editable) {
    return (
      <div className='p-2'>
        <Hint>LOD{modelSession?.activeLevel} is a preview of another model: its parts are edited there.</Hint>
        <Button size='sm' className='mt-2' title='Show this model’s own level (LOD0), whose parts are edited here'
          onClick={() => setActiveModelLevel(0)}>Show LOD0</Button>
      </div>
    )
  }

  const onRow = (e: React.MouseEvent, part: PartRef) => {
    // No text selection on Shift-click; the list keeps the keyboard for its keys.
    e.preventDefault()
    ;(e.currentTarget.closest('[role="tree"]') as HTMLElement | null)?.focus()
    const ctrl = e.ctrlKey || e.metaKey
    if (e.shiftKey) parts.rangeTo(part, ctrl)
    else parts.click(part, ctrl ? 'toggle' : 'replace')
  }
  const onMenu = (e: React.MouseEvent, part: PartRef) => {
    if (!isCovered(index, sel, part)) parts.click(part, 'replace')
    menu.open(e, parts.menuEntries())
  }
  const toggleOpen = (id: string) => setCollapsed(prev => {
    const next = new Set(prev)
    if (next.has(id)) next.delete(id); else next.add(id)
    return next
  })

  const plan = savePlan(index, sel)
  const summary = partsSummary(index, plan)
  const none = !sel.parts.length
  const why = none ? 'Select a part first: click it here or in the view' : undefined
  const sameMaterial = sel.primary ? materialKeyOf(index, sel.primary) : null

  const row = (part: PartRef, depth: number, body: React.ReactNode, opts: { mesh?: PartMesh; sub?: PartSub }) => {
    const selected = sel.parts.some(p => samePart(p, part))
    const covered = !selected && isCovered(index, sel, part)
    const hovered = samePart(state.hover, part)
    const hidden = isPartHidden(index, part)
    return (
      <div key={`${part.nodeId}#${part.submesh ?? '*'}`} role='treeitem' aria-selected={selected}
        className={cn('group flex items-center gap-1.5 h-6 pr-1 rounded-sm cursor-default select-none',
          selected ? ACTIVE_TINT : covered ? 'bg-accent/10' : hovered ? 'bg-control' : 'hover:bg-control')}
        style={{ paddingLeft: 4 + depth * 14 }}
        onMouseDown={e => { if (e.button === 0) onRow(e, part) }}
        onDoubleClick={() => { if (part.submesh !== undefined) parts.select({ parts: [{ nodeId: part.nodeId }], primary: { nodeId: part.nodeId } }) }}
        onContextMenu={e => onMenu(e, part)}
        onMouseEnter={() => parts.hover(part)}
        onMouseLeave={() => parts.hover(null)}>
        <span className={cn('flex-1 min-w-0 flex items-center gap-1.5', hidden && 'opacity-45')}>{body}</span>
        <span className='text-ui-xs text-dim shrink-0 tabular-nums'>
          {TRIS(opts.sub ? opts.sub.triangles : opts.mesh!.triangles)}
        </span>
        <button type='button'
          className={cn('shrink-0 w-5 h-5 flex items-center justify-center rounded text-muted hover:text-fg',
            hidden ? 'visible' : 'invisible group-hover:visible')}
          title={hidden ? 'Show this part' : 'Hide this part (in Studio only: it is still saved and shipped)'}
          onMouseDown={e => e.stopPropagation()}
          onClick={e => { e.stopPropagation(); parts.setHidden([part], !hidden) }}>
          <span className='inline-flex w-3.5 h-3.5'>{hidden ? <HiddenIcon /> : <VisibleIcon />}</span>
        </button>
      </div>
    )
  }

  const subRow = (mesh: PartMesh, sub: PartSub) => {
    const thumb = sub.materialId ? materials.find(m => m.id === sub.materialId)?.thumbnail : undefined
    return row({ nodeId: mesh.nodeId, submesh: sub.index }, mesh.depth + 1, <>
      <span className='w-3.5 h-3.5 shrink-0 rounded-sm overflow-hidden flex items-center justify-center bg-surface-sunken'>
        {thumb ? <img src={thumb} alt='' draggable={false} className='w-full h-full object-cover' />
          : <span className={cn('inline-flex w-3 h-3', ICON_CATEGORY_TEXT.geometry)}><MaterialIcon /></span>}
      </span>
      <span className='truncate text-ui text-muted' title={sub.name}>{sub.name}</span>
    </>, { sub })
  }

  const rows: React.ReactNode[] = []
  for (const mesh of index) {
    // Folded away under a collapsed mesh above it.
    let hiddenByFold = false
    for (let p = mesh.parentMeshId; p; p = index.find(m => m.nodeId === p)?.parentMeshId ?? null) if (collapsed.has(p)) { hiddenByFold = true; break }
    if (hiddenByFold) continue
    const open = !collapsed.has(mesh.nodeId)
    const hasKids = mesh.submeshes.length > 0 || index.some(m => m.parentMeshId === mesh.nodeId)
    rows.push(row({ nodeId: mesh.nodeId }, mesh.depth, <>
      <button type='button' tabIndex={-1}
        className={cn('w-3 h-3 shrink-0 flex items-center justify-center text-dim', !hasKids && 'invisible')}
        title={open ? 'Fold its parts away' : 'Show its parts'}
        onMouseDown={e => e.stopPropagation()}
        onClick={e => { e.stopPropagation(); toggleOpen(mesh.nodeId) }}>
        <svg viewBox='0 0 10 10' className={cn('w-2.5 h-2.5 transition-transform', open && 'rotate-90')} fill='currentColor'><path d='M3 1.5 7.5 5 3 8.5Z' /></svg>
      </button>
      <span className={cn('inline-flex w-3.5 h-3.5 shrink-0', ICON_CATEGORY_TEXT.geometry)}><ModelIcon /></span>
      <span className='truncate text-ui' title={mesh.name}>{mesh.name}</span>
      {mesh.submeshes.length > 0 && <span className='text-ui-xs text-dim shrink-0'>{mesh.submeshes.length} materials</span>}
    </>, { mesh }))
    if (open) for (const sub of mesh.submeshes) rows.push(subRow(mesh, sub))
  }

  const strip = (items: { title: string; icon: React.ReactNode; onClick: () => void; disabled?: boolean; active?: boolean; danger?: boolean }[]) => (
    <div className={JOINED_GROUP_CLASS}>
      {items.map((it, i) => (
        <button key={i} type='button' disabled={it.disabled} title={it.title} onClick={it.onClick}
          className={cn('flex items-center justify-center w-7 h-6 text-muted hover:bg-surface-raised hover:text-fg disabled:opacity-35 disabled:pointer-events-none',
            i > 0 && JOINED_DIVIDER_CLASS, it.active && ACTIVE_TINT, it.danger && 'hover:text-danger-fg')}>
          <span className='inline-flex w-3.5 h-3.5'>{it.icon}</span>
        </button>
      ))}
    </div>
  )

  const hideAll = none ? false : sel.parts.every(p => isPartHidden(index, p))
  return (
    <div className='flex flex-col h-full min-h-0 text-fg'>
      <div className='flex items-center gap-2 px-2 py-1.5 border-b border-border-subtle'>
        <span className='text-ui-xs text-muted flex-1 truncate'>
          {index.length} mesh{index.length === 1 ? '' : 'es'}
        </span>
        {strip([
          { title: 'Show every part of this model again', icon: <VisibleIcon />, onClick: parts.showAll, disabled: !parts.anyHidden },
          { title: state.isolated ? 'End isolation: show every part again' : 'Isolate: draw the selection alone', icon: <IsolateIcon />,
            onClick: parts.isolate, disabled: none && !state.isolated, active: state.isolated },
        ])}
      </div>

      <div role='tree' aria-multiselectable tabIndex={0}
        className='flex-1 min-h-0 overflow-y-auto p-1 outline-none focus-visible:ring-1 focus-visible:ring-accent/40'
        onKeyDown={e => {
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault()
            const flat: PartRef[] = []
            for (const m of index) { flat.push({ nodeId: m.nodeId }); if (!collapsed.has(m.nodeId)) for (const s of m.submeshes) flat.push({ nodeId: m.nodeId, submesh: s.index }) }
            const at = flat.findIndex(p => samePart(p, sel.primary))
            const next = flat[Math.max(0, Math.min(flat.length - 1, at < 0 ? 0 : at + (e.key === 'ArrowDown' ? 1 : -1)))]
            if (next) { if (e.shiftKey) parts.rangeTo(next, true); else parts.click(next, 'replace') }
            return
          }
          if (parts.handleKey(e)) { e.preventDefault(); e.stopPropagation() }
        }}
        onMouseDown={e => { if (e.target === e.currentTarget && e.button === 0 && !e.ctrlKey && !e.shiftKey) parts.deselect() }}
        onContextMenu={e => { if (e.target === e.currentTarget) menu.open(e, parts.menuEntries()) }}>
        {index.length === 0 ? <Hint className='p-1'>This model has no meshes.</Hint> : rows}
      </div>

      <div className='flex items-center gap-2 px-2 py-1.5 border-t border-border-subtle'>
        <span className='text-ui-xs text-muted flex-1 truncate'>
          {none ? 'Nothing selected' : `${sel.parts.length} selected · ${TRIS(summary.triangles)}`}
        </span>
        {strip([
          { title: none ? why! : 'New model from the selection: save it as a model of its own; this one stays as it is', icon: <ModelIcon />,
            onClick: () => parts.openSave(false), disabled: none },
          { title: parts.extractRefusal ?? 'Extract: save the selection as a new model and take it out of this one', icon: <EjectIcon />,
            onClick: () => parts.openSave(true), disabled: !!parts.extractRefusal },
          { title: none ? why! : sameMaterial ? 'Select every part drawn with this material' : 'This mesh is drawn with several materials: pick one of its sub-meshes',
            icon: <MaterialIcon />, onClick: parts.selectSameMaterial, disabled: !sameMaterial },
          { title: none ? why! : hideAll ? 'Show the selection' : 'Hide the selection', icon: hideAll ? <VisibleIcon /> : <HiddenIcon />, onClick: parts.hide, disabled: none },
          { title: none ? why! : 'Frame the selection in the view', icon: <FrameIcon />, onClick: parts.frame, disabled: none },
          { title: parts.extractRefusal ?? 'Delete the selection from this model', icon: <DeleteIcon />, onClick: parts.remove, disabled: !!parts.extractRefusal, danger: true },
        ])}
      </div>
      {menu.element}
    </div>
  )
}
