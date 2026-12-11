// Which of the Creator's settings windows is open: Settings itself (at a section), or the Studio projects one
// asset goes to. A module store, so the menus, Home, the Assets explorer and the dialogs themselves can open them;
// SettingsHost renders them.

export type SettingsSection = 'projects' | 'graphics';

interface SettingsUi {
  /** The open Settings section; null: closed. */
  settings: SettingsSection | null;
  /** The asset whose Studio projects are being chosen; null: closed. */
  assetProjects: string | null;
}

let state: SettingsUi = { settings: null, assetProjects: null };
/** The section Settings reopens at, for this session. */
let lastSection: SettingsSection = 'projects';
const listeners = new Set<() => void>();
const set = (next: Partial<SettingsUi>) => { state = { ...state, ...next }; for (const fn of listeners) fn(); };

export const settingsUi = {
  subscribe(fn: () => void) { listeners.add(fn); return () => { listeners.delete(fn); }; },
  getSnapshot(): SettingsUi { return state; },
};

/** Open Settings, at `section` or where it was last. */
export function openSettings(section?: SettingsSection): void {
  if (section) lastSection = section;
  set({ settings: lastSection });
}
export function showSettingsSection(section: SettingsSection): void { lastSection = section; set({ settings: section }); }
export function closeSettings(): void { set({ settings: null }); }

/** Choose the Studio projects asset `id` goes to. */
export function openAssetProjects(id: string): void { set({ assetProjects: id }); }
export function closeAssetProjects(): void { set({ assetProjects: null }); }
