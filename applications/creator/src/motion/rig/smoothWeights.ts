// Skin weights per WELD id (every vertex at one position shares them, whatever part or uv seam it is on), and
// their smoothing over the mesh's edges: each vertex drawn toward the average of its neighbours, so a bend
// creases where the bones meet rather than along a vertex row. The automatic weights end with it, and the brush's
// Smooth is the same step under the brush.

import type { JointStreams } from './nearestWeights';

/** Weights by weld id: four (joint, weight) pairs each, weights summing to 1. */
export interface WeldWeights { joint: Int16Array; weight: Float32Array; count: number }

export function newWeldWeights(count: number): WeldWeights {
  return { joint: new Int16Array(count * 4).fill(-1), weight: new Float32Array(count * 4), count };
}

/** Each weld id's neighbours across the triangles' edges, as compressed rows. */
export interface WeldGraph { start: Uint32Array; adj: Uint32Array }

export function weldGraph(parts: readonly { indices: Uint32Array; weld: Uint32Array }[], count: number): WeldGraph {
  const sets: Set<number>[] = Array.from({ length: count }, () => new Set<number>());
  for (const p of parts) {
    const idx = p.indices, w = p.weld;
    for (let t = 0; t + 2 < idx.length; t += 3) {
      const a = w[idx[t]], b = w[idx[t + 1]], c = w[idx[t + 2]];
      if (a !== b) { sets[a].add(b); sets[b].add(a); }
      if (a !== c) { sets[a].add(c); sets[c].add(a); }
      if (b !== c) { sets[b].add(c); sets[c].add(b); }
    }
  }
  const start = new Uint32Array(count + 1);
  for (let i = 0; i < count; i++) start[i + 1] = start[i] + sets[i].size;
  const adj = new Uint32Array(start[count]);
  for (let i = 0; i < count; i++) { let o = start[i]; for (const n of sets[i]) adj[o++] = n; }
  return { start, adj };
}

/** Per-vertex streams folded to weld ids (the first vertex met at each id speaks for it). */
export function toWeld(parts: readonly { weld: Uint32Array }[], streams: readonly JointStreams[], count: number): WeldWeights {
  const out = newWeldWeights(count);
  const seen = new Uint8Array(count);
  parts.forEach((p, pi) => {
    const s = streams[pi];
    for (let v = 0; v < p.weld.length; v++) {
      const w = p.weld[v];
      if (seen[w]) continue;
      seen[w] = 1;
      for (let k = 0; k < 4; k++) {
        const wt = s.weights[v * 4 + k];
        out.joint[w * 4 + k] = wt > 0 ? s.indices[v * 4 + k] : -1;
        out.weight[w * 4 + k] = wt > 0 ? wt : 0;
      }
    }
  });
  return out;
}

/** Weld weights spread back to every vertex of every part. */
export function fromWeld(parts: readonly { weld: Uint32Array }[], ww: WeldWeights): JointStreams[] {
  return parts.map(p => {
    const n = p.weld.length;
    const indices = new Float32Array(n * 4), weights = new Float32Array(n * 4);
    for (let v = 0; v < n; v++) {
      const w = p.weld[v];
      for (let k = 0; k < 4; k++) {
        const j = ww.joint[w * 4 + k];
        indices[v * 4 + k] = j >= 0 ? j : 0;
        weights[v * 4 + k] = j >= 0 ? ww.weight[w * 4 + k] : 0;
      }
      if (weights[v * 4] + weights[v * 4 + 1] + weights[v * 4 + 2] + weights[v * 4 + 3] <= 0) weights[v * 4] = 1;
    }
    return { indices, weights };
  });
}

/**
 * Up to eight (joint, weight) pairs summed by joint, kept to the largest four, those under `prune` dropped, the
 * rest normalised; written into `ww` at weld `w`.
 */
export function setTopFour(ww: WeldWeights, w: number, joints: number[], weights: number[], prune = 0.01): void {
  const order = joints.map((_, i) => i).filter(i => joints[i] >= 0 && weights[i] > 0).sort((a, b) => weights[b] - weights[a]).slice(0, 4);
  let sum = 0;
  for (const i of order) sum += weights[i];
  const kept = order.filter(i => weights[i] / (sum || 1) >= prune);
  let total = 0;
  for (const i of kept) total += weights[i];
  for (let k = 0; k < 4; k++) {
    const i = kept[k];
    ww.joint[w * 4 + k] = i === undefined ? -1 : joints[i];
    ww.weight[w * 4 + k] = i === undefined || !total ? 0 : weights[i] / total;
  }
}

/** Accumulate weld `w`'s pairs, times `k`, into a small map (joint -> weight). */
function gather(ww: WeldWeights, w: number, k: number, into: Map<number, number>): void {
  for (let s = 0; s < 4; s++) {
    const j = ww.joint[w * 4 + s];
    if (j >= 0) into.set(j, (into.get(j) ?? 0) + ww.weight[w * 4 + s] * k);
  }
}

/**
 * `iterations` passes, each moving every weld id (or only those `only` marks, by its strength 0..1) `lambda` of
 * the way to its neighbours' average. Returns new weights; `ww` is left as it was.
 */
export function smoothWeights(ww: WeldWeights, graph: WeldGraph, iterations = 3, lambda = 0.5, only?: Float32Array): WeldWeights {
  let cur = ww;
  for (let it = 0; it < iterations; it++) {
    const next: WeldWeights = { joint: Int16Array.from(cur.joint), weight: Float32Array.from(cur.weight), count: cur.count };
    const acc = new Map<number, number>();
    for (let w = 0; w < cur.count; w++) {
      const strength = (only ? only[w] : 1) * lambda;
      const a = graph.start[w], b = graph.start[w + 1];
      if (strength <= 0 || a === b) continue;
      acc.clear();
      gather(cur, w, 1 - strength, acc);
      const share = strength / (b - a);
      for (let e = a; e < b; e++) gather(cur, graph.adj[e], share, acc);
      setTopFour(next, w, [...acc.keys()], [...acc.values()]);
    }
    cur = next;
  }
  return cur;
}
