import { describe, it, expect } from 'vitest';
import { dragDelta, headTrim, laneAt, noteAt, noteRect, notesInBox, tailLength, timeAt, type LaneNote, type NoteLayout } from '../src/timeline/noteMath';
import { beatClockTicks, barTicks, constantBeatClock, snapToBeatClock } from '../src/timeline/timelineMath';

// The note lanes' arithmetic (NoteLanes.tsx) and the beat clock a ruler counts bars by when the tempo changes.

const layout: NoteLayout = { pxPerSec: 100, laneHeight: 20 };
const notes: LaneNote[] = [
  { id: 'a', t: 1, lane: 0 },
  { id: 'b', t: 2, lane: 1, length: 0.5 },
  { id: 'c', t: 2.02, lane: 1 },
];

describe('note lanes', () => {
  it('draws a tap around its time and a hold to its end', () => {
    expect(noteRect(notes[0], layout)).toEqual({ x: 95, y: 2, w: 10, h: 16 });
    expect(noteRect(notes[1], layout)).toEqual({ x: 195, y: 22, w: 60, h: 16 });
    expect(laneAt(45, layout, 2)).toBe(1);
    expect(timeAt(150, layout)).toBe(1.5);
  });

  it('finds the note under the pointer, the topmost first, and a hold by its tail', () => {
    expect(noteAt(notes, 100, 10, layout)).toEqual({ id: 'a', part: 'body' });
    expect(noteAt(notes, 202, 30, layout)).toEqual({ id: 'c', part: 'body' });
    expect(noteAt(notes, 253, 30, layout)).toEqual({ id: 'b', part: 'tail' });
    expect(noteAt(notes, 150, 10, layout)).toBeNull();
  });

  it('takes a tap by its right side to stretch it, and a hold by its left edge to move its start', () => {
    expect(noteAt(notes, 104, 10, layout)).toEqual({ id: 'a', part: 'tail' });
    expect(noteAt(notes, 96, 10, layout)).toEqual({ id: 'a', part: 'body' });
    expect(noteAt(notes, 196, 30, layout)).toEqual({ id: 'b', part: 'head' });
    const snap = (t: number) => Math.round(t * 4) / 4;
    // The end stays; past it, a tap there; never before 0.
    expect(headTrim(notes[1], 1.6, snap)).toEqual({ t: 1.5, length: 1 });
    expect(headTrim(notes[1], 3, snap)).toEqual({ t: 2.5, length: 0 });
    expect(headTrim(notes[1], -1)).toEqual({ t: 0, length: 2.5 });
  });

  it('boxes the notes a rectangle meets', () => {
    expect(notesInBox(notes, 90, 0, 210, 25, layout)).toEqual(['a', 'b', 'c']);
    expect(notesInBox(notes, 240, 30, 260, 35, layout)).toEqual(['b']);
  });

  it('moves a set by the grabbed note\'s snapped shift, kept in the lanes and after 0', () => {
    const snap = (t: number) => Math.round(t * 4) / 4;
    expect(dragDelta(notes[0], [notes[0], notes[1]], 0.6, 3, 2, snap)).toEqual({ dt: 0.5, dLane: 0 });
    expect(dragDelta(notes[0], [notes[0]], -5, 1, 2)).toEqual({ dt: -1, dLane: 1 });
    expect(tailLength(notes[1], 2.9, snap)).toBe(1);
    expect(tailLength(notes[1], 1.5)).toBe(0);
  });
});

describe('the beat clock', () => {
  it('counts bars as a constant grid does', () => {
    const g = { tempo: 90, beatsPerBar: 3 };
    const clock = constantBeatClock(g);
    expect(beatClockTicks(clock, 0, 20, 30)).toEqual(barTicks(g, 0, 20, 30));
    expect(snapToBeatClock(clock, 1.1, 2)).toBeCloseTo(1, 9);
  });

  it('counts the bars of a clock whose tempo changes', () => {
    // 120 bpm for 8 beats (4 s), then 60 bpm; 4/4.
    const clock = {
      secondsAtBeat: (b: number) => (b <= 8 ? b * 0.5 : 4 + (b - 8)),
      beatAtSeconds: (t: number) => (t <= 4 ? t * 2 : 8 + (t - 4)),
      beatAtBar: (bar: number) => (bar - 1) * 4,
      barAt: (b: number) => ({ bar: Math.floor(b / 4) + 1, beatInBar: b % 4, beatsPerBar: 4 }),
    };
    const majors = beatClockTicks(clock, 0, 12, 40).filter(t => t.major);
    expect(majors.map(t => [t.t, t.label])).toEqual([[0, '1'], [2, '2'], [4, '3'], [8, '4'], [12, '5']]);
  });
});
