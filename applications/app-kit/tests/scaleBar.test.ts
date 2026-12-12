import { describe, it, expect } from 'vitest';
import type { CameraNode } from 'cleo';
import { formatLength, niceLength, perspectiveMetresPerPixel, scaleReading } from '../src/engine/scaleBarMath';

// The viewport's scale bar: a 1-2-5 length in metres that is a readable size on screen at any zoom, labelled in
// metric units, measured at the depth of what the view is centred on.

describe('the bar length', () => {
  it('is the shortest 1-2-5 length at least the minimum on screen, at every scale', () => {
    for (const mpp of [0.0001, 0.003, 0.05, 0.4, 1, 7, 123, 4000]) {
      const nice = niceLength(mpp, 60)!;
      expect(nice.px).toBeGreaterThanOrEqual(60 - 1e-6);
      expect(nice.px).toBeLessThanOrEqual(150 + 1e-6);
      const lead = nice.metres / 10 ** Math.floor(Math.log10(nice.metres) + 1e-9);
      expect([1, 2, 5].some(s => Math.abs(lead - s) < 1e-6)).toBe(true);
    }
    expect(niceLength(0.1, 60)).toEqual({ metres: 10, px: 100 });
    expect(niceLength(1 / 60, 60)).toEqual({ metres: 1, px: 60 });
  });

  it('has none for an unusable scale', () => {
    expect(niceLength(0)).toBeNull();
    expect(niceLength(-1)).toBeNull();
    expect(niceLength(Infinity)).toBeNull();
    expect(niceLength(Number.NaN)).toBeNull();
  });

  it('is labelled in millimetres, centimetres, metres or kilometres', () => {
    expect(formatLength(0.005)).toBe('5 mm');
    expect(formatLength(0.02)).toBe('2 cm');
    expect(formatLength(0.5)).toBe('50 cm');
    expect(formatLength(1)).toBe('1 m');
    expect(formatLength(200)).toBe('200 m');
    expect(formatLength(2000)).toBe('2 km');
    expect(formatLength(0.1 * 3)).toBe('30 cm');
  });
});

describe('the scale of the view', () => {
  it('in perspective, spans the view height at the depth with the field of view', () => {
    // 90° vertical: at 10 m the view is 20 m tall.
    expect(perspectiveMetresPerPixel(90, 10, 200)).toBeCloseTo(0.1, 9);
  });

  function camera(type: 'perspective' | 'orthographic', pos: [number, number, number]): CameraNode {
    const viewMatrix = new Float32Array(16);
    viewMatrix[0] = 1; viewMatrix[5] = 1; viewMatrix[10] = 1; viewMatrix[15] = 1;
    return { position: pos, camera: { type, fov: 90, ratio: 1, near: 0.1, far: 1000, top: 5, bottom: -5, viewMatrix } } as unknown as CameraNode;
  }

  it('is exact for an orthographic view', () => {
    const read = scaleReading(() => null);
    expect(read(camera('orthographic', [0, 0, 10]), 100)).toBeCloseTo(0.1, 9);
  });

  it('measures at what the middle of the view shows, and follows the camera between measurements', () => {
    let clock = 0;
    let picks = 0;
    const read = scaleReading(() => { picks++; return [0, 0, 0]; }, 20, () => clock);
    const cam = camera('perspective', [0, 0, 10]);
    expect(read(cam, 200)).toBeCloseTo(0.1, 9);
    // The camera closes in: estimated from its own movement until it may measure again.
    (cam as unknown as { position: number[] }).position = [0, 0, 5];
    clock += 10;
    expect(read(cam, 200)).toBeCloseTo(0.05, 9);
    expect(picks).toBe(1);
    clock += 200;
    expect(read(cam, 200)).toBeCloseTo(0.05, 9);
    expect(picks).toBe(2);
    // Standing still measures nothing more.
    clock += 1000;
    read(cam, 200);
    expect(picks).toBe(2);
  });

  it('has none without a camera or a view', () => {
    const read = scaleReading(() => null);
    expect(read(null, 100)).toBeNull();
    expect(read(camera('perspective', [0, 0, 10]), 0)).toBeNull();
  });
});
