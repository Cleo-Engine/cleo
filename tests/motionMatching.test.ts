import { describe, it, expect } from 'vitest';
import { mat4, quat, vec3 } from 'gl-matrix';
import { parseBvh } from '../src/animation/bvh';
import type { Animation } from '../src/animation/animatedModel';
import { MAX_MOTION_TAGS, entrySpans, entryBiasAt, entryTagsAt, entryValueAt, mirroredTag, motionSettings, motionDatabaseKey, motionTags, type MotionDatabase } from '../src/animation/motion/motionDatabase';
import { bakeMotionTable, frameAt, frameTime, measureClipSlope, rootAt, type MotionTable } from '../src/animation/motion/motionBake';
import { searchMotion, searchMotionBrute, motionTagMask, setQueryTrajectory, frameCost, frameExtra } from '../src/animation/motion/motionSearch';
import { predictLocomotionPath, extrapolatePath } from '../src/animation/motion/trajectory';
import { Inertializer, angularVelocity, decaySpring, quatToScaledAxis, scaledAxisToQuat, type BoneMotion } from '../src/animation/motion/inertialize';
import { createLocomotionState, locomotionTuning } from '../src/core/control/locomotion';
import { createIntent } from '../src/core/control/intent';
import { MotionPlayer, pathChanged } from '../src/animation/motion/motionPlayer';

// Motion matching's pure core: the bake measures what a frame looks like (pose, motion, path ahead), the search finds
// the nearest frame and must agree with an exhaustive one, the path predictor runs the locomotion step forward, and
// inertialization switches poses without a jump. All on a synthetic skeleton whose answers are worked out by hand.

/** A walker on the spot (speed 0) or travelling along +Z at `speed` units a second, turning `turn` degrees a second. */
function takeBvh(seconds: number, speed: number, turn = 0, swing = 30, fps = 60): string {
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
        // Hips (6), chest, neck, then per side: hip, knee, ankle.
        lines.push([0, 90, speed * t, 0, 0, turn * t, 0, 0, 0, 0, 0, 0, 0, s, 0, 0, 0, 0, 0, 0, 0, 0, -s, 0, 0, 0, 0, 0, 0, 0].join(' '));
    }
    return lines.join('\n');
}

function source(): { clips: Map<string, Animation>; skin: ReturnType<typeof parseBvh>['skin'] } {
    const walk = parseBvh(takeBvh(4, 150), 'Walk');
    const idle = parseBvh(takeBvh(4, 0, 0, 3), 'Idle');
    const turn = parseBvh(takeBvh(4, 150, 45), 'Turn');
    return { clips: new Map([['Walk', walk.animations[0]], ['Idle', idle.animations[0]], ['Turn', turn.animations[0]]]), skin: walk.skin };
}

const DB: MotionDatabase = {
    entries: [
        { clip: 'Walk', tags: ['walk'] },
        { clip: 'Idle', tags: ['idle'] },
        { clip: 'Turn', tags: ['walk'], mirror: true },
        { clip: 'Nope' },
    ],
};

/** A frame's features as they were measured, before centring and scaling. */
function raw(table: MotionTable, f: number): number[] {
    return Array.from({ length: table.dims }, (_, d) => table.features[f * table.dims + d] / table.scale[d] + table.mean[d]);
}

describe('the motion database', () => {
    it('defaults and clamps its settings', () => {
        const s = motionSettings({ sampleRate: 1000, searchInterval: -1, trajectory: { times: [1, -2, 0.5] } });
        expect(s.sampleRate).toBe(120);
        expect(s.searchInterval).toBe(0.02);
        expect(s.trajectory.times).toEqual([0.5, 1]);
        expect(s.bones.map(b => b.slot)).toEqual(['foot.L', 'foot.R']);
    });

    it('cuts excluded stretches out of an entry\'s ranges', () => {
        expect(entrySpans({ ranges: [[0, 10]], exclude: [[2, 3], [8, 12]] }, 9)).toEqual([[0, 2], [3, 8]]);
        expect(entrySpans({}, 5)).toEqual([[0, 5]]);
        expect(entrySpans({ ranges: [[0, 0.01], [1, 2]] }, 5, 0.1)).toEqual([[1, 2]]);
    });

    it('keys a database by what it bakes into, not by how it plays', () => {
        expect(motionDatabaseKey({ ...DB, searchInterval: 0.5 })).toBe(motionDatabaseKey(DB));
        expect(motionDatabaseKey({ ...DB, sampleRate: 60 })).not.toBe(motionDatabaseKey(DB));
    });
});

describe('baking', () => {
    const table = bakeMotionTable(DB, source());

    it('measures every stretch at the sample rate, mirrors included, and names the clips it lacks', () => {
        expect(table.missing).toEqual(['Nope']);
        // Walk, Idle, Turn and Turn mirrored: 4 s at 30 frames a second, 121 frames each.
        expect(table.ranges.map(r => r.count)).toEqual([121, 121, 121, 121]);
        expect(table.frames).toBe(484);
        expect(table.clips.map(c => c.name)).toEqual(['Walk', 'Idle', 'Turn', 'Turn (mirror)']);
        expect(table.ranges[3].mirrored).toBe(true);
        expect(table.dims).toBe(6 * 2 + 3 + 12);
        expect(frameTime(table, table.ranges[1].first + 30)).toBeCloseTo(1, 9);
    });

    it('reads the path ahead in the character\'s own frame', () => {
        const T = table.settings.trajectory.times;
        // A walker going straight ahead at 150 units/s: the point a second on is 150 ahead, none across.
        const f = frameAt(table, 0, 1);
        const r = raw(table, f);
        const o = table.trajectoryOffset;
        expect(r[o + 2 * (T.length - 1)]).toBeCloseTo(0, 3);
        expect(r[o + 2 * (T.length - 1) + 1]).toBeCloseTo(150, 0);
        // ...and it faces ahead the whole way.
        expect(r[o + 2 * T.length + 2 * (T.length - 1) + 1]).toBeCloseTo(1, 4);
        // The idle one goes nowhere.
        const g = raw(table, frameAt(table, 1, 1));
        expect(Math.abs(g[o + 2 * (T.length - 1) + 1])).toBeLessThan(1);
    });

    it('turns the other way in the mirror image', () => {
        const o = table.trajectoryOffset, T = table.settings.trajectory.times.length;
        const dirX = (range: number) => raw(table, frameAt(table, range, 1.5))[o + 2 * T + 2 * (T - 1)];
        // Turning 45 degrees a second toward +X: a second on, it faces 45 degrees to its left (+x in its frame).
        expect(dirX(2)).toBeCloseTo(Math.sin(Math.PI / 4), 1);
        expect(dirX(3)).toBeCloseTo(-Math.sin(Math.PI / 4), 1);
    });

    it('keeps the smoothed character frame on the path', () => {
        const at = rootAt(table, 0, 2, [0, 0, 0]);
        expect(at[0]).toBeCloseTo(0, 3);
        expect(at[1]).toBeCloseTo(300, 0);
        expect(at[2]).toBeCloseTo(0, 3);
    });

    it('never jumps into the last moments of a stretch', () => {
        const r = table.ranges[0];
        expect(table.searchable[r.first]).toBe(1);
        expect(table.searchable[r.first + r.count - 1]).toBe(0);
    });
});

describe('the search', () => {
    const table = bakeMotionTable(DB, source());

    it('finds the frame a query was taken from', () => {
        for (const f of [5, 40, 130, 260, 380]) {
            const q = table.features.slice(f * table.dims, (f + 1) * table.dims);
            expect(searchMotion(table, q).frame).toBe(f);
        }
    });

    it('agrees with an exhaustive search, pruning only work', () => {
        let seed = 7;
        const rand = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648) - 0.5;
        for (let i = 0; i < 60; i++) {
            const f = Math.floor((rand() + 0.5) * table.frames);
            const q = Float32Array.from(table.features.slice(f * table.dims, (f + 1) * table.dims), x => x + rand() * 2);
            const a = searchMotion(table, q), b = searchMotionBrute(table, q);
            expect(a.frame).toBe(b.frame);
            expect(a.cost).toBeCloseTo(b.cost, 4);
        }
    });

    it('keeps to the tags asked for, and skips the stretch it is told to', () => {
        const walkFrame = frameAt(table, 0, 1);
        const q = table.features.slice(walkFrame * table.dims, (walkFrame + 1) * table.dims);
        const idle = searchMotion(table, q, { tagMask: motionTagMask(table, ['idle']) });
        expect(table.frameRange[idle.frame]).toBe(1);
        const skipped = searchMotion(table, q, { skipFrom: walkFrame - 3, skipTo: walkFrame + 3 });
        expect(Math.abs(skipped.frame - walkFrame)).toBeGreaterThan(3);
    });

    it('reads the path asked for: straight on, turning left, turning right', () => {
        const T = table.settings.trajectory.times;
        const from = frameAt(table, 0, 2);
        const q = table.features.slice(from * table.dims, (from + 1) * table.dims);
        setQueryTrajectory(table, q, T.flatMap(t => [0, 150 * t]), T.flatMap(() => [0, 1]));
        expect(frameCost(table, q, from)).toBeLessThan(1e-6);
        expect(table.frameRange[searchMotion(table, q).frame]).toBe(0);
        // The same stride, facing round 45 degrees a second: to the left is the Turn clip, to the right its mirror.
        const turning = (rate: number) => T.flatMap(t => [Math.sin(rate * t * Math.PI / 180), Math.cos(rate * t * Math.PI / 180)]);
        setQueryTrajectory(table, q, T.flatMap(t => [0, 150 * t]), turning(45));
        expect(table.frameRange[searchMotion(table, q).frame]).toBe(2);
        setQueryTrajectory(table, q, T.flatMap(t => [0, 150 * t]), turning(-45));
        expect(table.frameRange[searchMotion(table, q).frame]).toBe(3);
        // And a standing pose asked to stand finds the idle.
        const still = frameAt(table, 1, 2);
        const p = table.features.slice(still * table.dims, (still + 1) * table.dims);
        setQueryTrajectory(table, p, T.flatMap(() => [0, 0]), T.flatMap(() => [0, 1]));
        expect(table.frameRange[searchMotion(table, p).frame]).toBe(1);
    });
});

describe('the path ahead', () => {
    const times = [1 / 3, 2 / 3, 1];

    it('runs the locomotion step forward: straight ahead at the walk speed', () => {
        const intent = createIntent();
        intent.move = [0, 1];
        const path = predictLocomotionPath(intent,
            { dt: 1 / 60, bodyYaw: 0, velocity: [0, 0, 0], grounded: true, groundNormal: [0, 1, 0], up: [0, 1, 0] },
            locomotionTuning({ walkSpeed: 1.5 }), createLocomotionState(), times);
        expect(path.positions[0]).toBeCloseTo(0, 4);
        expect(path.positions[5]).toBeCloseTo(1.5, 1);
        expect(path.directions.slice(4)).toEqual([expect.closeTo(0, 4), expect.closeTo(1, 4)]);
    });

    it('heads off to the side, and turns the body to face it, in the character\'s frame', () => {
        const intent = createIntent();
        intent.move = [0, 1];
        intent.basisYaw = 90; // ahead in world +X: the character's left while it faces +Z
        const path = predictLocomotionPath(intent,
            { dt: 1 / 60, bodyYaw: 0, velocity: [0, 0, 0], grounded: true, groundNormal: [0, 1, 0], up: [0, 1, 0] },
            locomotionTuning({ walkSpeed: 1.5, facingMode: 'velocity' }), createLocomotionState(), times);
        expect(path.positions[4]).toBeCloseTo(1.5, 1);
        expect(path.positions[5]).toBeCloseTo(0, 3);
        expect(path.directions[4]).toBeCloseTo(1, 3);
    });

    it('keeps facing the aim while it strafes, with the body turned to face it', () => {
        const intent = createIntent();
        intent.move = [0, 1];
        intent.basisYaw = 90; // off to world +X, the character's left, while the aim stays ahead
        const path = predictLocomotionPath(intent,
            { dt: 1 / 60, bodyYaw: 0, velocity: [0, 0, 0], grounded: true, groundNormal: [0, 1, 0], up: [0, 1, 0] },
            locomotionTuning({ walkSpeed: 1.5, facingMode: 'aim' }), createLocomotionState(), times);
        expect(path.positions[4]).toBeCloseTo(1.5, 1);
        expect(path.directions.slice(4)).toEqual([expect.closeTo(0, 4), expect.closeTo(1, 4)]);
    });

    it('turns standing toward the aim by itself only when it is given a rate to', () => {
        const intent = createIntent();
        intent.aimYaw = 120;
        const sense = { dt: 1 / 60, bodyYaw: 0, velocity: [0, 0, 0] as [number, number, number], grounded: true, groundNormal: [0, 1, 0] as [number, number, number], up: [0, 1, 0] as [number, number, number] };
        const still = predictLocomotionPath(intent, sense, locomotionTuning({ facingMode: 'aim', turnThreshold: 30, turnSettleSeconds: 0 }), createLocomotionState(), times);
        expect(still.directions.slice(4)).toEqual([expect.closeTo(0, 4), expect.closeTo(1, 4)]);
        const turning = predictLocomotionPath(intent, sense,
            locomotionTuning({ facingMode: 'aim', turnThreshold: 30, turnReleaseAngle: 2, turnSettleSeconds: 0, turnInPlaceSpeed: 180 }), createLocomotionState(), times);
        // A third of a second at 180 degrees a second: 60 degrees round toward the aim, then on until it is within
        // the release angle of it.
        expect(Math.atan2(turning.directions[0], turning.directions[1]) * 180 / Math.PI).toBeCloseTo(60, 0);
        expect(Math.atan2(turning.directions[4], turning.directions[5]) * 180 / Math.PI).toBeGreaterThan(117);
        expect(turning.positions.slice(4)).toEqual([expect.closeTo(0, 6), expect.closeTo(0, 6)]);
    });

    it('carries measured motion on, turning on a circle', () => {
        const straight = extrapolatePath([0, 2], 0, 0, times);
        expect(straight.positions.slice(4)).toEqual([expect.closeTo(0, 6), expect.closeTo(2, 6)]);
        // A quarter turn a second toward +X while going 2 units/s ahead: a quarter circle of radius 4/π.
        const circle = extrapolatePath([0, 2], 90, 0, times);
        const r = 2 / (Math.PI / 2);
        expect(circle.positions[4]).toBeCloseTo(r, 4);
        expect(circle.positions[5]).toBeCloseTo(r, 4);
        expect(circle.directions.slice(4)).toEqual([expect.closeTo(1, 6), expect.closeTo(0, 6)]);
    });
});

describe('inertialization', () => {
    it('round-trips a rotation through its scaled axis', () => {
        const q = quat.setAxisAngle(quat.create(), vec3.normalize(vec3.create(), [1, 2, 3]), 1.2);
        const back = scaledAxisToQuat(quat.create(), quatToScaledAxis(vec3.create(), q));
        expect(Math.abs(quat.dot(q, back))).toBeCloseTo(1, 9);
    });

    it('decays a spring exactly, whatever the step', () => {
        const a = { x: vec3.fromValues(1, 0, 0), v: vec3.fromValues(0, 2, 0) };
        const b = { x: vec3.clone(a.x), v: vec3.clone(a.v) };
        decaySpring(a.x, a.v, 0.1, 0.3);
        for (let i = 0; i < 30; i++) decaySpring(b.x, b.v, 0.1, 0.01);
        expect(vec3.distance(a.x, b.x)).toBeLessThan(1e-5); // float32 vectors
        expect(vec3.distance(a.v, b.v)).toBeLessThan(1e-5); // float32 vectors
    });

    it('starts on the pose that was on screen, moving as it was, and dies away to the new one', () => {
        const fromR = quat.setAxisAngle(quat.create(), [0, 0, 1], 0.6);
        const toR = quat.setAxisAngle(quat.create(), [0, 0, 1], -0.2);
        const motion = (r: quat, w: number, t: number[]): BoneMotion => ({ r, t: vec3.fromValues(t[0], t[1], t[2]), w: vec3.fromValues(0, 0, w), v: vec3.fromValues(0, 0, 0) });
        const inert = new Inertializer();
        inert.begin(new Map([[4, motion(fromR, 2, [0, 1, 0])]]), new Map([[4, motion(toR, -1, [0, 0.8, 0])]]));
        const local = (r: quat, y: number) => mat4.fromRotationTranslation(mat4.create(), r, [0, y, 0]);
        const shown = inert.apply(4, local(toR, 0.8), mat4.create());
        expect(Math.abs(quat.dot(mat4.getRotation(quat.create(), shown), fromR))).toBeCloseTo(1, 6);
        expect(mat4.getTranslation(vec3.create(), shown)[1]).toBeCloseTo(1, 6);
        // Velocity continuity: the offset moves at the difference, so the shown pose turns at the old one's 2 rad/s.
        const w = inert.offsetVelocity(4)!.w;
        expect(w[2] + -1).toBeCloseTo(2, 9);
        // ...and a short step on agrees, to within the spring's pull over that step.
        const dt = 1e-4;
        inert.update(dt, 0.1);
        const toNext = quat.multiply(quat.create(), quat.setAxisAngle(quat.create(), [0, 0, 1], -1 * dt), toR);
        const next = mat4.getRotation(quat.create(), inert.apply(4, local(toNext, 0.8), mat4.create()));
        expect(angularVelocity(vec3.create(), fromR, next, dt)[2]).toBeCloseTo(2, 0);
        // Gone after many half-lives.
        for (let i = 0; i < 100; i++) inert.update(0.05, 0.1);
        expect(inert.active).toBe(false);
    });
});

describe('the player', () => {
    const { clips, skin } = source();
    const table = bakeMotionTable(DB, { clips, skin });
    const ahead = (speed: number, sideways = 0) => ({ positions: [1, 2, 3].flatMap(k => [sideways * k / 3, speed * k / 3]), directions: [0, 1, 0, 1, 0, 1] });

    it('tells a wanted path that changed from one that did not', () => {
        expect(pathChanged(ahead(150), ahead(150))).toBe(false);
        expect(pathChanged(ahead(150), ahead(150, 0.1))).toBe(false);
        expect(pathChanged(ahead(150), ahead(0))).toBe(true);
        const turned = { ...ahead(150), directions: [0, 1, 0, 1, Math.sin(0.6), Math.cos(0.6)] };
        expect(pathChanged(ahead(150), turned)).toBe(true);
    });

    it('searches as soon as the wanted path changes, without waiting for the interval', () => {
        const player = new MotionPlayer(table, { tagMask: 0, searchInterval: 10, blendHalfLife: 0.1 });
        player.start(ahead(150));
        let want = ahead(150);
        for (let i = 0; i < 6; i++) player.update(1 / 60, () => want);
        expect(player.reactions).toBe(0);
        want = ahead(0);
        for (let i = 0; i < 3; i++) player.update(1 / 60, () => want);
        expect(player.reactions).toBe(1);
        expect(player.lastPath).toBe(want);
    });
});

describe('the reselect history', () => {
    const { clips, skin } = source();
    const ahead = (speed: number) => ({ positions: [1, 2, 3].flatMap(k => [0, speed * k / 3]), directions: [0, 1, 0, 1, 0, 1] });

    it('defaults to none, and is held to 0..5 seconds', () => {
        expect(motionSettings({}).reselectHistory).toBe(0);
        expect(motionSettings({ reselectHistory: -1 }).reselectHistory).toBe(0);
        expect(motionSettings({ reselectHistory: 9 }).reselectHistory).toBe(5);
    });

    it('leaves out every window a search is given, as the search with no pruning does', () => {
        const table = bakeMotionTable(DB, { clips, skin });
        const q = table.features.slice(frameAt(table, 0, 1.5) * table.dims, (frameAt(table, 0, 1.5) + 1) * table.dims);
        const near = frameAt(table, 0, 1.5);
        const skips: [number, number][] = [[near - 3, near + 3]];
        const found = searchMotion(table, q, { skips });
        expect(found.frame < near - 3 || found.frame > near + 3).toBe(true);
        expect(found.frame).toBe(searchMotionBrute(table, q, { skips }).frame);
    });

    // A pose that hardly moves is found again a moment back in the same stretch and played again: a stutter. With a
    // history, no switch goes back into what played since the last switch, nor that much before it.
    it('never switches back into what has just played', () => {
        const table = bakeMotionTable({ ...DB, reselectHistory: 0.6 }, { clips, skin });
        const player = new MotionPlayer(table, { tagMask: 0, searchInterval: 0.05, blendHalfLife: 0.1 });
        player.start(ahead(150));
        let from = { range: player.range, time: player.time }, played = 0, switches = 0;
        for (let i = 0; i < 600; i++) {
            const speed = 150 * (0.5 + 0.5 * Math.sin(i / 40));
            const before = { range: player.range, time: player.time };
            if (player.update(1 / 60, () => ahead(speed))) {
                switches++;
                if (player.range === from.range) {
                    const into = player.time >= from.time - 0.6 - 1e-6 && player.time <= before.time + 1e-6;
                    expect(into).toBe(false);
                }
                from = { range: player.range, time: player.time };
                played = 0;
            }
            player.advance(1 / 60);
            played += 1 / 60;
        }
        expect(switches).toBeGreaterThan(0);
    });
});

describe('what an entry carries beyond its stretches and tags', () => {
    // Two copies of one walk: the search cannot tell them apart by their features, so only what they carry decides.
    const twin = (extra: Partial<MotionDatabase['entries'][number]>, more: Partial<MotionDatabase> = {}): MotionDatabase => ({
        entries: [{ clip: 'Walk', ranges: [[0, 3.5]] }, { clip: 'Walk', ranges: [[0, 3.5]], ...extra }],
        ...more,
    });
    const queryAt = (table: MotionTable, f: number) => table.features.slice(f * table.dims, (f + 1) * table.dims);

    it('reads a bias and a value at a time, stretch by stretch or for the whole entry', () => {
        const e = { bias: [[1, 2, 0.5], [1.5, 3, -0.2]] as [number, number, number][], values: { slope: [[0, 1, 10]] as [number, number, number][], stairs: 1 } };
        expect(entryBiasAt(e, 0.5)).toBe(0);
        expect(entryBiasAt(e, 1.75)).toBeCloseTo(0.3, 6);
        expect(entryValueAt(e, 'slope', 0.5, 0)).toBe(10);
        expect(entryValueAt(e, 'slope', 2, -1)).toBe(-1);
        expect(entryValueAt(e, 'stairs', 2, 0)).toBe(1);
        expect(motionSettings({ attributes: [{ name: 'slope', scale: 10 }, { name: 'slope' }, { name: '' }] }).attributes)
            .toEqual([{ name: 'slope', weight: 1, scale: 10, default: 0 }]);
    });

    it('takes a biased twin less, and a favoured one more', () => {
        const worse = bakeMotionTable(twin({ bias: [[0, 3.5, 1]] }), source());
        const q = queryAt(worse, frameAt(worse, 1, 1));
        expect(worse.frameRange[searchMotion(worse, q).frame]).toBe(0);
        const better = bakeMotionTable(twin({ bias: [[0, 3.5, -1]] }), source());
        expect(better.frameRange[searchMotion(better, queryAt(better, frameAt(better, 0, 1))).frame]).toBe(1);
    });

    it('never switches into a no-entry stretch, though its frames are there to play on into', () => {
        const table = bakeMotionTable(twin({ noEntry: [[1, 2]] }), source());
        const f = frameAt(table, 1, 1.5);
        expect(table.searchable[f]).toBe(0);
        expect(table.searchable[frameAt(table, 1, 0.5)]).toBe(1);
        // Asked for exactly that frame, it finds its twin's instead.
        expect(table.frameRange[searchMotion(table, queryAt(table, f)).frame]).toBe(0);
    });

    it('picks by attributes asked for, and leaves them out when nothing is asked', () => {
        const db = twin({ values: { slope: 12 } }, { attributes: [{ name: 'slope', scale: 10 }] });
        const table = bakeMotionTable(db, source());
        expect(table.attributes).toEqual(['slope']);
        const q = queryAt(table, frameAt(table, 0, 1));
        // Uphill asked: the twin on a slope; level asked: the level one.
        expect(table.frameRange[searchMotion(table, q, { attributes: [10] }).frame]).toBe(1);
        expect(table.frameRange[searchMotion(table, q, { attributes: [0] }).frame]).toBe(0);
        expect(frameExtra(table, frameAt(table, 1, 1), [2])).toBeCloseTo(1, 6);
        expect(frameExtra(table, frameAt(table, 1, 1), [NaN])).toBe(0);
    });

    it('prunes with biases and attributes only work: it agrees with the exhaustive search', () => {
        const db: MotionDatabase = { ...DB, attributes: [{ name: 'slope', scale: 5 }],
            entries: DB.entries.map((e, i) => ({ ...e, bias: [[0.5, 2, i * 0.3 - 0.2]], values: { slope: [[1, 3, i * 4]] } })) };
        const table = bakeMotionTable(db, source());
        let seed = 3;
        const rand = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648) - 0.5;
        for (let i = 0; i < 40; i++) {
            const f = Math.floor((rand() + 0.5) * table.frames);
            const q = Float32Array.from(queryAt(table, f), x => x + rand() * 2);
            const attributes = [rand() * 16];
            const a = searchMotion(table, q, { attributes }), b = searchMotionBrute(table, q, { attributes });
            expect(a.frame).toBe(b.frame);
            expect(a.cost).toBeCloseTo(b.cost, 4);
        }
    });

    it('plays a play-through stretch to its end, unless asked to search', () => {
        const table = bakeMotionTable(twin({ playThrough: [[0, 3.5]] }), source());
        const player = new MotionPlayer(table, { tagMask: 0, searchInterval: 0.05, blendHalfLife: 0.1 });
        player.start(null);
        // Inside the twin's play-through stretch, asked to stand still every frame (its frames walk on).
        player.range = 1;
        player.time = 0.5;
        const stand = () => ({ positions: [0, 0, 0, 0, 0, 0], directions: [0, 1, 0, 1, 0, 1] });
        let switched = 0;
        for (let i = 0; i < 60; i++) { if (player.update(1 / 60, stand)) switched++; player.advance(1 / 60); }
        expect(switched).toBe(0);
        expect(player.range).toBe(1);
        // A state change asks for a search: it may leave then.
        player.requestSearch();
        expect(player.update(1 / 60, stand)).toBe(true);
    });

    it('measures the slope a capture walks up, and none on the flat or on the spot', () => {
        // The walk, its body rising a fifth of what it goes along: about 11.3 degrees uphill.
        const lines = takeBvh(4, 150).split('\n');
        const at = lines.findIndex(l => l.startsWith('Frame Time'));
        for (let f = at + 1; f < lines.length; f++) {
            const v = lines[f].split(' ');
            v[1] = String(90 + 0.2 * Number(v[2]));
            lines[f] = v.join(' ');
        }
        const uphill = parseBvh(lines.join('\n'), 'Uphill');
        const { clips, skin } = source();
        expect(measureClipSlope(uphill.animations[0], uphill.skin, 0.5, 3.5)).toBeCloseTo(Math.atan(0.2) * 180 / Math.PI, 0);
        expect(Math.abs(measureClipSlope(clips.get('Walk')!, skin, 0.5, 3.5)!)).toBeLessThan(0.5);
        expect(measureClipSlope(clips.get('Idle')!, skin, 0.5, 3.5)).toBeNull();
    });

    it('keys the bake by what an entry carries', () => {
        expect(motionDatabaseKey(twin({ bias: [[0, 1, 1]] }))).not.toBe(motionDatabaseKey(twin({})));
        expect(motionDatabaseKey(twin({}, { attributes: [{ name: 'slope' }] }))).not.toBe(motionDatabaseKey(twin({})));
    });
});

describe('stretch tags', () => {
    // One long take holding two actions: its first two seconds tagged walk, its last two crouch, a turn tagged walk
    // whole for the search to go to.
    const take: MotionDatabase = {
        entries: [
            { clip: 'Walk', tags: ['take'], tagSpans: { walk: [[0, 2]], crouch: [[2, 4]] } },
            { clip: 'Turn', tags: ['walk'] },
        ],
    };
    const table = bakeMotionTable(take, source());
    const bit = (name: string) => motionTagMask(table, [name]);

    it('lists the stretch tags with the whole-entry ones, and reads them at a time', () => {
        expect(motionTags(take)).toEqual(['take', 'walk', 'crouch']);
        expect(entryTagsAt(take.entries[0], 1)).toEqual(['take', 'walk']);
        expect(entryTagsAt(take.entries[0], 3)).toEqual(['take', 'crouch']);
        // A transition can carry both sides' tags: the stretches' ends are both in.
        expect(entryTagsAt(take.entries[0], 2)).toEqual(['take', 'walk', 'crouch']);
        expect(motionTags({ entries: [{ clip: 'Walk', tagSpans: { gone: [] } }] })).toEqual([]);
    });

    it('tags each frame with the stretches covering it, and a stretch with all its frames carry', () => {
        const r = table.ranges[0];
        expect(r.tags).toBe(bit('take') | bit('walk') | bit('crouch'));
        expect(table.frameTags[frameAt(table, 0, 1)]).toBe(bit('take') | bit('walk'));
        expect(table.frameTags[frameAt(table, 0, 3)]).toBe(bit('take') | bit('crouch'));
        expect(table.frameTags[frameAt(table, 1, 3)]).toBe(bit('walk'));
    });

    it('searches only the frames whose stretch carries the tag asked for, pruning only work', () => {
        const q = table.features.slice(frameAt(table, 0, 3) * table.dims, (frameAt(table, 0, 3) + 1) * table.dims);
        const walk = searchMotion(table, q, { tagMask: bit('walk') });
        expect(table.frameTags[walk.frame] & bit('walk')).not.toBe(0);
        expect(walk.frame).toBe(searchMotionBrute(table, q, { tagMask: bit('walk') }).frame);
        // The synthetic walk repeats every second: any crouch frame of the same phase is as near.
        const crouch = searchMotion(table, q, { tagMask: bit('crouch') });
        expect(table.frameTags[crouch.frame] & bit('crouch')).not.toBe(0);
        expect(crouch.cost).toBeCloseTo(0, 6);
    });

    it('never switches into the last moments of a stretch tag, as of a stretch', () => {
        const end = frameAt(table, 0, 2);
        const q = table.features.slice((end - 2) * table.dims, (end - 1) * table.dims);
        const found = searchMotion(table, q, { tagMask: bit('walk') });
        // Two frames before the walk ends: too late to switch to under walk; the turn's walk is picked instead.
        expect(found.frame).not.toBe(end - 2);
        expect(found.frame).toBe(searchMotionBrute(table, q, { tagMask: bit('walk') }).frame);
        expect(table.frameTags[found.frame + table.tagTail] & bit('walk')).not.toBe(0);
        // Under both tags the walk runs on into the crouch, so it is a frame to switch to.
        expect(searchMotion(table, q, { tagMask: bit('walk') | bit('crouch') }).frame).toBe(end - 2);
    });

    it('never plays on into a stretch whose tags the state does not search', () => {
        const player = new MotionPlayer(table, { tagMask: bit('walk'), searchInterval: 10, blendHalfLife: 0.1 });
        player.start(null);
        player.range = 0;
        player.time = 1.8;
        const ahead = () => ({ positions: [0, 50, 0, 100, 0, 150], directions: [0, 1, 0, 1, 0, 1] });
        const onScreen = () => table.frameTags[frameAt(table, player.range, player.time)] & bit('walk');
        for (let i = 0; i < 60; i++) {
            player.update(1 / 60, ahead);
            expect(onScreen()).not.toBe(0);
            player.advance(1 / 60);
            expect(onScreen()).not.toBe(0);
        }
        // With both searched, the take plays on from its walk into its crouch, as it was captured.
        const both = new MotionPlayer(table, { tagMask: bit('walk') | bit('crouch'), searchInterval: 10, blendHalfLife: 0.1 });
        both.start(null);
        both.range = 0;
        both.time = 1.8;
        let switched = 0;
        for (let i = 0; i < 30; i++) { if (both.update(1 / 60, ahead)) switched++; both.advance(1 / 60); }
        expect(switched).toBe(0);
        expect(both.range).toBe(0);
        expect(both.time).toBeGreaterThan(2.2);
    });

    it('keys the bake by its stretch tags', () => {
        const moved: MotionDatabase = { entries: [{ ...take.entries[0], tagSpans: { walk: [[0, 2.5]], crouch: [[2, 4]] } }, take.entries[1]] };
        expect(motionDatabaseKey(moved)).not.toBe(motionDatabaseKey(take));
    });
});

describe('mirrored tags', () => {
    // A take strafing left, mirrored, strafes right: its mirror image's frames carry the side-swapped tag.
    it('swaps a side named at the end of a tag, and leaves every other tag alone', () => {
        expect(mirroredTag('turnLeft')).toBe('turnRight');
        expect(mirroredTag('jogBackRight')).toBe('jogBackLeft');
        expect(mirroredTag('left')).toBe('right');
        expect(mirroredTag('strafe-left')).toBe('strafe-right');
        expect(mirroredTag('step_Right')).toBe('step_Left');
        expect(mirroredTag('LEFT')).toBe('RIGHT');
        for (const t of ['walk', 'upright', 'bright', 'leftover', 'Leftie', 'jogReverse', 'turnLEFT']) expect(mirroredTag(t)).toBe(t);
    });

    const db: MotionDatabase = {
        entries: [
            { clip: 'Walk', tags: ['walk'], tagSpans: { turnLeft: [[1, 2]] }, mirror: true },
            { clip: 'Turn', tags: ['strafeLeft'] },
        ],
    };
    const table = bakeMotionTable(db, source());
    const bit = (name: string) => motionTagMask(table, [name]);

    it('lists the side-swapped tags a mirrored entry\'s frames carry', () => {
        expect(motionTags(db)).toEqual(['walk', 'turnLeft', 'turnRight', 'strafeLeft']);
    });

    it('gives a mirror image\'s frames their tags with the sides swapped, and the clip\'s own as they are', () => {
        const straight = table.ranges.findIndex(r => r.clip === 0 && !r.mirrored);
        const mirrored = table.ranges.findIndex(r => r.mirrored);
        expect(table.frameTags[frameAt(table, straight, 1.5)]).toBe(bit('walk') | bit('turnLeft'));
        expect(table.frameTags[frameAt(table, mirrored, 1.5)]).toBe(bit('walk') | bit('turnRight'));
        expect(table.frameTags[frameAt(table, mirrored, 0.5)]).toBe(bit('walk'));
        expect(table.ranges[mirrored].tags).toBe(bit('walk') | bit('turnRight'));
        // An entry without its mirror image keeps its side.
        const turn = table.ranges.findIndex(r => !r.mirrored && r.clip !== table.ranges[straight].clip);
        expect(table.frameTags[frameAt(table, turn, 0.5)]).toBe(bit('strafeLeft'));
    });
});

describe('the tag limit', () => {
    // One more tag than a frame's mask has bits: each a short stretch of the walk.
    const many: MotionDatabase = {
        entries: Array.from({ length: MAX_MOTION_TAGS + 1 }, (_, i) => ({ clip: 'Walk', ranges: [[0, 0.5]] as [number, number][], tags: [`t${i}`] })),
    };
    const table = bakeMotionTable(many, source());

    it('keeps the first 32 tags and lists the rest, which tag no frame', () => {
        expect(table.tags).toHaveLength(MAX_MOTION_TAGS);
        expect(table.droppedTags).toEqual([`t${MAX_MOTION_TAGS}`]);
        expect(table.ranges[MAX_MOTION_TAGS].tags).toBe(0);
        expect(table.frameTags[table.ranges[MAX_MOTION_TAGS].first]).toBe(0);
    });

    it('never gives a tag past the limit the bit of the first one', () => {
        // 1 << 32 is 1 in JavaScript: before the limit, t32's frames carried t0's bit.
        const first = motionTagMask(table, ['t0']);
        for (let r = 1; r < table.ranges.length; r++) expect(table.ranges[r].tags & first).toBe(0);
        const q = table.features.slice(table.ranges[MAX_MOTION_TAGS].first * table.dims, (table.ranges[MAX_MOTION_TAGS].first + 1) * table.dims);
        expect(table.frameRange[searchMotion(table, q, { tagMask: first }).frame]).toBe(0);
        expect(motionTagMask(table, [`t${MAX_MOTION_TAGS}`])).toBe(0);
        // The last tag that fits has its own bit, the sign bit.
        expect(table.ranges[MAX_MOTION_TAGS - 1].tags).toBe(1 << 31);
        expect(table.frameTags[table.ranges[MAX_MOTION_TAGS - 1].first] & motionTagMask(table, [`t${MAX_MOTION_TAGS - 1}`])).not.toBe(0);
    });
});
