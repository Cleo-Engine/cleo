import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';
import {
  OPTIONS_DOCK_KEY_PREFIX, clearOptionsDockKeys, optionsDockKey, sectionDiff, sectionPanelId, sectionValueOf,
} from '../src/layout/optionsDockModel';
import { isOwnDrop } from '../src/layout/dockDrops';

// The Options panels' sections docked inside each panel (layout/OptionsDock.tsx). The dock itself needs a DOM; these
// are the rules it is made of, and the wiring that keeps a section inside its panel, checked in the source.

const read = (...p: string[]) => readFileSync(join(__dirname, '..', 'src', ...p), 'utf-8').replace(/\r\n/g, '\n');

describe('section ids', () => {
  it('are prefixed by their panel, and read back only for that panel', () => {
    expect(sectionPanelId('project', 'general')).toBe('project.general');
    expect(sectionValueOf('project', 'project.uiTheme')).toBe('uiTheme');
    expect(sectionValueOf('project', 'engine.renderer')).toBeNull();
    expect(sectionValueOf('project', 'project.')).toBeNull();
    expect(sectionValueOf('project', 'projectSettings')).toBeNull();
    expect(sectionValueOf('project', undefined)).toBeNull();
  });
});

describe('a stored arrangement against the sections there are now', () => {
  it('gains the sections added since, in panel order, and loses the retired ones', () => {
    const wanted = ['p.general', 'p.publish', 'p.netsync', 'p.text'];
    expect(sectionDiff(['p.publish', 'p.general', 'p.old'], wanted)).toEqual({ add: ['p.netsync', 'p.text'], remove: ['p.old'] });
    expect(sectionDiff(wanted, wanted)).toEqual({ add: [], remove: [] });
    expect(sectionDiff([], wanted)).toEqual({ add: wanted, remove: [] });
  });
});

describe('Reset Layout', () => {
  it('forgets every panel\'s arrangement and nothing else', () => {
    const store = new Map<string, string>([
      [optionsDockKey('engine'), '{}'], [optionsDockKey('project'), '{}'], ['cleo_dock_layout_v1', '{}'], ['other', 'x'],
    ]);
    const storage = {
      get length() { return store.size; },
      key: (i: number) => [...store.keys()][i] ?? null,
      removeItem: (k: string) => { store.delete(k); },
    };
    expect(clearOptionsDockKeys(storage)).toBe(2);
    expect([...store.keys()]).toEqual(['cleo_dock_layout_v1', 'other']);
    expect(optionsDockKey('editor').startsWith(OPTIONS_DOCK_KEY_PREFIX)).toBe(true);
  });
});

describe('a section stays inside its panel', () => {
  it('takes only drops dragged from its own dock', () => {
    const inner = { id: 'dv-2' };
    expect(isOwnDrop(inner, { viewId: 'dv-2' })).toBe(true);
    expect(isOwnDrop(inner, { viewId: 'dv-1' })).toBe(false);
    // Not a panel (a file, an asset dragged in): the dock's own handlers decide.
    expect(isOwnDrop(inner, undefined)).toBe(true);
  });

  it('refuses every foreign drop, saves no arrangement measured while hidden, floats only within the dock', () => {
    const shell = read('layout', 'DockShell.tsx');
    expect(shell).toContain('api.onWillDrop(e => { if (!isOwnDrop(api, e.getData())) e.preventDefault(); })');
    expect(shell).toMatch(/if \(api\.width > 0 && api\.height > 0\) saveDockLayout\(storageKey, version, api\.toJSON\(\)\);/);
    const dock = read('layout', 'OptionsDock.tsx');
    expect(dock).toContain("floatingGroupBounds='boundedWithinViewport'");
    expect(dock).toContain('anchorPanel={null}');
  });

  it('follows the panel\'s page store both ways, and rebuilds on Reset Layout', () => {
    const dock = read('layout', 'OptionsDock.tsx');
    expect(dock).toMatch(/api\.onDidActivePanelChange\(e => \{\s+const value = sectionValueOf\(panel, e\.panel\?\.id\);\s+if \(value\) setOptionsPage\(panel, value\);/);
    expect(dock).toContain('const offStore = subscribeOptionsPages(bringUp);');
    expect(dock).toContain('key={generation}');
    // A section is on screen when its panel is and its own tab is up: what Performance and the Input preview read.
    expect(dock).toContain('<OptionSectionVisibleContext.Provider value={state.visible && selected}>');
  });
});

describe('the Options frame', () => {
  it('has no page switcher left, and marks a page shown only while its section is on screen', () => {
    const shell = read('ui', 'OptionsShell.tsx');
    expect(shell).not.toContain('SegmentedControl');
    expect(shell).toMatch(/export function useMarkOptionPageShown\(id: string\): void \{\s+const visible = useOptionSectionVisible\(\)\s+React\.useEffect\(\(\) => \{\s+if \(!visible\) return/);
  });
});
