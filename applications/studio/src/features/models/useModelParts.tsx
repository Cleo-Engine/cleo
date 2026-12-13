import { useCallback, useEffect, useMemo, useState } from 'react'
import { CameraNode, type Node } from 'cleo'
import type { MenuEntry } from '@cleo/app-kit/ui'
import { toast } from '@cleo/app-kit/feedback/toastStore'
import { useCleoEngine } from '../EngineContext'
import { useHistory } from '../HistoryContext'
import { frameBoundsKeepingView } from '../viewport/frameNode'
import { chordLabel, matchesKey } from '../keymap/studioKeymap'
import { EjectIcon, IsolateIcon, SelectChildrenIcon } from '../sceneInspector/menuIcons'
import { HiddenIcon, ModelIcon, VisibleIcon } from '../sceneInspector/nodeIcons'
import { DeleteIcon, FrameIcon } from '../topbarIcons'
import { MaterialIcon } from '../nodeInspector/sectionIcons'
import { buildPartIndex } from './partIndex'
import { partsBounds } from './partPick'
import {
  NO_PARTS, addParts, allParts, clickPart, extractRefusal, hideToggle, invertParts, materialKeyOf, nodeSelectionFor, partsWithMaterial,
  pruneParts, rangeSelect, savePlan, wholeMeshOf, type PartIndex, type PartRef, type PartSelection,
} from './partSelection'
import { commitParts, getPartState, setPartHover, setPartIsolated, usePartState, type PartTabState } from './partStore'
import { PART_VISIBILITY_CHANGED, anyPartHidden, isolateParts, setPartsHidden, showAllParts } from './partVisibility'
import { openPartSave } from './partSaveDialog'
import type { PartRecorder } from '../engineContextTypes'

// The model tab's parts, for whatever shows or acts on them -- the Parts panel, the viewport's picking and menu, the
// keys, the sub-mesh card in Properties: the open model's index (re-read on every change of the model or of what is
// hidden), the tab's part state, and every action on the selection.

export interface ModelParts {
  /** Whether a model tab is open at all. */
  active: boolean
  tabId: string
  /** The model's own level (LOD0) is the one shown: parts can be picked and acted on. */
  editable: boolean
  index: PartIndex
  state: PartTabState
  /** The gizmo moves the selection: off while a sub-mesh is selected (it cannot move apart from its mesh). */
  gizmo: boolean
  /** Select `next` (anchor: where a Shift-click in the panel selects from). */
  select: (next: PartSelection, anchor?: PartRef | null) => void
  click: (picked: PartRef | null, mode: 'replace' | 'toggle' | 'add') => void
  /** Box select: these parts added to the selection. */
  addMany: (picked: readonly PartRef[]) => void
  rangeTo: (picked: PartRef, additive: boolean) => void
  hover: (part: PartRef | null) => void
  selectAll: () => void
  deselect: () => void
  invert: () => void
  selectSameMaterial: () => void
  selectWholeMesh: () => void
  hide: () => void
  setHidden: (parts: PartRef[], hidden: boolean) => void
  showAll: () => void
  isolate: () => void
  frame: () => void
  remove: () => void
  openSave: (extract: boolean, parts?: PartRef[]) => void
  /** Runs a part edit as one undo step of the tab (an Extract, a Delete). */
  record: PartRecorder
  /** Why Extract is refused for the selection, or null. */
  extractRefusal: string | null
  anyHidden: boolean
  menuEntries: () => MenuEntry[]
  /** The keys the Parts panel handles while it has the keyboard; true when one was. */
  handleKey: (e: KeyboardEvent | React.KeyboardEvent) => boolean
  /** The viewport's key adapter (viewport/useViewportKeys `parts`). */
  keys: { remove: () => boolean; deselect: () => boolean; hide: () => boolean; showHidden: () => boolean; isolate: () => boolean; selectAll: () => boolean }
}

const icon = (glyph: React.ReactNode) => <span className='inline-flex w-3.5 h-3.5'>{glyph}</span>

export function useModelParts(): ModelParts {
  const { activeTab, modelSession, editorScene, materials, eventEmitter, instance, deleteModelParts } = useCleoEngine()
  const history = useHistory()
  const tabId = activeTab.id
  const active = activeTab.kind === 'model' && !!modelSession
  const state = usePartState(active ? tabId : null)
  const editable = active && modelSession!.activeLevel === 0
  const rootId = modelSession ? modelSession.levelIds[modelSession.activeLevel] : ''
  const levelRoot: Node | null = active ? editorScene?.getNodeById(modelSession!.levelIds[0]) ?? null : null

  // The index is re-read after any change of the model (an extract, a rebuilt node, a material relinked) and of what
  // is hidden; neither tells React by itself.
  const [version, setVersion] = useState(0)
  useEffect(() => {
    if (!active) return
    const bump = () => setVersion(v => v + 1)
    eventEmitter.on('SCENE_CHANGED', bump)
    eventEmitter.on(PART_VISIBILITY_CHANGED, bump)
    return () => { eventEmitter.off('SCENE_CHANGED', bump); eventEmitter.off(PART_VISIBILITY_CHANGED, bump) }
  }, [eventEmitter, active])
  const index = useMemo(() => (editable ? buildPartIndex(levelRoot, materials) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [editable, levelRoot, materials, version])

  const sel = state.sel
  const gizmo = nodeSelectionFor(sel, rootId || '').gizmo

  const select = useCallback((next: PartSelection, anchor?: PartRef | null) => {
    if (!active || !rootId) return
    commitParts(eventEmitter, tabId, rootId, editable ? pruneParts(index, next) : NO_PARTS, { anchor })
  }, [active, rootId, eventEmitter, tabId, editable, index])

  // Read the state when an action runs, not when it was rendered: a key can come between a selection and a render.
  const current = () => getPartState(tabId).sel

  const record: PartRecorder = useCallback(async (label, run) => {
    await history.transaction(label, async () => { await run() })
    if (levelRoot) history.rebaseline([levelRoot])
  }, [history, levelRoot])

  const frame = () => {
    const camera = instance?.scene?.activeCamera
    if (!editorScene || !(camera instanceof CameraNode) || !camera.isEditorOwned) return
    const s = current()
    instance!.scene!.root.updateTransforms(null)
    const b = s.parts.length ? partsBounds(editorScene, s) : null
    if (b) frameBoundsKeepingView(camera, b)
  }

  const hide = () => {
    const s = current()
    if (!editorScene || !s.parts.length) return
    setPartsHidden(editorScene, s.parts, hideToggle(index, s) === 'hide', eventEmitter)
  }
  const showAll = () => {
    showAllParts(levelRoot, eventEmitter)
    setPartIsolated(tabId, false)
  }
  const isolate = () => {
    if (getPartState(tabId).isolated) { showAll(); return }
    const s = current()
    if (!editorScene || !levelRoot || !s.parts.length) return
    isolateParts(editorScene, levelRoot, index, s, eventEmitter)
    setPartIsolated(tabId, true)
  }
  const remove = () => {
    const s = current()
    if (!s.parts.length) return
    void deleteModelParts(s.parts, record).then(done => { if (done) select(NO_PARTS) })
  }
  const openSave = (extract: boolean, parts?: PartRef[]) => {
    const list = parts ?? current().parts
    if (!list.length) { toast.info('Select the parts to save first: click them in the view or in the Parts panel'); return }
    openPartSave({ parts: list, extract })
  }
  const selectSameMaterial = () => {
    const s = current()
    const key = s.primary ? materialKeyOf(index, s.primary) : null
    if (!key) return
    const parts = partsWithMaterial(index, key)
    select({ parts, primary: parts.find(p => s.primary && p.nodeId === s.primary.nodeId) ?? parts[parts.length - 1] ?? null })
  }
  const selectWholeMesh = () => {
    const s = current()
    if (!s.primary) return
    const whole = wholeMeshOf(s.primary)
    select({ parts: [...s.parts.filter(p => p.nodeId !== whole.nodeId), whole], primary: whole })
  }

  const refusal = extractRefusal(index, savePlan(index, sel))

  // Read when the menu opens, which can be right after a right-click selected what it opens on.
  const menuEntries = (): MenuEntry[] => {
    const { sel, isolated } = getPartState(tabId)
    const refusal = extractRefusal(index, savePlan(index, sel))
    const sameMaterialKey = sel.primary ? materialKeyOf(index, sel.primary) : null
    const none = !sel.parts.length
    const why = none ? 'Select a part first' : undefined
    const hiding = hideToggle(index, sel) === 'hide'
    return [
      { kind: 'item', label: 'New model from selection…', icon: icon(<ModelIcon />), disabled: none, title: why ?? 'Save the selected parts as a new model; this one stays as it is', onSelect: () => openSave(false) },
      { kind: 'item', label: 'Extract to new model…', icon: icon(<EjectIcon />), disabled: !!refusal, title: refusal ?? 'Save the selected parts as a new model and take them out of this one', onSelect: () => openSave(true) },
      { kind: 'separator' },
      { kind: 'item', label: 'Select same material', icon: icon(<MaterialIcon />), disabled: !sameMaterialKey, title: sameMaterialKey ? 'Select every part drawn with this material' : (why ?? 'This mesh is drawn with several materials: pick one of its sub-meshes'), onSelect: selectSameMaterial },
      { kind: 'item', label: 'Select whole mesh', icon: icon(<SelectChildrenIcon />), disabled: sel.primary?.submesh === undefined, title: sel.primary?.submesh === undefined ? 'A sub-mesh is not selected' : 'Select the mesh this sub-mesh is part of', onSelect: selectWholeMesh },
      { kind: 'separator' },
      { kind: 'item', label: hiding ? 'Hide' : 'Show', icon: icon(hiding ? <HiddenIcon /> : <VisibleIcon />), shortcut: chordLabel('hide'), disabled: none, title: why, onSelect: hide },
      { kind: 'item', label: isolated ? 'End isolation' : 'Isolate', icon: icon(<IsolateIcon />), shortcut: chordLabel('isolate'), disabled: none && !isolated, title: !isolated ? why : undefined, onSelect: isolate },
      { kind: 'item', label: 'Show all', icon: icon(<VisibleIcon />), shortcut: chordLabel('showHidden'), disabled: !anyPartHidden(index), title: anyPartHidden(index) ? undefined : 'Nothing of this model is hidden', onSelect: showAll },
      { kind: 'item', label: 'Frame', icon: icon(<FrameIcon />), shortcut: chordLabel('frame'), disabled: none, title: why, onSelect: frame },
      { kind: 'separator' },
      { kind: 'item', label: 'Delete', icon: icon(<DeleteIcon />), shortcut: chordLabel('delete'), danger: true, disabled: !!refusal, title: refusal ?? undefined, onSelect: remove },
    ]
  }

  const keys = {
    remove: () => { remove(); return true },
    deselect: () => { if (!current().parts.length) return false; select(NO_PARTS); return true },
    hide: () => { hide(); return true },
    showHidden: () => { showAll(); return true },
    isolate: () => { isolate(); return true },
    selectAll: () => { select(allParts(index)); return true },
  }

  const handleKey = (e: KeyboardEvent | React.KeyboardEvent): boolean => {
    const ev = ('nativeEvent' in e ? e.nativeEvent : e) as KeyboardEvent
    if (matchesKey(ev, 'selectAll')) return keys.selectAll()
    if (matchesKey(ev, 'deselect')) return keys.deselect()
    if (matchesKey(ev, 'delete')) return keys.remove()
    if (matchesKey(ev, 'hide')) return keys.hide()
    if (matchesKey(ev, 'showHidden')) return keys.showHidden()
    if (matchesKey(ev, 'isolate')) return keys.isolate()
    if (matchesKey(ev, 'frame')) { frame(); return true }
    return false
  }

  return {
    active, tabId, editable, index, state, gizmo,
    select,
    click: (picked, mode) => select(clickPart(current(), picked, mode), picked),
    addMany: picked => { const next = addParts(index, current(), picked); if (next !== current()) select(next, next.primary) },
    rangeTo: (picked, additive) => select(rangeSelect(index, current(), getPartState(tabId).anchor, picked, additive)),
    hover: part => { if (active) setPartHover(tabId, part) },
    selectAll: () => { keys.selectAll() },
    deselect: () => select(NO_PARTS),
    invert: () => select(invertParts(index, current())),
    selectSameMaterial, selectWholeMesh,
    hide,
    setHidden: (parts, hidden) => { if (editorScene) setPartsHidden(editorScene, parts, hidden, eventEmitter) },
    showAll, isolate, frame, remove, openSave,
    record,
    extractRefusal: refusal,
    anyHidden: anyPartHidden(index),
    menuEntries, handleKey, keys,
  }
}
