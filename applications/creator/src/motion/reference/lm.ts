// Levenberg–Marquardt on a small set of parameters: what the camera solve (calibrate.ts solvePnp) and the
// figure's placement (fitPose.ts) both minimise, the squared pixel distances between where something is seen
// and where it is projected. The Jacobian is taken by central differences, the damping scaled by the
// diagonal (Marquardt's form).

import { solveLinear } from 'cleo/core/math';

export interface LmOptions {
  /** The parameters that move (indices into theta); all by default. */
  free?: number[];
  /** Each parameter's difference step for the Jacobian. */
  step: number[];
  iterations?: number;
  /** Held to its range after each step (a field of view, an angle). */
  clamp?: (theta: number[]) => void;
}

export interface LmResult { theta: number[]; residuals: number[]; cost: number; iterations: number; }

export const sumSquares = (r: readonly number[]) => r.reduce((s, v) => s + v * v, 0);

/** Minimise the sum of squares of `residuals(theta)` from `start`. */
export function levenbergMarquardt(residuals: (theta: number[]) => number[], start: number[], opts: LmOptions): LmResult {
  const free = opts.free ?? start.map((_, i) => i);
  const step = opts.step;
  let theta = [...start];
  let r = residuals(theta), c = sumSquares(r), lambda = 1e-3, it = 0;
  const maxIt = opts.iterations ?? 200;
  for (; it < maxIt; it++) {
    // The Jacobian, by central differences.
    const J = r.map(() => new Array<number>(free.length).fill(0));
    free.forEach((k, j) => {
      const tp = [...theta], tm = [...theta];
      tp[k] += step[k]; tm[k] -= step[k];
      const rp = residuals(tp), rm = residuals(tm);
      for (let i = 0; i < r.length; i++) J[i][j] = (rp[i] - rm[i]) / (2 * step[k]);
    });
    const JtJ = free.map((_, a) => free.map((__, b) => J.reduce((s, row) => s + row[a] * row[b], 0)));
    const Jtr = free.map((_, a) => J.reduce((s, row, i) => s + row[a] * r[i], 0));
    let improved = false;
    for (let tries = 0; tries < 10 && !improved; tries++) {
      const A = JtJ.map((row, a) => row.map((v, b) => (a === b ? v + lambda * Math.max(v, 1e-9) : v)));
      const delta = solveLinear(A, Jtr.map(v => -v));
      if (!delta) { lambda *= 10; continue; }
      const next = [...theta];
      free.forEach((k, j) => { next[k] += delta[j]; });
      opts.clamp?.(next);
      const rn = residuals(next), cn = sumSquares(rn);
      if (cn < c) {
        const gain = c - cn;
        theta = next; r = rn; c = cn; lambda = Math.max(1e-9, lambda / 3); improved = true;
        if (gain < 1e-10 * Math.max(1, c)) it = maxIt;
      } else lambda *= 10;
    }
    if (!improved) break;
  }
  return { theta, residuals: r, cost: c, iterations: it };
}
