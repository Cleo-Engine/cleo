import React, { useRef, useState } from 'react';
import { cn } from '../ui/cn';
import { startPointerDrag } from './pointerDrag';
import {
  dragDelta, laneAt, noteAt, noteRect, notesInBox, tailLength, timeAt, type LaneNote, type NoteLayout,
} from './noteMath';

export interface NoteLanesProps {
  /** The lanes, top to bottom. */
  lanes: readonly { id: string; name: string }[];
  notes: readonly LaneNote[];
  pxPerSec: number;
  gutter?: number;
  laneHeight?: number;
  /** The lanes' width in pixels (the timeline's content width). */
  width: number;
  /** Where a time lands on the grid (the editor's snap); absent: anywhere. */
  snap?: (t: number) => number;
  /** A click on an empty spot: a tap there; a drag along an empty lane: a hold from where it started (seconds). */
  onAdd?: (t: number, lane: number, length: number) => void;
  /** The selected notes dragged and let go: the time shift (s) and the lane shift. */
  onMove?: (ids: readonly string[], dt: number, dLane: number) => void;
  /** A hold's tail dragged and let go: its new length (s; 0 makes it a tap). */
  onResize?: (id: string, length: number) => void;
  /** What is selected: a click picks one (Shift adds or removes it), a Shift-drag across empty space boxes several. */
  onSelect?: (ids: readonly string[]) => void;
  /** Right-click on a note, or Delete with notes selected. */
  onDelete?: (ids: readonly string[]) => void;
  /** Each lane's colour (cycled). */
  colors?: readonly string[];
  className?: string;
}

const DEFAULT_COLORS = ['#7c6cf0', '#3fa7a0', '#d0884a', '#c25b8e', '#5b8fd0', '#8fae4a'];

/**
 * Rows of notes along a timeline: taps as short bars, holds as bars with a tail to stretch. Click an empty spot for a
 * tap, drag along a lane for a hold, drag notes to move them (in time and across lanes, snapped), Shift-click or
 * Shift-drag to select several, right-click or Delete to remove. A drag is shown as it goes and handed over once, on
 * release. Times are seconds; the caller turns them into its own units (beats) and back.
 */
export function NoteLanes(props: NoteLanesProps) {
  const { lanes, notes, pxPerSec, gutter = 0, laneHeight = 22, width, snap = (t: number) => t } = props;
  const layout: NoteLayout = { pxPerSec, gutter, laneHeight };
  const ref = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  const [ghost, setGhost] = useState<{ t: number; lane: number; length: number } | null>(null);
  const [moving, setMoving] = useState<{ ids: readonly string[]; dt: number; dLane: number } | null>(null);
  const [stretch, setStretch] = useState<{ id: string; length: number } | null>(null);
  const colors = props.colors ?? DEFAULT_COLORS;
  const selected = notes.filter(n => n.selected).map(n => n.id);

  const local = (e: { clientX: number; clientY: number }) => {
    const r = ref.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button === 1) return;
    const { x, y } = local(e);
    const hit = noteAt(notes, x, y, layout);
    if (e.button === 2) {
      if (hit) { e.preventDefault(); props.onDelete?.(selected.includes(hit.id) ? selected : [hit.id]); }
      return;
    }
    ref.current?.focus();
    if (hit) {
      e.stopPropagation();
      const note = notes.find(n => n.id === hit.id)!;
      if (hit.part === 'tail') {
        const lengthAt = (dx: number) => tailLength(note, note.t + (note.length ?? 0) + dx / pxPerSec, snap);
        startPointerDrag(e, {
          onMove: dx => setStretch({ id: note.id, length: lengthAt(dx) }),
          onEnd: (moved, ev) => { setStretch(null); if (moved) props.onResize?.(note.id, lengthAt(ev.clientX - e.clientX)); },
        });
        return;
      }
      if (e.shiftKey) {
        props.onSelect?.(selected.includes(note.id) ? selected.filter(id => id !== note.id) : [...selected, note.id]);
        return;
      }
      const ids = selected.includes(note.id) ? selected : [note.id];
      if (!selected.includes(note.id)) props.onSelect?.([note.id]);
      const set = notes.filter(n => ids.includes(n.id));
      const delta = (dx: number, dy: number) => dragDelta(note, set, dx / pxPerSec, dy / laneHeight, lanes.length, snap);
      startPointerDrag(e, {
        onMove: (dx, dy) => setMoving({ ids, ...delta(dx, dy) }),
        onEnd: (moved, ev) => {
          setMoving(null);
          if (!moved) return;
          const d = delta(ev.clientX - e.clientX, ev.clientY - e.clientY);
          if (d.dt !== 0 || d.dLane !== 0) props.onMove?.(ids, d.dt, d.dLane);
        },
      });
      return;
    }
    // Empty space: Shift boxes a selection, otherwise a click adds a tap and a drag a hold.
    if (e.shiftKey) {
      setBox({ x0: x, y0: y, x1: x, y1: y });
      startPointerDrag(e, {
        onMove: (dx, dy) => setBox({ x0: x, y0: y, x1: x + dx, y1: y + dy }),
        onEnd: (moved, ev) => {
          setBox(null);
          if (!moved) return;
          const end = local(ev);
          props.onSelect?.(notesInBox(notes, x, y, end.x, end.y, layout));
        },
      });
      return;
    }
    const lane = laneAt(y, layout, lanes.length);
    const t0 = snap(timeAt(x, layout));
    setGhost({ t: t0, lane, length: 0 });
    startPointerDrag(e, {
      onMove: dx => setGhost({ t: t0, lane, length: Math.max(0, snap(timeAt(x + dx, layout)) - t0) }),
      onEnd: (moved, ev) => {
        setGhost(null);
        const length = moved ? Math.max(0, snap(timeAt(local(ev).x, layout)) - t0) : 0;
        props.onAdd?.(t0, lane, length);
      },
    });
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if ((e.key === 'Delete' || e.key === 'Backspace') && selected.length) { e.preventDefault(); props.onDelete?.(selected); }
    if (e.key === 'Escape' && selected.length) props.onSelect?.([]);
  };

  /** A note as drawn now: moved or stretched by a drag in progress. */
  const shown = (n: LaneNote): LaneNote => {
    if (moving && moving.ids.includes(n.id)) return { ...n, t: n.t + moving.dt, lane: n.lane + moving.dLane };
    if (stretch && stretch.id === n.id) return { ...n, length: stretch.length };
    return n;
  };

  return (
    <div ref={ref} tabIndex={0} className={cn('relative outline-none', props.className)}
      style={{ width, height: lanes.length * laneHeight }}
      onPointerDown={onPointerDown} onKeyDown={onKeyDown} onContextMenu={e => e.preventDefault()}>
      {lanes.map((lane, i) => (
        <div key={lane.id} className='pointer-events-none absolute inset-x-0 border-t border-border/60'
          style={{ top: i * laneHeight, height: laneHeight }} />
      ))}
      {notes.map(original => {
        const n = shown(original);
        const r = noteRect(n, layout);
        const hold = (n.length ?? 0) > 0;
        const color = colors[n.lane % colors.length];
        return (
          <React.Fragment key={n.id}>
            <div className={cn('pointer-events-none absolute rounded-sm', n.selected && 'ring-2 ring-highlight')}
              style={{ left: r.x, top: r.y, width: r.w, height: r.h, background: hold ? `${color}66` : color, borderLeft: hold ? `4px solid ${color}` : undefined }} />
            {n.label && (
              <span className='pointer-events-none absolute truncate text-ui-2xs leading-none text-fg'
                style={{ left: hold ? r.x + 6 : r.x + r.w + 2, top: r.y + (r.h - 10) / 2, maxWidth: hold ? Math.max(0, r.w - 8) : 96 }}>{n.label}</span>
            )}
          </React.Fragment>
        );
      })}
      {ghost && (() => {
        const r = noteRect({ id: '', t: ghost.t, lane: ghost.lane, length: ghost.length }, layout);
        return <div className='pointer-events-none absolute rounded-sm border border-dashed border-highlight' style={{ left: r.x, top: r.y, width: r.w, height: r.h }} />;
      })()}
      {box && (
        <div className='pointer-events-none absolute border border-highlight bg-highlight/10'
          style={{ left: Math.min(box.x0, box.x1), top: Math.min(box.y0, box.y1), width: Math.abs(box.x1 - box.x0), height: Math.abs(box.y1 - box.y0) }} />
      )}
    </div>
  );
}
