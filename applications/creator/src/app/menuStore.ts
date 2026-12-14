import type { CreatorAssetState } from '../core/useCreatorAsset';
import type { PrimaryAction } from './workspace';

// What the open app offers the Creator's menu bar (App.tsx): its saved asset (File ▸ Save as / Rename /
// Close), its output action (File ▸ the export), Undo and Redo (Edit), Frame and Reset Layout (View). The bottom bar
// (CreatorStatusBar) reads the asset's state and shows the Console from it too. The workspace an app is
// built from (workspace.tsx) publishes them here every render and clears them when it closes; the home
// page offers none.

export interface CreatorMenuSource {
  /** The app's saved-asset state (core/useCreatorAsset), when it saves assets. */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  asset?: CreatorAssetState<any>;
  primaryAction?: PrimaryAction;
  /** Further outputs, listed under the primary one (the Motion Creator's animated character). */
  moreActions?: PrimaryAction[];
  onFrame?: () => void;
  resetLayout?: () => void;
  /** Edit ▸ Undo / Redo, for an app that keeps a history (the World). */
  undo?: UndoSource;
  /** Bring one of the mode's dock panels to the front (the bottom bar's errors and warnings: the Console). */
  showPanel?: (id: string) => void;
}

export interface UndoSource {
  undo(): void;
  redo(): void;
  canUndo: boolean;
  canRedo: boolean;
  /** What the next undo / redo would revert, for the menu's tooltip. */
  undoLabel?: string;
  redoLabel?: string;
}

let current: CreatorMenuSource | null = null;
const listeners = new Set<() => void>();

export const creatorMenu = {
  subscribe(cb: () => void) { listeners.add(cb); return () => { listeners.delete(cb); }; },
  getSnapshot(): CreatorMenuSource | null { return current; },
  set(source: CreatorMenuSource | null) {
    if (source === current) return;
    current = source;
    for (const cb of [...listeners]) cb();
  },
};
