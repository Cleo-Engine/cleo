// Ranges on a timeline lane (a sound's slices and loop, a piece of music's sections, a caption's segments): what a press hits,
// and where a drag of a region, or of one of its edges, puts it. Pure: no DOM.

export interface TimeRange { start: number; end: number }

/** The part of a region a press grabs: its body (moves it) or an edge (resizes it). */
export type RegionPart = 'move' | 'start' | 'end';

export interface RegionDragLimits {
  /** Bounds of the lane (0 and the file's length, say). */
  min?: number;
  max?: number;
  /** The shortest a region may be. */
  minLength?: number;
  /** Snap a dragged edge (or a moved region's start) to a grid or to other edges. */
  snap?: (t: number) => number;
}

/**
 * `range` after a drag of `part` by `dt` seconds. A moved region keeps its length and stays inside the bounds; an edge
 * stops `minLength` short of the other.
 */
export function dragRegion(range: TimeRange, part: RegionPart, dt: number, limits: RegionDragLimits = {}): TimeRange {
  const min = limits.min ?? 0;
  const max = limits.max ?? Infinity;
  const minLength = Math.max(0, limits.minLength ?? 0.001);
  const snap = limits.snap ?? ((t: number) => t);
  if (part === 'move') {
    const length = range.end - range.start;
    let start = snap(range.start + dt);
    start = Math.min(Math.max(min, start), max - length);
    return { start, end: start + length };
  }
  if (part === 'start') {
    const start = Math.min(Math.max(min, snap(range.start + dt)), range.end - minLength);
    return { start, end: range.end };
  }
  const end = Math.max(Math.min(max, snap(range.end + dt)), range.start + minLength);
  return { start: range.start, end };
}

/**
 * Which region and part a press at time `t` hits: an edge within `edgePx` pixels first (the nearer edge of the
 * topmost region), else a body. Later regions are on top. Null for empty lane.
 */
export function hitRegion(ranges: readonly TimeRange[], t: number, pxPerSec: number, edgePx = 5): { index: number; part: RegionPart } | null {
  const tolerance = edgePx / Math.max(1e-9, pxPerSec);
  for (let i = ranges.length - 1; i >= 0; i--) {
    const r = ranges[i];
    // An edge only counts while the region is wide enough to have a body between its edges.
    const room = (r.end - r.start) * pxPerSec > edgePx * 3;
    if (room || Math.abs(t - r.start) <= tolerance || Math.abs(t - r.end) <= tolerance) {
      if (Math.abs(t - r.start) <= tolerance && (room || t <= (r.start + r.end) / 2)) return { index: i, part: 'start' };
      if (Math.abs(t - r.end) <= tolerance) return { index: i, part: 'end' };
    }
    if (t >= r.start && t <= r.end) return { index: i, part: 'move' };
  }
  return null;
}

/** The edges of `ranges` other than the region at `except`: what a dragged edge snaps to. */
export function regionEdges(ranges: readonly TimeRange[], except = -1): number[] {
  const out: number[] = [];
  ranges.forEach((r, i) => { if (i !== except) out.push(r.start, r.end); });
  return out;
}

/** A range from two times in either order, at least `minLength` long. */
export function rangeBetween(a: number, b: number, minLength = 0): TimeRange {
  const start = Math.min(a, b);
  return { start, end: Math.max(Math.max(a, b), start + minLength) };
}
