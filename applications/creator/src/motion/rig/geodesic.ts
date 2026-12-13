// How far each bone is from every cell of the solid model, measured THROUGH it (Dionne and de Lasa's geodesic
// voxel binding, 2013): Dijkstra from the cells the bone's segment passes through, to the cells around, in 26
// directions. A thigh's distance to the other thigh goes up to the groin and down again, so it never claims it.
//
// Each bone's search stops at its cutoff (a few bone lengths): a finger never walks the whole body. Each cell
// keeps the K nearest bones. A bone lying outside the mesh (a tail bone drawn a little off) seeds from the solid
// cells nearest it instead. With `centreX`, a bone with a side (`side` 1 for the left, at +X; -1 for the right)
// cannot cross the middle of the body: a humanoid's left leg never reaches the right one through the crotch.

import { MinHeap } from './minHeap';
import { segmentsDistance2 } from './nearestWeights';
import { cellCentre, type VoxelGrid } from './voxelize';
import type { Vec3 } from './rigDoc';

export interface BoneSegment {
  /** The joint whose weights these are. */
  joint: number;
  /** Its segments (head to each child's head): the search starts from all of them. */
  segs: { a: Vec3; b: Vec3 }[];
  /** How far, metres, its distance is followed. */
  cutoff: number;
  /** 1: on the left (+X) side, -1: on the right, 0: in the middle. */
  side: number;
}

export interface GeodesicField {
  K: number;
  /** Per solid cell, K joints nearest it (-1: none), nearest first. */
  joint: Int16Array;
  /** Their distances, metres. */
  dist: Float32Array;
}

export interface FieldOptions {
  K?: number;
  /** The middle of the body, for the side barrier; absent: no barrier. */
  centreX?: number;
  progress?: (done: number, total: number) => void;
  /** Polled between bones: true stops the work (the field so far is returned). */
  cancelled?: () => boolean;
  /** How far, metres, a bone lying outside the solid looks for cells to start from. */
  seedReach?: number;
}

/** The 26 neighbours: their step along x (for the side barrier) and their length in cells. */
const STEP_DX = new Int8Array(26), STEP_LEN = new Float64Array(26);
const STEP_OF: [number, number, number][] = [];
for (let dz = -1; dz <= 1; dz++) for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
  if (!dx && !dy && !dz) continue;
  STEP_DX[STEP_OF.length] = dx; STEP_LEN[STEP_OF.length] = Math.hypot(dx, dy, dz);
  STEP_OF.push([dx, dy, dz]);
}

export function geodesicField(g: VoxelGrid, bones: readonly BoneSegment[], opts: FieldOptions = {}): GeodesicField {
  const K = opts.K ?? 6;
  const n = g.solid.length;
  const joint = new Int16Array(n * K).fill(-1);
  const dist = new Float32Array(n * K).fill(Infinity);
  // Float64, as the heap's keys are: a float32 copy rounding up would let an equal path in again, and in a
  // uniform grid of equal paths that re-expands the same cells over and over.
  const d = new Float64Array(n).fill(Infinity);
  const touched: number[] = [];
  const heap = new MinHeap(4096);
  const { nx, ny, nz, h } = g;
  const centre = [0, 0, 0];
  const barrier = opts.centreX;
  // Neighbours as offsets into the grid. Solid cells never touch its border (voxelize leaves two empty cells
  // round the model), so a neighbour of a solid cell is always on the grid.
  const offset = new Int32Array(26), cost = new Float64Array(26);
  STEP_OF.forEach(([dx, dy, dz], i) => { offset[i] = dx + nx * (dy + ny * dz); cost[i] = STEP_LEN[i] * h; });
  const solidIndex = g.solidIndex, solid = g.solid;

  bones.forEach((bone, bi) => {
    if (opts.cancelled?.()) return;
    opts.progress?.(bi, bones.length);
    for (const s of touched) d[s] = Infinity;
    touched.length = 0;
    heap.clear();
    // The side barrier as a column of cells: a left bone keeps to columns from `minI` on, a right one up to `maxI`.
    const sided = barrier !== undefined && bone.side !== 0;
    const edge = sided ? (barrier! - g.origin[0]) / h - 0.5 : 0;
    const minI = sided && bone.side > 0 ? Math.ceil(edge - 1.5) : -Infinity;
    const maxI = sided && bone.side < 0 ? Math.floor(edge + 1.5) : Infinity;
    const allowed = (c: number) => { const i = c % nx; return i >= minI && i <= maxI; };
    const seed = (c: number) => {
      const s = g.solidIndex[c];
      if (s < 0 || !allowed(c)) return false;
      cellCentre(g, c, centre);
      const dd = Math.sqrt(segmentsDistance2(centre[0], centre[1], centre[2], bone.segs));
      if (dd < d[s]) { if (d[s] === Infinity) touched.push(s); d[s] = dd; heap.push(dd, s); }
      return true;
    };
    // The cells along each segment; if none is solid, the solid cells nearest them, in growing shells.
    let any = false;
    for (const sg of bone.segs) {
      const len = Math.hypot(sg.b[0] - sg.a[0], sg.b[1] - sg.a[1], sg.b[2] - sg.a[2]);
      const samples = Math.max(1, Math.ceil(len / (0.5 * h)));
      for (let i = 0; i <= samples; i++) {
        const t = i / samples;
        const x = sg.a[0] + (sg.b[0] - sg.a[0]) * t, y = sg.a[1] + (sg.b[1] - sg.a[1]) * t, z = sg.a[2] + (sg.b[2] - sg.a[2]) * t;
        const ci = Math.floor((x - g.origin[0]) / h), cj = Math.floor((y - g.origin[1]) / h), ck = Math.floor((z - g.origin[2]) / h);
        if (ci < 0 || cj < 0 || ck < 0 || ci >= nx || cj >= ny || ck >= nz) continue;
        if (seed(ci + nx * (cj + ny * ck))) any = true;
      }
    }
    const reach = Math.min(bone.cutoff, opts.seedReach ?? bone.cutoff);
    for (let r = 1; !any && r * h <= reach; r *= 2) {
      for (const sg of bone.segs) {
        const lo = [0, 1, 2].map(k => Math.floor((Math.min(sg.a[k], sg.b[k]) - r * h - g.origin[k]) / h));
        const hi = [0, 1, 2].map(k => Math.floor((Math.max(sg.a[k], sg.b[k]) + r * h - g.origin[k]) / h));
        for (let k = Math.max(0, lo[2]); k <= Math.min(nz - 1, hi[2]); k++)
          for (let j = Math.max(0, lo[1]); j <= Math.min(ny - 1, hi[1]); j++)
            for (let i = Math.max(0, lo[0]); i <= Math.min(nx - 1, hi[0]); i++) if (seed(i + nx * (j + ny * k))) any = true;
      }
    }
    // Dijkstra through the solid, no further than the cutoff.
    const cutoff = bone.cutoff;
    while (heap.size) {
      const s = heap.pop();
      const ds = heap.lastKey;
      if (ds > d[s]) continue;
      const c = solid[s];
      const i = c % nx;
      for (let n2 = 0; n2 < 26; n2++) {
        const sn = solidIndex[c + offset[n2]];
        if (sn < 0) continue;
        const nd = ds + cost[n2];
        if (nd >= d[sn] || nd > cutoff) continue;
        if (sided) { const ii = i + STEP_DX[n2]; if (ii < minI || ii > maxI) continue; }
        if (d[sn] === Infinity) touched.push(sn);
        d[sn] = nd;
        heap.push(nd, sn);
      }
    }
    // Into each cell's K nearest.
    for (const s of touched) {
      const v = d[s];
      if (v === Infinity) continue;
      const base = s * K;
      if (v >= dist[base + K - 1]) continue;
      let k = K - 1;
      while (k > 0 && dist[base + k - 1] > v) { dist[base + k] = dist[base + k - 1]; joint[base + k] = joint[base + k - 1]; k--; }
      dist[base + k] = v; joint[base + k] = bone.joint;
    }
  });
  opts.progress?.(bones.length, bones.length);
  return { K, joint, dist };
}
