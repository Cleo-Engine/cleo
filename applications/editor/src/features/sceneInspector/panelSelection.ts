// The Scene panel's own selection, which can hold several nodes (Ctrl/Shift in the tree or the graph), while the
// editor's selection is one node. The menu bar's node entries and their shortcuts act on it when it holds the
// editor's selected node; otherwise on that node alone.

let ids: readonly string[] = []

/** What the Scene panel has selected (the editor's selected node among them, when it is in sync). */
export function panelSelection(): readonly string[] {
  return ids
}

export function setPanelSelection(next: readonly string[]): void {
  ids = next
}

/** The nodes an action from outside the panel acts on: the panel's selection if it holds `selected`, else `selected`. */
export function actionTargets(selected: string | null | undefined): string[] {
  if (!selected) return []
  return ids.includes(selected) ? [...ids] : [selected]
}
