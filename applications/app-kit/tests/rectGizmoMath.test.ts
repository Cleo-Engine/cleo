import { describe, it, expect } from 'vitest';
import {
  GRIPS, fromFrame, gripPoint, gripSides, rect2, rectAround, rectGuides, rectReadout, solveRectDrag, toFrame,
  type Grip, type Rect2,
} from '../src/gizmo/rectGizmoMath';

// A rect's grips in the 2D view (y up): which edges each moves, the drag with Shift, the shape kept, snapping to the
// grid and to other rects, and the smallest size.

const grip = (key: string): Grip => GRIPS.find(g => g.key === key)!;
const box = (): Rect2 => rect2(0, 0, 4, 2);
const near = (r: Rect2, minX: number, minY: number, maxX: number, maxY: number) => {
  expect(r.min[0]).toBeCloseTo(minX, 9); expect(r.min[1]).toBeCloseTo(minY, 9);
  expect(r.max[0]).toBeCloseTo(maxX, 9); expect(r.max[1]).toBeCloseTo(maxY, 9);
};

describe('rect grips in a y-up plane', () => {
  it('puts the top grips on the high edge', () => {
    expect(gripSides(grip('n'))).toEqual([0, 1]);
    expect(gripSides(grip('sw'))).toEqual([-1, -1]);
    expect(gripPoint(box(), grip('ne'))).toEqual([4, 2]);
    expect(gripPoint(box(), grip('w'))).toEqual([0, 1]);
  });

  it('moves the grip\'s edges and keeps the opposite ones', () => {
    near(solveRectDrag(box(), grip('e'), [1, 5]).rect, 0, 0, 5, 2);
    near(solveRectDrag(box(), grip('nw'), [-1, 1]).rect, -1, 0, 4, 3);
  });

  it('grows both sides about the centre with Shift', () => {
    near(solveRectDrag(box(), grip('e'), [1, 0], { symmetric: true }).rect, -1, 0, 5, 2);
  });

  it('keeps the shape on the corners, by the axis that changed more', () => {
    near(solveRectDrag(box(), grip('ne'), [4, 0.5], { keepAspect: 'corners' }).rect, 0, 0, 8, 4);
    // An edge stretches unless every grip keeps the shape; then the other axis grows about the centre.
    near(solveRectDrag(box(), grip('e'), [4, 0], { keepAspect: 'corners' }).rect, 0, 0, 8, 2);
    near(solveRectDrag(box(), grip('e'), [4, 0], { keepAspect: 'always' }).rect, 0, -1, 8, 3);
  });

  it('lands a moved edge on the grid, absolutely', () => {
    const snap = { step: [1, 1] as [number, number], origin: [0.5, 0] as [number, number] };
    near(solveRectDrag(box(), grip('e'), [0.8, 0], { snap }).rect, 0, 0, 4.5, 2);
  });

  it('takes a guide within reach before the grid, and says which', () => {
    const r = solveRectDrag(box(), grip('n'), [0, 0.95], { guidesY: [3], tolerance: 0.1, snap: { step: [1, 1], origin: [0, 0] } });
    near(r.rect, 0, 0, 4, 3);
    expect(r.guideY).toBe(3);
    expect(r.guideX).toBeNull();
    expect(solveRectDrag(box(), grip('n'), [0, 0.5], { guidesY: [3], tolerance: 0.1 }).guideY).toBeNull();
  });

  it('never goes inside out or below the smallest size', () => {
    near(solveRectDrag(box(), grip('e'), [-10, 0], { minSize: [0.5, 0.5] }).rect, 0, 0, 0.5, 2);
    near(solveRectDrag(box(), grip('w'), [10, 0]).rect, 4, 0, 4, 2);
    near(solveRectDrag(box(), grip('ne'), [-10, -10], { keepAspect: 'corners', minSize: [1, 1] }).rect, 0, 0, 2, 1);
  });

  it('offers other rects\' edges and centres as guides', () => {
    expect(rectGuides([rect2(1, 2, 3, 6)])).toEqual({ x: [1, 2, 3], y: [2, 4, 6] });
  });

  it('turns points into a turned frame and back, and reads a size', () => {
    const p: [number, number] = [3, -2];
    const q = fromFrame(toFrame(p, 0.7), 0.7);
    expect(q[0]).toBeCloseTo(3, 9); expect(q[1]).toBeCloseTo(-2, 9);
    const r = rectAround([[0, 0], [1, 0], [1, 1], [0, 1]], Math.PI / 2);
    near(r, 0, -1, 1, 0);
    expect(rectReadout(rect2(0, 0, 2.5, 1.125))).toBe('2.5 × 1.13');
    expect(rectReadout(rect2(0, 0, 3, 1))).toBe('3 × 1');
  });
});
