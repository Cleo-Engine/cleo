import { mat4 } from 'gl-matrix';
import type { SkinLike } from '../../src/motion/motionRig';

// Synthetic skins for the Motion Creator's posing tests: one humanoid shape (hips at 1 m, arms out in a
// T-pose, a collarbone, a hand with fingers, feet with toes) spelt in several naming styles, under a
// 0.01-scale armature as the mannequin is. Lengths in centimetres.

type Bone = [key: string, parent: string | null, offset: [number, number, number]];

/** The shape, by neutral keys. */
const SHAPE: Bone[] = [
  ['root', null, [0, 0, 0]],
  ['hips', 'root', [0, 100, 0]],
  ['spine', 'hips', [0, 10, 0]],
  ['chest', 'spine', [0, 20, 0]],
  ['neck', 'chest', [0, 20, 0]],
  ['head', 'neck', [0, 10, 0]],
  ['headTop', 'head', [0, 20, 0]],
  ['shoulderL', 'chest', [5, 15, 0]], ['armL', 'shoulderL', [15, 0, 0]], ['foreArmL', 'armL', [27, 0, 0]], ['handL', 'foreArmL', [25, 0, 0]],
  ['indexL', 'handL', [8, 0, 2]], ['index2L', 'indexL', [4, 0, 0]], ['middleL', 'handL', [8, 0, 0]], ['middle2L', 'middleL', [4, 0, 0]],
  ['shoulderR', 'chest', [-5, 15, 0]], ['armR', 'shoulderR', [-15, 0, 0]], ['foreArmR', 'armR', [-27, 0, 0]], ['handR', 'foreArmR', [-25, 0, 0]],
  ['indexR', 'handR', [-8, 0, 2]], ['index2R', 'indexR', [-4, 0, 0]], ['middleR', 'handR', [-8, 0, 0]], ['middle2R', 'middleR', [-4, 0, 0]],
  ['upLegL', 'hips', [10, -5, 0]], ['legL', 'upLegL', [0, -45, 0]], ['footL', 'legL', [0, -42, 0]], ['toeL', 'footL', [0, -6, 12]], ['toeEndL', 'toeL', [0, 0, 6]],
  ['upLegR', 'hips', [-10, -5, 0]], ['legR', 'upLegR', [0, -45, 0]], ['footR', 'legR', [0, -42, 0]], ['toeR', 'footR', [0, -6, 12]], ['toeEndR', 'toeR', [0, 0, 6]],
];

export type NamingStyle = 'mixamo' | 'vrm' | 'unreal' | 'anonymous';

const MIXAMO: Record<string, string> = {
  root: 'Armature', hips: 'mixamorig:Hips', spine: 'mixamorig:Spine', chest: 'mixamorig:Spine2', neck: 'mixamorig:Neck', head: 'mixamorig:Head',
  headTop: 'mixamorig:HeadTop_End', shoulderL: 'mixamorig:LeftShoulder', armL: 'mixamorig:LeftArm', foreArmL: 'mixamorig:LeftForeArm',
  handL: 'mixamorig:LeftHand', indexL: 'mixamorig:LeftHandIndex1', index2L: 'mixamorig:LeftHandIndex2', middleL: 'mixamorig:LeftHandMiddle1',
  middle2L: 'mixamorig:LeftHandMiddle2', upLegL: 'mixamorig:LeftUpLeg', legL: 'mixamorig:LeftLeg', footL: 'mixamorig:LeftFoot',
  toeL: 'mixamorig:LeftToeBase', toeEndL: 'mixamorig:LeftToe_End',
};
const VRM: Record<string, string> = {
  root: 'Root', hips: 'J_Bip_C_Hips', spine: 'J_Bip_C_Spine', chest: 'J_Bip_C_Chest', neck: 'J_Bip_C_Neck', head: 'J_Bip_C_Head', headTop: 'J_Adj_C_HeadTop',
  shoulderL: 'J_Bip_L_Shoulder', armL: 'J_Bip_L_UpperArm', foreArmL: 'J_Bip_L_LowerArm', handL: 'J_Bip_L_Hand', indexL: 'J_Bip_L_Index1',
  index2L: 'J_Bip_L_Index2', middleL: 'J_Bip_L_Middle1', middle2L: 'J_Bip_L_Middle2', upLegL: 'J_Bip_L_UpperLeg', legL: 'J_Bip_L_LowerLeg',
  footL: 'J_Bip_L_Foot', toeL: 'J_Bip_L_ToeBase', toeEndL: 'J_Adj_L_ToeEnd',
};
const UNREAL: Record<string, string> = {
  root: 'root', hips: 'pelvis', spine: 'spine_01', chest: 'spine_03', neck: 'neck_01', head: 'head', headTop: 'head_end', shoulderL: 'clavicle_l',
  armL: 'upperarm_l', foreArmL: 'lowerarm_l', handL: 'hand_l', indexL: 'index_01_l', index2L: 'index_02_l', middleL: 'middle_01_l',
  middle2L: 'middle_02_l', upLegL: 'thigh_l', legL: 'calf_l', footL: 'foot_l', toeL: 'ball_l', toeEndL: 'ball_end_l',
};

function nameOf(style: NamingStyle, key: string, index: number): string {
  if (style === 'anonymous') return index === 0 ? 'Armature' : `Bone.${String(index).padStart(3, '0')}`;
  const table = style === 'mixamo' ? MIXAMO : style === 'vrm' ? VRM : UNREAL;
  const left = table[key];
  if (left) return left;
  // The right side: the left's name mirrored.
  const l = table[key.replace(/R$/, 'L')];
  if (style === 'mixamo') return l.replace('Left', 'Right');
  if (style === 'vrm') return l.replace('_L_', '_R_');
  return l.replace(/_l$/, '_r');
}

/**
 * The humanoid as a skin. In the Unreal style the `root` (a hips synonym) is a JOINT on the floor above the
 * pelvis, as Unreal's mannequins have it; elsewhere it is the non-joint armature.
 */
export function humanoidSkin(style: NamingStyle = 'mixamo'): SkinLike & { names: Map<string, string> } {
  const index = new Map(SHAPE.map(([k], i) => [k, i]));
  const names = new Map(SHAPE.map(([k], i) => [k, nameOf(style, k, i)]));
  const rootIsJoint = style === 'unreal';
  return {
    joints: SHAPE.map((_, i) => ({ nodeIndex: i })).filter(j => j.nodeIndex > 0 || rootIsJoint),
    nodeParents: SHAPE.flatMap(([, p], i) => (p === null ? [] : [[i, index.get(p)!] as [number, number]])),
    nodeTransforms: SHAPE.map(([, , t], i) => [i, Array.from(i === 0 ? mat4.fromScaling(mat4.create(), [0.01, 0.01, 0.01]) : mat4.fromTranslation(mat4.create(), t))] as [number, number[]]),
    nodeNames: SHAPE.map(([k], i) => [i, names.get(k)!] as [number, string]),
    names,
  };
}
