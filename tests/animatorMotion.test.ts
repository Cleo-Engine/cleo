import { describe, it, expect } from 'vitest';
import { mat4, quat, vec3 } from 'gl-matrix';
import { Animator } from '../src/animation/animator';
import type { AnimationStateMachine } from '../src/animation/animator';
import type { AnimatedModel, Animation } from '../src/animation/animatedModel';
import { parseBvh } from '../src/animation/bvh';
import type { MotionDatabase } from '../src/animation/motion/motionDatabase';
import type { PredictedPath } from '../src/animation/motion/trajectory';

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
/** A jump: going on at `speed` a second, the body (feet and all) up 40 and down again between 1 and 1.5 s. */
function jumpBvh(speed: number): string {
    const lines = takeBvh(3, speed).split('\n');
    const at = lines.findIndex(l => l.startsWith('Frame Time'));
    for (let f = at + 1; f < lines.length; f++) {
        const t = (f - at - 1) / 60;
        const u = (t - 1) / 0.5;
        const v = lines[f].split(' ');
        v[1] = String(90 + (u > 0 && u < 1 ? 160 * u * (1 - u) : 0));
        lines[f] = v.join(' ');
    }
    return lines.join('\n');
}
const jumpRun = { ...parseBvh(jumpBvh(150), 'Jump Run').animations[0], name: 'Jump Run' };
const jumpStand = { ...parseBvh(jumpBvh(0), 'Jump Stand').animations[0], name: 'Jump Stand' };
const climbAslant = { ...parseBvh(climbBvh(100), 'Climb Aslant').animations[0], name: 'Climb Aslant' };
const climbSideOn = { ...parseBvh(climbBvh(0, 60), 'Climb Side On').animations[0], name: 'Climb Side On' };

const planted: Animation = { ...walk.animations[0], name: 'Walk Planted', footLocks: { 'foot.L': [[0, 6]] } };
const CLIPS: Animation[] = [walk.animations[0], idle.animations[0], planted, climb, climbAslant, climbSideOn, vault, jumpRun, jumpStand, { name: 'Wave', samplers: [{ input: [0, 1], output: [0, 0, 0, 1, 0, 0, 0, 1], interpolation: 'LINEAR' }], channels: [{ samplerIndex: 0, targetNodeIndex: 1, targetPath: 'rotation' }] }];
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
        const leap = (speed: number, up: number, drop = 0) => {
            const { animator, node, character } = rig(machine, speed);
            node.worldTransform = mat4.fromScaling(mat4.create(), [0.01, 0.01, 0.01]);
            const ch = character as any;
            ch.isGrounded = true; ch.velocity = [0, 0, speed];
            run(animator, 0.4);
            node.worldPosition[1] = drop;
            ch.velocity = [0, up, speed]; ch.isGrounded = false;
            animator.setBool('air', true);
            const seen: { clip?: string; time: number; grounded: boolean; hips: number }[] = [];
            run(animator, 2.5, () => {
                if (!ch.isGrounded) {
                    ch.velocity[1] -= 9.81 / 60;
                    node.worldPosition[1] += ch.velocity[1] / 60;
                    if (node.worldPosition[1] <= 0) { node.worldPosition[1] = 0; ch.velocity[1] = 0; ch.isGrounded = true; animator.setBool('air', false); }
                }
                seen.push({ clip: animator.motionDebug?.clip, time: animator.motionDebug?.time ?? 0, grounded: ch.isGrounded, hips: hipsWorld(animator)[1] });
            });
            const down = seen.findIndex(s => s.grounded);
            return { seen, down, animator };
        };

        it('picks a running jump on the run and a standing one standing still', () => {
            expect(leap(1.5, 3).seen[5].clip).toBe('Jump Run');
            expect(leap(0, 3).seen[5].clip).toBe('Jump Stand');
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
