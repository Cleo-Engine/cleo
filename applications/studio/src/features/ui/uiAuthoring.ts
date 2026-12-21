import { useSyncExternalStore } from 'react'
import type { UIForcedState } from './uiSync'

// UI mode's authoring state, Studio's own and never the application's: elements hidden in the editor (H in UI mode),
// looks forced for a preview (the inspector's Preview state), and the pointer preview (the toolbar's switch). None of
// it is saved or undone: an element hidden here keeps its saved visibility, which is what the application shows.
// Cleared when the document being edited changes.

export interface UIAuthoringState {
  /** Elements hidden in the editor only. */
  hidden: ReadonlySet<string>
  /** Looks forced on buttons and focusable elements. */
  forced: ReadonlyMap<string, UIForcedState>
  /** The pointer is previewed: interactive elements light up and press as in the application, and clicks do not select. */
  preview: boolean
  /** Moves on every change. */
  version: number
}

let state: UIAuthoringState = { hidden: new Set(), forced: new Map(), preview: false, version: 0 }
const listeners = new Set<() => void>()

function commit(next: Omit<UIAuthoringState, 'version'>): void {
  state = { ...next, version: state.version + 1 }
  listeners.forEach(l => l())
}

export const uiAuthoring = {
  subscribe(listener: () => void): () => void {
    listeners.add(listener)
    return () => { listeners.delete(listener) }
  },
  getSnapshot(): UIAuthoringState { return state },

  /** Hide the elements in the editor, or show them when all are hidden already. Returns whether they are hidden now. */
  toggleHidden(ids: readonly string[]): boolean {
    if (!ids.length) return false
    const hide = !ids.every(id => state.hidden.has(id))
    const hidden = new Set(state.hidden)
    for (const id of ids) { if (hide) hidden.add(id); else hidden.delete(id) }
    commit({ ...state, hidden })
    return hide
  },
  /** Show again everything hidden in the editor. Returns how many were. */
  showAll(): number {
    const n = state.hidden.size
    if (n) commit({ ...state, hidden: new Set() })
    return n
  },
  /** Force a look on an element, or `null` for none. */
  setForced(id: string, look: UIForcedState | null): void {
    if ((state.forced.get(id) ?? null) === look) return
    const forced = new Map(state.forced)
    if (look) forced.set(id, look); else forced.delete(id)
    commit({ ...state, forced })
  },
  setPreview(on: boolean): void {
    if (state.preview !== on) commit({ ...state, preview: on })
  },
  /** A new document: nothing hidden, nothing forced, no preview. */
  reset(): void {
    if (state.hidden.size || state.forced.size || state.preview) commit({ hidden: new Set(), forced: new Map(), preview: false })
  },
}

export function useUIAuthoring(): UIAuthoringState {
  return useSyncExternalStore(uiAuthoring.subscribe, uiAuthoring.getSnapshot)
}
