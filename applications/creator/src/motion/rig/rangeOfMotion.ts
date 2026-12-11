// A range-of-motion clip, to see how the weights bend: the figure raises and bends its arms, reaches forward,
// kicks each leg, bends and twists its spine, turns its head and curls its fingers, then stands again -- the
// poses that show a bad shoulder, hip or knee at once. A skeleton that is not a humanoid gets every joint
// bent one way and then the other.
//
// Each pose is written as turns in the character's own space (about its up, its left or its front), made into
// the bones' own deltas by walking the skeleton, so it reads the same whatever way the bones' axes lie.

import { quat, vec3 } from 'gl-matrix';
import { bakeMotion, type BakedClip } from '../bakeMotion';
import { rigAxes } from '../jointLimits';
import { normaliseMotion, presetBlend, quatToEuler, newId, type MotionDoc, type MotionPose, type PoseBone } from '../motionDoc';
import type { MotionRig } from '../motionRig';

type Axis = 'up' | 'left' | 'front';
/** A turn of the bone in a slot, about one of the character's axes, degrees (`mirror`: the right side's sign flips). */
type Turn = [slot: string, axis: Axis, deg: number];

const FINGERS = ['thumb', 'index', 'middle', 'ring', 'pinky'];
const both = (slot: string, axis: Axis, deg: number, flip = true): Turn[] => [[`${slot}.L`, axis, deg], [`${slot}.R`, axis, flip ? -deg : deg]];

const HUMANOID: { name: string; turns: Turn[] }[] = [
  { name: 'Rest', turns: [] },
  { name: 'Arms up', turns: [...both('upperArm', 'front', 70), ...both('foreArm', 'up', -80)] },
  { name: 'Reach', turns: [...both('upperArm', 'up', -80), ...both('shoulder', 'up', -15)] },
  { name: 'Kick left', turns: [['upLeg.L', 'left', -70], ['leg.L', 'left', 90], ['foot.L', 'left', -25]] },
  { name: 'Kick right', turns: [['upLeg.R', 'left', -70], ['leg.R', 'left', 90], ['foot.R', 'left', -25]] },
  { name: 'Bend and twist', turns: [['spine', 'left', 25], ['chest', 'left', 20], ['chest', 'up', 30], ['neck', 'left', 15], ['head', 'up', 40]] },
  { name: 'Fists', turns: FINGERS.flatMap(f => [1, 2, 3].flatMap(i => both(`${f}${i}`, 'front', f === 'thumb' ? -25 : -65))) },
  { name: 'Rest', turns: [] },
];

const STEP = 0.8;

/** A pose with these model-space turns, as bone deltas (`turns`: bone index -> rotation in model space). */
export function poseFromTurns(rig: MotionRig, turns: Map<number, quat>, name: string): MotionPose {
  const model: quat[] = [];
  const bones: Record<string, PoseBone> = {};
  rig.bones.forEach((b, i) => {
    const parentRot = b.parent >= 0 ? model[b.parent] : quat.create();
    const unturned = quat.multiply(quat.create(), parentRot, b.r);
    const turn = turns.get(i);
    if (!turn) { model.push(unturned); return; }
    const target = quat.normalize(quat.create(), quat.multiply(quat.create(), turn, unturned));
    model.push(target);
    const local = quat.multiply(quat.create(), quat.invert(quat.create(), parentRot), target);
    const delta = quat.multiply(quat.create(), quat.invert(quat.create(), b.r), local);
    bones[b.name] = { rot: quatToEuler(delta) };
  });
  return { id: newId(), name, bones };
}

/** The range-of-motion document for `rig` (see the header). */
export function rangeOfMotionDoc(rig: MotionRig): MotionDoc {
  const axes = rigAxes(rig);
  const axisOf = (a: Axis): vec3 => (a === 'up' ? axes.up : a === 'left' ? axes.left : axes.forward);
  const humanoid = rig.bySlot.has('upperArm.L') && rig.bySlot.has('upLeg.L');
  const poses: MotionPose[] = [];
  if (humanoid) {
    for (const p of HUMANOID) {
      const turns = new Map<number, quat>();
      for (const [slot, axis, deg] of p.turns) {
        const i = rig.bySlot.get(slot);
        if (i === undefined) continue;
        const q = quat.setAxisAngle(quat.create(), axisOf(axis), (deg * Math.PI) / 180);
        turns.set(i, turns.has(i) ? quat.multiply(q, q, turns.get(i)!) : q);
      }
      poses.push(poseFromTurns(rig, turns, p.name));
    }
  } else {
    // Every joint that carries another, bent about the front axis, then about the left, each way.
    const movers = rig.bones.map((b, i) => (b.joint && b.parent >= 0 && rig.bones.some(c => c.parent === i) ? i : -1)).filter(i => i >= 0);
    const bend = (axis: Axis, deg: number) => new Map(movers.map(i => [i, quat.setAxisAngle(quat.create(), axisOf(axis), (deg * Math.PI) / 180)]));
    poses.push(poseFromTurns(rig, new Map(), 'Rest'));
    for (const [axis, deg] of [['front', 25], ['front', -25], ['left', 25], ['left', -25]] as [Axis, number][]) poses.push(poseFromTurns(rig, bend(axis, deg), `Bend ${axis} ${deg}`));
    poses.push(poseFromTurns(rig, new Map(), 'Rest'));
  }
  const keys = poses.map((p, i) => ({ id: newId(), poseId: p.id, time: i * STEP, ...presetBlend() }));
  return normaliseMotion({ name: 'Range of motion', poses, keys, loop: true, fps: 30, overlap: 0, variation: 0, parts: [] });
}

export function rangeOfMotionClip(rig: MotionRig): BakedClip {
  return bakeMotion(rig, rangeOfMotionDoc(rig));
}
