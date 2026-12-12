import { describe, it, expect } from 'vitest';
import {
  FLIGHT_IN, FRONT_CAP, HOLD, MARGIN_X, MARGIN_Y,
  buildCells, builtFraction, createBuildState, mulberry32, stepBuild, type BuildState,
} from '../src/feedback/pixelBuild';

// The Creator's loading logo is built from its pixels: they gather from a scattered cloud into place as a scan
// crosses the logo, and blend into the sharp logo once their column has landed. What matters: the scan's order,
// that the cloud is the same every time (the splash and the loading screen draw the same one), that the logo ends
// whole and sharp, and that the loop without progress builds, holds, scatters and builds again.

/** A `cols` × `rows` RGBA image, opaque where `on(col, row)`. */
function image(cols: number, rows: number, on: (col: number, row: number) => boolean): Uint8ClampedArray {
  const rgba = new Uint8ClampedArray(cols * rows * 4);
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      const i = (row * cols + col) * 4;
      rgba.set([200, 210, 220, on(col, row) ? 255 : 0], i);
    }
  }
  return rgba;
}

const COLS = 12, ROWS = 10;
const disc = (col: number, row: number) => ((col + 0.5) / COLS - 0.5) ** 2 + ((row + 0.5) / ROWS - 0.5) ** 2 < 0.2;

function state(): BuildState {
  return createBuildState(buildCells(image(COLS, ROWS, disc), COLS, ROWS), COLS, ROWS);
}

/** Step `s` from `from` for `seconds` at 60 frames a second; returns the time reached. */
function run(s: BuildState, from: number, seconds: number, target?: number, each?: (s: BuildState) => void): number {
  let t = from;
  for (let i = 0; i < Math.round(seconds * 60); i++) {
    t += 1 / 60;
    stepBuild(s, t, target);
    each?.(s);
  }
  return t;
}

describe('the pixel build', () => {
  it('makes a cell of each opaque pixel and skips the clear ones', () => {
    const cells = buildCells(image(COLS, ROWS, disc), COLS, ROWS);
    let opaque = 0;
    for (let row = 0; row < ROWS; row++) for (let col = 0; col < COLS; col++) if (disc(col, row)) opaque++;
    expect(cells).toHaveLength(opaque);
    expect(cells.every(c => disc(c.col, c.row) && c.a === 1 && c.r === 200)).toBe(true);
    expect(buildCells(image(4, 4, () => false), 4, 4)).toEqual([]);
  });

  it('reaches the cells column by column, left to right', () => {
    const cells = buildCells(image(COLS, ROWS, disc), COLS, ROWS);
    expect(cells.every(c => c.key >= 0 && c.key < 1)).toBe(true);
    for (let col = 0; col + 1 < COLS; col++) {
      const here = cells.filter(c => c.col === col).map(c => c.key);
      const next = cells.filter(c => c.col === col + 1).map(c => c.key);
      if (here.length && next.length) expect(Math.max(...here)).toBeLessThan(Math.min(...next));
    }
  });

  it('scatters the cells the same way every time, sparser than the logo and inside the margins', () => {
    const a = buildCells(image(COLS, ROWS, disc), COLS, ROWS);
    const b = buildCells(image(COLS, ROWS, disc), COLS, ROWS);
    expect(a).toEqual(b);
    expect(buildCells(image(COLS, ROWS, disc), COLS, ROWS, 99)).not.toEqual(a);
    for (const c of a) {
      expect(c.sx).toBeGreaterThanOrEqual(-MARGIN_X);
      expect(c.sx).toBeLessThanOrEqual(1 + MARGIN_X);
      expect(c.sy).toBeGreaterThanOrEqual(-MARGIN_Y);
      expect(c.sy).toBeLessThanOrEqual(1 + MARGIN_Y);
      expect(c.size0).toBeLessThan(1);
    }
    // The cloud is wider than the logo: its cells spread further from their centre.
    const spread = (xs: number[]) => Math.max(...xs) - Math.min(...xs);
    expect(spread(a.map(c => c.sx))).toBeGreaterThan(spread(a.map(c => (c.col + 0.5) / COLS)));
  });

  it('draws the same numbers from the same seed', () => {
    const a = mulberry32(7), b = mulberry32(7);
    const xs = Array.from({ length: 5 }, a);
    expect(Array.from({ length: 5 }, b)).toEqual(xs);
    expect(xs.every(x => x >= 0 && x < 1)).toBe(true);
  });

  it('launches nothing while the progress is zero', () => {
    const s = state();
    run(s, 0, 2, 0);
    expect(s.front).toBe(0);
    expect(s.p.every(v => v === 0)).toBe(true);
    expect(builtFraction(s)).toBe(0);
  });

  it('ends with every cell in place and the whole logo sharp at full progress', () => {
    const s = state();
    run(s, 0, 4, 1);
    expect(s.front).toBe(1);
    expect(s.p.every(v => v === 1)).toBe(true);
    expect(builtFraction(s)).toBe(1);
  });

  it('follows a jump in progress no faster than its cap', () => {
    const s = state();
    let last = 0, fastest = 0;
    run(s, 0, 2, 1, x => { fastest = Math.max(fastest, x.front - last); last = x.front; });
    expect(fastest).toBeLessThanOrEqual(FRONT_CAP / 60 + 1e-9);
  });

  it('builds part of the logo for part of the progress, the left part first', () => {
    const s = state();
    run(s, 0, 3, 0.5);
    const landed = s.cells.map((c, i) => [c, s.p[i]] as const);
    expect(landed.filter(([c]) => c.key <= 0.5).every(([, p]) => p === 1)).toBe(true);
    expect(landed.filter(([c]) => c.key > 0.5).every(([, p]) => p === 0)).toBe(true);
    expect(builtFraction(s)).toBeGreaterThan(0);
    expect(builtFraction(s)).toBeLessThan(1);
    expect(s.hd[0]).toBe(1);
    expect(s.hd[COLS - 1]).toBe(0);
  });

  it('gives a cell its flight time to land once the front passes it', () => {
    const s = state();
    const first = s.cells.reduce((a, c, i) => (c.key < s.cells[a].key ? i : a), 0);
    let t = run(s, 0, 0.05, 1);
    while (s.p[first] === 0) t = run(s, t, 1 / 60, 1);
    const launched = t;
    while (s.p[first] < 1) t = run(s, t, 1 / 60, 1);
    expect(t - launched).toBeGreaterThan(FLIGHT_IN * 0.8);
    expect(t - launched).toBeLessThan(FLIGHT_IN * 1.2 + 1 / 60);
  });

  it('scatters the logo and builds it again when the progress goes back', () => {
    const s = state();
    let t = run(s, 0, 4, 1);
    t = run(s, t, 0.1, 0.2);
    expect(s.mode).toBe('scatter');
    t = run(s, t, 2, 0.2);
    expect(s.mode).toBe('build');
    expect(s.front).toBeCloseTo(0.2, 3);
    expect(builtFraction(s)).toBeLessThan(0.5);
  });

  it('loops without progress: build, hold, scatter, build again', () => {
    const s = state();
    const seen: string[] = [];
    run(s, 0, 12, undefined, x => { if (seen[seen.length - 1] !== x.mode) seen.push(x.mode); });
    expect(seen.slice(0, 5)).toEqual(['build', 'hold', 'scatter', 'build', 'hold']);
  });

  it('holds the finished logo for its hold time before scattering it', () => {
    const s = state();
    let t = 0;
    while (s.mode !== 'hold') t = run(s, t, 1 / 60);
    const held = t;
    while (s.mode === 'hold') t = run(s, t, 1 / 60);
    expect(t - held).toBeGreaterThanOrEqual(HOLD - 1e-9);
    expect(t - held).toBeLessThan(HOLD + 2 / 60);
  });

  it('does not jump after a long frame', () => {
    const s = state();
    stepBuild(s, 0, 1);
    stepBuild(s, 5, 1);
    expect(s.front).toBeLessThan(0.2);
    expect(s.p.every(v => v < 1)).toBe(true);
  });
});
