// Studio's split viewport chrome: the shared one (app-kit viewportPanes/ViewportPanes.tsx) with Studio's main
// camera named on pane 0 and the culling view.

import { PaneFrames as SharedFrames } from '@cleo/app-kit/viewportPanes/ViewportPanes';
import type { ViewportPanes } from './useViewportPanes';
import { paneCullingDoc } from './paneState';

export { PaneLayoutSelect } from '@cleo/app-kit/viewportPanes/ViewportPanes';

/** A frame and a header strip over every pane while the viewport is split. */
export function PaneFrames({ panes }: { panes: ViewportPanes }) {
  return <SharedFrames panes={panes} culling={{ doc: paneCullingDoc }}
                       pane0Title='Perspective: the Studio camera. The 2D/3D switch, Simulate and the Sequencer use this one' />;
}
