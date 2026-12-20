import { describe, it, expect } from 'vitest';
import { mat4, quat, vec3 } from 'gl-matrix';
import { Animator } from '../src/animation/animator';
import type { AnimationStateMachine } from '../src/animation/animator';
import type { AnimatedModel, Animation } from '../src/animation/animatedModel';
import { parseBvh } from '../src/animation/bvh';
import { mergeMotionDatabases, type MotionDatabase } from '../src/animation/motion/motionDatabase';
import type { PredictedPath } from '../src/animation/motion/trajectory';
import { motionTableFor, motionTablesKept } from '../src/animation/motion/motionPlayer';
import { bakeMotionTable } from '../src/animation/motion/motionBake';

// A motion-matching state inside the Animator: it plays the frame that fits the path the character asks for,
// keeps the mesh on the character (the clips' own travel taken off), eases each switch, keeps to its tags, fades
// out from what it shows, and in 'animation' drive moves the character by its frames' travel. The skeleton and
// clips are synthetic captures (units: centimetres), and the Animator gets a duck-typed model, as in
// animatorField.test.ts, plus a stand-in node whose parent says where the character means to go.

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

const walk = parseBvh(takeBvh(6, 150), 'Walk');
const idle = parseBvh(takeBvh(6, 0, 3), 'Idle');
const SKIN = walk.skin;
/**
 * A climb: walking on at 150 a second, the body (and so the feet) rising 50 between 1 and 1.5 s, then on top.
 * `drift`: sideways too until the hands meet the edge at 1 s, a second, still facing ahead (+Z). `facing`: degrees
 * the hips are turned off the way it goes, all along (a climb done side on).
 */
function climbBvh(drift = 0, facing = 0): string {
    const lines = takeBvh(3, 150).split('\n');
    const at = lines.findIndex(l => l.startsWith('Frame Time'));
    for (let f = at + 1; f < lines.length; f++) {
        const t = (f - at - 1) / 60;
        const u = Math.max(0, Math.min(1, (t - 1) / 0.5));
        const v = lines[f].split(' ');
        v[0] = String(drift * Math.min(1, t));
        v[1] = String(90 + 50 * u * u * (3 - 2 * u));
        v[5] = String(facing);
        lines[f] = v.join(' ');
    }
    return lines.join('\n');
}
const climb = { ...parseBvh(climbBvh(), 'Climb').animations[0], name: 'Climb' };
/** A vault: walking on at 150 a second, the body up 40 by 1.25 s and down by 1.5, landing on a floor 10 higher. */
function vaultBvh(): string {
    const lines = takeBvh(3, 150).split('\n');
    const at = lines.findIndex(l => l.startsWith('Frame Time'));
    for (let f = at + 1; f < lines.length; f++) {
        const t = (f - at - 1) / 60;
        const up = t < 1 ? 0 : t < 1.25 ? 40 * (t - 1) / 0.25 : t < 1.5 ? 40 - 30 * (t - 1.25) / 0.25 : 10;
        const v = lines[f].split(' ');
        v[1] = String(90 + up);
        lines[f] = v.join(' ');
    }
    return lines.join('\n');
}
const vault = { ...parseBvh(vaultBvh(), 'Vault').animations[0], name: 'Vault' };
/** A vault run up to at `speed` a second (the same body path over the wall as {@link vaultBvh}'s, the floor level). */
function vaultAtBvh(speed: number): string {
    const lines = takeBvh(3, speed).split('\n');
    const at = lines.findIndex(l => l.startsWith('Frame Time'));
    for (let f = at + 1; f < lines.length; f++) {
        const t = (f - at - 1) / 60;
        const up = t < 1 ? 0 : t < 1.25 ? 40 * (t - 1) / 0.25 : t < 1.5 ? 40 - 40 * (t - 1.25) / 0.25 : 0;
        const v = lines[f].split(' ');
        v[1] = String(90 + up);
        lines[f] = v.join(' ');
    }
    return lines.join('\n');
}
const vaultWalked = { ...parseBvh(vaultAtBvh(120), 'Vault Walked').animations[0], name: 'Vault Walked' };
const vaultRun = { ...parseBvh(vaultAtBvh(420), 'Vault Run').animations[0], name: 'Vault Run' };
/**
 * A jump: going on at `speed` a second, the body (feet and all) up 40 and down again between 1 and 1.5 s; `stops`:
 * brought to a stop over the 0.3 s after it lands.
 */
function jumpBvh(speed: number, stops = false): string {
    const lines = takeBvh(3, speed).split('\n');
    const at = lines.findIndex(l => l.startsWith('Frame Time'));
    for (let f = at + 1; f < lines.length; f++) {
        const t = (f - at - 1) / 60;
        const u = (t - 1) / 0.5;
        const v = lines[f].split(' ');
        v[1] = String(90 + (u > 0 && u < 1 ? 160 * u * (1 - u) : 0));
        const after = Math.min(0.3, Math.max(0, t - 1.5));
        if (stops && t > 1.5) v[2] = String(speed * 1.5 + speed * (after - after * after / 0.6));
        lines[f] = v.join(' ');
    }
    return lines.join('\n');
}
const jumpRun = { ...parseBvh(jumpBvh(150), 'Jump Run').animations[0], name: 'Jump Run' };
const jumpStand = { ...parseBvh(jumpBvh(0), 'Jump Stand').animations[0], name: 'Jump Stand' };
const jumpStop = { ...parseBvh(jumpBvh(150, true), 'Jump Stop').animations[0], name: 'Jump Stop' };
const climbAslant = { ...parseBvh(climbBvh(100), 'Climb Aslant').animations[0], name: 'Climb Aslant' };
const climbSideOn = { ...parseBvh(climbBvh(0, 60), 'Climb Side On').animations[0], name: 'Climb Side On' };

const planted: Animation = { ...walk.animations[0], name: 'Walk Planted', footLocks: { 'foot.L': [[0, 6]] } };
const CLIPS: Animation[] = [walk.animations[0], idle.animations[0], planted, climb, climbAslant, climbSideOn, vault, vaultWalked, vaultRun, jumpRun, jumpStand, jumpStop, { name: 'Wave', samplers: [{ input: [0, 1], output: [0, 0, 0, 1, 0, 0, 0, 1], interpolation: 'LINEAR' }], channels: [{ samplerIndex: 0, targetNodeIndex: 1, targetPath: 'rotation' }] }];
const HIPS = 0;

const DB: MotionDatabase = { entries: [{ clip: 'Walk', tags: ['walk'] }, { clip: 'Idle', tags: ['idle'] }] };

/** Where the stand-in character means to go: `speed` model units a second, straight ahead. */
function straight(speed: number): (times: readonly number[]) => PredictedPath {
    return times => ({ positions: times.flatMap(t => [0, speed * t]), directions: times.flatMap(() => [0, 1]) });
}

interface Rig { animator: Animator; character: { predictMotionPath: (t: readonly number[]) => PredictedPath }; node: any }

function rig(machine: AnimationStateMachine, speed = 0): Rig {
    const animator = new Animator({ skin: SKIN, animations: CLIPS } as unknown as AnimatedModel);
    const character = { predictMotionPath: straight(speed), parent: null, ownBody: null };
    const node: any = {
        parent: character, ownBody: null, position: vec3.create(),
        worldTransform: mat4.create(), worldQuaternion: quat.create(), worldPosition: vec3.create(),
        worldForward: vec3.fromValues(0, 0, 1), currentVelocity: vec3.create(), turnRate: 0,
        setWorldPosition(p: vec3) { vec3.copy(this.worldPosition, p); },
        setWorldQuaternion(q: quat) { quat.copy(this.worldQuaternion, q); },
    };
    (animator as unknown as { _node: unknown })._node = node;
    animator.setStateMachine(machine);
    return { animator, character, node };
}

function run(a: Animator, seconds: number, onFrame?: () => void): void {
    for (let t = 0; t < seconds - 1e-9; t += 1 / 60) { a.checkTriggers(); a.update(1 / 60); onFrame?.(); }
}

const motionMachine = (motion: NonNullable<AnimationStateMachine['states'][number]['motion']>, extra: Partial<AnimationStateMachine> = {}): AnimationStateMachine => ({
    parameters: [{ name: 'wave', type: 'bool', default: false }],
    states: [
        { name: 'Move', clipName: '', loop: true, speed: 1, isEntry: true, motion },
        { name: 'Wave', clipName: 'Wave', loop: true, speed: 1 },
    ],
    transitions: [
        { from: 'Move', to: 'Wave', conditions: [{ param: 'wave', op: 'true' }], blendTime: 0.2 } as any,
    ],
    ...extra,
});

const hipsWorld = (a: Animator) => mat4.getTranslation(vec3.create(), a.getJointModelMatrix(HIPS));

describe('Animator — motion matching', () => {
    it('plays the frames that fit the path: walking for a path ahead, standing for none', () => {
        const ahead = rig(motionMachine({ database: DB }), 150);
        run(ahead.animator, 1);
        expect(ahead.animator.motionDebug?.clip).toBe('Walk');
        const still = rig(motionMachine({ database: DB }), 0);
        run(still.animator, 1);
        expect(still.animator.motionDebug?.clip).toBe('Idle');
    });

    it('keeps the mesh on the character: the walk\'s travel is taken off the hips', () => {
        const { animator } = rig(motionMachine({ database: DB }), 150);
        let farthest = 0;
        run(animator, 3, () => { const h = hipsWorld(animator); farthest = Math.max(farthest, Math.hypot(h[0], h[2])); });
        expect(farthest).toBeLessThan(5);
        expect(hipsWorld(animator)[1]).toBeCloseTo(90, 0);
    });

    it('eases a switch instead of jumping to the new pose', () => {
        // These takes have no setting-off of their own, so a standing pose only leaves for a walk when the path counts
        // for more than the pose's own motion: weight the path up, as a database short on starts would.
        const r = rig(motionMachine({ database: { ...DB, trajectory: { position: 3 } } }), 0);
        run(r.animator, 1);
        expect(r.animator.motionDebug?.clip).toBe('Idle');
        // Ask for a walk: the next search switches, and the knee moves no more in that frame than a stride does.
        r.character.predictMotionPath = straight(150);
        const knee = [...SKIN.joints.keys()].find(i => SKIN.nodeNames!.get(SKIN.joints[i].nodeIndex) === 'LeftKnee')!;
        let before = mat4.getTranslation(vec3.create(), r.animator.getJointModelMatrix(knee));
        let worst = 0, switched = false;
        run(r.animator, 1, () => {
            const now = mat4.getTranslation(vec3.create(), r.animator.getJointModelMatrix(knee));
            worst = Math.max(worst, vec3.distance(now, before));
            before = now;
            if (r.animator.motionDebug?.inertializing) switched = true;
        });
        expect(r.animator.motionDebug?.clip).toBe('Walk');
        expect(switched).toBe(true);
        // A knee on a 45-unit thigh swinging 30 degrees once a second moves at most ~2.5 units a frame.
        expect(worst).toBeLessThan(4);
    });

    it('keeps to the tags its state asks for', () => {
        const { animator } = rig(motionMachine({ database: DB, tags: ['idle'] }), 150);
        run(animator, 2, () => expect(animator.motionDebug?.clip).toBe('Idle'));
    });

    it('fades out of what it shows, on the character, when it leaves', () => {
        const r = rig(motionMachine({ database: DB }), 150);
        run(r.animator, 2);
        r.animator.setBool('wave', true);
        r.animator.checkTriggers();
        r.animator.update(1 / 60);
        // The first frames of the fade show the matched pose where it was: on the character, not at the clip's own place.
        const h = hipsWorld(r.animator);
        expect(Math.hypot(h[0], h[2])).toBeLessThan(5);
        expect(r.animator.motionDebug).toBeNull();
    });

    it('moves the character by its frames\' own travel in animation drive', () => {
        const r = rig(motionMachine({ database: DB, drive: 'animation' }), 150);
        run(r.animator, 1);
        const p = r.node.worldPosition as vec3;
        // A second of walking at 150 units/s, give or take the start and the smoothing.
        expect(p[2]).toBeGreaterThan(100);
        expect(p[2]).toBeLessThan(200);
        expect(Math.abs(p[0])).toBeLessThan(5);
        // ...while the mesh stays on it.
        expect(Math.hypot(hipsWorld(r.animator)[0], hipsWorld(r.animator)[2])).toBeLessThan(5);
    });

    it('starts once its character has the clips, when a scene was parsed before they were added', () => {
        const model = { skin: SKIN, animations: [] as Animation[], clipsVersion: 0 };
        const animator = new Animator(model as unknown as AnimatedModel);
        (animator as unknown as { _node: unknown })._node = rig(motionMachine({ database: DB })).node;
        animator.setStateMachine(motionMachine({ database: DB }));
        run(animator, 0.1);
        expect(animator.motionDebug).toBeNull();
        model.animations.push(...CLIPS);
        model.clipsVersion++;
        run(animator, 0.1);
        expect(animator.motionDebug?.clip).toBe('Idle');
    });

    it('lets the mesh follow the frames\' own travel in blend drive, within its reach of the character', () => {
        const pinned = rig(motionMachine({ database: DB }), 150);
        run(pinned.animator, 0.5);
        expect(Math.abs(hipsWorld(pinned.animator)[2])).toBeLessThan(5);
        // The character stands still: the mesh walks on, as far as its reach.
        const left = rig(motionMachine({ database: DB, drive: 'blend', adjustDistance: 30, adjustHalfLife: 100 }), 150);
        run(left.animator, 0.5);
        expect(hipsWorld(left.animator)[2]).toBeGreaterThan(20);
        expect(Math.hypot(hipsWorld(left.animator)[0], hipsWorld(left.animator)[2])).toBeLessThan(30.5);
        // The character keeps up: the mesh stays on it.
        const kept = rig(motionMachine({ database: DB, drive: 'blend', adjustDistance: 30, adjustHalfLife: 100 }), 150);
        run(kept.animator, 0.5, () => { kept.node.worldPosition[2] += 150 / 60; });
        expect(Math.abs(hipsWorld(kept.animator)[2])).toBeLessThan(6);
        // A teleport takes the mesh with it at once: no reach left behind to slide back over.
        const moved = rig(motionMachine({ database: DB, drive: 'blend', adjustDistance: 30, adjustHalfLife: 100 }), 150);
        run(moved.animator, 0.5);
        expect(hipsWorld(moved.animator)[2]).toBeGreaterThan(20);
        moved.node.worldPosition[0] += 500;
        run(moved.animator, 1 / 60);
        expect(Math.hypot(hipsWorld(moved.animator)[0], hipsWorld(moved.animator)[2])).toBeLessThan(6);
    });

    it('tells a debugger where the character wants to go and where its frames would take it', () => {
        const { animator } = rig(motionMachine({ database: DB }), 150);
        run(animator, 0.2);
        const tr = animator.motionTrajectories()!;
        expect(tr.wanted!.positions.slice(-2)).toEqual([expect.closeTo(0, 3), expect.closeTo(150, 3)]);
        const end = tr.animation.positions.slice(-2);
        expect(Math.abs(end[0])).toBeLessThan(2);
        expect(end[1]).toBeGreaterThan(100);
        expect(tr.animation.directions.slice(-2)).toEqual([expect.closeTo(0, 3), expect.closeTo(1, 3)]);
        expect(rig(motionMachine({ database: { entries: [{ clip: 'Missing' }] } }), 150).animator.motionTrajectories()).toBeNull();
    });

    it('plants feet by the foot-lock windows of the frames it plays', () => {
        const { animator } = rig(motionMachine({ database: { entries: [{ clip: 'Walk Planted' }] } }), 150);
        run(animator, 0.3);
        expect(animator.motionDebug?.clip).toBe('Walk Planted');
        const nodeOf = (name: string) => [...SKIN.nodeNames!].find(([, n]) => n === name)![0];
        const shares = (n: number) => (animator as unknown as { _footLockShares(n: number): { total: number; withData: number; inside: number } })._footLockShares(n);
        expect(shares(nodeOf('LeftAnkle'))).toEqual({ total: 1, withData: 1, inside: 1 });
        // The right foot has no windows in this clip: the animator decides for it, as for any clip without.
        expect(shares(nodeOf('RightAnkle')).withData).toBe(0);
    });

    it('climbs the obstacle it is given: picked by height, warped to its edge, the floor lifting the character', () => {
        const machine: AnimationStateMachine = {
            parameters: [{ name: 'climb', type: 'trigger', default: false }, { name: 'climbed', type: 'trigger', default: false }],
            states: [
                { name: 'Move', clipName: '', loop: true, speed: 1, isEntry: true, motion: { database: { entries: [{ clip: 'Walk', tags: ['walk'] }, { clip: 'Climb', tags: ['climb'], traverse: { contact: 1, height: 50 } }] }, tags: ['walk'] } },
                { name: 'Climb', clipName: '', loop: false, speed: 1, motion: { database: { entries: [{ clip: 'Walk', tags: ['walk'] }, { clip: 'Climb', tags: ['climb'], traverse: { contact: 1, height: 50 } }] }, tags: ['climb'], drive: 'traverse', doneTrigger: 'climbed' } },
            ],
            transitions: [
                { from: 'Move', to: 'Climb', conditions: [{ param: 'climb', op: 'trigger' }], blendTime: 0.1 } as any,
                { from: 'Climb', to: 'Move', conditions: [{ param: 'climbed', op: 'trigger' }], blendTime: 0.1 } as any,
            ],
        };
        const { animator, node, character } = rig(machine, 150);
        (character as any).animationHold = false;
        (character as any).traverseHold = false;
        run(animator, 0.3);
        // The edge 60 ahead along +Z, 60 high: a little higher than captured (50).
        animator.setMotionTarget({ distance: 60, height: 60, yaw: 0 });
        animator.setTrigger('climb');
        const holds: boolean[] = [];
        let heighest = 0;
        run(animator, 2.5, () => { holds.push((character as any).traverseHold); heighest = Math.max(heighest, node.worldPosition[1]); });
        expect(holds.some(Boolean)).toBe(true);
        // On top: lifted by the obstacle's height, not the capture's.
        expect(heighest).toBeGreaterThan(55);
        expect(heighest).toBeLessThan(65);
        // Through, and back to walking.
        expect(animator.currentStateName).toBe('Move');
        expect((character as any).traverseHold).toBe(false);
        // Walking on from up there eases from the pose shown, standing on the character: not from the capture's
        // hips, 50 higher on the floor it climbed.
        let hipsHighest = 0;
        run(animator, 0.5, () => { hipsHighest = Math.max(hipsHighest, hipsWorld(animator)[1]); });
        expect(hipsHighest).toBeLessThan(100);
    });

    it('comes at the edge as fast as the character came: its run-up plays faster at first, then at its own pace', () => {
        const database: MotionDatabase = { entries: [{ clip: 'Walk', tags: ['walk'] }, { clip: 'Climb', tags: ['climb'], traverse: { contact: 1, height: 50 } }] };
        const machine: AnimationStateMachine = {
            parameters: [{ name: 'climb', type: 'trigger', default: false }, { name: 'climbed', type: 'trigger', default: false }],
            states: [
                { name: 'Move', clipName: '', loop: true, speed: 1, isEntry: true, motion: { database, tags: ['walk'] } },
                { name: 'Climb', clipName: '', loop: false, speed: 1, motion: { database, tags: ['climb'], drive: 'traverse', doneTrigger: 'climbed' } },
            ],
            transitions: [
                { from: 'Move', to: 'Climb', conditions: [{ param: 'climb', op: 'trigger' }], blendTime: 0.1 } as any,
                { from: 'Climb', to: 'Move', conditions: [{ param: 'climbed', op: 'trigger' }], blendTime: 0.1 } as any,
            ],
        };
        /** Coming in at `speed` (the capture runs up at 150): the frames from the start to the contact, and the clock's steps. */
        const climb = (speed: number) => {
            const { animator, node } = rig(machine, 150);
            node.currentVelocity = vec3.fromValues(0, 0, speed);
            run(animator, 0.3);
            animator.setMotionTarget({ distance: 60, height: 50, yaw: 0 });
            animator.setTrigger('climb');
            const times: number[] = [];
            run(animator, 2, () => times.push(animator.motionDebug?.time ?? 0));
            const at = times.findIndex(t => t >= 1);
            return { frames: at, steps: times.slice(1, at + 1).map((t, k) => (t - times[k]) * 60) };
        };
        const own = climb(150), fast = climb(300);
        // At its own pace, coming in as fast as it ran up.
        expect(Math.max(...own.steps)).toBeLessThan(1.01);
        // Faster at first, no faster than 1.4 times, back to its own pace by the contact: there sooner.
        expect(fast.steps[1]).toBeGreaterThan(1.2);
        expect(Math.max(...fast.steps)).toBeLessThan(1.41);
        expect(fast.steps[fast.steps.length - 1]).toBeLessThan(1.05);
        expect(fast.frames).toBeLessThan(own.frames);
    });

    it('goes over the way it is sent however its frames came at it or faced, and on past it as far as asked', () => {
        const climbing = (clip: string): AnimationStateMachine => {
            const database: MotionDatabase = { entries: [{ clip: 'Walk', tags: ['walk'] }, { clip, tags: ['climb'], traverse: { contact: 1, height: 50 } }] };
            return {
                parameters: [{ name: 'climb', type: 'trigger', default: false }, { name: 'climbed', type: 'trigger', default: false }],
                states: [
                    { name: 'Move', clipName: '', loop: true, speed: 1, isEntry: true, motion: { database, tags: ['walk'] } },
                    { name: 'Climb', clipName: '', loop: false, speed: 1, motion: { database, tags: ['climb'], drive: 'traverse', doneTrigger: 'climbed' } },
                ],
                transitions: [
                    { from: 'Move', to: 'Climb', conditions: [{ param: 'climb', op: 'trigger' }], blendTime: 0.1 } as any,
                    { from: 'Climb', to: 'Move', conditions: [{ param: 'climbed', op: 'trigger' }], blendTime: 0.1 } as any,
                ],
            };
        };
        const yawOf = (q: quat) => 2 * Math.atan2(q[1], q[3]) * 180 / Math.PI;
        const climbOnce = (clip: string, after?: number, facing = 0) => {
            const { animator, node, character } = rig(climbing(clip), 150);
            (character as any).animationHold = false;
            (character as any).traverseHold = false;
            node.worldForward = vec3.fromValues(Math.sin(facing * Math.PI / 180), 0, Math.cos(facing * Math.PI / 180));
            run(animator, 0.3);
            animator.setMotionTarget({ distance: 60, height: 50, yaw: 0, ...(after !== undefined ? { after } : {}) });
            animator.setTrigger('climb');
            const yaws: number[] = [], path: vec3[] = [];
            run(animator, 2.5, () => {
                if (!(character as any).traverseHold) return;
                yaws.push(yawOf(node.worldQuaternion as quat));
                path.push(vec3.clone(node.worldPosition));
            });
            // Sideways past the contact (60 on): how far off the way it was sent.
            const half = path.filter(p => p[2] >= 65);
            return { yaws, last: path[path.length - 1], drift: Math.abs(half[half.length - 1][0] - half[0][0]), on: half[half.length - 1][2] - half[0][2] };
        };
        // Its frames come at the edge aslant (sideways 100 a second while 150 ahead): it goes over straight on, its
        // face as captured.
        const aslant = climbOnce('Climb Aslant');
        expect(aslant.drift).toBeLessThan(0.05 * aslant.on);
        expect(Math.max(...aslant.yaws.map(Math.abs))).toBeLessThan(6);
        // Done side on (the hips 60 degrees off its way): it still goes the way it is sent, side on as captured.
        const sideOn = climbOnce('Climb Side On');
        expect(sideOn.on).toBeGreaterThan(50);
        expect(sideOn.drift).toBeLessThan(0.05 * sideOn.on);
        expect(sideOn.yaws[sideOn.yaws.length - 1]).toBeCloseTo(60, -1);
        // Facing 50 degrees off as it starts: it turns to the frames' facing over a few frames, never at once.
        const turning = climbOnce('Climb', undefined, 50);
        expect(Math.abs(turning.yaws[0] - 50)).toBeLessThan(10);
        for (let k = 1; k < turning.yaws.length; k++) expect(Math.abs(turning.yaws[k] - turning.yaws[k - 1])).toBeLessThan(8);
        expect(Math.abs(turning.yaws[turning.yaws.length - 1])).toBeLessThan(3);
        // Captured, it walks on 300 past the contact; asked for 200, it stops about there.
        const asCaptured = climbOnce('Climb').last[2], asked = climbOnce('Climb', 200).last[2];
        expect(asCaptured - asked).toBeGreaterThan(80);
        expect(asked).toBeGreaterThan(240);
        expect(asked).toBeLessThan(280);
    });

    it('faces the way over on its Character, not on the Collider it stands in, which does not turn', () => {
        const database: MotionDatabase = { entries: [{ clip: 'Walk', tags: ['walk'] }, { clip: 'Climb', tags: ['climb'], traverse: { contact: 1, height: 50 } }] };
        const machine: AnimationStateMachine = {
            parameters: [{ name: 'climb', type: 'trigger', default: false }, { name: 'climbed', type: 'trigger', default: false }],
            states: [
                { name: 'Move', clipName: '', loop: true, speed: 1, isEntry: true, motion: { database, tags: ['walk'] } },
                { name: 'Climb', clipName: '', loop: false, speed: 1, motion: { database, tags: ['climb'], drive: 'traverse', doneTrigger: 'climbed' } },
            ],
            transitions: [
                { from: 'Move', to: 'Climb', conditions: [{ param: 'climb', op: 'trigger' }], blendTime: 0.1 } as any,
                { from: 'Climb', to: 'Move', conditions: [{ param: 'climbed', op: 'trigger' }], blendTime: 0.1 } as any,
            ],
        };
        const yawQ = (deg: number) => quat.setAxisAngle(quat.create(), [0, 1, 0], deg * Math.PI / 180);
        const yawOf = (q: quat) => 2 * Math.atan2(q[1], q[3]) * 180 / Math.PI;
        // A Collider that never turns, a Character in it facing 40 degrees round (as it does, by itself), the model in that.
        const collider: any = {
            parent: null, ownBody: {}, worldPosition: vec3.create(), worldQuaternion: quat.create(), worldForward: vec3.fromValues(0, 0, 1),
            currentVelocity: vec3.fromValues(0, 0, 0), turnRate: 0,
            setWorldPosition(p: vec3) { vec3.copy(this.worldPosition, p); },
            setWorldQuaternion(q: quat) { quat.copy(this.worldQuaternion, q); },
        };
        const character: any = {
            nodeType: 'character', parent: collider, ownBody: null, predictMotionPath: straight(150), animationHold: false, traverseHold: false,
            worldQuaternion: yawQ(40),
            get worldForward() { return vec3.transformQuat(vec3.create(), [0, 0, 1], this.worldQuaternion); },
            setWorldQuaternion(q: quat) { quat.copy(this.worldQuaternion, q); },
        };
        const animator = new Animator({ skin: SKIN, animations: CLIPS } as unknown as AnimatedModel);
        const node: any = {
            parent: character, ownBody: null, position: vec3.create(), worldTransform: mat4.create(), worldQuaternion: quat.create(),
            worldPosition: vec3.create(), worldForward: vec3.fromValues(0, 0, 1), currentVelocity: vec3.create(), turnRate: 0,
            setWorldPosition(p: vec3) { vec3.copy(this.worldPosition, p); },
            setWorldQuaternion(q: quat) { quat.copy(this.worldQuaternion, q); },
        };
        (animator as unknown as { _node: unknown })._node = node;
        animator.setStateMachine(machine);
        run(animator, 0.3);
        // Over the wall the way it runs: 40 degrees round, where it faces.
        animator.setMotionTarget({ distance: 60, height: 50, yaw: 40 });
        animator.setTrigger('climb');
        const yaws: number[] = [];
        run(animator, 2.5, () => { if (character.traverseHold) yaws.push(yawOf(character.worldQuaternion)); });
        expect(yaws.length).toBeGreaterThan(30);
        // It faces 40 round all the way over (the capture comes at it straight on), and the Collider never turned.
        for (const y of yaws) expect(Math.abs(y - 40)).toBeLessThan(6);
        expect(Math.abs(yawOf(collider.worldQuaternion))).toBeLessThan(1e-3);
    });

    it('picks the capture that crossed its obstacle at the slant asked for', () => {
        const database: MotionDatabase = { entries: [
            { clip: 'Walk', tags: ['walk'] },
            { clip: 'Climb', tags: ['climb'], traverse: { contact: 1, height: 50 } },
            { clip: 'Climb Side On', tags: ['climb'], traverse: { contact: 1, height: 50 } },
        ] };
        const machine: AnimationStateMachine = {
            parameters: [{ name: 'climb', type: 'trigger', default: false }],
            states: [
                { name: 'Move', clipName: '', loop: true, speed: 1, isEntry: true, motion: { database, tags: ['walk'] } },
                { name: 'Climb', clipName: '', loop: false, speed: 1, motion: { database, tags: ['climb'], drive: 'traverse' } },
            ],
            transitions: [{ from: 'Move', to: 'Climb', conditions: [{ param: 'climb', op: 'trigger' }], blendTime: 0.1 } as any],
        };
        const picked = (slant: number) => {
            const { animator, character } = rig(machine, 150);
            (character as any).animationHold = false;
            (character as any).traverseHold = false;
            run(animator, 0.3);
            animator.setMotionTarget({ distance: 60, height: 50, yaw: 0, slant });
            animator.setTrigger('climb');
            run(animator, 0.2);
            return animator.motionDebug?.clip;
        };
        // A wall met square: the capture whose hips met its own square on its way across.
        expect(picked(0)).toBe('Climb');
        // Its face-on way 60 degrees left of the way it goes: the one done side on, hips 60 degrees off its way.
        expect(picked(60)).toBe('Climb Side On');
    });

    describe('vaults picked by the way over', () => {
        const database: MotionDatabase = { entries: [
            { clip: 'Walk', tags: ['walk'] },
            { clip: 'Vault Walked', tags: ['vault'], traverse: { contact: 1, height: 40, depth: 30 } },
            { clip: 'Vault Run', tags: ['vault'], traverse: { contact: 1, height: 40, depth: 30 } },
        ] };
        const machine: AnimationStateMachine = {
            parameters: [{ name: 'vault', type: 'trigger', default: false }, { name: 'vaulted', type: 'trigger', default: false }],
            states: [
                { name: 'Move', clipName: '', loop: true, speed: 1, isEntry: true, motion: { database, tags: ['walk'] } },
                { name: 'Vault', clipName: '', loop: false, speed: 1, motion: { database, tags: ['vault'], drive: 'traverse', doneTrigger: 'vaulted' } },
            ],
            transitions: [
                { from: 'Move', to: 'Vault', conditions: [{ param: 'vault', op: 'trigger' }], blendTime: 0.1 } as any,
                { from: 'Vault', to: 'Move', conditions: [{ param: 'vaulted', op: 'trigger' }], blendTime: 0.1 } as any,
            ],
        };
        const vaulting = (speed: number) => {
            const r = rig(machine, speed);
            (r.character as any).animationHold = false;
            (r.character as any).traverseHold = false;
            r.node.currentVelocity = vec3.fromValues(0, 0, speed);
            run(r.animator, 0.3);
            return r;
        };

        it('takes the capture that came at its wall as fast as the character comes', () => {
            for (const [speed, clip] of [[120, 'Vault Walked'], [420, 'Vault Run']] as const) {
                const { animator } = vaulting(speed);
                animator.setMotionTarget({ distance: speed * 0.6, height: 40, yaw: 0 });
                animator.setTrigger('vault');
                run(animator, 0.1);
                expect(animator.motionDebug?.clip, `at ${speed}`).toBe(clip);
            }
        });

        it('lets go once past the far edge of a wall with a drop behind it, at the speed its frames went', () => {
            const { animator, node, character } = vaulting(420);
            const z0 = node.worldPosition[2];
            animator.setMotionTarget({ distance: 250, height: 40, yaw: 0, depth: 30, land: -150 });
            animator.setTrigger('vault');
            let released = -1, held = 0;
            run(animator, 1.6, () => {
                const c = character as any;
                if (c.traverseHold) held++;
                else if (held && released < 0) released = node.worldPosition[2] - z0;
            });
            const c = character as any;
            // Held over the wall, let go before the capture's own landing, past the far edge (250 to the near one, 30
            // deep), give or take the frame it lets go in (about 7 at this speed).
            expect(held).toBeGreaterThan(10);
            expect(released).toBeGreaterThan(250 + 30 - 8);
            expect(released).toBeLessThan(250 + 30 + 40);
            expect(c.traverseExitVelocity?.[2]).toBeGreaterThan(200);
            expect(animator.currentStateName).toBe('Move');
        });

        it('lands a small drop where the ground is, without letting go', () => {
            const { animator, node, character } = vaulting(420);
            animator.setMotionTarget({ distance: 250, height: 40, yaw: 0, depth: 30, land: -0.2 });
            animator.setTrigger('vault');
            let last = 0, held = 0;
            run(animator, 2.5, () => { if ((character as any).traverseHold) { held++; last = node.worldPosition[1]; } });
            expect(held).toBeGreaterThan(30);
            expect(last).toBeCloseTo(-0.2, 1);
        });

        it('leaves a traverse state at once when it has nothing to go over, rather than sticking in it', () => {
            const { animator } = vaulting(150);
            animator.setTrigger('vault');
            run(animator, 0.1);
            expect(animator.currentStateName).toBe('Move');
        });
    });

    it('matches a database attribute against the parameter its state names: a slope picks the uphill capture', () => {
        // Two copies of the walk, one carrying a slope of 12: only the attribute tells them apart.
        const database: MotionDatabase = {
            attributes: [{ name: 'slope', scale: 10 }],
            entries: [{ clip: 'Walk', tags: ['walk'] }, { clip: 'Walk', tags: ['walk'], values: { slope: 12 } }],
        };
        const machine: AnimationStateMachine = {
            parameters: [{ name: 'Slope', type: 'float', default: 0 }],
            states: [{ name: 'Move', clipName: '', loop: true, speed: 1, isEntry: true, motion: { database, attributes: { slope: 'Slope' } } }],
            transitions: [],
        };
        const rangeOf = (slope: number) => {
            const { animator } = rig(machine, 150);
            animator.setFloat('Slope', slope);
            run(animator, 0.6);
            // Ranges are laid out entry by entry: the sloped copy's come after the level one's.
            const r = animator.motionDebug!.range;
            return r;
        };
        const level = rangeOf(0), uphill = rangeOf(10);
        expect(uphill).toBeGreaterThan(level);
    });

    it('lands a vault on the floor it left, whatever floor the performer landed on', () => {
        const database: MotionDatabase = { entries: [{ clip: 'Walk', tags: ['walk'] }, { clip: 'Vault', tags: ['vault'], traverse: { contact: 1, height: 40, depth: 30 } }] };
        const machine: AnimationStateMachine = {
            parameters: [{ name: 'vault', type: 'trigger', default: false }, { name: 'vaulted', type: 'trigger', default: false }],
            states: [
                { name: 'Move', clipName: '', loop: true, speed: 1, isEntry: true, motion: { database, tags: ['walk'] } },
                { name: 'Vault', clipName: '', loop: false, speed: 1, motion: { database, tags: ['vault'], drive: 'traverse', doneTrigger: 'vaulted' } },
            ],
            transitions: [
                { from: 'Move', to: 'Vault', conditions: [{ param: 'vault', op: 'trigger' }], blendTime: 0.1 } as any,
                { from: 'Vault', to: 'Move', conditions: [{ param: 'vaulted', op: 'trigger' }], blendTime: 0.1 } as any,
            ],
        };
        const { animator, node, character } = rig(machine, 150);
        (character as any).animationHold = false;
        (character as any).traverseHold = false;
        run(animator, 0.3);
        animator.setMotionTarget({ distance: 60, height: 40, yaw: 0 });
        animator.setTrigger('vault');
        let held = 0, last = 0;
        run(animator, 2.5, () => {
            if (!(character as any).traverseHold) return;
            held++;
            last = node.worldPosition[1];
        });
        // Over, and down on the floor it left, not on the step the performer landed on.
        expect(held).toBeGreaterThan(30);
        expect(Math.abs(last)).toBeLessThan(2);
    });

    describe('in the air', () => {
        const database: MotionDatabase = { entries: [
            { clip: 'Walk', tags: ['walk'] }, { clip: 'Idle', tags: ['walk'] },
            // First of the two that run up to it alike: one that stops after landing.
            { clip: 'Jump Stop', tags: ['jump'], ranges: [[0.6, 2.2]], jump: { takeoff: 1, land: 1.5 } },
            { clip: 'Jump Run', tags: ['jump'], ranges: [[0.6, 2.2]], jump: { takeoff: 1, land: 1.5 } },
            { clip: 'Jump Stand', tags: ['jump'], ranges: [[0.6, 2.2]], jump: { takeoff: 1, land: 1.5 } },
        ] };
        const machine: AnimationStateMachine = {
            parameters: [{ name: 'air', type: 'bool', default: false }, { name: 'landed', type: 'trigger', default: false }],
            states: [
                { name: 'Move', clipName: '', loop: true, speed: 1, isEntry: true, motion: { database, tags: ['walk'] } },
                { name: 'Air', clipName: '', loop: false, speed: 1, motion: { database, tags: ['jump'], drive: 'air', doneTrigger: 'landed' } },
            ],
            transitions: [
                { from: 'Move', to: 'Air', conditions: [{ param: 'air', op: 'true' }], blendTime: 0.1 } as any,
                { from: 'Air', to: 'Move', conditions: [{ param: 'landed', op: 'trigger' }], blendTime: 0.1 } as any,
            ],
        };
        /**
         * The character in metres (the capture in centimetres): going on at `speed`, it jumps up at `up` m/s, or walks
         * off a ledge `drop` high; the stand-in falls by 9.81 and lands on the floor.
         */
        /**
         * `grace`: frames after take-off its ground check still reads the ground (as a physics ground check does a
         * moment). `windup`: seconds it winds up for the jump first (the Character's jumpWindup), on the ground.
         */
        const leap = (speed: number, up: number, drop = 0, opts: { grace?: number; windup?: number } = {}) => {
            const { animator, node, character } = rig(machine, speed);
            node.worldTransform = mat4.fromScaling(mat4.create(), [0.01, 0.01, 0.01]);
            const ch = character as any;
            // A Character's velocity is a fresh typed vector each read, as here.
            ch.isGrounded = true; ch.velocity = new Float32Array([0, 0, speed]); ch.jumpSpeed = up; ch.takeOffIn = 0;
            run(animator, 0.4);
            node.worldPosition[1] = drop;
            let grace = opts.grace ?? 0, inAir = false, offAt = -1;
            const takeOff = () => { ch.velocity = new Float32Array([0, up, speed]); ch.isGrounded = grace > 0; inAir = true; };
            if (opts.windup) ch.takeOffIn = opts.windup;
            else takeOff();
            animator.setBool('air', true);
            const seen: { clip?: string; time: number; grounded: boolean; hips: number }[] = [];
            const started: number[] = [];
            run(animator, 2.5, () => {
                if (ch.takeOffIn > 0) {
                    if (started.length === 0) started.push(ch.takeOffIn);
                    ch.takeOffIn = Math.max(0, ch.takeOffIn - 1 / 60);
                    if (ch.takeOffIn <= 1e-9) { ch.takeOffIn = 0; takeOff(); offAt = seen.length; }
                } else if (inAir) {
                    if (grace > 0 && --grace === 0) ch.isGrounded = false;
                    ch.velocity[1] -= 9.81 / 60;
                    node.worldPosition[1] += ch.velocity[1] / 60;
                    if (node.worldPosition[1] <= 0 && ch.velocity[1] < 0) {
                        node.worldPosition[1] = 0; ch.velocity[1] = 0; ch.isGrounded = true; inAir = false; animator.setBool('air', false);
                    }
                }
                seen.push({ clip: animator.motionDebug?.clip, time: animator.motionDebug?.time ?? 0, grounded: ch.isGrounded && !inAir, hips: hipsWorld(animator)[1] });
            });
            const down = seen.findIndex((s, k) => k > offAt && s.grounded);
            return { seen, down, animator, offAt, windupLeft: started[0] ?? 0 };
        };

        it('picks a running jump on the run, one that runs on after landing, and a standing one standing still', () => {
            expect(leap(1.5, 3).seen[5].clip).toBe('Jump Run');
            expect(leap(0, 3).seen[5].clip).toBe('Jump Stand');
            expect(leap(1.5, 3, 0, { windup: 0.3 }).seen[5].clip).toBe('Jump Run');
            expect(leap(0, 3, 0, { windup: 0.3 }).seen[5].clip).toBe('Jump Stand');
        });

        it('lands only as it comes down, not while its ground check still reads the ground just after take-off', () => {
            const { seen, down } = leap(1.5, 3, 0, { grace: 6 });
            expect(down).toBeGreaterThan(30);
            // Going up it plays its flight, not its landing.
            expect(seen[10].time).toBeLessThan(1.3);
            expect(seen[down - 1].time).toBeGreaterThan(1.38);
            expect(seen[down - 1].time).toBeLessThan(1.52);
        });

        it('winds up on the ground first, from that long before its take-off, and leaves the ground with its capture', () => {
            const { seen, offAt, windupLeft, down } = leap(1.5, 3, 0, { windup: 0.3 });
            expect(offAt).toBeGreaterThan(4);
            // The wind-up kept, or cut to fit the pose: never under 0.1 s, never longer than the Character had.
            expect(windupLeft).toBeGreaterThanOrEqual(0.1 - 1e-6);
            expect(windupLeft).toBeLessThanOrEqual(0.3 + 1e-6);
            expect(seen[0].time).toBeCloseTo(1 - windupLeft, 1);
            // Up to its take-off at its own pace, never past it on the ground, and at it as the Character leaves.
            expect(Math.max(...seen.slice(0, offAt).map(s => s.time))).toBeLessThanOrEqual(1 + 1e-6);
            expect(Math.abs(seen[offAt].time - 1)).toBeLessThan(0.04);
            // Then its flight, landing with the Character.
            expect(down).toBeGreaterThan(offAt + 30);
            expect(seen[down - 1].time).toBeGreaterThan(1.38);
            expect(seen[down - 1].time).toBeLessThan(1.52);
        });

        it('paces its flight to land as the character does, with no height of its own on top of the jump', () => {
            // Up at 3 m/s: 0.61 s in the air, against 0.5 s captured.
            const { seen, down } = leap(1.5, 3);
            expect(down).toBeGreaterThan(30);
            // As it touches down the frames are at their landing (1.5 s), not long before or after, and they got
            // there moving all the way: slowed to the longer flight, not run ahead and held.
            expect(seen[down - 1].time).toBeGreaterThan(1.38);
            expect(seen[down - 1].time).toBeLessThan(1.52);
            let still = 0, longest = 0;
            for (let k = 6; k < down; k++) { still = seen[k].time - seen[k - 1].time < 1e-4 ? still + 1 : 0; longest = Math.max(longest, still); }
            expect(longest).toBeLessThan(4);
            // The hips over the character stay where they stand: the captured 40 is the character's own jump.
            const flying = seen.slice(5, down - 2);
            expect(Math.max(...flying.map(s => s.hips))).toBeLessThan(100);
        });

        it('holds its last moment in the air through a long fall, lands, and walks on', () => {
            // Off a 3 m ledge: almost 0.8 s down, from the top of the captured flight.
            const { seen, down, animator } = leap(1.5, 0, 3);
            const held = seen.slice(Math.floor(down / 2), down - 1).map(s => s.time);
            expect(Math.max(...held) - Math.min(...held)).toBeLessThan(0.02);
            expect(held[held.length - 1]).toBeLessThan(1.5);
            expect(seen[down + 3].time).toBeGreaterThanOrEqual(1.5);
            expect(animator.currentStateName).toBe('Move');
        });
    });

    it('says so, and holds the bind pose, when the database has nothing to play', () => {
        const { animator } = rig(motionMachine({ database: { entries: [{ clip: 'Missing' }] } }), 150);
        run(animator, 0.2);
        expect(animator.motionDebug).toBeNull();
    });
});

describe('Animator — motion tables as clips come and go', () => {
    // A character's shared clips are taken off and copies put back whenever they are re-applied (Studio's
    // applyModelAnimations): every clip a new object with the same keyframes. Each one used to bake the database
    // again and keep the old table, mirror images and all, until a long-capture project ran out of memory.
    const tableOf = (a: Animator) => (a as unknown as { _motion: { table: unknown } | null })._motion?.table;

    it('bakes nothing new when the same clips are put back as copies', () => {
        const db: MotionDatabase = { entries: [{ clip: 'Walk', tags: ['walk'], mirror: true }, { clip: 'Idle', tags: ['idle'] }] };
        const model = { skin: SKIN, animations: CLIPS.map(c => ({ ...c })), clipsVersion: 0 };
        const animator = new Animator(model as unknown as AnimatedModel);
        (animator as unknown as { _node: unknown })._node = rig(motionMachine({ database: db })).node;
        animator.setStateMachine(motionMachine({ database: db }));
        run(animator, 0.1);
        const first = tableOf(animator);
        expect(first).toBeTruthy();
        for (let i = 0; i < 5; i++) {
            model.animations = model.animations.map(c => ({ ...c }));
            model.clipsVersion++;
            run(animator, 0.05);
        }
        expect(tableOf(animator)).toBe(first);
        expect(motionTablesKept(db, SKIN)).toBe(1);
    });

    it('lets go of the tables of clip sets that are gone', () => {
        const db: MotionDatabase = { entries: [{ clip: 'Walk', tags: ['walk'] }, { clip: 'Idle', tags: ['idle'], mirror: true }] };
        // New keyframes each time (a re-import): each is a real change and bakes, but only the last few are kept.
        for (let i = 0; i < 8; i++) motionTableFor(db, CLIPS.map(c => (c.name === 'Walk' ? { ...c, samplers: [...c.samplers] } : c)), SKIN);
        expect(motionTablesKept(db, SKIN)).toBe(3);
    });

    it('mirrors a clip once, whatever bakes it', () => {
        const a = bakeMotionTable({ entries: [{ clip: 'Walk', mirror: true }] }, { clips: new Map(CLIPS.map(c => [c.name, c])), skin: SKIN });
        const copy = new Map(CLIPS.map(c => [c.name, { ...c }]));
        const b = bakeMotionTable({ entries: [{ clip: 'Walk', mirror: true, ranges: [[0, 1]] }] }, { clips: copy, skin: SKIN });
        const mirrored = (t: typeof a) => t.clips.find(c => c.name === 'Walk (mirror)');
        expect(mirrored(a)).toBeTruthy();
        expect(mirrored(b)).toBe(mirrored(a));
        // Its foot-lock windows edited: mirrored again, with them.
        const locked = new Map(CLIPS.map(c => [c.name, c.name === 'Walk' ? { ...c, footLocks: { 'foot.L': [[0, 1]] as [number, number][] } } : c]));
        const c = bakeMotionTable({ entries: [{ clip: 'Walk', mirror: true }] }, { clips: locked, skin: SKIN });
        expect(mirrored(c)).not.toBe(mirrored(a));
        expect(mirrored(c)?.footLocks?.['foot.R']).toEqual([[0, 1]]);
    });

    it('keeps a mirror image in typed arrays, one times array for channels that share their times', () => {
        const t = bakeMotionTable({ entries: [{ clip: 'Walk', mirror: true }] }, { clips: new Map(CLIPS.map(c => [c.name, c])), skin: SKIN });
        const mirror = t.clips.find(c => c.name === 'Walk (mirror)')!;
        const walk = CLIPS.find(c => c.name === 'Walk')!;
        expect(mirror.samplers.length).toBeGreaterThan(0);
        for (const s of mirror.samplers) {
            expect(s.output).toBeInstanceOf(Float32Array);
            expect(s.input).toBeInstanceOf(Float64Array);
        }
        // Times are those of the clip it mirrors.
        expect(Array.from(mirror.samplers[0].input)).toEqual(Array.from(walk.samplers[0].input));
        const distinct = new Set(mirror.samplers.map(s => s.input));
        const distinctSource = new Set(walk.samplers.map(s => JSON.stringify(Array.from(s.input))));
        expect(distinct.size).toBe(distinctSource.size);
    });

    it('keeps the bone maps of the last few clips the player switched to, not of every one', () => {
        const model = { skin: SKIN, animations: CLIPS, clipsVersion: 0 };
        const animator = new Animator(model as unknown as AnimatedModel);
        const a = animator as unknown as { _motionBonesFor(c: Animation): Map<string, unknown>; _motionBones: Map<Animation, unknown> };
        const walk = CLIPS.find(c => c.name === 'Walk')!;
        const takes = Array.from({ length: 20 }, (_, i) => ({ ...walk, name: `Take ${i}`, samplers: walk.samplers.map(s => ({ ...s })) }));
        for (const take of takes) a._motionBonesFor(take);
        expect(a._motionBones.size).toBe(8);
        // The most recent are the ones kept; a switch back to one of them reuses its map.
        expect([...a._motionBones.keys()]).toEqual(takes.slice(-8));
        const kept = a._motionBones.get(takes[12]);
        expect(a._motionBonesFor(takes[12])).toBe(kept);
        expect([...a._motionBones.keys()].at(-1)).toBe(takes[12]);
    });
});

describe('Animator — database sets, the path behind it, warping and steering', () => {
    /** Turning on the spot at `rate` degrees a second. */
    function spinBvh(rate: number): string {
        const lines = takeBvh(3, 0).split('\n');
        const at = lines.findIndex(l => l.startsWith('Frame Time'));
        for (let f = at + 1; f < lines.length; f++) { const v = lines[f].split(' '); v[5] = String(rate * (f - at - 1) / 60); lines[f] = v.join(' '); }
        return lines.join('\n');
    }
    const spin = { ...parseBvh(spinBvh(90), 'Spin').animations[0], name: 'Spin' };
    const clips = [...CLIPS, spin];
    const yawOf = (m: mat4 | null) => Math.atan2(m![8], m![10]) * 180 / Math.PI;
    const jointNamed = (name: string) => [...SKIN.joints.keys()].find(i => SKIN.nodeNames!.get(SKIN.joints[i].nodeIndex) === name)!;

    /** A rig whose node faces as its quaternion turns, at `scale` world units a model unit, its Character walking `walk` a second. */
    function setRig(machine: AnimationStateMachine, opts: { path?: (t: readonly number[]) => PredictedPath; scale?: number; character?: Record<string, unknown> } = {}) {
        const animator = new Animator({ skin: SKIN, animations: clips } as unknown as AnimatedModel);
        const s = opts.scale ?? 1;
        const character: any = { predictMotionPath: opts.path ?? straight(0), parent: null, ownBody: null, worldPosition: vec3.create(), worldForward: vec3.fromValues(0, 0, 1), ...opts.character };
        const node: any = {
            parent: character, ownBody: null, position: vec3.create(), worldPosition: vec3.create(),
            worldTransform: mat4.fromScaling(mat4.create(), [s, s, s]), worldQuaternion: quat.create(), currentVelocity: vec3.create(), turnRate: 0,
            get worldForward() { return vec3.transformQuat(vec3.create(), [0, 0, 1], this.worldQuaternion); },
            setWorldPosition(p: vec3) { vec3.copy(this.worldPosition, p); },
            setWorldQuaternion(q: quat) { quat.copy(this.worldQuaternion, q); },
        };
        (animator as unknown as { _node: unknown })._node = node;
        animator.setStateMachine(machine);
        return { animator, character, node };
    }
    const merged = (sets: [string, MotionDatabase][]) => mergeMotionDatabases(sets.map(([name, database]) => ({ name, database })));
    const WALKS: MotionDatabase = { entries: [{ clip: 'Walk' }] }, IDLES: MotionDatabase = { entries: [{ clip: 'Idle' }] };
    const setMachine = (styles: AnimationStateMachine['styles']): AnimationStateMachine => ({
        parameters: [{ name: 'still', type: 'bool', default: false }, { name: 'falling', type: 'bool', default: false }],
        states: [{ name: 'Move', clipName: '', loop: true, speed: 1, isEntry: true, motion: { database: merged([['Walks', WALKS], ['Idles', IDLES]]) } }],
        transitions: [], styles,
    });

    it('searches the databases of the first row that holds and names any of its set, passing over rows about other states', () => {
        const r = setRig(setMachine([
            { name: 'Falling', condition: { op: 'and', children: [{ param: 'falling', op: 'true' }] }, databases: ['Falls'] },
            { name: 'Standing', condition: { op: 'and', children: [{ param: 'still', op: 'true' }] }, databases: ['Idles'] },
            { name: 'Moving', databases: ['Walks'] },
        ]), { path: straight(150) });
        run(r.animator, 0.5);
        expect(r.animator.motionDebug?.clip).toBe('Walk');
        // A row about another state's databases holds: this state keeps to the next row that is about its own.
        r.animator.setBool('falling', true);
        run(r.animator, 0.5);
        expect(r.animator.styleName).toBe('Falling');
        expect(r.animator.motionDebug?.clip).toBe('Walk');
        // Standing holds under it: the row changes with the style playing still Falling, and the idles are searched at
        // once, however well the walk fits the path.
        r.animator.setBool('still', true);
        run(r.animator, 2 / 60);
        expect(r.animator.styleName).toBe('Falling');
        expect(r.animator.motionDebug?.clip).toBe('Idle');
    });

    it('searches the tags a row names, in one database, passing over rows naming tags it has no frames with', () => {
        const db: MotionDatabase = { entries: [{ clip: 'Walk', tags: ['walk'] }, { clip: 'Idle', tags: ['idle'] }] };
        const r = setRig({
            parameters: [{ name: 'still', type: 'bool', default: false }, { name: 'falling', type: 'bool', default: false }],
            states: [{ name: 'Move', clipName: '', loop: true, speed: 1, isEntry: true, motion: { database: db } }],
            transitions: [],
            styles: [
                { name: 'Falling', condition: { op: 'and', children: [{ param: 'falling', op: 'true' }] }, searchTags: ['fall'] },
                { name: 'Standing', condition: { op: 'and', children: [{ param: 'still', op: 'true' }] }, searchTags: ['idle', 'standingJump'] },
                { name: 'Moving', searchTags: ['walk', 'runningJump'] },
            ],
        }, { path: straight(150) });
        run(r.animator, 0.5);
        expect(r.animator.motionDebug?.clip).toBe('Walk');
        r.animator.setBool('falling', true);
        run(r.animator, 0.3);
        expect(r.animator.motionDebug?.clip).toBe('Walk');
        // Standing: the idles at once, however well the walk fits the path.
        r.animator.setBool('still', true);
        run(r.animator, 2 / 60);
        expect(r.animator.styleName).toBe('Falling');
        expect(r.animator.motionDebug?.clip).toBe('Idle');
        expect(r.animator.motionDebug?.tags).toEqual(['idle']);
    });

    it('keeps to both what a row names in a set: its databases, and its tags within them', () => {
        const walks: MotionDatabase = { entries: [{ clip: 'Walk', tags: ['walk'] }, { clip: 'Walk Planted', tags: ['planted'] }] };
        const machine = setMachine([{ name: 'Planted', databases: ['Walks'], searchTags: ['planted'] }]);
        machine.states[0].motion = { database: merged([['Walks', walks], ['Idles', IDLES]]) };
        const r = setRig(machine, { path: straight(150) });
        run(r.animator, 0.5);
        expect(r.animator.motionDebug?.clip).toBe('Walk Planted');
    });

    it('matches where its Character has been, recorded as it goes', () => {
        // Only where it has been counts here: no pose, no path ahead.
        const db = merged([['Walks', { ...WALKS, bones: [{ slot: 'foot.L', position: 0, velocity: 0 }], hipsVelocity: 0, trajectory: { position: 0, direction: 0, history: [0.5, 0.25], historyWeight: 1 } }], ['Idles', IDLES]]);
        const machine: AnimationStateMachine = { parameters: [], transitions: [], states: [{ name: 'Move', clipName: '', loop: true, speed: 1, isEntry: true, motion: { database: db } }] };
        // Both mean to stand; one of them was walking (1.5 m/s, the model in centimetres), the other was not.
        const walked = setRig(machine, { scale: 0.01 });
        const stood = setRig(machine, { scale: 0.01 });
        run(walked.animator, 1.5, () => { walked.character.worldPosition[2] += 1.5 / 60; });
        run(stood.animator, 1.5);
        expect(walked.animator.motionDebug?.clip).toBe('Walk');
        expect(stood.animator.motionDebug?.clip).toBe('Idle');
    });

    it('turns the legs toward where the Character goes and back up the spine, within the warp\'s limit', () => {
        const warped = setRig(motionMachine({ database: DB, warp: { orientation: { maxAngle: 30 } } }), { path: straight(150) });
        const plain = setRig(motionMachine({ database: DB }), { path: straight(150) });
        // The capture walks straight ahead; the Character goes off to its left.
        warped.node.currentVelocity = vec3.fromValues(150, 0, 0);
        plain.node.currentVelocity = vec3.fromValues(150, 0, 0);
        run(warped.animator, 1);
        run(plain.animator, 1);
        expect(warped.animator.motionDebug?.clip).toBe('Walk');
        const hips = yawOf(warped.animator.getJointModelMatrix(HIPS)) - yawOf(plain.animator.getJointModelMatrix(HIPS));
        expect(hips).toBeCloseTo(30, 0);
        const chest = jointNamed('Chest');
        expect(Math.abs(yawOf(warped.animator.getJointModelMatrix(chest)) - yawOf(plain.animator.getJointModelMatrix(chest)))).toBeLessThan(1);
        // Going no faster than a slow walk, nothing is warped.
        const slow = setRig(motionMachine({ database: DB, warp: { orientation: { maxAngle: 30 } } }), { path: straight(150) });
        slow.node.currentVelocity = vec3.fromValues(0.3, 0, 0);
        run(slow.animator, 1);
        expect(Math.abs(yawOf(slow.animator.getJointModelMatrix(HIPS)) - yawOf(plain.animator.getJointModelMatrix(HIPS)))).toBeLessThan(1);
    });

    it('lengthens the stride to the Character\'s pace, the legs reaching it', () => {
        const reach = (speed: number, warp: boolean) => {
            const r = setRig(motionMachine({ database: DB, ...(warp ? { warp: { stride: { min: 0.8, max: 1.25 } } } : {}) }), { path: straight(150) });
            r.node.currentVelocity = vec3.fromValues(0, 0, speed);
            const ankle = jointNamed('LeftAnkle');
            let most = 0;
            run(r.animator, 0.5);
            run(r.animator, 1, () => {
                const a = mat4.getTranslation(vec3.create(), r.animator.getJointModelMatrix(ankle)!), h = mat4.getTranslation(vec3.create(), r.animator.getJointModelMatrix(HIPS)!);
                most = Math.max(most, Math.abs(a[2] - h[2]));
            });
            return most;
        };
        const own = reach(150, false);
        expect(reach(150, true) / own).toBeCloseTo(1, 2);
        expect(reach(127.5, true) / own).toBeCloseTo(0.85, 2);
        // Held to its limit.
        expect(reach(30, true) / own).toBeCloseTo(0.8, 2);
        // Longer, as far as the leg reaches: this capture's legs are straight at the ends of its stride.
        expect(reach(180, true) / own).toBeGreaterThan(1.1);
    });

    it('lets the mesh turn with its frames no further off the Character than its angle', () => {
        const most = (adjustAngle: number) => {
            const r = setRig(motionMachine({ database: { entries: [{ clip: 'Spin' }] }, drive: 'blend', adjustAngle, adjustTurnHalfLife: 100, adjustHalfLife: 100 }));
            let m = 0;
            run(r.animator, 1.5, () => { m = Math.max(m, Math.abs(yawOf(r.animator.getJointModelMatrix(HIPS)))); });
            return m;
        };
        expect(most(10)).toBeLessThan(11.5);
        expect(most(10)).toBeGreaterThan(8);
        expect(most(60)).toBeGreaterThan(50);
    });

    it('turns its Character with the frames on the spot when it turns at no rate of its own', () => {
        const r = setRig(motionMachine({ database: { entries: [{ clip: 'Spin' }] }, drive: 'blend', adjustAngle: 30 }), { character: { turnInPlace: -1, turnInPlaceSpeed: 0 } });
        run(r.animator, 1);
        // The capture turns 90 degrees a second: so does the body, the mesh kept on it.
        const body = yawOf(mat4.fromQuat(mat4.create(), r.node.worldQuaternion));
        expect(Math.abs(body)).toBeGreaterThan(60);
        expect(Math.abs(yawOf(r.animator.getJointModelMatrix(HIPS)))).toBeLessThan(5);
        // Turning at its own rate, the body is left to it.
        const own = setRig(motionMachine({ database: { entries: [{ clip: 'Spin' }] }, drive: 'blend', adjustAngle: 30 }), { character: { turnInPlace: -1, turnInPlaceSpeed: 90 } });
        run(own.animator, 1);
        expect(Math.abs(yawOf(mat4.fromQuat(mat4.create(), own.node.worldQuaternion)))).toBeLessThan(1);
    });

    it('steers the mesh ahead toward the way the Character will face', () => {
        // Going straight on, but about to bear left: half a radian a second.
        const bearing = (times: readonly number[]): PredictedPath => ({ positions: times.flatMap(t => [0, 150 * t]), directions: times.flatMap(t => [Math.sin(0.5 * t), Math.cos(0.5 * t)]) });
        const steered = setRig(motionMachine({ database: DB, drive: 'blend', adjustAngle: 40, adjustDistance: 30, steer: { halfLife: 0.05, lookAhead: 0.66 } }), { path: bearing });
        const not = setRig(motionMachine({ database: DB, drive: 'blend', adjustAngle: 40, adjustDistance: 30 }), { path: bearing });
        const keepUp = (r: { node: any }) => () => { r.node.worldPosition[2] += 150 / 60; };
        run(steered.animator, 1, keepUp(steered));
        run(not.animator, 1, keepUp(not));
        expect(steered.animator.motionDebug?.clip).toBe('Walk');
        const times = (steered.animator as unknown as { _motion: { table: { settings: { trajectory: { times: number[] } } } } })._motion.table.settings.trajectory.times;
        const t = times.reduce((a, b) => (Math.abs(b - 0.66) < Math.abs(a - 0.66) ? b : a));
        expect(yawOf(steered.animator.getJointModelMatrix(HIPS))).toBeCloseTo(0.5 * t * 180 / Math.PI, -0.5);
        expect(Math.abs(yawOf(not.animator.getJointModelMatrix(HIPS)))).toBeLessThan(3);
    });
});

describe('Animator — from one motion state to another', () => {
    // Two states on databases of their own (two tables), a transition between them on a bool: the second picks its
    // first frame to fit the pose on screen and eases into it, as a search's switch does, with nothing held still.
    const machine = (blendTime = 0.2): AnimationStateMachine => ({
        parameters: [{ name: 'go', type: 'bool', default: false }],
        states: [
            { name: 'A', clipName: '', loop: true, speed: 1, isEntry: true, motion: { database: { entries: [{ clip: 'Walk' }] } } },
            { name: 'B', clipName: '', loop: true, speed: 1, motion: { database: { entries: [{ clip: 'Walk Planted' }, { clip: 'Idle' }] } } },
        ],
        transitions: [{ from: 'A', to: 'B', conditions: [{ param: 'go', op: 'true' }], blendTime } as any],
    });
    const knee = [...SKIN.joints.keys()].find(i => SKIN.nodeNames!.get(SKIN.joints[i].nodeIndex) === 'LeftKnee')!;
    const kneeAt = (a: Animator) => mat4.getTranslation(vec3.create(), a.getJointModelMatrix(knee)!);

    it('picks the frame of the new database that fits the pose on screen', () => {
        const r = rig(machine(), 150);
        run(r.animator, 1.3);
        const before = r.animator.motionDebug!.time;
        r.animator.setBool('go', true);
        run(r.animator, 0.5);
        expect(r.animator.motionDebug?.clip).toBe('Walk Planted');
        // The same stride: in step with where the walk was (it repeats every second), not wherever the path alone fits.
        const phase = (t: number) => ((t % 1) + 1) % 1;
        const d = Math.abs(phase(r.animator.motionDebug!.time - 0.5) - phase(before));
        expect(Math.min(d, 1 - d)).toBeLessThan(0.1);
    });

    it('eases from the pose on screen into a different one, over the transition\'s blend time', () => {
        const stand = (blendTime: number) => {
            const m = machine(blendTime);
            m.states[1].motion = { database: { entries: [{ clip: 'Idle' }] } };
            const r = rig(m, 150);
            run(r.animator, 1.3);
            r.animator.setBool('go', true);
            let worst = 0, last = kneeAt(r.animator), inertialized = 0;
            run(r.animator, 1, () => {
                const now = kneeAt(r.animator);
                worst = Math.max(worst, vec3.distance(now, last));
                last = now;
                if (r.animator.motionDebug?.inertializing) inertialized++;
            });
            expect(r.animator.motionDebug?.clip).toBe('Idle');
            return { worst, inertialized };
        };
        const quick = stand(0.1), slow = stand(0.6);
        // A knee moves no more in a frame than a stride does, and a longer blend eases for longer.
        expect(quick.worst).toBeLessThan(4);
        expect(slow.worst).toBeLessThan(4);
        expect(quick.inertialized).toBeGreaterThan(0);
        expect(slow.inertialized).toBeGreaterThan(quick.inertialized);
    });
});
