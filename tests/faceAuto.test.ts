import { describe, it, expect } from 'vitest';
import { controlOfMorph, faceBonesOf, faceFit, faceFromMorphNames } from '../src/animation/face/faceAuto';
import { FACE_CHANNELS } from '../src/animation/face/faceControls';

// Faces from names: the control a morph's name gives, a face made from a head's morph names (one standard made
// from another where the names give it no control of its own), and the head and eye bones among bone names.

describe('controlOfMorph', () => {
    it('reads the standard channels under any prefix, side words included', () => {
        expect(controlOfMorph('jawOpen')).toBe('jawOpen');
        expect(controlOfMorph('JawOpen')).toBe('jawOpen');
        expect(controlOfMorph('AK_25_JawOpen')).toBe('jawOpen');
        expect(controlOfMorph('AK_09_EyeBlinkLeft')).toBe('eyeBlinkLeft');
        expect(controlOfMorph('blendShape1.mouthSmileRight')).toBe('mouthSmileRight');
        expect(controlOfMorph('Mouth_Smile_L')).toBe('mouthSmileLeft');
        expect(controlOfMorph('Eye_Blink_R')).toBe('eyeBlinkRight');
    });

    it('reads visemes by their names, vowels and articulations', () => {
        expect(controlOfMorph('viseme_aa')).toBe('viseme_aa');
        expect(controlOfMorph('AA_VI_10_aa')).toBe('viseme_aa');
        expect(controlOfMorph('AA_VI_06_CH')).toBe('viseme_CH');
        expect(controlOfMorph('AA_VI_11_E')).toBe('viseme_E');
        expect(controlOfMorph('vrc.v_oh')).toBe('viseme_O');
        expect(controlOfMorph('Fcl_MTH_A')).toBe('viseme_aa');
        expect(controlOfMorph('ou')).toBe('viseme_U');
        expect(controlOfMorph('V_Explosive')).toBe('viseme_PP');
        expect(controlOfMorph('V_Tight_O')).toBe('viseme_U');
    });

    it('reads blinks, looks and whole-face expressions', () => {
        expect(controlOfMorph('blink')).toBe('blink');
        expect(controlOfMorph('blinkLeft')).toBe('blinkLeft');
        expect(controlOfMorph('Fcl_EYE_Close_R')).toBe('blinkRight');
        expect(controlOfMorph('lookUp')).toBe('lookUp');
        expect(controlOfMorph('happy')).toBe('happy');
        expect(controlOfMorph('Fcl_ALL_Joy')).toBe('happy');
        expect(controlOfMorph('Fcl_ALL_Sorrow')).toBe('sad');
    });

    it('leaves alone what is not a face control', () => {
        for (const name of ['0_12', 'knee.L', 'shoulder.R', 'SR_05_Eye_Left_Blink', 'Fcl_MTH_Joy', 'HB_07_MouthSmile'])
            expect(controlOfMorph(name), name).toBeNull();
    });
});

describe('faceFromMorphNames', () => {
    const prefixed = FACE_CHANNELS.map((c, i) => `AK_${String(i + 1).padStart(2, '0')}_${c[0].toUpperCase()}${c.slice(1)}`);

    it('binds every standard channel, and makes expressions, visemes, blinks and looks from them as composites', () => {
        const face = faceFromMorphNames(prefixed, 'head', 'Head')!;
        expect(face.id).toBe('head');
        expect(face.controls.jawOpen.morphs).toEqual([['AK_25_JawOpen', 1]]);
        expect(face.controls.blink.controls).toEqual([['eyeBlinkLeft', 1], ['eyeBlinkRight', 1]]);
        expect(face.controls.lookLeft.controls).toEqual([['eyeLookOutLeft', 1], ['eyeLookInRight', 1]]);
        expect(face.controls.happy.controls!.length).toBe(6);
        expect(face.controls.viseme_aa.controls![0]).toEqual(['jawOpen', 0.7]);
        expect(face.controls.viseme_sil).toBeUndefined();
    });

    it('prefers a control\'s own morph to one made from the channels', () => {
        const face = faceFromMorphNames([...prefixed, 'AA_VI_10_aa', 'happy'])!;
        expect(face.controls.viseme_aa).toEqual({ morphs: [['AA_VI_10_aa', 1]] });
        expect(face.controls.happy).toEqual({ morphs: [['happy', 1]] });
    });

    it('makes a control only from most of its recipe, and nothing from morphs that are not a face', () => {
        const face = faceFromMorphNames(['jawOpen', 'mouthLowerDownLeft'])!;
        expect(face.controls.viseme_aa.controls).toEqual([['jawOpen', 0.7], ['mouthLowerDownLeft', 0.3]]);   // 2 of 3
        expect(face.controls.viseme_DD).toBeUndefined();                       // 1 of 3
        expect(face.controls.surprised).toBeUndefined();                       // 1 of 6
        expect(faceFromMorphNames(['0_0', '0_1', 'knee.L'])).toBeNull();
    });

    it('measures how well a face fits another head, both ways', () => {
        const face = faceFromMorphNames(prefixed)!;
        expect(faceFit(face, prefixed)).toEqual({ covered: 1, present: 1 });
        expect(faceFit(face, [...prefixed, 'Hat_Brim'])).toEqual({ covered: 1, present: 1 });   // not face-like: ignored
        expect(faceFit(face, FACE_CHANNELS).covered).toBe(0);                // the same face, other names
        expect(faceFit(face, prefixed.slice(0, 26)).present).toBeCloseTo(0.5, 1);
        expect(faceFit(face, ['knee.L'])).toEqual({ covered: 0, present: 0 });
    });
});

describe('faceBonesOf', () => {
    const bones = (...names: string[]) => faceBonesOf(names.map((n, i) => [i, n] as [number, string]));

    it('finds the head and the eyes under the usual ways of naming them', () => {
        expect(bones('Hips', 'Neck', 'Head', 'HeadTop_End', 'Eye_L', 'Eye_R')).toEqual({ head: 2, eyeLeft: 4, eyeRight: 5 });
        expect(bones('Root01 Neck', 'Root01 Head', 'Root01 LEye', 'Root01 REye', 'Root01 LEyeBlinkTop', 'Root01 REyeBlinkBottom'))
            .toEqual({ head: 1, eyeLeft: 2, eyeRight: 3 });
        expect(bones('rig:Head', 'rig:LeftEye', 'rig:RightEye')).toEqual({ head: 0, eyeLeft: 1, eyeRight: 2 });
        expect(bones('Base_Head', 'Base_L_Eye', 'Base_R_Eye', 'Base_L_Eyelid')).toEqual({ head: 0, eyeLeft: 1, eyeRight: 2 });
        expect(bones('head', 'eyeball.L', 'eyeball.R', 'eye_lid.L')).toEqual({ head: 0, eyeLeft: 1, eyeRight: 2 });
    });

    it('takes no lid, lash, brow or end for an eye, and a name over the names', () => {
        expect(bones('Head', 'L_Eye_End', 'LeftEyeBrow', 'Eye_L_Lash')).toEqual({ head: 0 });
        expect(faceBonesOf([[0, 'Skull'], [1, 'Ball_L'], [2, 'Ball_R']], { head: 'Skull', eyeLeft: 'Ball_L', eyeRight: 'Ball_R' }))
            .toEqual({ head: 0, eyeLeft: 1, eyeRight: 2 });
    });
});
