import React, { useEffect, useRef, useState } from 'react';
import { cn } from '../ui/cn';
import { startPointerDrag } from '../timeline/pointerDrag';
import { DB_FLOOR, faderDb, faderPosition, formatDb, parseUnitValue } from './audioMath';

export interface FaderProps {
  /** dB. */
  value: number;
  /** `final` false while dragging (coalesce into one undo step), true on release, a typed value or a reset. */
  onChange: (db: number, final: boolean) => void;
  /** The top of the travel, dB. */
  maxDb?: number;
  /** Pixels of travel; absent, the fader fills its container's height. */
  height?: number;
  /** What double-click returns to. */
  resetDb?: number;
  /** dB marks beside the track. */
  marks?: readonly number[];
  /** A live value differs from the authored one (a script or a snapshot moved it): show it, ringed. */
  live?: number;
  disabled?: boolean;
  className?: string;
  title?: string;
}

/**
 * A mixer fader: a vertical track in dB on the audio taper (most of the travel for the levels a mix lives at), a cap
 * dragged up and down (Shift for fine), the wheel for half-dB steps (Shift: a tenth), double-click back to 0 dB, the
 * arrow keys when focused, and a readout that takes a typed level ("-6", "-inf").
 */
export function Fader({
  value, onChange, maxDb = 12, height, resetDb = 0, marks = [12, 6, 0, -6, -12, -24, -48], live, disabled,
  className, title,
}: FaderProps) {
  const trackRef = useRef<HTMLDivElement>(null);
  const [editing, setEditing] = useState(false);
  const [span, setSpan] = useState(height ?? 120);
  useEffect(() => {
    const el = trackRef.current;
    if (!el) return;
    const observer = new ResizeObserver(() => setSpan(el.clientHeight));
    observer.observe(el);
    setSpan(el.clientHeight);
    return () => observer.disconnect();
  }, []);
  const pos = faderPosition(value, maxDb);
  // The marks that fit: each at least 11 px from the last one kept (0 dB always), so a short fader is not a smear.
  const shown = fitMarks(marks.filter(m => m <= maxDb), maxDb, span);
  const set = (db: number, final: boolean) => onChange(Math.min(maxDb, Math.max(DB_FLOOR, Math.round(db * 10) / 10)), final);

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (disabled || e.button !== 0) return;
    e.preventDefault();
    (e.currentTarget as HTMLElement).focus();
    const rect = trackRef.current?.getBoundingClientRect();
    const span = rect?.height ?? height ?? 100;
    const onCap = (e.target as HTMLElement).dataset.cap === '1';
    // A press on the track jumps there; a press on the cap grabs it where it is.
    const start = onCap || !rect ? pos : Math.min(1, Math.max(0, (rect.bottom - e.clientY) / span));
    if (!onCap) set(faderDb(start, maxDb), false);
    let last = faderDb(start, maxDb);
    startPointerDrag(e, {
      threshold: 0,
      onMove: (_dx, dy, ev) => {
        const scale = ev.shiftKey ? 0.2 : 1;
        last = faderDb(Math.min(1, Math.max(0, start - (dy * scale) / span)), maxDb);
        set(last, false);
      },
      onEnd: () => set(last, true),
    });
  };

  const onWheel = (e: React.WheelEvent) => {
    if (disabled) return;
    const step = (e.shiftKey ? 0.1 : 0.5) * (e.deltaY < 0 ? 1 : -1);
    set((value <= DB_FLOOR ? -60 : value) + step, true);
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (disabled) return;
    const step = e.shiftKey ? 0.1 : 1;
    if (e.key === 'ArrowUp') { e.preventDefault(); set((value <= DB_FLOOR ? -60 : value) + step, true); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); set(value - step, true); }
    else if (e.key === 'Home') { e.preventDefault(); set(resetDb, true); }
  };

  const commit = (text: string) => {
    const v = parseUnitValue(text, 'db');
    if (v !== null) set(v, true);
    setEditing(false);
  };

  return (
    <div className={cn('flex flex-col items-center gap-1', height === undefined && 'h-full min-h-0', disabled && 'opacity-50', className)} title={title}>
      <div className={cn('flex items-stretch gap-1', height === undefined && 'min-h-0 flex-1')} style={height === undefined ? undefined : { height }}>
        <div className='relative w-6 text-right text-ui-2xs tabular-nums text-dim'>
          {shown.map(m => (
            <span key={m} className='absolute right-0 translate-y-1/2 leading-none' style={{ bottom: `${faderPosition(m, maxDb) * 100}%` }}>
              {m > 0 ? `+${m}` : m}
            </span>
          ))}
        </div>
        <div ref={trackRef} tabIndex={disabled ? -1 : 0} role='slider' aria-valuemin={DB_FLOOR} aria-valuemax={maxDb} aria-valuenow={value}
          aria-valuetext={formatDb(value)}
          className='relative w-5 cursor-ns-resize rounded-sm outline-none focus-visible:ring-1 focus-visible:ring-primary'
          onPointerDown={onPointerDown} onWheel={onWheel} onKeyDown={onKeyDown}
          onDoubleClick={() => !disabled && set(resetDb, true)}>
          <div className='absolute inset-y-0 left-1/2 w-1 -translate-x-1/2 rounded-full bg-surface-sunken' />
          <div className='absolute left-1/2 w-1 -translate-x-1/2 rounded-full bg-highlight/50' style={{ bottom: 0, height: `${pos * 100}%` }} />
          {shown.map(m => (
            <div key={m} className={cn('absolute left-0 right-0 h-px', m === 0 ? 'bg-muted' : 'bg-border')} style={{ bottom: `${faderPosition(m, maxDb) * 100}%` }} />
          ))}
          {live !== undefined && Math.abs(live - value) > 0.05 && (
            <div className='pointer-events-none absolute left-0 right-0 h-2 -translate-y-1/2 rounded-sm border border-warning'
              style={{ bottom: `calc(${faderPosition(live, maxDb) * 100}% - 4px)` }} title={`Live: ${formatDb(live)}`} />
          )}
          <div data-cap='1' className='absolute left-0 right-0 h-3 translate-y-1/2 cursor-grab rounded-sm border border-border bg-control shadow hover:bg-control-hover'
            style={{ bottom: `${pos * 100}%` }} />
        </div>
      </div>
      {editing ? (
        <input autoFocus defaultValue={formatDb(value, { unit: false })} onFocus={e => e.currentTarget.select()}
          className='w-14 rounded border border-border bg-control px-1 text-center text-ui-xs tabular-nums outline-none focus-visible:border-primary'
          onBlur={e => commit(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter') commit((e.target as HTMLInputElement).value); else if (e.key === 'Escape') setEditing(false); }} />
      ) : (
        <button type='button' className='w-14 text-center text-ui-xs tabular-nums text-muted hover:text-fg' title='Click to type a level'
          onClick={() => !disabled && setEditing(true)}>
          {formatDb(value, { unit: false })}
        </button>
      )}
    </div>
  );
}

/** The marks that fit `span` pixels of travel: 0 dB first, then each other at least `gap` px from every one kept. */
export function fitMarks(marks: readonly number[], maxDb: number, span: number, gap = 11): number[] {
  const at = (db: number) => faderPosition(db, maxDb) * span;
  const kept: number[] = marks.includes(0) ? [0] : [];
  for (const m of marks) {
    if (m === 0) continue;
    if (kept.every(k => Math.abs(at(k) - at(m)) >= gap)) kept.push(m);
  }
  return kept.sort((a, b) => b - a);
}
