// What the Add palettes remember of the person using them: the elements added lately (Recent) and the ones pinned
// (Favourites). A person's habits, not the project's, so per machine in localStorage, unscoped like the palette's
// remembered category (utils/lsScope.ts). Both palettes share the lists; each shows what it offers of them.

import { useSyncExternalStore } from 'react';

const RECENT_KEY = 'cleo.addnew.recent';
const FAVOURITES_KEY = 'cleo.addnew.favourites';

/** How many ids Recent keeps. More than it shows (8), so an item the palette does not offer here keeps its place. */
export const RECENT_KEEP = 24;

export interface AddPrefs {
  /** Item ids, most recently added first. */
  recent: readonly string[];
  /** Item ids, in the order they were pinned. */
  favourites: readonly string[];
}

/** Add items whose id changed, so a pin or a recent add made before still finds its item. */
const RENAMED_ITEMS: Readonly<Record<string, string>> = { playerSpawn: 'startPoint' };

/** An id list from storage; anything else (an old format, a hand edit) reads as none. */
export function parseIdList(raw: string | null): string[] {
  try {
    const v = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(v)) return [];
    const ids = v.filter((id): id is string => typeof id === 'string' && id.length > 0).map(id => RENAMED_ITEMS[id] ?? id);
    return [...new Set(ids)];
  } catch {
    return [];
  }
}

/** `list` with `id` moved (or put) first, at most `keep` long. */
export function pushRecent(list: readonly string[], id: string, keep = RECENT_KEEP): string[] {
  return [id, ...list.filter(other => other !== id)].slice(0, keep);
}

/** `list` without `id` if it holds it, else with `id` added last. */
export function toggleId(list: readonly string[], id: string): string[] {
  return list.includes(id) ? list.filter(other => other !== id) : [...list, id];
}

const listeners = new Set<() => void>();
// One object per change: useSyncExternalStore compares snapshots by identity, and a fresh one per read loops.
let cached: AddPrefs | null = null;

function read(key: string): string[] {
  try { return parseIdList(localStorage.getItem(key)); } catch { return []; }
}

export function getAddPrefs(): AddPrefs {
  if (!cached) cached = { recent: read(RECENT_KEY), favourites: read(FAVOURITES_KEY) };
  return cached;
}

function write(patch: Partial<AddPrefs>): void {
  cached = { ...getAddPrefs(), ...patch };
  try {
    if (patch.recent) localStorage.setItem(RECENT_KEY, JSON.stringify(patch.recent));
    if (patch.favourites) localStorage.setItem(FAVOURITES_KEY, JSON.stringify(patch.favourites));
  } catch { /* lasts until reload */ }
  for (const listener of listeners) listener();
}

/**
 * An element was added by the person: from a palette, an Add menu, a drop or the command palette. Not by the agent,
 * whose adds are not this person's habit.
 */
export function noteAdded(id: string): void {
  write({ recent: pushRecent(getAddPrefs().recent, id) });
}

export function forgetRecent(id: string): void {
  write({ recent: getAddPrefs().recent.filter(other => other !== id) });
}

export function toggleFavourite(id: string): void {
  write({ favourites: toggleId(getAddPrefs().favourites, id) });
}

export function subscribeAddPrefs(listener: () => void): () => void {
  listeners.add(listener);
  // Another Studio window (a popped-out panel) writes the same keys.
  const onStorage = (e: StorageEvent) => {
    if (e.key === RECENT_KEY || e.key === FAVOURITES_KEY) { cached = null; listener(); }
  };
  window.addEventListener('storage', onStorage);
  return () => { listeners.delete(listener); window.removeEventListener('storage', onStorage); };
}

export function useAddPrefs(): AddPrefs {
  return useSyncExternalStore(subscribeAddPrefs, getAddPrefs, getAddPrefs);
}
