import { useEffect } from 'react';
import { useDocument } from '../DocumentContext';
import { assetIdOfTab } from '../../utils/tabState';
import type { TabKind } from '../engineContextTypes';
import { draftKey, getDraft, setDraft } from './sessionDrafts';

export { draftKey } from './sessionDrafts';

/** Whether the tab editing `assetId` (of `kind`) has unsaved edits. */
export function useAssetTabDirty(kind: TabKind, assetId: string | null | undefined): boolean {
  const { tabs, dirtyTabs } = useDocument();
  if (!assetId) return false;
  const tab = tabs.find(t => t.kind === kind && assetIdOfTab(t) === assetId);
  return !!(tab && dirtyTabs[tab.id]);
}

/**
 * Keep a provider's working copy as its asset's draft (sessionDrafts.ts) while the tab editing that asset is dirty.
 *
 * `assetId` must be the id the VALUE belongs to (the working copy's own), never the active tab's: for the render
 * between a tab switch and the provider adopting the next asset the two disagree, and the outgoing copy must not
 * be filed under the incoming asset.
 */
export function useSessionDraft(kind: TabKind, assetId: string | null | undefined, value: unknown): void {
  const dirty = useAssetTabDirty(kind, assetId);
  useEffect(() => {
    if (!assetId || value == null || !dirty) return;
    setDraft(draftKey(kind, assetId), value);
  }, [kind, assetId, value, dirty]);
}

/**
 * What a provider adopts for `assetId`: the draft its tab left when it was switched away from (or that crash
 * recovery brought back), else a fresh copy of the library's. A draft exists only while its tab is dirty.
 */
export function adoptDraft<T>(kind: TabKind, assetId: string, fresh: () => T): T {
  return getDraft<T>(draftKey(kind, assetId)) ?? fresh();
}
