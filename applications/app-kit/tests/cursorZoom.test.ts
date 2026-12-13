import { describe, it, expect } from 'vitest';
import type { CameraNode } from 'cleo';
import {
  FALLBACK_DISTANCE, ZOOM_RATE, cancelCursorZoom, glideFraction, rayThrough, scaleAbout, stepCursorDolly, stepOrbitZoom,
  stepOrthoGlide, zoomPoint, zoomedDistance, type CursorZoomContext, type Vec3,
} from '../src/engine/cursorZoom';
import { orthoPointAt, zoomOrthoAt } from '../src/engine/viewCamera';

// The wheel zoom to the cursor: it heads for the point under the cursor by a share of the distance, so it slows as it
// closes in and never passes the point; the point stays under the cursor; each step eases in over a few frames; and
// the orthographic and orbit views zoom the same way.

/** A perspective camera at `pos` looking down -Z (screen right +X, up +Y). */
function perspCam(pos: Vec3 = [0, 0, 10]): CameraNode {
  const viewMatrix = new Float32Array(16);
  viewMatrix[0] = 1; viewMatrix[5] = 1; viewMatrix[10] = 1; viewMatrix[15] = 1;
  const node: any = {
    camera: { fov: 60, ratio: 16 / 9, near: 0.1, far: 1000, viewMatrix },
    position: [...pos],
    setPosition(p: ArrayLike<number>) { node.position = [p[0], p[1], p[2]]; return node; },
  };
  return node as CameraNode;
}

const dist = (a: ArrayLike<number>, b: ArrayLike<number>) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const unit = (a: ArrayLike<number>, b: ArrayLike<number>): Vec3 => {
  const d = dist(a, b);
  return [(b[0] - a[0]) / d, (b[1] - a[1]) / d, (b[2] - a[2]) / d];
};

/** A context whose pick finds `point`, with the cursor at `cursor` and a clock the test moves. */
function ctx(point: Vec3 | null, cursor: [number, number] | null = null, animate = false): CursorZoomContext & { t: number } {
  const c = {
    t: 0, cursor, animate,
    pick: () => point,
    now: () => c.t,
  };
  return c;
}

describe('the ray through the cursor', () => {
  it('is the view direction at the centre and leans toward a corner', () => {
    const cam = perspCam();
    expect(Array.from(rayThrough(cam, [0, 0]))).toEqual([0, 0, -1]);
    const d = rayThrough(cam, [1, 1]);
    expect(d[0]).toBeGreaterThan(0);
    expect(d[1]).toBeGreaterThan(0);
    // At the top edge the ray rises half the field of view.
    const up = rayThrough(cam, [0, 1]);
    expect(Math.atan2(up[1], -up[2]) * 180 / Math.PI).toBeCloseTo(30, 4);
  });
});

describe('where a zoom aims', () => {
  it('at what the pick finds, else the ground ahead and below, else a point ahead', () => {
    expect(zoomPoint([0, 5, 0], [0, 0, -1], () => [1, 2, 3], 1000)).toEqual([1, 2, 3]);
    const ground = zoomPoint([0, 5, 0], unit([0, 5, 0], [0, 0, -5]), () => null, 1000);
    expect(ground[1]).toBeCloseTo(0, 6);
    expect(ground[2]).toBeCloseTo(-5, 6);
    expect(zoomPoint([0, 5, 0], [0, 1, 0], () => null, 1000)).toEqual([0, 5 + FALLBACK_DISTANCE, 0]);
  });

  it('scales the distance by a share a notch, both ways, within its limits', () => {
    expect(zoomedDistance(10, -100, 0.1, 1000)).toBeCloseTo(10 * Math.exp(-100 * ZOOM_RATE), 9);
    expect(zoomedDistance(zoomedDistance(10, -100, 0.1, 1000), 100, 0.1, 1000)).toBeCloseTo(10, 9);
    expect(zoomedDistance(0.2, -10000, 0.15, 1000)).toBe(0.15);
    expect(zoomedDistance(900, 10000, 0.15, 1000)).toBe(1000);
  });
});

describe('the 3D zoom to the cursor', () => {
  it('closes in by a share of the distance and never passes the point', () => {
    const cam = perspCam();
    const c = ctx([0, 0, 0]);
    stepCursorDolly(cam, 1 / 60, -100, c);
    expect(dist(cam.position, [0, 0, 0])).toBeCloseTo(10 * Math.exp(-100 * ZOOM_RATE), 6);
    for (let i = 0; i < 200; i++) { c.t += 1000; stepCursorDolly(cam, 1 / 60, -100, c); }
    expect(cam.position[2]).toBeGreaterThan(0);
    expect(dist(cam.position, [0, 0, 0])).toBeGreaterThanOrEqual(0.1 * 1.5 - 1e-9);
    cancelCursorZoom(cam);
  });

  it('keeps the point under the cursor: the camera moves along the line to it', () => {
    const cam = perspCam([2, 3, 10]);
    const cursor: [number, number] = [0.5, -0.3];
    const dir = rayThrough(cam, cursor);
    const point: Vec3 = [2 + dir[0] * 7, 3 + dir[1] * 7, 10 + dir[2] * 7];
    stepCursorDolly(cam, 1 / 60, -300, ctx(point, cursor));
    const now = unit(cam.position, point);
    for (let i = 0; i < 3; i++) expect(now[i]).toBeCloseTo(dir[i], 6);
    expect(dist(cam.position, point)).toBeLessThan(7);
    cancelCursorZoom(cam);
  });

  it('eases in over a few frames, then stops', () => {
    const cam = perspCam();
    const c = ctx([0, 0, 0], null, true);
    stepCursorDolly(cam, 1 / 60, -100, c);
    const target = 10 * Math.exp(-100 * ZOOM_RATE);
    const first = dist(cam.position, [0, 0, 0]);
    expect(first).toBeLessThan(10);
    expect(first).toBeGreaterThan(target);
    expect(10 - first).toBeCloseTo((10 - target) * glideFraction(1 / 60, true), 6);
    for (let i = 0; i < 120; i++) stepCursorDolly(cam, 1 / 60, 0, c);
    expect(dist(cam.position, [0, 0, 0])).toBeCloseTo(target, 3);
  });

  it('adds a notch to where a zoom is headed, not to where it has got to', () => {
    const cam = perspCam();
    const c = ctx([0, 0, 0], [0, 0], true);
    stepCursorDolly(cam, 1 / 60, -100, c);
    c.t += 16;
    stepCursorDolly(cam, 1 / 60, -100, c);
    for (let i = 0; i < 200; i++) stepCursorDolly(cam, 1 / 60, 0, c);
    expect(dist(cam.position, [0, 0, 0])).toBeCloseTo(10 * Math.exp(-200 * ZOOM_RATE), 3);
  });

  it('comes back out by the same steps', () => {
    const cam = perspCam();
    const c = ctx([0, 0, 0]);
    for (let i = 0; i < 5; i++) { c.t += 1000; stepCursorDolly(cam, 1 / 60, -100, c); }
    for (let i = 0; i < 5; i++) { c.t += 1000; stepCursorDolly(cam, 1 / 60, 100, c); }
    expect(dist(cam.position, [0, 0, 0])).toBeCloseTo(10, 6);
    cancelCursorZoom(cam);
  });

  it('drops a zoom under way when the view is turned, panned or flown', () => {
    const cam = perspCam();
    const c = ctx([0, 0, 0], null, true);
    stepCursorDolly(cam, 1 / 60, -400, c);
    const at = cam.position[2];
    stepCursorDolly(cam, 1 / 60, 0, c, true);
    expect(cam.position[2]).toBe(at);
    stepCursorDolly(cam, 1 / 60, 0, c);
    expect(cam.position[2]).toBe(at);
  });
});

describe('the orthographic zoom to the cursor', () => {
  function orthoCam(half: number): CameraNode {
    const viewMatrix = new Float32Array(16);
    viewMatrix[0] = 1; viewMatrix[5] = 1; viewMatrix[10] = 1;
    const node: any = {
      camera: { top: half, bottom: -half, left: -half, right: half, ratio: 1.5, viewMatrix },
      position: [0, 0, 10],
      setPosition(p: ArrayLike<number>) { node.position = [p[0], p[1], p[2]]; return node; },
    };
    return node as CameraNode;
  }

  it('eases the view height to its target, the point under the cursor staying put', () => {
    const cam = orthoCam(5);
    const cursor: [number, number] = [0.4, -0.6];
    const before = orthoPointAt(cam, cursor);
    stepOrthoGlide(cam, 1 / 60, -200, cursor, zoomOrthoAt, 0.2, true);
    const span = () => cam.camera.top - cam.camera.bottom;
    expect(span()).toBeLessThan(10);
    expect(span()).toBeGreaterThan(10 * Math.exp(-200 * ZOOM_RATE));
    for (let i = 0; i < 200; i++) stepOrthoGlide(cam, 1 / 60, 0, cursor, zoomOrthoAt, 0.2, true);
    expect(span()).toBeCloseTo(10 * Math.exp(-200 * ZOOM_RATE), 3);
    const after = orthoPointAt(cam, cursor);
    for (let i = 0; i < 3; i++) expect(after[i]).toBeCloseTo(before[i], 5);
  });

  it('keeps the frustum open', () => {
    const cam = orthoCam(1);
    for (let i = 0; i < 100; i++) stepOrthoGlide(cam, 1 / 60, -1000, null, zoomOrthoAt, 0.2, false);
    expect(cam.camera.top - cam.camera.bottom).toBeGreaterThanOrEqual(0.2 - 1e-9);
  });
});

describe('the orbit zoom to the cursor', () => {
  it('scales the camera and its centre about the point together', () => {
    const cam = perspCam([0, 0, 10]);
    const key = {};
    const pose = { target: [0, 0, 0] as Vec3, distance: 10 };
    const point: Vec3 = [1, 0.5, 2];
    const eye: Vec3 = [0, 0, 10];
    expect(stepOrbitZoom(key, cam, pose, eye, 1 / 60, -100, ctx(point), 0.01)).toBe(true);
    const s = Math.exp(-100 * ZOOM_RATE);
    expect(pose.distance).toBeCloseTo(10 * s, 6);
    const expected = scaleAbout([0, 0, 0], point, s);
    for (let i = 0; i < 3; i++) expect(pose.target[i]).toBeCloseTo(expected[i], 6);
    // The eye, placed back from the new centre at the new distance, is the old eye scaled about the point.
    const newEye = scaleAbout(eye, point, s);
    expect(dist(newEye, pose.target)).toBeCloseTo(pose.distance, 6);
  });

  it('stops at the closest distance allowed', () => {
    const cam = perspCam([0, 0, 10]);
    const key = {};
    const pose = { target: [0, 0, 0] as Vec3, distance: 10 };
    const c = ctx([0, 0, 0]);
    for (let i = 0; i < 100; i++) { c.t += 1000; stepOrbitZoom(key, cam, pose, [0, 0, pose.distance], 1 / 60, -500, c, 2); }
    expect(pose.distance).toBeGreaterThanOrEqual(2 - 1e-9);
    expect(pose.distance).toBeLessThan(2.01);
  });
});
