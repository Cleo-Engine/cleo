import { describe, it, expect } from 'vitest';
import {
  addonPanelId, addonPanelPlan, isAddonPanelId, parseAddonPanelId, wantedAddonPanels, ADDON_DOCK_ANCHOR,
} from '../src/features/layout/addonPanels';
import { activeAddons } from '../src/features/addons/dependencies';
import { BUILT_IN_ADDONS } from '../src/features/addons/registry';
import type { AddonManifest } from '../src/features/addons/types';

// The addons' dock tabs (AddonManifest.panels): which ones the dock opens and closes, by mode and by what the
// project has on (layout/addonPanels.ts, applied by DockLayout's syncAddonPanels).

const addon = (id: string, panels: AddonManifest['panels']): AddonManifest => ({
  id, name: id, description: '', version: '1', author: '', category: 'editor', docPage: '', defaultOn: false,
  panels, load: async () => ({ activate: () => ({}) }),
});

const browser = addon('src', [{ id: 'browser', title: 'Src', docPage: 'editor/addons', dock: 'bottom' }]);
const side = addon('side', [{ id: 'tools', title: 'Tools', docPage: 'editor/addons', dock: 'right' }]);
const ids = (w: { id: string }[]) => w.map(x => x.id);

describe('addon dock panel ids', () => {
  it('round-trip, and nothing else reads as one', () => {
    const id = addonPanelId('poly-haven', 'browser');
    expect(id).toBe('addon:poly-haven:browser');
    expect(parseAddonPanelId(id)).toEqual({ addonId: 'poly-haven', panelId: 'browser' });
    expect(isAddonPanelId('assets')).toBe(false);
    expect(isAddonPanelId('addon:x')).toBe(false);
  });
});

describe('addonPanelPlan', () => {
  const base = ['viewport', 'logger', 'assets', 'properties', 'scene'];

  it('changes nothing until the project settings are read', () => {
    expect(addonPanelPlan({ wanted: null, present: [...base, 'addon:src:browser'], hidden: [] })).toEqual({ add: [], close: [] });
  });

  it('opens a tab beside its anchor when its addon is on', () => {
    const plan = addonPanelPlan({ wanted: wantedAddonPanels([browser, side]), present: base, hidden: [] });
    expect(ids(plan.add)).toEqual(['addon:src:browser', 'addon:side:tools']);
    expect(plan.close).toEqual([]);
  });

  it('keeps a tab already in the dock, wherever the user put it', () => {
    const plan = addonPanelPlan({ wanted: wantedAddonPanels([browser]), present: [...base, 'addon:src:browser'], hidden: [] });
    expect(plan).toEqual({ add: [], close: [] });
  });

  it('closes the tab of an addon that is off, and of one no build knows', () => {
    const plan = addonPanelPlan({ wanted: [], present: [...base, 'addon:src:browser', 'addon:gone:x'], hidden: [] });
    expect(plan.close).toEqual(['addon:src:browser', 'addon:gone:x']);
  });

  it('hides a tab exactly when its anchor is hidden (Play and Options hide the Logger)', () => {
    const wanted = wantedAddonPanels([browser, side]);
    const playing = addonPanelPlan({ wanted, present: [...base, 'addon:src:browser'], hidden: ['logger', 'assets'] });
    expect(playing.close).toEqual(['addon:src:browser']);
    expect(ids(playing.add)).toEqual(['addon:side:tools']);
    expect(ADDON_DOCK_ANCHOR.bottom).toBe('logger');
  });

  it('does not open a tab whose anchor is missing from the tree', () => {
    const plan = addonPanelPlan({ wanted: wantedAddonPanels([browser]), present: ['viewport'], hidden: [] });
    expect(plan.add).toEqual([]);
  });
});

describe('the built-in addons\' tabs', () => {
  it('Poly Haven brings one bottom tab, only while it is on', () => {
    expect(ids(wantedAddonPanels(activeAddons([], BUILT_IN_ADDONS)))).toEqual([]);
    const on = wantedAddonPanels(activeAddons(['poly-haven'], BUILT_IN_ADDONS));
    expect(ids(on)).toEqual(['addon:poly-haven:browser']);
    expect(on[0].spec).toMatchObject({ title: 'Poly Haven', dock: 'bottom', renderer: 'always' });
  });
});
