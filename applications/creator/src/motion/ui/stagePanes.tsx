// The Motion stage split into several views of the character (View ▸ the layout menu in the viewport's corner),
// as Studio's scene editor splits its viewport: the shared split viewport (app-kit viewportPanes), with the stage
// camera as pane 0, the MAIN view -- the one the video, its backdrop, look-through, calibration and the face
// picture belong to -- and up to three more, each with its own camera: a perspective view that orbits the
// figure, or a front, side or top view that pans and zooms. The pane last pointed at is the one being edited:
// posing, the gizmos and the rig tools work in it. Map mode and looking through the video's camera take the
// single view back for as long as they last.

import { useEffect } from 'react';
import type { CameraNode, CleoEngine, Scene } from 'cleo';
import { DEFAULT_VIEW_CAMERA_PREFS, stepViewCameraOrtho } from '@cleo/app-kit/engine/viewCamera';
import { useViewportPanes, type ViewportPanes } from '@cleo/app-kit/viewportPanes/useViewportPanes';
import { usePaneView } from '@cleo/app-kit/viewportPanes/paneView';
import { applyPreset } from '@cleo/app-kit/viewportPanes/paneCameras';
import type { Orbit } from '../../core/orbit';
import { orbitInput, placeOrbit } from '../../fx/ui/fxPreview';

const STORAGE_KEY = 'cleo_creator_motion_panes';

/** Where the stage's figure is: the floor's centre and the box's size (MotionStage.bounds). */
export type StageBounds = { size: readonly [number, number, number]; floor: readonly [number, number, number] } | null | undefined;

/** The framing a pane camera starts from: the figure's middle, its height a little over an axis view's span. */
function framingOf(bounds: StageBounds) {
  const size = bounds?.size ?? [1.26, 1.8, 1.26];
  const floor = bounds?.floor ?? [0, 0, 0];
  const tall = Math.max(size[0], size[1], size[2]);
  return { centre: [floor[0], floor[1] + size[1] * 0.5, floor[2]] as [number, number, number], half: tall * 0.6, distance: tall * 2 };
}

// A perspective pane's orbit, taken from where its camera stands the first time it is navigated.
const orbits = new WeakMap<CameraNode, Orbit>();

function orbitOf(camera: CameraNode, bounds: StageBounds): Orbit {
  let o = orbits.get(camera);
  if (o) return o;
  const { centre, distance } = framingOf(bounds);
  const p = camera.worldPosition, f = camera.worldForward, r = camera.rotation;
  // The target ahead of the camera, as far as the figure is along its view.
  const along = (centre[0] - p[0]) * f[0] + (centre[1] - p[1]) * f[1] + (centre[2] - p[2]) * f[2];
  const d = along > 0.05 ? along : distance;
  o = { target: [p[0] + f[0] * d, p[1] + f[1] * d, p[2] + f[2] * d], distance: d, pitch: r[0], yaw: r[1] };
  orbits.set(camera, o);
  return o;
}

export interface StagePanes extends ViewportPanes {
  /** The view being edited, when it is not the main one: its camera. */
  editingCamera(): CameraNode | null;
  /** Frame the figure in the view being edited, when it is not the main one. False: it is the main one. */
  frameEditing(): boolean;
}

export function useStagePanes(opts: {
  instance: CleoEngine | null;
  scene: Scene | null;
  camera: CameraNode | null;
  viewportRef: React.RefObject<HTMLDivElement>;
  allowed: boolean;
  bounds: () => StageBounds;
}): StagePanes {
  const panes = useViewportPanes({
    instance: opts.instance, viewportRef: opts.viewportRef, mainScene: opts.scene, sceneKey: 'motion', allowed: opts.allowed,
    storageKey: () => STORAGE_KEY,
    mainCamera: () => opts.camera,
    mainPane0: true,
    framing: () => framingOf(opts.bounds()),
    navigate: (camera, delta, ortho, inst) => {
      if (ortho) {
        stepViewCameraOrtho(camera, delta, DEFAULT_VIEW_CAMERA_PREFS, inst.renderer.editingPaneRect?.h ?? inst.renderer.canvas.height);
        return;
      }
      const o = orbitOf(camera, opts.bounds());
      orbitInput(o, delta, 0.05);
      placeOrbit(camera, o);
    },
  });
  // The previews follow the figure as it is posed and played: the panes that redraw on change take turns.
  useEffect(() => {
    let raf = 0;
    const tick = () => { raf = requestAnimationFrame(tick); opts.instance?.renderer.markViewsDirty(); };
    if (panes.state.layout !== 'single') raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [opts.instance, panes.state.layout]);

  const editingCamera = (): CameraNode | null => {
    const active = opts.scene?.activeCamera ?? null;
    return active && active !== opts.camera ? active : null;
  };
  return {
    ...panes,
    editingCamera,
    frameEditing: () => {
      const camera = editingCamera();
      if (!camera) return false;
      const { centre, half, distance } = framingOf(opts.bounds());
      const preset = panes.state.panes[panes.state.focused]?.preset ?? 'perspective';
      applyPreset(camera, preset, centre, half, distance);
      orbits.delete(camera);
      return true;
    },
  };
}

/**
 * A box over the main view (pane 0) while the viewport is split, else over the whole viewport: what belongs to
 * the stage camera's framing (the video over the scene, its gate, the tracks, the calibration, the face picture)
 * sits inside it, so it measures and draws in that view alone.
 */
export function MainViewBox({ children }: { children: React.ReactNode }) {
  const view = usePaneView();
  const b = view.active ? view.boxes[0] : null;
  return (
    <div className='pointer-events-none absolute overflow-hidden' style={b ? { left: b.left, top: b.top, width: b.width, height: b.height } : { inset: 0 }}>
      {children}
    </div>
  );
}
