import { describe, expect, it } from 'vitest';
import { mat4 } from 'gl-matrix';
import { applyDab, brushFalloff, mirrorBoneOf, mirrorWelds, weldsWithin } from '../src/motion/rig/brush';
import { skinWelds, weldMesh } from '../src/motion/rig/cpuSkin';
import { PaintSession, heatUvs, DEFAULT_BRUSH } from '../src/motion/rig/paintSession';
import { newWeldWeights, weldGraph } from '../src/motion/rig/smoothWeights';
import type { RigBone } from '../src/motion/rig/rigDoc';
import type { RigPart } from '../src/motion/rig/bake';

// The weight brush: dabs that keep the weights normalised and four to a vertex, mirrored across the body; the
// posed model it picks on; a stroke as one patch.

const pairs = (w: ReturnType<typeof newWeldWeights>, id: number) => {
  const m: Record<number, number> = {};
  for (let k = 0; k < 4; k++) if (w.joint[id * 4 + k] >= 0) m[w.joint[id * 4 + k]] = Math.round(w.weight[id * 4 + k] * 1000) / 1000;
  return m;
};
const one = (sets: Record<number, number>[]) => {
  const w = newWeldWeights(sets.length);
  sets.forEach((s, i) => Object.entries(s).forEach(([j, v], k) => { w.joint[i * 4 + k] = Number(j); w.weight[i * 4 + k] = v; }));
  return w;
};

describe('a dab', () => {
  it('adds weight for a bone, the others giving it up in proportion', () => {
    const w = one([{ 0: 0.6, 1: 0.4 }]);
    applyDab(w, [0], [0.5], { mode: 'add', slot: 2, fallbackSlot: 0, strength: 0.5 });
    expect(pairs(w, 0)).toEqual({ 2: 0.5, 0: 0.3, 1: 0.2 });
  });

  it('lets a fifth bone in, in place of the weakest of four', () => {
    const w = one([{ 0: 0.4, 1: 0.3, 2: 0.2, 3: 0.1 }]);
    applyDab(w, [0], [0.2], { mode: 'add', slot: 7, fallbackSlot: 0, strength: 0.2 });
    const p = pairs(w, 0);
    expect(p[7]).toBeCloseTo(0.2, 3);
    expect(p[3]).toBeUndefined();
    expect(Object.values(p).reduce((a, b) => a + b, 0)).toBeCloseTo(1, 2);
  });

  it('takes weight away, giving it to the others, or to the parent when the bone was alone', () => {
    const w = one([{ 0: 0.6, 1: 0.4 }, { 0: 1 }]);
    applyDab(w, [0, 1], [0.5, 0.5], { mode: 'remove', slot: 0, fallbackSlot: 5, strength: 0.5 });
    expect(pairs(w, 0)).toEqual({ 1: 0.7, 0: 0.3 });
    expect(pairs(w, 1)).toEqual({ 5: 0.5, 0: 0.5 });
  });

  it('smooths toward the neighbours as they were before the dab', () => {
    const parts = [{ indices: Uint32Array.of(0, 1, 2), weld: Uint32Array.of(0, 1, 2) }];
    const g = weldGraph(parts, 3);
    const w = one([{ 0: 1 }, { 1: 1 }, { 1: 1 }]);
    applyDab(w, [0, 1], [1, 1], { mode: 'smooth', slot: 0, fallbackSlot: 0, strength: 1 }, g);
    expect(pairs(w, 0)).toEqual({ 1: 1 });
    expect(pairs(w, 1)).toEqual({ 0: 0.5, 1: 0.5 });
  });

  it('falls off smoothly to nothing at the rim, and finds the welds under it', () => {
    expect(brushFalloff(0, 1)).toBe(1);
    expect(brushFalloff(1, 1)).toBe(0);
    expect(brushFalloff(0.5, 1)).toBeCloseTo(0.5625, 6);
    const near = weldsWithin(Float32Array.of(0, 0, 0, 0.5, 0, 0, 2, 0, 0), [0, 0, 0], 1);
    expect(near.welds).toEqual([0, 1]);
    expect(weldsWithin(Float32Array.of(0, 0, 0, 0.5, 0, 0), [0, 0, 0], 1, w => w !== 0).welds).toEqual([1]);
  });
});

describe('mirroring', () => {
  it('pairs each weld with its image across the middle, a middle weld with itself', () => {
    const pos = Float32Array.of(0.3, 1, 0, -0.3, 1, 0, 0, 1.5, 0, 0.5, 0.2, 0);
    expect([...mirrorWelds(pos, 0, 0.01)]).toEqual([1, 0, 2, -1]);
  });

  it('finds the bone on the other side by name', () => {
    const bones = [{ id: 'a', name: 'mixamorig:LeftArm' }, { id: 'b', name: 'mixamorig:RightArm' }, { id: 'c', name: 'Spine' }];
    expect(mirrorBoneOf(bones, 'a')).toBe('b');
    expect(mirrorBoneOf(bones, 'c')).toBe('c');
  });
});

/** A strip of two quads along x, in one part, two bones (left and right halves). */
function strip(): { parts: RigPart[]; weldCount: number; bones: RigBone[] } {
  const positions = Float32Array.of(-1, 0, 0, 0, 0, 0, 1, 0, 0, -1, 1, 0, 0, 1, 0, 1, 1, 0);
  const part: RigPart = {
    key: 'p0', name: 'Strip', materialIndex: 0, positions,
    normals: Float32Array.from({ length: 18 }, (_, i) => (i % 3 === 2 ? 1 : 0)),
    uvs: new Float32Array(12), tangents: new Float32Array(0), bitangents: new Float32Array(0),
    indices: Uint32Array.of(0, 1, 4, 0, 4, 3, 1, 2, 5, 1, 5, 4), weld: Uint32Array.of(0, 1, 2, 3, 4, 5),
  };
  const bones: RigBone[] = [
    { id: 'root', name: 'Root', parent: null, head: [0, 0.5, 0] },
    { id: 'l', name: 'Arm.L', parent: 'root', head: [0.5, 0.5, 0] },
    { id: 'r', name: 'Arm.R', parent: 'root', head: [-0.5, 0.5, 0] },
  ];
  return { parts: [part], weldCount: 6, bones };
}

describe('the posed model', () => {
  it('skins welds as the engine does: the weighted sum of the joints’ matrices', () => {
    const { parts, weldCount } = strip();
    const mesh = weldMesh({ parts, weldCount });
    const w = newWeldWeights(6);
    for (let i = 0; i < 6; i++) { w.joint[i * 4] = i % 3 === 2 ? 1 : 0; w.weight[i * 4] = 1; }
    const mats = new Float32Array(32);
    mats.set(mat4.create(), 0);
    mats.set(mat4.fromTranslation(mat4.create(), [0, 0, 2]), 16);
    const posed = skinWelds(mesh, w, mats);
    expect([...posed.pos.subarray(6, 9)]).toEqual([1, 0, 2]);
    expect([...posed.pos.subarray(0, 3)]).toEqual([-1, 0, 0]);
    expect([...posed.nrm.subarray(6, 9)]).toEqual([0, 0, 1]);
  });
});

describe('a stroke', () => {
  const session = () => {
    const { parts, weldCount, bones } = strip();
    const mesh = weldMesh({ parts, weldCount });
    const fallback = [{ indices: new Float32Array(24), weights: Float32Array.from({ length: 24 }, (_, i) => (i % 4 === 0 ? 1 : 0)) }];
    return new PaintSession({
      mesh, graph: weldGraph(parts, weldCount), mirror: mirrorWelds(mesh.pos, 0, 0.01), parts, bones,
      jointOf: new Map(bones.map((b, i) => [b.id, i])), weights: null, table: null, fallback, mats: null,
    });
  };

  it('starts from the quick weights, its slots the bones', () => {
    const s = session();
    expect(s.fresh).toBe(true);
    expect(s.table).toEqual(['root', 'l', 'r']);
    expect(s.patch()).toBeNull();
  });

  it('hits the model, paints the bone and its mirror, and patches what changed', () => {
    const s = session();
    const hit = s.hit([1, 0.5, 5], [0, 0, -1])!;
    expect(hit).not.toBeNull();
    expect(hit.point[0]).toBeCloseTo(1, 5);
    s.dab(hit.point, 'l', { ...DEFAULT_BRUSH, radius: 1, strength: 1, frontOnly: true }, [1, 0.5, 5]);
    // The right edge took the left arm (0.5625 at half the radius), the left edge the right arm (mirrored), the middle neither.
    expect(s.boneAt(2)).toBe('l');
    expect(s.boneAt(0)).toBe('r');
    expect(s.boneAt(1)).toBe('root');
    const patch = s.patch()!;
    expect([...patch.welds]).toEqual([0, 2, 3, 5]);
    expect(patch.before[4]).toBe(1);
    // Seen from behind, the front faces only: nothing.
    const back = session();
    back.dab([1, 0.5, 0], 'l', { ...DEFAULT_BRUSH, radius: 1, strength: 1, frontOnly: true }, [1, 0.5, -5]);
    expect(back.patch()).toBeNull();
  });

  it('colours a bone’s weight as heat', () => {
    const s = session();
    s.dab([1, 0.5, 0], 'l', { ...DEFAULT_BRUSH, radius: 1, strength: 1, mirror: false }, [1, 0.5, 5]);
    const [uvs] = heatUvs(strip().parts, s.weights, s.table, 'l');
    expect(uvs[2 * 2]).toBeCloseTo((0.5 + 255 * 0.5625) / 256, 4);
    expect(uvs[0]).toBeCloseTo(0.5 / 256, 5);
    expect(s.streams(0).indices[2 * 4]).toBe(1);
  });
});
