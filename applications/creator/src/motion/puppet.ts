// Posing the character like an action figure: grab a joint and pull, and the figure follows the way a
// jointed toy would -- every bone keeps its length, elbows and knees bend only the way they bend, and the
// pose stays exactly where it is let go.
//
//   HANDLES   the points you grab (`puppetHandles`): the hips, the chest, the head, the shoulders, the elbows
//             and knees, the hands and feet, the toes; with Details, the fingers and every other joint.
//   A HAND    or a foot is pulled with the two-bone solver, the elbow or knee bending the way it bends (a limb
//             already bent keeps its bend; a straight one folds anatomically). Pulled out of reach, a hand
//             leans the collarbone and then the spine after it, each only so far.
//   AN ELBOW  or a knee swings the bone above it about the shoulder or hip; the forearm or shin rides along.
//             With the hand or foot pinned, it turns the limb about the line to the pin instead.
//   THE HEAD  and the chest bend the neck or the spine, the turn shared along it and capped bone by bone.
//   THE HIPS  move the body. The feet stay planted unless told to come along (`hipsFeet`); pinned hands and
//             feet always stay.
//   ALT       turns only the bone above the joint: the limb pivots at its joint, rigid below.
//
// A PIN is an IK goal on a hand or foot (motionDoc.ts `IkGoal`): it is saved with the pose and holds through
// the bake. Every drag solves from the pose as it was when the drag began, so a long drag never drifts, and
// writes ordinary pose entries (turns from rest) -- the same values the exact sliders edit.

import { quat, vec3 } from 'gl-matrix';
import { solveTwoBone } from 'cleo/animation/ik';
import { solvedPoseLocals } from './bakeMotion';
import { LIMB_CHAINS, LIMBS, eulerToQuat, quatToEuler, type IkGoal, type Limb, type MotionPose, type PoseBone } from './motionDoc';
import { modelPose, type MotionRig } from './motionRig';
import { signedAngleBetween } from 'cleo/core/math';
import { HINGE_MAX, SPINE_BONE_CAP, capTurn, hingeBendDir, hingeFold, limbHinge, rigAxes, straightLimbPole, turnCap, turnDegrees } from './jointLimits';
import { chainOf, dragJoint, isAbove, offsetJoint, turnFor, withBone } from './poseDrag';

export type HandleKind = 'root' | 'spine' | 'head' | 'shoulder' | 'mid' | 'tip' | 'swing' | 'generic';

export interface PuppetHandle {
  /** Stable across poses: the bone's name. */
  id: string;
  /** The bone whose joint (or, for the head, whose far end) the handle sits on. */
  bone: number;
  kind: HandleKind;
  /** The limb a hand, foot, elbow or knee belongs to. */
  limb?: Limb;
  /** What the handle is called on screen ("Left elbow"). */
  label: string;
  /** Shown only with Details on (fingers, twist bones, the rest). */
  detail: boolean;
}

export type HipsFeet = 'planted' | 'body';

export interface PuppetOptions {
  /** Keep to the natural limits (jointLimits.ts). */
  limits: boolean;
  /** What a hips drag does with feet that are not pinned. */
  hipsFeet: HipsFeet;
  /** Turn only the bone above the joint (Alt held). */
  alt: boolean;
}

export const DEFAULT_PUPPET: PuppetOptions = { limits: true, hipsFeet: 'planted', alt: false };

const SIDE: Record<string, string> = { L: 'Left', R: 'Right' };
/** A model-space point as the document stores it: plain numbers, to a hundredth of a millimetre. */
const tidy = (p: ArrayLike<number>): [number, number, number] => [0, 1, 2].map(k => Math.round(p[k] * 1e5) / 1e5) as [number, number, number];
const FOLDED_REACH = 0.98;

/** A friendly name for a bone: its slot's ("Left elbow" for a forearm joint), else its own, decoration off. */
export function handleLabel(rig: MotionRig, bone: number): string {
  const slot = rig.bones[bone].slot;
  const sided = slot?.match(/^(.*)\.([LR])$/);
  const base = sided ? sided[1] : slot;
  const names: Record<string, string> = {
    hips: 'Hips', spine: 'Spine', chest: 'Chest', neck: 'Neck', head: 'Head', shoulder: 'Collarbone', upperArm: 'Shoulder', foreArm: 'Elbow',
    hand: 'Hand', upLeg: 'Hip joint', leg: 'Knee', foot: 'Foot', toe: 'Toes',
  };
  const name = base ? names[base] : undefined;
  if (name) return sided ? `${SIDE[sided[2]]} ${name.toLowerCase()}` : name;
  return rig.bones[bone].name.replace(/^.*[:|]/, '');
}

/**
 * The points the figure can be grabbed by, in the order they are drawn. A rig with no humanoid found (a
 * tail, a crane) gets one generic handle per joint, posed by FABRIK as before.
 */
export function puppetHandles(rig: MotionRig): PuppetHandle[] {
  const out: PuppetHandle[] = [];
  const used = new Set<number>();
  const add = (bone: number | undefined, kind: HandleKind, limb?: Limb, label?: string) => {
    if (bone === undefined || bone < 0 || used.has(bone)) return;
    used.add(bone);
    out.push({ id: rig.bones[bone].name, bone, kind, ...(limb ? { limb } : {}), label: label ?? handleLabel(rig, bone), detail: false });
  };
  const humanoid = rig.bySlot.has('hips');
  if (humanoid) {
    add(rig.hips, 'root', undefined, 'Hips');
    const top = torsoTop(rig);
    if (top !== undefined) add(top, 'spine', undefined, 'Chest');
    add(rig.bySlot.get('head'), 'head', undefined, 'Head');
    for (const s of ['L', 'R'] as const) {
      const hand: Limb = s === 'L' ? 'handL' : 'handR', foot: Limb = s === 'L' ? 'footL' : 'footR';
      if (rig.bySlot.has(`shoulder.${s}`)) add(rig.bySlot.get(`upperArm.${s}`), 'shoulder');
      if (limbReady(rig, hand)) { add(rig.bySlot.get(`foreArm.${s}`), 'mid', hand); add(rig.bySlot.get(`hand.${s}`), 'tip', hand); }
      if (limbReady(rig, foot)) { add(rig.bySlot.get(`leg.${s}`), 'mid', foot); add(rig.bySlot.get(`foot.${s}`), 'tip', foot); }
      add(rig.bySlot.get(`toe.${s}`), 'swing');
    }
  }
  // Every other joint that sits away from its parent: a detail on a humanoid, the whole figure otherwise.
  const pos = rig.restModel.pos;
  const eps = Math.max(1e-6, rig.height * 1e-3);
  rig.bones.forEach((b, i) => {
    if (!b.joint || used.has(i) || b.parent < 0) return;
    if (vec3.distance(pos[i], pos[b.parent]) < eps) return;
    used.add(i);
    out.push({ id: b.name, bone: i, kind: humanoid ? 'swing' : 'generic', label: handleLabel(rig, i), detail: humanoid });
  });
  return out;
}

const limbReady = (rig: MotionRig, limb: Limb) => LIMB_CHAINS[limb].every(s => rig.bySlot.has(s));

/** The joint at the top of the torso, where the neck leaves it: what the Chest handle drags. */
function torsoTop(rig: MotionRig): number | undefined {
  const neck = rig.bySlot.get('neck') ?? rig.bySlot.get('head');
  if (neck !== undefined && torsoChain(rig, neck).length) return neck;
  return undefined;
}

/** The spine bones between the hips and `joint`, from the hips up (both excluded). */
function torsoChain(rig: MotionRig, joint: number): number[] {
  const out: number[] = [];
  for (let p = rig.bones[joint].parent; p >= 0 && p !== rig.hips; p = rig.bones[p].parent) {
    if (rig.bones[p].joint) out.unshift(p);
  }
  return isAbove(rig, rig.hips, joint) ? out : [];
}

/** Where a handle is drawn and grabbed, model space: its joint, or the top of the skull for the head. */
export function handlePoint(rig: MotionRig, model: { pos: vec3[]; rot: quat[] }, h: PuppetHandle): vec3 {
  if (h.kind !== 'head') return vec3.clone(model.pos[h.bone]);
  return headTop(rig, model, h.bone);
}

function headTop(rig: MotionRig, model: { pos: vec3[]; rot: quat[] }, head: number): vec3 {
  // The skull's end joint (HeadTop_End), the child furthest from the head joint, carried by the pose...
  let far = -1, farD = 0;
  rig.bones.forEach((b, i) => {
    if (b.parent !== head) return;
    const d = vec3.distance(rig.restModel.pos[i], rig.restModel.pos[head]);
    if (d > farD) { farD = d; far = i; }
  });
  if (far >= 0 && farD > rig.height * 0.03) return vec3.clone(model.pos[far]);
  // ...else as far again above the head as the neck runs below it, turned with the head.
  const neck = rig.bones[head].parent;
  const restUp = neck >= 0 ? vec3.sub(vec3.create(), rig.restModel.pos[head], rig.restModel.pos[neck]) : vec3.fromValues(0, rig.height * 0.06, 0);
  if (vec3.length(restUp) < rig.height * 0.02) vec3.set(restUp, 0, rig.height * 0.06, 0);
  const turn = quat.multiply(quat.create(), model.rot[head], quat.invert(quat.create(), rig.restModel.rot[head]));
  return vec3.add(vec3.create(), model.pos[head], vec3.transformQuat(vec3.create(), restUp, turn));
}

/** The bones a handle moves: what resetting it puts back. */
export function handleBones(rig: MotionRig, h: PuppetHandle): number[] {
  const parentJoint = (i: number) => { let p = rig.bones[i].parent; while (p >= 0 && !rig.bones[p].joint) p = rig.bones[p].parent; return p; };
  switch (h.kind) {
    case 'root': return [h.bone];
    case 'spine': return torsoChain(rig, h.bone);
    case 'head': { const neck = rig.bySlot.get('neck'); return neck !== undefined && neck !== h.bone ? [neck, h.bone] : [h.bone]; }
    case 'shoulder': { const c = rig.bySlot.get(h.bone === rig.bySlot.get('upperArm.L') ? 'shoulder.L' : 'shoulder.R'); return c !== undefined ? [c] : []; }
    case 'mid': case 'tip': return h.limb ? LIMB_CHAINS[h.limb].map(s => rig.bySlot.get(s)!).filter(i => i !== undefined) : [];
    default: { const p = parentJoint(h.bone); return p >= 0 ? [p] : []; }
  }
}

// --- Dragging ----------------------------------------------------------------------------------------

type Model = { pos: vec3[]; rot: quat[] };
const shown = (rig: MotionRig, pose: MotionPose): Model => modelPose(rig.bones, solvedPoseLocals(rig, pose));

/** Set bone `i`'s model rotation in `pose` (its parent as the pose shows it). */
function setModelRot(rig: MotionRig, pose: MotionPose, i: number, modelRot: quat): MotionPose {
  const model = shown(rig, pose);
  const p = rig.bones[i].parent;
  const name = rig.bones[i].name;
  return withBone(pose, name, { ...pose.bones[name], rot: turnFor(rig, i, p >= 0 ? model.rot[p] : quat.create(), modelRot) });
}

/** Bone `i`'s turn from rest in `pose`, as a quaternion. */
function deltaOf(rig: MotionRig, pose: MotionPose, i: number): quat {
  const r = pose.bones[rig.bones[i].name]?.rot;
  return r ? eulerToQuat(r) : quat.create();
}

/**
 * Turn bone `i` by `swing` (model space), held to its natural cap from rest (when limits are on) -- no further
 * than it already was if the drag found it past the cap.
 */
function swingBone(rig: MotionRig, pose: MotionPose, start: MotionPose, i: number, swing: quat, limits: boolean, cap = turnCap(rig, i)): MotionPose {
  const model = shown(rig, pose);
  const next = setModelRot(rig, pose, i, quat.multiply(quat.create(), swing, model.rot[i]));
  if (!limits || !Number.isFinite(cap)) return next;
  const name = rig.bones[i].name;
  const capped = capTurn(deltaOf(rig, next, i), cap, turnDegrees(deltaOf(rig, start, i)));
  const rot = quatToEuler(capped);
  return withBone(next, name, { ...next.bones[name], rot });
}

/**
 * Pull `handle` to `target` (model space) from `start`, the pose as the drag found it. The result keeps
 * every bone's length; see the header for what each handle does.
 */
export function puppetDrag(rig: MotionRig, start: MotionPose, handle: PuppetHandle, target: vec3, opts: PuppetOptions = DEFAULT_PUPPET): MotionPose {
  const goal = handle.limb ? start.ik?.[handle.limb] : undefined;
  if (handle.kind === 'root') return dragHips(rig, start, target, opts.hipsFeet);
  // A pinned hand or foot moves its pin (a gripping hand carries the one it holds), Alt or not.
  if (handle.kind === 'tip' && goal) return dragJoint(rig, start, handle.bone, tidy(target) as unknown as vec3, { chain: 0, keepLengths: true });
  if (opts.alt && handle.kind === 'head') return bendChain(rig, start, [handle.bone], p => headTop(rig, shown(rig, p), handle.bone), target, opts.limits);
  if (opts.alt && handle.kind === 'spine') {
    const top = torsoChain(rig, handle.bone).slice(-1);
    return bendChain(rig, start, top, p => shown(rig, p).pos[handle.bone], target, opts.limits);
  }
  if (opts.alt || handle.kind === 'swing') return swingParent(rig, start, handle.bone, target, opts.limits);
  switch (handle.kind) {
    case 'tip': return reachTip(rig, start, handle.limb!, target, opts.limits);
    case 'mid': return goal ? { ...start, ik: { ...start.ik, [handle.limb!]: { ...goal, pole: tidy(target) } } }
                            : swingParent(rig, start, handle.bone, target, opts.limits);
    case 'head': return bendChain(rig, start, headChain(rig, handle.bone), p => headTop(rig, shown(rig, p), handle.bone), target, opts.limits);
    case 'spine': return bendChain(rig, start, torsoChain(rig, handle.bone), p => shown(rig, p).pos[handle.bone], target, opts.limits);
    case 'shoulder': {
      const clav = handleBones(rig, handle)[0];
      return clav === undefined ? start : bendChain(rig, start, [clav], p => shown(rig, p).pos[handle.bone], target, opts.limits);
    }
    default: return dragJoint(rig, start, handle.bone, target, { chain: 0, keepLengths: true });
  }
}

/** Neck and head (the chest and spine after them when the turn runs out): what the head handle bends. */
function headChain(rig: MotionRig, head: number): number[] {
  const neck = rig.bySlot.get('neck');
  const chain = neck !== undefined && neck !== head ? [neck, head] : [head];
  return [...torsoChain(rig, chain[0]), ...chain];
}

/**
 * Bend `chain` (root first) so the point `tip(pose)` reaches `target`: cyclic coordinate descent from the
 * end of the chain back, each bone turned toward the target and held to its cap. Lengths are untouched --
 * only rotations change.
 */
function bendChain(rig: MotionRig, start: MotionPose, chain: number[], tip: (p: MotionPose) => vec3, target: vec3, limits: boolean): MotionPose {
  let pose = start;
  for (let pass = 0; pass < 4; pass++) {
    for (let k = chain.length - 1; k >= 0; k--) {
      const i = chain[k];
      const model = shown(rig, pose);
      const at = model.pos[i];
      const from = vec3.sub(vec3.create(), tip(pose), at);
      const to = vec3.sub(vec3.create(), target, at);
      if (vec3.length(from) < 1e-9 || vec3.length(to) < 1e-9) continue;
      vec3.normalize(from, from); vec3.normalize(to, to);
      const swing = quat.rotationTo(quat.create(), from, to);
      // The far end takes the turn first: each bone up the chain only what the ones above could not.
      const cap = turnCap(rig, i);
      pose = swingBone(rig, pose, start, i, swing, limits, Number.isFinite(cap) ? cap : isSpineBone(rig, i) ? SPINE_BONE_CAP : Infinity);
    }
    if (vec3.distance(tip(pose), target) < rig.height * 1e-4) break;
  }
  return pose;
}

const isSpineBone = (rig: MotionRig, i: number) => rig.hips >= 0 && isAbove(rig, rig.hips, i) && !rig.bones[i].slot?.match(/\.[LR]$/);

/** Turn the bone above `joint` so the joint points at `target`: the limb pivots there, rigid below. */
function swingParent(rig: MotionRig, start: MotionPose, joint: number, target: vec3, limits: boolean): MotionPose {
  const above = chainOf(rig, joint, 1);
  if (above.length < 2) return start;
  const p = above[0];
  const model = shown(rig, start);
  const from = vec3.sub(vec3.create(), model.pos[joint], model.pos[p]);
  const to = vec3.sub(vec3.create(), target, model.pos[p]);
  if (vec3.length(from) < 1e-9 || vec3.length(to) < 1e-9) return start;
  const swing = quat.rotationTo(quat.create(), vec3.normalize(from, from), vec3.normalize(to, to));
  let next = swingBone(rig, start, start, p, swing, limits);
  // A swung forearm or shin may not fold backwards either.
  if (limits) next = keepHinges(rig, next, start);
  return next;
}

/**
 * Put a hand or foot on `target`, the limb bending the way it bends; a hand out of reach leans the
 * collarbone and the spine toward it first. A hand rides its forearm; a foot keeps its turn, sole level.
 */
function reachTip(rig: MotionRig, start: MotionPose, limb: Limb, target: vec3, limits: boolean): MotionPose {
  const [rs, ms, ts] = LIMB_CHAINS[limb];
  const r = rig.bySlot.get(rs)!, m = rig.bySlot.get(ms)!, t = rig.bySlot.get(ts)!;
  let pose = start;
  const before = shown(rig, start);
  const a = vec3.distance(before.pos[r], before.pos[m]), b = vec3.distance(before.pos[m], before.pos[t]);
  const reach = (a + b) * FOLDED_REACH;
  const isHand = limb === 'handL' || limb === 'handR';
  if (isHand && vec3.distance(before.pos[r], target) > reach) {
    // Out of reach: the shoulder socket is brought to within reach of the target by the collarbone and the
    // spine, each turning at most its cap.
    const s = before.pos[r];
    const socketGoal = vec3.scaleAndAdd(vec3.create(), target, vec3.normalize(vec3.create(), vec3.sub(vec3.create(), s, target)), reach);
    const lean = torsoChain(rig, r);
    if (lean.length) pose = bendChain(rig, pose, lean, p => shown(rig, p).pos[r], socketGoal, true);
  }
  let next = solveHinge(rig, pose, limb, target, limits);
  if (!isHand) next = setModelRot(rig, next, t, before.rot[t]);
  return next;
}

/**
 * The limb solved as a hinge: the upper bone aimed (and turned about itself) so the joint's hinge lies square
 * to the plane the limb must bend in, then the lower bone folded about that hinge alone -- an elbow never
 * bends sideways. The fold stays between straight and HINGE_MAX; a target past reach straightens toward it.
 */
function solveHinge(rig: MotionRig, pose: MotionPose, limb: Limb, target: vec3, limits: boolean, pole?: vec3): MotionPose {
  const [rs, ms, ts] = LIMB_CHAINS[limb];
  const r = rig.bySlot.get(rs)!, m = rig.bySlot.get(ms)!, t = rig.bySlot.get(ts)!;
  const hinge = limbHinge(rig, limb);
  let model = shown(rig, pose);
  const root = model.pos[r];
  const a = vec3.distance(root, model.pos[m]), b = vec3.distance(model.pos[m], model.pos[t]);
  const toTarget = vec3.sub(vec3.create(), target, root);
  let d = vec3.length(toTarget);
  if (d < 1e-9 || a < 1e-9 || b < 1e-9 || !hinge) {
    // Nothing to fold about: the plain two-bone solve.
    const res = solveTwoBone({ root, mid: model.pos[m], tip: model.pos[t], target, pole: null });
    const newRoot = quat.multiply(quat.create(), res.rootDelta, model.rot[r]);
    const newMid = quat.multiply(quat.create(), quat.multiply(quat.create(), res.midDelta, res.rootDelta), model.rot[m]);
    return setModelRot(rig, setModelRot(rig, pose, r, newRoot), m, newMid);
  }
  const dir = vec3.scale(vec3.create(), toTarget, 1 / d);
  const minD = limits ? Math.sqrt(Math.max(0, a * a + b * b - 2 * a * b * Math.cos((180 - HINGE_MAX) * Math.PI / 180))) : Math.abs(a - b);
  d = Math.min(Math.max(d, minD + 1e-6), (a + b) * 0.9999);
  // The hinge as the upper bone carries it now, square to the way to the target: the bend plane's normal.
  const axisNow = vec3.transformQuat(vec3.create(), hinge.hingeLocal, model.rot[r]);
  let n = vec3.scaleAndAdd(vec3.create(), axisNow, dir, -vec3.dot(axisNow, dir));
  // A pole (where the elbow or knee is wanted) chooses the plane instead: the middle joint bends toward it.
  const towardPole = pole ? vec3.sub(vec3.create(), pole, root) : null;
  if (towardPole) vec3.scaleAndAdd(towardPole, towardPole, dir, -vec3.dot(towardPole, dir));
  if (towardPole && vec3.length(towardPole) > Math.max(1e-6, a * 0.05)) {
    vec3.cross(n, vec3.normalize(towardPole, towardPole), dir);
  } else if (vec3.length(n) < 0.15) {
    // The target lies along the hinge: bend in the plane the limb is in now instead.
    const upperNow = vec3.sub(vec3.create(), model.pos[m], root);
    const c = vec3.cross(vec3.create(), dir, vec3.cross(vec3.create(), upperNow, dir));
    n = vec3.length(c) > 1e-6 ? vec3.cross(vec3.create(), c, dir) : vec3.cross(vec3.create(), dir, [0, 1, 0]);
    if (vec3.dot(n, axisNow) < 0) vec3.negate(n, n);
  }
  vec3.normalize(n, n);
  // Law of cosines: the upper bone's angle off the line to the target, toward the side the fold needs.
  const alpha = Math.acos(Math.max(-1, Math.min(1, (a * a + d * d - b * b) / (2 * a * d))));
  const side = vec3.cross(vec3.create(), dir, n);
  const upperNew = vec3.normalize(vec3.create(), vec3.add(vec3.create(), vec3.scale(vec3.create(), dir, Math.cos(alpha)), vec3.scale(vec3.create(), side, Math.sin(alpha))));
  // Aim the upper bone, then turn it about itself until its hinge lies along `n`.
  const upperNow = vec3.normalize(vec3.create(), vec3.sub(vec3.create(), model.pos[m], root));
  const aim = quat.rotationTo(quat.create(), upperNow, upperNew);
  const carried = vec3.transformQuat(vec3.create(), axisNow, aim);
  const twist = signedAngleBetween(carried, n, upperNew);
  const roll = quat.setAxisAngle(quat.create(), upperNew, twist * Math.PI / 180);
  const newRoot = quat.multiply(quat.create(), quat.multiply(quat.create(), roll, aim), model.rot[r]);
  let next = setModelRot(rig, pose, r, newRoot);
  // The lower bone folds about the hinge onto the target.
  model = shown(rig, next);
  const tipGoal = vec3.scaleAndAdd(vec3.create(), root, dir, d);
  const lowerNow = vec3.sub(vec3.create(), model.pos[t], model.pos[m]);
  const lowerNew = vec3.sub(vec3.create(), tipGoal, model.pos[m]);
  if (vec3.length(lowerNow) < 1e-9 || vec3.length(lowerNew) < 1e-9) return next;
  const fold = quat.rotationTo(quat.create(), vec3.normalize(lowerNow, lowerNow), vec3.normalize(lowerNew, lowerNew));
  next = setModelRot(rig, next, m, quat.multiply(quat.create(), fold, model.rot[m]));
  return next;
}

/**
 * Put a limb's hand or foot on `tip`, its elbow or knee toward `mid` when given (else keeping the bend plane
 * it has), every length kept and the spine left alone: what fitting the figure to the video does with a limb
 * (fitPose.ts). A foot keeps its turn, sole level, as a dragged one does.
 */
export function placeLimb(rig: MotionRig, pose: MotionPose, limb: Limb, tip: vec3, mid: vec3 | null, limits: boolean): MotionPose {
  if (!limbReadySlots(rig, limb)) return pose;
  const t = rig.bySlot.get(LIMB_CHAINS[limb][2])!;
  const before = shown(rig, pose);
  const next = solveHinge(rig, pose, limb, tip, limits, mid ?? undefined);
  return limb === 'footL' || limb === 'footR' ? setModelRot(rig, next, t, before.rot[t]) : next;
}

/** After a swing, a forearm or shin found folded backwards is put back straight. */
function keepHinges(rig: MotionRig, pose: MotionPose, start: MotionPose): MotionPose {
  const axes = rigAxes(rig);
  let next = pose;
  for (const limb of LIMBS) {
    if (!limbReadySlots(rig, limb)) continue;
    const [r, m, t] = LIMB_CHAINS[limb].map(s => rig.bySlot.get(s)!);
    const model = shown(rig, next);
    const bend = vec3.transformQuat(vec3.create(), hingeBendDir(axes, limb), quat.multiply(quat.create(), model.rot[r], quat.invert(quat.create(), rig.restModel.rot[r])));
    if (hingeFold(model.pos[r], model.pos[m], model.pos[t], bend) >= -1) continue;
    const before = shown(rig, start);
    const was = hingeFold(before.pos[r], before.pos[m], before.pos[t],
      vec3.transformQuat(vec3.create(), hingeBendDir(axes, limb), quat.multiply(quat.create(), before.rot[r], quat.invert(quat.create(), rig.restModel.rot[r]))));
    if (was < -1) continue; // it started that way: not this drag's doing
    next = withBone(next, rig.bones[m].name, { ...start.bones[rig.bones[m].name] });
  }
  return next;
}
const limbReadySlots = (rig: MotionRig, limb: Limb) => LIMB_CHAINS[limb].every(s => rig.bySlot.has(s));

// --- The hips ----------------------------------------------------------------------------------------

/**
 * Move the hips to `target` (model space). Pinned hands and feet stay where their pins are. With `feet`
 * 'planted', a foot that is not pinned stays where it stood too -- the leg bends to keep it there, and the
 * bend is written as the leg's own turns (nothing is pinned by it); with 'body' it rides along.
 */
export function dragHips(rig: MotionRig, start: MotionPose, target: vec3, feet: HipsFeet): MotionPose {
  const model = shown(rig, start);
  const by = vec3.sub(vec3.create(), target, model.pos[rig.hips]);
  const free: Limb[] = feet === 'body' ? [] : (['footL', 'footR'] as Limb[]).filter(l => !start.ik?.[l] && limbReadySlots(rig, l));
  // Where each planted foot must stay: its pin, or (a free foot held) where it stood, as turned as it was.
  const held: Partial<Record<Limb, IkGoal>> = {};
  for (const limb of free) {
    const tip = rig.bySlot.get(LIMB_CHAINS[limb][2])!;
    const p = model.pos[tip], q = quat.normalize(quat.create(), model.rot[tip]);
    held[limb] = { pos: tidy(p), rot: quatToEuler(q) };
  }
  const planted = (['footL', 'footR'] as Limb[]).filter(l => held[l] || (start.ik?.[l] && !start.ik[l]!.grip));
  // A pinned foot on a straight leg is told which way its knee goes before the hips bend it.
  let base = start;
  for (const limb of ['footL', 'footR'] as Limb[]) {
    const g = base.ik?.[limb];
    if (!g || g.pole || g.grip) continue;
    const pole = poleIfStraight(rig, model, limb);
    if (pole) base = { ...base, ik: { ...base.ik, [limb]: { ...g, pole } } };
  }
  const at = (k: number): MotionPose => {
    let p = offsetJoint(rig, base, rig.hips, vec3.scale(vec3.create(), by, k));
    // Each free leg bends (as a knee bends) to keep its foot where, and as turned as, it stood.
    for (const limb of free) {
      const tip = rig.bySlot.get(LIMB_CHAINS[limb][2])!;
      p = solveHinge(rig, p, limb, model.pos[tip], true);
      p = setModelRot(rig, p, tip, model.rot[tip]);
    }
    return p;
  };
  const reaches = (p: MotionPose) => {
    if (!planted.length) return true;
    const m = shown(rig, p);
    return planted.every(l => {
      const want = (held[l] ?? start.ik![l]!).pos;
      return vec3.distance(m.pos[rig.bySlot.get(LIMB_CHAINS[l][2])!], want as unknown as vec3) < rig.height * 1e-3;
    });
  };
  const full = at(1);
  if (feet === 'body' || reaches(full)) return full;
  // The hips stop where a planted leg runs out of reach (a crouch can go as deep as the knees fold, a rise
  // only as high as the legs are long), rather than lifting the foot off the floor.
  let lo = 0, hi = 1;
  for (let i = 0; i < 10; i++) { const k = (lo + hi) / 2; if (reaches(at(k))) lo = k; else hi = k; }
  return at(lo);
}

/** The pose with `limbs`' goals solved into their bones' own turns and the goals dropped. */
export function goalsToTurns(rig: MotionRig, pose: MotionPose, limbs: Limb[]): MotionPose {
  const solved = solvedPoseLocals(rig, pose);
  let bones: Record<string, PoseBone> = { ...pose.bones };
  for (const limb of limbs) {
    for (const slot of LIMB_CHAINS[limb]) {
      const i = rig.bySlot.get(slot);
      if (i === undefined) continue;
      const b = rig.bones[i];
      const delta = quat.normalize(quat.create(), quat.multiply(quat.create(), quat.invert(quat.create(), b.r), solved[i].r));
      bones = { ...bones, [b.name]: { ...(bones[b.name] ?? {}), rot: quatToEuler(delta) } };
    }
  }
  const ik = { ...(pose.ik ?? {}) };
  for (const limb of limbs) delete ik[limb];
  const { ik: _, ...rest } = pose;
  return { ...rest, bones, ...(Object.keys(ik).length ? { ik } : {}) };
}

// --- Pins --------------------------------------------------------------------------------------------

/** Pin a hand or foot where it is now (with its turn held), or let it go. */
export function togglePin(rig: MotionRig, pose: MotionPose, limb: Limb): MotionPose {
  const goal = pose.ik?.[limb];
  if (goal) {
    // Let go: the limb keeps the shape the pin gave it.
    const free = goalsToTurns(rig, pose, [limb]);
    // A hand that gripped this one lets go too.
    const ik = { ...(free.ik ?? {}) };
    for (const l of LIMBS) if (ik[l]?.grip?.follow === limb) { const { grip: _, ...g } = ik[l]!; ik[l] = g; }
    const { ik: __, ...rest } = free;
    return { ...rest, ...(Object.keys(ik).length ? { ik } : {}) };
  }
  const tip = rig.bySlot.get(LIMB_CHAINS[limb][2]);
  if (tip === undefined) return pose;
  const model = shown(rig, pose);
  const p = model.pos[tip];
  const pole = poleIfStraight(rig, model, limb);
  return { ...pose, ik: { ...(pose.ik ?? {}), [limb]: { pos: tidy(p), rot: quatToEuler(quat.normalize(quat.create(), model.rot[tip])), ...(pole ? { pole } : {}) } } };
}

/**
 * A pole for a pin on a dead-straight limb: the IK solver cannot tell which way a straight limb should fold
 * and would pick a side at random, so the knee is told forward (the elbow back), the way its hinge folds.
 * A limb with any bend keeps its own bend plane and gets none.
 */
function poleIfStraight(rig: MotionRig, model: Model, limb: Limb): [number, number, number] | undefined {
  const [r, m, t] = LIMB_CHAINS[limb].map(s => rig.bySlot.get(s));
  if (r === undefined || m === undefined || t === undefined) return undefined;
  const pole = straightLimbPole(rig, limb, model.pos[r], model.pos[m], model.pos[t], model.rot[r]);
  return pole ? tidy(pole) : undefined;
}

/** The handle's bones back as `reference` has them (the previous key's pose, or rest), and its pin let go. */
export function resetHandle(rig: MotionRig, pose: MotionPose, h: PuppetHandle, reference: MotionPose | null): MotionPose {
  let next = pose;
  for (const i of handleBones(rig, h)) {
    const name = rig.bones[i].name;
    const ref = reference?.bones[name];
    next = withBone(next, name, ref ? { ...ref } : {});
  }
  if (h.limb && next.ik?.[h.limb] && (h.kind === 'tip' || h.kind === 'mid')) {
    const ik = { ...next.ik };
    const back = reference?.ik?.[h.limb];
    if (back) ik[h.limb] = back; else delete ik[h.limb];
    const { ik: _, ...rest } = next;
    next = { ...rest, ...(Object.keys(ik).length ? { ik } : {}) };
  }
  return next;
}
