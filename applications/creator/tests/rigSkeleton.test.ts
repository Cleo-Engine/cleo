import { describe, expect, it, beforeAll } from 'vitest';
import { readFileSync } from 'node:fs';
import { mat4, quat, vec3 } from 'gl-matrix';
import { GLTFLoader } from 'cleo';
import { buildRig } from '../src/motion/motionRig';
import { bakeParts, type RigBake } from '../src/motion/rig/bake';
import { LANDMARKS, humanoidTemplate } from '../src/motion/rig/humanoidTemplate';
import { fitHumanoid, markersComplete, mirrorMarker, templateBoneId } from '../src/motion/rig/fitTemplate';
import { centreAlong, meshQuery, pickInside, type MeshQuery } from '../src/motion/rig/meshQuery';
import { nearestWeights } from '../src/motion/rig/nearestWeights';
import { newRig, normaliseBones, type CharacterRig, type MarkerId, type RigBone, type Vec3 } from '../src/motion/rig/rigDoc';
import { RigHistory } from '../src/motion/rig/rigHistory';
import { addBone, deleteBone, descendants, mirrorChain, moveJoint, renameBone, reparent } from '../src/motion/rig/skeletonEdit';
import { buildRigSkin, leadChildren } from '../src/motion/rig/skinFromRig';

// The Rigger's skeleton: the humanoid template, fitted into a model from its markers; the skeleton as the engine's
// skin; the edits a free-form skeleton takes; the quick binding that lets it pose at once; the rig's undo.

const templateBones = (fingers: 0 | 3 | 5, height = 1.8): RigBone[] => humanoidTemplate(fingers).map(j => ({
  id: templateBoneId(j.name), name: `mixamorig:${j.name}`, parent: j.parent ? templateBoneId(j.parent) : null,
  head: j.at.map(v => v * height) as Vec3,
}));

describe('the humanoid template', () => {
  it('has 65 joints with five fingers, 49 with three, and an end per hand with none', () => {
    expect(humanoidTemplate(5)).toHaveLength(65);
    expect(humanoidTemplate(3)).toHaveLength(49);
    const none = humanoidTemplate(0);
    expect(none).toHaveLength(27);
    expect(none.filter(j => j.name.endsWith('Hand_End')).map(j => j.parent)).toEqual(['LeftHand', 'RightHand']);
  });

  it('lists parents before their children, with one root', () => {
    for (const f of [0, 3, 5] as const) {
      const seen = new Set<string>();
      for (const j of humanoidTemplate(f)) {
        if (j.parent) expect(seen.has(j.parent)).toBe(true);
        seen.add(j.name);
      }
      expect(humanoidTemplate(f).filter(j => !j.parent)).toHaveLength(1);
    }
  });

  it('is a full humanoid to the Motion Creator, its sides mirrored', () => {
    const rig = buildRig(buildRigSkin(templateBones(5)).skin as any);
    expect(rig.missing).toEqual([]);
    const l = rig.bySlot.get('hand.L')!, r = rig.bySlot.get('hand.R')!;
    expect(rig.mirror[l]).toBe(r);
    // Its left is +X (it faces +Z).
    expect(rig.restModel.pos[l][0]).toBeGreaterThan(0);
  });
});

describe('the skeleton as a skin', () => {
  const bones = templateBones(5);
  const { skin, segments, rest } = buildRigSkin(bones);

  it('lays joints out as nodes 0..n-1, parents first, the root at node 0', () => {
    expect(skin.skeleton).toBe(0);
    skin.joints.forEach((j, i) => expect(j.nodeIndex).toBe(i));
    expect(skin.joints[0].parentIndex).toBeUndefined();
    const index = new Map(bones.map((b, i) => [b.id, i]));
    bones.forEach((b, i) => { if (b.parent) expect(skin.joints[i].parentIndex).toBe(index.get(b.parent)); });
    expect(skin.nodeNames!.get(0)).toBe('mixamorig:Hips');
  });

  it('binds at rest: each inverse bind undoes the product of the locals', () => {
    const globals: mat4[] = [];
    skin.joints.forEach((j, i) => {
      const local = skin.nodeTransforms!.get(i)!;
      const g = j.parentIndex !== undefined ? mat4.multiply(mat4.create(), globals[j.parentIndex], local) : mat4.clone(local);
      globals.push(g);
      const id = mat4.multiply(mat4.create(), g, j.inverseBindMatrix);
      for (let k = 0; k < 16; k++) expect(id[k]).toBeCloseTo(k % 5 === 0 ? 1 : 0, 4);
      // And the joint sits where the bone's head is.
      expect([g[12], g[13], g[14]].map(v => Math.round(v * 1e4) / 1e4)).toEqual(bones[i].head.map(v => Math.round(v * 1e4) / 1e4));
    });
  });

  it('points each bone’s +Y at the child it leads to: the spine up to the neck, the hand to the middle finger', () => {
    const lead = leadChildren(bones);
    const at = (n: string) => bones.findIndex(b => b.name === `mixamorig:${n}`);
    expect(bones[lead[at('Spine2')]].name).toBe('mixamorig:Neck');
    expect(bones[lead[at('LeftHand')]].name).toBe('mixamorig:LeftHandMiddle1');
    expect(bones[lead[at('Hips')]].name).toBe('mixamorig:Spine');
    bones.forEach((b, i) => {
      if (lead[i] < 0) return;
      const y = vec3.transformQuat(vec3.create(), [0, 1, 0], rest[i]);
      const d = vec3.normalize(vec3.create(), vec3.sub(vec3.create(), bones[lead[i]].head, b.head));
      expect(vec3.dot(y, d)).toBeCloseTo(1, 4);
      expect(segments[i].length).toBeGreaterThan(0);
    });
    // An end (no children) has no segment and keeps its parent's axes.
    const end = at('HeadTop_End');
    expect(segments[end]).toEqual([]);
    expect(quat.equals(rest[end], rest[at('Head')])).toBe(true);
  });
});

describe('the quick binding', () => {
  it('gives each vertex the bones nearest it', () => {
    const bones = normaliseBones([
      { id: 'a', name: 'A', parent: null, head: [0, 0, 0] },
      { id: 'b', name: 'B', parent: 'a', head: [0, 1, 0] },
      { id: 'c', name: 'C', parent: 'b', head: [0, 2, 0] },
    ]);
    const { segments } = buildRigSkin(bones);
    const [s] = nearestWeights([{ positions: new Float32Array([0.1, 0.2, 0, 0.1, 1.8, 0, 0.1, 1, 0]) }], segments);
    expect(s.indices[0]).toBe(0); expect(s.weights[0]).toBeCloseTo(1, 3);
    expect(s.indices[4]).toBe(1); expect(s.weights[4]).toBeCloseTo(1, 3);
    // At the joint between, an even share.
    expect(s.weights[8]).toBeCloseTo(0.5, 2);
    for (let v = 0; v < 3; v++) expect(s.weights[v * 4] + s.weights[v * 4 + 1] + s.weights[v * 4 + 2] + s.weights[v * 4 + 3]).toBeCloseTo(1, 5);
  });
});

describe('fitting the template to a model', () => {
  let bake: RigBake, q: MeshQuery, H: number;
  beforeAll(async () => {
    // The mannequin's own mesh, read as a static model: its skeleton is the truth the fit is measured against.
    const bytes = readFileSync(new URL('../public/assets/mannequin.gltf', import.meta.url));
    const parsed = await new GLTFLoader().parseDescriptorsFromFiles([new File([bytes], 'mannequin.gltf')], true);
    bake = bakeParts(parsed.meshes, { turn: 0, upright: 'none', units: 'm', floor: false });
    q = meshQuery(bake);
    H = bake.height;
  }, 60_000);

  it('places a click inside the limb, not on its skin', () => {
    // From the front, at the left forearm's middle.
    const forearm = humanoidTemplate(5).find(j => j.name === 'LeftForeArm')!.at.map(v => v * H);
    const hit = pickInside(q, [forearm[0], forearm[1], 5], [0, 0, -1])!;
    expect(hit).not.toBeNull();
    expect(hit.surface[2]).toBeGreaterThan(hit.inside[2]);
    expect(Math.abs(hit.inside[2] - forearm[2])).toBeLessThan(0.03);
    const c = centreAlong(q, [forearm[0], forearm[1], 0.5], [0, 0, 1]);
    expect(Math.abs(c[2] - forearm[2])).toBeLessThan(0.03);
  });

  it('puts the joints within a few centimetres of the mannequin’s own', () => {
    const truth = new Map(humanoidTemplate(5).map(j => [j.name, j.at.map(v => v * H) as Vec3]));
    const markers: Record<MarkerId, Vec3> = {
      chin: LANDMARKS.chin.map(v => v * H) as Vec3, groin: LANDMARKS.groin.map(v => v * H) as Vec3,
      'wrist.L': truth.get('LeftHand')!, 'elbow.L': truth.get('LeftForeArm')!, 'knee.L': truth.get('LeftLeg')!,
      'wrist.R': truth.get('RightHand')!, 'elbow.R': truth.get('RightForeArm')!, 'knee.R': truth.get('RightLeg')!,
    };
    expect(markersComplete(markers)).toBe(true);
    const bones = fitHumanoid(markers, 5, q, bake.min[1]);
    expect(bones).toHaveLength(65);
    const off = (n: string) => vec3.distance(bones.find(b => b.name === `mixamorig:${n}`)!.head as vec3, truth.get(n)! as vec3);
    for (const n of ['Hips', 'Spine1', 'Neck', 'Head', 'LeftUpLeg', 'RightFoot', 'LeftArm', 'RightShoulder'])
      expect(off(n), n).toBeLessThan(0.06);
    for (const n of ['HeadTop_End', 'LeftToeBase', 'LeftHandMiddle2', 'RightHandThumb2']) expect(off(n), n).toBeLessThan(0.08);
    // Every joint inside the model's bounds.
    for (const b of bones) for (let k = 0; k < 3; k++) {
      expect(b.head[k]).toBeGreaterThanOrEqual(bake.min[k] - 0.02);
      expect(b.head[k]).toBeLessThanOrEqual(bake.max[k] + 0.02);
    }
  });

  it('mirrors a marker across the middle', () => {
    const m = mirrorMarker('wrist.L', [0.6, 1.4, 0.02], 0.1)!;
    expect(m.id).toBe('wrist.R');
    m.at.forEach((v, k) => expect(v).toBeCloseTo([-0.4, 1.4, 0.02][k], 9));
    expect(mirrorMarker('chin', [0, 1.5, 0])).toBeNull();
  });
});

describe('editing a skeleton', () => {
  const base = (): CharacterRig => ({ ...newRig(), template: 'custom', state: 'skeleton', bones: normaliseBones([
    { id: 'root', name: 'Root', parent: null, head: [0, 1, 0] },
    { id: 'l1', name: 'Arm.L', parent: 'root', head: [0.2, 1, 0] },
    { id: 'l2', name: 'Hand.L', parent: 'l1', head: [0.4, 1, 0] },
  ]) });

  it('grows a bone from another, and from nothing only the first', () => {
    const { rig, id } = addBone(base(), 'l2', [0.5, 1, 0]);
    expect(rig.bones.find(b => b.id === id)!.parent).toBe('l2');
    expect(addBone(base(), null, [0, 0, 0]).id).toBeNull();
    const empty = addBone({ ...newRig() }, null, [0, 1, 0]);
    expect(empty.rig.state).toBe('skeleton');
    expect(empty.rig.bones).toHaveLength(1);
  });

  it('deletes a bone, hanging its children from its parent; keeps a root that holds up more than one', () => {
    const r = deleteBone(base(), 'l1');
    expect(r.bones.find(b => b.id === 'l2')!.parent).toBe('root');
    const branched = addBone(base(), 'root', [-0.2, 1, 0]).rig;
    expect(deleteBone(branched, 'root')).toBe(branched);
    const chainRoot = deleteBone(base(), 'root');
    expect(chainRoot.bones.find(b => b.id === 'l1')!.parent).toBeNull();
  });

  it('refuses to hang a bone under its own descendant', () => {
    const r = base();
    expect(reparent(r, 'l1', 'l2')).toBe(r);
    const moved = reparent(addBone(r, 'root', [0, 1.5, 0]).rig, 'l2', 'root');
    expect(moved.bones.find(b => b.id === 'l2')!.parent).toBe('root');
  });

  it('keeps names unique, and moves a joint alone or with what hangs from it', () => {
    expect(renameBone(base(), 'l2', 'Arm.L').bones.find(b => b.id === 'l2')!.name).toBe('Arm.L.001');
    const alone = moveJoint(base(), 'l1', [0.25, 1.1, 0]);
    expect(alone.bones.find(b => b.id === 'l2')!.head).toEqual([0.4, 1, 0]);
    const all = moveJoint(base(), 'l1', [0.25, 1.1, 0], true);
    expect(all.bones.find(b => b.id === 'l2')!.head.map(v => Math.round(v * 100) / 100)).toEqual([0.45, 1.1, 0]);
    expect([...descendants(base().bones, 'root')].sort()).toEqual(['l1', 'l2']);
  });

  it('mirrors a chain onto the other side, and moves an existing mirror instead of copying twice', () => {
    const r = mirrorChain(base(), 'l1');
    const arm = r.bones.find(b => b.name === 'Arm.R')!, hand = r.bones.find(b => b.name === 'Hand.R')!;
    expect(arm.head).toEqual([-0.2, 1, 0]);
    expect(arm.parent).toBe('root');
    expect(hand.parent).toBe(arm.id);
    const again = mirrorChain(moveJoint(r, 'l2', [0.5, 1, 0]), 'l1');
    expect(again.bones).toHaveLength(5);
    expect(again.bones.find(b => b.name === 'Hand.R')!.head).toEqual([-0.5, 1, 0]);
  });

  it('marks bound weights stale when the skeleton changes', () => {
    const bound: CharacterRig = { ...base(), state: 'bound', weights: { bakeKey: 'k', bones: ['root', 'l1', 'l2'] } };
    expect(moveJoint(bound, 'l2', [0.5, 1, 0]).stale).toBe(true);
  });
});

describe('the rig’s undo', () => {
  it('takes back and redoes rig edits, a slider’s run as one step', () => {
    const h = new RigHistory();
    const a = newRig(), b = { ...a, turn: 1 }, c = { ...b, turn: 2 };
    h.record(a, 'Turn', 'turn');
    h.record(b, 'Turn', 'turn');
    expect(h.undoStep(c)?.rig).toBe(a);
    expect(h.canUndo).toBe(false);
    expect(h.redoStep(a)?.rig).toBe(c);
  });

  it('keeps weight patches as steps of their own, before for undo and after for redo', () => {
    const h = new RigHistory();
    const patch = { welds: Uint32Array.of(3), before: new Float32Array(8), after: Float32Array.of(1, 0, 0, 0, 1, 0, 0, 0) };
    h.recordWeights('Paint', [patch]);
    const r = newRig();
    expect(h.undoStep(r)?.weights).toEqual([{ patch, side: 'before' }]);
    expect(h.redoStep(r)?.weights).toEqual([{ patch, side: 'after' }]);
  });
});
