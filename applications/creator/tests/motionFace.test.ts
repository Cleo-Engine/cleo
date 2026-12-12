import { describe, expect, it } from 'vitest';
import { mat4 } from 'gl-matrix';
import {
  DEFAULT_FACE_SETTINGS, faceCurves, faceFoundShare, fillGaps, normaliseFaceSettings, normaliseMotionFace, otherSideOf,
  packFace, reduceKeys, speedAwareSmooth, unpackFace, type FaceCaptureRaw,
} from '../src/motion/face/faceCapture';
import { bakeMotion } from '../src/motion/bakeMotion';
import { exportMotion } from '../src/motion/exportMotion';
import { placeFace } from '../src/motion/face/facePlace';
import { LiveFaceProcessor, LiveLog } from '../src/motion/face/liveFace';
import { buildRig } from '../src/motion/motionRig';
import { DEFAULT_MOTION, normaliseMotion, presetBlend, type MotionDoc } from '../src/motion/motionDoc';

/** A reading at 30 frames a second over `seconds`, one column per channel from `f(name, t)` (NaN: no face). */
function reading(names: string[], seconds: number, f: (name: string, t: number) => number): FaceCaptureRaw {
  const n = Math.round(seconds * 30) + 1;
  const times = Float64Array.from({ length: n }, (_, i) => i / 30);
  const values = new Float32Array(n * names.length);
  for (let i = 0; i < n; i++) names.forEach((name, c) => { values[i * names.length + c] = f(name, times[i]); });
  return { times, names, values, from: 0, to: seconds };
}

const at = (curve: { input: number[]; output: number[] }, t: number) => {
  const k = curve.input.findIndex(x => x >= t - 1e-9);
  if (k <= 0) return curve.output[Math.max(0, k)];
  const u = (t - curve.input[k - 1]) / (curve.input[k] - curve.input[k - 1]);
  return curve.output[k - 1] + (curve.output[k] - curve.output[k - 1]) * u;
};

describe('face capture: the pieces', () => {
  it('names the other side of a channel', () => {
    expect(otherSideOf('eyeBlinkLeft')).toBe('eyeBlinkRight');
    expect(otherSideOf('mouthRight')).toBe('mouthLeft');
    expect(otherSideOf('jawOpen')).toBe('jawOpen');
  });

  it('bridges short gaps and rests through long ones', () => {
    const times = Array.from({ length: 40 }, (_, i) => i / 30);
    const v = times.map(() => 0.5);
    for (let i = 5; i < 8; i++) v[i] = NaN; // 0.1 s: bridged
    v[4] = 0.2; v[8] = 0.8;
    for (let i = 15; i < 35; i++) v[i] = NaN; // 0.67 s: rests
    fillGaps(times, v);
    expect(v[6]).toBeCloseTo(0.2 + (0.8 - 0.2) * (2 / 4), 5);
    expect(v[20]).toBe(0);
    const lead = [NaN, NaN, 0.4, 0.4];
    fillGaps([0, 1 / 30, 2 / 30, 3 / 30], lead);
    expect(lead[0]).toBeCloseTo(0.4);
  });

  it('keeps only the keys a curve needs', () => {
    const t = Array.from({ length: 31 }, (_, i) => i / 30);
    expect(reduceKeys(t, t.map(x => x * 0.5), 0.01)).toEqual([0, 30]);
    const spike = t.map((_, i) => (i === 15 ? 1 : 0));
    expect(reduceKeys(t, spike, 0.01)).toEqual(expect.arrayContaining([0, 14, 15, 16, 30]));
  });

  it('smooths a jittery hold but keeps a fast move fast', () => {
    const t = Array.from({ length: 61 }, (_, i) => i / 30);
    const jitter = t.map((_, i) => 0.5 + (i % 2 ? 0.05 : -0.05));
    const calm = speedAwareSmooth(t, jitter, 1, 0.6);
    const spread = Math.max(...calm.slice(30)) - Math.min(...calm.slice(30));
    expect(spread).toBeLessThan(0.04);
    // A step: the speed-aware filter reaches most of it within a few frames.
    const step = t.map(x => (x >= 1 ? 1 : 0));
    const fast = speedAwareSmooth(t, step, 1, 0.6);
    expect(fast[34]).toBeGreaterThan(0.5);
  });

  it('cleans stored settings and faces', () => {
    expect(normaliseFaceSettings({ strength: 9, smoothing: -1, neutral: 'x' })).toEqual({ ...DEFAULT_FACE_SETTINGS, strength: 2, smoothing: 0 });
    expect(normaliseFaceSettings({ neutral: 1.5 }).neutral).toBe(1.5);
    expect(normaliseMotionFace({ curves: [] })).toBeUndefined();
    const f = normaliseMotionFace({
      videoId: 'v', speed: 0, curves: [{ name: 'jawOpen', input: [0, 0.5, 0.4, 1], output: [0, 2, 0.3, 0.1] }, { name: 'bad' }],
    })!;
    expect(f.speed).toBe(1);
    expect(f.curves).toEqual([{ name: 'jawOpen', input: [0, 0.5, 1], output: [0, 1, 0.1], interpolation: 'LINEAR' }]);
  });

  it('keeps a reading beside the clip', async () => {
    const r = reading(['_neutral', 'jawOpen'], 1, (n, t) => (n === 'jawOpen' ? t : 0.9));
    r.values[3 * 2 + 1] = NaN;
    const back = (await unpackFace(packFace(r)))!;
    expect(back.names).toEqual(r.names);
    expect(Array.from(back.times)).toEqual(Array.from(r.times));
    expect(Number.isNaN(back.values[3 * 2 + 1])).toBe(true);
    expect(back.values[10 * 2 + 1]).toBeCloseTo(r.values[10 * 2 + 1]);
    expect(await unpackFace(new Blob([new Uint8Array(8)]))).toBeNull();
  });
});

describe('face capture: curves on the motion', () => {
  // The jaw rests at 0.1 and opens to 0.9 around 1 s; the left eye blinks at 1.5 s; the brow holds still.
  const raw = reading(['_neutral', 'jawOpen', 'eyeBlinkLeft', 'browDownLeft'], 2, (n, t) => {
    if (n === 'jawOpen') return 0.1 + 0.8 * Math.max(0, 1 - Math.abs(t - 1) / 0.3);
    if (n === 'eyeBlinkLeft') return Math.abs(t - 1.5) < 0.07 ? 0.95 : 0.05;
    if (n === 'browDownLeft') return 0.3;
    return 0.8;
  });

  it('places the channels that move on the timeline, rest taken off', () => {
    const curves = faceCurves(raw, { ...DEFAULT_FACE_SETTINGS, smoothing: 0 }, { offset: 0.5, speed: 1, length: 1.2 });
    expect(curves.map(c => c.name).sort()).toEqual(['eyeBlinkLeft', 'jawOpen']);
    const jaw = curves.find(c => c.name === 'jawOpen')!;
    expect(jaw.input[0]).toBe(0);
    expect(jaw.input.at(-1)).toBeCloseTo(1.2, 5);
    // Video 1 s is motion 0.5 s: the jaw's peak, measured from its rest (0.1), on a scale that still ends at 1.
    expect(at(jaw, 0.5)).toBeCloseTo((0.9 - 0.1) / (1 - 0.1), 2);
    expect(at(jaw, 0.05)).toBeLessThan(0.05);
    const blink = curves.find(c => c.name === 'eyeBlinkLeft')!;
    expect(at(blink, 1.0)).toBeGreaterThan(0.8);
    expect(at(blink, 0.6)).toBeLessThan(0.05);
  });

  it('swaps sides, scales, and smooths without lag', () => {
    const plain = faceCurves(raw, { ...DEFAULT_FACE_SETTINGS, smoothing: 0 }, { offset: 0, speed: 1, length: 2 });
    const swapped = faceCurves(raw, { ...DEFAULT_FACE_SETTINGS, smoothing: 0, mirror: true, strength: 0.5 }, { offset: 0, speed: 1, length: 2 });
    expect(swapped.map(c => c.name)).toContain('eyeBlinkRight');
    expect(swapped.map(c => c.name)).not.toContain('eyeBlinkLeft');
    const jawP = plain.find(c => c.name === 'jawOpen')!, jawS = swapped.find(c => c.name === 'jawOpen')!;
    expect(at(jawS, 1)).toBeCloseTo(at(jawP, 1) / 2, 1);
    // Smoothed both ways: the peak stays where it was.
    const smooth = faceCurves(raw, { ...DEFAULT_FACE_SETTINGS, smoothing: 0.6 }, { offset: 0, speed: 1, length: 2 }).find(c => c.name === 'jawOpen')!;
    const peakT = smooth.input[smooth.output.indexOf(Math.max(...smooth.output))];
    expect(Math.abs(peakT - 1)).toBeLessThan(0.07);
  });

  it('follows the reference speed and a chosen rest frame', () => {
    const slow = faceCurves(raw, { ...DEFAULT_FACE_SETTINGS, smoothing: 0 }, { offset: 0, speed: 2, length: 1 }).find(c => c.name === 'jawOpen')!;
    // Filmed at twice the rate: video 1 s lands at motion 0.5 s.
    expect(at(slow, 0.5)).toBeCloseTo((0.9 - 0.1) / (1 - 0.1), 2);
    // Resting on the jaw's open frame: nothing is left above it.
    const open = faceCurves(raw, { ...DEFAULT_FACE_SETTINGS, smoothing: 0, neutral: 1 }, { offset: 0, speed: 1, length: 2 });
    expect(open.find(c => c.name === 'jawOpen')).toBeUndefined();
  });

  it('counts the frames a face was found in', () => {
    const gaps = reading(['_neutral', 'jawOpen'], 1, (_, t) => (t < 0.5 ? NaN : 0.5));
    expect(faceFoundShare(gaps)).toBeCloseTo(16 / 31, 5);
    expect(faceFoundShare({ ...gaps, names: [], values: new Float32Array() })).toBe(0);
  });
});

describe('face capture: the motion and its clip', () => {
  const bones: [string, number | null, [number, number, number]][] = [
    ['Root', null, [0, 0, 0]], ['Hips', 0, [0, 1, 0]], ['Spine', 1, [0, 0.1, 0]], ['Head', 2, [0, 0.5, 0]],
  ];
  const rig = buildRig({
    joints: bones.slice(1).map((_, i) => ({ nodeIndex: i + 1 })),
    nodeParents: bones.flatMap(([, p], i) => (p === null ? [] : [[i, p] as [number, number]])),
    nodeTransforms: bones.map(([, , t], i) => [i, Array.from(mat4.fromTranslation(mat4.create(), t))] as [number, number[]]),
    nodeNames: bones.map(([n], i) => [i, n] as [number, string]),
  });
  const rest = { id: 'rest', name: 'Rest', bones: {} };
  const face = {
    videoId: 'clip', settings: DEFAULT_FACE_SETTINGS, offset: 0, speed: 1,
    curves: [{ name: 'jawOpen', input: [0, 0.5, 1, 1.5], output: [0, 1, 0, 0.5], interpolation: 'LINEAR' as const }],
  };
  const motion = (extra: Partial<MotionDoc> = {}) => normaliseMotion({
    ...DEFAULT_MOTION, poses: [rest], overlap: 0,
    keys: [{ id: 'a', poseId: 'rest', time: 0, ...presetBlend('linear') }, { id: 'b', poseId: 'rest', time: 1, ...presetBlend('linear') }],
    ...extra,
  });

  it('keeps the face on the document', () => {
    expect(motion({ face }).face?.curves[0].name).toBe('jawOpen');
    expect(motion({ face: { ...face, curves: [] } }).face).toBeUndefined();
  });

  it('gives the face a video of its own, and moves an older face onto the body video it was read from', () => {
    const body = { videoId: 'clip', offset: 2, speed: 1, in: 2, out: 8, camera: { fov: 40 } };
    const migrated = motion({ face, reference: body } as never);
    expect(migrated.faceReference).toEqual({ videoId: 'clip', offset: 2, speed: 1, in: 2, out: 8 });
    const own = motion({ face, reference: body, faceReference: { videoId: 'faceClip', offset: 0, speed: 1, in: 0, out: 4 } } as never);
    expect(own.faceReference?.videoId).toBe('faceClip');
    expect(motion({ face: { ...face, videoId: 'other' }, reference: body } as never).faceReference).toBeUndefined();
  });

  it('places a reading through the face video’s timing, and keeps the face video out of the sidecar', () => {
    const reading = { times: Float64Array.from([0, 0.5, 1]), names: ['jawOpen'], values: Float32Array.from([0, 0.9, 0]), from: 0, to: 1 };
    const fref = { videoId: 'faceClip', offset: -0.5, speed: 1, in: 0, out: 1 };
    const d = placeFace(motion({ faceReference: fref } as never), reading, { ...DEFAULT_FACE_SETTINGS, smoothing: 0, neutral: 'none' }, fref);
    const jaw = d.face!.curves.find(c => c.name === 'jawOpen')!;
    expect(d.face!.videoId).toBe('faceClip');
    expect(jaw.input[jaw.output.indexOf(Math.max(...jaw.output))]).toBeCloseTo(1, 5);   // video 0.5 s lands at 1 s
    const skin = { joints: [], nodeParents: [], nodeTransforms: [], nodeNames: [] };
    const sidecar = JSON.parse(new TextDecoder().decode(exportMotion(d, bakeMotion(rig, d), skin as never)[1].bytes));
    expect(JSON.stringify(sidecar)).not.toContain('faceReference');
  });

  it('bakes the face curves into the clip, within its length, and exports them', () => {
    const clip = bakeMotion(rig, motion({ face }));
    expect(clip.curves).toEqual([{ name: 'jawOpen', input: [0, 0.5, 1], output: [0, 1, 0], interpolation: 'LINEAR' }]);
    expect(bakeMotion(rig, motion()).curves).toBeUndefined();
    const skin = { joints: [], nodeParents: [], nodeTransforms: [], nodeNames: [] };
    const files = exportMotion(motion({ face }), clip, skin as never);
    const anim = JSON.parse(new TextDecoder().decode(files[0].bytes));
    expect(anim.clips[0].curves[0].name).toBe('jawOpen');
    // And a clip of the face alone beside it.
    expect(anim.clips[1]).toMatchObject({ name: 'motion face', samplers: [], channels: [] });
    expect(anim.clips[1].curves).toEqual(anim.clips[0].curves);
    expect(JSON.parse(new TextDecoder().decode(exportMotion(motion(), bakeMotion(rig, motion()), skin as never)[0].bytes)).clips).toHaveLength(1);
  });
});

describe('face capture: live', () => {
  const frame = (jaw: number, blink: number) => ({ names: ['_neutral', 'jawOpen', 'eyeBlinkLeft'], scores: Float32Array.from([0.9, jaw, blink]) });

  it('takes the face at rest off as it comes, scales it, and lets go when the face is lost', () => {
    const p = new LiveFaceProcessor({ strength: 1, smoothing: 0, mirror: false });
    p.push(frame(0.1, 0.05), 0);
    expect(p.values.get('jawOpen')).toBe(0);                                   // the first frame is the rest
    p.push(frame(0.55, 0.05), 1 / 30);
    expect(p.values.get('jawOpen')).toBeCloseTo((0.55 - 0.1) / 0.9, 2);
    expect(p.values.has('_neutral')).toBe(false);
    p.settings = { ...p.settings, strength: 2 };
    p.push(frame(0.55, 0.05), 2 / 30);
    expect(p.values.get('jawOpen')).toBeCloseTo(1, 2);                          // the rest creeps up slowly
    p.push(frame(0.9, 0.05), 3 / 60);
    expect(p.values.get('jawOpen')).toBe(1);                                    // kept within 0..1
    p.push(null, 3 / 30);
    expect(p.values.get('jawOpen')).toBe(0);
  });

  it('rests on the frame it is told to, swaps sides, and smooths without losing a blink', () => {
    const p = new LiveFaceProcessor({ strength: 1, smoothing: 0, mirror: true });
    p.push(frame(0.3, 0.1), 0);
    p.restNow();
    p.push(frame(0.3, 0.9), 1 / 30);
    expect(p.values.get('jawOpen')).toBe(0);
    expect(p.values.get('eyeBlinkRight')).toBeCloseTo((0.9 - 0.1) / 0.9, 2);
    expect(p.values.has('eyeBlinkLeft')).toBe(false);
    const smooth = new LiveFaceProcessor({ strength: 1, smoothing: 0.5, mirror: false });
    smooth.push(frame(0, 0), 0);
    for (let f = 1; f <= 4; f++) smooth.push(frame(0, 1), f / 30);
    expect(smooth.values.get('eyeBlinkLeft')!).toBeGreaterThan(0.5);
  });

  it('logs a take as a face reading of its clip', () => {
    const log = new LiveLog();
    log.push(null, 0);
    log.push(frame(0.4, 0.2), 0.04);
    log.push(frame(0.5, 0.3), 0.08);
    const r = log.reading();
    expect(r.names).toEqual(['_neutral', 'jawOpen', 'eyeBlinkLeft']);
    expect(Array.from(r.times)).toEqual([0, 0.04, 0.08]);
    expect(Number.isNaN(r.values[0])).toBe(true);
    expect(r.values[1 * 3 + 1]).toBeCloseTo(0.4);
    expect(r.to).toBeCloseTo(0.08);
  });
});
