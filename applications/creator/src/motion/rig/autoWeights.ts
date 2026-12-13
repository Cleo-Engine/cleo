// Automatic skin weights, after geodesic voxel binding (Dionne and de Lasa, "Geodesic Voxel Binding for Production
// Character Meshes", 2013): the model made solid (voxelize.ts) and each bone's distance measured through that solid
// (geodesic.ts), from its segments -- head to each child's head, so the hips own the pelvis and a hand its palm.
//
// The distance through the body decides which bones may reach a vertex at all: those within REACH times the
// nearest's (a thigh is a long way from the other thigh, up and over the crotch, however close through the air).
// Among those, the straight distance to each bone's segments shares the weight out, (nearest / d)^SHARPNESS: it
// follows a limb's shape more closely than the voxel distance does. (Measured on the mannequin against the weights
// it shipped with, that agrees with them best; the paper's own falloff, w = 1 / ((1 - a) d + a d^2)^2, is `mode:
// 'geodesic'`.) The four largest are kept, then smoothed across the mesh's edges (smoothWeights.ts). At Fine
// quality a hand with fingers gets a finer grid of its own: at the body's resolution two fingers held together
// touch, and one would bend the other.
//
// Pure, with no engine: it runs in a worker (weightsWorker.ts) and in tests alike. Weights come back per weld id
// (bake.ts), the same for every vertex at one position.

import { geodesicField, type BoneSegment } from './geodesic';
import { segmentsDistance2 } from './nearestWeights';
import { newWeldWeights, setTopFour, smoothWeights, weldGraph, type WeldWeights } from './smoothWeights';
import { cellCentre, cellOf, voxelize, type VoxelGrid } from './voxelize';
import type { Vec3, WeightQuality } from './rigDoc';

export interface AutoWeightsJoint {
  /** The segments this joint weights (head to each child's head); none: an end, no weights. */
  segments: { a: Vec3; b: Vec3 }[];
  head: Vec3;
  /** The joint above, or -1. */
  parent: number;
}

export interface AutoWeightsInput {
  parts: { positions: Float32Array; indices: Uint32Array; weld: Uint32Array }[];
  weldCount: number;
  min: Vec3;
  max: Vec3;
  height: number;
  joints: AutoWeightsJoint[];
  quality: WeightQuality;
  /** Per part: the joint it follows wholly, or -1. */
  rigid: number[];
  /** Keep the left and right sides apart (a humanoid): a bone left of the middle never reaches the right. */
  sided: boolean;
  centreX: number;
  /** Geodesic mode: how sharply a bone's pull falls off with distance (the power on the falloff; 2 is the paper's, 4 the default). */
  stiffness?: number;
  /** Smoothing passes at the end. */
  smoothing?: number;
  /** Give hands a finer grid of their own (default: at Fine quality). */
  handPass?: boolean;
  /**
   * 'hybrid' (the default): the body decides which bones may reach a vertex, the straight distance how much each
   * gets. 'geodesic': the distance through the body decides both.
   */
  mode?: 'hybrid' | 'geodesic';
}

export interface AutoWeightsOptions {
  progress?: (fraction: number, label: string) => void;
  cancelled?: () => boolean;
}

/** Cells along the model's height, by quality. */
export const RESOLUTION: Record<WeightQuality, number> = { draft: 112, normal: 160, fine: 224 };
const ALPHA = 0.5;
/** Hybrid weights: a bone reaches a vertex when its distance through the body is within this many times the nearest's. */
const REACH = 1.6;
/** Hybrid weights: (nearest / d) to this power. */
const SHARPNESS = 8;

/** The paper's falloff, to the power `power` (2 is the paper's). */
const falloff = (d: number, scale: number, power: number) => { const x = d / scale; const f = (1 - ALPHA) * x + ALPHA * x * x; return Math.pow(f, -power); };

export function autoWeights(input: AutoWeightsInput, opts: AutoWeightsOptions = {}): WeldWeights {
  const { parts, weldCount, height: H, joints } = input;
  const progress = opts.progress ?? (() => {});
  const power = input.stiffness ?? 4;
  // A position per weld id.
  const weldPos = new Float32Array(weldCount * 3);
  for (const p of parts) for (let v = 0; v < p.weld.length; v++) {
    const w = p.weld[v];
    weldPos[w * 3] = p.positions[v * 3]; weldPos[w * 3 + 1] = p.positions[v * 3 + 1]; weldPos[w * 3 + 2] = p.positions[v * 3 + 2];
  }
  const out = newWeldWeights(weldCount);
  const live = joints.map((j, i) => (j.segments.length ? i : -1)).filter(i => i >= 0);
  if (!live.length) { for (let w = 0; w < weldCount; w++) { out.joint[w * 4] = 0; out.weight[w * 4] = 1; } return out; }

  // --- The body ---
  progress(0.02, 'Making the model solid');
  const h = H / RESOLUTION[input.quality];
  const grid = voxelize(parts, { min: input.min, max: input.max }, h);
  const sideOf = (j: AutoWeightsJoint) => {
    if (!input.sided) return 0;
    const dx = j.head[0] - input.centreX;
    return Math.abs(dx) < 0.02 * H ? 0 : dx > 0 ? 1 : -1;
  };
  const segments: BoneSegment[] = live.map(i => {
    const segs = joints[i].segments;
    const len = Math.max(...segs.map(s => Math.hypot(s.b[0] - s.a[0], s.b[1] - s.a[1], s.b[2] - s.a[2])));
    return { joint: i, segs, cutoff: Math.min(0.4 * H, Math.max(0.1 * H, 1.5 * len + 0.08 * H)), side: sideOf(joints[i]) };
  });
  const field = geodesicField(grid, segments, {
    centreX: input.sided ? input.centreX : undefined, cancelled: opts.cancelled, seedReach: 0.1 * H,
    progress: (d, t) => progress(0.05 + 0.65 * (d / Math.max(1, t)), 'Measuring through the body'),
  });
  const hybrid = (input.mode ?? 'hybrid') === 'hybrid' ? joints.map(j => j.segments) : undefined;
  weighFrom(grid, field, weldPos, weldCount, H, out, () => true, hybrid, power);

  // --- Each hand, finer ---
  const hands = (input.handPass ?? input.quality === 'fine') ? handsOf(joints) : [];
  hands.forEach((hand, hi) => {
    if (opts.cancelled?.()) return;
    progress(0.72 + 0.18 * (hi / hands.length), 'The fingers');
    const set = new Set([hand.joint, ...hand.below, ...(joints[hand.joint].parent >= 0 ? [joints[hand.joint].parent] : [])]);
    const lo: Vec3 = [Infinity, Infinity, Infinity], hiB: Vec3 = [-Infinity, -Infinity, -Infinity];
    for (const j of [hand.joint, ...hand.below]) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], joints[j].head[k]); hiB[k] = Math.max(hiB[k], joints[j].head[k]); }
    const pad = 0.3 * hand.length;
    for (let k = 0; k < 3; k++) { lo[k] -= pad; hiB[k] += pad; }
    const inside = (x: number, y: number, z: number) => x >= lo[0] && x <= hiB[0] && y >= lo[1] && y <= hiB[1] && z >= lo[2] && z <= hiB[2];
    // The triangles there, for a grid of their own.
    const sub = parts.map(p => {
      const keep: number[] = [];
      for (let t = 0; t + 2 < p.indices.length; t += 3) {
        for (let c = 0; c < 3; c++) { const v = p.indices[t + c] * 3; if (inside(p.positions[v], p.positions[v + 1], p.positions[v + 2])) { keep.push(p.indices[t], p.indices[t + 1], p.indices[t + 2]); break; } }
      }
      return { positions: p.positions, indices: Uint32Array.from(keep) };
    });
    const hg = voxelize(sub, { min: lo, max: hiB }, Math.max(hand.length / 40, 0.0015), 160);
    const segs = [...set].filter(j => joints[j].segments.length).map(j => ({ joint: j, segs: joints[j].segments, cutoff: 3 * hand.length, side: 0 }));
    const hf = geodesicField(hg, segs, { cancelled: opts.cancelled, seedReach: 0.25 * hand.length });
    weighFrom(hg, hf, weldPos, weldCount, H, out, w => {
      const x = weldPos[w * 3], y = weldPos[w * 3 + 1], z = weldPos[w * 3 + 2];
      return inside(x, y, z) && set.has(out.joint[w * 4]);
    }, hybrid, power);
  });

  // --- Where nothing reached: the nearest bones ---
  for (let w = 0; w < weldCount; w++) {
    if (out.joint[w * 4] >= 0) continue;
    const x = weldPos[w * 3], y = weldPos[w * 3 + 1], z = weldPos[w * 3 + 2];
    const js: number[] = [], ws: number[] = [];
    for (const i of live) { js.push(i); ws.push(falloff(Math.sqrt(segmentsDistance2(x, y, z, joints[i].segments)) + 1e-4 * H, H, power)); }
    setTopFour(out, w, js, ws);
  }

  // --- Smoothed over the mesh, then the rigid parts ---
  progress(0.92, 'Smoothing');
  const graph = weldGraph(parts, weldCount);
  const smooth = smoothWeights(out, graph, input.smoothing ?? 2, 0.5);
  parts.forEach((p, pi) => {
    const j = input.rigid[pi];
    if (j === undefined || j < 0) return;
    for (let v = 0; v < p.weld.length; v++) setTopFour(smooth, p.weld[v], [j], [1]);
  });
  progress(1, 'Done');
  return smooth;
}

/** Each weld id `take` accepts gets its weights from the field: its cell's (or the nearest solid neighbour's) nearest bones. */
function weighFrom(g: VoxelGrid, f: { K: number; joint: Int16Array; dist: Float32Array }, weldPos: Float32Array, count: number,
                   H: number, out: WeldWeights, take: (w: number) => boolean, segmentsOf?: readonly (readonly { a: Vec3; b: Vec3 }[])[],
                   power = 4): void {
  const c3 = [0, 0, 0];
  const js: number[] = [], ws: number[] = [];
  for (let w = 0; w < count; w++) {
    if (!take(w)) continue;
    const x = weldPos[w * 3], y = weldPos[w * 3 + 1], z = weldPos[w * 3 + 2];
    let c = cellOf(g, x, y, z), s = c >= 0 ? g.solidIndex[c] : -1;
    if (s < 0 && c >= 0) {
      // Just outside the solid (a vertex on the rim of a cell): the nearest solid neighbour.
      let best = Infinity;
      const i0 = c % g.nx, j0 = ((c - i0) / g.nx) % g.ny, k0 = Math.floor(c / (g.nx * g.ny));
      for (let dk = -1; dk <= 1; dk++) for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
        const i = i0 + di, j = j0 + dj, k = k0 + dk;
        if (i < 0 || j < 0 || k < 0 || i >= g.nx || j >= g.ny || k >= g.nz) continue;
        const cn = i + g.nx * (j + g.ny * k), sn = g.solidIndex[cn];
        if (sn < 0) continue;
        cellCentre(g, cn, c3);
        const d = Math.hypot(c3[0] - x, c3[1] - y, c3[2] - z);
        if (d < best) { best = d; s = sn; c = cn; }
      }
    }
    if (s < 0) continue;
    cellCentre(g, c, c3);
    const off = Math.hypot(c3[0] - x, c3[1] - y, c3[2] - z);
    js.length = 0; ws.length = 0;
    if (segmentsOf) {
      // Hybrid: the bones the body lets reach here (their distance through it not far past the nearest's), weighted
      // by how near they are straight (the joints' own segments), which follows the limbs' shape more closely.
      const g0 = f.dist[s * f.K];
      let e0 = Infinity;
      const es: number[] = [];
      for (let k = 0; k < f.K; k++) {
        const j = f.joint[s * f.K + k];
        if (j < 0 || f.dist[s * f.K + k] > g0 * REACH + 1.5 * g.h) break;
        const e = Math.sqrt(segmentsDistance2(x, y, z, segmentsOf[j])) + 0.25 * g.h;
        js.push(j); es.push(e);
        if (e < e0) e0 = e;
      }
      for (const e of es) ws.push(Math.pow(e0 / e, SHARPNESS));
    } else {
      for (let k = 0; k < f.K; k++) {
        const j = f.joint[s * f.K + k];
        if (j < 0) break;
        js.push(j);
        ws.push(falloff(Math.max(f.dist[s * f.K + k] + off, 0.25 * g.h), H, power));
      }
    }
    if (js.length) setTopFour(out, w, js, ws);
  }
}

/**
 * The hands: joints with three or more children, each a short chain (fingers, at most four joints each), and a
 * parent. Each with the joints below it and its length (the furthest of them from it).
 */
export function handsOf(joints: AutoWeightsJoint[]): { joint: number; below: number[]; length: number }[] {
  const kids: number[][] = joints.map(() => []);
  joints.forEach((j, i) => { if (j.parent >= 0) kids[j.parent].push(i); });
  const subtree = (i: number): number[] => { const out: number[] = []; const st = [...kids[i]]; while (st.length) { const k = st.pop()!; out.push(k); st.push(...kids[k]); } return out; };
  const out: { joint: number; below: number[]; length: number }[] = [];
  joints.forEach((j, i) => {
    if (j.parent < 0 || kids[i].length < 3) return;
    if (!kids[i].every(k => subtree(k).length <= 3)) return;
    const below = subtree(i);
    const length = Math.max(...below.map(k => Math.hypot(joints[k].head[0] - j.head[0], joints[k].head[1] - j.head[1], joints[k].head[2] - j.head[2])));
    if (length > 0) out.push({ joint: i, below, length });
  });
  return out;
}
