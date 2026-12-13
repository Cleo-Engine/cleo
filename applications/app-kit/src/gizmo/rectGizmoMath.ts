/**
 * The arithmetic of a rectangle's eight grips, kept free of React and the DOM so it can be tested. Shared by UI
 * mode's boxes (Studio's gameUi/uiDragSolve, screen space, y down) and the 2D view's rects (RectGizmo, world XY,
 * y up): the grips, the guide snapping and the drag solve are the same in both.
 */

/** Which edges a grip moves, in screen terms (`min` y is the top). `null` on an axis leaves it alone. */
export type Grip = { key: string; x: 'min' | 'max' | null; y: 'min' | 'max' | null; cursor: string };

export const GRIPS: Grip[] = [
  { key: 'nw', x: 'min', y: 'min', cursor: 'nwse-resize' },
  { key: 'n', x: null, y: 'min', cursor: 'ns-resize' },
  { key: 'ne', x: 'max', y: 'min', cursor: 'nesw-resize' },
  { key: 'w', x: 'min', y: null, cursor: 'ew-resize' },
  { key: 'e', x: 'max', y: null, cursor: 'ew-resize' },
  { key: 'sw', x: 'min', y: 'max', cursor: 'nesw-resize' },
  { key: 's', x: null, y: 'max', cursor: 'ns-resize' },
  { key: 'se', x: 'max', y: 'max', cursor: 'nwse-resize' },
];

/** Screen pixels within which a dragged edge snaps to a guide, while snapping. */
export const SNAP_PX = 6;

/** Snap `value` to the nearest guide within `tolerance`, else return it unchanged. */
export function snapToGuides(value: number, guides: readonly number[], tolerance: number): number {
  let best = value;
  let bestDist = tolerance;
  for (const g of guides) {
    const d = Math.abs(value - g);
    if (d < bestDist) { bestDist = d; best = g; }
  }
  return best;
}

/**
 * How far to shift a box whose near edge is at `lo` and far edge at `hi` so one of them sits on a guide: the edge
 * that snaps, the nearer one when both do, and 0 when neither is within `tolerance`. (Comparing raw distances
 * instead let the edge that did not snap, at distance 0, always win, so a body drag never snapped.)
 */
export function edgeSnap(lo: number, hi: number, guides: readonly number[], tolerance: number): number {
  const dLo = snapToGuides(lo, guides, tolerance) - lo;
  const dHi = snapToGuides(hi, guides, tolerance) - hi;
  const loSnapped = dLo !== 0;
  const hiSnapped = dHi !== 0;
  if (loSnapped && (!hiSnapped || Math.abs(dLo) <= Math.abs(dHi))) return dLo;
  return hiSnapped ? dHi : 0;
}

// ---------------------------------------------------------------------------------------------------
// Rects in a y-up plane (the 2D view)
// ---------------------------------------------------------------------------------------------------

/** An axis-aligned rectangle in a y-up plane: its lowest and highest corner. */
export interface Rect2 {
  min: [number, number];
  max: [number, number];
}

export const rect2 = (minX: number, minY: number, maxX: number, maxY: number): Rect2 => ({ min: [minX, minY], max: [maxX, maxY] });

/** Which side of a y-up rect a grip moves on each axis: -1 the low edge, 1 the high edge, 0 neither. The top grips
 *  (screen `min` y) move the HIGH y edge. */
export function gripSides(grip: Grip): [number, number] {
  return [grip.x === 'min' ? -1 : grip.x === 'max' ? 1 : 0, grip.y === 'min' ? 1 : grip.y === 'max' ? -1 : 0];
}

/** Where a grip sits on a y-up rect: a corner, or the middle of an edge. */
export function gripPoint(rect: Rect2, grip: Grip): [number, number] {
  const [sx, sy] = gripSides(grip);
  const at = (a: 0 | 1, s: number) => (s < 0 ? rect.min[a] : s > 0 ? rect.max[a] : (rect.min[a] + rect.max[a]) / 2);
  return [at(0, sx), at(1, sy)];
}

/** The absolute grid a dragged edge lands on: lines `step` apart through `origin`. */
export interface RectSnapGrid {
  step: [number, number];
  origin: [number, number];
}

export interface RectDragOptions {
  /** Grow both sides about the centre (Shift; always, for a rect that stays centred on its node). */
  symmetric?: boolean;
  /** Keep the rect's shape as it was when the drag began: on the corners, or on every grip. */
  keepAspect?: 'corners' | 'always' | false;
  /** The grid an edge snaps to where no guide is near. */
  snap?: RectSnapGrid | null;
  /** Lines an edge snaps to within `tolerance` (other rects' edges and centres), before the grid. */
  guidesX?: readonly number[];
  guidesY?: readonly number[];
  tolerance?: number;
  /** The smallest width and height the drag may leave. */
  minSize?: [number, number];
}

export interface RectDragResult {
  rect: Rect2;
  /** The guide an edge sits on now, per axis, for the view to draw; null where none was taken. */
  guideX: number | null;
  guideY: number | null;
}

/** `v` on the lines `step` apart through `origin`. */
const onGrid = (v: number, step: number, origin: number) => (step > 0 ? origin + Math.round((v - origin) / step) * step : v);

/**
 * The rect a grip drag leaves: `start` as the drag began, the pointer moved `delta` since (in the rect's plane).
 *
 * The grip's edges follow the pointer and the opposite ones stay, or with `symmetric` the centre stays and the far
 * edges mirror the near ones. A moved edge lands on a guide within `tolerance`, else on the `snap` grid. With
 * `keepAspect` the axis that changed more (relatively) decides the scale of both. Nothing gets smaller than
 * `minSize` and a rect never turns inside out: an edge dragged past its anchor stops at the smallest size.
 */
export function solveRectDrag(start: Rect2, grip: Grip, delta: readonly [number, number], opts: RectDragOptions = {}): RectDragResult {
  const sides = gripSides(grip);
  const centre: [number, number] = [(start.min[0] + start.max[0]) / 2, (start.min[1] + start.max[1]) / 2];
  const size0: [number, number] = [start.max[0] - start.min[0], start.max[1] - start.min[1]];
  const minSize = opts.minSize ?? [0, 0];
  const tol = opts.tolerance ?? 0;
  const want: [number, number] = [size0[0], size0[1]];
  const guide: [number | null, number | null] = [null, null];

  for (const a of [0, 1] as const) {
    const s = sides[a];
    if (!s) continue;
    let edge = (s > 0 ? start.max[a] : start.min[a]) + delta[a];
    const guides = a ? opts.guidesY : opts.guidesX;
    const g = guides && tol > 0 ? snapToGuides(edge, guides, tol) : edge;
    if (g !== edge) { edge = g; guide[a] = g; }
    else if (opts.snap && opts.snap.step[a] > 0) edge = onGrid(edge, opts.snap.step[a], opts.snap.origin[a]);
    const anchor = opts.symmetric ? centre[a] : (s > 0 ? start.min[a] : start.max[a]);
    const reach = (edge - anchor) * s;
    want[a] = opts.symmetric ? 2 * reach : reach;
  }

  const corner = sides[0] !== 0 && sides[1] !== 0;
  const aspect = opts.keepAspect === 'always' || (opts.keepAspect === 'corners' && corner);
  if (aspect && size0[0] > 0 && size0[1] > 0) {
    const kx = sides[0] ? want[0] / size0[0] : null;
    const ky = sides[1] ? want[1] / size0[1] : null;
    let k = kx === null ? ky! : ky === null ? kx : (Math.abs(kx - 1) >= Math.abs(ky - 1) ? kx : ky);
    k = Math.max(k, minSize[0] / size0[0], minSize[1] / size0[1], 0);
    want[0] = size0[0] * k;
    want[1] = size0[1] * k;
  } else {
    want[0] = Math.max(want[0], minSize[0], 0);
    want[1] = Math.max(want[1], minSize[1], 0);
  }

  const rect: Rect2 = { min: [start.min[0], start.min[1]], max: [start.max[0], start.max[1]] };
  for (const a of [0, 1] as const) {
    const s = sides[a];
    if (!s && want[a] === size0[a]) continue;
    // An axis no grip moves (an edge grip keeping the shape) grows about the centre, as a symmetric drag does.
    if (opts.symmetric || !s) { rect.min[a] = centre[a] - want[a] / 2; rect.max[a] = centre[a] + want[a] / 2; }
    else if (s > 0) rect.max[a] = start.min[a] + want[a];
    else rect.min[a] = start.max[a] - want[a];
    // A guide holds only while the edge it caught is still on it (the aspect or the minimum may have moved it).
    const g = guide[a];
    if (g !== null && Math.abs((s > 0 ? rect.max[a] : rect.min[a]) - g) > 1e-9) guide[a] = null;
  }
  return { rect, guideX: guide[0], guideY: guide[1] };
}

/** The lines other rects offer a dragged edge: each one's two edges and its centre, per axis. */
export function rectGuides(rects: Iterable<Rect2>): { x: number[]; y: number[] } {
  const x: number[] = [], y: number[] = [];
  for (const r of rects) {
    x.push(r.min[0], (r.min[0] + r.max[0]) / 2, r.max[0]);
    y.push(r.min[1], (r.min[1] + r.max[1]) / 2, r.max[1]);
  }
  return { x, y };
}

/** A length as the readout writes it: at most `digits` decimals, no trailing zeros. */
export function formatLength(v: number, digits = 2): string {
  const s = v.toFixed(digits);
  return s.includes('.') ? s.replace(/\.?0+$/, '') : s;
}

/** A rect's size as the drag readout writes it: `width × height`. */
export function rectReadout(rect: Rect2, digits = 2): string {
  return `${formatLength(rect.max[0] - rect.min[0], digits)} × ${formatLength(rect.max[1] - rect.min[1], digits)}`;
}

/** A world point in a frame turned `angle` radians about Z (the rect's own axes), and back. */
export function toFrame(p: readonly [number, number] | ArrayLike<number>, angle: number): [number, number] {
  if (!angle) return [p[0], p[1]];
  const c = Math.cos(angle), s = Math.sin(angle);
  return [c * p[0] + s * p[1], -s * p[0] + c * p[1]];
}
export function fromFrame(p: readonly [number, number], angle: number): [number, number] {
  if (!angle) return [p[0], p[1]];
  const c = Math.cos(angle), s = Math.sin(angle);
  return [c * p[0] - s * p[1], s * p[0] + c * p[1]];
}

/** The rect round some points, in a frame turned `angle` about Z. */
export function rectAround(points: Iterable<ArrayLike<number>>, angle = 0): Rect2 {
  const r = rect2(Infinity, Infinity, -Infinity, -Infinity);
  for (const p of points) {
    const q = toFrame(p, angle);
    if (q[0] < r.min[0]) r.min[0] = q[0];
    if (q[1] < r.min[1]) r.min[1] = q[1];
    if (q[0] > r.max[0]) r.max[0] = q[0];
    if (q[1] > r.max[1]) r.max[1] = q[1];
  }
  return r;
}
