import { describe, expect, it } from 'vitest';
import { FRONT_YAW, homeOrbit } from '../src/motion/ui/homeView';
import { frameBox } from '../src/core/orbit';

// Reset camera: the Motion stage's front view, framing the figure whatever the view was before.

describe('the Motion stage home view', () => {
  it('looks from the front, a little above, at the middle of the figure', () => {
    const o = homeOrbit({ size: [0.9, 1.6, 0.7], floor: [0.2, 0, -0.1] });
    expect(o.yaw).toBe(FRONT_YAW);
    expect(o.pitch).toBe(12);
    expect(o.target).toEqual([0.2, 0.8, -0.1]);
    expect(o.distance).toBeCloseTo(1.6 * 1.9, 9);
    // No roll and no lens of its own: a view looking through the video's camera is let go.
    expect(o.roll).toBeUndefined();
    expect(o.fov).toBeUndefined();
  });

  it('frames the mannequin before a figure is loaded', () => {
    expect(homeOrbit(null)).toEqual(frameBox([1.2, 1.8, 1.2], FRONT_YAW));
    expect(homeOrbit()).toEqual(homeOrbit(null));
  });

  it('frames the figure where it has walked to', () => {
    const o = homeOrbit({ size: [0.9, 1.6, 0.7], floor: [0, 0.02, 0] }, [2.5, -1]);
    [2.5, 0.82, -1].forEach((v, i) => expect(o.target[i]).toBeCloseTo(v, 9));
    expect(o.yaw).toBe(FRONT_YAW);
  });
});
