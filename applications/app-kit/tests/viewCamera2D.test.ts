import { describe, it, expect } from 'vitest';
import type { CameraNode } from 'cleo';
import {
  DEFAULT_VIEW_CAMERA_PREFS, PIXEL_ZOOM_LEVELS, nextPixelZoom, orthoPointAt, panOrthoByPixels, pixelZoomOf, setPixelZoom,
  spanForPixelZoom, stepOrthoZoom, wheelZoomFactor, withMiddleDrag, zoomOrthoAt,
} from '../src/engine/viewCamera';
import { EDITOR_CAMERA_MAP } from '../src/engine/viewCameraMap';

// The 2D view's camera: the scene stays under the cursor through a pan and a zoom, pixel zoom lands on whole art
// pixels, and the middle button pans in both views.

type V3 = [number, number, number];

/** An orthographic camera standing at `pos`, its screen right and up along `right` and `up` (a view matrix's rows). */
function orthoCam(half: number, ratio: number, right: V3 = [1, 0, 0], up: V3 = [0, 1, 0], pos: V3 = [0, 0, 10]): CameraNode {
  const viewMatrix = new Float32Array(16);
  viewMatrix[0] = right[0]; viewMatrix[4] = right[1]; viewMatrix[8] = right[2];
  viewMatrix[1] = up[0]; viewMatrix[5] = up[1]; viewMatrix[9] = up[2];
  const node: any = {
    camera: { top: half, bottom: -half, left: -half, right: half, ratio, viewMatrix },
    position: [...pos],
    setPosition(p: ArrayLike<number>) { node.position = [p[0], p[1], p[2]]; return node; },
  };
  return node as CameraNode;
}

/** The NDC of a point in view pixels (`px` right, `py` down) of a view `h` tall and `h * ratio` wide. */
const ndc = (px: number, py: number, h: number, ratio: number): [number, number] => [px / (h * ratio) * 2 - 1, 1 - py / h * 2];

const close = (a: ArrayLike<number>, b: ArrayLike<number>) => { for (let i = 0; i < 3; i++) expect(a[i]).toBeCloseTo(b[i], 5); };

describe('zoomOrthoAt', () => {
  for (const [label, right, up] of [
    ['facing -Z', [1, 0, 0], [0, 1, 0]],
    ['turned round (right is -X)', [-1, 0, 0], [0, 1, 0]],
  ] as [string, V3, V3][]) {
    it(`keeps the point under the cursor where it is, ${label}`, () => {
      const cam = orthoCam(5, 16 / 9, right, up, [3, -2, 10]);
      for (const cursor of [[0.6, -0.4], [-1, 1], [0, 0]] as [number, number][]) {
        const before = orthoPointAt(cam, cursor);
        zoomOrthoAt(cam, 0.5, cursor);
        close(orthoPointAt(cam, cursor), before);
        zoomOrthoAt(cam, 3, cursor);
        close(orthoPointAt(cam, cursor), before);
      }
    });
  }

  it('zooms about the centre without a cursor, and scales the extents by the factor', () => {
    const cam = orthoCam(4, 1);
    zoomOrthoAt(cam, 0.5, null);
    expect(cam.camera.top).toBeCloseTo(2);
    expect(cam.camera.left).toBeCloseTo(-2);
    close(cam.position, [0, 0, 10]);
  });

  it('does not slide the view when the zoom is stopped at its limit', () => {
    const cam = orthoCam(0.1, 1);
    zoomOrthoAt(cam, 0.01, [0.9, 0.9]);
    expect(cam.camera.top).toBeCloseTo(0.1);
    close(cam.position, [0, 0, 10]);
  });

  it('turns a wheel reading into a factor that never inverts the view', () => {
    expect(wheelZoomFactor(-100)).toBeCloseTo(0.9);
    expect(wheelZoomFactor(100)).toBeCloseTo(1.1);
    expect(wheelZoomFactor(-100000)).toBeGreaterThan(0);
  });
});

describe('panOrthoByPixels', () => {
  it('keeps the grabbed point under the cursor at any zoom', () => {
    const h = 600, ratio = 1.5;
    for (const half of [0.5, 5, 80]) {
      const cam = orthoCam(half, ratio, [1, 0, 0], [0, 1, 0], [1, 2, 10]);
      const grabbed = orthoPointAt(cam, ndc(200, 150, h, ratio));
      panOrthoByPixels(cam, 37, -21, h);
      close(orthoPointAt(cam, ndc(237, 129, h, ratio)), grabbed);
    }
  });

  it('pans along the camera\'s own axes, whichever way it faces', () => {
    const h = 400, ratio = 1;
    const cam = orthoCam(2, ratio, [-1, 0, 0], [0, 1, 0]);
    const grabbed = orthoPointAt(cam, ndc(100, 100, h, ratio));
    panOrthoByPixels(cam, 50, 30, h);
    close(orthoPointAt(cam, ndc(150, 130, h, ratio)), grabbed);
  });
});

describe('pixel zoom', () => {
  it('reads the zoom as screen pixels per art pixel', () => {
    // 720 px tall showing 45 units at 16 px per unit: 720 / (45 * 16) = 1, i.e. 1:1.
    expect(pixelZoomOf({ top: 22.5, bottom: -22.5 }, 720, 16)).toBeCloseTo(1);
    expect(pixelZoomOf({ top: 5.625, bottom: -5.625 }, 720, 16)).toBeCloseTo(4);
    expect(spanForPixelZoom(4, 720, 16)).toBeCloseTo(11.25);
  });

  it('steps to the next whole level, landing an in-between zoom on one', () => {
    expect(nextPixelZoom(1, 1)).toBe(2);
    expect(nextPixelZoom(1, -1)).toBe(2 / 3);
    expect(nextPixelZoom(1.5, 1)).toBe(2);
    expect(nextPixelZoom(1.5, -1)).toBe(1);
    expect(nextPixelZoom(1e6, 1)).toBe(PIXEL_ZOOM_LEVELS[PIXEL_ZOOM_LEVELS.length - 1]);
    expect(nextPixelZoom(1e-6, -1)).toBe(PIXEL_ZOOM_LEVELS[0]);
    // Every level above 1:1 is a whole number of screen pixels per art pixel.
    for (const l of PIXEL_ZOOM_LEVELS) if (l > 1) expect(Number.isInteger(l)).toBe(true);
  });

  it('sets 1:1 about the cursor, keeping the point under it', () => {
    const cam = orthoCam(3.7, 16 / 9, [1, 0, 0], [0, 1, 0], [10, 4, 10]);
    const cursor: [number, number] = [0.25, -0.5];
    const before = orthoPointAt(cam, cursor);
    setPixelZoom(cam, 1, 720, 16, cursor);
    expect(Math.abs(cam.camera.top - cam.camera.bottom)).toBeCloseTo(45);
    expect(pixelZoomOf(cam.camera, 720, 16)).toBeCloseTo(1);
    close(orthoPointAt(cam, cursor), before);
  });

  it('steps a key zoom between levels with an art pixel, and by a quarter without', () => {
    const cam = orthoCam(22.5, 1);
    stepOrthoZoom(cam, 1, 720, 16);
    expect(pixelZoomOf(cam.camera, 720, 16)).toBeCloseTo(2);
    stepOrthoZoom(cam, -1, 720, 16);
    stepOrthoZoom(cam, -1, 720, 16);
    expect(pixelZoomOf(cam.camera, 720, 16)).toBeCloseTo(2 / 3);
    const smooth = orthoCam(10, 1);
    stepOrthoZoom(smooth, 1, 720, 0);
    expect(smooth.camera.top).toBeCloseTo(8);
    stepOrthoZoom(smooth, -1, 720, 0);
    expect(smooth.camera.top).toBeCloseTo(10);
  });
});

describe('EditorCamera map', () => {
  const bindingsOf = (name: string) => EDITOR_CAMERA_MAP.actions.find(a => a.name === name)!.bindings;
  const buttons = (name: string) => new Set(bindingsOf(name).flatMap(b => (b.modifiers ?? []).map(m => (m as { button?: string }).button)));

  it('pans with the middle button in 2D and in 3D', () => {
    expect(buttons('Pan2D')).toEqual(new Set(['left', 'right', 'middle']));
    expect(buttons('Pan')).toEqual(new Set(['right']));
    // The middle button's 3D drag is its own action, which pans unless the view asks it to look.
    expect(buttons('MiddleDrag')).toEqual(new Set(['middle']));
    expect(withMiddleDrag([0, 0], [1, 0], [3, 4], DEFAULT_VIEW_CAMERA_PREFS)).toEqual({ look: [0, 0], pan: [4, 4] });
  });

  it('turns the 3D view with the middle button where the left one paints (middleLooks)', () => {
    const prefs = { ...DEFAULT_VIEW_CAMERA_PREFS, middleLooks: true };
    expect(withMiddleDrag([1, 0], [0, 0], [3, 4], prefs)).toEqual({ look: [4, 4], pan: [0, 0] });
    // Untouched readings come back as they were.
    const look: [number, number] = [2, 2], pan: [number, number] = [5, 5];
    const same = withMiddleDrag(look, pan, [0, 0], prefs);
    expect(same.look).toBe(look);
    expect(same.pan).toBe(pan);
  });

  it('pairs an X and a Y binding for every button', () => {
    for (const name of ['Pan', 'Pan2D', 'MiddleDrag']) {
      const parts = bindingsOf(name).map(b => `${(b.modifiers?.[0] as { button?: string }).button}:${b.part}`);
      for (const button of buttons(name)) expect(parts).toEqual(expect.arrayContaining([`${button}:x`, `${button}:y`]));
    }
  });
});
