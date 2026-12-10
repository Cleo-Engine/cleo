// The arithmetic every timeline in the apps shares: seconds to pixels and back with a left gutter and a
// horizontal scroll, zoom limits and steps, fit-to-width, frame snapping, the ruler's adaptive ticks, a
// timecode, and the threshold that tells a click from a drag.
//
// Lifted from the Creator's Motion timeline (creator/src/motion/ui/TimelinePanel.tsx), where it was written
// inline, so Studio's Sequencer and that timeline cannot drift apart. Pure: no DOM, no React.

/** Zoom bounds, pixels per second. */
export const MIN_PX_PER_SEC = 20;
export const MAX_PX_PER_SEC = 2000;

/** The ruler's major tick spacings, seconds, smallest first. */
export const RULER_STEPS = [0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10, 30, 60];

/** The x of time `t` inside the scrolled content (the gutter is the content's left margin). */
export function timeToX(t: number, pxPerSec: number, gutter = 0): number {
    return gutter + t * pxPerSec;
}

/**
 * The time under a pointer: `clientX` relative to the scroller's left edge, plus how far it is scrolled,
 * less the gutter. Never negative.
 */
export function xToTime(clientX: number, rectLeft: number, scrollLeft: number, pxPerSec: number, gutter = 0): number {
    return Math.max(0, (clientX - rectLeft + scrollLeft - gutter) / pxPerSec);
}

/** `t` on the nearest frame of `fps`. */
export function snapToFps(t: number, fps: number): number {
    return fps > 0 ? Math.round(t * fps) / fps : t;
}

export function clampZoom(pxPerSec: number, min = MIN_PX_PER_SEC, max = MAX_PX_PER_SEC): number {
    return Math.min(max, Math.max(min, pxPerSec));
}

/** One wheel notch of zoom: in for a negative `deltaY` (wheel up), out for a positive one. */
export function zoomStep(pxPerSec: number, deltaY: number, factor = 1.15, min = MIN_PX_PER_SEC, max = MAX_PX_PER_SEC): number {
    return clampZoom(deltaY < 0 ? pxPerSec * factor : pxPerSec / factor, min, max);
}

/**
 * The zoom that fits `end` seconds into a viewport `viewportW` pixels wide, past the gutter and a margin.
 * A long timeline (a minutes-long sequence) passes a lower `min` than a clip's default.
 */
export function fitZoom(viewportW: number, end: number, gutter = 0, pad = 40, min = MIN_PX_PER_SEC, max = MAX_PX_PER_SEC): number {
    return clampZoom((viewportW - gutter - pad) / Math.max(1e-3, end), min, max);
}

export interface RulerTick { t: number; major: boolean; }

/**
 * The ruler's ticks from `from` to `to` seconds: the smallest major spacing at least `minMajorPx` apart, and
 * four minor ticks between majors. Limited to the visible range, so a long sequence costs only what shows.
 */
export function rulerTicks(from: number, to: number, pxPerSec: number, minMajorPx = 70,
                           steps: readonly number[] = RULER_STEPS): RulerTick[] {
    const major = steps.find(s => s * pxPerSec >= minMajorPx) ?? steps[steps.length - 1];
    const minor = major / 5;
    const out: RulerTick[] = [];
    const first = Math.max(0, Math.floor(from / minor));
    for (let i = first; i * minor <= to + 1e-6; i++) out.push({ t: i * minor, major: i % 5 === 0 });
    return out;
}

/** A ruler label: seconds without trailing zeros ("2s", "0.25s"), minutes past a minute ("1:30"). */
export function formatTick(t: number): string {
    if (t >= 60) {
        const m = Math.floor(t / 60), s = t - m * 60;
        return `${m}:${String(Math.round(s * 100) / 100).padStart(2, '0')}`;
    }
    return `${+t.toFixed(2)}s`;
}

/** "mm:ss.ff" — minutes, seconds and the frame within the second at `fps`. */
export function formatTimecode(t: number, fps: number): string {
    const total = Math.max(0, t);
    const m = Math.floor(total / 60);
    const s = Math.floor(total - m * 60);
    const f = fps > 0 ? Math.min(Math.round(fps) - 1, Math.floor((total - m * 60 - s) * fps + 1e-6)) : 0;
    const pad = (v: number) => String(v).padStart(2, '0');
    return `${pad(m)}:${pad(s)}.${pad(f)}`;
}

/** Whether a pointer has moved far enough from where it went down to count as a drag rather than a click. */
export function passedDragThreshold(dx: number, dy = 0, px = 3): boolean {
    return Math.hypot(dx, dy) >= px;
}

/**
 * Snap `t` to the nearest of `targets` (section edges, keys, the playhead, markers) within `tolerancePx`
 * pixels, else to the frame grid when `fps` is given. Returns the snapped time.
 */
export function snapTime(t: number, targets: readonly number[], pxPerSec: number, tolerancePx = 6, fps = 0): number {
    let best = t, bestPx = tolerancePx;
    for (const target of targets) {
        const d = Math.abs(target - t) * pxPerSec;
        if (d <= bestPx) { bestPx = d; best = target; }
    }
    if (best !== t) return best;
    return fps > 0 ? snapToFps(t, fps) : t;
}

// ---------------------------------------------------------------------------------------------------
// Fine time and musical time
// ---------------------------------------------------------------------------------------------------

/** Major tick spacings for a waveform zoomed down to the sample: from a millisecond up. */
export const FINE_RULER_STEPS = [0.001, 0.002, 0.005, 0.01, 0.02, 0.05, ...RULER_STEPS.filter(s => s > 0.05)];

/** Zoom bounds for a waveform: from a whole long file in view to single samples a few pixels apart. */
export const WAVE_MIN_PX_PER_SEC = 1;
export const WAVE_MAX_PX_PER_SEC = 200000;

/** A ruler label down to the millisecond: "0.125s", "1.5s", "1:05". */
export function formatTickFine(t: number): string {
  if (t >= 60) return formatTick(t);
  return `${+t.toFixed(3)}s`;
}

/** "mm:ss.mmm". */
export function formatTimeMs(t: number): string {
  const total = Math.max(0, t);
  const m = Math.floor(total / 60);
  const s = total - m * 60;
  return `${String(m).padStart(2, '0')}:${s.toFixed(3).padStart(6, '0')}`;
}

/** Musical time: a constant tempo, a meter, and where bar 1 beat 1 falls. */
export interface BarGrid {
  /** Beats per minute. */
  tempo: number;
  beatsPerBar: number;
  /** Seconds to bar 1, beat 1. */
  offset?: number;
}

export const beatSeconds = (g: BarGrid): number => 60 / Math.max(1e-3, g.tempo);
export const barSeconds = (g: BarGrid): number => beatSeconds(g) * Math.max(1, g.beatsPerBar);

/** The time of `bar` (1-based) and `beat` (1-based, may be fractional) on the grid. */
export function barTime(g: BarGrid, bar: number, beat = 1): number {
  return (g.offset ?? 0) + (bar - 1) * barSeconds(g) + (beat - 1) * beatSeconds(g);
}

/** Where `t` falls: its bar and beat (1-based, beat fractional). Before bar 1 the bar is 0 or less. */
export function barBeatAt(g: BarGrid, t: number): { bar: number; beat: number } {
  const beats = (t - (g.offset ?? 0)) / beatSeconds(g);
  const per = Math.max(1, g.beatsPerBar);
  const bar = Math.floor(beats / per);
  return { bar: bar + 1, beat: beats - bar * per + 1 };
}

/** "bar.beat", e.g. "5.3" (beat rounded down); `ticks` adds sixteenths: "5.3.2". */
export function formatBarBeat(g: BarGrid, t: number, ticks = false): string {
  const { bar, beat } = barBeatAt(g, t + 1e-6);
  const whole = Math.floor(beat);
  if (!ticks) return `${bar}.${whole}`;
  return `${bar}.${whole}.${Math.floor((beat - whole) * 4) + 1}`;
}

/** `t` on the nearest beat (or `division` of a beat: 2 for eighths) of the grid. */
export function snapToBeat(g: BarGrid, t: number, division = 1): number {
  const step = beatSeconds(g) / Math.max(1, division);
  const o = g.offset ?? 0;
  return o + Math.round((t - o) / step) * step;
}

/** `t` on the nearest bar line. */
export function snapToBar(g: BarGrid, t: number): number {
  const step = barSeconds(g);
  const o = g.offset ?? 0;
  return o + Math.round((t - o) / step) * step;
}

export interface BarTick { t: number; major: boolean; label?: string }

/**
 * The ruler's ticks on a bar grid from `from` to `to` seconds: a major tick on every 1, 2, 4, 8... bars (the fewest
 * at least `minMajorPx` apart), labelled with the bar number, and minor ticks on bars or beats between, whichever
 * are at least `minMinorPx` apart.
 */
export function barTicks(g: BarGrid, from: number, to: number, pxPerSec: number, minMajorPx = 60, minMinorPx = 8): BarTick[] {
  const bar = barSeconds(g), beat = beatSeconds(g);
  let barsPerMajor = 1;
  while (barsPerMajor * bar * pxPerSec < minMajorPx && barsPerMajor < 1024) barsPerMajor *= 2;
  const minor = beat * pxPerSec >= minMinorPx ? beat : bar * pxPerSec >= minMinorPx ? bar : barsPerMajor * bar;
  const o = g.offset ?? 0;
  const out: BarTick[] = [];
  const first = Math.max(Math.ceil((Math.max(0, from) - o) / minor - 1e-6), Math.ceil(-o / minor - 1e-6));
  for (let i = first; o + i * minor <= to + 1e-6; i++) {
    const t = o + i * minor;
    const bars = (t - o) / bar;
    const onBar = Math.abs(bars - Math.round(bars)) < 1e-6;
    const barIndex = Math.round(bars);
    const major = onBar && barIndex % barsPerMajor === 0;
    out.push(major ? { t, major, label: String(barIndex + 1) } : { t, major });
    if (out.length > 5000) break;
  }
  return out;
}

/**
 * Musical time whose tempo or meter may change along the way: music beats (from 0 at bar 1 beat 1) and seconds, both
 * ways, and the bars. The engine's tempo map (cleo `tempoMap`) is one; `constantBeatClock` makes one of a BarGrid.
 */
export interface BeatClock {
  secondsAtBeat(beat: number): number;
  beatAtSeconds(t: number): number;
  /** The music beat bar `bar` (1-based) starts at. */
  beatAtBar(bar: number): number;
  /** The bar (1-based) a beat falls in, how far into it (beats, from 0), and that bar's beats. */
  barAt(beat: number): { bar: number; beatInBar: number; beatsPerBar: number };
}

/** A BarGrid as a BeatClock (its offset kept: seconds are timeline seconds). */
export function constantBeatClock(g: BarGrid): BeatClock & { grid: BarGrid } {
  const spb = beatSeconds(g), per = Math.max(1, g.beatsPerBar), o = g.offset ?? 0;
  return {
    grid: g,
    secondsAtBeat: beat => o + beat * spb,
    beatAtSeconds: t => (t - o) / spb,
    beatAtBar: bar => (bar - 1) * per,
    barAt: beat => {
      const bars = Math.floor(beat / per + 1e-9);
      return { bar: bars + 1, beatInBar: Math.max(0, beat - bars * per), beatsPerBar: per };
    },
  };
}

/** `t` on the nearest 1/`division` of a beat of the clock. */
export function snapToBeatClock(clock: BeatClock, t: number, division = 1): number {
  const d = Math.max(1, division);
  return clock.secondsAtBeat(Math.round(clock.beatAtSeconds(t) * d) / d);
}

/**
 * The ruler's ticks on a beat clock from `from` to `to` seconds: as barTicks, bar by bar, so bars stay where they
 * are when the tempo or the meter changes. A constant clock (`constantBeatClock`) gives barTicks' own.
 */
export function beatClockTicks(clock: BeatClock, from: number, to: number, pxPerSec: number, minMajorPx = 60, minMinorPx = 8): BarTick[] {
  const grid = (clock as { grid?: BarGrid }).grid;
  if (grid) return barTicks(grid, from, to, pxPerSec, minMajorPx, minMinorPx);
  const barStart = (bar: number) => clock.secondsAtBeat(clock.beatAtBar(bar));
  const firstBar = Math.max(1, clock.barAt(clock.beatAtSeconds(Math.max(0, from))).bar);
  // How many bars between labels: the fewest that are at least minMajorPx apart where bars are shortest in view.
  let shortest = Infinity;
  for (let bar = firstBar; barStart(bar) <= to && bar < firstBar + 4096; bar++) shortest = Math.min(shortest, barStart(bar + 1) - barStart(bar));
  if (!Number.isFinite(shortest)) shortest = barStart(firstBar + 1) - barStart(firstBar);
  let barsPerMajor = 1;
  while (barsPerMajor * shortest * pxPerSec < minMajorPx && barsPerMajor < 1024) barsPerMajor *= 2;
  const out: BarTick[] = [];
  for (let bar = firstBar; ; bar++) {
    const t = barStart(bar);
    if (t > to + 1e-6 || out.length > 5000) break;
    const length = barStart(bar + 1) - t;
    const major = (bar - 1) % barsPerMajor === 0;
    if (t >= from - 1e-6) {
      if (major) out.push({ t, major, label: String(bar) });
      else if (length * pxPerSec >= minMinorPx) out.push({ t, major });
    }
    // The beats between, where they are far enough apart.
    const per = clock.barAt(clock.beatAtBar(bar)).beatsPerBar;
    const first = clock.beatAtBar(bar);
    if (length / per * pxPerSec >= minMinorPx)
      for (let b = 1; b < per; b++) {
        const bt = clock.secondsAtBeat(first + b);
        if (bt >= from - 1e-6 && bt <= to + 1e-6) out.push({ t: bt, major: false });
      }
  }
  return out;
}
