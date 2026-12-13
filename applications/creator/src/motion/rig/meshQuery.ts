// Questions the Rigger asks of the baked model's surface: where a click lands, where a limb's middle is along a
// line, how far a hand or a foot reaches. One BVH over every part (cleo/core/bvh), in the character's space.
//
// The middle of a limb ("X-ray"): every crossing of the surface along a line, paired in and out, gives the
// stretches of the line inside the mesh; a joint goes to the middle of the stretch it is in (or the nearest).
// A click works the same way from the camera: the first stretch the ray enters is the limb under the pointer,
// and its middle is where a marker or a joint belongs -- inside the arm, not on its skin.

import { vec3 } from 'gl-matrix';
import { BVH } from 'cleo/core/bvh';
import type { RigBake } from './bake';
import type { Vec3 } from './rigDoc';

export interface MeshQuery {
  bvh: BVH;
  positions: Float32Array;
  /** Model height, metres: the scale tolerances are taken against. */
  height: number;
}

/** One BVH over every part of the bake. */
export function meshQuery(bake: Pick<RigBake, 'parts' | 'height'>): MeshQuery {
  let nv = 0, ni = 0;
  for (const p of bake.parts) { nv += p.positions.length; ni += p.indices.length; }
  const positions = new Float32Array(nv), indices = new Uint32Array(ni);
  let vo = 0, io = 0;
  for (const p of bake.parts) {
    positions.set(p.positions, vo);
    const base = vo / 3;
    for (let i = 0; i < p.indices.length; i++) indices[io + i] = p.indices[i] + base;
    vo += p.positions.length; io += p.indices.length;
  }
  return { bvh: BVH.fromBuffers(positions, indices), positions, height: bake.height };
}

/** Every crossing of the surface along the line from `origin` in `dir` (unit), as distances, up to `max`. */
export function crossings(q: MeshQuery, origin: ArrayLike<number>, dir: ArrayLike<number>, max: number): number[] {
  const out: number[] = [];
  const o = vec3.fromValues(origin[0], origin[1], origin[2]), d = vec3.fromValues(dir[0], dir[1], dir[2]);
  const eps = q.height * 1e-5;
  let travelled = 0;
  for (let i = 0; i < 64; i++) {
    const hit = q.bvh.raycast(o, d);
    if (!hit) break;
    travelled += hit.t;
    if (travelled > max) break;
    // A ray through an edge meets both triangles at once: one crossing.
    if (!out.length || travelled - out[out.length - 1] > eps) out.push(travelled);
    vec3.scaleAndAdd(o, o, d, hit.t + eps);
    travelled += eps;
  }
  return out;
}

/** The stretches of the line inside the mesh, [in, out] along it. An odd crossing left over (an open mesh) closes at the last one. */
export function insideSpans(hits: number[]): [number, number][] {
  const spans: [number, number][] = [];
  for (let i = 0; i + 1 < hits.length; i += 2) spans.push([hits[i], hits[i + 1]]);
  return spans;
}

/**
 * `p` moved along `dir` to the middle of the stretch of mesh it is in, or the nearest one within `reach`
 * (metres either way). Unchanged where the line meets nothing.
 */
export function centreAlong(q: MeshQuery, p: ArrayLike<number>, dir: ArrayLike<number>, reach = q.height): Vec3 {
  const d = vec3.normalize(vec3.create(), [dir[0], dir[1], dir[2]]);
  const start = vec3.scaleAndAdd(vec3.create(), [p[0], p[1], p[2]], d, -reach);
  const spans = insideSpans(crossings(q, start, d, reach * 2));
  if (!spans.length) return [p[0], p[1], p[2]];
  let best = spans[0], bestGap = Infinity;
  for (const s of spans) {
    const gap = reach < s[0] ? s[0] - reach : reach > s[1] ? reach - s[1] : 0;
    if (gap < bestGap) { best = s; bestGap = gap; }
  }
  const t = (best[0] + best[1]) / 2;
  return [start[0] + d[0] * t, start[1] + d[1] * t, start[2] + d[2] * t];
}

/**
 * Where a ray (a click, from the camera) meets the model: the middle of the first stretch of mesh it enters,
 * or null when it misses. `surface`: the point where it enters.
 */
export function pickInside(q: MeshQuery, origin: ArrayLike<number>, dir: ArrayLike<number>): { inside: Vec3; surface: Vec3 } | null {
  const d = vec3.normalize(vec3.create(), [dir[0], dir[1], dir[2]]);
  const hits = crossings(q, origin, d, q.height * 100);
  if (!hits.length) return null;
  const a = hits[0], b = hits.length > 1 ? hits[1] : hits[0];
  const at = (t: number): Vec3 => [origin[0] + d[0] * t, origin[1] + d[1] * t, origin[2] + d[2] * t];
  return { inside: at((a + b) / 2), surface: at(a) };
}

/**
 * The furthest the mesh reaches from `from` along `dir` (unit), among vertices ahead of it and within `radius`
 * of the line: how far a hand or a foot goes. 0 when none are.
 */
export function reachAlong(q: MeshQuery, from: ArrayLike<number>, dir: ArrayLike<number>, radius: number, ahead = Infinity): number {
  const p = q.positions;
  let best = 0;
  for (let i = 0; i < p.length; i += 3) {
    const x = p[i] - from[0], y = p[i + 1] - from[1], z = p[i + 2] - from[2];
    const along = x * dir[0] + y * dir[1] + z * dir[2];
    if (along <= best || along > ahead) continue;
    const ox = x - dir[0] * along, oy = y - dir[1] * along, oz = z - dir[2] * along;
    if (ox * ox + oy * oy + oz * oz <= radius * radius) best = along;
  }
  return best;
}
