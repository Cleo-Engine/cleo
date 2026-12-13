// The Creator's loading logo, built from its pixels (LogoLoader `build`, drawn by pixelBuildCanvas.ts). The cells
// of brand/logo-pixel.png start sparse: the logo blown apart from its centre, each cell small, faint and drifting.
// A scan front crosses the logo left to right, and as it reaches a cell (column by column, roughly top to bottom
// inside a column) the cell flies into its place and grows to fill it. Once a column has landed, the sharp logo
// fades in over it and its pixels fade out, so the pixel logo blends into the high-definition one behind the scan.
//
// The front follows the load's progress, or, with none, loops: build, hold, scatter, build again.
// Everything here is pure (no DOM), so it is tested on its own. Creator's index.html repeats it as a literal inline
// script for its pre-bundle splash, with the same constants and seed: keep the two alike.

/** How far the canvas reaches past the logo's box on each side, as a fraction of the box: room for the cloud. */
export const MARGIN_X = 0.35;
export const MARGIN_Y = 0.18;

/** The scattered cloud: each cell's distance from the logo's centre, scaled by a factor in these ranges. */
const SPREAD_X: readonly [number, number] = [1.3, 1.6];
const SPREAD_Y: readonly [number, number] = [1.1, 1.3];
/** And moved by up to this many cells either way, so the cloud is not a stretched grid. */
const JITTER = 0.6;
/** Seconds a cell takes to fly into its place, and back out. */
export const FLIGHT_IN = 0.45;
export const FLIGHT_OUT = 0.6;
/** Seconds a landed column's sharp logo takes to fade in, and out when the logo scatters. */
const HD_IN = 0.35;
const HD_OUT = 0.25;
/** The front's top speed while it follows progress, in logo widths a second: a jump still reads as a scan. */
export const FRONT_CAP = 0.9;
/** The front's speed when there is no progress to follow (the loop). */
export const LOOP_SPEED = 0.6;
/** Seconds the finished logo holds before the loop scatters it. */
export const HOLD = 0.5;
/** A frame longer than this (the main thread was busy) moves the animation only this far, not all at once. */
const MAX_DT = 0.1;
/** Cells fainter than this (0..255) are left out. */
const MIN_ALPHA = 16;
/** The seed of the cloud: fixed, so the splash and the loading screen scatter the logo the same way. */
export const SEED = 7;

export interface BuildCell {
  col: number;
  row: number;
  /** The cell's colour (0..255) and opacity (0..1), as in the pixel logo. */
  r: number;
  g: number;
  b: number;
  a: number;
  /** Where the front reaches it, 0..1: by column left to right, then roughly by row top to bottom. */
  key: number;
  /** Its centre in the cloud, in box units (0..1 across and down the logo's box; outside it in the margins). */
  sx: number;
  sy: number;
  /** Its size in the cloud (a fraction of a cell) and its opacity there (a fraction of its own, `a`). */
  size0: number;
  alpha0: number;
  /** Its drift in the cloud: seconds per sway and where in the sway it starts. */
  period: number;
  phase: number;
}

/** A small seeded random generator (mulberry32): the same seed gives the same numbers in every copy. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);

/**
 * The cells of a `cols` × `rows` RGBA image (row-major, 4 bytes a pixel), scattered into the cloud. The random
 * numbers are drawn in a fixed order, cell by cell in the image's order: kx, ky, jx, jy, key, size, alpha, period,
 * phase. index.html's copy draws them in the same order.
 */
export function buildCells(rgba: ArrayLike<number>, cols: number, rows: number, seed = SEED): BuildCell[] {
  const rand = mulberry32(seed);
  let cx = 0, cy = 0, n = 0;
  for (let i = 0; i < cols * rows; i++) {
    if (rgba[i * 4 + 3] < MIN_ALPHA) continue;
    cx += (i % cols + 0.5) / cols; cy += (Math.floor(i / cols) + 0.5) / rows; n++;
  }
  if (!n) return [];
  cx /= n; cy /= n;
  const cells: BuildCell[] = [];
  for (let i = 0; i < cols * rows; i++) {
    const a = rgba[i * 4 + 3];
    if (a < MIN_ALPHA) continue;
    const col = i % cols, row = Math.floor(i / cols);
    const tx = (col + 0.5) / cols, ty = (row + 0.5) / rows;
    const kx = SPREAD_X[0] + (SPREAD_X[1] - SPREAD_X[0]) * rand();
    const ky = SPREAD_Y[0] + (SPREAD_Y[1] - SPREAD_Y[0]) * rand();
    const jx = (rand() * 2 - 1) * JITTER / cols, jy = (rand() * 2 - 1) * JITTER / rows;
    cells.push({
      col, row, r: rgba[i * 4], g: rgba[i * 4 + 1], b: rgba[i * 4 + 2], a: a / 255,
      key: (col + 0.75 * row / rows + 0.2 * rand()) / (cols + 1),
      sx: clamp(cx + (tx - cx) * kx + jx, -MARGIN_X + 0.5 / cols, 1 + MARGIN_X - 0.5 / cols),
      sy: clamp(cy + (ty - cy) * ky + jy, -MARGIN_Y + 0.5 / rows, 1 + MARGIN_Y - 0.5 / rows),
      size0: 0.35 + 0.25 * rand(),
      alpha0: 0.4 + 0.35 * rand(),
      period: 1.6 + 1.4 * rand(),
      phase: rand() * Math.PI * 2,
    });
  }
  return cells;
}

export type BuildMode = 'build' | 'hold' | 'scatter';

export interface BuildState {
  cells: BuildCell[];
  cols: number;
  rows: number;
  /** Each cell's flight: 0 in the cloud, 1 in its place. */
  p: Float32Array;
  /** Where each cell is headed: 1 its place, 0 the cloud. */
  goal: Uint8Array;
  /** The sharp logo's opacity over each column, 0..1. */
  hd: Float32Array;
  /** The cells of each column, by index. */
  columns: number[][];
  /** The scan front, 0..1 across the logo. */
  front: number;
  mode: BuildMode;
  /** When the mode began, and the last step's time (seconds; NaN before the first step). */
  since: number;
  time: number;
}

export function createBuildState(cells: BuildCell[], cols: number, rows: number): BuildState {
  const columns: number[][] = Array.from({ length: cols }, () => []);
  cells.forEach((c, i) => columns[c.col].push(i));
  return {
    cells, cols, rows, columns,
    p: new Float32Array(cells.length), goal: new Uint8Array(cells.length), hd: new Float32Array(cols),
    front: 0, mode: 'build', since: 0, time: NaN,
  };
}

const enter = (s: BuildState, mode: BuildMode, now: number) => { s.mode = mode; s.since = now; };

/**
 * Advance the build to `now` (seconds). `target` is the load's progress, 0..1; undefined loops the build. Progress
 * that goes back (a new load in the same loader) scatters the logo and builds it again from the left.
 */
export function stepBuild(s: BuildState, now: number, target?: number): void {
  const dt = Number.isNaN(s.time) ? 0 : clamp(now - s.time, 0, MAX_DT);
  s.time = now;
  const loop = target === undefined;
  const goal = loop ? 1 : clamp(target, 0, 1);

  if (s.mode === 'hold' && (!loop || now - s.since >= HOLD)) enter(s, loop ? 'scatter' : 'build', now);
  if (s.mode === 'build') {
    if (!loop && goal < s.front - 0.02) enter(s, 'scatter', now);
    else if (loop) s.front = Math.min(1, s.front + LOOP_SPEED * dt);
    else if (goal > s.front) {
      // Eased toward the progress, but never faster than the cap; snapped once close.
      const step = Math.min((goal - s.front) * (1 - Math.exp(-dt / 0.15)), FRONT_CAP * dt);
      s.front = goal - s.front - step < 1e-4 ? goal : s.front + step;
    }
  }

  const { cells, p, hd, columns } = s;
  if (s.mode === 'scatter') {
    // The sharp logo goes first; each column's cells leave once it has.
    for (let c = 0; c < s.cols; c++) {
      hd[c] = Math.max(0, hd[c] - dt / HD_OUT);
      if (hd[c] === 0) for (const i of columns[c]) s.goal[i] = 0;
    }
  } else {
    for (let i = 0; i < cells.length; i++) if (s.front >= cells[i].key) s.goal[i] = 1;
  }
  for (let i = 0; i < cells.length; i++) {
    p[i] = s.goal[i] ? Math.min(1, p[i] + dt / FLIGHT_IN) : Math.max(0, p[i] - dt / FLIGHT_OUT);
  }
  if (s.mode !== 'scatter') {
    for (let c = 0; c < s.cols; c++) {
      const landed = columns[c].length
        ? columns[c].every(i => p[i] >= 1)
        : s.front >= (c + 0.95) / (s.cols + 1);
      if (landed) hd[c] = Math.min(1, hd[c] + dt / HD_IN);
    }
  }

  if (s.mode === 'build' && loop && s.front >= 1 && hd.every(v => v >= 1)) enter(s, 'hold', now);
  else if (s.mode === 'scatter' && hd.every(v => v === 0) && p.every(v => v === 0)) {
    s.front = 0;
    enter(s, 'build', now);
  }
}

/** How much of the logo is sharp, 0..1, left to right: the halo behind it follows this. */
export function builtFraction(s: BuildState): number {
  let sum = 0;
  for (const v of s.hd) sum += v;
  return s.cols ? sum / s.cols : 0;
}

/** Ease-out cubic: a flight that starts fast and settles into place. */
export const easeOut = (t: number) => 1 - (1 - t) ** 3;
