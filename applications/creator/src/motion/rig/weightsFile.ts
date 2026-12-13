// The weights of a character rigged here, as the private file RIG_WEIGHTS_FILE: four (slot, weight) pairs per
// weld id of its bake (bake.ts), the slots naming bones through the table the rig document keeps
// (`CharacterRig.weights.bones`), so renaming, moving or deleting a bone never rewrites the file. The document
// also keeps the bake's key: weights made on other vertices are not read.
//
//   "CRW1"  u32 version  u32 weld count  then per weld: 4 x i16 slot (-1 none), then 4 x u16 weight (/ 65535)

import type { JointStreams } from './nearestWeights';
import type { WeightPatch } from './rigHistory';
import { newWeldWeights, type WeldWeights } from './smoothWeights';

const MAGIC = 0x31575243; // 'CRW1' little-endian
const VERSION = 1;

/** Weights by weld id, by slot (the `joint` field holds slots). */
export type SlotWeights = WeldWeights;

export function encodeWeights(w: SlotWeights): Uint8Array {
  const out = new Uint8Array(12 + w.count * 16);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, MAGIC, true); dv.setUint32(4, VERSION, true); dv.setUint32(8, w.count, true);
  let o = 12;
  for (let i = 0; i < w.count * 4; i++, o += 2) dv.setInt16(o, w.joint[i], true);
  for (let i = 0; i < w.count * 4; i++, o += 2) dv.setUint16(o, Math.round(Math.max(0, Math.min(1, w.weight[i])) * 65535), true);
  return out;
}

/** The file read back, or null when it is not one (or is from a later version). Weights are renormalised. */
export function decodeWeights(bytes: Uint8Array): SlotWeights | null {
  if (bytes.byteLength < 12) return null;
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (dv.getUint32(0, true) !== MAGIC || dv.getUint32(4, true) > VERSION) return null;
  const count = dv.getUint32(8, true);
  if (bytes.byteLength < 12 + count * 16) return null;
  const w = newWeldWeights(count);
  let o = 12;
  for (let i = 0; i < count * 4; i++, o += 2) w.joint[i] = dv.getInt16(o, true);
  for (let i = 0; i < count * 4; i++, o += 2) w.weight[i] = dv.getUint16(o, true) / 65535;
  for (let v = 0; v < count; v++) {
    let s = 0;
    for (let k = 0; k < 4; k++) if (w.joint[v * 4 + k] >= 0) s += w.weight[v * 4 + k];
    for (let k = 0; k < 4; k++) w.weight[v * 4 + k] = w.joint[v * 4 + k] >= 0 && s > 0 ? w.weight[v * 4 + k] / s : 0;
  }
  return w;
}

/** The pairs of `welds` (4 slots then 4 weights each), read out of `w`. */
export function readPairs(w: SlotWeights, welds: ArrayLike<number>): Float32Array {
  const out = new Float32Array(welds.length * 8);
  for (let i = 0; i < welds.length; i++) {
    const id = welds[i];
    for (let k = 0; k < 4; k++) { out[i * 8 + k] = w.joint[id * 4 + k]; out[i * 8 + 4 + k] = w.weight[id * 4 + k]; }
  }
  return out;
}

/** `w` with a patch's side written into it (in place). */
export function applyPatch(w: SlotWeights, patch: WeightPatch, side: 'before' | 'after'): void {
  const pairs = patch[side];
  for (let i = 0; i < patch.welds.length; i++) {
    const id = patch.welds[i];
    for (let k = 0; k < 4; k++) { w.joint[id * 4 + k] = pairs[i * 8 + k]; w.weight[id * 4 + k] = pairs[i * 8 + 4 + k]; }
  }
}

/** A copy of `w`. */
export function cloneWeights(w: SlotWeights): SlotWeights {
  return { joint: Int16Array.from(w.joint), weight: Float32Array.from(w.weight), count: w.count };
}

/**
 * The weights as the engine draws them, per vertex of each part: slots mapped to joints by `jointOfSlot` (a slot
 * whose bone is gone maps as the table says; -1 falls to joint 0), the pairs on one joint summed.
 */
export function slotStreams(parts: readonly { weld: Uint32Array }[], w: SlotWeights, jointOfSlot: readonly number[]): JointStreams[] {
  return parts.map(p => {
    const n = p.weld.length;
    const indices = new Float32Array(n * 4), weights = new Float32Array(n * 4);
    for (let v = 0; v < n; v++) {
      const id = p.weld[v];
      let used = 0;
      for (let k = 0; k < 4; k++) {
        const slot = w.joint[id * 4 + k];
        const wt = w.weight[id * 4 + k];
        if (slot < 0 || wt <= 0) continue;
        const j = jointOfSlot[slot] ?? -1;
        const joint = j >= 0 ? j : 0;
        let at = -1;
        for (let u = 0; u < used; u++) if (indices[v * 4 + u] === joint) { at = u; break; }
        if (at >= 0) weights[v * 4 + at] += wt;
        else { indices[v * 4 + used] = joint; weights[v * 4 + used] = wt; used++; }
      }
      if (!used) weights[v * 4] = 1;
    }
    return { indices, weights };
  });
}
