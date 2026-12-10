// How far a body bends: the natural limits a drag in the viewport keeps to, so a figure posed by pulling its
// joints about never folds a knee backwards or wrings its neck round.
//
//   HINGES  the elbows and the knees bend one way only, from straight to ~150°: the forearm toward the front
//           of the body, the shin toward the back (the bend directions of the engine's automatic ragdoll,
//           physics/ragdollProfile.ts `autoHumanoidProfile`).
//   CAPS    the spine, the chest, the neck, the head and the collarbones turn so far from rest and no
//           further (the same ragdoll's cones): a hand pulled out of reach leans the body only so much.
//
// The table is the Motion Creator's own, keyed by the rig's slots (motionRig.ts) -- which come from names,
// the skeleton's shape or the user's mapping -- rather than the ragdoll profile itself, which reads slots
// from names alone. Axes come from the rig's own rest pose, so a rig facing -Z or lying on its side bends
// the same way. Limits shape DRAGS only: the rotate rings and the exact sliders go wherever they are told.

import { quat, vec3 } from 'gl-matrix';
import { LIMB_CHAINS, type Limb } from './motionDoc';
import { upAxisOf, type MotionRig } from './motionRig';

/** The character's frame at rest, model space: up, its forward (where it faces) and its left. */
export interface RigAxes { up: vec3; forward: vec3; left: vec3 }

/** Up from the feet to the hips, left from the right limbs to the left ones, forward completing the frame. */
export function rigAxes(rig: MotionRig): RigAxes {
  const pos = rig.restModel.pos;
  const up = vec3.fromValues(0, 1, 0);
  const feet = ['foot.L', 'foot.R'].map(s => rig.bySlot.get(s)).filter((v): v is number => v !== undefined);
  if (rig.hips >= 0 && feet.length) {
    const axis = upAxisOf(rig.restModel, rig.hips, feet);
    vec3.set(up, 0, 0, 0);
    up[axis] = Math.sign(pos[rig.hips][axis] - pos[feet[0]][axis]) || 1;
  }
  const left = vec3.fromValues(1, 0, 0);
  for (const [l, r] of [['upperArm.L', 'upperArm.R'], ['upLeg.L', 'upLeg.R'], ['shoulder.L', 'shoulder.R'], ['hand.L', 'hand.R']]) {
    const a = rig.bySlot.get(l), b = rig.bySlot.get(r);
    if (a === undefined || b === undefined) continue;
    const d = vec3.sub(vec3.create(), pos[a], pos[b]);
    vec3.scaleAndAdd(d, d, up, -vec3.dot(d, up));
    if (vec3.length(d) > 1e-9) { vec3.normalize(left, d); break; }
  }
  const forward = vec3.normalize(vec3.create(), vec3.cross(vec3.create(), left, up));
  return { up, forward, left };
}

/** Furthest a hinge folds, degrees: the forearm or shin turned back on the bone above it. */
export const HINGE_MAX = 150;

/**
 * The way a limb's middle joint folds at rest, model space: the direction the lower bone swings toward as
 * it bends -- the forearm forward, the shin back.
 */
export function hingeBendDir(axes: RigAxes, limb: Limb): vec3 {
  return limb === 'handL' || limb === 'handR' ? vec3.clone(axes.forward) : vec3.negate(vec3.create(), axes.forward);
}

/** Most a bone turns from rest, degrees, by slot (absent: no cap). */
export const TURN_CAPS: Record<string, number> = {
  spine: 25, chest: 22, neck: 35, head: 40, shoulder: 25,
};
/** The cap for a spine bone the slots do not name (a Spine1 between spine and chest). */
export const SPINE_BONE_CAP = 22;

/** The cap a bone's turn from rest keeps to, degrees (Infinity: none). */
export function turnCap(rig: MotionRig, bone: number): number {
  const slot = rig.bones[bone].slot?.replace(/\.[LR]$/, '');
  return slot && TURN_CAPS[slot] !== undefined ? TURN_CAPS[slot] : Infinity;
}

/**
 * `delta` (a bone's turn from rest) held to `capDeg`, or to where it already was when it started further
 * out (`startDeg`): a limit stops a drag going further, it never yanks a pose back.
 */
export function capTurn(delta: quat, capDeg: number, startDeg = 0): quat {
  const limit = Math.max(capDeg, startDeg) * Math.PI / 180;
  const q = quat.normalize(quat.create(), delta);
  if (q[3] < 0) quat.scale(q, q, -1);
  const angle = 2 * Math.acos(Math.min(1, q[3]));
  if (!Number.isFinite(limit) || angle <= limit + 1e-9) return q;
  return quat.slerp(quat.create(), quat.create(), q, limit / angle);
}

/** A rotation's angle, degrees (0..180). */
export function turnDegrees(q: quat): number {
  const w = Math.min(1, Math.abs(q[3]) / Math.max(1e-12, Math.hypot(q[0], q[1], q[2], q[3])));
  return 2 * Math.acos(w) * 180 / Math.PI;
}

/**
 * The fold of a limb's middle joint, signed degrees: positive the way the joint bends (by `bendDir`, carried
 * with the upper bone), negative bent backwards, 0 straight.
 */
export function hingeFold(root: vec3, mid: vec3, tip: vec3, bendDir: vec3): number {
  const upper = vec3.normalize(vec3.create(), vec3.sub(vec3.create(), mid, root));
  const lower = vec3.normalize(vec3.create(), vec3.sub(vec3.create(), tip, mid));
  const angle = Math.acos(Math.max(-1, Math.min(1, vec3.dot(upper, lower)))) * 180 / Math.PI;
  // Which way: the lower bone's swing off the upper, against the way it should go.
  const swing = vec3.scaleAndAdd(vec3.create(), lower, upper, -vec3.dot(lower, upper));
  const want = vec3.scaleAndAdd(vec3.create(), bendDir, upper, -vec3.dot(bendDir, upper));
  if (vec3.length(swing) < 1e-6 || vec3.length(want) < 1e-6) return angle;
  return vec3.dot(swing, want) >= 0 ? angle : -angle;
}

/** Per rig, each limb's hinge axis in its upper bone's own frame (see `limbHinge`). */
const hingeCache = new WeakMap<MotionRig, Partial<Record<Limb, { hingeLocal: vec3 } | null>>>();

/**
 * A limb's hinge: the axis its middle joint folds about, held in the upper bone's own frame so it turns with
 * the upper arm or thigh. A rest pose already bent the right way gives its own; a straight one folds toward
 * `hingeBendDir`. Null when the limb is missing or has no length.
 */
export function limbHinge(rig: MotionRig, limb: Limb): { hingeLocal: vec3 } | null {
  let byLimb = hingeCache.get(rig);
  if (!byLimb) { byLimb = {}; hingeCache.set(rig, byLimb); }
  if (byLimb[limb] !== undefined) return byLimb[limb]!;
  const [r, m, t] = LIMB_CHAINS[limb].map(s => rig.bySlot.get(s));
  if (r === undefined || m === undefined || t === undefined) return (byLimb[limb] = null);
  const pos = rig.restModel.pos;
  const upper = vec3.normalize(vec3.create(), vec3.sub(vec3.create(), pos[m], pos[r]));
  const lower = vec3.normalize(vec3.create(), vec3.sub(vec3.create(), pos[t], pos[m]));
  const own = vec3.cross(vec3.create(), upper, lower);
  const wanted = vec3.cross(vec3.create(), upper, hingeBendDir(rigAxes(rig), limb));
  const axis = vec3.length(own) > Math.sin(10 * Math.PI / 180) && vec3.dot(own, wanted) > 0 ? own : wanted;
  if (vec3.length(axis) < 1e-6) return (byLimb[limb] = null);
  vec3.normalize(axis, axis);
  return (byLimb[limb] = { hingeLocal: vec3.transformQuat(vec3.create(), axis, quat.invert(quat.create(), rig.restModel.rot[r])) });
}

/**
 * A pole for the two-bone solver when a limb is held dead straight: a straight limb has no bend of its own,
 * and the solver would pick a side at random -- a crouch over planted feet could fold the knees backwards.
 * The pole sends the middle joint the way its hinge folds (a knee forward, an elbow back). Undefined for a
 * limb with any bend of its own, which keeps its bend plane as before.
 */
export function straightLimbPole(rig: MotionRig, limb: Limb, root: vec3, mid: vec3, tip: vec3, upperModelRot: quat): vec3 | undefined {
  const upper = vec3.sub(vec3.create(), mid, root), lower = vec3.sub(vec3.create(), tip, mid);
  const a = vec3.length(upper), b = vec3.length(lower);
  if (a < 1e-9 || b < 1e-9) return undefined;
  const bend = vec3.length(vec3.cross(vec3.create(), upper, lower)) / (a * b);
  if (bend > 1e-3) return undefined;
  const hinge = limbHinge(rig, limb);
  if (!hinge) return undefined;
  const axis = vec3.transformQuat(vec3.create(), hinge.hingeLocal, upperModelRot);
  const dir = vec3.normalize(vec3.create(), vec3.sub(vec3.create(), tip, root));
  const out = vec3.cross(vec3.create(), dir, axis);
  if (vec3.length(out) < 1e-6) return undefined;
  vec3.normalize(out, out);
  return vec3.scaleAndAdd(vec3.create(), mid, out, a + b);
}
