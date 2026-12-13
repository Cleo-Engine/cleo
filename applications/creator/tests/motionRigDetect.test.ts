import { describe, expect, it } from 'vitest';
import { buildRig } from '../src/motion/motionRig';
import { slotsFromPicks } from '../src/motion/humanoidDetect';
import { humanoidSkin, type NamingStyle } from './support/motionRigs';

// Any rigged model: the humanoid is found by its bones' names, and what the names miss by the skeleton's
// shape -- so a rig named `Bone.001`… poses with planted feet and bending knees like a conventionally named one.

const EXPECT: [slot: string, key: string][] = [
  ['hips', 'hips'], ['head', 'head'], ['neck', 'neck'], ['chest', 'chest'],
  ['upLeg.L', 'upLegL'], ['leg.L', 'legL'], ['foot.L', 'footL'], ['upLeg.R', 'upLegR'], ['leg.R', 'legR'], ['foot.R', 'footR'],
  ['upperArm.L', 'armL'], ['foreArm.L', 'foreArmL'], ['hand.L', 'handL'], ['upperArm.R', 'armR'], ['foreArm.R', 'foreArmR'], ['hand.R', 'handR'],
  ['shoulder.L', 'shoulderL'], ['shoulder.R', 'shoulderR'],
];

function slotsOf(style: NamingStyle) {
  const skin = humanoidSkin(style);
  const rig = buildRig(skin);
  return { rig, name: (key: string) => skin.names.get(key)!, at: (slot: string) => { const i = rig.bySlot.get(slot); return i === undefined ? undefined : rig.bones[i].name; } };
}

describe('finding the humanoid in any rig', () => {
  for (const style of ['mixamo', 'vrm', 'unreal', 'anonymous'] as NamingStyle[]) {
    it(`finds the hips, the limbs and their sides in a ${style}-named skeleton`, () => {
      const { rig, name, at } = slotsOf(style);
      for (const [slot, key] of EXPECT) expect([slot, at(slot)]).toEqual([slot, name(key)]);
      expect(rig.missing).toEqual([]);
      expect(rig.bones[rig.hips].name).toBe(name('hips'));
      // Mirror partners, by name or by slot.
      const l = rig.byName.get(name('foreArmL'))!, r = rig.byName.get(name('foreArmR'))!;
      expect(rig.mirror[l]).toBe(r);
      expect(rig.mirror[r]).toBe(l);
      expect(rig.mirrorAxis).toBe(0);
    });
  }

  it('gives a Mixamo rig exactly the slots its names give (nothing a bake reads changes)', () => {
    const { rig } = slotsOf('mixamo');
    for (const b of rig.bones) if (b.slot) expect(b.name).toMatch(/^mixamorig:/);
    expect(rig.bySlot.get('toe.L')).toBe(rig.byName.get('mixamorig:LeftToeBase'));
  });

  it('moves the hips off an Unreal root on the floor onto the pelvis', () => {
    const { rig } = slotsOf('unreal');
    expect(rig.bones[rig.hips].name).toBe('pelvis');
    expect(rig.height).toBeGreaterThan(1.5);
  });

  it('lets the user’s own mapping win', () => {
    const skin = humanoidSkin('anonymous');
    const head = skin.names.get('neck')!;
    const rig = buildRig(skin, { head });
    expect(rig.bones[rig.bySlot.get('head')!].name).toBe(head);
  });

  it('leaves a skeleton that is no biped alone: no slots, every limb missing', () => {
    // A chain: a tail.
    const n = 12;
    const rig = buildRig({
      joints: Array.from({ length: n }, (_, i) => ({ nodeIndex: i })),
      nodeParents: Array.from({ length: n - 1 }, (_, i) => [i + 1, i] as [number, number]),
      nodeTransforms: Array.from({ length: n }, (_, i) => [i, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, i ? 0.2 : 0, 0, 0, 1]] as [number, number[]]),
      nodeNames: Array.from({ length: n }, (_, i) => [i, `seg${i}`] as [number, string]),
    });
    expect(rig.bySlot.size).toBe(0);
    expect(rig.missing.length).toBeGreaterThan(0);
  });

  it('reads the limbs from six clicks (Show me the figure), sides worked out from where the hands and feet are', () => {
    const skin = humanoidSkin('anonymous');
    const rig = buildRig(skin);
    const at = (key: string) => rig.byName.get(skin.names.get(key)!)!;
    // The right hand and the left foot clicked first: the order does not decide the side.
    const slots = slotsFromPicks(rig.bones, rig.restModel.pos, {
      hips: at('hips'), head: at('head'), handA: at('handR'), handB: at('handL'), footA: at('footL'), footB: at('footR'),
    });
    expect(slots['hand.L']).toBe(skin.names.get('handL'));
    expect(slots['foreArm.R']).toBe(skin.names.get('foreArmR'));
    expect(slots['upperArm.L']).toBe(skin.names.get('armL'));
    expect(slots['leg.R']).toBe(skin.names.get('legR'));
    expect(slots['upLeg.L']).toBe(skin.names.get('upLegL'));
    expect(slots.neck).toBe(skin.names.get('neck'));
    // And the rig built with them is whole.
    expect(buildRig(skin, slots).missing).toEqual([]);
  });
});
