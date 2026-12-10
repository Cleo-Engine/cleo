import { describe, expect, it } from 'vitest';
import { quat, vec3 } from 'gl-matrix';
import { buildRig, modelPose, type MotionRig } from '../src/motion/motionRig';
import { solvedPoseLocals } from '../src/motion/bakeMotion';
import type { MotionPose } from '../src/motion/motionDoc';
import { handlePoint, placeLimb, puppetDrag, puppetHandles, DEFAULT_PUPPET, type PuppetHandle } from '../src/motion/puppet';
import { offsetJoint } from '../src/motion/poseDrag';
import { hingeBendDir, hingeFold, rigAxes } from '../src/motion/jointLimits';
import { fitKeys, fitPose, raySphere, type FitLink } from '../src/motion/reference/fitPose';
import { DEFAULT_MOTION, normaliseMotion, presetBlend } from '../src/motion/motionDoc';
import { cameraBasis, projectPoint, type ReferenceCamera, type Vec2 } from '../src/motion/reference/referenceCamera';
import { humanoidSkin } from './support/motionRigs';

// Fitting the figure to the video: a figure posed, filmed with a known camera, and fitted back from rest --
// each linked joint lands on its point, and the figure stays a figure (lengths kept, knees and elbows bending
// only the way they bend).

const rig = buildRig(humanoidSkin('mixamo'));
const rest: MotionPose = { id: 'p', name: 'Pose', bones: {} };
const handles = puppetHandles(rig);
const shown = (r: MotionRig, p: MotionPose) => modelPose(r.bones, solvedPoseLocals(r, p));
const handle = (label: string): PuppetHandle => {
  const h = handles.find(x => x.label === label);
  if (!h) throw new Error(`no handle ${label}`);
  return h;
};
const video = { width: 1280, height: 720 };
// In front of the figure (it faces +Z), at chest height, a little above.
const camera: ReferenceCamera = { target: [0, 1, 0], distance: 4, pitch: 5, yaw: 180, roll: 0, vfov: 40 };
const basis = cameraBasis(camera);
const film = (p: ArrayLike<number>): Vec2 => projectPoint(basis, camera.vfov, video.width, video.height, p)!.px;
const MAIN = ['Hips', 'Chest', 'Head', 'Left shoulder', 'Right shoulder', 'Left elbow', 'Left hand', 'Right elbow', 'Right hand',
  'Left knee', 'Left foot', 'Right knee', 'Right foot'];

/** The links a pose shows the camera: each main joint where the video has it. */
function linksOf(target: MotionPose, labels = MAIN): FitLink[] {
  const m = shown(rig, target);
  return labels.map(l => ({ handle: handle(l), px: film(handlePoint(rig, m, handle(l))) }));
}
function pxError(pose: MotionPose, links: FitLink[]): number {
  const m = shown(rig, pose);
  return Math.max(...links.map(l => { const p = film(handlePoint(rig, m, l.handle)); return Math.hypot(p[0] - l.px[0], p[1] - l.px[1]); }));
}
function expectLengthsKept(p: MotionPose) {
  const a = shown(rig, rest), b = shown(rig, p);
  rig.bones.forEach((bone, i) => {
    if (bone.parent < 0 || i === rig.hips) return;
    expect(Math.abs(vec3.distance(a.pos[i], a.pos[bone.parent]) - vec3.distance(b.pos[i], b.pos[bone.parent]))).toBeLessThan(1e-4);
  });
}
function expectNoBackwardFold(p: MotionPose) {
  const m = shown(rig, p), axes = rigAxes(rig);
  for (const [limb, slots] of [['handL', ['upperArm.L', 'foreArm.L', 'hand.L']], ['footR', ['upLeg.R', 'leg.R', 'foot.R']]] as const) {
    const [a, b, c] = slots.map(s => rig.bySlot.get(s)!);
    const turn = quat.multiply(quat.create(), m.rot[a], quat.invert(quat.create(), rig.restModel.rot[a]));
    expect(hingeFold(m.pos[a], m.pos[b], m.pos[c], vec3.transformQuat(vec3.create(), hingeBendDir(axes, limb), turn))).toBeGreaterThan(-1);
  }
}

/** A pose in the plane the camera sees square on: a hand raised, an elbow bent, a knee lifted, the head tilted. */
function targetPose(): MotionPose {
  let p = rest;
  const m = shown(rig, p);
  const lift = (label: string, by: [number, number, number]) => {
    const h = handle(label);
    const at = handlePoint(rig, shown(rig, p), h);
    p = puppetDrag(rig, p, h, vec3.add(vec3.create(), at, by), DEFAULT_PUPPET);
  };
  void m;
  lift('Left hand', [-0.15, 0.35, 0]);
  lift('Right hand', [0.2, -0.45, 0]);
  lift('Right foot', [-0.12, 0.25, 0]);
  lift('Head', [0.05, -0.02, 0]);
  return p;
}

describe('fitting the figure to the video', () => {
  it('finds where a ray crosses a joint’s sphere, the crossing nearer where it was', () => {
    const o = vec3.fromValues(0, 0, 5), d = vec3.fromValues(0, 0, -1);
    const near = raySphere(o, d, [0, 0, 0], 1, [0, 0, 2]);
    const back = raySphere(o, d, [0, 0, 0], 1, [0, 0, -2]);
    expect(near[2]).toBeCloseTo(1, 9);
    expect(back[2]).toBeCloseTo(-1, 9);
    // Passing the sphere by: the ray's nearest point, pushed onto it.
    const miss = raySphere(vec3.fromValues(3, 0, 5), d, [0, 0, 0], 1, [0, 0, 0]);
    expect(vec3.length(miss)).toBeCloseTo(1, 9);
    expect(miss[0]).toBeCloseTo(1, 9);
  });

  it('puts every linked joint on its point, the figure whole', () => {
    const target = targetPose();
    const links = linksOf(target);
    expect(pxError(rest, links)).toBeGreaterThan(20);
    const res = fitPose(rig, rest, links, camera, video, 1, { limits: true, placeBody: true });
    expect(res.used).toBe(links.length);
    expect(res.rmsPx).toBeLessThan(res.before);
    expect(pxError(res.pose, links)).toBeLessThan(3);
    expectLengthsKept(res.pose);
    expectNoBackwardFold(res.pose);
  });

  it('places the figure at the depth its size in the picture asks for', () => {
    // The same figure a metre further from the camera, filmed; fitted from the figure where it stood.
    const away = offsetJoint(rig, rest, rig.hips, vec3.fromValues(0, 0, -1));
    const links = linksOf(away);
    const placed = fitPose(rig, rest, links, camera, video, 1, { limits: true, placeBody: true });
    const hipsZ = shown(rig, placed.pose).pos[rig.hips][2];
    expect(hipsZ).toBeCloseTo(-1, 1);
    expect(pxError(placed.pose, links)).toBeLessThan(2);
    // Without placing the body, the figure keeps its depth: only the joints move across the picture.
    const kept = fitPose(rig, rest, links, camera, video, 1, { limits: true, placeBody: false });
    expect(Math.abs(shown(rig, kept.pose).pos[rig.hips][2])).toBeLessThan(0.05);
  });

  it('stops a point out of reach at the limb’s length, and breaks nothing', () => {
    const m = shown(rig, rest);
    const hand = handle('Left hand');
    // The left hand seen two metres out to the side: no arm reaches that.
    const far = film(vec3.add(vec3.create(), handlePoint(rig, m, hand), [2, 0, 0]));
    const res = fitPose(rig, rest, [{ handle: hand, px: far }], camera, video, 1, { limits: true, placeBody: false });
    expectLengthsKept(res.pose);
    expect(res.rmsPx).toBeLessThanOrEqual(res.before);
    const after = shown(rig, res.pose);
    const [s, e, w] = ['upperArm.L', 'foreArm.L', 'hand.L'].map(x => rig.bySlot.get(x)!);
    // Straight toward it.
    const reach = vec3.distance(after.pos[s], after.pos[e]) + vec3.distance(after.pos[e], after.pos[w]);
    expect(vec3.distance(after.pos[s], after.pos[w])).toBeGreaterThan(reach * 0.99);
  });

  it('bends an arm with its elbow toward the elbow’s point (placeLimb with a pole)', () => {
    const m = shown(rig, rest);
    const [s, e, w] = ['upperArm.L', 'foreArm.L', 'hand.L'].map(x => rig.bySlot.get(x)!);
    const a = vec3.distance(m.pos[s], m.pos[e]);
    // The hand brought in, the elbow wanted down below the shoulder (the way an elbow folds from a T-pose).
    const tip = vec3.add(vec3.create(), m.pos[s], [0.25, -0.2, 0.15]);
    const elbowWanted = vec3.add(vec3.create(), m.pos[s], [0.1, -0.25, -0.05]);
    const pole = vec3.add(vec3.create(), m.pos[s], vec3.scale(vec3.create(), vec3.normalize(vec3.create(), vec3.sub(vec3.create(), elbowWanted, m.pos[s])), a));
    const posed = placeLimb(rig, rest, 'handL', tip, pole, false);
    const after = shown(rig, posed);
    expect(vec3.distance(after.pos[w], tip)).toBeLessThan(1e-3);
    // The elbow lies in the plane of the shoulder, the hand and the wanted elbow, on its side.
    const n = vec3.normalize(vec3.create(), vec3.cross(vec3.create(), vec3.sub(vec3.create(), tip, m.pos[s]), vec3.sub(vec3.create(), pole, m.pos[s])));
    expect(Math.abs(vec3.dot(vec3.sub(vec3.create(), after.pos[e], m.pos[s]), n))).toBeLessThan(1e-3);
    expect(vec3.dot(vec3.sub(vec3.create(), after.pos[e], m.pos[s]), vec3.sub(vec3.create(), pole, m.pos[s]))).toBeGreaterThan(0);
  });

  it('fits every key with points on its frame, a shared pose copied first, the rest left as they were', () => {
    const base = normaliseMotion(DEFAULT_MOTION);
    const pose = base.poses[0];
    // Three keys on one pose; only the first two have points on their frames.
    const doc = normaliseMotion({ ...base, keys: [
      { ...base.keys[0], time: 0 },
      { id: 'k2', poseId: pose.id, time: 0.5, ...presetBlend() },
      { id: 'k3', poseId: pose.id, time: 1, ...presetBlend() },
    ] });
    const target = linksOf(targetPose());
    const res = fitKeys(rig, doc, t => (t < 0.75 ? target : []), camera, video, 1, { limits: true, placeBody: true }, () => 1 / 60);
    expect(res.fitted).toBe(2);
    expect(res.skipped).toBe(1);
    const ids = res.doc.keys.map(k => k.poseId);
    expect(new Set(ids).size).toBe(3);                                   // each fitted key has a pose of its own
    expect(res.doc.keys[2].poseId).toBe(pose.id);                        // the key without points keeps the shared one
    expect(res.doc.poses.find(p => p.id === pose.id)!.bones).toEqual(pose.bones);
    for (const k of res.doc.keys.slice(0, 2)) expect(pxError(res.doc.poses.find(p => p.id === k.poseId)!, target)).toBeLessThan(3);
  });

  it('fits a closed loop’s first and last key once, as one pose', () => {
    const base = normaliseMotion(DEFAULT_MOTION);
    const pose = base.poses[0];
    const doc = normaliseMotion({ ...base, loop: true, keys: [
      { ...base.keys[0], time: 0 },
      { id: 'mid', poseId: 'other', time: 0.5, ...presetBlend() },
      { id: 'end', poseId: pose.id, time: 1, ...presetBlend() },
    ], poses: [...base.poses, { id: 'other', name: 'Other', bones: {} }] });
    const target = linksOf(targetPose());
    const res = fitKeys(rig, doc, () => target, camera, video, 1, { limits: true, placeBody: true }, () => 1 / 60);
    expect(res.fitted).toBe(2);
    expect(res.doc.keys[0].poseId).toBe(res.doc.keys[2].poseId);
  });
});

