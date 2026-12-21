import React, { useEffect, useRef, useState } from 'react';
import { cn } from '../ui/cn';
import { startPointerDrag } from './pointerDrag';
import { dragRegion, hitRegion, rangeBetween, type RegionDragLimits, type RegionPart, type TimeRange } from './regionMath';
import { timeToX } from './timelineMath';

export interface LaneRegion extends TimeRange {
  id: string;
  label: string;
  /** CSS colour of the region's fill and border; absent: the accent. */
  color?: string;
  selected?: boolean;
  /** Drawn but not draggable or renamable (a region another tool owns). */
  locked?: boolean;
}

export interface RegionLaneProps {
  regions: readonly LaneRegion[];
  pxPerSec: number;
  /** The content's left margin, as the ruler above it uses. */
  gutter?: number;
  height?: number;
  /** Bounds, shortest length and snapping for drags (see regionMath). */
  limits?: RegionDragLimits;
  onSelect?: (id: string | null, event: React.PointerEvent) => void;
  /**
   * A region moved or resized; `final` on release (one undo step per drag: coalesce until then). `part` says which:
   * a moved body ('move') is what a selection of several follows, by the same time.
   */
  onChange?: (id: string, range: TimeRange, final: boolean, part: RegionPart) => void;
  /** A press on a region let go without dragging, after `onSelect`: e.g. narrow a selection of several to it. */
  onRegionClick?: (id: string, event: PointerEvent) => void;
  /** Dragging across empty lane makes a new region over the span; absent: no creating. */
  onCreate?: (range: TimeRange) => void;
  /** Double-click a region's label to rename it inline. */
  onRename?: (id: string, label: string) => void;
  /** A region right-clicked: open its menu (useContextMenu). */
  onContextMenu?: (id: string, event: React.MouseEvent) => void;
  /** Start renaming this region inline, as a double-click does (a menu's Rename): a new object each time it is asked. */
  renameRequest?: { id: string } | null;
  /** A press on empty lane that did not drag: e.g. move the cursor there. */
  onBackgroundClick?: (t: number, event: PointerEvent) => void;
  className?: string;
  /** A tooltip for each region. */
  regionTitle?: (region: LaneRegion) => string;
}

/**
 * A lane of named, coloured ranges on a timeline: a sound's slices, a piece of music's sections, a line's caption segments.
 * Click selects, dragging a body moves it and dragging an edge resizes it (snapped through `limits.snap`), dragging
 * across empty lane makes a new one, double-clicking a label renames it. Sits inside the scrolled content, under a
 * TimeRuler with the same `pxPerSec` and `gutter`.
 */
export function RegionLane({
  regions, pxPerSec, gutter = 0, height = 22, limits, onSelect, onChange, onRegionClick, onCreate, onRename, onContextMenu,
  onBackgroundClick, className, regionTitle, renameRequest,
}: RegionLaneProps) {
  const laneRef = useRef<HTMLDivElement>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  useEffect(() => { if (renameRequest && onRename) setRenaming(renameRequest.id); }, [renameRequest]);
  const [draft, setDraft] = useState<TimeRange | null>(null);

  const timeAt = (clientX: number): number => {
    const rect = laneRef.current?.getBoundingClientRect();
    return Math.max(0, (clientX - (rect?.left ?? 0) - gutter) / pxPerSec);
  };

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || renaming) return;
    const t = timeAt(e.clientX);
    const hit = hitRegion(regions, t, pxPerSec);
    if (hit && !regions[hit.index].locked) {
      const region = regions[hit.index];
      onSelect?.(region.id, e);
      const part: RegionPart = hit.part;
      let last: TimeRange = { start: region.start, end: region.end };
      startPointerDrag(e, {
        onMove: dx => {
          last = dragRegion(region, part, dx / pxPerSec, limits);
          onChange?.(region.id, last, false, part);
        },
        onEnd: (moved, ev) => { if (moved) onChange?.(region.id, last, true, part); else onRegionClick?.(region.id, ev); },
      });
      return;
    }
    if (hit) { onSelect?.(regions[hit.index].id, e); return; }
    onSelect?.(null, e);
    const t0 = limits?.snap ? limits.snap(t) : t;
    startPointerDrag(e, {
      onMove: dx => {
        if (!onCreate) return;
        const t1 = timeAt(e.clientX + dx);
        setDraft(rangeBetween(t0, limits?.snap ? limits.snap(t1) : t1));
      },
      onEnd: (moved, ev) => {
        const t1 = timeAt(ev.clientX);
        setDraft(null);
        if (!moved) { onBackgroundClick?.(t, ev); return; }
        const range = rangeBetween(t0, limits?.snap ? limits.snap(t1) : t1, limits?.minLength ?? 0.001);
        if (onCreate && range.end - range.start > 0) onCreate(range);
      },
    });
  };

  const cursorAt = (e: React.PointerEvent<HTMLDivElement>) => {
    const hit = hitRegion(regions, timeAt(e.clientX), pxPerSec);
    const el = e.currentTarget;
    el.style.cursor = !hit || regions[hit.index].locked ? (onCreate ? 'crosshair' : 'default')
      : hit.part === 'move' ? 'grab' : 'ew-resize';
  };

  return (
    <div ref={laneRef} className={cn('relative select-none border-b border-border-subtle', className)} style={{ height }}
      onPointerDown={onPointerDown} onPointerMove={cursorAt}>
      {regions.map(r => {
        const left = timeToX(r.start, pxPerSec, gutter);
        const width = Math.max(2, (r.end - r.start) * pxPerSec);
        const color = r.color ?? 'rgb(var(--accent))';
        return (
          <div key={r.id} title={regionTitle?.(r) ?? r.label}
            className={cn('absolute top-[2px] bottom-[2px] overflow-hidden rounded-sm border px-1 text-ui-2xs leading-[16px]',
              r.selected ? 'z-10 text-fg' : 'text-muted')}
            style={{ left, width, borderColor: color, background: `color-mix(in srgb, ${color} ${r.selected ? 38 : 20}%, transparent)`,
                     boxShadow: r.selected ? `0 0 0 1px ${color}` : undefined }}
            onDoubleClick={e => { if (onRename && !r.locked) { e.stopPropagation(); setRenaming(r.id); } }}
            onContextMenu={e => onContextMenu?.(r.id, e)}>
            {renaming === r.id ? (
              <input autoFocus defaultValue={r.label}
                className='w-full bg-control px-0.5 text-ui-2xs text-fg outline-none'
                onPointerDown={e => e.stopPropagation()}
                onBlur={e => { setRenaming(null); const v = e.target.value.trim(); if (v && v !== r.label) onRename?.(r.id, v); }}
                onKeyDown={e => {
                  if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                  else if (e.key === 'Escape') { (e.target as HTMLInputElement).value = r.label; setRenaming(null); }
                }} />
            ) : <span className='pointer-events-none truncate'>{r.label}</span>}
          </div>
        );
      })}
      {draft && (
        <div className='pointer-events-none absolute top-[2px] bottom-[2px] rounded-sm border border-dashed border-highlight bg-highlight/10'
          style={{ left: timeToX(draft.start, pxPerSec, gutter), width: Math.max(1, (draft.end - draft.start) * pxPerSec) }} />
      )}
    </div>
  );
}
