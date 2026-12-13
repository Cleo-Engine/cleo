import React, { useEffect, useRef } from 'react';
import { cn } from '../ui/cn';
import { DB_FLOOR, formatDb } from './audioMath';

export interface MeterSample {
  /** dB. */
  peakDb: number;
  rmsDb?: number;
  /** A sample at or over full scale. */
  clip?: boolean;
}

export interface LevelMeterProps {
  /** Read once per animation frame; null for no signal (the bars fall). */
  read: () => MeterSample | null;
  /** The bottom of the scale, dB. */
  floorDb?: number;
  /** The top of the scale, dB. */
  ceilingDb?: number;
  orientation?: 'vertical' | 'horizontal';
  /** dB values to mark beside the bar; empty for none. */
  ticks?: readonly number[];
  /** Seconds the peak mark holds before it falls. */
  holdSeconds?: number;
  className?: string;
  /** Pause reading (a hidden panel): the bars stay where they were. */
  paused?: boolean;
  title?: string;
}

/** 0..1 along the meter for a level, on a scale that gives the loud end more room (the top 20 dB about half of it). */
export function meterPosition(db: number, floorDb = -60, ceilingDb = 6): number {
  if (!(db > floorDb)) return 0;
  const t = (Math.min(db, ceilingDb) - floorDb) / (ceilingDb - floorDb);
  return Math.pow(t, 1.6);
}

/**
 * A level meter: the RMS as a bar, the peak as a thinner bar over it, a peak mark that holds and then falls, and a clip
 * light that stays lit until clicked. Reads its level itself, once per animation frame, and draws by writing styles
 * (no React render per frame), so a mixer full of them costs nothing while nothing changes.
 *
 * Colours come from the theme: success up to -6 dB, warning to 0, danger above.
 */
export function LevelMeter({
  read, floorDb = -60, ceilingDb = 6, orientation = 'vertical', ticks = [0, -6, -12, -24, -48], holdSeconds = 1.5,
  className, paused, title,
}: LevelMeterProps) {
  const rmsRef = useRef<HTMLDivElement>(null);
  const peakRef = useRef<HTMLDivElement>(null);
  const holdRef = useRef<HTMLDivElement>(null);
  const clipRef = useRef<HTMLButtonElement>(null);
  const readRef = useRef(read);
  readRef.current = read;
  const state = useRef({ peak: DB_FLOOR, rms: DB_FLOOR, hold: DB_FLOOR, holdAt: 0, clip: false, last: 0 });
  const vertical = orientation === 'vertical';

  useEffect(() => {
    if (paused) return;
    let raf = 0;
    // Each bar is the whole meter's gradient, clipped to its level, so its colour at a height is the zone's.
    const size = (el: HTMLElement | null, fraction: number, side = 0) => {
      if (!el) return;
      const cut = ((1 - fraction) * 100).toFixed(2);
      el.style.clipPath = vertical ? `inset(${cut}% ${side}% 0 ${side}%)` : `inset(${side}% ${cut}% ${side}% 0)`;
    };
    const place = (el: HTMLElement | null, fraction: number) => {
      if (!el) return;
      el.style.display = fraction > 0 ? '' : 'none';
      if (vertical) el.style.bottom = `${(fraction * 100).toFixed(2)}%`;
      else el.style.left = `${(fraction * 100).toFixed(2)}%`;
    };
    const tick = (now: number) => {
      const s = state.current;
      const dt = s.last ? Math.min(0.1, (now - s.last) / 1000) : 0;
      s.last = now;
      const sample = readRef.current();
      // Fast up, slow down: a meter that falls at 24 dB/s is readable; one that follows the signal flickers.
      const fall = 24 * dt;
      const peakIn = sample?.peakDb ?? DB_FLOOR;
      const rmsIn = sample?.rmsDb ?? peakIn;
      s.peak = peakIn > s.peak ? peakIn : Math.max(peakIn, s.peak - fall);
      s.rms = rmsIn > s.rms ? rmsIn : Math.max(rmsIn, s.rms - fall);
      if (peakIn >= s.hold || now - s.holdAt > holdSeconds * 1000) {
        if (peakIn >= s.hold) { s.hold = peakIn; s.holdAt = now; } else s.hold = Math.max(peakIn, s.hold - fall * 2);
      }
      if (sample?.clip && !s.clip) {
        s.clip = true;
        clipRef.current?.setAttribute('data-clip', '1');
      }
      size(rmsRef.current, meterPosition(s.rms, floorDb, ceilingDb));
      size(peakRef.current, meterPosition(s.peak, floorDb, ceilingDb), 30);
      place(holdRef.current, meterPosition(s.hold, floorDb, ceilingDb));
      if (holdRef.current) holdRef.current.title = formatDb(s.hold);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [paused, vertical, floorDb, ceilingDb, holdSeconds]);

  // The bar's colour runs green, amber, red along its length.
  const zone = (db: number) => (meterPosition(db, floorDb, ceilingDb) * 100).toFixed(1);
  const gradient = `linear-gradient(to ${vertical ? 'top' : 'right'}, rgb(var(--success-fg)) 0%, rgb(var(--success-fg)) ${zone(-6)}%, rgb(var(--warning)) ${zone(-6)}%, rgb(var(--warning)) ${zone(0)}%, rgb(var(--danger)) ${zone(0)}%)`;
  const hidden = vertical ? 'inset(100% 0 0 0)' : 'inset(0 100% 0 0)';

  return (
    <div className={cn('flex items-stretch gap-0.5', vertical ? 'flex-col' : 'flex-row-reverse', className)} title={title}>
      <button ref={clipRef} type='button' title='Clipped: a sample reached full scale. Click to clear.'
        className={cn('shrink-0 rounded-sm bg-surface-sunken data-[clip]:bg-danger', vertical ? 'h-1.5 w-full' : 'h-full w-1.5')}
        onClick={() => { state.current.clip = false; clipRef.current?.removeAttribute('data-clip'); }} />
      <div className='relative flex-1 overflow-hidden rounded-sm bg-surface-sunken'>
        <div ref={rmsRef} className='absolute inset-0 opacity-55' style={{ backgroundImage: gradient, clipPath: hidden }} />
        <div ref={peakRef} className='absolute inset-0' style={{ backgroundImage: gradient, clipPath: hidden }} />
        <div ref={holdRef} className={cn('absolute bg-fg', vertical ? 'inset-x-0 h-px' : 'inset-y-0 w-px')} style={{ display: 'none' }} />
        {ticks.map(db => (
          <div key={db} className={cn('pointer-events-none absolute bg-border', vertical ? 'inset-x-0 h-px' : 'inset-y-0 w-px')}
            style={{ [vertical ? 'bottom' : 'left']: `${zone(db)}%`, opacity: db === 0 ? 0.9 : 0.5 }} />
        ))}
      </div>
    </div>
  );
}
