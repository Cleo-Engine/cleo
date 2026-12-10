import { describe, expect, it } from 'vitest';
import { quat, vec3 } from 'gl-matrix';
import { buildRig, modelPose, type MotionRig } from '../src/motion/motionRig';
import { solvedPoseLocals } from '../src/motion/bakeMotion';
import { eulerToQuat, type Limb, type MotionPose } from '../src/motion/motionDoc';
import { dragHips, handlePoint, puppetDrag, puppetHandles, resetHandle, togglePin, DEFAULT_PUPPET, type PuppetHandle } from '../src/motion/puppet';
import { hingeBendDir, hingeFold, rigAxes, turnDegrees } from '../src/motion/jointLimits';
import { humanoidSkin } from './support/motionRigs';

// Posing like an action figure: whatever is pulled, every bone keeps its length, elbows and knees bend only
// the way they bend, and a planted foot stays planted.

const rig = buildRig(humanoidSkin('mixamo'));
const rest: MotionPose = { id: 'p', name: 'Pose', bones: {} };
const shown = (r: MotionRig, p: MotionPose) => modelPose(r.bones, solvedPoseLocals(r, p));
const handle = (r: MotionRig, label: string): PuppetHandle => {
  const h = puppetHandles(r).find(x => x.label === label);
  if (!h) throw new Error(`no handle ${label}: ${puppetHandles(r).map(x => x.label).join(', ')}`);
  return h;
};
const pointOf = (r: MotionRig, p: MotionPose, h: PuppetHandle) => handlePoint(r, shown(r, p), h);
const v = (x: number, y: number, z: number) => vec3.fromValues(x, y, z);

/** Every joint's distance from its parent joint, in the pose as shown. */
function lengths(r: MotionRig, p: MotionPose): number[] {
  const m = shown(r, p);
  return r.bones.map((b, i) => (b.parent >= 0 ? vec3.distance(m.pos[i], m.pos[b.parent]) : 0));
}
function expectLengthsKept(r: MotionRig, p: MotionPose) {
  // The hips' own offset from the armature is their travel, not a bone.
  const a = lengths(r, rest), b = lengths(r, p);
  a.forEach((x, i) => { if (i !== r.hips) expect(Math.abs(x - b[i])).toBeLessThan(1e-4); });
}
function fold(r: MotionRig, p: MotionPose, limb: Limb): number {
  const slots = limb.startsWith('hand') ? ['upperArm', 'foreArm', 'hand'] : ['upLeg', 'leg', 'foot'];
  const s = limb.endsWith('L') ? 'L' : 'R';
  const [a, b, c] = slots.map(x => r.bySlot.get(`${x}.${s}`)!);
  const m = shown(r, p);
  const turn = quat.multiply(quat.create(), m.rot[a], quat.invert(quat.create(), r.restModel.rot[a]));
  return hingeFold(m.pos[a], m.pos[b], m.pos[c], vec3.transformQuat(vec3.create(), hingeBendDir(rigAxes(r), limb), turn));
}

describe('puppet handles', () => {
  it('offers the points a figure is grabbed by, named for people', () => {
    const labels = puppetHandles(rig).filter(h => !h.detail).map(h => h.label);
    expect(labels).toEqual(expect.arrayContaining(['Hips', 'Chest', 'Head', 'Left hand', 'Right hand', 'Left elbow', 'Right knee', 'Left foot', 'Left shoulder']));
    // Fingers are details.
    expect(puppetHandles(rig).filter(h => h.detail).length).toBeGreaterThan(0);
  });

  it('puts the head handle on top of the skull', () => {
    const h = handle(rig, 'Head');
    const top = pointOf(rig, rest, h);
    expect(top[1]).toBeGreaterThan(rig.restModel.pos[rig.bySlot.get('head')!][1] + 0.1);
  });

  it('gives a skeleton with no humanoid a generic handle per joint', () => {
    const n = 6;
    const tail = buildRig({
      joints: Array.from({ length: n }, (_, i) => ({ nodeIndex: i })),
      nodeParents: Array.from({ length: n - 1 }, (_, i) => [i + 1, i] as [number, number]),
      nodeTransforms: Array.from({ length: n }, (_, i) => [i, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, i ? 0.2 : 0, 0, 0, 1]] as [number, number[]]),
      nodeNames: Array.from({ length: n }, (_, i) => [i, `seg${i}`] as [number, string]),
    });
    const hs = puppetHandles(tail);
    expect(hs.every(h => h.kind === 'generic' && !h.detail)).toBe(true);
    const tip = hs[hs.length - 1];
    const next = puppetDrag(tail, rest, tip, v(0.8, 0.4, 0));
    expectLengthsKept(tail, next);
  });
});

describe('dragging a hand or a foot', () => {
  it('puts the hand on a reachable target, every bone its length, the elbow bending forward of the arm', () => {
    const h = handle(rig, 'Left hand');
    const target = v(0.45, 1.2, 0.25);
    const next = puppetDrag(rig, rest, h, target);
    expect(vec3.distance(pointOf(rig, next, h), target)).toBeLessThan(1e-3);
    expectLengthsKept(rig, next);
    expect(fold(rig, next, 'handL')).toBeGreaterThan(10);
    // From a straight T-pose arm, the elbow goes back (the forearm forward), not up, down or through: it
    // sits behind the line from the shoulder to the hand.
    const m = shown(rig, next);
    const s = m.pos[rig.bySlot.get('upperArm.L')!], e = m.pos[rig.bySlot.get('foreArm.L')!], w = m.pos[rig.bySlot.get('hand.L')!];
    const line = vec3.normalize(vec3.create(), vec3.sub(vec3.create(), w, s));
    const off = vec3.sub(vec3.create(), e, s);
    vec3.scaleAndAdd(off, off, line, -vec3.dot(off, line));
    expect(off[2]).toBeLessThan(-0.01);
    expect(Math.abs(off[1])).toBeLessThan(Math.abs(off[2]));
    // Nothing above the arm moved.
    expect(next.bones['mixamorig:Spine2']).toBeUndefined();
  });

  it('never folds an elbow or a knee backwards, wherever the target is', () => {
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (const [label, limb] of [['Left hand', 'handL'], ['Right hand', 'handR'], ['Left foot', 'footL'], ['Right foot', 'footR']] as [string, Limb][]) {
      const h = handle(rig, label);
      const from = pointOf(rig, rest, h);
      for (let k = 0; k < 40; k++) {
        const target = v(from[0] + (rnd() - 0.5) * 1.2, from[1] + (rnd() - 0.5) * 1.2, from[2] + (rnd() - 0.5) * 1.2);
        const next = puppetDrag(rig, rest, h, target);
        expectLengthsKept(rig, next);
        const f = fold(rig, next, limb);
        expect(f).toBeGreaterThan(-1);
        expect(f).toBeLessThan(151);
      }
    }
  });

  it('bends the elbow about its hinge only (no sideways break), keeping a bend it already had', () => {
    const h = handle(rig, 'Left hand');
    const bent = puppetDrag(rig, rest, h, v(0.4, 1.25, 0.25));
    const again = puppetDrag(rig, bent, h, v(0.42, 1.1, 0.3));
    // The forearm's turn relative to the upper arm, against the rest: one axis, the hinge's.
    const m = shown(rig, again);
    const up = rig.bySlot.get('upperArm.L')!, fa = rig.bySlot.get('foreArm.L')!;
    const rel = quat.multiply(quat.create(), quat.invert(quat.create(), m.rot[up]), m.rot[fa]);
    const relRest = quat.multiply(quat.create(), quat.invert(quat.create(), rig.restModel.rot[up]), rig.restModel.rot[fa]);
    const bend = quat.multiply(quat.create(), quat.invert(quat.create(), relRest), rel);
    const axis = vec3.fromValues(bend[0], bend[1], bend[2]);
    vec3.normalize(axis, axis);
    // The rest hinge in the upper arm's frame: the forearm folds toward the front (+Z), about -Y.
    const hinge = vec3.transformQuat(vec3.create(), v(0, -1, 0), quat.invert(quat.create(), rig.restModel.rot[up]));
    expect(Math.abs(vec3.dot(axis, hinge))).toBeGreaterThan(0.999);
  });

  it('pulled out of reach, leans the collarbone and the spine toward the hand, each within its cap', () => {
    const h = handle(rig, 'Left hand');
    const far = v(1.6, 1.4, 0.3);
    const armOnly = puppetDrag(rig, rest, h, far, { ...DEFAULT_PUPPET });
    expectLengthsKept(rig, armOnly);
    const shoulder = shown(rig, armOnly).pos[rig.bySlot.get('upperArm.L')!];
    expect(shoulder[0]).toBeGreaterThan(rig.restModel.pos[rig.bySlot.get('upperArm.L')!][0] + 0.01);
    for (const name of ['mixamorig:LeftShoulder', 'mixamorig:Spine2', 'mixamorig:Spine']) {
      const r = armOnly.bones[name]?.rot;
      if (r) expect(turnDegrees(eulerToQuat(r))).toBeLessThan(26);
    }
  });

  it('keeps a dragged foot’s turn (the sole stays level)', () => {
    const h = handle(rig, 'Left foot');
    const next = puppetDrag(rig, rest, h, v(0.12, 0.35, 0.2));
    const foot = rig.bySlot.get('foot.L')!;
    const a = shown(rig, rest).rot[foot], b = shown(rig, next).rot[foot];
    expect(Math.abs(quat.dot(a, b))).toBeGreaterThan(0.9999);
    expect(fold(rig, next, 'footL')).toBeGreaterThan(10);
  });

  it('moves a pinned hand’s pin, and a pinned hand stays put while the chest is pulled', () => {
    const hand = handle(rig, 'Left hand');
    const pinned = togglePin(rig, rest, 'handL');
    expect(pinned.ik?.handL).toBeDefined();
    const moved = puppetDrag(rig, pinned, hand, v(0.5, 1.3, 0.2));
    moved.ik!.handL!.pos.forEach((x, i) => expect(x).toBeCloseTo([0.5, 1.3, 0.2][i], 5));
    const before = pointOf(rig, moved, hand);
    const leaned = puppetDrag(rig, moved, handle(rig, 'Chest'), v(0.15, 1.45, 0.2));
    expect(vec3.distance(pointOf(rig, leaned, hand), before)).toBeLessThan(1e-3);
    expectLengthsKept(rig, leaned);
    // Letting go keeps the shape the pin gave the arm.
    const free = togglePin(rig, leaned, 'handL');
    expect(free.ik?.handL).toBeUndefined();
    expect(vec3.distance(pointOf(rig, free, hand), before)).toBeLessThan(1e-3);
  });

  it('gives the same pose for the same drag, however often it is replayed', () => {
    const h = handle(rig, 'Right hand');
    const a = puppetDrag(rig, rest, h, v(-0.3, 1.1, 0.35));
    const b = puppetDrag(rig, rest, h, v(-0.3, 1.1, 0.35));
    expect(b).toEqual(a);
  });
});

describe('elbows, knees, head, chest and Alt', () => {
  it('an elbow swings the upper arm, the forearm riding along', () => {
    const h = handle(rig, 'Left elbow');
    const next = puppetDrag(rig, rest, h, v(0.25, 1.15, 0.15));
    expectLengthsKept(rig, next);
    expect(Object.keys(next.bones)).toEqual(['mixamorig:LeftArm']);
  });

  it('an elbow with the hand pinned points the elbow instead', () => {
    const pinned = togglePin(rig, rest, 'handL');
    const next = puppetDrag(rig, pinned, handle(rig, 'Left elbow'), v(0.3, 1.0, -0.2));
    next.ik!.handL!.pole!.forEach((x, i) => expect(x).toBeCloseTo([0.3, 1.0, -0.2][i], 5));
  });

  it('the head bends the neck and the head, each within its cap', () => {
    const h = handle(rig, 'Head');
    const top = pointOf(rig, rest, h);
    const next = puppetDrag(rig, rest, h, v(top[0], top[1] - 0.1, top[2] + 0.25));
    expectLengthsKept(rig, next);
    for (const [name, cap] of [['mixamorig:Neck', 35], ['mixamorig:Head', 40], ['mixamorig:Spine2', 22], ['mixamorig:Spine', 25]] as [string, number][]) {
      const r = next.bones[name]?.rot;
      if (r) expect(turnDegrees(eulerToQuat(r))).toBeLessThanOrEqual(cap + 0.01);
    }
    expect(pointOf(rig, next, h)[2]).toBeGreaterThan(top[2] + 0.1);
  });

  it('Alt turns only the bone above the joint', () => {
    const next = puppetDrag(rig, rest, handle(rig, 'Left hand'), v(0.6, 1.0, 0.2), { ...DEFAULT_PUPPET, alt: true });
    expect(Object.keys(next.bones)).toEqual(['mixamorig:LeftForeArm']);
    expect(fold(rig, next, 'handL')).toBeGreaterThan(-1);
  });

  it('Alt on a forearm that would fold backwards stops at straight instead', () => {
    // Bending the forearm toward the back is the wrong way for an elbow.
    const next = puppetDrag(rig, rest, handle(rig, 'Left hand'), v(0.6, 1.25, -0.3), { ...DEFAULT_PUPPET, alt: true });
    expect(fold(rig, next, 'handL')).toBeGreaterThan(-1);
  });
});

describe('the hips', () => {
  const hips = () => handle(rig, 'Hips');
  const footAt = (p: MotionPose, s: 'L' | 'R') => shown(rig, p).pos[rig.bySlot.get(`foot.${s}`)!];

  it('crouch with the feet planted: the feet stay, the knees bend forward, nothing is pinned', () => {
    const h = rig.restModel.pos[rig.hips];
    const next = dragHips(rig, rest, v(h[0], h[1] - 0.25, h[2]), 'planted');
    expect(vec3.distance(footAt(next, 'L'), footAt(rest, 'L'))).toBeLessThan(2e-3);
    expect(vec3.distance(footAt(next, 'R'), footAt(rest, 'R'))).toBeLessThan(2e-3);
    expect(next.ik).toBeUndefined();
    expect(fold(rig, next, 'footL')).toBeGreaterThan(20);
    expectLengthsKept(rig, next);
  });

  it('with the body, the feet ride along', () => {
    const h = rig.restModel.pos[rig.hips];
    const next = puppetDrag(rig, rest, hips(), v(h[0] + 0.3, h[1], h[2]), { ...DEFAULT_PUPPET, hipsFeet: 'body' });
    expect(footAt(next, 'L')[0] - footAt(rest, 'L')[0]).toBeCloseTo(0.3, 3);
  });

  it('stop where the planted legs run out of reach instead of lifting a foot', () => {
    const h = rig.restModel.pos[rig.hips];
    const next = dragHips(rig, rest, v(h[0], h[1] + 0.5, h[2]), 'planted');
    expect(vec3.distance(footAt(next, 'L'), footAt(rest, 'L'))).toBeLessThan(3e-3);
    expect(shown(rig, next).pos[rig.hips][1]).toBeLessThan(h[1] + 0.05);
  });
});

describe('resetting a handle', () => {
  it('puts its bones back as the reference pose has them, and lets go of its pin', () => {
    const h = handle(rig, 'Left hand');
    let p = puppetDrag(rig, rest, h, v(0.4, 1.2, 0.3));
    p = togglePin(rig, p, 'handL');
    const back = resetHandle(rig, p, h, null);
    expect(back.bones).toEqual({});
    expect(back.ik).toBeUndefined();
  });
});

describe('pins on straight limbs', () => {
  it('a crouch over pinned feet folds the knees forward, not back', () => {
    let p = togglePin(rig, rest, 'footL');
    p = togglePin(rig, p, 'footR');
    expect(p.ik!.footL!.pole).toBeDefined();
    const h = rig.restModel.pos[rig.hips];
    const next = dragHips(rig, p, v(h[0], h[1] - 0.25, h[2]), 'planted');
    expect(fold(rig, next, 'footL')).toBeGreaterThan(20);
    expect(fold(rig, next, 'footR')).toBeGreaterThan(20);
  });
});
