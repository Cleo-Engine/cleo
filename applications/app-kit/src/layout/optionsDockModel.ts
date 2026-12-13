// The pure side of the Options panels' section docks (layout/OptionsDock.tsx): their ids, where their arrangement is
// kept, and how a stored arrangement is brought up to the sections there are now.

/** Bumped when a stored arrangement can no longer be read; added or retired sections do not need it (sectionDiff). */
export const OPTIONS_DOCK_VERSION = 1;
export const OPTIONS_DOCK_KEY_PREFIX = 'cleo_options_sections_v1:';

/** Where a panel's arrangement is kept (localStorage, this machine: how the user likes the panel laid out). */
export const optionsDockKey = (panel: string) => `${OPTIONS_DOCK_KEY_PREFIX}${panel}`;

/** A section's dock id: prefixed by its panel, so it is never one of Studio's own panel ids. */
export const sectionPanelId = (panel: string, value: string) => `${panel}.${value}`;

/** The section a dock id names, or null for one that is not this panel's. */
export function sectionValueOf(panel: string, id: string | undefined | null): string | null {
  return id && id.startsWith(`${panel}.`) && id.length > panel.length + 1 ? id.slice(panel.length + 1) : null;
}

/**
 * What a restored arrangement needs to match the sections there are now: the ones it lacks (added since it was
 * saved), in their panel order, and the ones it holds that no longer exist.
 */
export function sectionDiff(present: readonly string[], wanted: readonly string[]): { add: string[]; remove: string[] } {
  const have = new Set(present);
  const want = new Set(wanted);
  return { add: wanted.filter(id => !have.has(id)), remove: present.filter(id => !want.has(id)) };
}

/** Forget every panel's stored arrangement in `storage`; returns how many were dropped. Other keys are left alone. */
export function clearOptionsDockKeys(storage: Pick<Storage, 'length' | 'key' | 'removeItem'>): number {
  let dropped = 0;
  for (let i = storage.length - 1; i >= 0; i--) {
    const key = storage.key(i);
    if (key?.startsWith(OPTIONS_DOCK_KEY_PREFIX)) { storage.removeItem(key); dropped++; }
  }
  return dropped;
}
