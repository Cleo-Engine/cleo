/**
 * Faces from NAMES: the control a morph's name gives (the standard channels under any prefix or side spelling, the
 * usual viseme, vowel, blink, look and expression names), a face made from a head's morph names (each control its
 * morph names directly, and the expressions, visemes, blinks and looks the names do not give made from the standard
 * channels), and the head and eye bones among a skeleton's bone names. The built-in Standard face is this, made
 * from whatever morphs a character has. Pure data.
 */
import { FACE_CHANNELS, VISEMES } from './faceControls';
import type { FaceControlDef, FaceDef } from './faceDef';

/** The built-in face that binds every control by the morph names it finds: the one a character gets by default. */
export const STANDARD_FACE_ID = 'standard';

/**
 * Controls made from the standard channels, for a head that has those and no morph of the control's own: one
 * standard made from another. Editable in a face as composite bindings.
 */
export const STANDARD_COMPOSITES: Readonly<Record<string, Readonly<Record<string, number>>>> = {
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
export function wordsOf(name: string): string[] {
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
 * The control a morph name gives directly, or null: a standard channel (any prefix of words dropped, a trailing side
 * word read as Left/Right), a viseme (`viseme_aa`, `v_aa`, a numbered `vi` group, a vowel of a mouth group, an
 * articulation name), an expression (alone, or with `all`), or a blink or look name.
 */
export function controlOfMorph(name: string): string | null {
    // An in-between shape (`jawOpen@50`) follows its morph's weight: it is no control's of its own.
    if (/@\d+(?:\.\d+)?$/.test(name)) return null;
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

/** Each control the morph names give, and the morph that names it most plainly (fewest words; the first on a tie). */
export function controlsOfMorphs(morphNames: Iterable<string>): Map<string, string> {
    const best = new Map<string, { name: string; words: number }>();
    for (const name of morphNames) {
        const control = controlOfMorph(name);
        if (!control) continue;
        const words = wordsOf(name).length;
        const known = best.get(control);
        if (!known || words < known.words) best.set(control, { name, words });
    }
    return new Map([...best].map(([c, { name }]) => [c, name]));
}

/**
 * The face these morph names make: every control a morph names directly, bound to it; and from the standard
 * channels (as composite bindings) the expressions, visemes, blinks and looks no morph names, where the head has
 * most of what makes them. Null when no control can be bound: the morphs are not a face's.
 */
export function faceFromMorphNames(morphNames: Iterable<string>, id = STANDARD_FACE_ID, name = 'Standard'): FaceDef | null {
    const direct = controlsOfMorphs(morphNames);
    const controls: Record<string, FaceControlDef> = {};
    for (const [control, morph] of direct) controls[control] = { morphs: [[morph, 1]] };
    for (const [control, recipe] of Object.entries(STANDARD_COMPOSITES)) {
        if (controls[control]) continue;
        const parts = Object.entries(recipe);
        const bound = parts.filter(([channel]) => direct.has(channel));
        // Most of the recipe, or it is a different face than the one the control names.
        if (bound.length && bound.length >= Math.ceil(parts.length / 2)) controls[control] = { controls: bound.map(([c, w]) => [c, w]) };
    }
    if (!Object.keys(controls).length) return null;
    return { version: 2, id, name, controls };
}

const NOT_AN_EYE = new Set(['lid', 'lash', 'brow', 'blink', 'top', 'bottom', 'end', 'nub', 'target', 'socket', 'look']);

/**
 * The head and eye bones among a skeleton's bone names (node index -> name), by their names: a head is a name
 * whose last word is `head`; an eye names `eye` (or `eyeball`, or a joined `leye`/`reye`) with a side, and no
 * lid, lash, brow or end word. `named` gives a bone by name instead, where the names do not say. Node indices.
 */
export function faceBonesOf(names: Iterable<[number, string]>, named?: { head?: string; eyeLeft?: string; eyeRight?: string }):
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

/**
 * How well `face` fits a head with `morphNames`, both ways, 0..1: `covered`, how much of the head's face-like morphs
 * (those a control can be read from) the face binds; `present`, how much of what the face binds the head has. What
 * import asks of an existing face before a new head shares it. Both 0 for a head with no face-like morphs.
 */
export function faceFit(face: Pick<FaceDef, 'controls'>, morphNames: Iterable<string>): { covered: number; present: number } {
    const bound = new Set<string>();
    for (const c of Object.values(face.controls)) for (const [m] of c.morphs ?? []) bound.add(m);
    const names = new Set(morphNames);
    let faceLike = 0, covered = 0;
    for (const name of names) {
        if (!controlOfMorph(name)) continue;
        faceLike++;
        if (bound.has(name)) covered++;
    }
    if (!faceLike) return { covered: 0, present: 0 };
    let present = 0;
    for (const m of bound) if (names.has(m)) present++;
    return { covered: covered / faceLike, present: bound.size ? present / bound.size : 0 };
}
