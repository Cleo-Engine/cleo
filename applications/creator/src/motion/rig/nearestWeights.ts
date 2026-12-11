// A quick binding, made the moment a skeleton exists, so the figure can be posed at once: each vertex follows
// the bones whose segments are nearest it, in proportion to how near. Crude where limbs touch (it measures
// straight through the air), which is what the automatic weights (rig/autoWeights.ts) are for; but instant, and
// the same for every vertex at one position, so the mesh never tears.

import type { Vec3 } from './rigDoc';

export interface JointStreams { indices: Float32Array; weights: Float32Array }

/** Squared distance from point (px,py,pz) to segment a-b. */
export function segmentDistance2(px: number, py: number, pz: number, a: Vec3, b: Vec3): number {
  const abx = b[0] - a[0], aby = b[1] - a[1], abz = b[2] - a[2];
  const apx = px - a[0], apy = py - a[1], apz = pz - a[2];
  const ab2 = abx * abx + aby * aby + abz * abz;
  const t = ab2 > 0 ? Math.max(0, Math.min(1, (apx * abx + apy * aby + apz * abz) / ab2)) : 0;
  const dx = apx - abx * t, dy = apy - aby * t, dz = apz - abz * t;
  return dx * dx + dy * dy + dz * dz;
}

/** Squared distance from a point to the nearest of a joint's segments. */
export function segmentsDistance2(px: number, py: number, pz: number, segs: readonly { a: Vec3; b: Vec3 }[]): number {
  let best = Infinity;
  for (const s of segs) { const d = segmentDistance2(px, py, pz, s.a, s.b); if (d < best) best = d; }
  return best;
}

/**
 * Weights from the nearest bones (each joint's distance: to the nearest of its segments): up to four,
 * `(nearest / d)^power` each, those under 2% dropped. Ends (no segments) take none; with no segment at all,
 * everything goes to joint 0.
 */
export function nearestWeights(parts: readonly { positions: Float32Array }[], segments: readonly (readonly { a: Vec3; b: Vec3 }[])[], power = 8): JointStreams[] {
  const live = segments.map((s, i) => (s.length ? i : -1)).filter(i => i >= 0);
  return parts.map(part => {
    const n = part.positions.length / 3;
    const indices = new Float32Array(n * 4), weights = new Float32Array(n * 4);
    const best = new Float64Array(4), who = new Int32Array(4);
    for (let v = 0; v < n; v++) {
      if (!live.length) { weights[v * 4] = 1; continue; }
      best.fill(Infinity); who.fill(-1);
      const px = part.positions[v * 3], py = part.positions[v * 3 + 1], pz = part.positions[v * 3 + 2];
      for (const j of live) {
        const d = segmentsDistance2(px, py, pz, segments[j]);
        if (d >= best[3]) continue;
        let k = 3;
        while (k > 0 && best[k - 1] > d) { best[k] = best[k - 1]; who[k] = who[k - 1]; k--; }
        best[k] = d; who[k] = j;
      }
      const d0 = Math.sqrt(best[0]) + 1e-6;
      let sum = 0;
      const w = [0, 0, 0, 0];
      for (let k = 0; k < 4; k++) if (who[k] >= 0) { w[k] = Math.pow(d0 / (Math.sqrt(best[k]) + 1e-6), power); sum += w[k]; }
      for (let k = 0; k < 4; k++) if (w[k] / sum < 0.02) w[k] = 0;
      sum = w[0] + w[1] + w[2] + w[3];
      for (let k = 0; k < 4; k++) { indices[v * 4 + k] = who[k] >= 0 && w[k] > 0 ? who[k] : 0; weights[v * 4 + k] = w[k] / sum; }
    }
    return { indices, weights };
  });
}
