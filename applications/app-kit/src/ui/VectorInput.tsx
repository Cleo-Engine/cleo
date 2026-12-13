import React, { useEffect, useRef, useState } from 'react';
import { cn } from './cn';
import { StepArrows } from './StepArrows';
import { fitNumber, stepValue } from './fitNumber';

// The 4th component (W of a vector or quaternion, A of a colour) is yellow.
const AXIS_VARS = ['--axis-x', '--axis-y', '--axis-z', '--axis-w'];
const axisColor = (i: number) => `rgb(var(${AXIS_VARS[i] ?? '--text-muted'}))`;
const axisTint = (i: number) => `rgb(var(${AXIS_VARS[i] ?? '--text-muted'}) / 0.16)`;

export interface VectorInputProps {
  value: number[];
  onChange: (value: number[]) => void;
  /** Per-component labels; defaults to X/Y/Z/W. Pass `[]` to hide labels. */
  labels?: string[];
  step?: number;
  min?: number;
  max?: number;
  /** Tint each component's label with its axis color (default true). */
  axisColors?: boolean;
  /** Lock components to a common ratio (uniform scaling). */
  uniform?: boolean;
  /** Values applied when a component's label is double-clicked. */
  reset?: number[];
  /** Decimals shown when not editing (default 2). */
  precision?: number;
  disabled?: boolean;
  className?: string;
}

/** The width of one character of `font`, measured once per font. */
const charWidths = new Map<string, number>();
function charWidth(font: string): number {
  let w = charWidths.get(font);
  if (w === undefined) {
    const ctx = document.createElement('canvas').getContext('2d');
    if (ctx) { ctx.font = font; w = ctx.measureText('0000000000').width / 10; }
    if (!w || !Number.isFinite(w)) w = 7;
    charWidths.set(font, w);
  }
  return w;
}

/**
 * Generalized numeric vector field (vec2/vec3/vec4/scalar). Each component has a colored, draggable axis label
 * (pointer-lock, clamped to min/max), a click-to-type input and step arrows. A read-only field (the `disabled` prop, or
 * a disabled fieldset round it) neither drags nor steps.
 */
export function VectorInput({
  value,
  onChange,
  labels = ['X', 'Y', 'Z', 'W'],
  step = 0.1,
  min,
  max,
  axisColors = true,
  uniform = false,
  reset,
  precision = 2,
  disabled = false,
  className,
}: VectorInputProps) {
  const [editing, setEditing] = useState<{ i: number; draft: string } | null>(null);
  const dragging = useRef<number | null>(null);
  // Latest props for the document-level drag listener (added once).
  const latest = useRef({ value, onChange, step, min, max, uniform });
  latest.current = { value, onChange, step, min, max, uniform };
  // How many characters each component's box shows, so a long value is shortened rather than cut off.
  const inputs = useRef<(HTMLInputElement | null)[]>([]);
  const [fits, setFits] = useState<number[]>([]);

  const clamp = (v: number) => {
    const { min: lo, max: hi } = latest.current;
    if (lo !== undefined) v = Math.max(lo, v);
    if (hi !== undefined) v = Math.min(hi, v);
    return v;
  };

  // Honors the uniform (ratio) lock.
  const applyAt = (i: number, next: number) => {
    const { value: cur, uniform: u, onChange: cb } = latest.current;
    if (u) {
      const old = cur[i];
      if (old !== 0 && Number.isFinite(old)) { const r = next / old; cb(cur.map((v) => v * r)); return; }
      cb(cur.map(() => next)); return;
    }
    const out = [...cur]; out[i] = next; cb(out);
  };

  // Read only: the prop, or a disabled fieldset round the field (how an inspector locks a section).
  const readOnly = (el: Element) => disabled || !!el.closest('fieldset:disabled');

  useEffect(() => {
    const onMove = (e: MouseEvent) => {
      const i = dragging.current;
      if (i === null) return;
      const { value: cur, step: s } = latest.current;
      applyAt(i, clamp(cur[i] + e.movementX * s));
    };
    const onUp = () => { if (dragging.current !== null) { dragging.current = null; try { document.exitPointerLock(); } catch { /* ignore */ } } };
    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
    return () => { document.removeEventListener('mousemove', onMove); document.removeEventListener('mouseup', onUp); };
  }, []);

  useEffect(() => {
    const measure = () => {
      const next = inputs.current.map((input) => {
        if (!input) return Infinity;
        const style = getComputedStyle(input);
        const room = input.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
        return Math.max(1, Math.floor(room / charWidth(style.font)));
      });
      setFits((prev) => (prev.length === next.length && prev.every((n, i) => n === next[i]) ? prev : next));
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    for (const input of inputs.current) if (input) observer.observe(input);
    return () => observer.disconnect();
  }, [value.length]);

  return (
    <div className={cn('flex items-stretch gap-1 w-full', disabled && 'opacity-60 pointer-events-none', className)}>
      {value.map((v, i) => {
        const label = labels[i];
        const color = axisColors ? axisColor(i) : 'rgb(var(--text-muted))';
        return (
          <div key={i} className='flex items-center flex-1 min-w-0 rounded border border-border bg-control overflow-hidden focus-within:border-primary transition-colors'>
            {label !== undefined && (
              <span
                className={cn('px-1.5 self-stretch flex items-center text-ui-xs font-bold select-none',
                  disabled ? 'cursor-default' : 'cursor-ew-resize [fieldset:disabled_&]:cursor-default')}
                style={{ color, background: axisColors ? axisTint(i) : 'transparent' }}
                onMouseEnter={(e) => {
                  e.currentTarget.title = readOnly(e.currentTarget) ? '' : `Drag to adjust${reset ? ' · double-click to reset' : ''}`;
                }}
                onMouseDown={(e) => {
                  if (readOnly(e.currentTarget)) return;
                  e.preventDefault(); dragging.current = i;
                  // Refused when the window is not focused (and a promise that rejects, in newer Chromium): the drag
                  // still works, the pointer just is not hidden.
                  try { Promise.resolve((e.currentTarget as any).requestPointerLock?.()).catch(() => {}); } catch { /* refused */ }
                }}
                onDoubleClick={(e) => { if (reset && !readOnly(e.currentTarget)) applyAt(i, clamp(reset[i] ?? 0)); }}
              >
                {label}
              </span>
            )}
            <div className='group relative flex flex-1 min-w-0 self-stretch'>
              <input
                ref={(el) => { inputs.current[i] = el; }}
                type='number'
                step={step}
                min={min}
                max={max}
                disabled={disabled}
                value={editing?.i === i ? editing.draft : fitNumber(v, precision, fits[i])}
                title={Number.isFinite(v) ? String(v) : undefined}
                onFocus={() => setEditing({ i, draft: String(v) })}
                onBlur={() => setEditing(null)}
                onChange={(e) => {
                  const s = e.target.value;
                  setEditing({ i, draft: s });
                  const n = parseFloat(s);
                  if (Number.isFinite(n)) applyAt(i, clamp(n));
                }}
                className='w-full min-w-0 bg-transparent px-1 py-1 text-ui text-center tabular-nums outline-none'
              />
              <StepArrows disabled={disabled} onStep={(dir) => {
                const { value: cur, step: s, min: lo, max: hi } = latest.current;
                const next = stepValue(cur[i], dir, s, lo, hi);
                if (editing?.i === i) setEditing({ i, draft: String(next) });
                applyAt(i, next);
              }} />
            </div>
          </div>
        );
      })}
    </div>
  );
}

export default VectorInput;
