import { describe, expect, it } from 'vitest';
import { vec3 } from 'gl-matrix';
import { buildRig, modelPose } from '../src/motion/motionRig';
import { bakeMotion, solvedPoseLocals } from '../src/motion/bakeMotion';
import { DEFAULT_MOTION, normaliseMotion, presetBlend, type MotionDoc, type MotionPose } from '../src/motion/motionDoc';
import { closeLoop, keyAt, loopIsOpen, poseAtTime, prepareEdit, removeKey, stillDoc, withPose } from '../src/motion/playheadEdit';
import { MotionHistory } from '../src/motion/ui/motionHistory';
import { motionClipTime } from '../src/motion/reference/transport';
import { poseFromClip } from '../src/motion/bakeMotion';
import { humanoidSkin } from './support/motionRigs';

// Posing at the playhead: the figure on screen is the frame you edit -- the key there, or one made there.

const rig = buildRig(humanoidSkin('mixamo'));
const raise: MotionPose = { id: 'raise', name: 'Raise', bones: { 'mixamorig:LeftArm': { rot: [0, 0, 60] }, 'mixamorig:Spine': { rot: [10, 0, 0] } } };
const rest: MotionPose = { id: 'rest', name: 'Rest', bones: {} };
const doc = (extra: Partial<MotionDoc> = {}): MotionDoc => normaliseMotion({
  ...DEFAULT_MOTION, poses: [rest, raise],
  keys: [{ id: 'a', poseId: 'rest', time: 0, ...presetBlend('linear') }, { id: 'b', poseId: 'raise', time: 1, ...presetBlend('linear') }],
  overlap: 0.03, variation: 2, ...extra,
});
const tol = 0.5 / 30;

describe('the frame under the playhead', () => {
  it('a new motion starts as one key, at rest', () => {
    const d = normaliseMotion(DEFAULT_MOTION);
    expect(d.keys).toHaveLength(1);
    expect(d.keys[0].time).toBe(0);
    expect(d.poses[0].bones).toEqual({});
  });

  it('on a key, the edit goes to that key’s own pose', () => {
    const d = doc();
    const t = prepareEdit(rig, d, 1, tol);
    expect(t.created).toBe(false);
    expect(t.keyId).toBe('b');
    expect(t.poseId).toBe('raise');
    expect(t.doc).toBe(d);
    expect(keyAt(d, 1 + tol * 0.9, tol)?.id).toBe('b');
    expect(keyAt(d, 1 + tol * 1.5, tol)).toBeUndefined();
  });

  it('between keys, makes one key at the frame from the still blend -- the figure does not move', () => {
    const d = doc();
    const t = prepareEdit(rig, d, 0.5, tol);
    expect(t.created).toBe(true);
    expect(t.doc.keys.map(k => k.time)).toEqual([0, 0.5, 1]);
    // The new key's pose is the plain blend there (no overlap, no life), so the still motion is unchanged.
    const before = bakeMotion(rig, stillDoc(d)), after = bakeMotion(rig, stillDoc(t.doc));
    const at = (c: typeof before, time: number) => poseFromClip(rig, c, motionClipTime(time, c.samplers[0].input.at(-1)!, false));
    for (const time of [0.25, 0.5, 0.75]) {
      const a = modelPose(rig.bones, solvedPoseLocals(rig, at(before, time))), b = modelPose(rig.bones, solvedPoseLocals(rig, at(after, time)));
      a.pos.forEach((p, i) => expect(vec3.distance(p, b.pos[i])).toBeLessThan(2e-3));
    }
  });

  it('copies a pose other keys share, so only this frame changes', () => {
    const d = normaliseMotion({ ...doc(), keys: [...doc().keys, { id: 'c', poseId: 'rest', time: 2, ...presetBlend('linear') }] });
    const t = prepareEdit(rig, d, 2, tol);
    expect(t.poseId).not.toBe('rest');
    expect(t.doc.keys.find(k => k.id === 'a')!.poseId).toBe('rest');
    expect(t.doc.keys.find(k => k.id === 'c')!.poseId).toBe(t.poseId);
    // Editing the copy leaves the first key alone.
    const edited = withPose(t.doc, { ...t.doc.poses.find(p => p.id === t.poseId)!, bones: { 'mixamorig:Head': { rot: [20, 0, 0] } } });
    expect(edited.poses.find(p => p.id === 'rest')!.bones).toEqual({});
  });

  it('keeps a closed loop’s first and last keys on one pose', () => {
    const d = normaliseMotion({ ...doc({ loop: true }), keys: [...doc().keys, { id: 'c', poseId: 'rest', time: 2, ...presetBlend('linear') }] });
    expect(loopIsOpen(d)).toBe(false);
    const t = prepareEdit(rig, d, 2, tol);
    expect(t.poseId).toBe('rest');
    expect(t.doc).toBe(d);
  });

  it('copies a library pose for the frame (the library pose itself is left alone)', () => {
    const lib = { ...raise, assetId: 'pose_1' };
    const d = normaliseMotion({ ...doc(), poses: [rest, lib] });
    const t = prepareEdit(rig, d, 1, tol);
    expect(t.detachedFrom).toBe('pose_1');
    const copy = t.doc.poses.find(p => p.id === t.poseId)!;
    expect(copy.assetId).toBeUndefined();
    expect(copy.bones).toEqual(raise.bones);
  });

  it('keeps a foot pinned at both neighbouring keys pinned in a key made between them', () => {
    const planted = { footL: { pos: [0.1, 0.12, 0.05] as [number, number, number] } };
    const d = normaliseMotion({ ...doc(), poses: [{ ...rest, ik: planted }, { ...raise, ik: planted }] });
    const p = poseAtTime(rig, d, 0.5, 'Mid');
    expect(p.ik?.footL).toBeDefined();
    expect(vec3.distance(p.ik!.footL!.pos as unknown as vec3, vec3.fromValues(0.1, 0.12, 0.05))).toBeLessThan(2e-3);
  });

  it('closes a loop that ends on another pose, and deletes keys but never the last', () => {
    const d = doc({ loop: true });
    expect(loopIsOpen(d)).toBe(true);
    const closed = closeLoop(d);
    expect(loopIsOpen(closed)).toBe(false);
    expect(closed.poses.map(p => p.id)).toEqual(['rest']);
    const one = removeKey(closed, 'b');
    expect(one.keys).toHaveLength(1);
    expect(removeKey(one, 'a')).toBe(one);
  });

  it('reads a two-key document from before unchanged', () => {
    const old = normaliseMotion({ name: 'm', poses: [rest], keys: [{ id: 'a', poseId: 'rest', time: 0, ...presetBlend() }, { id: 'b', poseId: 'rest', time: 1, ...presetBlend() }] } as Partial<MotionDoc>);
    expect(old.keys.map(k => k.time)).toEqual([0, 1]);
  });
});

describe('undo', () => {
  it('steps back and forward, a run of edits under one key being one step', () => {
    const h = new MotionHistory();
    const d0 = doc(), d1 = { ...d0, seed: 2 }, d2 = { ...d0, seed: 3 }, d3 = { ...d0, seed: 4 };
    h.record(d0, 'Overlap', 'overlap');
    h.record(d1, 'Overlap', 'overlap');
    h.record(d2, 'Pose', undefined);
    expect(h.undo(d3)).toBe(d2);
    expect(h.undo(d2)).toBe(d0);
    expect(h.canUndo).toBe(false);
    expect(h.redo(d0)).toBe(d2);
    // A new edit drops what could have been redone.
    h.record(d2, 'Pose');
    expect(h.canRedo).toBe(false);
  });
});

describe('files dropped on the Motion Creator', () => {
  it('go where they belong, and a set that goes nowhere is explained', async () => {
    const { classifyImport } = await import('../src/core/importKinds');
    const f = (name: string) => new File(['x'], name);
    expect(classifyImport([f('hero.glb')]).kind).toBe('character');
    expect(classifyImport([f('hero.gltf'), f('hero.bin'), f('skin.png')]).kind).toBe('character');
    expect(classifyImport([f('take.mp4')]).kind).toBe('video');
    expect(classifyImport([f('walk.motion.json')]).kind).toBe('motion');
    const two = classifyImport([f('a.mp4'), f('b.mp4')]);
    expect(two.kind).toBeNull();
    // An .obj (with its .mtl) is a model to rig; a format the Creator does not read is refused, saying what to drop.
    expect(classifyImport([f('statue.obj'), f('statue.mtl')]).kind).toBe('character');
    const stl = classifyImport([f('statue.stl')]);
    expect(stl.kind).toBeNull();
    expect('reason' in stl && stl.reason).toMatch(/\.glb/);
    expect(classifyImport([f('notes.txt')]).kind).toBeNull();
  });
});

describe('undo of a link to the video', () => {
  it('gives the clip’s tracks back with the step, and forward again on redo', async () => {
    const { MotionHistory } = await import('../src/motion/ui/motionHistory');
    const { normaliseMotion, DEFAULT_MOTION } = await import('../src/motion/motionDoc');
    const d = normaliseMotion(DEFAULT_MOTION);
    const none = { tracks: [], result: null };
    const one = { tracks: [{ id: 't', part: 'hand.L', seeds: [{ frame: 0, x: 0.5, y: 0.5 }] }], result: null };
    const h = new MotionHistory();
    h.record(d, 'Link the left hand', undefined, { videoId: 'v', tracks: none });
    const back = h.undoStep(d, { videoId: 'v', tracks: one })!;
    expect(back.doc).toBe(d);
    expect(back.side).toEqual({ videoId: 'v', tracks: none });
    const again = h.redoStep(d, { videoId: 'v', tracks: none })!;
    expect(again.side!.tracks).toBe(one);
    // A step without tracks gives none back.
    h.record(d, 'Pose');
    expect(h.undoStep(d)!.side).toBeUndefined();
  });
});

