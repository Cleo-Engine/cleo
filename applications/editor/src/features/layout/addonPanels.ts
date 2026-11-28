import type { AddonManifest, AddonPanelSpec } from '../addons/types';

// The dock tabs addons bring (AddonManifest.panels). Pure, no React and no dockview, so the planner can be tested
// and DockLayout only applies what it decides.
//
// Every addon panel is one dockview component, `addonPanel`, told which addon and panel it is through its params.
// A stored layout resolves each panel through `components[name]`, so a tree saved while an addon was on still
// restores after the addon is turned off (the planner then closes the tab) or before its code has loaded (the
// tab shows a placeholder until it has). That is also why the panel set can change without LAYOUT_VERSION moving.

/** The one dockview component every addon panel is (layout/panels.tsx). */
export const ADDON_PANEL_COMPONENT = 'addonPanel';

/** What an addon panel's dockview params carry. */
export interface AddonPanelParams {
  addonId: string;
  panelId: string;
}

/** The dock panel id of an addon's panel. */
export function addonPanelId(addonId: string, panelId: string): string {
  return `addon:${addonId}:${panelId}`;
}

/** The addon and panel a dock panel id names, or null when it is not an addon panel's. */
export function parseAddonPanelId(id: string): AddonPanelParams | null {
  const m = /^addon:([\w.-]+):([\w.-]+)$/.exec(id);
  return m ? { addonId: m[1], panelId: m[2] } : null;
}

export function isAddonPanelId(id: string): boolean {
  return parseAddonPanelId(id) !== null;
}

/**
 * The editor panel each dock side opens beside: a new tab joins that panel's group. It is also the panel whose
 * visibility it follows (hidden with the Logger in Play and Options, and so on).
 */
export const ADDON_DOCK_ANCHOR: Record<AddonPanelSpec['dock'], string> = {
  bottom: 'logger',
  left: 'scene',
  right: 'properties',
};

export interface WantedAddonPanel {
  readonly id: string;
  readonly addonId: string;
  readonly spec: AddonPanelSpec;
}

/** The panels of the addons that run (activeAddons), in their order. */
export function wantedAddonPanels(addons: readonly AddonManifest[]): WantedAddonPanel[] {
  return addons.flatMap(a => (a.panels ?? []).map(spec => ({ id: addonPanelId(a.id, spec.id), addonId: a.id, spec })));
}

export interface AddonPanelPlan {
  /** Tabs to open beside their anchor, inactive. */
  readonly add: WantedAddonPanel[];
  /** Tabs to close: their addon is off, or their anchor is hidden in this mode. */
  readonly close: string[];
}

/**
 * What to change so the dock holds exactly the addon tabs it should.
 *
 * - `wanted` is the panels of the addons the project has ON (from the enabled list, not from what has finished
 *   loading, so a tab is not closed, losing where the user put it, while its addon loads), or null while the
 *   project's settings are not read yet: then nothing changes.
 * - `present` is every panel id in the dock.
 * - `hidden` is what the mode hides (hiddenPanelIds): an addon tab is hidden exactly when its anchor is.
 */
export function addonPanelPlan({ wanted, present, hidden }: {
  wanted: readonly WantedAddonPanel[] | null;
  present: readonly string[];
  hidden: readonly string[];
}): AddonPanelPlan {
  if (!wanted) return { add: [], close: [] };
  const has = new Set(present);
  const hide = new Set(hidden);
  const want = new Map(wanted.map(w => [w.id, w]));
  const close: string[] = [];
  for (const id of present) {
    if (!isAddonPanelId(id)) continue;
    const w = want.get(id);
    if (!w || hide.has(ADDON_DOCK_ANCHOR[w.spec.dock])) close.push(id);
  }
  const add: WantedAddonPanel[] = [];
  for (const w of wanted) {
    const anchor = ADDON_DOCK_ANCHOR[w.spec.dock];
    if (has.has(w.id) || hide.has(anchor) || !has.has(anchor)) continue;
    add.push(w);
  }
  return { add, close };
}
