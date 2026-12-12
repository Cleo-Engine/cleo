import { describe, it, expect } from 'vitest';
import { mat4, vec3 } from 'gl-matrix';
import { Animator } from '../src/animation/animator';
import type { AnimatedModel, Skin } from '../src/animation/animatedModel';

// Two things a Character Creator head from Sketchfab showed: a skeleton of 102 joints threw "Cannot set
// properties of undefined" the moment anything posed it (the skinning matrices were a fixed 100), and a
// skin bound in centimetres under a 0.01 armature drew a hundred times its size, far away, until something
// posed it, because a new animator's matrices were identities rather than its rest pose.
//
// A duck-typed model (as tests/animatorRest.test.ts): the Animator only reads `skin` and `animations`.

/** A chain of `count` joints under an armature node (index 0), each 1 unit along +x of its parent. */
function chainSkin(count: number, armature: mat4): Skin {
    const nodeTransforms = new Map<number, mat4>([[0, armature]]);
    const nodeParents = new Map<number, number>();
    const joints: Skin['joints'] = [];
    for (let j = 0; j < count; j++) {
        const node = j + 1;
        nodeParents.set(node, j); // joint 0 hangs from the armature, each next joint from the one before
        nodeTransforms.set(node, mat4.fromTranslation(mat4.create(), [j === 0 ? 0 : 1, 0, 0]));
        // Bound where it rests: the inverse of its global rest transform (armature included).
        const global = mat4.multiply(mat4.create(), armature, mat4.fromTranslation(mat4.create(), [j, 0, 0]));
        // `parentIndex` is the parent NODE: the armature for joint 0, else the previous joint's node.
        joints.push({ nodeIndex: node, inverseBindMatrix: mat4.invert(mat4.create(), global)!, parentIndex: j });
    }
    return { joints, nodeParents, nodeTransforms };
}

const animator = (skin: Skin) => new Animator({ skin, animations: [] } as unknown as AnimatedModel);

describe('Animator — skeletons past 100 joints', () => {
    it('poses all 102 joints without throwing', () => {
        const a = animator(chainSkin(102, mat4.create()));
        expect(() => a.showBindPose()).not.toThrow();
        expect(a.getFinalBoneMatrices().length).toBe(102);
        expect(a.getJointModelMatrix(101)).not.toBeNull();
        // Bound where it rests, so every skinning matrix is the identity at rest.
        expect(mat4.equals(a.getFinalBoneMatrices()[101], mat4.create())).toBe(true);
    });

    it('keeps at least 100 matrices for a small skeleton (the palette a draw reads)', () => {
        expect(animator(chainSkin(3, mat4.create())).getFinalBoneMatrices().length).toBe(100);
    });
});

describe('Animator — a new animator draws the rest pose', () => {
    it('skins a centimetre mesh under a 0.01 armature to metres before anything poses it', () => {
        // The armature scales by 0.01 and turns Z-up into Y-up, as an FBX in centimetres carries it.
        const armature = mat4.fromRotationTranslationScale(mat4.create(), [-Math.SQRT1_2, 0, 0, Math.SQRT1_2], [0, 0, 0], [0.01, 0.01, 0.01]);
        const skin = chainSkin(2, armature);
        // Bound in the mesh's own (centimetre, Z-up) space: identity bind matrices, so the rest pose is the
        // armature's transform.
        for (const joint of skin.joints) mat4.identity(joint.inverseBindMatrix);
        const a = animator(skin);
        const head = vec3.transformMat4(vec3.create(), [0, 0, 150], a.getFinalBoneMatrices()[0]); // 150 cm up
        expect(head[1]).toBeCloseTo(1.5, 5); // 1.5 m up, Y-up
        expect(Math.hypot(head[0], head[2])).toBeLessThan(1e-6);
    });

    it('does not fill the joint model matrices, so a joint read before the first update still poses the model', () => {
        const a = animator(chainSkin(2, mat4.create()));
        const m = a.getJointModelMatrix(1)!;
        expect(vec3.distance(mat4.getTranslation(vec3.create(), m), [1, 0, 0])).toBeLessThan(1e-6);
    });
});
