import { describe, it, expect } from 'vitest';
import { mat4, quat, vec3 } from 'gl-matrix';
import { parseBvh, looksLikeBvh, BvhParseError } from '../src/animation/bvh';
import { buildBoneMapping, humanoidRigOf, retargetAnimation } from '../src/animation/animationRetarget';
import { humanoidSlotsOfSkeleton } from '../src/animation/boneNames';
import type { Animation, Skin } from '../src/animation/animatedModel';

// A BVH holds its skeleton as offsets and its motion as Euler angles in the order each joint lists them. The
// two things that go silently wrong are the angle order (the pose comes out plausible but wrong) and the rest
// (the retarget measures motion against it), so both are asserted on numbers worked out by hand.

const LEG = `HIERARCHY
ROOT Hips
{
  OFFSET 0 0 0
  CHANNELS 6 Xposition Yposition Zposition Zrotation Xrotation Yrotation
  JOINT LeftUpLeg
  {
    OFFSET 10 0 0
    CHANNELS 3 Zrotation Xrotation Yrotation
    JOINT LeftLeg
    {
      OFFSET 0 -45 0
      CHANNELS 3 Xrotation Yrotation Zrotation
      End Site
      {
        OFFSET 0 -45 0
      }
    }
  }
}
MOTION
Frames: 2
Frame Time: 0.0333333
0 90 0 0 0 0 0 0 0 0 0 0
5 91 2 90 0 0 90 90 0 0 30 0
`;

function sampleRotation(clip: Animation, node: number, frame: number): quat {
    const ch = clip.channels.find(c => c.targetNodeIndex === node && c.targetPath === 'rotation')!;
    const o = clip.samplers[ch.samplerIndex].output;
    return quat.fromValues(o[frame * 4], o[frame * 4 + 1], o[frame * 4 + 2], o[frame * 4 + 3]);
}

function sampleTranslation(clip: Animation, node: number, frame: number): vec3 {
    const ch = clip.channels.find(c => c.targetNodeIndex === node && c.targetPath === 'translation')!;
    const o = clip.samplers[ch.samplerIndex].output;
    return vec3.fromValues(o[frame * 3], o[frame * 3 + 1], o[frame * 3 + 2]);
}

function expectVec(actual: ArrayLike<number>, expected: number[], digits = 5) {
    expected.forEach((v, i) => expect(actual[i]).toBeCloseTo(v, digits));
}

describe('parseBvh', () => {
    it('reads the hierarchy in declaration order, with End Sites as leaf nodes that are not joints', () => {
        const { skin, animations } = parseBvh(LEG, 'Walk');
        expect([...skin.nodeNames!.values()]).toEqual(['Hips', 'LeftUpLeg', 'LeftLeg', 'LeftLeg_end']);
        expect(skin.joints.map(j => j.nodeIndex)).toEqual([0, 1, 2]);
        expect(skin.nodeParents!.get(1)).toBe(0);
        expect(skin.nodeParents!.get(3)).toBe(2);
        expect(skin.nodeParents!.has(0)).toBe(false);
        expect(animations).toHaveLength(1);
        expect(animations[0].name).toBe('Walk');
    });

    it('stands a root with a zero offset at the height of its lowest point, and binds every joint at rest', () => {
        const { skin } = parseBvh(LEG);
        expectVec(mat4.getTranslation(vec3.create(), skin.nodeTransforms!.get(0)!), [0, 90, 0]);
        expectVec(mat4.getTranslation(vec3.create(), skin.nodeTransforms!.get(2)!), [0, -45, 0]);
        // The knee's bind sits at hips + thigh offset: (10, 90, 0) in the world; the IBM is its inverse.
        const bind = mat4.invert(mat4.create(), skin.joints[2].inverseBindMatrix)!;
        expectVec(mat4.getTranslation(vec3.create(), bind), [10, 45, 0]);
    });

    it('keys every frame at the frame time, and position channels replace the offset', () => {
        const clip = parseBvh(LEG).animations[0];
        const ch = clip.channels.find(c => c.targetNodeIndex === 0 && c.targetPath === 'translation')!;
        expect(clip.samplers[ch.samplerIndex].input).toEqual([0, 0.0333333]);
        expectVec(sampleTranslation(clip, 0, 0), [0, 90, 0]);
        expectVec(sampleTranslation(clip, 0, 1), [5, 91, 2]);
        // Joints without position channels carry no translation curve.
        expect(clip.channels.some(c => c.targetNodeIndex === 1 && c.targetPath === 'translation')).toBe(false);
    });

    it('composes Euler angles in the order the channels are listed', () => {
        const clip = parseBvh(LEG).animations[0];
        // Hips frame 1: Z 90 alone.
        const hips = sampleRotation(clip, 0, 1);
        const z90 = quat.setAxisAngle(quat.create(), [0, 0, 1], Math.PI / 2);
        expect(Math.abs(quat.dot(hips, z90))).toBeCloseTo(1, 6);
        // LeftUpLeg frame 1: `Zrotation Xrotation Yrotation` = 90, 90, 0, so Rz(90)·Rx(90). Applied to +Z:
        // Rx(90) takes it to -Y, Rz(90) takes -Y to +X. The opposite order would land on -Y instead.
        const thigh = sampleRotation(clip, 1, 1);
        expectVec(vec3.transformQuat(vec3.create(), [0, 0, 1], thigh), [1, 0, 0]);
        // LeftLeg frame 1: `Xrotation Yrotation Zrotation` = 0, 30, 0.
        const knee = sampleRotation(clip, 2, 1);
        const y30 = quat.setAxisAngle(quat.create(), [0, 1, 0], Math.PI / 6);
        expect(Math.abs(quat.dot(knee, y30))).toBeCloseTo(1, 6);
    });

    it('keeps consecutive rotation keys in one hemisphere', () => {
        // 170 then -170 degrees about Y: the shortest step is 20 degrees, which needs the second key negated.
        const text = `HIERARCHY
ROOT Hips
{
  OFFSET 0 1 0
  CHANNELS 3 Zrotation Xrotation Yrotation
}
MOTION
Frames: 2
Frame Time: 0.1
0 0 170
0 0 -170
`;
        const clip = parseBvh(text).animations[0];
        expect(quat.dot(sampleRotation(clip, 0, 0), sampleRotation(clip, 0, 1))).toBeGreaterThan(0);
    });

    it('reads position channels on a non-root joint, names with spaces, and a brace on the name line', () => {
        const text = `HIERARCHY
ROOT Body Root {
  OFFSET 0 2 0
  CHANNELS 3 Xrotation Yrotation Zrotation
  JOINT Arm Bone
  {
    OFFSET 1 0 0
    CHANNELS 6 Xposition Yposition Zposition Xrotation Yrotation Zrotation
  }
}
MOTION
Frames: 1
Frame Time: 0.5
0 0 0 3 4 5 0 0 0
`;
        const { skin, animations } = parseBvh(text);
        expect(skin.nodeNames!.get(0)).toBe('Body Root');
        expect(skin.nodeNames!.get(1)).toBe('Arm Bone');
        expectVec(sampleTranslation(animations[0], 1, 0), [3, 4, 5]);
        // A non-zero root offset is kept as authored.
        expectVec(mat4.getTranslation(vec3.create(), skin.nodeTransforms!.get(0)!), [0, 2, 0]);
    });

    it('keeps only whole frames from motion data that was cut short', () => {
        const cut = LEG.replace('5 91 2 90 0 0 90 90 0 0 30 0', '5 91 2 90 0');
        const clip = parseBvh(cut).animations[0];
        expect(clip.samplers[0].input).toEqual([0]);
    });

    it('says what is wrong with a file it cannot read', () => {
        expect(() => parseBvh('MOTION\nFrames: 1')).toThrow(BvhParseError);
        expect(() => parseBvh(LEG.replace('Xrotation Yrotation Zrotation', 'Xrotation Yrotation Wrotation'))).toThrow(/Unknown channel/);
        expect(() => parseBvh(LEG.replace('Frame Time: 0.0333333', 'Frame Time: 0'))).toThrow(/Frame Time/);
    });

    it('recognises a BVH by its first word', () => {
        expect(looksLikeBvh(LEG)).toBe(true);
        expect(looksLikeBvh('{"asset":{}}')).toBe(false);
    });
});

// ---- a skeleton that names its clavicle "Collar" and its upper arm "Shoulder"

/** One side's arm and leg, plus a spine, as BVH text with a zero frame. */
function armsAndLegs(n: { hips: string; spine: string[]; neck: string; head: string; arm: string[]; leg: string[]; side: [string, string] }): string {
    const lines: string[] = ['HIERARCHY', `ROOT ${n.hips}`, '{', 'OFFSET 0 0 0', 'CHANNELS 6 Xposition Yposition Zposition Zrotation Xrotation Yrotation'];
    let channels = 6;
    let open = 1;
    const joint = (name: string, offset: string) => { lines.push(`JOINT ${name}`, '{', `OFFSET ${offset}`, 'CHANNELS 3 Zrotation Xrotation Yrotation'); channels += 3; open++; };
    const close = (k: number) => { for (let i = 0; i < k; i++) { lines.push('}'); open--; } };
    for (const s of n.spine) joint(s, '0 10 0');
    for (const [side, x] of [[n.side[0], 1], [n.side[1], -1]] as const) {
        n.arm.forEach((a, i) => joint(side + a, `${x * (i === 0 ? 3 : 12)} 0 0`));
        close(n.arm.length);
    }
    joint(n.neck, '0 10 0');
    joint(n.head, '0 8 0');
    close(2);
    close(n.spine.length);
    for (const [side, x] of [[n.side[0], 1], [n.side[1], -1]] as const) {
        n.leg.forEach((l, i) => joint(side + l, i === 0 ? `${x * 9} 0 0` : '0 -40 0'));
        close(n.leg.length);
    }
    close(open);
    lines.push('MOTION', 'Frames: 1', 'Frame Time: 0.1', new Array(channels).fill(0).join(' '));
    return lines.join('\n');
}

const SOURCE = armsAndLegs({
    hips: 'Hips', spine: ['Chest', 'Chest2', 'Chest3'], neck: 'Neck', head: 'Head',
    arm: ['Collar', 'Shoulder', 'Elbow', 'Wrist'], leg: ['Hip', 'Knee', 'Ankle', 'Toe'], side: ['Left', 'Right'],
});
const TARGET = armsAndLegs({
    hips: 'pelvis', spine: ['spine_01', 'spine_02'], neck: 'neck_01', head: 'head',
    arm: ['clavicle', 'upperarm', 'lowerarm', 'hand'], leg: ['thigh', 'calf', 'foot', 'ball'], side: ['L_', 'R_'],
});

function nodeNamed(skin: Skin, name: string): number {
    for (const [n, nm] of skin.nodeNames!) if (nm === name) return n;
    throw new Error(`no ${name}`);
}

// Every bone written along +X, the rotations doing all the work: its zero pose lies flat. Frame 0 stands it up
// facing +X (its left hip at -Z): the root turns +X to up, each hip turns its leg round to point down.
const LYING = `HIERARCHY
ROOT Hips
{
  OFFSET 0 0 0
  CHANNELS 6 Xposition Yposition Zposition Zrotation Yrotation Xrotation
  JOINT LeftUpLeg
  {
    OFFSET 0 0 -10
    CHANNELS 3 Zrotation Yrotation Xrotation
    JOINT LeftLeg
    {
      OFFSET 45 0 0
      CHANNELS 3 Zrotation Yrotation Xrotation
      End Site
      {
        OFFSET 45 0 0
      }
    }
  }
  JOINT RightUpLeg
  {
    OFFSET 0 0 10
    CHANNELS 3 Zrotation Yrotation Xrotation
    JOINT RightLeg
    {
      OFFSET 45 0 0
      CHANNELS 3 Zrotation Yrotation Xrotation
      End Site
      {
        OFFSET 45 0 0
      }
    }
  }
  JOINT Spine
  {
    OFFSET 10 0 0
    CHANNELS 3 Zrotation Yrotation Xrotation
    JOINT Head
    {
      OFFSET 50 0 0
      CHANNELS 3 Zrotation Yrotation Xrotation
      End Site
      {
        OFFSET 20 0 0
      }
    }
  }
}
MOTION
Frames: 2
Frame Time: 0.0333333
3 90 4 90 0 0 180 0 0 0 0 0 180 0 0 0 0 0 0 0 0 0 0 0
3 90 4 90 0 0 180 0 0 0 0 0 180 0 0 0 0 0 0 0 0 0 0 0
`;

describe('a skeleton written lying flat', () => {
    const restWorld = (skin: Skin, node: number): vec3 => {
        const chain: number[] = [];
        for (let n: number | undefined = node; n !== undefined; n = skin.nodeParents!.get(n)) chain.unshift(n);
        const m = mat4.create();
        for (const n of chain) mat4.multiply(m, m, skin.nodeTransforms!.get(n) as mat4);
        return mat4.getTranslation(vec3.create(), m);
    };
    const nodeOf = (skin: Skin, name: string) => [...skin.nodeNames!].find(([, n]) => n === name)![0];

    it('rests on its first frame, standing at its height, facing +Z', () => {
        const { skin } = parseBvh(LYING);
        const at = (name: string) => restWorld(skin, nodeOf(skin, name));
        const hips = at('Hips'), head = at('Head'), left = at('LeftLeg'), right = at('RightLeg');
        expect(hips[1]).toBeCloseTo(90, 4);
        expect([hips[0], hips[2]]).toEqual([expect.closeTo(0, 4), expect.closeTo(0, 4)]);
        expect(head[1]).toBeGreaterThan(hips[1] + 50);
        expect(left[1]).toBeLessThan(hips[1] - 40);
        // Turned to face +Z: the left hip on +X.
        expect(at('LeftUpLeg')[0]).toBeCloseTo(10, 4);
        expect(at('RightUpLeg')[0]).toBeCloseTo(-10, 4);
        expect(right[1]).toBeCloseTo(left[1], 4);
        // Each joint's bind is its rest.
        const j = skin.joints.find(j => j.nodeIndex === nodeOf(skin, 'Head'))!;
        const bind = mat4.invert(mat4.create(), j.inverseBindMatrix as mat4)!;
        expect(Array.from(mat4.getTranslation(vec3.create(), bind)).map(v => +v.toFixed(4))).toEqual(Array.from(head).map(v => +v.toFixed(4)));
    });

    it('leaves a standing skeleton resting on its zero pose', () => {
        const { skin } = parseBvh(LEG);
        expect(Array.from(mat4.getRotation(quat.create(), skin.nodeTransforms!.get(0) as mat4))).toEqual([0, 0, 0, 1]);
    });
});

describe('a skeleton with collar and shoulder bones', () => {
    it('reads the child of a collar named "shoulder" as the upper arm', () => {
        const slots = humanoidSlotsOfSkeleton(['Hips', 'LeftCollar', 'LeftShoulder', 'LeftElbow'], [-1, 0, 1, 2]);
        expect(slots).toEqual(['hips', 'shoulder.L', 'upperArm.L', 'foreArm.L']);
        // A skeleton whose shoulder IS its clavicle (its parent is the spine) is untouched.
        expect(humanoidSlotsOfSkeleton(['Spine', 'LeftShoulder', 'LeftArm'], [-1, 0, 1])).toEqual(['spine', 'shoulder.L', 'upperArm.L']);
    });

    it('reads the lower of two hips on one chain as the hips, and a root above it as nothing', () => {
        expect(humanoidSlotsOfSkeleton(['root', 'pelvis', 'spine_01'], [-1, 0, 1])).toEqual([null, 'hips', 'spine']);
        // A lone `root` is still the hips of a skeleton that calls its hips that.
        expect(humanoidSlotsOfSkeleton(['root', 'spine'], [-1, 0])).toEqual(['hips', 'spine']);
    });

    it('drives the pelvis, not a root bone above it, with the hips', () => {
        const rooted = TARGET.replace('ROOT pelvis\n{\nOFFSET 0 0 0\nCHANNELS 6 Xposition Yposition Zposition Zrotation Xrotation Yrotation',
            'ROOT root\n{\nOFFSET 0 0 0\nCHANNELS 3 Zrotation Xrotation Yrotation\nJOINT pelvis\n{\nOFFSET 0 0 0\nCHANNELS 6 Xposition Yposition Zposition Zrotation Xrotation Yrotation')
            .replace(/\n}\nMOTION/, '\n}\n}\nMOTION')
            .replace(/(Frame Time: 0\.1\n)(.*)$/, (_, head, zeros) => head + '0 0 0 ' + zeros);
        const src = parseBvh(SOURCE);
        const tgt = parseBvh(rooted);
        expect(tgt.skin.nodeNames!.get(0)).toBe('root');
        const mapping = buildBoneMapping(src.animations, src.skin, tgt.skin);
        const hips = mapping.entries.find(e => e.sourceName === 'Hips')!;
        expect(tgt.skin.nodeNames!.get(hips.targetNode!)).toBe('pelvis');
        expect(tgt.skin.nodeNames!.get(mapping.entries.find(e => e.sourceName === 'Chest')!.targetNode!)).toBe('spine_01');
    });

    it('maps every limb bone onto its counterpart on another skeleton', () => {
        const src = parseBvh(SOURCE);
        const tgt = parseBvh(TARGET);
        const mapping = buildBoneMapping(src.animations, src.skin, tgt.skin);
        const to = (name: string) => {
            const e = mapping.entries.find(x => x.sourceName === name)!;
            return e.targetNode === null ? null : tgt.skin.nodeNames!.get(e.targetNode);
        };
        expect(to('LeftCollar')).toBe('L_clavicle');
        expect(to('LeftShoulder')).toBe('L_upperarm');
        expect(to('LeftElbow')).toBe('L_lowerarm');
        expect(to('LeftWrist')).toBe('L_hand');
        expect(to('RightShoulder')).toBe('R_upperarm');
        expect(to('LeftHip')).toBe('L_thigh');
        expect(to('RightKnee')).toBe('R_calf');
        expect(to('LeftAnkle')).toBe('L_foot');
        expect(to('LeftToe')).toBe('L_ball');
        expect(to('Hips')).toBe('pelvis');
        // A three-bone chest lands on a two-bone spine, in order.
        expect(['spine_01', 'spine_02']).toContain(to('Chest'));
        expect(to('Chest3')).toBe('spine_02');
        expect(mapping.entries.every(e => e.targetNode !== null)).toBe(true);
    });

    it('finds the upper arm in the skeleton\'s humanoid rig', () => {
        const { skin } = parseBvh(SOURCE);
        expect(humanoidRigOf(skin).get('upperArm.R')).toBe(nodeNamed(skin, 'RightShoulder'));
        expect(humanoidRigOf(skin).get('upLeg.L')).toBe(nodeNamed(skin, 'LeftHip'));
    });

    it('retargets a raised arm onto the other skeleton\'s upper arm, not its clavicle', () => {
        // Raise the source's left upper arm 90 degrees about Z in its one frame.
        const text = SOURCE;
        const src = parseBvh(text);
        const shoulder = nodeNamed(src.skin, 'LeftShoulder');
        const clip = src.animations[0];
        const ch = clip.channels.find(c => c.targetNodeIndex === shoulder && c.targetPath === 'rotation')!;
        const q = quat.setAxisAngle(quat.create(), [0, 0, 1], Math.PI / 2);
        clip.samplers[ch.samplerIndex].output.splice(0, 4, q[0], q[1], q[2], q[3]);
        const tgt = parseBvh(TARGET);
        const mapping = buildBoneMapping([clip], src.skin, tgt.skin);
        const out = retargetAnimation(clip, src.skin, tgt.skin, mapping);
        const upper = nodeNamed(tgt.skin, 'L_upperarm');
        const clav = nodeNamed(tgt.skin, 'L_clavicle');
        const rot = (node: number) => {
            const c = out.channels.find(x => x.targetNodeIndex === node && x.targetPath === 'rotation');
            if (!c) return quat.create();
            const o = out.samplers[c.samplerIndex].output;
            return quat.fromValues(o[0], o[1], o[2], o[3]);
        };
        expect(Math.abs(quat.dot(rot(upper), q))).toBeCloseTo(1, 5);
        expect(Math.abs(rot(clav)[3])).toBeCloseTo(1, 5);
    });
});
