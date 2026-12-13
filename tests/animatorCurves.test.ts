import { describe, it, expect } from 'vitest';
import { mat4, quat, vec3 } from 'gl-matrix';
import { Animator } from '../src/animation/animator';
import type { AnimationStateMachine, AnimationState } from '../src/animation/animator';
import type { AnimatedModel, Animation, AnimationCurve, Skin } from '../src/animation/animatedModel';
import type { AnimationField } from '../src/animation/animationField';
import { morphOnlySkin } from '../src/animation/animatedModel';
import { clipDuration, timeScaleClip, trimClip } from '../src/animation/clipEdit';
import { resolveTablePose } from '../src/animation/animationPose';
import { sampleCurve } from '../src/animation/curveNodes';

/**
 * Named curves (Animation.curves, morph weights by name) play through the Animator as 1-D bones: sampled with the
 * clip, cross-faded (a side without the curve counts as 0), mixed in blend spaces, frozen by an interrupted fade,
 * layered (override and additive, bone masks ignored), and they count toward a clip's length.
 */

const SKIN: Skin = {
    joints: [
        { nodeIndex: 0, inverseBindMatrix: mat4.create() },
        { nodeIndex: 1, inverseBindMatrix: mat4.create(), parentIndex: 0 },
    ],
    nodeParents: new Map([[1, 0]]),
    nodeTransforms: new Map([[0, mat4.create()], [1, mat4.create()]]),
    nodeNames: new Map([[0, 'Hips'], [1, 'Spine']]),
};

const curve = (name: string, input: number[], output: number[], interpolation: 'LINEAR' | 'STEP' = 'LINEAR'): AnimationCurve =>
    ({ name, input, output, interpolation });

/** A clip holding the spine still, with `curves`. */
function clip(name: string, curves: AnimationCurve[], seconds = 1): Animation {
    const q = quat.create();
    return {
        name,
        samplers: [{ input: [0, seconds], output: [...q, ...q], interpolation: 'LINEAR' }],
        channels: [{ samplerIndex: 0, targetNodeIndex: 1, targetPath: 'rotation' }],
        curves,
    };
}

const CLIPS = (): Animation[] => [
    clip('Talk', [curve('jawOpen', [0, 1], [0, 1]), curve('smile', [0, 1], [0.5, 0.5])]),
    clip('Idle', []),
    clip('Grin', [curve('smile', [0, 1], [1, 1])]),
    clip('Raise', [curve('smile', [0, 1], [0, 0.4])]),
    { name: 'Blink', samplers: [], channels: [], curves: [curve('blink', [0, 0.1, 0.2], [0, 1, 0])] },
];

function makeAnimator(skin: Skin = SKIN): Animator {
    const node = {
        position: vec3.create(), quaternion: quat.create(), worldQuaternion: quat.create(),
        setPosition() {}, setQuaternion() {}, parent: null, body: null, currentSpeed: 0,
    };
    return new Animator({ skin, animations: CLIPS(), hasSkin: true } as unknown as AnimatedModel, node as any);
}
// A bare clip only updates: without a machine (or mappings), checkTriggers would drop to the bind pose.
const frame = (a: Animator, dt = 1 / 60) => a.update(dt);
const run = (a: Animator, seconds: number, dt = 1 / 60) => { for (let t = 0; t < seconds - 1e-9; t += dt) frame(a, dt); };
/** With a machine: its triggers first, as a scene frame does. */
const runMachine = (a: Animator, seconds: number, dt = 1 / 60) => { for (let t = 0; t < seconds - 1e-9; t += dt) { a.checkTriggers(); a.update(dt); } };

describe('Animator curves: playing a clip', () => {
    it('samples a clip’s curves with its clock, and loops them', () => {
        const a = makeAnimator();
        a.playAnimationByName('Talk', true, false);
        a.seek(0.5);
        expect(a.getCurveValue('jawOpen')).toBeCloseTo(0.5, 5);
        expect(a.getCurveValue('smile')).toBeCloseTo(0.5, 5);
        a.seek(0.25);
        expect(a.curveValues.get('jawOpen')).toBeCloseTo(0.25, 5);
        expect(a.getCurveValue('blink')).toBeUndefined();
    });

    it('plays a clip of curves alone, its length taken from the curves', () => {
        const a = makeAnimator();
        a.playAnimationByName('Blink', true, false);
        expect(a.duration).toBeCloseTo(0.2, 6);
        a.seek(0.1);
        expect(a.getCurveValue('blink')).toBeCloseTo(1, 5);
        expect(clipDuration(CLIPS()[4])).toBeCloseTo(0.2, 6);
    });

    it('works on a stand-in skeleton (a mesh with morphs and no skin)', () => {
        const a = makeAnimator(morphOnlySkin());
        a.playAnimationByName('Talk', true, false);
        a.seek(0.75);
        expect(a.getCurveValue('jawOpen')).toBeCloseTo(0.75, 5);
    });
});

describe('Animator curves: fades and blends', () => {
    it('fades a curve OUT with the clip that has it (the new clip lacks it: 0)', () => {
        const a = makeAnimator();
        a.blendTime = 0.5;
        a.playAnimationByName('Talk', true, false);
        a.seek(0.0);
        expect(a.getCurveValue('smile')).toBeCloseTo(0.5, 5);
        a.playAnimationByName('Idle', true, true);
        run(a, 0.25);
        const mid = a.getCurveValue('smile')!;
        expect(mid).toBeGreaterThan(0.15);
        expect(mid).toBeLessThan(0.35);
        run(a, 0.4);
        expect(a.getCurveValue('smile')).toBeUndefined();
    });

    it('fades a curve IN from 0', () => {
        const a = makeAnimator();
        a.blendTime = 0.5;
        a.playAnimationByName('Idle', true, false);
        frame(a);
        a.playAnimationByName('Grin', true, true);
        frame(a);
        expect(a.getCurveValue('smile')!).toBeLessThan(0.1);
        run(a, 0.25);
        expect(a.getCurveValue('smile')!).toBeGreaterThan(0.4);
        expect(a.getCurveValue('smile')!).toBeLessThan(0.6);
        run(a, 0.4);
        expect(a.getCurveValue('smile')).toBeCloseTo(1, 5);
    });

    it('an interrupted fade freezes the curves with the pose', () => {
        const a = makeAnimator();
        a.blendTime = 0.5;
        a.playAnimationByName('Grin', true, false);
        frame(a);
        a.playAnimationByName('Idle', true, true);
        run(a, 0.25);
        const frozen = a.getCurveValue('smile')!;
        a.playAnimationByName('Talk', true, true);       // interrupts: the outgoing side freezes where it was
        frame(a, 1e-4);
        expect(a.getCurveValue('smile')!).toBeCloseTo(frozen, 1);
        run(a, 0.6);
        expect(a.getCurveValue('smile')).toBeCloseTo(0.5, 5);
    });

    it('mixes a curve across a blend space, a clip without it counting as 0', () => {
        const a = makeAnimator();
        const field: AnimationField = {
            mode: '1d', xAxis: { name: 'X', min: 0, max: 1 }, weightSmoothing: 0,
            samples: [{ clipName: 'Idle', x: 0 }, { clipName: 'Grin', x: 1 }],
        };
        a.playField(field, 0.5);
        a.seek(0.5);
        expect(a.getCurveValue('smile')).toBeCloseTo(0.5, 3);
    });
});

describe('Animator curves: layers', () => {
    const state = (name: string, clipName: string, extra: Partial<AnimationState> = {}): AnimationState =>
        ({ name, clipName, loop: true, speed: 1, ...extra });
    const machine = (over: Partial<AnimationStateMachine>): AnimationStateMachine =>
        ({ parameters: [], states: [state('Talk', 'Talk', { isEntry: true })], transitions: [], events: [], ...over });

    it('an override layer mixes its curves by weight, through a bone mask', () => {
        const a = makeAnimator();
        a.setStateMachine(machine({
            layers: [{ name: 'Face', weight: 0.5, mask: { Spine: 1 }, states: [state('Grin', 'Grin', { isEntry: true })], transitions: [] }],
        }));
        runMachine(a, 0.5);
        expect(a.getCurveValue('smile')).toBeCloseTo(0.75, 3);   // 0.5 base mixed half-way to 1
    });

    it('an additive layer adds what its curve changed since its first frame', () => {
        const a = makeAnimator();
        a.setStateMachine(machine({
            layers: [{ name: 'Face', blend: 'additive', states: [state('Raise', 'Raise', { isEntry: true })], transitions: [] }],
        }));
        runMachine(a, 0.5);
        const v = a.getCurveValue('smile')!;
        expect(v).toBeGreaterThan(0.6);   // 0.5 + ~0.2
        expect(v).toBeLessThan(0.8);
    });

    it('a state holding a face pose holds its controls as curves', () => {
        const a = makeAnimator();
        a.setStateMachine(machine({
            states: [state('Smirk', '', { isEntry: true, pose: { name: 'Smirk', bones: [], controls: { smile: 0.8, jawOpen: 0.2 } } })],
        }));
        runMachine(a, 0.3);
        expect(a.getCurveValue('smile')).toBeCloseTo(0.8, 5);
        expect(a.getCurveValue('jawOpen')).toBeCloseTo(0.2, 5);
    });

    it('a face pose on an additive layer adds its controls, measured from 0 or its base', () => {
        const a = makeAnimator();
        a.setStateMachine(machine({
            layers: [{ name: 'Face', blend: 'additive', states: [state('Pout', '', { isEntry: true, pose: { name: 'Pout', bones: [], controls: { smile: 0.3 } } })], transitions: [] }],
        }));
        runMachine(a, 0.5);
        expect(a.getCurveValue('smile')).toBeCloseTo(0.8, 3);   // the base's 0.5 + 0.3
        const b = makeAnimator();
        b.setStateMachine(machine({
            layers: [{ name: 'Face', blend: 'additive', states: [state('More', '', {
                isEntry: true, pose: { name: 'More', bones: [], controls: { smile: 0.4 }, referenceControls: { smile: 0.3 } },
            })], transitions: [] }],
        }));
        runMachine(b, 0.5);
        expect(b.getCurveValue('smile')).toBeCloseTo(0.6, 3);   // 0.5 + (0.4 - 0.3)
    });
});

describe('face poses in a blend space table', () => {
    it('a variant holds its base\'s controls under its own, measured from its base', () => {
        const table = { aim: { name: 'Aim', bones: [], controls: { smile: 0.3, browDown: 0.2 } } };
        const v = resolveTablePose({ name: 'AimLeft', bones: [], base: 'aim', controls: { smile: 0.6 } }, table);
        expect(v.controls).toEqual({ smile: 0.6, browDown: 0.2 });
        expect(v.referenceControls).toEqual({ smile: 0.3, browDown: 0.2 });
        expect(resolveTablePose({ name: 'Plain', bones: [], controls: { happy: 1 } }, table).controls).toEqual({ happy: 1 });
    });
});

describe('clip edits keep curves', () => {
    it('trim samples the ends and rebases; time-scale stretches', () => {
        const talk = CLIPS()[0];
        const trimmed = trimClip(talk, 0.25, 0.75);
        const jaw = trimmed.curves!.find(c => c.name === 'jawOpen')!;
        expect(jaw.input[0]).toBeCloseTo(0, 6);
        expect(sampleCurve(jaw, 0)).toBeCloseTo(0.25, 5);
        expect(sampleCurve(jaw, 0.5)).toBeCloseTo(0.75, 5);
        const slow = timeScaleClip(talk, 2);
        expect(clipDuration(slow)).toBeCloseTo(2, 6);
        expect(slow.curves![0].input).toEqual([0, 2]);
    });
});
