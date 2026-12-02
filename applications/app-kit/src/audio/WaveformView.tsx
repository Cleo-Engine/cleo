import React, { useEffect, useRef, useState } from 'react';
import { cn } from '../ui/cn';
import { token } from '../utils/cssTokens';
import { peaksInRange, type PeakPyramid } from './peakPyramid';

export interface WaveformViewProps {
  /** The sound's peaks (buildPeakPyramid); null draws only the centre line. */
  pyramid: PeakPyramid | null;
  /** The decoded samples, read when zoomed in past the pyramid's finest level; absent: the finest level is drawn. */
  channels?: readonly ArrayLike<number>[] | null;
  /** Seconds at the left edge of the view, and the zoom. */
  viewStart: number;
  pxPerSec: number;
  /** Fit this many seconds to the view's width, whatever `pxPerSec` says (a thumbnail of the whole file). */
  fitDuration?: number;
  /** Seconds along the timeline the sound starts at (a stem placed at a bar). */
  offset?: number;
  /** Vertical zoom: 1 fits full scale. */
  gain?: number;
  height?: number;
  /** A theme token for the wave, e.g. '--accent' (see utils/cssTokens). */
  colorToken?: string;
  /** Dim the wave (a muted stem, a disabled lane). */
  dimmed?: boolean;
  className?: string;
}

/**
 * A waveform drawn to a canvas the width of the view, at any zoom: the peaks of each pixel column from the pyramid
 * zoomed out, the samples themselves joined by a line once they are more than two pixels apart, and dots on them
 * further in. Redraws on a change of view or size only.
 */
export function WaveformView({
  pyramid, channels, viewStart, pxPerSec: zoom, fitDuration, offset = 0, gain = 1, height = 96, colorToken = '--accent', dimmed, className,
}: WaveformViewProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [width, setWidth] = useState(0);
  const pxPerSec = fitDuration && fitDuration > 0 && width > 0 ? width / fitDuration : zoom;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const observer = new ResizeObserver(() => setWidth(canvas.clientWidth));
    observer.observe(canvas);
    setWidth(canvas.clientWidth);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || width <= 0) return;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    const g = canvas.getContext('2d');
    if (!g) return;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, width, height);
    const mid = height / 2;
    const scaleY = (v: number) => mid - Math.max(-1, Math.min(1, v * gain)) * (mid - 1);
    g.fillStyle = token('--border', 0.8);
    g.fillRect(0, Math.round(mid), width, 1);
    if (!pyramid) return;

    const color = token(colorToken, dimmed ? 0.35 : 0.9);
    const rate = pyramid.sampleRate;
    // Sample index at the left edge and per pixel.
    const first = (viewStart - offset) * rate;
    const perPx = rate / pxPerSec;
    if (perPx < 0.5 && channels && channels.length) {
      // Zoomed in to the samples: a line through them, dots once they are well apart.
      const ch = channels[0];
      const i0 = Math.max(0, Math.floor(first) - 1);
      const i1 = Math.min(pyramid.length - 1, Math.ceil(first + width * perPx) + 1);
      g.strokeStyle = color;
      g.lineWidth = 1.25;
      g.beginPath();
      for (let i = i0; i <= i1; i++) {
        const x = (i - first) / perPx;
        const y = scaleY(ch[i] ?? 0);
        if (i === i0) g.moveTo(x, y); else g.lineTo(x, y);
      }
      g.stroke();
      if (perPx < 0.125) {
        g.fillStyle = color;
        for (let i = i0; i <= i1; i++) {
          const x = (i - first) / perPx;
          g.beginPath();
          g.arc(x, scaleY(ch[i] ?? 0), 2, 0, Math.PI * 2);
          g.fill();
        }
      }
      return;
    }
    const columns = Math.ceil(width);
    const peaks = peaksInRange(pyramid, channels ?? null, first, first + columns * perPx, columns);
    g.fillStyle = color;
    for (let x = 0; x < columns; x++) {
      const a = first + x * perPx;
      if (a + perPx < 0 || a > pyramid.length) continue;
      const lo = scaleY(peaks[x * 2]);
      const hi = scaleY(peaks[x * 2 + 1]);
      g.fillRect(x, hi, 1, Math.max(1, lo - hi));
    }
  }, [pyramid, channels, viewStart, pxPerSec, offset, gain, height, width, colorToken, dimmed]);

  return <canvas ref={canvasRef} className={cn('block w-full', className)} style={{ height }} />;
}
