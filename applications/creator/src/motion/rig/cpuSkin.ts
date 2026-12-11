// The model as one mesh over its weld ids (bake.ts), posed on the CPU the way the engine's skinning poses it on
// the GPU: each position the weighted sum of its joints' skinning matrices (joint global x inverse bind) applied
// to it. What the weight brush picks on and measures with, so a stroke lands where the posed figure is drawn.

import { BVH } from 'cleo/core/bvh';
import type { RigBake } from './bake';
import type { WeldWeights } from './smoothWeights';

export interface WeldMesh {
  /** Rest positions and normals, 3 per weld. */
  pos: Float32Array;
  nrm: Float32Array;
  /** Triangles over weld ids. */
  tris: Uint32Array;
}

/** The bake as one mesh over weld ids (a vertex at one position, whatever part or seam). */
export function weldMesh(bake: Pick<RigBake, 'parts' | 'weldCount'>): WeldMesh {
  const pos = new Float32Array(bake.weldCount * 3), nrm = new Float32Array(bake.weldCount * 3);
  let nt = 0;
  for (const p of bake.parts) nt += p.indices.length;
  const tris = new Uint32Array(nt);
  let o = 0;
  for (const p of bake.parts) {
    for (let v = 0; v < p.weld.length; v++) {
      const w = p.weld[v];
      for (let k = 0; k < 3; k++) { pos[w * 3 + k] = p.positions[v * 3 + k]; nrm[w * 3 + k] += p.normals[v * 3 + k]; }
    }
    for (let i = 0; i < p.indices.length; i++) tris[o++] = p.weld[p.indices[i]];
  }
  for (let w = 0; w < bake.weldCount; w++) {
    const l = Math.hypot(nrm[w * 3], nrm[w * 3 + 1], nrm[w * 3 + 2]) || 1;
    nrm[w * 3] /= l; nrm[w * 3 + 1] /= l; nrm[w * 3 + 2] /= l;
  }
  return { pos, nrm, tris };
}

/**
 * Positions and normals posed by `mats` (16 per joint, column-major skinning matrices) under weights by joint
 * (`ww`, per weld). Normals take the matrices' linear part and are renormalised.
 */
export function skinWelds(mesh: WeldMesh, ww: WeldWeights, mats: Float32Array): { pos: Float32Array; nrm: Float32Array } {
  const n = mesh.pos.length / 3;
  const pos = new Float32Array(n * 3), nrm = new Float32Array(n * 3);
  for (let w = 0; w < n; w++) {
    const x = mesh.pos[w * 3], y = mesh.pos[w * 3 + 1], z = mesh.pos[w * 3 + 2];
    const nx = mesh.nrm[w * 3], ny = mesh.nrm[w * 3 + 1], nz = mesh.nrm[w * 3 + 2];
    let px = 0, py = 0, pz = 0, qx = 0, qy = 0, qz = 0, total = 0;
    for (let k = 0; k < 4; k++) {
      const j = ww.joint[w * 4 + k], a = ww.weight[w * 4 + k];
      if (j < 0 || a <= 0 || (j + 1) * 16 > mats.length) continue;
      const m = j * 16;
      px += a * (mats[m] * x + mats[m + 4] * y + mats[m + 8] * z + mats[m + 12]);
      py += a * (mats[m + 1] * x + mats[m + 5] * y + mats[m + 9] * z + mats[m + 13]);
      pz += a * (mats[m + 2] * x + mats[m + 6] * y + mats[m + 10] * z + mats[m + 14]);
      qx += a * (mats[m] * nx + mats[m + 4] * ny + mats[m + 8] * nz);
      qy += a * (mats[m + 1] * nx + mats[m + 5] * ny + mats[m + 9] * nz);
      qz += a * (mats[m + 2] * nx + mats[m + 6] * ny + mats[m + 10] * nz);
      total += a;
    }
    if (total <= 0) { px = x; py = y; pz = z; qx = nx; qy = ny; qz = nz; }
    const l = Math.hypot(qx, qy, qz) || 1;
    pos[w * 3] = px; pos[w * 3 + 1] = py; pos[w * 3 + 2] = pz;
    nrm[w * 3] = qx / l; nrm[w * 3 + 1] = qy / l; nrm[w * 3 + 2] = qz / l;
  }
  return { pos, nrm };
}

/** A BVH over the weld mesh at these positions, for picking. */
export const weldBvh = (pos: Float32Array, tris: Uint32Array) => BVH.fromBuffers(pos, tris);
