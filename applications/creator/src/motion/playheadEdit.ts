// Posing at the playhead: what you see is what you edit. The figure on screen is the motion at the frame
// under the playhead; grab it and you pose THAT frame -- the key there, or a new key made there from the
// figure as it stood. There is no separate list of poses to pick from first.
//
//   ON A KEY       the key's pose is edited. A pose other keys share is copied first, so only this frame
//                  changes -- except a closed loop's first and last keys, which stay one pose. A pose from
//                  the library is copied too: the library pose itself changes only when asked (Library ▸
//                  Update from this frame).
//   BETWEEN KEYS   a key is made at the frame, its pose the figure as the motion holds it there -- read off a
//                  STILL bake (no overlap, no life, no part delays), so making the key does not move anything.
//                  A hand or foot pinned at both neighbouring keys stays pinned in it.
//
// Pure: documents in, documents out.

import { bakeMotion, limbTipFrame, poseFromClip, type BakedClip } from './bakeMotion';
import { LIMBS, motionDuration, newId, presetBlend, type MotionDoc, type MotionKey, type MotionPose } from './motionDoc';
import type { MotionRig } from './motionRig';
import { motionClipTime } from './reference/transport';

/** Half a frame at the bake rate: the reach of "the key at this frame". */
export function frameTolerance(doc: MotionDoc, frameSeconds?: number): number {
  const f = Math.min(1 / Math.max(1, doc.fps), frameSeconds && frameSeconds > 0 ? frameSeconds : Infinity);
  return f * 0.5;
}

/** The key at time `t` (within `tol`), the nearest if more than one, or undefined. */
export function keyAt(doc: MotionDoc, t: number, tol: number): MotionKey | undefined {
  let best: MotionKey | undefined;
  for (const k of doc.keys) if (Math.abs(k.time - t) <= tol + 1e-9 && (!best || Math.abs(k.time - t) < Math.abs(best.time - t))) best = k;
  return best;
}

/** The key before time `t` (strictly), or undefined: what a reset goes back to. */
export function keyBefore(doc: MotionDoc, t: number, tol: number): MotionKey | undefined {
  let best: MotionKey | undefined;
  for (const k of doc.keys) if (k.time < t - tol && (!best || k.time > best.time)) best = k;
  return best;
}

/** The motion as poses alone: no overlap, no life, no part delays. Between keys it shows the plain blend. */
export function stillDoc(doc: MotionDoc): MotionDoc {
  return {
    ...doc, overlap: 0, variation: 0,
    parts: doc.parts.map(p => {
      if (!p.defaults) return p;
      const { offset: _o, overlap: _l, variation: _v, ...d } = p.defaults;
      return Object.keys(d).length ? { ...p, defaults: d } : { ...p, defaults: undefined };
    }),
    keys: doc.keys.map(k => {
      if (!k.parts) return k;
      const parts = Object.fromEntries(Object.entries(k.parts).map(([id, pb]) => { const { offset: _o, overlap: _l, variation: _v, ...rest } = pb; return [id, rest]; }));
      return { ...k, parts };
    }),
  };
}

const stillCache = new WeakMap<MotionDoc, { rig: MotionRig; clip: BakedClip }>();
/** The still bake of a document (see `stillDoc`), kept while the document and the rig are the same. */
export function stillClip(rig: MotionRig, doc: MotionDoc): BakedClip {
  const hit = stillCache.get(doc);
  if (hit && hit.rig === rig) return hit.clip;
  const clip = bakeMotion(rig, stillDoc(doc));
  stillCache.set(doc, { rig, clip });
  return clip;
}

/** The figure as the motion holds it at time `t` (a still bake), as a new pose. */
export function poseAtTime(rig: MotionRig, doc: MotionDoc, t: number, name: string): MotionPose {
  const still = stillClip(rig, doc);
  const len = still.samplers[0]?.input.at(-1) ?? 0;
  const clipT = motionClipTime(t, Math.max(len, motionDuration(doc)), doc.loop);
  const pose = poseFromClip(rig, still, Math.min(clipT, len), name);
  // Pins held on both sides stay pinned, where the blend has the hand or foot now.
  const before = [...doc.keys].reverse().find(k => k.time <= t), after = doc.keys.find(k => k.time >= t);
  const poses = new Map(doc.poses.map(p => [p.id, p]));
  const pa = before && poses.get(before.poseId), pb = after && poses.get(after.poseId);
  if (!pa || !pb) return pose;
  const ik: MotionPose['ik'] = {};
  for (const limb of LIMBS) {
    const ga = pa.ik?.[limb], gb = pb.ik?.[limb];
    if (!ga || !gb || ga.grip || gb.grip) continue;
    const frame = limbTipFrame(rig, { ...pose, ik: undefined }, limb);
    if (frame) ik[limb] = { pos: frame.pos, ...(ga.rot && gb.rot ? { rot: frame.rot } : {}), ...(ga.pole ? { pole: [...ga.pole] as [number, number, number] } : {}) };
  }
  return Object.keys(ik).length ? { ...pose, ik } : pose;
}

export interface EditTarget {
  doc: MotionDoc;
  keyId: string;
  poseId: string;
  /** A key was made for the edit (rather than one found at the frame). */
  created: boolean;
  /** The pose was a library pose, copied for this frame. */
  detachedFrom?: string;
}

/**
 * Make the frame at `t` editable: the key there with a pose only it uses, or a new key there. `t` is
 * already snapped to the frame grid; `tol` is half a frame.
 */
export function prepareEdit(rig: MotionRig, doc: MotionDoc, t: number, tol: number): EditTarget {
  const key = keyAt(doc, t, tol);
  if (!key) {
    const time = Math.max(0, t);
    const pose = poseAtTime(rig, doc, time, poseName(doc));
    const k: MotionKey = { id: newId(), poseId: pose.id, time, ...presetBlend() };
    const keys = [...doc.keys, k].sort((a, b) => a.time - b.time);
    return { doc: { ...doc, poses: [...doc.poses, pose], keys }, keyId: k.id, poseId: pose.id, created: true };
  }
  const pose = doc.poses.find(p => p.id === key.poseId)!;
  const sharers = doc.keys.filter(k => k.poseId === key.poseId);
  const loopPair = doc.loop && sharers.length === 2 && sharers[0].id === doc.keys[0].id && sharers[1].id === doc.keys[doc.keys.length - 1].id;
  if (!pose.assetId && (sharers.length === 1 || loopPair)) return { doc, keyId: key.id, poseId: pose.id, created: false };
  // Copy the pose for this key alone (a library pose's copy is the motion's own).
  const { assetId, ...own } = structuredClone(pose);
  const copy: MotionPose = { ...own, id: newId(), ...(assetId ? { name: `${pose.name} (edited)` } : {}) };
  const keys = doc.keys.map(k => (k.id === key.id ? { ...k, poseId: copy.id } : k));
  const stillUsed = keys.some(k => k.poseId === pose.id);
  const poses = [...(stillUsed ? doc.poses : doc.poses.filter(p => p.id !== pose.id)), copy];
  return { doc: { ...doc, poses, keys }, keyId: key.id, poseId: copy.id, created: false, ...(assetId ? { detachedFrom: assetId } : {}) };
}

/** The document with one pose replaced (by id). */
export function withPose(doc: MotionDoc, pose: MotionPose): MotionDoc {
  return { ...doc, poses: doc.poses.map(p => (p.id === pose.id ? pose : p)) };
}

/** A fresh pose name: "Pose 3". */
export function poseName(doc: MotionDoc): string {
  const used = new Set(doc.poses.map(p => p.name));
  for (let n = doc.poses.length + 1; ; n++) if (!used.has(`Pose ${n}`)) return `Pose ${n}`;
}

/** Whether a looping motion ends on a different pose from the one it starts on (it would jump as it wraps). */
export function loopIsOpen(doc: MotionDoc): boolean {
  if (!doc.loop || doc.keys.length < 2) return false;
  return doc.keys[0].poseId !== doc.keys[doc.keys.length - 1].poseId;
}

/** Close the loop: the last key takes the first key's pose (and the pose it had goes, if nothing else used it). */
export function closeLoop(doc: MotionDoc): MotionDoc {
  if (doc.keys.length < 2) return doc;
  const first = doc.keys[0], last = doc.keys[doc.keys.length - 1];
  if (first.poseId === last.poseId) return doc;
  const keys = doc.keys.map(k => (k.id === last.id ? { ...k, poseId: first.poseId } : k));
  const poses = doc.poses.filter(p => keys.some(k => k.poseId === p.id));
  return { ...doc, keys, poses };
}

/** Delete a key (never the last one left), and its pose when no other key uses it. */
export function removeKey(doc: MotionDoc, keyId: string): MotionDoc {
  if (doc.keys.length <= 1) return doc;
  const keys = doc.keys.filter(k => k.id !== keyId);
  return { ...doc, keys, poses: doc.poses.filter(p => keys.some(k => k.poseId === p.id)) };
}
