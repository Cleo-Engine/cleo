import { describe, expect, it } from 'vitest';
import { GLTFLoader } from 'cleo';
import { writeAnimatedGlb } from '../src/motion/export/animatedGlb';
import type { BakedClip } from '../src/motion/bakeMotion';

// A motion written with its character as one animated .glb and read back by the engine's own reader: the same
// nodes by name, the morphs as sparse targets with their names, the face's control curves turned into morph
// weights (an in-between spread), a raw morph curve kept, and the bone channel on the right node.

/** A small character: hips and a head, a skinned face with three morphs, an unskinned eye under the head. */
function character(): File {
  const floats: number[] = [];
  const at = () => floats.length * 4;
  const push = (...v: number[]) => { const o = at(); floats.push(...v); return o; };
  const views: { byteOffset: number; byteLength: number }[] = [];
  const accessors: Record<string, unknown>[] = [];
  const acc = (data: number[], type: string, extra: Record<string, unknown> = {}) => {
    const byteOffset = push(...data);
    views.push({ byteOffset, byteLength: data.length * 4 });
    const n = { SCALAR: 1, VEC3: 3, VEC4: 4, MAT4: 16 }[type]!;
    accessors.push({ bufferView: views.length - 1, componentType: 5126, count: data.length / n, type, ...extra });
    return accessors.length - 1;
  };
  const quad = [0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0];
  const delta = (v: number, d: number[]) => quad.map((_, i) => (Math.floor(i / 3) === v ? d[i % 3] : 0));
  const facePos = acc(quad, 'VEC3', { min: [0, 0, 0], max: [1, 1, 0] });
  const faceNormal = acc(Array.from({ length: 4 }, () => [0, 0, 1]).flat(), 'VEC3');
  const faceJoints = acc(Array.from({ length: 4 }, () => [1, 0, 0, 0]).flat(), 'VEC4');
  const faceWeights = acc(Array.from({ length: 4 }, () => [1, 0, 0, 0]).flat(), 'VEC4');
  const jaw = acc(delta(2, [0, -0.1, 0]), 'VEC3', { min: [0, -0.1, 0], max: [0, 0, 0] });
  const jawHalf = acc(delta(2, [0.05, 0, 0]), 'VEC3', { min: [0, 0, 0], max: [0.05, 0, 0] });
  const custom = acc(delta(0, [0, 0, 0.2]), 'VEC3', { min: [0, 0, 0], max: [0, 0, 0.2] });
  const eyePos = acc([0, 0, 0, 0.1, 0, 0, 0, 0.1, 0], 'VEC3', { min: [0, 0, 0], max: [0.1, 0.1, 0] });
  const blink = acc([0, 0, 0, 0, 0, 0, 0, -0.05, 0], 'VEC3', { min: [0, -0.05, 0], max: [0, 0, 0] });
  const ibm = acc([...[1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], ...[1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, -1, 0, 1]], 'MAT4');
  const bin = new Uint8Array(new Float32Array(floats).buffer);
  const gltf = {
    asset: { version: '2.0' },
    buffers: [{ byteLength: bin.byteLength, uri: `data:application/octet-stream;base64,${Buffer.from(bin).toString('base64')}` }],
    bufferViews: views.map(v => ({ buffer: 0, ...v })),
    accessors,
    nodes: [
      { name: 'Hips', children: [1] },
      { name: 'Head', translation: [0, 1, 0], children: [3] },
      { name: 'Face', mesh: 0, skin: 0 },
      { name: 'Eye', mesh: 1, translation: [0.1, 0, 0] },
    ],
    meshes: [
      {
        name: 'Face',
        primitives: [{ attributes: { POSITION: facePos, NORMAL: faceNormal, JOINTS_0: faceJoints, WEIGHTS_0: faceWeights }, targets: [{ POSITION: jaw }, { POSITION: jawHalf }, { POSITION: custom }] }],
        weights: [0, 0, 0.25],
        extras: { targetNames: ['jawOpen', 'jawOpen@50', 'customRaw'] },
      },
      { name: 'Eye', primitives: [{ attributes: { POSITION: eyePos }, targets: [{ POSITION: blink }] }], extras: { targetNames: ['eyeBlinkLeft'] } },
    ],
    skins: [{ joints: [0, 1], inverseBindMatrices: ibm }],
    scenes: [{ nodes: [0, 2] }],
    scene: 0,
  };
  return new File([JSON.stringify(gltf)], 'character.gltf');
}

const HALF_TURN = [0, Math.SQRT1_2, 0, Math.SQRT1_2];
const clip: BakedClip = {
  name: 'Talk',
  samplers: [{ input: [0, 1], output: [0, 0, 0, 1, ...HALF_TURN], interpolation: 'LINEAR' }],
  channels: [{ samplerIndex: 0, targetNodeIndex: 1, targetPath: 'rotation' }],
  curves: [
    { name: 'jawOpen', input: [0, 1], output: [0, 1], interpolation: 'LINEAR' },
    { name: 'eyeBlinkLeft', input: [0, 1], output: [0, 1], interpolation: 'LINEAR' },
    { name: 'customRaw', input: [0, 1], output: [1, 0], interpolation: 'LINEAR' },
  ],
};

const curveAt = (curves: { name: string; input: number[]; output: number[] }[], name: string, t: number) => {
  const c = curves.find(x => x.name === name)!;
  const i = c.input.findIndex(x => Math.abs(x - t) < 1e-4);
  return c.output[i];
};

describe('animated character .glb', () => {
  it('reads back with its nodes, sparse morphs, weights and bone channel', async () => {
    const glb = await writeAnimatedGlb({ files: [character()], clip, fps: 10 });
    const json = JSON.parse(new TextDecoder().decode(glb.subarray(20, 20 + new DataView(glb.buffer, glb.byteOffset).getUint32(12, true))));
    // Sparse targets: the jaw moves one vertex, so one entry is stored, not four.
    const faceJson = json.meshes.find((m: { name: string }) => m.name === 'Face');
    const target = json.accessors[faceJson.primitives[0].targets[0].POSITION];
    expect(target.bufferView).toBeUndefined();
    expect(target.sparse.count).toBe(1);
    expect(faceJson.extras.targetNames).toEqual(['jawOpen', 'jawOpen@50', 'customRaw']);
    expect(faceJson.weights).toEqual([0, 0, 0.25]);

    const back = await new GLTFLoader().parseDescriptorsFromFiles([new File([glb as BlobPart], 'motion.glb')], true);
    const face = back.meshes.find(m => m.name === 'Face')!;
    const eye = back.meshes.find(m => m.name === 'Eye')!;
    expect(face.morph!.targets.names).toEqual(['jawOpen', 'jawOpen@50', 'customRaw']);
    // The jaw's delta, on vertex 2.
    const t = face.morph!.targets;
    expect(Array.from(t.vertices.subarray(t.offsets[0], t.offsets[1]))).toEqual([2]);
    expect(t.deltas[t.offsets[0] * 3 + 1]).toBeCloseTo(-0.1, 6);
    expect(face.morph!.defaults).toEqual({ customRaw: 0.25 });
    // The eye stays under the head.
    expect(eye.bone?.name).toBe('Head');
    expect(eye.morph!.targets.names).toEqual(['eyeBlinkLeft']);

    const anim = back.animations[0];
    expect(anim.name).toBe('Talk');
    // The head turns: its channel targets the node named Head.
    const skin = back.skins.find(s => s && !s.morphOnly)!;
    expect(anim.channels).toHaveLength(1);
    expect(skin.nodeNames!.get(anim.channels[0].targetNodeIndex)).toBe('Head');
    const curves = anim.curves!;
    // jawOpen at 0.5 is exactly the in-between; at 1 the full shape.
    expect(curveAt(curves, 'jawOpen@50', 0.5)).toBeCloseTo(1, 5);
    expect(curveAt(curves, 'jawOpen', 0.5)).toBeCloseTo(0, 5);
    expect(curveAt(curves, 'jawOpen', 1)).toBeCloseTo(1, 5);
    expect(curveAt(curves, 'jawOpen@50', 1)).toBeCloseTo(0, 5);
    // A raw morph curve is the weight as it is.
    expect(curveAt(curves, 'customRaw', 0)).toBeCloseTo(1, 5);
    expect(curveAt(curves, 'customRaw', 1)).toBeCloseTo(0, 5);
    // The eye's own mesh blinks.
    expect(curveAt(curves, 'eyeBlinkLeft', 1)).toBeCloseTo(1, 5);
    expect(curves.find(c => c.name === 'jawOpen')!.input).toHaveLength(11);
  });

  it('writes no weights channel when the motion has no face', async () => {
    const glb = await writeAnimatedGlb({ files: [character()], clip: { ...clip, curves: undefined }, fps: 30 });
    const back = await new GLTFLoader().parseDescriptorsFromFiles([new File([glb as BlobPart], 'motion.glb')], true);
    expect(back.animations[0].curves ?? []).toEqual([]);
    expect(back.animations[0].channels).toHaveLength(1);
  });
});
