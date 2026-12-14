import type { EditorTab, TabKind } from '../engineContextTypes';
import { onProjectClose } from '../../utils/projectLifecycle';
import { assetIdOfTab } from '../../utils/tabState';

// The unsaved working copies of the tabs whose session lives in a provider (a texture, a sound, a face, a
// particle system...), kept by asset — not by whichever tab happens to be showing.
//
// Only the ACTIVE tab has a live provider session: switching to another tab hands the provider another asset.
// Without this, a dirty tab switched away from came back as the library's copy, still marked unsaved, its
// edits gone. A provider now adopts the draft here when its tab is dirty, and writes the draft as it edits.
//
// The same drafts are what crash recovery copies (features/recovery): a draft IS the tab's unsaved work.
// A draft lives exactly as long as its tab is dirty: EngineContext drops it when the tab comes clean (saved,
// discarded, closed).

const drafts = new Map<string, unknown>();
const listeners = new Set<(key: string) => void>();

/** Where a tab's working copy is kept: its kind and the asset it edits. */
export function draftKey(kind: TabKind, assetId: string): string {
  return `${kind}:${assetId}`;
}

/**
 * Kinds whose provider files its working copies by TAB, not by asset: an animator session edits a node's machine
 * or a controller's, and an animation field's session was always per tab. Their key's id is the tab's.
 */
const TAB_KEYED: ReadonlySet<TabKind> = new Set<TabKind>(['stateMachine', 'animationField']);

/** The draft key of what `tab` edits, or null for a tab whose working copy is not a draft (the scene, a script). */
export function draftKeyOfTab(tab: EditorTab): string | null {
  if (TAB_KEYED.has(tab.kind)) return draftKey(tab.kind, tab.id);
  const assetId = assetIdOfTab(tab);
  return assetId ? draftKey(tab.kind, assetId) : null;
}

/** A Map-shaped view of one kind's drafts, by id, for a provider that kept a Map of its own. */
export function draftMap<T>(kind: TabKind): { get(id: string): T | undefined; set(id: string, value: T): void; delete(id: string): void } {
  return {
    get: id => getDraft<T>(draftKey(kind, id)),
    set: (id, value) => setDraft(draftKey(kind, id), value),
    delete: id => dropDraft(draftKey(kind, id)),
  };
}

export function getDraft<T>(key: string): T | undefined {
  return drafts.get(key) as T | undefined;
}

export function hasDraft(key: string): boolean {
  return drafts.has(key);
}

/** Keep `value` as the tab's unsaved working copy (held by reference: providers replace, never mutate). */
export function setDraft(key: string, value: unknown): void {
  if (drafts.get(key) === value) return;
  drafts.set(key, value);
  for (const listener of [...listeners]) listener(key);
}

export function dropDraft(key: string): void {
  drafts.delete(key);
}

/** Hear every draft written: crash recovery copies the tab it belongs to. Returns the unsubscribe. */
export function onDraftChange(listener: (key: string) => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** Tests only. */
export function clearDraftsForTests(): void {
  drafts.clear();
}

onProjectClose(() => { drafts.clear(); });
