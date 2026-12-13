// Previous / next selection (Alt+← / Alt+→ by default): the selections made, in order, so a selection replaced by a
// click can be had back. Like a browser's history: going back then selecting something new drops what was ahead.

export interface SelectionEntry { ids: string[]; primary: string | null }

const LIMIT = 100
let entries: SelectionEntry[] = []
let index = -1
let replaying = false

const same = (a: SelectionEntry, b: SelectionEntry) =>
  a.primary === b.primary && a.ids.length === b.ids.length && a.ids.every((id, i) => id === b.ids[i])

/** A selection was made. An empty one is not kept: going back to "nothing" is what Esc is for. */
export function recordSelection(entry: SelectionEntry): void {
  if (replaying || !entry.ids.length) return
  if (index >= 0 && same(entries[index], entry)) return
  entries = entries.slice(0, index + 1)
  entries.push({ ids: [...entry.ids], primary: entry.primary })
  if (entries.length > LIMIT) entries = entries.slice(entries.length - LIMIT)
  index = entries.length - 1
}

/**
 * The selection one step back (-1) or forward (+1), skipping any whose nodes are all gone (`exists`), or null at
 * either end. `apply` selects it, without it being recorded again.
 */
export function stepSelection(direction: -1 | 1, exists: (id: string) => boolean,
                              apply: (entry: SelectionEntry) => void): SelectionEntry | null {
  for (let i = index + direction; i >= 0 && i < entries.length; i += direction) {
    const ids = entries[i].ids.filter(exists)
    if (!ids.length) continue
    index = i
    const entry = { ids, primary: entries[i].primary && exists(entries[i].primary!) ? entries[i].primary : ids[ids.length - 1] }
    replaying = true
    try { apply(entry) } finally { replaying = false }
    return entry
  }
  return null
}

/** Whether there is a step to take that way (the menu greys its row otherwise). */
export function canStepSelection(direction: -1 | 1): boolean {
  const i = index + direction
  return i >= 0 && i < entries.length
}

/** A new document: its history starts empty. */
export function clearSelectionHistory(): void {
  entries = []
  index = -1
}
