import { describe, it, expect } from 'vitest';
import { mat4, vec3 } from 'gl-matrix';
import { axisEnds, lookAlongAxis, LOOK_DISTANCE } from '../src/features/viewport/viewAxes';

// The view axes gizmo: the world's axis ends as the camera sees them, and the pose that looks along one.

const round = (v: ArrayLike<number>) => Array.from(v).map(x => Math.round(x * 1000) / 1000 + 0);

describe('axis ends', () => {
  it('a camera looking down -Z sees +X right, +Y up and +Z toward it, nearest drawn last', () => {
    const ends = axisEnds(mat4.create());
    const at = (axis: number, sign: number) => ends.find(e => e.axis === axis && e.sign === sign)!;
    expect([at(0, 1).x, at(0, 1).y]).toEqual([1, -0]);
    expect([at(1, 1).x, at(1, 1).y]).toEqual([0, -1]);
    expect(ends[ends.length - 1]).toMatchObject({ axis: 2, sign: 1 });
    expect(ends[0]).toMatchObject({ axis: 2, sign: -1 });
  });

  it('follows the camera round', () => {
    // Looking from +X toward the origin: +Z is on the right, +X toward the camera.
    const view = mat4.lookAt(mat4.create(), [10, 0, 0], [0, 0, 0], [0, 1, 0]);
    const ends = axisEnds(view);
    const plusZ = ends.find(e => e.axis === 2 && e.sign === 1)!;
    expect(plusZ.x).toBeCloseTo(-1, 5);
    expect(ends[ends.length - 1]).toMatchObject({ axis: 0, sign: 1 });
  });
});

describe('looking along an axis', () => {
  const camera = { position: [0, 2, -10], forward: [0, 0, 1], yaw: 37 };

  it('from +X, round the selection at the distance the camera is from it', () => {
    const pivot = [0, 2, 0];
    const pose = lookAlongAxis(0, 1, camera, pivot);
    const forward = vec3.transformQuat(vec3.create(), [0, 0, 1], pose.quaternion);
    expect(round(forward)).toEqual([-1, 0, 0]);
    expect(round(pose.position)).toEqual([10, 2, 0]);
  });

  it('from above keeps the heading, just short of straight down; with nothing selected, round the point ahead', () => {
    const pose = lookAlongAxis(1, 1, camera, null);
    const forward = vec3.transformQuat(vec3.create(), [0, 0, 1], pose.quaternion);
    expect(forward[1]).toBeLessThan(-0.9999);
    // The heading kept: what is left of the forward points the way yaw 37 does.
    expect(Math.atan2(forward[0], forward[2]) * 180 / Math.PI).toBeCloseTo(37, 3);
    // Round the point LOOK_DISTANCE ahead, at that distance.
    const target = [0, 2, -10 + LOOK_DISTANCE];
    expect(vec3.distance(pose.position as any, target as any)).toBeCloseTo(LOOK_DISTANCE, 5);
    expect(pose.position[1]).toBeCloseTo(2 + LOOK_DISTANCE, 2);
  });
});
