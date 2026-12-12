/**
 * A character's face as named SLOTS — expressions, visemes, blinks and looks, and the 52 standard facial channels —
 * each bound to the morphs that make it on this character. What drives a face (a script's `face.set('happy')`, the
 * blinking and eye darts of `FaceController`, lip sync) names slots, so it works on any character whose profile
 * binds them, whatever its morphs are called.
 *
 * {@link autoFaceProfile} builds a profile from a mesh's morph names: the standard channel names (`jawOpen`,
 * `eyeBlinkLeft`, with or without a numbered prefix, a `blendShape1.` prefix or `_L`/`_R` sides), the common viseme
 * and vowel names, and expression names; a slot the names do not give directly is made from the channels when the
 * character has them (a smile from the mouth-smile and cheek-squint channels, a viseme from the jaw and lips). Pure
 * data: no GPU, no scene.
 */

/** The 52 standard facial channels (ARKit blendshape names). */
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

/** The 15 visemes, the mouth shapes speech is made of, as slot names (`viseme_aa`). */
export const VISEMES = ['sil', 'PP', 'FF', 'TH', 'DD', 'kk', 'CH', 'SS', 'nn', 'RR', 'aa', 'E', 'I', 'O', 'U'] as const;
export const VISEME_SLOTS = VISEMES.map(v => `viseme_${v}`);

export const EXPRESSION_SLOTS = ['happy', 'sad', 'angry', 'surprised', 'relaxed'] as const;
export const EYE_SLOTS = ['blink', 'blinkLeft', 'blinkRight', 'lookUp', 'lookDown', 'lookLeft', 'lookRight'] as const;

/** Every slot, in the order a profile lists them, by group. */
export const FACE_SLOT_GROUPS: readonly { group: 'expressions' | 'visemes' | 'eyes' | 'channels'; slots: readonly string[] }[] = [
    { group: 'expressions', slots: EXPRESSION_SLOTS },
    { group: 'visemes', slots: VISEME_SLOTS },
    { group: 'eyes', slots: EYE_SLOTS },
    { group: 'channels', slots: FACE_CHANNELS },
];

/** What one slot moves: morphs by name, each at its weight when the slot is at 1. */
export interface FaceBinding {
    morphs: [name: string, weight: number][];
}

/** A character's face: its slots' bindings, and what moves it on its own. */
export interface FaceProfile {
    version: 1;
    slots: Record<string, FaceBinding>;
    /** The blinking and the eye darts of a living face. Each on unless set false. */
    life?: { blink?: boolean; eyes?: boolean };
    /**
     * What turns the eyes: their BONES, or the look slots' MORPHS. Absent: the bones when the skeleton has eye
     * bones, else the morphs.
     */
    gaze?: 'bones' | 'morphs';
    /** How much of a look the head turns, 0..1 (default {@link DEFAULT_HEAD_FOLLOW}); the eyes turn the rest. */
    headFollow?: number;
    /** The bones a look turns, by name, where their names do not say it themselves ({@link faceBonesOf}). */
    bones?: { head?: string; eyeLeft?: string; eyeRight?: string };
}

/** How much of a look the head takes when the profile does not say. */
export const DEFAULT_HEAD_FOLLOW = 0.35;

/** Slots made from the standard channels, for a character that has them and no morph of the slot's own. */
const RECIPES: Record<string, Record<string, number>> = {
    happy: { mouthSmileLeft: 0.8, mouthSmileRight: 0.8, cheekSquintLeft: 0.5, cheekSquintRight: 0.5, eyeSquintLeft: 0.3, eyeSquintRight: 0.3 },
    sad: { mouthFrownLeft: 0.7, mouthFrownRight: 0.7, browInnerUp: 0.7, mouthShrugLower: 0.3 },
    angry: { browDownLeft: 0.9, browDownRight: 0.9, noseSneerLeft: 0.4, noseSneerRight: 0.4, mouthPressLeft: 0.4, mouthPressRight: 0.4, eyeSquintLeft: 0.3, eyeSquintRight: 0.3 },
    surprised: { browInnerUp: 0.8, browOuterUpLeft: 0.7, browOuterUpRight: 0.7, eyeWideLeft: 0.7, eyeWideRight: 0.7, jawOpen: 0.35 },
    relaxed: { mouthSmileLeft: 0.35, mouthSmileRight: 0.35, eyeSquintLeft: 0.2, eyeSquintRight: 0.2 },
    blink: { eyeBlinkLeft: 1, eyeBlinkRight: 1 },
    blinkLeft: { eyeBlinkLeft: 1 },
    blinkRight: { eyeBlinkRight: 1 },
    lookUp: { eyeLookUpLeft: 1, eyeLookUpRight: 1 },
    lookDown: { eyeLookDownLeft: 1, eyeLookDownRight: 1 },
    // The character's own left: its left eye turns out, its right eye in.
    lookLeft: { eyeLookOutLeft: 1, eyeLookInRight: 1 },
    lookRight: { eyeLookInLeft: 1, eyeLookOutRight: 1 },
    viseme_sil: {},
    viseme_PP: { mouthPressLeft: 0.6, mouthPressRight: 0.6, mouthRollLower: 0.3, mouthRollUpper: 0.3 },
    viseme_FF: { mouthRollLower: 0.6, mouthUpperUpLeft: 0.3, mouthUpperUpRight: 0.3, jawOpen: 0.1 },
    viseme_TH: { jawOpen: 0.2, tongueOut: 0.4 },
    viseme_DD: { jawOpen: 0.25, mouthStretchLeft: 0.2, mouthStretchRight: 0.2 },
    viseme_kk: { jawOpen: 0.3, mouthStretchLeft: 0.3, mouthStretchRight: 0.3 },
    viseme_CH: { jawOpen: 0.2, mouthFunnel: 0.5, mouthPucker: 0.2 },
    viseme_SS: { jawOpen: 0.1, mouthStretchLeft: 0.4, mouthStretchRight: 0.4 },
    viseme_nn: { jawOpen: 0.2, mouthClose: 0.2 },
    viseme_RR: { jawOpen: 0.2, mouthFunnel: 0.4, mouthPucker: 0.3 },
    viseme_aa: { jawOpen: 0.7, mouthLowerDownLeft: 0.3, mouthLowerDownRight: 0.3 },
    viseme_E: { jawOpen: 0.35, mouthStretchLeft: 0.5, mouthStretchRight: 0.5 },
    viseme_I: { jawOpen: 0.2, mouthSmileLeft: 0.4, mouthSmileRight: 0.4, mouthStretchLeft: 0.3, mouthStretchRight: 0.3 },
    viseme_O: { jawOpen: 0.45, mouthFunnel: 0.7 },
    viseme_U: { jawOpen: 0.2, mouthPucker: 0.9 },
};

/** A name's words, lower case: split at separators and between a lower-case letter and an upper-case one. */
function wordsOf(name: string): string[] {
    return name.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
}

const SIDE: Record<string, 'left' | 'right'> = { l: 'left', left: 'left', r: 'right', right: 'right' };
const CHANNEL_KEY = new Map<string, string>(FACE_CHANNELS.map(c => [c.toLowerCase(), c]));
const VISEME_KEY = new Map<string, string>(VISEMES.map(v => [v.toLowerCase(), v]));
/** Vowel morphs (one per vowel) as visemes. */
const VOWELS: Record<string, string> = { a: 'aa', aa: 'aa', ih: 'I', i: 'I', ou: 'U', u: 'U', ee: 'E', e: 'E', oh: 'O', o: 'O' };
/** Visemes named by the sound's articulation. */
const ARTICULATIONS: Record<string, string> = {
    explosive: 'PP', dentallip: 'FF', tongueout: 'TH', tongueup: 'DD', tongueraise: 'kk', affricate: 'CH',
    lipopen: 'SS', tonguenarrow: 'RR', open: 'aa', wide: 'E', tight: 'O', tighto: 'U',
};
const EXPRESSION_WORDS: Record<string, string> = {
    happy: 'happy', joy: 'happy', sad: 'sad', sorrow: 'sad', angry: 'angry', surprised: 'surprised', surprise: 'surprised',
    relaxed: 'relaxed', fun: 'relaxed',
};

/**
 * The slot a morph name gives directly, or null: a standard channel (any prefix of words dropped, a trailing side
 * word read as Left/Right), a viseme (`viseme_aa`, `v_aa`, a numbered `vi` group, a vowel of a mouth group, an
 * articulation name), an expression (alone, or with `all`), or a blink or look name.
 */
export function slotOfMorph(name: string): string | null {
    const words = wordsOf(name);
    if (!words.length) return null;
    // A channel: some tail of the words, with a side word at the end read as Left/Right.
    const last = words[words.length - 1];
    const side = SIDE[last];
    const body = side ? words.slice(0, -1) : words;
    for (let i = 0; i < body.length; i++) {
        const joined = body.slice(i).join('');
        const channel = CHANNEL_KEY.get(joined + (side ?? '')) ?? (side ? CHANNEL_KEY.get(side + joined) : undefined);
        if (channel) return channel;
    }
    const has = (w: string) => words.includes(w);
    // Visemes.
    if (has('viseme') || has('vi') || has('v') || has('vrc')) {
        const articulated = has('v') ? ARTICULATIONS[words.slice(words.indexOf('v') + 1).join('')] : undefined;
        if (articulated) return `viseme_${articulated}`;
        const v = VISEME_KEY.get(last) ?? (VOWELS[last] ? VISEME_KEY.get(VOWELS[last].toLowerCase()) : undefined);
        if (v) return `viseme_${v}`;
    }
    if ((has('mth') || has('mouth')) && VOWELS[last] && words.length <= 4) return `viseme_${VOWELS[last]}`;
    if (words.length === 1 && ['aa', 'ih', 'ou', 'ee', 'oh'].includes(last)) return `viseme_${VOWELS[last]}`;
    // Blinks and looks by their own names.
    if (has('blink') || (has('eye') && has('close'))) {
        if (side) return side === 'left' ? 'blinkLeft' : 'blinkRight';
        if (words.length <= 3) return 'blink';
    }
    if (words[0] === 'look' && words.length === 2) {
        const dir = { up: 'lookUp', down: 'lookDown', left: 'lookLeft', right: 'lookRight' }[words[1]];
        if (dir) return dir;
    }
    // Expressions: the word alone, or a whole-face group's.
    const expression = EXPRESSION_WORDS[last];
    if (expression && !side && (words.length === 1 || has('all'))) return expression;
    return null;
}

/**
 * A face profile for a mesh with these morphs: every slot a morph names directly, and from the standard channels
 * the slots it does not. Where several morphs give one slot, the first that names it most plainly (fewest words)
 * wins. Null when no slot can be bound: the morphs are not a face's.
 */
export function autoFaceProfile(morphNames: readonly string[]): FaceProfile | null {
    const direct = new Map<string, { name: string; words: number }>();
    for (const name of morphNames) {
        const slot = slotOfMorph(name);
        if (!slot) continue;
        const words = wordsOf(name).length;
        const known = direct.get(slot);
        if (!known || words < known.words) direct.set(slot, { name, words });
    }
    const slots: Record<string, FaceBinding> = {};
    for (const [slot, { name }] of direct) slots[slot] = { morphs: [[name, 1]] };
    // From the channels, where the slot has no morph of its own.
    for (const [slot, recipe] of Object.entries(RECIPES)) {
        if (slots[slot]) continue;
        const parts = Object.entries(recipe);
        if (!parts.length) continue;
        const morphs: [string, number][] = [];
        for (const [channel, weight] of parts) {
            const bound = direct.get(channel);
            if (bound) morphs.push([bound.name, weight]);
        }
        // Most of the recipe, or it is a different face than the one the slot names.
        if (morphs.length && morphs.length >= Math.ceil(parts.length / 2)) slots[slot] = { morphs };
    }
    if (!Object.keys(slots).length) return null;
    return { version: 1, slots };
}

/** The morph weights `slots` (slot name -> 0..1) add up to through `profile`, by morph name. */
export function faceMorphWeights(profile: FaceProfile, slots: ReadonlyMap<string, number>, out = new Map<string, number>()): Map<string, number> {
    out.clear();
    for (const [slot, weight] of slots) {
        if (weight === 0) continue;
        const binding = profile.slots[slot];
        if (!binding) continue;
        for (const [morph, w] of binding.morphs) out.set(morph, (out.get(morph) ?? 0) + weight * w);
    }
    return out;
}

/** A profile read from saved data, or null when it is not one. Bindings naming nothing are dropped. */
export function parseFaceProfile(data: unknown): FaceProfile | null {
    if (!data || typeof data !== 'object') return null;
    const raw = (data as { slots?: unknown }).slots;
    if (!raw || typeof raw !== 'object') return null;
    const slots: Record<string, FaceBinding> = {};
    for (const [slot, binding] of Object.entries(raw as Record<string, unknown>)) {
        const morphs = (binding as { morphs?: unknown })?.morphs;
        if (!Array.isArray(morphs)) continue;
        const kept = morphs.filter((m): m is [string, number] => Array.isArray(m) && typeof m[0] === 'string' && typeof m[1] === 'number' && Number.isFinite(m[1]));
        if (kept.length) slots[slot] = { morphs: kept.map(([n, w]) => [n, w]) };
    }
    const raw2 = data as { life?: { blink?: unknown; eyes?: unknown }; gaze?: unknown; headFollow?: unknown; bones?: Record<string, unknown> };
    const lifeRaw = raw2.life;
    const life = lifeRaw && typeof lifeRaw === 'object'
        ? { ...(lifeRaw.blink === false ? { blink: false } : {}), ...(lifeRaw.eyes === false ? { eyes: false } : {}) }
        : undefined;
    const gaze = raw2.gaze === 'bones' || raw2.gaze === 'morphs' ? raw2.gaze : undefined;
    const headFollow = typeof raw2.headFollow === 'number' && Number.isFinite(raw2.headFollow)
        ? Math.max(0, Math.min(1, raw2.headFollow)) : undefined;
    const bones: NonNullable<FaceProfile['bones']> = {};
    for (const key of ['head', 'eyeLeft', 'eyeRight'] as const)
        if (typeof raw2.bones?.[key] === 'string' && raw2.bones[key]) bones[key] = raw2.bones[key] as string;
    return {
        version: 1, slots,
        ...(life && Object.keys(life).length ? { life } : {}),
        ...(gaze ? { gaze } : {}),
        ...(headFollow !== undefined ? { headFollow } : {}),
        ...(Object.keys(bones).length ? { bones } : {}),
    };
}

const NOT_AN_EYE = new Set(['lid', 'lash', 'brow', 'blink', 'top', 'bottom', 'end', 'nub', 'target', 'socket', 'look']);

/**
 * The head and eye bones among a skeleton's bone names (node index -> name), by their names: a head is a name
 * whose last word is `head`; an eye names `eye` (or `eyeball`, or a joined `leye`/`reye`) with a side, and no
 * lid, lash, brow or end word. `named` gives a bone by name instead, where the names do not say. Node indices.
 */
export function faceBonesOf(names: Iterable<[number, string]>, named?: FaceProfile['bones']):
    { head?: number; eyeLeft?: number; eyeRight?: number } {
    const out: { head?: number; eyeLeft?: number; eyeRight?: number } = {};
    const fewest: Record<string, number> = {};
    const take = (key: 'head' | 'eyeLeft' | 'eyeRight', node: number, words: number) => {
        if (fewest[key] === undefined || words < fewest[key]) { out[key] = node; fewest[key] = words; }
    };
    const byName = new Map<string, number>();
    for (const [node, name] of names) {
        byName.set(name, node);
        const words = wordsOf(name);
        if (!words.length) continue;
        if (words[words.length - 1] === 'head') take('head', node, words.length);
        if (words.some(w => NOT_AN_EYE.has(w))) continue;
        const joined = words.find(w => w === 'leye' || w === 'reye');
        const isEye = joined || words.some(w => w === 'eye' || w === 'eyeball');
        if (!isEye) continue;
        const side = joined ? (joined[0] === 'l' ? 'left' : 'right') : words.map(w => SIDE[w]).find(Boolean);
        if (side === 'left') take('eyeLeft', node, words.length);
        else if (side === 'right') take('eyeRight', node, words.length);
    }
    for (const key of ['head', 'eyeLeft', 'eyeRight'] as const) {
        const name = named?.[key];
        const node = name !== undefined ? byName.get(name) : undefined;
        if (node !== undefined) out[key] = node;
    }
    return out;
}
