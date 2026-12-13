import { describe, it, expect, beforeEach } from 'vitest';

// The node test environment has no localStorage; the tab session reads it at call time.
const mem = new Map<string, string>();
(globalThis as any).localStorage = {
  getItem: (k: string) => (mem.has(k) ? mem.get(k)! : null),
  setItem: (k: string, v: string) => { mem.set(k, String(v)); },
  removeItem: (k: string) => { mem.delete(k); },
  clear: () => mem.clear(),
};

import { editorModeOf, templateModeFor } from '../src/features/engineContextTypes';
import { loadTabState, saveTabState } from '../src/utils/tabState';
import { setActiveProjectId } from '../src/utils/projectScope';
import type { EditorTab } from '../src/features/EngineContext';

/**
 * A template tab has two modes of its own, Scene and UI, as the scene tab has its sub-modes. Its Scene mode is the
 * `'template'` editor mode (the template's tree, gizmo and Add palette); its UI mode is the scene tab's `'ui'`, on the
 * template's own UI. The mode is kept on the tab, so a reload brings each template tab back in the one it was left in.
 */
describe('a template tab\'s modes', () => {
  it('is the scene tab\'s sub-mode in the scene tab, the template tab\'s own in a template tab', () => {
    expect(editorModeOf({ kind: 'scene' }, 'landscape')).toBe('landscape');
    expect(editorModeOf({ kind: 'scene' }, 'ui')).toBe('ui');
    // A template tab ignores the scene tab's sub-mode.
    expect(editorModeOf({ kind: 'template' }, 'landscape')).toBe('template');
    expect(editorModeOf({ kind: 'template', templateMode: 'scene' }, 'ui')).toBe('template');
    expect(editorModeOf({ kind: 'template', templateMode: 'ui' }, 'scene')).toBe('ui');
    // Every other tab has its one mode, whatever it carries.
    expect(editorModeOf({ kind: 'material', templateMode: 'ui' }, 'ui')).toBe('material');
    expect(editorModeOf({ kind: 'script' }, 'ui')).toBe('script');
  });

  it('switches between Scene and UI only', () => {
    expect(templateModeFor('ui')).toBe('ui');
    expect(templateModeFor('scene')).toBe('scene');
    expect(templateModeFor('template')).toBe('scene');
    for (const mode of ['landscape', 'tilemap', 'options', 'material'] as const) expect(templateModeFor(mode)).toBe(null);
  });
});

describe('a template tab\'s mode across a reload', () => {
  // The session key is project-scoped.
  beforeEach(() => { mem.clear(); setActiveProjectId('test-project'); });

  it('comes back in the mode it was left in', () => {
    const tabs: EditorTab[] = [
      { id: 'scene-tab', kind: 'scene', title: 'Scene' },
      { id: 'hud', kind: 'template', title: 'HUD', templateId: 't-hud', templateMode: 'ui' },
      { id: 'player', kind: 'template', title: 'Player', templateId: 't-player', templateMode: 'scene' },
      { id: 'fresh', kind: 'template', title: 'Car', templateId: 't-car' },
    ];
    saveTabState(tabs, 'hud', 'scene');
    const back = loadTabState('scene-tab');
    expect(back.tabs.map(t => [t.id, t.templateMode])).toEqual([
      ['scene-tab', undefined], ['hud', 'ui'], ['player', 'scene'], ['fresh', undefined],
    ]);
    expect(back.activeTabId).toBe('hud');
  });

  it('drops a mode that is not one of a template tab\'s, and any on another kind of tab', () => {
    saveTabState([
      { id: 'scene-tab', kind: 'scene', title: 'Scene' },
      { id: 'bad', kind: 'template', title: 'Odd', templateId: 't-odd', templateMode: 'landscape' as any },
      { id: 'mat', kind: 'material', title: 'Stone', materialId: 'm-1', templateMode: 'ui' } as EditorTab,
    ], 'scene-tab', 'scene');
    const back = loadTabState('scene-tab');
    const bad = back.tabs.find(t => t.id === 'bad')!;
    const mat = back.tabs.find(t => t.id === 'mat')!;
    expect(bad && 'templateMode' in bad).toBe(false);
    expect(mat && 'templateMode' in mat).toBe(false);
    // The tabs themselves are kept.
    expect(back.tabs.map(t => t.id)).toEqual(['scene-tab', 'bad', 'mat']);
  });
});
