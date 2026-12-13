import { frameBox, type Orbit } from '../../core/orbit';

// Where the Motion stage's camera starts, and where Reset camera puts it back: in front of the figure and a
// little to its side, a little above, the whole figure in view.

/** The yaw the stage looks from: the front, 20° off to the side (the mannequin faces +Z). */
export const FRONT_YAW = 200;

/** The mannequin's box, for before a character's bounds are known. */
const MANNEQUIN_BOX: [number, number, number] = [1.2, 1.8, 1.2];

/**
 * The front view framing a figure's bounds (the stage's `bounds`, its rest pose), or the mannequin's without
 * them -- over `at` (x and z, world) when given: where the figure has walked to on the frame shown.
 */
export function homeOrbit(bounds?: { size: readonly [number, number, number]; floor: readonly [number, number, number] } | null,
                          at?: readonly [number, number] | null): Orbit {
  const size = bounds?.size ?? MANNEQUIN_BOX;
  const floor: [number, number, number] = [at?.[0] ?? bounds?.floor[0] ?? 0, bounds?.floor[1] ?? 0, at?.[1] ?? bounds?.floor[2] ?? 0];
  return frameBox(size, FRONT_YAW, floor);
}
