// Studio's split viewport: the shared hook (app-kit viewportPanes/useViewportPanes.ts) with Studio's main
// camera, its per-project storage and its camera navigation (the fly camera in perspective, its wheel zooming to
// the point under the cursor; pan and zoom about the cursor in an axis view; Studio's camera preferences).

import type { CleoEngine, Scene } from 'cleo';
import { stepViewCamera3D, stepViewCameraOrtho } from '@cleo/app-kit/engine/viewCamera';
import { useViewportPanes as useSharedPanes, type ViewportPanes } from '@cleo/app-kit/viewportPanes/useViewportPanes';
import { view2DContext } from '../viewport/view2D';
import { cursorZoomContext } from '../viewport/zoomPick';
import { viewCameraPrefs } from '../EngineContext';
import { paneStorageKey } from './paneState';
import { mainCamera } from './paneCameras';

export type { ViewportPanes } from '@cleo/app-kit/viewportPanes/useViewportPanes';

interface Options {
  instance: CleoEngine | null;
  viewportRef: React.RefObject<HTMLDivElement>;
  /** The open scene: the one the pane cameras live in, and only while it is the scene on screen. */
  mainScene: Scene | null;
  /** The open scene's id, which pane camera poses are stored under. */
  sceneKey: string;
  /** Whether splitting is allowed right now (`panesAllowed`). */
  allowed: boolean;
  eventEmitter: { on(event: string, fn: (...args: any[]) => void): void; off(event: string, fn: (...args: any[]) => void): void };
}

export function useViewportPanes(options: Options): ViewportPanes {
  return useSharedPanes({
    ...options,
    storageKey: paneStorageKey,
    mainCamera,
    navigate: (camera, delta, ortho, inst) => {
      if (ortho) {
        // The wheel zooms about the cursor, as the 2D view does (view2DContext reads the editing pane's rect).
        const view = view2DContext(inst, 0);
        stepViewCameraOrtho(camera, delta, viewCameraPrefs(), inst.renderer.editingPaneRect?.h ?? inst.renderer.canvas.height, view.cursor);
      }
      else stepViewCamera3D(camera, delta, viewCameraPrefs(), cursorZoomContext(inst));
    },
  });
}
