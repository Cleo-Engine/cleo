// The arithmetic of a note lane editor (NoteLanes.tsx), pure: where a note is drawn, what the pointer is over, which
// notes a box takes, where a drag moves them. Times are seconds on the timeline; lanes are rows from the top.

import { timeToX } from './timelineMath';

/** A note as the lanes draw it: a tap at `t`, or a hold of `length` seconds. */
export interface LaneNote {
  id: string;
  t: number;
  lane: number;
  /** Seconds; absent or 0: a tap. */
  length?: number;
  selected?: boolean;
  /** Written beside it (inside a hold): an event's name. Draws only; hits are the note's own box. */
  label?: string;
}

export interface NoteLayout {
  pxPerSec: number;
  /** The content's left margin, as the ruler over it uses. */
  gutter?: number;
  laneHeight: number;
}

/** Pixels either side of a tap's time it can be grabbed by, and the width of a hold's tail handle. */
export const NOTE_HALF_WIDTH = 5;
export const TAIL_HANDLE = 6;

/** A note's box: x from its start (less the tap half-width) to its end, y its lane's row (inset by a pixel). */
export function noteRect(n: LaneNote, layout: NoteLayout): { x: number; y: number; w: number; h: number } {
  const x0 = timeToX(n.t, layout.pxPerSec, layout.gutter ?? 0);
  const len = Math.max(0, n.length ?? 0) * layout.pxPerSec;
  return { x: x0 - NOTE_HALF_WIDTH, y: n.lane * layout.laneHeight + 2, w: len + NOTE_HALF_WIDTH * 2, h: layout.laneHeight - 4 };
}

/** The lane at height `y` (clamped to the lanes there are). */
export function laneAt(y: number, layout: NoteLayout, lanes: number): number {
  return Math.max(0, Math.min(lanes - 1, Math.floor(y / layout.laneHeight)));
}

/** The time at `x` (content pixels, the gutter included), never before 0. */
export function timeAt(x: number, layout: NoteLayout): number {
  return Math.max(0, (x - (layout.gutter ?? 0)) / layout.pxPerSec);
}

/** The part of a note the pointer is on: its `head` (a hold's start edge), its `tail` (its end edge) or its `body`. */
export type NotePart = 'head' | 'body' | 'tail';

/**
 * The note under the pointer and which part: its `tail` (its last few pixels: a hold's end, or a tap's right side, to
 * stretch it into a hold), a hold's `head` (its first few pixels, to move its start and keep its end), or its `body`.
 * The topmost wins (the last drawn), so a note on top of another is the one taken.
 */
export function noteAt(notes: readonly LaneNote[], x: number, y: number, layout: NoteLayout): { id: string; part: NotePart } | null {
  for (let i = notes.length - 1; i >= 0; i--) {
    const n = notes[i];
    const r = noteRect(n, layout);
    if (x < r.x || x > r.x + r.w || y < r.y || y > r.y + r.h) continue;
    const hold = (n.length ?? 0) > 0;
    // A tap is only 2 * NOTE_HALF_WIDTH wide: its right third stretches it, the rest moves it.
    const tail = hold ? TAIL_HANDLE : Math.max(2, Math.round(r.w / 3));
    if (x >= r.x + r.w - tail) return { id: n.id, part: 'tail' };
    if (hold && x <= r.x + TAIL_HANDLE) return { id: n.id, part: 'head' };
    return { id: n.id, part: 'body' };
  }
  return null;
}

/** The notes whose box meets the rectangle between two points (any corners). */
export function notesInBox(notes: readonly LaneNote[], x0: number, y0: number, x1: number, y1: number, layout: NoteLayout): string[] {
  const left = Math.min(x0, x1), right = Math.max(x0, x1), top = Math.min(y0, y1), bottom = Math.max(y0, y1);
  return notes.filter(n => {
    const r = noteRect(n, layout);
    return r.x <= right && r.x + r.w >= left && r.y <= bottom && r.y + r.h >= top;
  }).map(n => n.id);
}

/**
 * Where a drag moves a set of notes: the time shift of the grabbed note, snapped where it lands (so the others keep
 * their spacing), and the lane shift, kept so no note leaves the lanes. Times never go below 0.
 */
export function dragDelta(grabbed: LaneNote, moving: readonly LaneNote[], dt: number, dLane: number, lanes: number,
                          snap: (t: number) => number = t => t): { dt: number; dLane: number } {
  const landed = Math.max(0, snap(grabbed.t + dt));
  let shift = landed - grabbed.t;
  const earliest = Math.min(...moving.map(n => n.t));
  if (earliest + shift < 0) shift = -earliest;
  const lo = Math.min(...moving.map(n => n.lane)), hi = Math.max(...moving.map(n => n.lane));
  const lane = Math.max(-lo, Math.min(lanes - 1 - hi, Math.round(dLane)));
  return { dt: shift, dLane: lane };
}

/** A hold's new length when its tail is dragged to time `t` (snapped); 0 makes it a tap. */
export function tailLength(n: LaneNote, t: number, snap: (t: number) => number = v => v): number {
  return Math.max(0, snap(t) - n.t);
}

/**
 * A hold's new start and length when its head is dragged to time `t` (snapped): its end stays where it is; past its
 * end it becomes a tap there. Never before 0.
 */
export function headTrim(n: LaneNote, t: number, snap: (t: number) => number = v => v): { t: number; length: number } {
  const end = n.t + Math.max(0, n.length ?? 0);
  const start = Math.max(0, Math.min(end, snap(t)));
  return { t: start, length: end - start };
}
