// Project-scoped localStorage keys. Only what belongs to the PROJECT (panel layout, open documents) goes
// through here; what belongs to the PERSON (themes, collapsed sections, debug flags) does not.
//
// The project id is a PREFIX, never a suffix, so deleting a project is one sweep over `localStorage` for
// keys starting with `p:<id>:` and needs no inventory of key names.

import { projectPrefix, scoped } from './projectScope';

/** Per-project localStorage key names, unprefixed. */
export const LS_KEYS = {
  dockLayout: 'cleo_dock_layout_v5',
  dockBottomTab: 'cleo_dock_bottom_tab',
  editorTabs: 'cleo_studio_tabs_v1',
  /** The split viewport: layout, focused pane, each pane's camera and pose (features/viewportPanes). */
  viewportPanes: 'cleo_viewport_panes_v1',
  /** Script breakpoints (features/scriptDebugger/breakpoints.ts). */
  scriptBreakpoints: 'cleo_script_breakpoints_v1',
  /** The Studio camera's nine bookmarked views per scene or template (features/viewport/cameraBookmarks.ts). */
  cameraBookmarks: 'cleo_camera_bookmarks_v1',
  /** Script buffers written as the page went, not yet in the recovery copies (features/recovery/recoveryJournal.ts). */
  recoveryLastChance: 'cleo_recovery_last_chance_v1',
} as const;

/** The names above, for the migration that moves an existing install's keys under its Default Project. */
export const MIGRATABLE_LS_KEYS: readonly string[] = Object.values(LS_KEYS);

// Via `scoped`, so this THROWS rather than writing to a shared `p::` bucket when no project is open.
export function lsKey(name: string, projectId?: string): string {
  return scoped(name, projectId);
}

/** Every stored key belonging to a project — the delete sweep. */
export function projectLsKeys(projectId: string): string[] {
  const prefix = projectPrefix(projectId);
  const out: string[] = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key && key.startsWith(prefix)) out.push(key);
    }
  } catch { /* ignore */ }
  return out;
}

/**
 * Per-project keys Studio no longer writes, by name: `cleo_pipeline_recipes` held every WebGPU pipeline a project
 * had ever built (up to 600), and each startup built them all again before the project showed. A project now
 * builds what its scene uses (utils/sceneShaders.ts), so the lists are only taking up the origin's quota.
 */
const RETIRED_LS_KEYS: readonly string[] = ['cleo_pipeline_recipes'];

/** Remove every project's retired keys (RETIRED_LS_KEYS). Once per startup; returns how many it removed. */
export function dropRetiredLsKeys(storage: Pick<Storage, 'length' | 'key' | 'removeItem'> = localStorage): number {
  const doomed: string[] = [];
  try {
    for (let i = 0; i < storage.length; i++) {
      const key = storage.key(i);
      const name = key?.match(/^p:[^:]*:(.+)$/)?.[1];
      if (key && name && RETIRED_LS_KEYS.includes(name)) doomed.push(key);
    }
    for (const key of doomed) storage.removeItem(key);
  } catch { /* no storage: nothing to tidy */ }
  return doomed.length;
}
