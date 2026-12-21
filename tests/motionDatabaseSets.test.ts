import { describe, it, expect } from 'vitest';
import { parseBvh } from '../src/animation/bvh';
import type { Animation } from '../src/animation/animatedModel';
import { MAX_MOTION_DATABASES, mergeMotionDatabases, motionDatabaseKey, motionDatabaseNames, motionSettings, type MotionDatabase } from '../src/animation/motion/motionDatabase';
import { bakeMotionTable, frameAt } from '../src/animation/motion/motionBake';
import { searchMotion, searchMotionBrute, setQueryTrajectory } from '../src/animation/motion/motionSearch';
import { MotionPlayer, seedQueryPose } from '../src/animation/motion/motionPlayer';

// Several motion databases searched as one (a state's set): one bake and one measure of every feature across them, each
// frame knowing which database it came from, and a search or a player keeping to the ones asked for. And the path
// history: where a frame's own path was a moment ago, measured back before its stretch starts.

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

const WALKS: MotionDatabase = { entries: [{ clip: 'Walk' }, { clip: 'Turn', mirror: true }], sampleRate: 30, trajectory: { position: 2 } };
const IDLES: MotionDatabase = { entries: [{ clip: 'Idle' }], sampleRate: 60, trajectory: { position: 9 } };

describe('a set of motion databases', () => {
    const set = mergeMotionDatabases([{ name: 'Walks', database: WALKS }, { name: 'Idles', database: IDLES }, { name: 'Walks', database: IDLES }]);
    const { clips, skin } = source();
    const table = bakeMotionTable(set, { clips, skin });
    const bit = (name: string) => 1 << table.databaseNames.indexOf(name);

    it('takes its settings from the first database and marks each entry with the one it came from, once a name', () => {
        expect(set.sampleRate).toBe(30);
        expect(set.trajectory).toEqual({ position: 2 });
        expect(set.entries.map(e => [e.clip, e.database])).toEqual([['Walk', 'Walks'], ['Turn', 'Walks'], ['Idle', 'Idles']]);
        expect(motionDatabaseNames(set)).toEqual(['Walks', 'Idles']);
        expect(motionDatabaseNames(WALKS)).toEqual([]);
        // A database moved to another set bakes anew.
        expect(motionDatabaseKey(set)).not.toBe(motionDatabaseKey({ ...set, entries: set.entries.map(e => ({ ...e, database: 'Other' })) }));
    });

    it('holds at most 32 databases', () => {
        const many = Array.from({ length: 40 }, (_, i) => ({ name: `D${i}`, database: { entries: [{ clip: 'Walk' }] } }));
        expect(motionDatabaseNames(mergeMotionDatabases(many))).toHaveLength(MAX_MOTION_DATABASES);
        expect(mergeMotionDatabases(many).entries).toHaveLength(MAX_MOTION_DATABASES);
    });

    it('knows the database of every frame, and measures them all on one scale', () => {
        expect(table.databaseNames).toEqual(['Walks', 'Idles']);
        expect(table.ranges.map(r => r.databases)).toEqual([bit('Walks'), bit('Walks'), bit('Walks'), bit('Idles')]);
        for (const r of table.ranges) for (let f = r.first; f < r.first + r.count; f++) expect(table.frameDatabases[f]).toBe(r.databases);
        // The same entries as one database of their own: the very same features, so a frame of one database costs what
        // a frame of another does.
        const alone = bakeMotionTable({ ...WALKS, entries: [...WALKS.entries, ...IDLES.entries] }, { clips, skin });
        expect(alone.databaseNames).toEqual([]);
        expect(Array.from(table.mean)).toEqual(Array.from(alone.mean));
        expect(Array.from(table.scale)).toEqual(Array.from(alone.scale));
        expect(Array.from(table.features)).toEqual(Array.from(alone.features));
    });

    it('searches only the databases asked for, the tree agreeing with an exhaustive search', () => {
        const walking = table.features.slice(frameAt(table, 0, 1) * table.dims, (frameAt(table, 0, 1) + 1) * table.dims);
        const any = searchMotion(table, walking);
        expect(table.frameDatabases[any.frame]).toBe(bit('Walks'));
        const idle = searchMotion(table, walking, { databaseMask: bit('Idles') });
        expect(table.frameDatabases[idle.frame]).toBe(bit('Idles'));
        expect(idle.cost).toBeGreaterThan(any.cost);
        for (const mask of [0, bit('Walks'), bit('Idles'), bit('Walks') | bit('Idles')]) {
            for (const f of [5, 40, 200, 300, 420]) {
                const q = table.features.slice(f * table.dims, (f + 1) * table.dims);
                const tree = searchMotion(table, q, { databaseMask: mask }), brute = searchMotionBrute(table, q, { databaseMask: mask });
                expect(tree.frame).toBe(brute.frame);
                expect(tree.cost).toBeCloseTo(brute.cost, 4);
            }
        }
        // A database of its own has none to keep to: a mask is no restriction there.
        const alone = bakeMotionTable(WALKS, { clips, skin });
        expect(searchMotion(alone, walking, { databaseMask: 2 }).frame).toBe(searchMotion(alone, walking).frame);
    });

    it('moves off the stretch playing when its database is no longer asked for, and plays on in one that is', () => {
        const player = new MotionPlayer(table, { tagMask: 0, databaseMask: bit('Walks'), searchInterval: 10, blendHalfLife: 0.1 });
        const ahead = () => ({ positions: [0, 50, 0, 100, 0, 150], directions: [0, 1, 0, 1, 0, 1] });
        player.start(ahead());
        expect(table.frameDatabases[frameAt(table, player.range, player.time)]).toBe(bit('Walks'));
        for (let i = 0; i < 10; i++) { player.update(1 / 60, ahead); player.advance(1 / 60); }
        const walking = player.range;
        // The set changes to the idles: the next update searches there, however well the walk fits the path.
        player.opts = { ...player.opts, databaseMask: bit('Idles') };
        expect(player.update(1 / 60, ahead)).toBe(true);
        expect(player.range).not.toBe(walking);
        expect(table.frameDatabases[frameAt(table, player.range, player.time)]).toBe(bit('Idles'));
        // Both: the idle plays on (it is allowed), until the interval's search.
        player.opts = { ...player.opts, databaseMask: bit('Idles') | bit('Walks') };
        expect(player.update(1 / 60, ahead)).toBe(false);
    });
});

describe('the path history', () => {
    const { clips, skin } = source();
    const db: MotionDatabase = { entries: [{ clip: 'Walk', ranges: [[1, 3]] }, { clip: 'Idle' }, { clip: 'Walk', ranges: [[0, 1]] }], trajectory: { history: [0.5, 0.25, 0.25, -1, 9] } };
    const table = bakeMotionTable(db, { clips, skin });
    const H = table.historyOffset;
    const raw = (f: number, d: number) => table.features[f * table.dims + d] / table.scale[d] + table.mean[d];

    it('keeps the times back it can use, furthest first, and adds them to the features', () => {
        expect(motionSettings(db).trajectory.history).toEqual([0.5, 0.25]);
        expect(motionSettings({ entries: [] }).trajectory.history).toEqual([]);
        expect(table.groups.find(g => g.name === 'path history')?.size).toBe(4);
        expect(H).toBeGreaterThan(0);
        expect(bakeMotionTable({ entries: db.entries }, { clips, skin }).historyOffset).toBe(-1);
        expect(motionDatabaseKey(db)).not.toBe(motionDatabaseKey({ entries: db.entries }));
    });

    it('reads where the frames\' own path was, back before the stretch starts as far as the clip goes', () => {
        // The first frame of the walk's stretch from 1 s: half a second back it was 75 behind, a quarter 37.5.
        const first = table.ranges[0].first;
        expect(raw(first, H)).toBeCloseTo(0, 0);
        expect(raw(first, H + 1)).toBeCloseTo(-75, 0);
        // (a quarter of a second: as near as the sample rate goes, 8 frames at 30 a second)
        expect(raw(first, H + 3)).toBeCloseTo(-150 * 8 / 30, 0);
        // Standing, it was where it is.
        const idle = frameAt(table, 1, 2);
        expect(Math.abs(raw(idle, H + 1))).toBeLessThan(2);
        // The clip's first frame has no path before it: it was where it is.
        expect(raw(table.ranges[2].first, H + 1)).toBeCloseTo(0, 0);
    });

    it('is matched against the path the query says it came by', () => {
        const q = new Float32Array(table.dims);
        const positions = [0, 0, 0, 0, 0, 0], directions = [0, 1, 0, 1, 0, 1];
        // Standing now and ahead, but it was walking a moment ago: a frame near the walk's end, slowing into a stand,
        // costs less than an idle that never moved, by the history alone.
        setQueryTrajectory(table, q, positions, directions, [0, -75, 0, -37.5]);
        const came = table.features.slice(frameAt(table, 0, 2) * table.dims, (frameAt(table, 0, 2) + 1) * table.dims);
        const idle = table.features.slice(frameAt(table, 1, 2) * table.dims, (frameAt(table, 1, 2) + 1) * table.dims);
        const historyCost = (f: Float32Array) => { let c = 0; for (let d = H; d < H + 4; d++) c += (f[d] - q[d]) ** 2; return c; };
        expect(historyCost(came)).toBeLessThan(historyCost(idle));
        // No history known: what the query held there stays (a player's query holds the frame playing).
        q.fill(0.5, H, H + 4);
        setQueryTrajectory(table, q, positions, directions);
        for (let d = H; d < H + 4; d++) expect(q[d]).toBe(0.5);
    });
});

describe('starting from another table\'s pose', () => {
    const { clips, skin } = source();
    const walks = bakeMotionTable({ entries: [{ clip: 'Walk' }] }, { clips, skin });
    const both = bakeMotionTable({ entries: [{ clip: 'Idle' }, { clip: 'Turn' }, { clip: 'Walk' }] }, { clips, skin });

    it('measures a frame of one table as another does, where both measure the same things', () => {
        const q = new Float32Array(both.dims);
        const f = frameAt(walks, 0, 1.25);
        expect(seedQueryPose(both, q, walks, f)).toBe(true);
        // The same frame of the walk in the other table: its pose part, as that table has it.
        const g = frameAt(both, 2, 1.25);
        for (let d = 0; d < both.trajectoryOffset; d++) expect(q[d]).toBeCloseTo(both.features[g * both.dims + d], 3);
        // Other bones measured: not alike, nothing written.
        const hands = bakeMotionTable({ entries: [{ clip: 'Walk' }], bones: [{ slot: 'foot.L', position: 1 }] }, { clips, skin });
        expect(seedQueryPose(both, new Float32Array(both.dims), hands, 3)).toBe(false);
    });

    it('starts in step with the pose it came from, not wherever the path alone fits', () => {
        const ahead = { positions: [0, 50, 0, 100, 0, 150], directions: [0, 1, 0, 1, 0, 1] };
        for (const t of [1.1, 1.35, 1.6, 1.85]) {
            const player = new MotionPlayer(both, { tagMask: 0, searchInterval: 0.1, blendHalfLife: 0.1 });
            player.start(ahead, { table: walks, frame: frameAt(walks, 0, t) });
            expect(player.seeded).toBe(true);
            expect(both.clips[both.ranges[player.range].clip].name).toBe('Walk');
            // The walk repeats every second.
            const d = Math.abs(((player.time - t) % 1 + 1) % 1);
            expect(Math.min(d, 1 - d)).toBeLessThan(0.05);
        }
        const fresh = new MotionPlayer(both, { tagMask: 0, searchInterval: 0.1, blendHalfLife: 0.1 });
        fresh.start(ahead);
        expect(fresh.seeded).toBe(false);
    });
});
