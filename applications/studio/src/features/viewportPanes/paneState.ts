// Studio's split viewport state: the shared pane state (app-kit viewportPanes/paneState.ts), kept per project
// under Studio's own key, and when Studio's viewport may split.

import { LS_KEYS, lsKey } from '../../utils/lsScope';
import {
  PANE_CULLING_LABELS, loadPaneState as loadFrom, savePaneState as saveTo, type PaneCullingKey, type PaneState,
} from '@cleo/app-kit/viewportPanes/paneState';

export * from '@cleo/app-kit/viewportPanes/paneState';

/** Where Studio keeps its layout: per project. */
export const paneStorageKey = (): string => lsKey(LS_KEYS.viewportPanes);

export function loadPaneState(): PaneState {
  return loadFrom(paneStorageKey());
}

export function savePaneState(state: PaneState): void {
  saveTo(paneStorageKey(), state);
}

/** The docs entry a culling switch's row shows on hover. */
export const paneCullingDoc = (key: PaneCullingKey): string => `studio/scene-authoring#culling-view::${PANE_CULLING_LABELS[key]}`;

/** The modes whose viewport may split: the scene tab's Scene mode, and Landscape mode, which brushes that same scene. */
export const PANE_MODES: readonly string[] = ['scene', 'landscape'];

/**
 * Whether the viewport may split right now: the scene tab, in its Scene or Landscape mode, viewed in 3D, outside
 * Play and Simulate, with the scene loaded. Everywhere else it is one view, and the saved layout waits.
 */
export function panesAllowed(opts: { editorMode: string; isPlayMode: boolean; viewDimension: '2D' | '3D'; isSceneReady: boolean }): boolean {
  return PANE_MODES.includes(opts.editorMode) && !opts.isPlayMode && opts.viewDimension === '3D' && opts.isSceneReady;
}
