import React, { useEffect, useRef, useState } from 'react';
import { cn } from './cn';
import { startPointerDrag } from '../timeline/pointerDrag';
import { logPosition, logValue } from '../audio/audioMath';

export interface PlotAxis {
  min: number;
  max: number;
  /** `log`: equal space per octave (frequencies); `min` must be above 0. */
  scale?: 'linear' | 'log';
  /** Values to grid and label. */
  ticks?: readonly number[];
  format?: (v: number) => string;
}

export interface PlotSeries {
  fn: (x: number) => number;
  /** A theme token, e.g. '--accent'. */
  colorToken?: string;
  dashed?: boolean;
  /** Shade between the curve and the bottom. */
  fill?: boolean;
}

export interface PlotHandle {
  /** Where it stands on the x axis; `y` absent: on the first series' curve. */
  x: number;
  y?: number;
  label: string;
  colorToken?: string;
  /** Dragged along x; `final` on release. Absent: not draggable. */
  onChange?: (x: number, final: boolean) => void;
  /** Bounds for the drag. */
  min?: number;
  max?: number;
}

export interface FunctionPlotProps {
  x: PlotAxis;
  y: PlotAxis;
  series: readonly PlotSeries[];
  handles?: readonly PlotHandle[];
  /** A live x read every animation frame (the listener's distance), drawn as a line; null hides it. */
  marker?: () => number | null;
  markerLabel?: (x: number) => string;
  height?: number;
  /** Points per curve. */
  samples?: number;
  className?: string;
  title?: string;
}

const LEFT = 30, BOTTOM = 14, TOP = 6, RIGHT = 8;

/** 0..1 along an axis for a value. */
export function axisPosition(axis: PlotAxis, v: number): number {
  if (axis.scale === 'log') return logPosition(v, axis.min, axis.max);
  return axis.max > axis.min ? (v - axis.min) / (axis.max - axis.min) : 0;
}

/** The value at 0..1 along an axis. */
export function axisValue(axis: PlotAxis, p: number): number {
  if (axis.scale === 'log') return logValue(p, axis.min, axis.max);
  return axis.min + (axis.max - axis.min) * p;
}

/**
 * A read-only plot of one or more functions: a filter's response over a log frequency axis, a falloff over distance, a
 * compressor's curve, a duck's envelope. Draggable handles on the x axis (a falloff's reference and maximum
 * distance), and a live marker read each frame (where the listener is). Colours come from theme tokens.
 */
export function FunctionPlot({ x, y, series, handles, marker, markerLabel, height = 110, samples = 160, className, title }: FunctionPlotProps) {
  const ref = useRef<SVGSVGElement>(null);
  const markerRef = useRef<SVGGElement>(null);
  const markerText = useRef<SVGTextElement>(null);
  const [width, setWidth] = useState(240);

  useEffect(() => {
    const svg = ref.current;
    if (!svg) return;
    const observer = new ResizeObserver(() => setWidth(Math.max(60, svg.clientWidth)));
    observer.observe(svg);
    return () => observer.disconnect();
  }, []);

  const plotW = Math.max(10, width - LEFT - RIGHT);
  const plotH = Math.max(10, height - TOP - BOTTOM);
  const px = (v: number) => LEFT + Math.min(1, Math.max(0, axisPosition(x, v))) * plotW;
  const py = (v: number) => TOP + (1 - Math.min(1, Math.max(0, axisPosition(y, v)))) * plotH;
  const color = (t?: string, a = 1) => `rgb(var(${t ?? '--accent'}) / ${a})`;

  useEffect(() => {
    if (!marker) return;
    let raf = 0;
    const tick = () => {
      const v = marker();
      const g = markerRef.current;
      if (g) {
        g.style.display = v === null || !Number.isFinite(v) ? 'none' : '';
        if (v !== null) {
          g.setAttribute('transform', `translate(${px(v).toFixed(1)},0)`);
          if (markerText.current) markerText.current.textContent = markerLabel ? markerLabel(v) : '';
        }
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  });

  const path = (fn: (v: number) => number) => {
    let d = '';
    for (let i = 0; i <= samples; i++) {
      const vx = axisValue(x, i / samples);
      const vy = fn(vx);
      if (!Number.isFinite(vy)) continue;
      d += `${d ? 'L' : 'M'}${px(vx).toFixed(1)},${py(vy).toFixed(1)}`;
    }
    return d;
  };

  const drag = (h: PlotHandle) => (e: React.PointerEvent) => {
    if (!h.onChange || e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const start = axisPosition(x, h.x);
    let last = h.x;
    const clampX = (v: number) => Math.min(h.max ?? x.max, Math.max(h.min ?? x.min, v));
    startPointerDrag(e, {
      threshold: 0,
      onMove: dx => { last = clampX(axisValue(x, start + dx / plotW)); h.onChange?.(last, false); },
      onEnd: moved => { if (moved) h.onChange?.(last, true); },
    });
  };

  return (
    <svg ref={ref} className={cn('block w-full select-none', className)} height={height} viewBox={`0 0 ${width} ${height}`}>
      {title && <title>{title}</title>}
      <rect x={LEFT} y={TOP} width={plotW} height={plotH} style={{ fill: 'rgb(var(--surface-sunken))' }} rx={2} />
      {(x.ticks ?? []).map(t => (
        <g key={`x${t}`}>
          <line x1={px(t)} x2={px(t)} y1={TOP} y2={TOP + plotH} style={{ stroke: 'rgb(var(--border) / 0.6)' }} strokeWidth={1} />
          <text x={px(t)} y={height - 3} textAnchor='middle' className='text-ui-2xs' style={{ fill: 'rgb(var(--text-dim))' }}>
            {x.format ? x.format(t) : t}
          </text>
        </g>
      ))}
      {(y.ticks ?? []).map(t => (
        <g key={`y${t}`}>
          <line x1={LEFT} x2={LEFT + plotW} y1={py(t)} y2={py(t)} style={{ stroke: 'rgb(var(--border) / 0.6)' }} strokeWidth={1} />
          <text x={LEFT - 3} y={py(t) + 3} textAnchor='end' className='text-ui-2xs' style={{ fill: 'rgb(var(--text-dim))' }}>
            {y.format ? y.format(t) : t}
          </text>
        </g>
      ))}
      {series.map((s, i) => {
        const d = path(s.fn);
        if (!d) return null;
        return (
          <g key={i}>
            {s.fill && <path d={`${d}L${LEFT + plotW},${TOP + plotH}L${LEFT},${TOP + plotH}Z`} style={{ fill: color(s.colorToken, 0.14) }} />}
            <path d={d} fill='none' strokeWidth={1.6} strokeDasharray={s.dashed ? '4 3' : undefined} style={{ stroke: color(s.colorToken) }} />
          </g>
        );
      })}
      {marker && (
        <g ref={markerRef} style={{ display: 'none' }}>
          <line x1={0} x2={0} y1={TOP} y2={TOP + plotH} strokeWidth={1.2} strokeDasharray='2 2' style={{ stroke: 'rgb(var(--warning))' }} />
          <text ref={markerText} x={3} y={TOP + 9} className='text-ui-2xs' style={{ fill: 'rgb(var(--warning))' }} />
        </g>
      )}
      {handles?.map((h, i) => {
        const hx = px(h.x);
        const hy = py(h.y ?? (series[0] ? series[0].fn(h.x) : y.min));
        return (
          <g key={i} onPointerDown={drag(h)} style={{ cursor: h.onChange ? 'ew-resize' : 'default' }}>
            <title>{h.label}</title>
            <line x1={hx} x2={hx} y1={TOP} y2={TOP + plotH} strokeWidth={1} style={{ stroke: color(h.colorToken ?? '--highlight', 0.5) }} />
            <rect x={hx - 6} y={TOP} width={12} height={plotH} fill='transparent' />
            <circle cx={hx} cy={hy} r={4.5} strokeWidth={1.5} style={{ fill: 'rgb(var(--surface))', stroke: color(h.colorToken ?? '--highlight') }} />
          </g>
        );
      })}
    </svg>
  );
}
