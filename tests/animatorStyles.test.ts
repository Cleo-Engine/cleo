import { describe, it, expect, vi, afterEach } from 'vitest';
import { mat4, quat, vec3 } from 'gl-matrix';
import { Animator } from '../src/animation/animator';
import type { AnimationStateMachine, AnimationStyle } from '../src/animation/animator';
import type { AnimatedModel, Animation } from '../src/animation/animatedModel';
import { parseBvh } from '../src/animation/bvh';
import type { MotionDatabase } from '../src/animation/motion/motionDatabase';
import type { PredictedPath } from '../src/animation/motion/trajectory';
import { Logger } from '../src/core/logger';

// Styles: while a style's conditions hold, the whole graph plays its tags and clips in place of the ones the states
// name (a character injured walks on other captures and stands in another idle), with no states or transitions of its
// own, switching over blended, and back when they stop holding. Synthetic captures (centimetres) on a duck-typed
// model, as in animatorMotion.test.ts.

function takeBvh(seconds: number, speed: number, swing = 30, fps = 60): string {
    const lines = [
        'HIERARCHY', 'ROOT Hips', '{', 'OFFSET 0 0 0', 'CHANNELS 6 Xposition Yposition Zposition Zrotation Xrotation Yrotation',
        'JOINT Chest', '{', 'OFFSET 0 20 0', 'CHANNELS 3 Zrotation Xrotation Yrotation',
        'JOINT Neck', '{', 'OFFSET 0 25 0', 'CHANNELS 3 Zrotation Xrotation Yrotation', 'End Site', '{', 'OFFSET 0 10 0', '}', '}', '}',
    ];
    for (const [side, x] of [['Left', 1], ['Right', -1]] as const) {
        lines.push(`JOINT ${side}Hip`, '{', `OFFSET ${x * 10} 0 0`, 'CHANNELS 3 Zrotation Xrotation Yrotation',
            `JOINT ${side}Knee`, '{', 'OFFSET 0 -45 0', 'CHANNELS 3 Zrotation Xrotation Yrotation',
            `JOINT ${side}Ankle`, '{', 'OFFSET 0 -45 0', 'CHANNELS 3 Zrotation Xrotation Yrotation',
            'End Site', '{', 'OFFSET 0 -5 10', '}', '}', '}', '}');
    }
    lines.push('}');
    const n = Math.round(seconds * fps) + 1;
    lines.push('MOTION', `Frames: ${n}`, `Frame Time: ${1 / fps}`);
    for (let f = 0; f < n; f++) {
        const t = f / fps, s = swing * Math.sin(2 * Math.PI * t);
        lines.push([0, 90, speed * t, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, s, 0, 0, 0, 0, 0, 0, 0, 0, -s, 0, 0, 0, 0, 0, 0, 0].join(' '));
    }
    return lines.join('\n');
}

const take = (name: string, seconds: number, speed: number, swing = 30): Animation => ({ ...parseBvh(takeBvh(seconds, speed, swing), name).animations[0], name });
const walk = parseBvh(takeBvh(6, 150), 'Walk');
const SKIN = walk.skin;
const CLIPS: Animation[] = [
    walk.animations[0], take('Idle', 4, 0, 3), take('Hurt Idle', 2, 0, 8), take('Hurt Walk', 6, 150, 12), take('Limp', 6, 150, 20),
];

const straight = (speed: number) => (times: readonly number[]): PredictedPath =>
    ({ positions: times.flatMap(t => [0, speed * t]), directions: times.flatMap(() => [0, 1]) });

function rig(machine: AnimationStateMachine, speed = 0) {
    const animator = new Animator({ skin: SKIN, animations: CLIPS } as unknown as AnimatedModel);
    const character = { predictMotionPath: straight(speed), parent: null, ownBody: null };
    const node: any = {
        parent: character, ownBody: null, position: vec3.create(), worldTransform: mat4.create(), worldQuaternion: quat.create(),
        worldPosition: vec3.create(), worldForward: vec3.fromValues(0, 0, 1), currentVelocity: vec3.create(), turnRate: 0,
        setWorldPosition(p: vec3) { vec3.copy(this.worldPosition, p); },
        setWorldQuaternion(q: quat) { quat.copy(this.worldQuaternion, q); },
    };
    (animator as unknown as { _node: unknown })._node = node;
    animator.setStateMachine(machine);
    return animator;
}

function run(a: Animator, seconds: number, onFrame?: () => void): void {
    for (let t = 0; t < seconds - 1e-9; t += 1 / 60) { a.checkTriggers(); a.update(1 / 60); onFrame?.(); }
}

const HURT: AnimationStyle = {
    name: 'Hurt', conditions: [{ param: 'hurt', op: 'true' }],
    tags: { walk: ['hurt-walk'] }, clips: { Idle: 'Hurt Idle', Walk: 'Hurt Walk' }, blendTime: 0.2,
};

const machine = (states: AnimationStateMachine['states'], styles: AnimationStyle[] = [HURT]): AnimationStateMachine => ({
    parameters: [{ name: 'hurt', type: 'bool', default: false }, { name: 'tired', type: 'bool', default: false }, { name: 'speed', type: 'float', default: 0 }],
    states, transitions: [], events: [], styles,
});

afterEach(() => vi.restoreAllMocks());

describe('Animator styles', () => {
    it('plays the style\'s clip in a clip state while its conditions hold, blended in and out, at the same point of the cycle', () => {
        const a = rig(machine([{ name: 'Stand', clipName: 'Idle', loop: true, speed: 1, isEntry: true }]));
        run(a, 0.5);
        expect(a.currentAnimation?.name).toBe('Idle');
        expect(a.styleName).toBeNull();
        a.setBool('hurt', true);
        run(a, 1 / 60);
        expect(a.styleName).toBe('Hurt');
        expect(a.currentAnimation?.name).toBe('Hurt Idle');
        // A cross-fade, not a cut, at the point of the cycle it was at (0.5 s of Idle's 4 s: an eighth of Hurt Idle's 2).
        expect((a as any)._isBlending).toBe(true);
        expect((a as any)._activeBlendTime).toBeCloseTo(0.2, 5);
        const time = (a as any)._currentTime as number;
        expect(time).toBeGreaterThan(0.2);
        expect(time).toBeLessThan(0.35);
        expect(a.currentStateName).toBe('Stand');
        a.setBool('hurt', false);
        run(a, 1 / 60);
        expect(a.styleName).toBeNull();
        expect(a.currentAnimation?.name).toBe('Idle');
    });

    it('enters a state in the style playing', () => {
        const m = machine([
            { name: 'Stand', clipName: 'Idle', loop: true, speed: 1, isEntry: true },
            { name: 'Move', clipName: 'Walk', loop: true, speed: 1 },
        ]);
        m.transitions.push({ from: 'Stand', to: 'Move', conditions: [{ param: 'speed', op: 'gt', value: 50 }], blendTime: 0.1 } as any);
        const a = rig(m);
        a.setBool('hurt', true);
        run(a, 0.2);
        a.setFloat('speed', 100);
        run(a, 0.2);
        expect(a.currentStateName).toBe('Move');
        expect(a.currentAnimation?.name).toBe('Hurt Walk');
    });

    it('searches the style\'s tags in a motion state, and its own again after', () => {
        const database: MotionDatabase = { entries: [{ clip: 'Walk', tags: ['walk'] }, { clip: 'Limp', tags: ['hurt-walk'] }] };
        const a = rig(machine([{ name: 'Move', clipName: '', loop: true, speed: 1, isEntry: true, motion: { database, tags: ['walk'] } }]), 150);
        run(a, 0.5);
        expect(a.motionDebug?.clip).toBe('Walk');
        a.setBool('hurt', true);
        // At the next search, inertialized as any switch is.
        const seen: { clip: string; easing: boolean }[] = [];
        run(a, 0.4, () => seen.push({ clip: a.motionDebug!.clip, easing: a.motionDebug!.inertializing }));
        expect(seen[0].clip).toBe('Limp');
        expect(seen[0].easing).toBe(true);
        expect(seen[seen.length - 1].clip).toBe('Limp');
        expect(a.motionDebug?.style).toBe('Hurt');
        a.setBool('hurt', false);
        run(a, 0.4);
        expect(a.motionDebug?.clip).toBe('Walk');
    });

    it('keeps a motion state\'s own tags where the style\'s have no frames, and says so once', () => {
        const warn = vi.spyOn(Logger, 'warn').mockImplementation(() => {});
        const database: MotionDatabase = { entries: [{ clip: 'Walk', tags: ['walk'] }, { clip: 'Limp', tags: ['limp'] }] };
        const a = rig(machine([{ name: 'Move', clipName: '', loop: true, speed: 1, isEntry: true, motion: { database, tags: ['walk'] } }]), 150);
        a.setBool('hurt', true);
        run(a, 0.6);
        expect(a.motionDebug?.clip).toBe('Walk');
        expect(warn.mock.calls.filter(c => String(c[0]).includes('hurt-walk')).length).toBe(1);
    });

    it('plays the first style whose conditions hold', () => {
        const tired: AnimationStyle = { name: 'Tired', conditions: [{ param: 'tired', op: 'true' }], clips: { Idle: 'Limp' } };
        const a = rig(machine([{ name: 'Stand', clipName: 'Idle', loop: true, speed: 1, isEntry: true }], [HURT, tired]));
        a.setBool('tired', true);
        run(a, 0.1);
        expect(a.styleName).toBe('Tired');
        expect(a.currentAnimation?.name).toBe('Limp');
        a.setBool('hurt', true);
        run(a, 0.1);
        expect(a.styleName).toBe('Hurt');
        expect(a.currentAnimation?.name).toBe('Hurt Idle');
    });

    it('swaps a blend space\'s samples, keeping its phase', () => {
        const field = { mode: '1d' as const, xAxis: { name: 'speed', min: 0, max: 100 }, samples: [{ clipName: 'Idle', x: 0 }, { clipName: 'Walk', x: 100 }] };
        const a = rig(machine([{ name: 'Move', clipName: '', loop: true, speed: 1, isEntry: true, field, fieldInputs: { x: 'speed' } } as any]));
        a.setFloat('speed', 100);
        run(a, 0.5);
        const names = () => ((a as any)._fieldEntries as { animation: Animation; weight: number }[]).filter(e => e.weight > 0.5).map(e => e.animation.name);
        expect(names()).toEqual(['Walk']);
        const phase = (a as any)._fieldPhase as number;
        a.setBool('hurt', true);
        run(a, 1 / 60);
        expect(names()).toEqual(['Hurt Walk']);
        expect(Math.abs(((a as any)._fieldPhase as number) - phase)).toBeLessThan(0.05);
        expect((a as any)._isBlending).toBe(true);
    });

    it('swaps the clips of every layer, not the base\'s alone', () => {
        const m = machine([{ name: 'Move', clipName: 'Walk', loop: true, speed: 1, isEntry: true }]);
        m.layers = [{ name: 'Upper', blend: 'override', states: [{ name: 'Rest', clipName: 'Idle', loop: true, speed: 1, isEntry: true }], transitions: [] } as any];
        const a = rig(m);
        run(a, 0.2);
        const layer = () => ((a as any)._overlays[0].animator as Animator).currentAnimation?.name;
        expect(layer()).toBe('Idle');
        a.setBool('hurt', true);
        run(a, 1 / 60);
        expect(a.currentAnimation?.name).toBe('Hurt Walk');
        expect(layer()).toBe('Hurt Idle');
    });

    it('plays a style forced by a script whatever its conditions, and follows them again after', () => {
        const a = rig(machine([{ name: 'Stand', clipName: 'Idle', loop: true, speed: 1, isEntry: true }]));
        a.forceStyle('Hurt');
        run(a, 0.1);
        expect(a.currentAnimation?.name).toBe('Hurt Idle');
        a.forceStyle(undefined);
        run(a, 0.1);
        expect(a.currentAnimation?.name).toBe('Idle');
    });

    it('leaves a clip the character does not have as it is', () => {
        const warn = vi.spyOn(Logger, 'warn').mockImplementation(() => {});
        const a = rig(machine([{ name: 'Stand', clipName: 'Idle', loop: true, speed: 1, isEntry: true }], [{ name: 'Hurt', conditions: [{ param: 'hurt', op: 'true' }], clips: { Idle: 'Missing' } }]));
        a.setBool('hurt', true);
        run(a, 0.2);
        expect(a.currentAnimation?.name).toBe('Idle');
        expect(warn.mock.calls.filter(c => String(c[0]).includes('Missing')).length).toBe(1);
    });
});
