import { describe, it, expect } from 'vitest';
import { boxesDiffer, boxesOverlap, flipTransform, mapRect, scaleBox, type Box } from '../src/ui/motion';

// The geometry under the dock's glides (layout/dockMotion.ts): a FLIP transform must put an element laid out at its
// new box exactly over its old one, and a panel's content box must ride along with its group's frame.

const box = (left: number, top: number, width: number, height: number): Box => ({ left, top, width, height });

/** Where a transform `translate(tx, ty) scale(sx, sy)` about the top-left corner draws an element laid out at `b`. */
function applied(transform: string, b: Box): Box {
  const [tx, ty, sx, sy] = (transform.match(/-?\d+(\.\d+)?(e-?\d+)?/g) ?? []).map(Number);
  return box(b.left + tx, b.top + ty, b.width * sx, b.height * sy);
}

describe('flipTransform', () => {
  it('draws the new box over the old one', () => {
    const from = box(10, 20, 300, 200);
    const to = box(400, 50, 600, 100);
    const drawn = applied(flipTransform(from, to), to);
    expect(drawn.left).toBeCloseTo(from.left);
    expect(drawn.top).toBeCloseTo(from.top);
    expect(drawn.width).toBeCloseTo(from.width);
    expect(drawn.height).toBeCloseTo(from.height);
  });

  it('is the identity for an unmoved box, and never divides by a zero size', () => {
    expect(flipTransform(box(5, 5, 50, 50), box(5, 5, 50, 50))).toBe('translate(0px, 0px) scale(1, 1)');
    expect(flipTransform(box(0, 0, 50, 50), box(0, 0, 0, 0))).toBe('translate(0px, 0px) scale(1, 1)');
  });
});

describe('mapRect', () => {
  it('carries a content box from a frame to the same place in another', () => {
    const frameNew = box(100, 100, 400, 300);
    const content = box(100, 130, 400, 270);   // under a 30px tab strip
    const frameOld = box(0, 0, 200, 600);
    expect(mapRect(content, frameNew, frameOld)).toEqual(box(0, 60, 200, 540));
  });

  it('round-trips', () => {
    const a = box(10, 10, 300, 300);
    const b = box(500, 40, 120, 90);
    const r = box(40, 70, 100, 50);
    const back = mapRect(mapRect(r, a, b), b, a);
    expect(back.left).toBeCloseTo(r.left);
    expect(back.top).toBeCloseTo(r.top);
    expect(back.width).toBeCloseTo(r.width);
    expect(back.height).toBeCloseTo(r.height);
  });
});

describe('box helpers', () => {
  it('scales about the centre', () => {
    expect(scaleBox(box(0, 0, 100, 50), 0.5)).toEqual(box(25, 12.5, 50, 25));
  });

  it('tells moved boxes from sub-pixel noise', () => {
    expect(boxesDiffer(box(0, 0, 100, 100), box(0.3, 0, 100, 100.4))).toBe(false);
    expect(boxesDiffer(box(0, 0, 100, 100), box(0, 0, 101, 100))).toBe(true);
  });

  it('knows overlapping from touching', () => {
    expect(boxesOverlap(box(0, 0, 100, 100), box(50, 50, 100, 100))).toBe(true);
    expect(boxesOverlap(box(0, 0, 100, 100), box(100, 0, 100, 100))).toBe(false);
  });
});
