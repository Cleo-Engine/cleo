import { describe, it, expect } from 'vitest';
import { quat } from 'gl-matrix';
import { compileFace, createFaceOutput, DEFAULT_WRINKLE_REGIONS, flattenFace, parseFaceDef, parseFaceWrinkles, wrinkleWeights, type FaceDef } from '../src/animation/face/faceDef';
import { faceControlInfo, FACE_CONTROL_GROUPS } from '../src/animation/face/faceControls';
import { FaceLibrary } from '../src/animation/face/faceLibrary';
import { STANDARD_FACE_ID } from '../src/animation/face/faceAuto';

// A face binds the controls to what makes them on one kind of head: morphs by name, bone poses, other controls;
// shaped by response curves, extended by other faces, resolved through the library.

const face = (id: string, controls: FaceDef['controls'], extra: Partial<FaceDef> = {}): FaceDef => ({ version: 2, id, name: id, controls, ...extra });
const run = (def: FaceDef, values: Record<string, number>) => compileFace(def).evaluate(new Map(Object.entries(values)), createFaceOutput());

describe('face controls', () => {
    it('know their group, region and mirror partner, and a face\'s own controls', () => {
        expect(faceControlInfo('mouthSmileLeft')).toEqual({ name: 'mouthSmileLeft', group: 'channels', region: 'mouth', mirror: 'mouthSmileRight' });
        expect(faceControlInfo('eyeLookInLeft')!.region).toBe('look');
        expect(faceControlInfo('blink')!.region).toBe('eyes');
        expect(faceControlInfo('viseme_aa')!.region).toBe('mouth');
        expect(faceControlInfo('lookLeft')!.mirror).toBe('lookRight');
        expect(faceControlInfo('snarl')).toBeNull();
        expect(faceControlInfo('snarl', [{ name: 'snarl', region: 'nose' }])).toEqual({ name: 'snarl', group: 'custom', region: 'nose' });
        expect(FACE_CONTROL_GROUPS.reduce((n, g) => n + g.controls.length, 0)).toBe(5 + 15 + 7 + 52);
    });
});

describe('parseFaceDef', () => {
    it('reads a face back, dropping what is not one', () => {
        const def = parseFaceDef({
            id: 'f', name: 'F', extends: 'base',
            controls: {
                happy: { morphs: [['smile', 0.8], ['bad'], [1, 2]], response: { keys: [{ t: 0, v: 0 }, { t: 1, v: 1 }] }, overrides: { blink: 'block', mouth: 'nope' } },
                sad: { morphs: [['frown', 1]], response: { keys: [{ t: 0, v: 0 }] } },
                'bad.name': { morphs: [['x', 1]] },
                jaw: { poses: [{ bones: [{ bone: 'Jaw', rotation: [0, 0, 0.1, 0.995] }, { bone: 'Nothing' }], weight: 0.5 }] },
            },
            custom: [{ name: 'snarl', region: 'nose' }, { name: 'happy', region: 'mouth' }, { name: 'odd', region: 'elbow' }],
            look: { gaze: 'bones', follow: 2, bones: { head: 'Skull', eyeLeft: 3 }, limits: { yaw: 200 } },
            life: { blink: false, every: [0, 1] },
        })!;
        expect(def.extends).toBe('base');
        expect(def.controls.happy.morphs).toEqual([['smile', 0.8]]);
        expect(def.controls.happy.response!.keys.length).toBe(2);
        expect(def.controls.happy.overrides).toEqual({ blink: 'block' });
        expect(def.controls.sad.response).toBeUndefined();
        expect(def.controls['bad.name']).toBeUndefined();
        expect(def.controls.jaw.poses).toEqual([{ bones: [{ bone: 'Jaw', rotation: [0, 0, 0.1, 0.995] }], weight: 0.5 }]);
        expect(def.custom).toEqual([{ name: 'snarl', region: 'nose' }, { name: 'odd', region: 'other' }]);
        expect(def.look).toEqual({ gaze: 'bones', follow: 1, bones: { head: 'Skull' }, limits: { yaw: 90 } });
        expect(def.life).toEqual({ blink: false, every: [0.2, 1] });
        expect(parseFaceDef({ controls: {} })).toBeNull();
    });
});

describe('extending', () => {
    it('replaces a base\'s controls whole, joins custom controls and merges look and life field by field', () => {
        const base = face('base', { happy: { morphs: [['smile', 1]] }, jawOpen: { morphs: [['jaw', 1]] } },
            { custom: [{ name: 'snarl', region: 'nose' }], look: { follow: 0.2, bones: { head: 'Head' } }, life: { blink: false } });
        const npc = face('npc', { happy: { morphs: [['grin', 0.5]] } }, { extends: 'base', look: { bones: { eyeLeft: 'L' } } });
        const flat = flattenFace(npc, id => (id === 'base' ? base : null));
        expect(flat.controls).toEqual({ happy: { morphs: [['grin', 0.5]] }, jawOpen: { morphs: [['jaw', 1]] } });
        expect(flat.custom).toEqual([{ name: 'snarl', region: 'nose' }]);
        expect(flat.look).toEqual({ follow: 0.2, bones: { head: 'Head', eyeLeft: 'L' } });
        expect(flat.life).toEqual({ blink: false });
    });

    it('stops at a loop or a missing base', () => {
        const a = face('a', { x: {} }, { extends: 'b' }), b = face('b', { y: {} }, { extends: 'a' });
        expect(Object.keys(flattenFace(a, id => ({ a, b } as Record<string, FaceDef>)[id]).controls).sort()).toEqual(['x', 'y']);
        expect(flattenFace(face('c', { z: {} }, { extends: 'gone' }), () => null).controls).toEqual({ z: {} });
    });
});

describe('evaluating', () => {
    it('sums morph weights through composites, each control shaped by its response', () => {
        const def = face('f', {
            happy: { controls: [['smileL', 0.8], ['smileR', 0.8]] },
            smileL: { morphs: [['Smile_L', 1]] },
            // Linear pieces: slope 0.5 to the middle, 1.5 after it.
            smileR: { morphs: [['Smile_R', 1]], response: { keys: [{ t: 0, v: 0, outTangent: 0.5 }, { t: 0.5, v: 0.25, inTangent: 0.5, outTangent: 1.5 }, { t: 1, v: 1, inTangent: 1.5 }] } },
            jawOpen: { morphs: [['Jaw', 1], ['Beard_Jaw', 0.5]] },
        });
        const out = run(def, { happy: 0.5, jawOpen: 0.2 });
        expect(out.morphs.get('Smile_L')).toBeCloseTo(0.4);
        expect(out.morphs.get('Smile_R')).toBeCloseTo(0.2);          // 0.4 in, through the curve
        expect(out.morphs.get('Jaw')).toBeCloseTo(0.2);
        expect(out.morphs.get('Beard_Jaw')).toBeCloseTo(0.1);
        // A control driven from two places adds up (and stays within 0..1 before its bindings).
        const both = run(def, { happy: 1, smileL: 0.5 });
        expect(both.morphs.get('Smile_L')).toBeCloseTo(1);
    });

    it('cuts a loop of composites where it closes, and says so', () => {
        const compiled = compileFace(face('f', { a: { controls: [['b', 1]], morphs: [['A', 1]] }, b: { controls: [['a', 1]], morphs: [['B', 1]] } }));
        expect(compiled.cycles.length).toBe(1);
        const out = compiled.evaluate(new Map([['a', 1]]), createFaceOutput());
        expect(out.morphs.get('A')).toBe(1);
        expect(out.morphs.get('B')).toBe(1);
    });

    it('poses bones, the rotation a part of the way at a part of the weight', () => {
        const turn = quat.setAxisAngle(quat.create(), [1, 0, 0], Math.PI / 4);
        const def = face('f', { jawOpen: { poses: [{ bones: [{ bone: 'Jaw', rotation: [...turn] as [number, number, number, number], translation: [0, -0.02, 0] }], weight: 1 }] } });
        const out = run(def, { jawOpen: 0.5 });
        const jaw = out.bones.get('Jaw')!;
        expect(quat.getAxisAngle([0, 0, 0], jaw.rotation)).toBeCloseTo(Math.PI / 8, 5);
        expect(jaw.translation[1]).toBeCloseTo(-0.01);
        expect(compileFace(def).boneNames.has('Jaw')).toBe(true);
    });
});

describe('FaceLibrary', () => {
    it('makes the Standard face from the morphs a character has, and a face extending it too', () => {
        const lib = new FaceLibrary();
        const std = lib.resolve(STANDARD_FACE_ID, ['jawOpen', 'mouthSmileLeft', 'mouthSmileRight', 'cheekSquintLeft', 'cheekSquintRight'])!;
        expect(std.controls.has('jawOpen')).toBe(true);
        expect(std.controls.has('happy')).toBe(true);
        expect(lib.resolve(null, ['knee.L'])!.controls.size).toBe(0);
        lib.upsert(face('mine', { happy: { morphs: [['Grin', 1]] } }, { extends: STANDARD_FACE_ID }));
        const mine = lib.resolve('mine', ['jawOpen', 'Grin'])!;
        expect(mine.def.controls.happy).toEqual({ morphs: [['Grin', 1]] });
        expect(mine.controls.has('jawOpen')).toBe(true);
        expect(lib.resolve('gone')).toBeNull();
    });

    it('resolves again after a change', () => {
        const lib = new FaceLibrary();
        lib.upsert(face('a', { x: { morphs: [['X', 1]] } }));
        const v = lib.version;
        const first = lib.resolve('a')!;
        expect(lib.resolve('a')).toBe(first);
        lib.upsert(face('a', { x: { morphs: [['Y', 1]] } }));
        expect(lib.version).toBeGreaterThan(v);
        expect(lib.resolve('a')!.morphNames.has('Y')).toBe(true);
    });
});

describe('wrinkle maps', () => {
    it('keeps a wrinkled normal map with up to four regions, and the default regions when none are named', () => {
        expect(parseFaceWrinkles({ mask: 'm' })).toBeUndefined();
        const w = parseFaceWrinkles({ normal: 'n', regions: [['browInnerUp', 3], [], ['eyeSquintLeft'], [], ['extra']], strength: 5 })!;
        expect(w).toEqual({ normal: 'n', regions: [['browInnerUp'], [], ['eyeSquintLeft'], []], strength: 2 });
        expect(parseFaceWrinkles({ normal: 'n' })!.regions).toEqual(DEFAULT_WRINKLE_REGIONS.map(r => [...r]));
        expect(parseFaceDef({ version: 2, id: 'f', name: 'F', controls: {}, wrinkles: { normal: 'n', base: 'b' } })!.wrinkles?.base).toBe('b');
    });

    it('weighs each region by the sum of its controls, times the strength', () => {
        const w = parseFaceWrinkles({ normal: 'n', regions: [['a', 'b'], ['c']], strength: 0.5 })!;
        const values: Record<string, number> = { a: 0.6, b: 0.8, c: 0.4 };
        expect(wrinkleWeights(w, c => values[c] ?? 0)).toEqual([0.7, 0.2, 0, 0]);
    });

    it('a face extending another takes its wrinkles unless it has its own', () => {
        const base: FaceDef = { version: 2, id: 'base', name: 'Base', controls: {}, wrinkles: { normal: 'n', regions: [['a']] } };
        const child: FaceDef = { version: 2, id: 'child', name: 'Child', controls: {}, extends: 'base' };
        expect(flattenFace(child, id => (id === 'base' ? base : null)).wrinkles?.normal).toBe('n');
        const own: FaceDef = { ...child, wrinkles: { normal: 'm', regions: [['b']] } };
        expect(flattenFace(own, id => (id === 'base' ? base : null)).wrinkles?.normal).toBe('m');
    });
});
