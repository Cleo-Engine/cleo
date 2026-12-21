import React, { useEffect, useRef, useState } from 'react';
import { cn } from '../ui/cn';
import { startPointerDrag } from './pointerDrag';
import { timeToX } from './timelineMath';

export interface LaneMarker {
  id: string;
  /** Seconds along the timeline. */
  t: number;
  label: string;
  /** Which of the lane's rows it sits in (0 the top). */
  row?: number;
  /** CSS colour of its line and chip; absent: the accent. */
  color?: string;
  /** Drawn and editable, never dragged (a value that belongs where it is: the start's). */
  locked?: boolean;
  /** The text the inline editor starts with (a double-click, or `editRequest`); absent: not editable there. */
  edit?: string;
  title?: string;
}

export interface MarkerLaneProps {
  markers: readonly LaneMarker[];
  pxPerSec: number;
  /** The content's left margin, as the ruler above it uses. */
  gutter?: number;
  height?: number;
  /** Rows the lane is split into, top to bottom (each marker says its row). Default 1. */
  rows?: number;
  /** Where a marker dragged to `t` would land (snapped): drawn there while it is dragged. */
  snap?: (id: string, t: number) => number;
  /** A marker let go at `t` (as `snap` gave it): one call per drag. */
  onMove?: (id: string, t: number) => void;
  /**
   * A selected marker dragged with the others selected: each let go at its own `t`, moved by the same time and snapped
   * on its own. One call per drag, in place of `onMove`. Absent: a drag moves the one pressed.
   */
  onMoveMany?: (moves: readonly { id: string; t: number }[]) => void;
  /** A press on a marker let go without dragging, after `onSelect`: e.g. narrow a selection of several to it. */
  onMarkerClick?: (id: string, event: PointerEvent) => void;
  /** A click on an empty spot of row `row`, at `t`. */
  onAdd?: (t: number, row: number) => void;
  /** The inline editor committed `text` for a marker. */
  onEdit?: (id: string, text: string) => void;
  /** A marker right-clicked. */
  onMarkerMenu?: (id: string, event: React.MouseEvent) => void;
  /** An empty spot of row `row` right-clicked, at `t`. */
  onLaneMenu?: (t: number, row: number, event: React.MouseEvent) => void;
  /** Open this marker's inline editor, as a double-click does (a menu's Edit): a new object each time it is asked. */
  editRequest?: { id: string } | null;
  /** The marker shown selected (its chip outlined), e.g. the one Properties edits. */
  selectedId?: string | null;
  /** Every marker shown selected, for a selection of several (Ctrl + click). */
  selectedIds?: readonly string[];
  /** A marker pressed: select it (a drag that follows still moves it). `event` says whether Ctrl / Cmd adds it. */
  onSelect?: (id: string, event: React.PointerEvent | React.MouseEvent) => void;
  className?: string;
}

/**
 * A lane of markers at points of a timeline, in one or more rows: a piece of music's tempo and meter changes, cue points.
 * Click a marker to select it (Ctrl / Cmd + click adds it or takes it out), drag it to move it (drawn where `snap` puts
 * it, committed on release; with `onMoveMany` the selection moves with it), double-click one to edit its value inline,
 * click an empty spot to add one there, right-click either for a menu. Sits inside the scrolled content, under a
 * TimeRuler with the same `pxPerSec` and `gutter`.
 */
export function MarkerLane({
  markers, pxPerSec, gutter = 0, height = 22, rows = 1, snap, onMove, onMoveMany, onMarkerClick, onAdd, onEdit, onMarkerMenu,
  onLaneMenu, editRequest, selectedId, selectedIds, onSelect, className,
}: MarkerLaneProps) {
  const isSelected = (id: string) => selectedId === id || !!selectedIds?.includes(id);
  const laneRef = useRef<HTMLDivElement>(null);
  /** Where each marker being dragged is drawn, by id. */
  const [drag, setDrag] = useState<Record<string, number> | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  useEffect(() => { if (editRequest && onEdit) setEditing(editRequest.id); }, [editRequest]);
  const rowHeight = height / Math.max(1, rows);

  const where = (e: { clientX: number; clientY: number }) => {
    const rect = laneRef.current?.getBoundingClientRect();
    const t = Math.max(0, (e.clientX - (rect?.left ?? 0) - gutter) / pxPerSec);
    const row = Math.min(rows - 1, Math.max(0, Math.floor((e.clientY - (rect?.top ?? 0)) / rowHeight)));
    return { t, row };
  };

  const onMarkerDown = (m: LaneMarker, e: React.PointerEvent) => {
    if (e.button !== 0 || editing) return;
    e.stopPropagation();
    // The selection rule every timeline shares (timelineNavigation's pressSelection): a press on a selected marker drags
    // the selection with it, Ctrl / Cmd adds an unselected one to it first, and takes a selected one out (no drag then).
    const additive = e.ctrlKey || e.metaKey;
    const was = isSelected(m.id);
    onSelect?.(m.id, e);
    const movable = !m.locked && !!onMove && !(additive && was);
    const group = movable && onMoveMany && (was || additive)
      ? markers.filter(x => x.id !== m.id && !x.locked && isSelected(x.id)) : [];
    const place = (x: LaneMarker, t: number) => { const c = Math.max(0, t); return snap ? snap(x.id, c) : c; };
    const movesAt = (dx: number) => {
      const t = place(m, m.t + dx / pxPerSec);
      return [{ id: m.id, t }, ...group.map(x => ({ id: x.id, t: place(x, x.t + t - m.t) }))];
    };
    startPointerDrag(e, {
      onMove: dx => { if (movable) setDrag(Object.fromEntries(movesAt(dx).map(v => [v.id, v.t]))); },
      onEnd: (moved, ev) => {
        setDrag(null);
        if (!moved) { onMarkerClick?.(m.id, ev); return; }
        if (!movable) return;
        const moves = movesAt(ev.clientX - e.clientX);
        if (group.length && onMoveMany) onMoveMany(moves);
        else onMove?.(m.id, moves[0].t);
      },
    });
  };

  return (
    <div ref={laneRef} className={cn('relative select-none border-b border-border-subtle', className)} style={{ height }}
      onPointerDown={e => { if (e.button === 0 && onAdd && !editing) { const w = where(e); onAdd(w.t, w.row); } }}
      onContextMenu={e => { if (onLaneMenu) { const w = where(e); onLaneMenu(w.t, w.row, e); } }}>
      {rows > 1 && Array.from({ length: rows - 1 }, (_, i) => (
        <div key={i} className='pointer-events-none absolute inset-x-0 border-t border-border-subtle/60' style={{ top: (i + 1) * rowHeight }} />
      ))}
      {markers.map(m => {
        const dragged = drag?.[m.id] !== undefined;
        const t = dragged ? drag![m.id] : m.t;
        const color = m.color ?? 'rgb(var(--accent))';
        const top = (m.row ?? 0) * rowHeight;
        return (
          <div key={m.id} title={m.title ?? m.label}
            className={cn('absolute flex items-center', m.locked ? 'cursor-default' : 'cursor-ew-resize', dragged && 'z-10')}
            style={{ left: timeToX(t, pxPerSec, gutter), top, height: rowHeight }}
            onPointerDown={e => onMarkerDown(m, e)}
            onDoubleClick={e => { if (onEdit && m.edit !== undefined) { e.stopPropagation(); setEditing(m.id); } }}
            onContextMenu={e => { if (onMarkerMenu) { e.stopPropagation(); onSelect?.(m.id, e); onMarkerMenu(m.id, e); } }}>
            <span className='h-full w-[2px] shrink-0' style={{ background: color }} />
            {editing === m.id ? (
              <input autoFocus defaultValue={m.edit} className='ml-0.5 w-14 rounded-sm bg-control px-0.5 text-ui-2xs text-fg outline-none'
                onPointerDown={e => e.stopPropagation()}
                onFocus={e => e.currentTarget.select()}
                onBlur={e => { setEditing(null); const v = e.target.value.trim(); if (v && v !== m.edit) onEdit?.(m.id, v); }}
                onKeyDown={e => {
                  if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                  else if (e.key === 'Escape') { (e.target as HTMLInputElement).value = m.edit ?? ''; (e.target as HTMLInputElement).blur(); }
                }} />
            ) : (
              <span className='ml-px whitespace-nowrap rounded-r-sm px-1 text-ui-2xs leading-none text-fg'
                style={{
                  background: `color-mix(in srgb, ${color} ${isSelected(m.id) ? 55 : 28}%, transparent)`,
                  boxShadow: isSelected(m.id) ? `inset 0 0 0 1px ${color}` : undefined,
                }}>{m.label}</span>
            )}
          </div>
        );
      })}
    </div>
  );
}
