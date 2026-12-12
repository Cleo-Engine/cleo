// Studio's split viewport cameras: the shared ones (app-kit viewportPanes/paneCameras.ts), and pane 0's,
// Studio's main camera (`__editor__Camera`, which the 2D/3D switch rigs).

import type { CameraNode, Scene } from 'cleo';
import { findCamera } from '@cleo/app-kit/viewportPanes/paneCameras';

export * from '@cleo/app-kit/viewportPanes/paneCameras';

export const MAIN_CAMERA_NAME = '__editor__Camera';

/** Studio's main camera: pane 0's, and the one Simulate, the Sequencer and the 2D/3D switch use. */
export const mainCamera = (scene: Scene): CameraNode | null => findCamera(scene, MAIN_CAMERA_NAME);
