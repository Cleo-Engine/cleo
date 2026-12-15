import { describe, it, expect } from 'vitest';
import { quat, vec3 } from 'gl-matrix';
import { parseBvh } from '../src/animation/bvh';
import { findLoop } from '../src/animation/loopFinder';
import { bakeInPlace, clipDuration, extractClip, faceClipForward, resampleClip } from '../src/animation/clipEdit';
import { sampleQuat, sampleVec3 } from '../src/animation/samplerSample';
import type { Animation } from '../src/animation/animatedModel';

// A synthetic walk: the hips travel forward at a steady 100 units/s with a surge of 3 units twice a stride, the
// legs swing 30 degrees either way and the arms against them, one stride a second. Cutting a loop out of it, the
// end must land a whole stride after the start, and taking the travel away must keep the surge.

const STRIDE = 1;
const SPEED = 100;
const SURGE = 3;

// `place` puts the take where a capture leaves it: started at (x, z), heading `heading` degrees about up.
function walkBvh(seconds: number, fps = 60, turnDegPerSec = 0, place = { heading: 0, x: 0, z: 0 }): string {
    const joints: { name: string; parent: number; offset: string }[] = [];
    const add = (name: string, parent: number, offset: string) => (joints.push({ name, parent, offset }), joints.length - 1);
    const hips = add('Hips', -1, '0 0 0');
    const chest = add('Chest', hips, '0 20 0');
    const neck = add('Neck', chest, '0 25 0');
    add('Head', neck, '0 10 0');
    for (const [side, x] of [['Left', 1], ['Right', -1]] as const) {
        const collar = add(`${side}Collar`, chest, `${x * 3} 20 0`);
        const shoulder = add(`${side}Shoulder`, collar, `${x * 15} 0 0`);
        const elbow = add(`${side}Elbow`, shoulder, `${x * 30} 0 0`);
        add(`${side}Wrist`, elbow, `${x * 25} 0 0`);
        const hip = add(`${side}Hip`, hips, `${x * 10} 0 0`);
        const knee = add(`${side}Knee`, hip, '0 -45 0');
        const ankle = add(`${side}Ankle`, knee, '0 -45 0');
        add(`${side}Toe`, ankle, '0 -5 10');
    }
    const lines: string[] = ['HIERARCHY'];
    const children = (p: number) => joints.map((j, i) => (j.parent === p ? i : -1)).filter(i => i >= 0);
    const emit = (i: number, depth: number) => {
        const pad = ' '.repeat(depth);
        lines.push(`${pad}${i === hips ? 'ROOT' : 'JOINT'} ${joints[i].name}`, `${pad}{`, `${pad} OFFSET ${joints[i].offset}`,
            `${pad} CHANNELS ${i === hips ? '6 Xposition Yposition Zposition ' : '3 '}Zrotation Xrotation Yrotation`);
        for (const c of children(i)) emit(c, depth + 1);
        lines.push(`${pad}}`);
    };
    emit(hips, 0);
    const n = Math.round(seconds * fps) + 1;
    lines.push('MOTION', `Frames: ${n}`, `Frame Time: ${1 / fps}`);
    for (let f = 0; f < n; f++) {
        const t = f / fps;
        const phase = 2 * Math.PI * t / STRIDE;
        const swing = 30 * Math.sin(phase);
        const row: number[] = [];
        for (let i = 0; i < joints.length; i++) {
            const name = joints[i].name;
            if (i === hips) {
                const along = SPEED * t + SURGE * Math.sin(2 * phase);
                const h = place.heading * Math.PI / 180;
                row.push(place.x + along * Math.sin(h), 90, place.z + along * Math.cos(h), 0, 0, place.heading + turnDegPerSec * t);
                continue;
            }
            const sign = name.startsWith('Left') ? 1 : -1;
            if (name.endsWith('Hip')) row.push(0, sign * swing, 0);
            else if (name.endsWith('Shoulder')) row.push(0, -sign * swing, 0);
            else if (name.endsWith('Knee')) row.push(0, Math.max(0, sign * swing), 0);
            else row.push(0, 0, 0);
        }
        lines.push(row.join(' '));
    }
    return lines.join('\n');
}

function hipsTranslation(clip: Animation): { input: number[]; output: number[] } {
    const ch = clip.channels.find(c => c.targetNodeIndex === 0 && c.targetPath === 'translation')!;
    return clip.samplers[ch.samplerIndex];
}

describe('findLoop', () => {
    it('closes a cut a whole stride after its start, wherever in the stride the end was asked for', () => {
        const { skin, animations } = parseBvh(walkBvh(4));
        const clip = animations[0];
        for (const asked of [1.05, 1.3, 0.75]) {
            const fit = findLoop(clip, skin, 0.25, asked)!;
            expect(fit.end).toBeCloseTo(1.25, 2);
            expect(fit.poseError).toBeLessThan(0.05);
        }
    });

    it('compares the body in its own frame, so a walk that turns still closes', () => {
        const { skin, animations } = parseBvh(walkBvh(4, 60, 20));
        const fit = findLoop(animations[0], skin, 0.5, 2.4)!;
        expect(fit.end).toBeCloseTo(2.5, 2);
        expect(fit.poseError).toBeLessThan(0.05);
    });

    it('returns null for a skeleton with no legs to measure by', () => {
        const text = 'HIERARCHY\nROOT Box\n{\n OFFSET 0 0 0\n CHANNELS 3 Xrotation Yrotation Zrotation\n}\nMOTION\nFrames: 3\nFrame Time: 0.5\n0 0 0\n0 0 0\n0 0 0';
        const { skin, animations } = parseBvh(text);
        expect(findLoop(animations[0], skin, 0, 1)).toBeNull();
    });
});

describe('in place by average travel', () => {
    it('takes away the steady travel and keeps the surge, so the cycle ends where it starts', () => {
        const { skin, animations } = parseBvh(walkBvh(2));
        const loop = extractClip(animations[0], skin, { start: 0.25, end: 1.25, name: 'Walk', inPlace: 'average' });
        const s = hipsTranslation(loop);
        const z = (t: number) => sampleVec3(s as any, t)[2];
        expect(z(1)).toBeCloseTo(z(0), 6);
        // The surge stays: at a quarter stride in, the hips are SURGE ahead of the line through the ends.
        const surgeAt = (t: number) => SURGE * Math.sin(4 * Math.PI * (0.25 + t)) - SURGE * Math.sin(4 * Math.PI * 0.25);
        // (Between keys a 60 fps sinusoid reads ~0.02 short of its curve, so to a tenth.)
        for (const t of [0.125, 0.375, 0.6]) expect(z(t) - z(0)).toBeCloseTo(surgeAt(t), 1);
        // Height is untouched.
        expect(sampleVec3(s as any, 0.5)[1]).toBeCloseTo(90, 6);
    });

    it('pins instead when asked, which flattens the surge too', () => {
        const { skin, animations } = parseBvh(walkBvh(2));
        const pinned = bakeInPlace(animations[0], skin, { mode: 'pin' });
        const s = hipsTranslation(pinned);
        expect(sampleVec3(s as any, 0.6)[2]).toBeCloseTo(sampleVec3(s as any, 0)[2], 6);
    });

    it('takes away a steady turn as well, unless yaw is kept', () => {
        const { skin, animations } = parseBvh(walkBvh(2, 60, 30));
        const yawOf = (clip: Animation, t: number) => {
            const ch = clip.channels.find(c => c.targetNodeIndex === 0 && c.targetPath === 'rotation')!;
            const f = vec3.transformQuat(vec3.create(), [0, 0, 1], sampleQuat(clip.samplers[ch.samplerIndex], t));
            return Math.atan2(f[0], f[2]) * 180 / Math.PI;
        };
        const flat = extractClip(animations[0], skin, { start: 0, end: 1, name: 'A', inPlace: 'average' });
        expect(yawOf(flat, 1)).toBeCloseTo(yawOf(flat, 0), 4);
        const kept = extractClip(animations[0], skin, { start: 0, end: 1, name: 'B', inPlace: 'average', keepYaw: true });
        expect(yawOf(kept, 1) - yawOf(kept, 0)).toBeCloseTo(30, 3);
    });
});

describe('extractClip and resampleClip', () => {
    it('re-keys at a steady rate and plays as the source does at those times', () => {
        const { animations } = parseBvh(walkBvh(2));
        const src = animations[0];
        const out = resampleClip(src, 30);
        expect(clipDuration(out)).toBeCloseTo(clipDuration(src), 9);
        for (const s of out.samplers) expect(s.input.length).toBe(61);
        const ch = src.channels.findIndex(c => c.targetPath === 'rotation' && c.targetNodeIndex === 4);
        const a = sampleQuat(src.samplers[src.channels[ch].samplerIndex], 0.7);
        const b = sampleQuat(out.samplers[out.channels[ch].samplerIndex], 0.7);
        expect(Math.abs(quat.dot(a, b))).toBeCloseTo(1, 6);
    });

    it('keeps the events and foot-lock windows inside the range, moved to the new clip\'s time', () => {
        const { skin, animations } = parseBvh(walkBvh(2));
        const src: Animation = { ...animations[0], events: [{ time: 0.1, name: 'early' }, { time: 0.8, name: 'step' }], footLocks: { 'foot.L': [[0.2, 0.6], [0.9, 1.4]] } };
        const out = extractClip(src, skin, { start: 0.5, end: 1.2, name: 'Cut', fps: 30 });
        expect(out.name).toBe('Cut');
        expect(out.events).toEqual([{ time: expect.closeTo(0.3, 9), name: 'step' }]);
        expect(out.footLocks!['foot.L'].map(s => s.map(v => +v.toFixed(6)))).toEqual([[0, 0.1], [0.4, 0.7]]);
        expect(clipDuration(out)).toBeCloseTo(0.7, 9);
    });
});

describe('face forward', () => {
    const PLACE = { heading: 133, x: -55, z: 186 };
    const yawOf = (clip: Animation, t: number) => {
        const ch = clip.channels.find(c => c.targetNodeIndex === 0 && c.targetPath === 'rotation')!;
        const f = vec3.transformQuat(vec3.create(), [0, 0, 1], sampleQuat(clip.samplers[ch.samplerIndex], t));
        return Math.atan2(f[0], f[2]) * 180 / Math.PI;
    };

    it('stands an in-place cut from anywhere in the take on the spot, facing forward', () => {
        const { skin, animations } = parseBvh(walkBvh(3, 60, 0, PLACE));
        const loop = extractClip(animations[0], skin, { start: 1.25, end: 2.25, name: 'Walk', inPlace: 'average', faceForward: true });
        const s = hipsTranslation(loop);
        for (const t of [0, 0.3, 0.7]) expect(yawOf(loop, t)).toBeCloseTo(0, 3);
        // Centred on its sway: the average spot is the origin, and the surge runs along forward (Z), not across.
        let mx = 0, mz = 0;
        for (let k = 0; k < 100; k++) { const p = sampleVec3(s as any, (k + 0.5) / 100); mx += p[0] / 100; mz += p[2] / 100; }
        expect(mx).toBeCloseTo(0, 3);
        expect(mz).toBeCloseTo(0, 1);
        for (const t of [0.1, 0.4, 0.8]) expect(sampleVec3(s as any, t)[0]).toBeCloseTo(0, 3);
        expect(sampleVec3(s as any, 0.5)[1]).toBeCloseTo(90, 6);
    });

    it('starts a travelling cut at the origin, facing and travelling forward', () => {
        const { skin, animations } = parseBvh(walkBvh(3, 60, 0, PLACE));
        const cut = extractClip(animations[0], skin, { start: 1, end: 2, name: 'Walk', faceForward: true });
        const s = hipsTranslation(cut);
        const p0 = sampleVec3(s as any, 0), p1 = sampleVec3(s as any, 1);
        expect(p0[0]).toBeCloseTo(0, 4);
        expect(p0[2]).toBeCloseTo(0, 4);
        expect(p1[0]).toBeCloseTo(0, 3);
        expect(p1[2] - p0[2]).toBeCloseTo(SPEED * STRIDE, 3);
        expect(yawOf(cut, 0)).toBeCloseTo(0, 3);
    });

    it('lines up a turning cut by its first frame, and leaves a clip already facing forward as it is', () => {
        const { skin, animations } = parseBvh(walkBvh(2, 60, 40, PLACE));
        const turn = extractClip(animations[0], skin, { start: 0.5, end: 1.5, name: 'Turn', inPlace: 'average', keepYaw: true, faceForward: true });
        expect(yawOf(turn, 0)).toBeCloseTo(0, 3);
        expect(yawOf(turn, 1)).toBeCloseTo(40, 2);

        const straight = parseBvh(walkBvh(1));
        const same = faceClipForward(straight.animations[0], straight.skin, { facing: 'start', position: 'start' });
        const a = hipsTranslation(straight.animations[0]), b = hipsTranslation(same);
        for (let k = 0; k < a.output.length; k++) expect(b.output[k]).toBeCloseTo(a.output[k], 4);
    });
});
