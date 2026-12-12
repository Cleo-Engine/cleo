import { describe, it, expect } from 'vitest';
import { FACE_CHANNELS, autoFaceProfile, faceBonesOf, faceMorphWeights, parseFaceProfile, slotOfMorph } from '../src/animation/faceProfile';

// A face is driven by SLOT (happy, viseme_aa, blink, jawOpen) and each character's profile binds the slots to its own
// morphs, so the same script, blink or lip sync works whatever the morphs are called.

describe('slotOfMorph', () => {
    it('reads the standard channels under any prefix, side words included', () => {
        expect(slotOfMorph('jawOpen')).toBe('jawOpen');
        expect(slotOfMorph('JawOpen')).toBe('jawOpen');
        expect(slotOfMorph('AK_25_JawOpen')).toBe('jawOpen');
        expect(slotOfMorph('AK_09_EyeBlinkLeft')).toBe('eyeBlinkLeft');
        expect(slotOfMorph('blendShape1.mouthSmileRight')).toBe('mouthSmileRight');
        expect(slotOfMorph('Mouth_Smile_L')).toBe('mouthSmileLeft');
        expect(slotOfMorph('Eye_Blink_R')).toBe('eyeBlinkRight');
    });

    it('reads visemes by their names, vowels and articulations', () => {
        expect(slotOfMorph('viseme_aa')).toBe('viseme_aa');
        expect(slotOfMorph('AA_VI_10_aa')).toBe('viseme_aa');
        expect(slotOfMorph('AA_VI_06_CH')).toBe('viseme_CH');
        expect(slotOfMorph('AA_VI_11_E')).toBe('viseme_E');
        expect(slotOfMorph('vrc.v_oh')).toBe('viseme_O');
        expect(slotOfMorph('Fcl_MTH_A')).toBe('viseme_aa');
        expect(slotOfMorph('ou')).toBe('viseme_U');
        expect(slotOfMorph('V_Explosive')).toBe('viseme_PP');
        expect(slotOfMorph('V_Tight_O')).toBe('viseme_U');
    });

    it('reads blinks, looks and whole-face expressions', () => {
        expect(slotOfMorph('blink')).toBe('blink');
        expect(slotOfMorph('blinkLeft')).toBe('blinkLeft');
        expect(slotOfMorph('Fcl_EYE_Close_R')).toBe('blinkRight');
        expect(slotOfMorph('lookUp')).toBe('lookUp');
        expect(slotOfMorph('happy')).toBe('happy');
        expect(slotOfMorph('Fcl_ALL_Joy')).toBe('happy');
        expect(slotOfMorph('Fcl_ALL_Sorrow')).toBe('sad');
    });

    it('leaves alone what is not a face slot', () => {
        for (const name of ['0_12', 'knee.L', 'shoulder.R', 'SR_05_Eye_Left_Blink', 'Fcl_MTH_Joy', 'HB_07_MouthSmile'])
            expect(slotOfMorph(name), name).toBeNull();
    });
});

describe('autoFaceProfile', () => {
    const prefixed = FACE_CHANNELS.map((c, i) => `AK_${String(i + 1).padStart(2, '0')}_${c[0].toUpperCase()}${c.slice(1)}`);

    it('binds every standard channel, and makes expressions, visemes, blinks and looks from them', () => {
        const profile = autoFaceProfile(prefixed)!;
        expect(profile.slots.jawOpen.morphs).toEqual([['AK_25_JawOpen', 1]]);
        expect(profile.slots.blink.morphs.map(m => m[0])).toEqual(['AK_09_EyeBlinkLeft', 'AK_10_EyeBlinkRight']);
        expect(profile.slots.lookLeft.morphs.map(m => m[0])).toEqual(['AK_15_EyeLookOutLeft', 'AK_14_EyeLookInRight']);
        expect(profile.slots.happy.morphs.length).toBe(6);
        expect(profile.slots.viseme_aa.morphs[0]).toEqual(['AK_25_JawOpen', 0.7]);
        expect(profile.slots.viseme_sil).toBeUndefined();
    });

    it('prefers a slot\'s own morph to one made from the channels', () => {
        const profile = autoFaceProfile([...prefixed, 'AA_VI_10_aa', 'happy'])!;
        expect(profile.slots.viseme_aa.morphs).toEqual([['AA_VI_10_aa', 1]]);
        expect(profile.slots.happy.morphs).toEqual([['happy', 1]]);
    });

    it('makes a slot only from most of its recipe, and nothing from morphs that are not a face', () => {
        const profile = autoFaceProfile(['jawOpen', 'mouthLowerDownLeft'])!;
        expect(profile.slots.viseme_aa.morphs).toEqual([['jawOpen', 0.7], ['mouthLowerDownLeft', 0.3]]);   // 2 of 3
        expect(profile.slots.viseme_DD).toBeUndefined();                       // 1 of 3
        expect(profile.slots.surprised).toBeUndefined();                       // 1 of 6
        expect(autoFaceProfile(['0_0', '0_1', 'knee.L'])).toBeNull();
    });
});

describe('face profile data', () => {
    it('sums the morph weights the slots ask for', () => {
        const profile = autoFaceProfile(['mouthSmileLeft', 'mouthSmileRight', 'cheekSquintLeft', 'cheekSquintRight', 'jawOpen'])!;
        const weights = faceMorphWeights(profile, new Map([['happy', 0.5], ['jawOpen', 0.2]]));
        expect(weights.get('mouthSmileLeft')).toBeCloseTo(0.4);
        expect(weights.get('jawOpen')).toBeCloseTo(0.2);
    });

    it('reads saved data back, dropping what is not a binding', () => {
        const profile = parseFaceProfile({ slots: { happy: { morphs: [['smile', 0.8], ['bad'], [1, 2]] }, x: {} }, life: { blink: false } })!;
        expect(profile.slots).toEqual({ happy: { morphs: [['smile', 0.8]] } });
        expect(profile.life).toEqual({ blink: false });
        expect(parseFaceProfile(null)).toBeNull();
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

    it('keeps the gaze, head follow and bones of a saved profile', () => {
        const p = parseFaceProfile({ version: 1, slots: {}, gaze: 'morphs', headFollow: 2, bones: { head: 'Skull', eyeLeft: 7 } })!;
        expect(p.gaze).toBe('morphs');
        expect(p.headFollow).toBe(1);
        expect(p.bones).toEqual({ head: 'Skull' });
        expect(parseFaceProfile({ version: 1, slots: {}, gaze: 'sideways' })!.gaze).toBeUndefined();
    });
});
