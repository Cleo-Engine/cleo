import { describe, it, expect } from 'vitest';
import { mat4, quat, vec3 } from 'gl-matrix';
import { Animator } from '../src/animation/animator';
import type { AnimatedModel, Animation, Skin } from '../src/animation/animatedModel';
import { correctiveWeight, parseCorrectives, turnAbout } from '../src/animation/correctives';

/**
 * Corrective shapes: a skeleton drives a morph from how far a bone has turned about one of its own axes (the twist
 * of the turn about it, so other turns do not count), 0 at `from` degrees and 1 at `to`.
 */

const q = (axis: [number, number, number], deg: number) => quat.setAxisAngle(quat.create(), axis, deg * Math.PI / 180);

describe('correctives: the math', () => {
    it('measures a turn about one axis, whatever the bone’s rest', () => {
        const rest = q([0, 1, 0], 30);
        const bent = quat.multiply(quat.create(), rest, q([1, 0, 0], 60));
        expect(turnAbout(rest, bent, 'x')).toBeCloseTo(60, 3);
        expect(turnAbout(rest, bent, 'y')).toBeCloseTo(0, 3);
        expect(turnAbout(rest, quat.multiply(quat.create(), rest, q([1, 0, 0], -45)), 'x')).toBeCloseTo(-45, 3);
        // A swing about another axis adds nothing to the twist measured.
        const swungAndBent = quat.multiply(quat.create(), rest, quat.multiply(quat.create(), q([0, 0, 1], 40), q([1, 0, 0], 60)));
        expect(Math.abs(turnAbout(rest, swungAndBent, 'x') - 60)).toBeLessThan(20);
    });

    it('maps the turn onto 0..1, either way round', () => {
        expect(correctiveWeight({ from: 0, to: 90 }, 45)).toBeCloseTo(0.5);
        expect(correctiveWeight({ from: 0, to: 90 }, 120)).toBe(1);
        expect(correctiveWeight({ from: 0, to: -90 }, -30)).toBeCloseTo(1 / 3);
        expect(correctiveWeight({ from: 0, to: -90 }, 10)).toBe(0);
    });

    it('keeps only whole correctives', () => {
        expect(parseCorrectives([
            { morph: 'elbowBend', bone: 'Forearm', axis: 'x', from: 0, to: 120 },
            { morph: '', bone: 'Forearm', axis: 'x', from: 0, to: 1 },
            { morph: 'a', bone: 'b', axis: 'w', from: 0, to: 1 },
            { morph: 'a', bone: 'b', axis: 'y', from: 5, to: 5 },
        ])).toEqual([{ morph: 'elbowBend', bone: 'Forearm', axis: 'x', from: 0, to: 120 }]);
    });
});

describe('correctives: the animator', () => {
    const SKIN = (): Skin => ({
        joints: [{ nodeIndex: 0, inverseBindMatrix: mat4.create() }, { nodeIndex: 1, inverseBindMatrix: mat4.create(), parentIndex: 0 }],
        nodeParents: new Map([[1, 0]]),
        nodeTransforms: new Map([[0, mat4.create()], [1, mat4.fromTranslation(mat4.create(), [0, 1, 0])]]),
        nodeNames: new Map([[0, 'Upperarm'], [1, 'Forearm']]),
        correctives: [{ morph: 'elbowBend', bone: 'Forearm', axis: 'x', from: 0, to: 120 }],
    });
    /** The forearm bent `deg` about X, held. */
    const bend = (deg: number): Animation => {
        const r = q([1, 0, 0], deg);
        return { name: 'Bend', samplers: [{ input: [0, 1], output: [...r, ...r], interpolation: 'LINEAR' }], channels: [{ samplerIndex: 0, targetNodeIndex: 1, targetPath: 'rotation' }] };
    };
    const animator = (clip: Animation) => {
        const node = { position: vec3.create(), quaternion: quat.create(), worldQuaternion: quat.create(), setPosition() {}, setQuaternion() {}, parent: null, body: null, currentSpeed: 0 };
        return new Animator({ skin: SKIN(), animations: [clip], hasSkin: true } as unknown as AnimatedModel, node as any);
    };

    it('weighs each morph from its bone’s turn in the pose', () => {
        const a = animator(bend(60));
        a.playAnimationByName('Bend', true, false);
        a.update(1 / 60);
        expect(a.correctiveValues.get('elbowBend')).toBeCloseTo(0.5, 3);
        expect(a.correctiveAngles[0]).toBeCloseTo(60, 2);
    });

    it('gives nothing at rest', () => {
        const a = animator(bend(0));
        a.playAnimationByName('Bend', true, false);
        a.update(1 / 60);
        expect(a.correctiveValues.has('elbowBend')).toBe(false);
    });
});
