import { useSyncExternalStore } from 'react'
import { DEFAULT_PLACEMENT, type PlacementSettings } from './instancePlacement'

// What the Instanced Model tools are doing: which tool is on (InstanceTool, mounted while one is), how it places
// (remembered per machine, like the landscape brush), and which instances of which node are selected (the gizmo on
// them, useInstanceGizmo). Module-level, so the node's card, the viewport and the keys share it without a context.

/** Place: a click puts one instance down. Paint: a drag scatters them. Erase: a drag takes them away. */
export type InstanceToolKind = 'none' | 'place' | 'paint' | 'erase'

export interface InstanceToolSettings extends PlacementSettings {
  /** The Paint and Erase brush's radius, metres. */
  radius: number
  /** How many instances a Paint dab asks for per square metre. */
  density: number
  /** No two painted instances closer than this, metres (their pivots). */
  spacing: number
}

export const DEFAULT_INSTANCE_TOOL: InstanceToolSettings = { ...DEFAULT_PLACEMENT, radius: 4, density: 0.25, spacing: 1.5 }

export interface InstanceToolState {
  tool: InstanceToolKind
  settings: InstanceToolSettings
  /** The selected instances, as indices into one node's list; none for an empty list. */
  selection: { nodeId: string | null; indices: readonly number[] }
}

const STORAGE_KEY = 'cleo_instance_tool_v1'

function loadSettings(): InstanceToolSettings {
  try {
    const raw = typeof localStorage === 'undefined' ? null : localStorage.getItem(STORAGE_KEY)
    return raw ? { ...DEFAULT_INSTANCE_TOOL, ...JSON.parse(raw) } : { ...DEFAULT_INSTANCE_TOOL }
  } catch {
    return { ...DEFAULT_INSTANCE_TOOL }
  }
}

let state: InstanceToolState = { tool: 'none', settings: loadSettings(), selection: { nodeId: null, indices: [] } }
const listeners = new Set<() => void>()
let saveTimer: ReturnType<typeof setTimeout> | null = null

function emit(): void { for (const l of listeners) l() }

function persist(): void {
  if (typeof localStorage === 'undefined') return
  if (saveTimer) clearTimeout(saveTimer)
  // Debounced: a slider drag writes many times a second.
  saveTimer = setTimeout(() => {
    saveTimer = null
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state.settings)) } catch { /* quota */ }
  }, 300)
}

export function getInstanceTool(): InstanceToolState { return state }

export function subscribeInstanceTool(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

/** React binding: re-renders on every change. */
export function useInstanceTool(): InstanceToolState {
  return useSyncExternalStore(subscribeInstanceTool, getInstanceTool, getInstanceTool)
}

/** Switch tool. Turning one on drops the instance selection (the tools and the gizmo do not mix). */
export function setInstanceToolKind(tool: InstanceToolKind): void {
  if (tool === state.tool) return
  state = { ...state, tool, selection: tool === 'none' ? state.selection : { nodeId: null, indices: [] } }
  emit()
}

export function setInstanceToolSettings(patch: Partial<InstanceToolSettings>): void {
  state = { ...state, settings: { ...state.settings, ...patch } }
  persist()
  emit()
}

/** Select instances `indices` of node `nodeId` (none clears). A selection turns the placing tools off. */
export function setInstanceSelection(nodeId: string | null, indices: readonly number[]): void {
  const sorted = [...new Set(indices)].filter(i => i >= 0).sort((a, b) => a - b)
  const same = state.selection.nodeId === nodeId && sorted.length === state.selection.indices.length
    && sorted.every((v, i) => v === state.selection.indices[i])
  if (same && (sorted.length === 0 || state.tool === 'none')) return
  state = { ...state, tool: sorted.length ? 'none' : state.tool, selection: { nodeId: sorted.length ? nodeId : null, indices: sorted } }
  emit()
}

/** The selected instances of `nodeId` (none when another node's are selected). */
export function selectedInstancesOf(nodeId: string | null | undefined): readonly number[] {
  return nodeId && state.selection.nodeId === nodeId ? state.selection.indices : []
}

/** Click selection: `mode` 'only' selects the one, 'add' adds it, 'toggle' flips it. */
export function clickInstance(nodeId: string, index: number, mode: 'only' | 'add' | 'toggle'): void {
  const current = selectedInstancesOf(nodeId)
  if (mode === 'only') { setInstanceSelection(nodeId, [index]); return }
  if (mode === 'add') { setInstanceSelection(nodeId, [...current, index]); return }
  setInstanceSelection(nodeId, current.includes(index) ? current.filter(i => i !== index) : [...current, index])
}

/** For tests: back to the defaults, without touching storage. */
export function resetInstanceTool(): void {
  state = { tool: 'none', settings: { ...DEFAULT_INSTANCE_TOOL }, selection: { nodeId: null, indices: [] } }
  emit()
}
