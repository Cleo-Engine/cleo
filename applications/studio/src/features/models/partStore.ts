import { useSyncExternalStore } from 'react'
import { selectSet } from '../sceneInspector/panelSelection'
import { onProjectClose } from '../../utils/projectLifecycle'
import { NO_PARTS, nodeSelectionFor, samePart, type PartRef, type PartSelection } from './partSelection'

// The model tab's part selection, per tab, outside React (like panelSelection and clothBrushStore): the Parts panel,
// the viewport's picking and hover, the outline (EngineContext) and the keys all read ONE copy.
//
// Studio's node selection follows it: `commitParts` sets the parts, then selects their nodes (partSelection.ts
// nodeSelectionFor) through `selectSet`. EngineContext's SELECT_NODE handler, which reads a node selection made
// elsewhere back into parts, lets the ones made here through as they are (`isApplyingParts`).

export interface PartTabState {
  sel: PartSelection
  /** The part under the pointer, in the viewport or the Parts panel. */
  hover: PartRef | null
  /** Where a Shift-click in the Parts panel selects from. */
  anchor: PartRef | null
  /** Shift+H's isolation is on (only the selection is drawn). */
  isolated: boolean
  /** The selection as it was when something else cleared it, for an undo's re-select to bring back. */
  stash: { sel: PartSelection; at: number } | null
}

const EMPTY: PartTabState = { sel: NO_PARTS, hover: null, anchor: null, isolated: false, stash: null }

const states = new Map<string, PartTabState>()
const listeners = new Set<() => void>()
let applying = 0

const emit = () => { for (const fn of [...listeners]) fn() }

/** A tab's state (never null: a tab with none has the empty one). */
export function getPartState(tabId: string | null | undefined): PartTabState {
  return (tabId && states.get(tabId)) || EMPTY
}

function patch(tabId: string, next: Partial<PartTabState>): void {
  const prev = getPartState(tabId)
  const merged = { ...prev, ...next }
  if ((Object.keys(next) as (keyof PartTabState)[]).every(k => prev[k] === merged[k])) return
  states.set(tabId, merged)
  emit()
}

export function subscribePartState(fn: () => void): () => void {
  listeners.add(fn)
  return () => { listeners.delete(fn) }
}

/** A tab's part state, re-rendering on every change of it. */
export function usePartState(tabId: string | null | undefined): PartTabState {
  return useSyncExternalStore(subscribePartState, () => getPartState(tabId))
}

/** Whether a tab's selection holds a sub-mesh, which the gizmo cannot move apart from its mesh (re-renders on a change of that alone). */
export function usePartGizmoOff(tabId: string | null | undefined): boolean {
  return useSyncExternalStore(subscribePartState, () => getPartState(tabId).sel.parts.some(p => p.submesh !== undefined))
}

/** Whether the node selection being made now comes from `commitParts` (so it is not read back into parts). */
export function isApplyingParts(): boolean {
  return applying > 0
}

/**
 * Select `next` in tab `tabId`, whose model root (the active level's) is `rootId`, and select its nodes in Studio:
 * the inspector, the gizmo and the outline follow.
 */
export function commitParts(emitter: { emit(event: string, ...args: any[]): unknown }, tabId: string, rootId: string,
                            next: PartSelection, opts: { anchor?: PartRef | null } = {}): void {
  patch(tabId, { sel: next, stash: null, ...(opts.anchor !== undefined ? { anchor: opts.anchor } : {}) })
  const nodes = nodeSelectionFor(next, rootId)
  applying++
  try {
    selectSet(emitter, nodes.ids, nodes.primary)
  } finally {
    applying--
  }
  // The same nodes as before (two sub-meshes of one mesh) send no selection change: the outline hears this instead.
  emit()
}

/**
 * Take a selection made elsewhere (EngineContext's SELECT_NODE reading a node selection back), without selecting
 * anything again. A cleared selection is kept aside for a moment, for an undo's re-select (reselectAfterRebuild).
 */
export function adoptParts(tabId: string, next: PartSelection, now = Date.now()): void {
  const prev = getPartState(tabId)
  const cleared = !next.parts.length && prev.sel.parts.length > 0
  patch(tabId, { sel: next, ...(cleared ? { stash: { sel: prev.sel, at: now } } : next.parts.length ? { stash: null } : {}) })
}

/** The part under the pointer (null for none). */
export function setPartHover(tabId: string, hover: PartRef | null): void {
  const prev = getPartState(tabId).hover
  if (hover === prev || samePart(hover, prev) || (!hover && !prev)) return
  patch(tabId, { hover })
}

export function setPartIsolated(tabId: string, isolated: boolean): void {
  patch(tabId, { isolated })
}

/** Forget a tab's parts (its tab closed, or its scene was rebuilt). */
export function resetPartState(tabId: string): void {
  if (!states.delete(tabId)) return
  emit()
}

/** Forget every tab but those in `live` (closed tabs). */
export function prunePartStates(live: Iterable<string>): void {
  const keep = new Set(live)
  let changed = false
  for (const id of [...states.keys()]) if (!keep.has(id)) { states.delete(id); changed = true }
  if (changed) emit()
}

onProjectClose(() => { states.clear(); emit() })
