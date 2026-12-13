// The weight brush: dabs that add weight for a bone, take it away, or smooth the weights, under a falloff, on
// the weights by weld id (smoothWeights.ts) so a seam never splits. Weights stay normalised as they change (what
// one bone gains the others give up, in proportion; what it loses goes to them, or to its parent when it was
// alone), and each vertex keeps four bones at most. With Mirror, the same dab lands on the other side of the body
// for the mirrored bone.

import { mirrorBoneName } from 'cleo/animation/boneNames';
import { setTopFour, type WeldGraph, type WeldWeights } from './smoothWeights';
import type { Vec3 } from './rigDoc';

export type BrushMode = 'add' | 'remove' | 'smooth';

export interface Dab {
  mode: BrushMode;
  /** The bone painted, by slot. */
  slot: number;
  /** Where weight taken from a vertex the bone held alone goes (its parent's slot). */
  fallbackSlot: number;
  /** 0..1: how much of the way one dab goes at the brush's centre. */
  strength: number;
}

/** A smooth falloff, 1 at the centre to 0 at the rim. */
export const brushFalloff = (d: number, radius: number) => { const t = Math.min(1, d / radius); const u = 1 - t * t; return u * u; };

const pairsOf = (w: WeldWeights, id: number): Map<number, number> => {
  const m = new Map<number, number>();
  for (let k = 0; k < 4; k++) { const j = w.joint[id * 4 + k]; if (j >= 0 && w.weight[id * 4 + k] > 0) m.set(j, (m.get(j) ?? 0) + w.weight[id * 4 + k]); }
  return m;
};

/**
 * One dab on `w` (in place): each of `welds` moved by `amount[i]` (strength times falloff, 0..1). Smooth reads its
 * neighbours (`graph`) as they were before the dab. Returns the welds that changed.
 */
export function applyDab(w: WeldWeights, welds: ArrayLike<number>, amount: ArrayLike<number>, dab: Dab, graph?: WeldGraph): number[] {
  const changed: number[] = [];
  const before = dab.mode === 'smooth' ? new Map<number, Map<number, number>>() : null;
  if (before && graph) for (let i = 0; i < welds.length; i++) {
    const id = welds[i];
    before.set(id, pairsOf(w, id));
    for (let e = graph.start[id]; e < graph.start[id + 1]; e++) { const n = graph.adj[e]; if (!before.has(n)) before.set(n, pairsOf(w, n)); }
  }
  for (let i = 0; i < welds.length; i++) {
    const id = welds[i], a = Math.max(0, Math.min(1, amount[i]));
    if (a <= 0) continue;
    const cur = pairsOf(w, id);
    if (dab.mode === 'smooth') {
      if (!graph || !before) continue;
      const s = graph.start[id], e = graph.start[id + 1];
      if (s === e) continue;
      const next = new Map<number, number>();
      for (const [j, v] of cur) next.set(j, v * (1 - a));
      for (let k = s; k < e; k++) for (const [j, v] of before.get(graph.adj[k])!) next.set(j, (next.get(j) ?? 0) + v * a / (e - s));
      setTopFour(w, id, [...next.keys()], [...next.values()], 0.005);
    } else if (dab.mode === 'add') {
      // A fifth bone takes the place of the weakest of four, so what it gains is never pruned straight away.
      if (!cur.has(dab.slot) && cur.size >= 4) {
        const [weakest, wv] = [...cur.entries()].reduce((m, e) => (e[1] < m[1] ? e : m));
        cur.delete(weakest);
        const left = 1 - wv;
        if (left > 1e-9) for (const [j, v] of cur) cur.set(j, v / left);
      }
      const had = cur.get(dab.slot) ?? 0;
      const target = had + (1 - had) * a;
      const rest = 1 - had;
      const next = new Map<number, number>();
      for (const [j, v] of cur) if (j !== dab.slot) next.set(j, rest > 1e-9 ? v * (1 - target) / rest : 0);
      next.set(dab.slot, target);
      setTopFour(w, id, [...next.keys()], [...next.values()], 0.005);
    } else {
      const had = cur.get(dab.slot) ?? 0;
      if (had <= 0) continue;
      const target = had * (1 - a);
      const others = [...cur.entries()].filter(([j]) => j !== dab.slot);
      const othersSum = others.reduce((n, [, v]) => n + v, 0);
      const next = new Map<number, number>();
      if (othersSum > 1e-9) for (const [j, v] of others) next.set(j, v + (had - target) * v / othersSum);
      else next.set(dab.fallbackSlot, had - target);
      next.set(dab.slot, (next.get(dab.slot) ?? 0) + target);
      setTopFour(w, id, [...next.keys()], [...next.values()], 0.005);
    }
    changed.push(id);
  }
  return changed;
}

/**
 * Each weld's mirror image across x = `centreX` (its position reflected, the nearest weld within `tolerance`), or
 * -1 where there is none.
 */
export function mirrorWelds(weldPos: Float32Array, centreX: number, tolerance: number): Int32Array {
  const n = weldPos.length / 3;
  const cell = Math.max(tolerance, 1e-6);
  const grid = new Map<string, number[]>();
  const key = (x: number, y: number, z: number) => `${Math.floor(x / cell)},${Math.floor(y / cell)},${Math.floor(z / cell)}`;
  for (let i = 0; i < n; i++) {
    const k = key(weldPos[i * 3], weldPos[i * 3 + 1], weldPos[i * 3 + 2]);
    const list = grid.get(k);
    if (list) list.push(i); else grid.set(k, [i]);
  }
  const out = new Int32Array(n).fill(-1);
  for (let i = 0; i < n; i++) {
    const x = 2 * centreX - weldPos[i * 3], y = weldPos[i * 3 + 1], z = weldPos[i * 3 + 2];
    const cx = Math.floor(x / cell), cy = Math.floor(y / cell), cz = Math.floor(z / cell);
    let best = -1, bd = tolerance * tolerance;
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++) {
      for (const j of grid.get(`${cx + dx},${cy + dy},${cz + dz}`) ?? []) {
        const d = (weldPos[j * 3] - x) ** 2 + (weldPos[j * 3 + 1] - y) ** 2 + (weldPos[j * 3 + 2] - z) ** 2;
        if (d <= bd) { bd = d; best = j; }
      }
    }
    out[i] = best;
  }
  return out;
}

/** The welds within `radius` of `centre` (by `pos`, 3 per weld), with their distance; `accept` filters (front faces). */
export function weldsWithin(pos: Float32Array, centre: Vec3, radius: number, accept?: (weld: number) => boolean): { welds: number[]; dist: number[] } {
  const welds: number[] = [], dist: number[] = [];
  const r2 = radius * radius;
  for (let i = 0; i < pos.length / 3; i++) {
    const d2 = (pos[i * 3] - centre[0]) ** 2 + (pos[i * 3 + 1] - centre[1]) ** 2 + (pos[i * 3 + 2] - centre[2]) ** 2;
    if (d2 > r2 || (accept && !accept(i))) continue;
    welds.push(i); dist.push(Math.sqrt(d2));
  }
  return { welds, dist };
}

/** The bone on the other side of the body, by name (Left/Right, .L/.R...), or the bone itself. */
export function mirrorBoneOf(bones: readonly { id: string; name: string }[], id: string): string {
  const b = bones.find(x => x.id === id);
  const name = b ? mirrorBoneName(b.name) : null;
  return (name && bones.find(x => x.name === name)?.id) || id;
}
