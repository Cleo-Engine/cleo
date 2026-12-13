/**
 * A FACE: how one kind of head makes the face controls (faceControls.ts). Each control it binds moves morphs (by
 * name, on every part of the character that has them: a beard's `jawOpen` follows the head's), poses bones (by
 * bone name, deltas from rest), and drives other controls (a smile made of the standard channels: one standard
 * made from another). A response curve reshapes a control's input; overrides let an expression hold back the
 * blinks, the look or speech. A face can extend another and change only some controls, and it says how its eyes
 * look and how it lives (blinks, eye darts).
 *
 * Faces are shared: every NPC head made with the same morph names uses one. `compileFace` turns one (its `extends`
 * chain flattened) into what evaluates a frame: control values in, morph weights and bone deltas out. Pure data.
 */
import { quat, vec3 } from 'gl-matrix';
import { evaluateCurve, parseCurve, type Curve } from '../../core/math';
import { BUILTIN_FACE_CONTROLS, FACE_REGIONS, isControlName, type FaceCustomControl, type FaceRegion } from './faceControls';

export type FaceOverride = 'block' | 'blend';

/** A bone a pose moves: its rotation and move from rest, local. */
export interface FacePoseBone {
    bone: string;
    rotation?: [number, number, number, number];
    translation?: [number, number, number];
}

/** A pose a control moves toward, at `weight` when the control is at 1. `ref` names the pose asset it came from. */
export interface FacePoseBind {
    bones: FacePoseBone[];
    weight: number;
    ref?: { asset: string; pose: string };
}

export interface FaceControlDef {
    /** A custom control's region (a built-in control knows its own). */
    region?: FaceRegion;
    /** Morphs by name, each at its weight when the control is at 1. */
    morphs?: [name: string, weight: number][];
    /** Bone poses. */
    poses?: FacePoseBind[];
    /** Other controls this one drives, each at its weight. */
    controls?: [control: string, weight: number][];
    /** The input (0..1) reshaped: the curve's value at the input (a curve over 0..1). */
    response?: Curve;
    /** While this control is on, what it holds back: `block` (off past half), `blend` (scaled by 1 - weight). */
    overrides?: { blink?: FaceOverride; look?: FaceOverride; mouth?: FaceOverride };
}

export interface FaceLookDef {
    /** What turns the eyes: their bones, the look controls, or (`auto`) the bones where the skeleton has eye bones. */
    gaze?: 'auto' | 'bones' | 'morphs';
    /** How much of a look the head takes, 0..1. */
    follow?: number;
    /** The bones a look turns, by name, where their names do not say. */
    bones?: { head?: string; eyeLeft?: string; eyeRight?: string };
    /** How far they turn, degrees. */
    limits?: { yaw?: number; pitch?: number; headYaw?: number; headPitch?: number };
}

export interface FaceLifeDef {
    blink?: boolean;
    /** Seconds between blinks: from, to. */
    every?: [number, number];
    /** The eye darts. */
    eyes?: boolean;
}

/**
 * Wrinkle maps: a second normal map (forehead lines, crow's feet, a nose scrunch) faded in over a model's own normal
 * map where the face moves, by region. `mask`'s red, green, blue and alpha each mark a region; each region's weight
 * is the sum of its controls' values (0..1), times `strength`. Without a mask, one region (`regions[0]`) covers the
 * whole map. Applied to the face's models whose material's normal map is `base` (the head's; absent: every model it
 * moves with morphs and a normal map). See graphics/systems/wrinkleMaps.ts.
 */
export interface FaceWrinklesDef {
    /** The wrinkled normal map (a texture id), in the same layout as the model's own. */
    normal: string;
    /** The regions, one per channel (texture id); absent: one region everywhere. */
    mask?: string;
    /** The normal map (texture id) of the models it applies to. */
    base?: string;
    /** Per region (mask red, green, blue, alpha), the controls whose values sum to its weight. */
    regions: string[][];
    /** Scales every region's weight, 0..2 (1). */
    strength?: number;
}

/** The controls that crease each region by default: forehead, between the brows, around the eyes, nose and mouth. */
export const DEFAULT_WRINKLE_REGIONS: readonly (readonly string[])[] = [
    ['browInnerUp', 'browOuterUpLeft', 'browOuterUpRight'],
    ['browDownLeft', 'browDownRight'],
    ['eyeSquintLeft', 'eyeSquintRight', 'cheekSquintLeft', 'cheekSquintRight'],
    ['noseSneerLeft', 'noseSneerRight', 'mouthSmileLeft', 'mouthSmileRight'],
];

export interface FaceDef {
    version: 2;
    id: string;
    name: string;
    /** A face this one starts from: its controls, look and life, each replaced where this face sets its own. */
    extends?: string;
    controls: Record<string, FaceControlDef>;
    custom?: FaceCustomControl[];
    look?: FaceLookDef;
    life?: FaceLifeDef;
    /** How much speech takes over the mouth from what else moves it, 0..1 (lip sync). */
    speech?: { mouthBlend?: number };
    /** Wrinkle maps faded in where the face moves. */
    wrinkles?: FaceWrinklesDef;
}

/** A face's wrinkles, cleaned; undefined without a wrinkled normal map. */
export function parseFaceWrinkles(raw: unknown): FaceWrinklesDef | undefined {
    if (!raw || typeof raw !== 'object') return undefined;
    const w = raw as Record<string, unknown>;
    if (typeof w.normal !== 'string' || !w.normal) return undefined;
    const regions = (Array.isArray(w.regions) ? w.regions : []).slice(0, 4)
        .map(r => (Array.isArray(r) ? r.filter((c): c is string => typeof c === 'string' && !!c) : []));
    const strength = typeof w.strength === 'number' && Number.isFinite(w.strength) ? Math.max(0, Math.min(2, w.strength)) : undefined;
    return {
        normal: w.normal,
        ...(typeof w.mask === 'string' && w.mask ? { mask: w.mask } : {}),
        ...(typeof w.base === 'string' && w.base ? { base: w.base } : {}),
        regions: regions.length ? regions : DEFAULT_WRINKLE_REGIONS.map(r => [...r]),
        ...(strength !== undefined && strength !== 1 ? { strength } : {}),
    };
}

/** Each region's weight (0..1) from the face's control values: its controls summed, times the strength. */
export function wrinkleWeights(w: FaceWrinklesDef, valueOf: (control: string) => number, out: number[] = [0, 0, 0, 0]): number[] {
    const k = w.strength ?? 1;
    for (let r = 0; r < 4; r++) {
        let sum = 0;
        for (const c of w.regions[r] ?? []) sum += valueOf(c);
        out[r] = Math.max(0, Math.min(1, sum * k));
    }
    return out;
}

/** The defaults a face's look and life take where neither it nor what it extends says. */
export const FACE_DEFAULTS = {
    follow: 0.35,
    limits: { yaw: 30, pitch: 22, headYaw: 60, headPitch: 30 },
    blinkEvery: [2, 6] as [number, number],
    mouthBlend: 0.8,
};

// ---- reading ----------------------------------------------------------------------------------------------------

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

function parsePairs(raw: unknown): [string, number][] | undefined {
    if (!Array.isArray(raw)) return undefined;
    const out = raw.filter((p): p is [string, number] => Array.isArray(p) && typeof p[0] === 'string' && p[0].length > 0 && finite(p[1]))
        .map(([n, w]) => [n, w] as [string, number]);
    return out.length ? out : undefined;
}

function parseOverride(v: unknown): FaceOverride | undefined {
    return v === 'block' || v === 'blend' ? v : undefined;
}

function parseControl(raw: unknown): FaceControlDef | null {
    if (!raw || typeof raw !== 'object') return null;
    const r = raw as Record<string, unknown>;
    const out: FaceControlDef = {};
    if (typeof r.region === 'string' && (FACE_REGIONS as readonly string[]).includes(r.region)) out.region = r.region as FaceRegion;
    const morphs = parsePairs(r.morphs);
    if (morphs) out.morphs = morphs;
    const controls = parsePairs(r.controls);
    if (controls) out.controls = controls;
    if (Array.isArray(r.poses)) {
        const poses: FacePoseBind[] = [];
        for (const p of r.poses as unknown[]) {
            const pr = p as { bones?: unknown; weight?: unknown; ref?: { asset?: unknown; pose?: unknown } } | null;
            if (!pr || !Array.isArray(pr.bones)) continue;
            const bones: FacePoseBone[] = [];
            for (const b of pr.bones as unknown[]) {
                const br = b as { bone?: unknown; rotation?: unknown; translation?: unknown } | null;
                if (!br || typeof br.bone !== 'string') continue;
                const bone: FacePoseBone = { bone: br.bone };
                if (Array.isArray(br.rotation) && br.rotation.length === 4 && br.rotation.every(finite)) bone.rotation = br.rotation as FacePoseBone['rotation'];
                if (Array.isArray(br.translation) && br.translation.length === 3 && br.translation.every(finite)) bone.translation = br.translation as FacePoseBone['translation'];
                if (bone.rotation || bone.translation) bones.push(bone);
            }
            const ref = pr.ref && typeof pr.ref.asset === 'string' && typeof pr.ref.pose === 'string' ? { asset: pr.ref.asset, pose: pr.ref.pose } : undefined;
            if (bones.length || ref) poses.push({ bones, weight: finite(pr.weight) ? pr.weight : 1, ...(ref ? { ref } : {}) });
        }
        if (poses.length) out.poses = poses;
    }
    if (r.response && typeof r.response === 'object' && Array.isArray((r.response as { keys?: unknown }).keys)
        && (r.response as { keys: unknown[] }).keys.length >= 2) out.response = parseCurve(r.response);
    if (r.overrides && typeof r.overrides === 'object') {
        const o = r.overrides as Record<string, unknown>;
        const overrides: NonNullable<FaceControlDef['overrides']> = {};
        for (const k of ['blink', 'look', 'mouth'] as const) { const v = parseOverride(o[k]); if (v) overrides[k] = v; }
        if (Object.keys(overrides).length) out.overrides = overrides;
    }
    return out;
}

/** A face read from saved data (version 2), or null when it is not one. Bindings naming nothing are dropped. */
export function parseFaceDef(data: unknown): FaceDef | null {
    if (!data || typeof data !== 'object') return null;
    const r = data as Record<string, unknown>;
    if (typeof r.id !== 'string' || !r.id) return null;
    const controls: Record<string, FaceControlDef> = {};
    if (r.controls && typeof r.controls === 'object') {
        for (const [name, raw] of Object.entries(r.controls as Record<string, unknown>)) {
            if (!isControlName(name)) continue;
            const c = parseControl(raw);
            if (c) controls[name] = c;
        }
    }
    const def: FaceDef = { version: 2, id: r.id, name: typeof r.name === 'string' ? r.name : r.id, controls };
    if (typeof r.extends === 'string' && r.extends && r.extends !== r.id) def.extends = r.extends;
    if (Array.isArray(r.custom)) {
        const custom: FaceCustomControl[] = [];
        for (const c of r.custom as unknown[]) {
            const cr = c as { name?: unknown; region?: unknown; mirror?: unknown } | null;
            if (!cr || typeof cr.name !== 'string' || !isControlName(cr.name) || BUILTIN_FACE_CONTROLS.has(cr.name)) continue;
            const region = typeof cr.region === 'string' && (FACE_REGIONS as readonly string[]).includes(cr.region) ? cr.region as FaceRegion : 'other';
            custom.push({ name: cr.name, region, ...(typeof cr.mirror === 'string' && cr.mirror ? { mirror: cr.mirror } : {}) });
        }
        if (custom.length) def.custom = custom;
    }
    if (r.look && typeof r.look === 'object') {
        const l = r.look as Record<string, unknown>;
        const look: FaceLookDef = {};
        if (l.gaze === 'auto' || l.gaze === 'bones' || l.gaze === 'morphs') look.gaze = l.gaze;
        if (finite(l.follow)) look.follow = clamp01(l.follow);
        if (l.bones && typeof l.bones === 'object') {
            const b = l.bones as Record<string, unknown>;
            const bones: NonNullable<FaceLookDef['bones']> = {};
            for (const k of ['head', 'eyeLeft', 'eyeRight'] as const) if (typeof b[k] === 'string' && b[k]) bones[k] = b[k] as string;
            if (Object.keys(bones).length) look.bones = bones;
        }
        if (l.limits && typeof l.limits === 'object') {
            const m = l.limits as Record<string, unknown>;
            const limits: NonNullable<FaceLookDef['limits']> = {};
            for (const k of ['yaw', 'pitch', 'headYaw', 'headPitch'] as const) if (finite(m[k])) limits[k] = Math.max(0, Math.min(90, m[k] as number));
            if (Object.keys(limits).length) look.limits = limits;
        }
        if (Object.keys(look).length) def.look = look;
    }
    if (r.life && typeof r.life === 'object') {
        const l = r.life as Record<string, unknown>;
        const life: FaceLifeDef = {};
        if (typeof l.blink === 'boolean') life.blink = l.blink;
        if (typeof l.eyes === 'boolean') life.eyes = l.eyes;
        if (Array.isArray(l.every) && l.every.length === 2 && l.every.every(finite)) {
            const a = Math.max(0.2, l.every[0] as number), b = Math.max(a, l.every[1] as number);
            life.every = [a, b];
        }
        if (Object.keys(life).length) def.life = life;
    }
    if (r.speech && typeof r.speech === 'object' && finite((r.speech as Record<string, unknown>).mouthBlend))
        def.speech = { mouthBlend: clamp01((r.speech as { mouthBlend: number }).mouthBlend) };
    const wrinkles = parseFaceWrinkles(r.wrinkles);
    if (wrinkles) def.wrinkles = wrinkles;
    return def;
}

// ---- extending --------------------------------------------------------------------------------------------------

/**
 * `def` with everything it extends folded in: a control it binds replaces the base's control whole; its custom
 * controls join the base's; its look and life replace the base's field by field. A chain that loops, or names a
 * face `lookup` does not have, ends there.
 */
export function flattenFace(def: FaceDef, lookup: (id: string) => FaceDef | null | undefined): FaceDef {
    const chain: FaceDef[] = [def];
    const seen = new Set([def.id]);
    for (let f = def; f.extends && !seen.has(f.extends);) {
        const base = lookup(f.extends);
        if (!base) break;
        seen.add(base.id);
        chain.push(base);
        f = base;
    }
    if (chain.length === 1) return def;
    const out: FaceDef = { version: 2, id: def.id, name: def.name, controls: {} };
    const custom = new Map<string, FaceCustomControl>();
    for (let i = chain.length - 1; i >= 0; i--) {
        const f = chain[i];
        Object.assign(out.controls, f.controls);
        for (const c of f.custom ?? []) custom.set(c.name, c);
        if (f.look) out.look = { ...out.look, ...f.look, ...(f.look.bones || out.look?.bones ? { bones: { ...out.look?.bones, ...f.look.bones } } : {}), ...(f.look.limits || out.look?.limits ? { limits: { ...out.look?.limits, ...f.look.limits } } : {}) };
        if (f.life) out.life = { ...out.life, ...f.life };
        if (f.speech) out.speech = { ...out.speech, ...f.speech };
        if (f.wrinkles) out.wrinkles = f.wrinkles;
    }
    if (custom.size) out.custom = [...custom.values()];
    return out;
}

// ---- evaluating -------------------------------------------------------------------------------------------------

/** A bone's delta from rest, summed over the poses that move it. */
export interface FaceBoneDelta {
    rotation: quat;
    translation: vec3;
}

/** What a face's controls come to: morph weights by name, bone deltas by bone name. */
export interface FaceOutput {
    morphs: Map<string, number>;
    bones: Map<string, FaceBoneDelta>;
}

export function createFaceOutput(): FaceOutput {
    return { morphs: new Map(), bones: new Map() };
}

interface CompiledControl {
    name: string;
    def: FaceControlDef;
    /** Controls this one drives, as indices into the evaluation order (always later than it). */
    drives: [number, number][];
}

/**
 * A face ready to evaluate: its controls in an order where a control comes before the controls it drives (a loop
 * of composite bindings is cut where it closes, and listed in `cycles`).
 */
export interface CompiledFace {
    readonly def: FaceDef;
    /** Every control the face binds. */
    readonly controls: ReadonlySet<string>;
    /** Every morph name it moves; every bone name it poses. */
    readonly morphNames: ReadonlySet<string>;
    readonly boneNames: ReadonlySet<string>;
    /** Composite bindings left out because they closed a loop (`a > b > a`), as `from > to`. */
    readonly cycles: readonly string[];
    /** The control values (0..1, by name) through the face, into `out` (cleared first). */
    evaluate(values: ReadonlyMap<string, number>, out: FaceOutput): FaceOutput;
}

function responseOf(curve: Curve | undefined, x: number): number {
    return curve ? evaluateCurve(curve, x) : x;
}

const IDENTITY = quat.create();
const SCRATCH = { q: quat.create(), r: quat.create() };

/** `def` (already flattened) compiled for evaluation. */
export function compileFace(def: FaceDef): CompiledFace {
    const names = Object.keys(def.controls);
    // Depth-first order of the composite graph; an edge back into the current path is a loop, cut.
    const order: string[] = [];
    const state = new Map<string, 1 | 2>();
    const cycles: string[] = [];
    const cut = new Set<string>();
    const visit = (name: string) => {
        state.set(name, 1);
        for (const [to] of def.controls[name]?.controls ?? []) {
            if (!def.controls[to]) continue;
            const s = state.get(to);
            if (s === 1) { cycles.push(`${name} > ${to}`); cut.add(`${name}\u0000${to}`); continue; }
            if (!s) visit(to);
        }
        state.set(name, 2);
        order.push(name);
    };
    for (const n of names) if (!state.has(n)) visit(n);
    order.reverse(); // a control before those it drives
    const index = new Map(order.map((n, i) => [n, i]));
    const compiled: CompiledControl[] = order.map(name => ({
        name, def: def.controls[name],
        drives: (def.controls[name].controls ?? [])
            .filter(([to]) => index.has(to) && !cut.has(`${name}\u0000${to}`))
            .map(([to, w]) => [index.get(to)!, w] as [number, number]),
    }));
    const morphNames = new Set<string>(), boneNames = new Set<string>();
    for (const c of compiled) {
        for (const [m] of c.def.morphs ?? []) morphNames.add(m);
        for (const p of c.def.poses ?? []) for (const b of p.bones) boneNames.add(b.bone);
    }
    const input = new Float64Array(compiled.length);
    return {
        def, controls: new Set(names), morphNames, boneNames, cycles,
        evaluate(values, out) {
            out.morphs.clear();
            out.bones.clear();
            input.fill(0);
            for (const [name, v] of values) {
                const i = index.get(name);
                if (i !== undefined && v) input[i] += v;
            }
            for (let i = 0; i < compiled.length; i++) {
                const x = input[i];
                if (!x) continue;
                const c = compiled[i];
                const y = responseOf(c.def.response, Math.max(0, Math.min(1, x)));
                if (!y) continue;
                for (const [to, w] of c.drives) input[to] += y * w;
                for (const [m, w] of c.def.morphs ?? []) out.morphs.set(m, (out.morphs.get(m) ?? 0) + y * w);
                for (const pose of c.def.poses ?? []) {
                    const k = y * pose.weight;
                    if (!k) continue;
                    for (const b of pose.bones) {
                        let d = out.bones.get(b.bone);
                        if (!d) out.bones.set(b.bone, d = { rotation: quat.create(), translation: vec3.create() });
                        if (b.rotation) {
                            quat.set(SCRATCH.r, b.rotation[0], b.rotation[1], b.rotation[2], b.rotation[3]);
                            quat.slerp(SCRATCH.q, IDENTITY, SCRATCH.r, Math.max(-1, Math.min(2, k)));
                            quat.multiply(d.rotation, d.rotation, SCRATCH.q);
                        }
                        if (b.translation) {
                            d.translation[0] += b.translation[0] * k;
                            d.translation[1] += b.translation[1] * k;
                            d.translation[2] += b.translation[2] * k;
                        }
                    }
                }
            }
            return out;
        },
    };
}
