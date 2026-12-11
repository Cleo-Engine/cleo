// The humanoid skeleton the Rigger fits into a model: the Creator's mannequin's own (Mixamo's layout and names,
// 65 joints with five fingers), its rest pose read from the mannequin's bind and given here as fractions of
// its height, standing on the floor, facing +Z, its left side toward +X. Mixamo's names are the point: every
// clip made for the mannequin, every retarget, the automatic ragdoll and foot IK know them already.
//
// Fewer fingers drop whole finger chains (three keeps the thumb, index and middle); with none, the hand gets an
// end joint of its own so it still has a bone to turn.
//
// The landmarks (chin, groin) are where the markers a user clicks sit on the mannequin, measured from its mesh:
// what the template is scaled between.

import type { FingerCount, Vec3 } from './rigDoc';

export const MIXAMO_PREFIX = 'mixamorig:';

/** [name (no prefix), parent, x, y, z] as fractions of the height. */
type Row = [string, string | null, number, number, number];

const LEFT: Row[] = [
  ['LeftShoulder', 'Spine2', 0.0347, 0.8289, -0.0165],
  ['LeftArm', 'LeftShoulder', 0.1056, 0.8095, -0.0168],
  ['LeftForeArm', 'LeftArm', 0.2495, 0.7989, -0.0254],
  ['LeftHand', 'LeftForeArm', 0.3815, 0.8038, -0.0199],
  ['LeftHandThumb1', 'LeftHand', 0.4017, 0.7939, -0.0027],
  ['LeftHandThumb2', 'LeftHandThumb1', 0.4179, 0.7859, 0.0111],
  ['LeftHandThumb3', 'LeftHandThumb2', 0.4325, 0.7757, 0.0210],
  ['LeftHandThumb4', 'LeftHandThumb3', 0.4461, 0.7675, 0.0270],
  ['LeftHandIndex1', 'LeftHand', 0.4457, 0.7965, 0.0052],
  ['LeftHandIndex2', 'LeftHandIndex1', 0.4639, 0.7942, 0.0088],
  ['LeftHandIndex3', 'LeftHandIndex2', 0.4805, 0.7901, 0.0119],
  ['LeftHandIndex4', 'LeftHandIndex3', 0.4949, 0.7857, 0.0147],
  ['LeftHandMiddle1', 'LeftHand', 0.4505, 0.8001, -0.0079],
  ['LeftHandMiddle2', 'LeftHandMiddle1', 0.4696, 0.7970, -0.0066],
  ['LeftHandMiddle3', 'LeftHandMiddle2', 0.4868, 0.7923, -0.0055],
  ['LeftHandMiddle4', 'LeftHandMiddle3', 0.5026, 0.7889, -0.0044],
  ['LeftHandRing1', 'LeftHand', 0.4525, 0.8012, -0.0207],
  ['LeftHandRing2', 'LeftHandRing1', 0.4672, 0.7966, -0.0206],
  ['LeftHandRing3', 'LeftHandRing2', 0.4816, 0.7931, -0.0203],
  ['LeftHandRing4', 'LeftHandRing3', 0.4939, 0.7902, -0.0201],
  ['LeftHandPinky1', 'LeftHand', 0.4456, 0.8021, -0.0326],
  ['LeftHandPinky2', 'LeftHandPinky1', 0.4606, 0.7983, -0.0333],
  ['LeftHandPinky3', 'LeftHandPinky2', 0.4723, 0.7943, -0.0339],
  ['LeftHandPinky4', 'LeftHandPinky3', 0.4828, 0.7905, -0.0344],
  ['LeftUpLeg', 'Hips', 0.0457, 0.5333, 0.0140],
  ['LeftLeg', 'LeftUpLeg', 0.0668, 0.2929, -0.0013],
  ['LeftFoot', 'LeftLeg', 0.0858, 0.0558, -0.0176],
  ['LeftToeBase', 'LeftFoot', 0.0922, 0.0043, 0.0577],
  ['LeftToe_End', 'LeftToeBase', 0.0956, 0.0040, 0.0927],
];

const CENTRE: Row[] = [
  ['Hips', null, 0, 0.5639, 0.0170],
  ['Spine', 'Hips', 0, 0.6188, 0.0103],
  ['Spine1', 'Spine', 0, 0.6829, 0.0025],
  ['Spine2', 'Spine1', 0, 0.7561, -0.0063],
  ['Neck', 'Spine2', 0, 0.8385, -0.0164],
  ['Head', 'Neck', 0, 0.8765, -0.0052],
  ['HeadTop_End', 'Head', 0, 0.9952, 0.0296],
];

const mirrorName = (n: string) => n.replace(/^Left/, 'Right');
const RIGHT: Row[] = LEFT.map(([n, p, x, y, z]) => [mirrorName(n), p && p.startsWith('Left') ? mirrorName(p) : p, -x, y, z]);

/** Where the markers sit on the mannequin, as fractions of its height (the chin's tip, the crotch). */
export const LANDMARKS = { chin: [0, 0.855, 0.055] as Vec3, groin: [0, 0.4164, 0.01] as Vec3 };

export interface TemplateJoint {
  /** Mixamo's name without the prefix: LeftForeArm. */
  name: string;
  parent: string | null;
  /** Rest position as fractions of the height. */
  at: Vec3;
}

const FINGERS_OF: Record<FingerCount, string[]> = {
  0: [],
  3: ['Thumb', 'Index', 'Middle'],
  5: ['Thumb', 'Index', 'Middle', 'Ring', 'Pinky'],
};

/**
 * The template's joints, parents first: the trunk, then each side's arm (with its fingers) and leg. With no
 * fingers each hand ends in `LeftHand_End` / `RightHand_End`, where the middle finger's tip was.
 */
export function humanoidTemplate(fingers: FingerCount): TemplateJoint[] {
  const keep = FINGERS_OF[fingers];
  const finger = (n: string) => /Hand(Thumb|Index|Middle|Ring|Pinky)\d$/.exec(n)?.[1] ?? null;
  const out: TemplateJoint[] = CENTRE.map(([name, parent, x, y, z]) => ({ name, parent, at: [x, y, z] as Vec3 }));
  for (const side of [LEFT, RIGHT]) {
    for (const [name, parent, x, y, z] of side) {
      const f = finger(name);
      if (f && !keep.includes(f)) continue;
      out.push({ name, parent, at: [x, y, z] });
    }
    if (!fingers) {
      const hand = side.find(r => r[0].endsWith('Hand'))!, tip = side.find(r => r[0].endsWith('HandMiddle4'))!;
      out.push({ name: `${hand[0]}_End`, parent: hand[0], at: [tip[2], tip[3], tip[4]] });
    }
  }
  return out;
}

/** The template joint `name` (no prefix), from the five-finger table. */
export function templateJoint(name: string): TemplateJoint | undefined {
  return humanoidTemplate(5).find(j => j.name === name);
}
