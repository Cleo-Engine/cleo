import { useSyncExternalStore } from 'react';
import type { AssetSource } from './types';

// The asset sources the running addons bring (AddonContributions.assetSources). AddonHost registers each one when
// its addon starts and unregisters it when the addon stops, so a drop of a source asset whose addon has been
// turned off finds nothing and says so, rather than reaching a stopped addon.

const sources = new Map<string, AssetSource>();
const listeners = new Set<() => void>();
let snapshot: readonly AssetSource[] = [];

function changed() {
  snapshot = [...sources.values()];
  for (const l of [...listeners]) l();
}

/** Make `source` available; the returned function takes it away again (only if it is still the one registered). */
export function registerAssetSource(source: AssetSource): () => void {
  sources.set(source.id, source);
  changed();
  return () => {
    if (sources.get(source.id) !== source) return;
    sources.delete(source.id);
    changed();
  };
}

export function assetSourceById(id: string): AssetSource | undefined {
  return sources.get(id);
}

export function assetSources(): readonly AssetSource[] {
  return snapshot;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** The registered sources, re-rendering when one comes or goes. */
export function useAssetSources(): readonly AssetSource[] {
  return useSyncExternalStore(subscribe, assetSources, assetSources);
}
