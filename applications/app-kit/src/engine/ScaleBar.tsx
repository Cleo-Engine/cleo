import { useEffect, useRef } from 'react';
import { cn } from '../ui/cn';
import { formatLength, niceLength } from './scaleBarMath';

// The viewport's scale bar: a ruler in the bottom-right corner, "|——|——| 5 m", whose length on screen is that many
// metres at the depth the view is centred on (scaleBarMath.ts). It changes with every zoom, so a model made at the wrong
// scale shows itself with the grid hidden. Updated every frame straight into the DOM, never through a render.

export interface ScaleBarProps {
  /** The view's metres per screen pixel now, or null to hide the bar (no camera, no view). */
  metresPerPixel: () => number | null;
  /**
   * Where the bar's bottom-right corner sits, px in from its positioned parent's right and bottom edges (the editing
   * pane of a split view, above another readout). Fixed 8 px in when not given.
   */
  anchor?: () => { right: number; bottom: number } | null;
  className?: string;
}

export function ScaleBar({ metresPerPixel, anchor, className }: ScaleBarProps) {
  const root = useRef<HTMLDivElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  const label = useRef<HTMLSpanElement>(null);
  const reading = useRef({ metresPerPixel, anchor });
  reading.current = { metresPerPixel, anchor };

  useEffect(() => {
    let raf = 0;
    let shown = '';
    const frame = () => {
      raf = requestAnimationFrame(frame);
      const el = root.current, b = bar.current, l = label.current;
      if (!el || !b || !l) return;
      const mpp = reading.current.metresPerPixel();
      const nice = mpp === null ? null : niceLength(mpp);
      const at = reading.current.anchor?.() ?? { right: 8, bottom: 8 };
      const look = nice && at ? `${nice.metres}|${Math.round(nice.px)}|${Math.round(at.right)}|${Math.round(at.bottom)}` : 'hidden';
      if (look === shown) return;
      shown = look;
      if (!nice || !at) { el.style.visibility = 'hidden'; return; }
      el.style.visibility = 'visible';
      el.style.right = `${Math.round(at.right)}px`;
      el.style.bottom = `${Math.round(at.bottom)}px`;
      b.style.width = `${Math.round(nice.px)}px`;
      l.textContent = formatLength(nice.metres);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, []);

  return (
    <div ref={root} data-cleo-overlay aria-hidden
         className={cn('pointer-events-none absolute z-20 flex flex-col items-center gap-0.5 rounded-md bg-surface/70 px-2 pb-1.5 pt-0.5 shadow-sm backdrop-blur-sm',
           className)}
         style={{ right: 8, bottom: 8, visibility: 'hidden' }}>
      <span ref={label} className='text-ui-xs tabular-nums leading-tight text-fg' />
      {/* The ruler: end ticks and a half-way tick on a base line. */}
      <div ref={bar} className='relative h-[6px] border-x-2 border-b-2 border-fg/85'>
        <div className='absolute bottom-0 left-1/2 h-[3px] w-[2px] -translate-x-1/2 bg-fg/85' />
      </div>
    </div>
  );
}
