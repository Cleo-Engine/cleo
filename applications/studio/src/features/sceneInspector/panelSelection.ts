// Studio's selection SET: every selected node, which can be several (Ctrl/Shift in the Scene tree or graph, Ctrl/Shift
// click and box select in the viewport, Ctrl+A). Studio's selected node (`selectedNode`, the SELECT_NODE event) is the
// PRIMARY of the set: the one the inspector shows and the gizmo hangs on. All of the set is outlined, and node actions
// (the menus, Delete, Ctrl+D...) act on all of it.
//
// EngineProvider keeps the two in step: a SELECT_NODE for a node outside the set makes the set that node alone, and a
// null one empties it. So the way to select several is to set the list FIRST and then emit SELECT_NODE for its primary
// (`selectSet`).

/** Who changed the set: the Scene panel's own tree/graph (which need no echo), or anything else in Studio. */
export type SelectionSource = 'panel' | 'studio'

type Listener = (ids: readonly string[], source: SelectionSource) => void

let ids: readonly string[] = []
const listeners = new Set<Listener>()

/** Every selected node (Studio's selected node among them, when it is in sync). */
export function panelSelection(): readonly string[] {
  return ids
}

/** Replace the set. Listeners hear of it only when it changed. */
export function setPanelSelection(next: readonly string[], source: SelectionSource = 'panel'): void {
  if (next.length === ids.length && next.every((id, i) => id === ids[i])) return
  ids = [...next]
  for (const listener of [...listeners]) listener(ids, source)
}

/** Hear every change of the set. Returns the unsubscribe. */
export function subscribePanelSelection(listener: Listener): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

/** The nodes an action acts on: the set if it holds `selected`, else `selected` alone. */
export function actionTargets(selected: string | null | undefined): string[] {
  if (!selected) return []
  return ids.includes(selected) ? [...ids] : [selected]
}

/**
 * Select `next` (deduplicated, in order) with `primary` as Studio's selected node: the last id when not given or not
 * in the list. An empty list deselects.
 */
export function selectSet(emitter: { emit(event: string, ...args: any[]): unknown }, next: readonly string[], primary?: string | null): void {
  const unique = [...new Set(next)]
  const main = primary && unique.includes(primary) ? primary : (unique[unique.length - 1] ?? null)
  setPanelSelection(unique, 'studio')
  emitter.emit('SELECT_NODE', main)
}

/**
 * The set after a modifier click on `picked`: Ctrl/Cmd toggles it in or out, Shift adds it. The primary is the clicked
 * node, or after a toggle-out the last one left. `current` is what the click started from (the action targets).
 */
export function clickedSelection(current: readonly string[], picked: string, mode: 'toggle' | 'add'): { ids: string[]; primary: string | null } {
  if (current.includes(picked)) {
    if (mode === 'add') return { ids: [...current], primary: picked }
    const rest = current.filter(id => id !== picked)
    return { ids: rest, primary: rest[rest.length - 1] ?? null }
  }
  return { ids: [...current, picked], primary: picked }
}
