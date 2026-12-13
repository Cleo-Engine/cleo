/**
 * The face CONTROLS: the names everything that moves a face speaks (clips' curves, scripts' `face.set`, the
 * Sequencer, lip sync, capture). A face asset (faceDef.ts) binds each control to what makes it on a character: its
 * morphs, bone poses, or other controls. A control is only a name; the built-in ones come grouped, each with the
 * region of the face it moves (what speech, blinks and looks may override) and its mirror partner, and a face can
 * declare its own. Pure data.
 */

/** The part of the face a control moves: speech owns the mouth, blinks the eyes, the look the eyes' turn. */
export type FaceRegion = 'mouth' | 'jaw' | 'eyes' | 'look' | 'brows' | 'cheeks' | 'nose' | 'tongue' | 'other';
export const FACE_REGIONS: readonly FaceRegion[] = ['mouth', 'jaw', 'eyes', 'look', 'brows', 'cheeks', 'nose', 'tongue', 'other'];

/** How the controls are listed: the built-in groups, then a face's own. */
export type FaceGroup = 'expressions' | 'visemes' | 'eyes' | 'channels' | 'custom';

export interface FaceControlInfo {
    name: string;
    group: FaceGroup;
    region: FaceRegion;
    /** The control that is this one on the other side (`mouthSmileLeft` / `mouthSmileRight`). */
    mirror?: string;
}

/** The 52 standard facial channels. */
export const FACE_CHANNELS = [
    'browDownLeft', 'browDownRight', 'browInnerUp', 'browOuterUpLeft', 'browOuterUpRight',
    'cheekPuff', 'cheekSquintLeft', 'cheekSquintRight',
    'eyeBlinkLeft', 'eyeBlinkRight', 'eyeLookDownLeft', 'eyeLookDownRight', 'eyeLookInLeft', 'eyeLookInRight',
    'eyeLookOutLeft', 'eyeLookOutRight', 'eyeLookUpLeft', 'eyeLookUpRight', 'eyeSquintLeft', 'eyeSquintRight',
    'eyeWideLeft', 'eyeWideRight',
    'jawForward', 'jawLeft', 'jawOpen', 'jawRight',
    'mouthClose', 'mouthDimpleLeft', 'mouthDimpleRight', 'mouthFrownLeft', 'mouthFrownRight', 'mouthFunnel',
    'mouthLeft', 'mouthLowerDownLeft', 'mouthLowerDownRight', 'mouthPressLeft', 'mouthPressRight', 'mouthPucker',
    'mouthRight', 'mouthRollLower', 'mouthRollUpper', 'mouthShrugLower', 'mouthShrugUpper', 'mouthSmileLeft',
    'mouthSmileRight', 'mouthStretchLeft', 'mouthStretchRight', 'mouthUpperUpLeft', 'mouthUpperUpRight',
    'noseSneerLeft', 'noseSneerRight', 'tongueOut',
] as const;

/** The 15 visemes, the mouth shapes speech is made of; their controls are `viseme_<name>`. */
export const VISEMES = ['sil', 'PP', 'FF', 'TH', 'DD', 'kk', 'CH', 'SS', 'nn', 'RR', 'aa', 'E', 'I', 'O', 'U'] as const;
export const VISEME_CONTROLS: readonly string[] = VISEMES.map(v => `viseme_${v}`);

export const EXPRESSION_CONTROLS = ['happy', 'sad', 'angry', 'surprised', 'relaxed'] as const;
export const BLINK_CONTROLS = ['blink', 'blinkLeft', 'blinkRight'] as const;
export const LOOK_CONTROLS = ['lookUp', 'lookDown', 'lookLeft', 'lookRight'] as const;
export const EYE_CONTROLS: readonly string[] = [...BLINK_CONTROLS, ...LOOK_CONTROLS];

/** The built-in controls, by group, in the order they are listed. */
export const FACE_CONTROL_GROUPS: readonly { group: Exclude<FaceGroup, 'custom'>; controls: readonly string[] }[] = [
    { group: 'expressions', controls: EXPRESSION_CONTROLS },
    { group: 'visemes', controls: VISEME_CONTROLS },
    { group: 'eyes', controls: EYE_CONTROLS },
    { group: 'channels', controls: FACE_CHANNELS },
];

function channelRegion(name: string): FaceRegion {
    if (name.startsWith('brow')) return 'brows';
    if (name.startsWith('cheek')) return 'cheeks';
    if (name.startsWith('eyeLook')) return 'look';
    if (name.startsWith('eye')) return 'eyes';
    if (name.startsWith('jaw')) return 'jaw';
    if (name.startsWith('nose')) return 'nose';
    if (name.startsWith('tongue')) return 'tongue';
    return 'mouth';
}

function sidePartner(name: string, all: ReadonlySet<string>): string | undefined {
    const swap = name.endsWith('Left') ? name.slice(0, -4) + 'Right' : name.endsWith('Right') ? name.slice(0, -5) + 'Left' : null;
    return swap && all.has(swap) ? swap : undefined;
}

const BUILTIN = (() => {
    const all = new Set<string>(FACE_CONTROL_GROUPS.flatMap(g => g.controls));
    const out = new Map<string, FaceControlInfo>();
    for (const { group, controls } of FACE_CONTROL_GROUPS) {
        for (const name of controls) {
            const region: FaceRegion = group === 'visemes' ? 'mouth'
                : group === 'expressions' ? 'other'
                : group === 'eyes' ? ((BLINK_CONTROLS as readonly string[]).includes(name) ? 'eyes' : 'look')
                : channelRegion(name);
            const mirror = sidePartner(name, all);
            out.set(name, { name, group, region, ...(mirror ? { mirror } : {}) });
        }
    }
    return out;
})();

/** The built-in controls by name. */
export const BUILTIN_FACE_CONTROLS: ReadonlyMap<string, FaceControlInfo> = BUILTIN;

/** A control a face declares for itself (`snarl`, `tongueCurl`, a generator's own shapes). */
export interface FaceCustomControl {
    name: string;
    region: FaceRegion;
    mirror?: string;
}

/** What a control is: a built-in one, or one of `custom`. Null for a name neither knows. */
export function faceControlInfo(name: string, custom?: readonly FaceCustomControl[]): FaceControlInfo | null {
    const builtin = BUILTIN.get(name);
    if (builtin) return builtin;
    const own = custom?.find(c => c.name === name);
    return own ? { name: own.name, group: 'custom', region: own.region, ...(own.mirror ? { mirror: own.mirror } : {}) } : null;
}

/** Whether a string can name a control: letters, digits, `_`, `-` and `.`-free (a curve path splits at dots). */
export function isControlName(name: string): boolean {
    return /^[A-Za-z_][A-Za-z0-9_\-]*$/.test(name);
}
