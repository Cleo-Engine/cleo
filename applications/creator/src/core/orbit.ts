// An orbit camera's state and the framings every Creator tool starts from. Pure numbers, no engine: the
// orbit controller itself (fx/ui/fxPreview.ts installOrbitCamera) re-exports these.

/**
 * Orbit state: a target, a distance and two angles, in the engine's degrees. Optionally a roll about the view
 * axis and a vertical field of view (looking through a filmed camera, Motion's Reference); absent, the
 * camera's own up and field of view are left as they were.
 */
export interface Orbit { target: [number, number, number]; distance: number; pitch: number; yaw: number; roll?: number; fov?: number }

/**
 * An orbit that frames a box of `size` whose floor centre is `floor`, seen from the front and a little
 * above.
 */
export function frameBox(size: readonly [number, number, number], yaw = 20, floor: readonly [number, number, number] = [0, 0, 0]): Orbit {
  const extent = Math.max(size[0], size[1], size[2]);
  return { target: [floor[0], floor[1] + size[1] * 0.5, floor[2]], distance: extent * 1.9, pitch: 12, yaw };
}

/** An orbit centred on `centre` from `distance` away, keeping the current angles. */
export function frameAt(current: { pitch: number; yaw: number }, centre: readonly [number, number, number], distance: number): Orbit {
  return { target: [centre[0], centre[1], centre[2]], distance: Math.max(0.02, distance), pitch: current.pitch, yaw: current.yaw };
}
