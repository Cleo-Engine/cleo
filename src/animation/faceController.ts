/**
 * A character's face at run time: what a Face node (faceNode.ts) does each frame for every model in its scope (the
 * models under the node's parent, except those under a nearer Face node). One evaluation per character, broadcast
 * by NAME to every part, so a beard, lashes or a mask beside the head follow it whatever model each came from.
 *
 * Each frame:
 *  1. the curves every animator in the scope plays are gathered: those naming a control of the face are CONSUMED
 *     (the face makes them), the rest are SHARED with every part as morph curves (a part whose own animator plays
 *     nothing still follows a clip);
 *  2. the controls are mixed, each layer over the one before: the animation's control curves; face clips
 *     (`play`, sampled here, over the animation); the placement's held controls and a script's `set` (added);
 *     speech (lip sync, over the mouth); the living face's blinks and look (added, held back by the overrides of
 *     what else is on); a Sequencer's writes for the frame (over everything);
 *  3. the face (faceDef.ts, resolved through faceLibrary: the node's asset, else the first face linked by a model
 *     in scope, else the Standard face made from the morph names) turns them into morph weights, added to every
 *     part that has each morph (MorphState drivers), and bone deltas (Animator.setBoneOffsets);
 *  4. a look turns the head bone part of the way and the eyes the rest: their bones when the skeleton has eye
 *     bones, else the look controls (Animator.setBoneTurns). The face looks along its model's +Z at rest.
 *
 * Blinking, eye darts and looks run only where animation does (a playing application, not Studio's authoring view);
 * everything else applies everywhere. Duck-typed against the scene graph, which it never imports.
 */
import { mat3, mat4, quat, vec3 } from 'gl-matrix';
import { faceLibrary } from './face/faceLibrary';
import { faceBonesOf, STANDARD_FACE_ID } from './face/faceAuto';
import { createFaceOutput, FACE_DEFAULTS, wrinkleWeights, type CompiledFace } from './face/faceDef';
import { faceControlInfo } from './face/faceControls';
import type { MorphState } from './morphState';

/** A model's animator, as far as a face uses it (animator.ts). */
interface FaceAnimator {
    readonly curveValues?: ReadonlyMap<string, number>;
    getJointModelMatrix(joint: number): mat4 | null;
    getUnturnedJointModelMatrix?(joint: number): mat4 | null;
    setBoneTurns?(turns: readonly { node: number; turn: quat }[] | null): void;
    setBoneOffsets?(offsets: ReadonlyMap<number, { rotation: quat; translation: vec3 }> | null): void;
}

interface FaceSkin {
    joints: { nodeIndex: number }[];
    nodeNames?: Map<number, string>;
    nodeParents?: Map<number, number>;
    nodeTransforms?: Map<number, mat4>;
    morphOnly?: boolean;
}

/** A clip's named curve, as a face samples it. */
interface FaceCurve {
    name: string;
    input: ArrayLike<number>;
    output: ArrayLike<number>;
    interpolation?: string;
}

/** A node in a face's scope (a Node, duck-typed). */
export interface FaceScopeNode {
    readonly id: string;
    readonly name?: string;
    readonly nodeType?: string;
    readonly children: readonly FaceScopeNode[];
    readonly worldTransform: mat4;
    readonly isEditorOwned?: boolean;
    readonly morphState?: MorphState | null;
    readonly animator?: FaceAnimator | null;
    readonly model?: { skin?: FaceSkin | null; animations?: readonly { name: string; curves?: readonly FaceCurve[] }[] } | null;
    /** The face a placed model's morphs follow (its asset's link), for a Face node set to Automatic. */
    readonly faceAsset?: string | null;
    /** The wrinkle maps this face fades in on the model, and each region's weight now (graphics/systems/wrinkleMaps.ts). */
    wrinkle?: FaceWrinkleState | null;
}

/** What a face asks of a model's wrinkle maps this frame. */
export interface FaceWrinkleState {
    normal: string;
    mask?: string;
    base?: string;
    /** Each region's weight, 0..1 (mask red, green, blue, alpha). */
    weights: number[];
}

/** The Face node a controller belongs to (faceNode.ts, duck-typed). */
export interface FaceHost {
    readonly id: string;
    readonly parent: FaceScopeNode | null;
    readonly isEditorOwned?: boolean;
    /** The face asset it uses; null: Automatic. */
    asset: string | null;
    /** Its own say over blinking and eye darts; null: the face's. */
    readonly blink: boolean | null;
    readonly eyeMovement: boolean | null;
}

/** A skinned model in scope: the bones a face poses and turns on it. */
interface FaceRig {
    node: FaceScopeNode;
    animator: FaceAnimator;
    skin: FaceSkin;
    /** Joint bone name -> node index. */
    boneIndex: Map<string, number>;
    head: { joint: number; node: number; restInverse: mat4 } | null;
    eyes: number[];
    eyesInHead: vec3 | null;
    turned: boolean;
    offset: boolean;
    offsets: Map<number, { rotation: quat; translation: vec3 }>;
}

interface ManualSlot { value: number; target: number; rate: number }

interface PlayingClip {
    name: string;
    curves: readonly FaceCurve[];
    duration: number;
    time: number;
    speed: number;
    loop: boolean;
    weight: number;
    target: number;
    rate: number;
}

/** Options for {@link FaceController.play}. */
export interface FacePlayOptions {
    /** Seconds to fade in (and out when it ends or is stopped). Default 0.2. */
    fade?: number;
    /** How much of the clip shows over what is under it, 0..1. Default 1. */
    weight?: number;
    loop?: boolean;
    speed?: number;
}

/** What a face's scope holds, for the inspector. */
export interface FaceScopeReport {
    active: boolean;
    asset: string;
    morphModels: string[];
    rigs: string[];
    /** Morphs the face binds that no part in scope has. */
    missingMorphs: string[];
}

const BLINK_CLOSE = 0.06, BLINK_HOLD = 0.04, BLINK_OPEN = 0.12;
const GAZE_TAU = 0.035, HEAD_TAU = 0.25;
const STILL = 0.01;
const DEG = Math.PI / 180;

function seeded(seed: number): () => number {
    let a = seed >>> 0;
    return () => {
        a = (a + 0x6d2b79f5) >>> 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}
function hash(text: string): number {
    let h = 2166136261;
    for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
    return h >>> 0;
}

function restGlobal(skin: FaceSkin, node: number): mat4 {
    const chain: number[] = [];
    for (let n: number | undefined = node; n !== undefined && chain.length < 256; n = skin.nodeParents?.get(n)) chain.unshift(n);
    const m = mat4.create();
    for (const n of chain) {
        const t = skin.nodeTransforms?.get(n);
        if (t) mat4.multiply(m, m, t);
    }
    return m;
}

function rotationOf(out: quat, m: mat4): quat {
    const r = mat3.fromMat4(mat3.create(), m);
    for (const c of [0, 3, 6]) {
        const l = Math.hypot(r[c], r[c + 1], r[c + 2]) || 1;
        r[c] /= l; r[c + 1] /= l; r[c + 2] /= l;
    }
    return quat.normalize(out, quat.fromMat3(out, r));
}

function turnOf(out: quat, yaw: number, pitch: number): quat {
    const y = quat.setAxisAngle(quat.create(), [0, 1, 0], yaw * DEG);
    const p = quat.setAxisAngle(quat.create(), [1, 0, 0], -pitch * DEG);
    return quat.multiply(out, y, p);
}

function conjugate(out: quat, frame: quat, turn: quat): quat {
    const inv = quat.invert(quat.create(), frame);
    quat.multiply(out, frame, turn);
    return quat.multiply(out, out, inv);
}

function normalizeColumns(m: mat4): void {
    for (const c of [0, 4, 8]) {
        const l = Math.hypot(m[c], m[c + 1], m[c + 2]) || 1;
        m[c] /= l; m[c + 1] /= l; m[c + 2] /= l;
    }
}

const settle = (degrees: number) => (Math.abs(degrees) < 1e-3 ? 0 : degrees);
const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

/** A curve's value at `t` (linear, or step), held at its ends. */
function sampleCurve(c: FaceCurve, t: number): number {
    const n = c.input.length;
    if (!n) return 0;
    if (t <= c.input[0]) return c.output[0];
    if (t >= c.input[n - 1]) return c.output[n - 1];
    let lo = 0, hi = n - 1;
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (c.input[mid] <= t) lo = mid; else hi = mid; }
    if (c.interpolation === 'STEP') return c.output[lo];
    const t0 = c.input[lo], t1 = c.input[hi];
    return c.output[lo] + (c.output[hi] - c.output[lo]) * (t1 > t0 ? (t - t0) / (t1 - t0) : 0);
}

export class FaceController {
    /** Blinking and eye darts, each on unless a script turns it off (the node's and the face's settings apply too). */
    readonly life = { blink: true, eyes: true };
    private _face: CompiledFace | null = null;
    private _faceId = STANDARD_FACE_ID;
    private _faceKey = '';
    private readonly _out = createFaceOutput();
    private readonly _controls = new Map<string, number>();
    private readonly _anim = new Map<string, number>();
    private readonly _shared = new Map<string, number>();
    private readonly _consumed = new Set<string>();
    private readonly _manual = new Map<string, ManualSlot>();
    private readonly _held = new Map<string, number>();
    private readonly _frame = new Map<string, { weight: number; tick: number }>();
    private readonly _speech = new Map<string, number>();
    private _clips: PlayingClip[] = [];
    private _tick = 0;
    private _time = 0;
    // The scope.
    private _owner: FaceScopeNode | null = null;
    private _scanIn = 0;
    private _scanVersion = 0;
    private _active = false;
    private _models: FaceScopeNode[] = [];
    private readonly _wrinkleWeights = [0, 0, 0, 0];
    private _rigs: FaceRig[] = [];
    private _animators: FaceAnimator[] = [];
    private _morphNames: string[] = [];
    private _linked: string | null = null;
    // Life.
    private readonly _random: () => number;
    private _nextBlink: number;
    private _blinkAt = -1;
    private _blinkTwice = false;
    private readonly _headAngles = [0, 0];
    private readonly _gaze = [0, 0];
    private readonly _gazeTarget = [0, 0];
    private readonly _dart = [0, 0];
    private _nextDart = 0.5;
    private _lookAt: { node?: { worldTransform: mat4 }; point?: vec3 } | null = null;
    private readonly _scratch = {
        m: mat4.create(), turn: mat4.create(), eye: vec3.create(), dir: vec3.create(),
        frame: quat.create(), local: quat.create(), headTurn: quat.create(), eyeFrame: quat.create(), eyeTurn: quat.create(),
        node: quat.create(), nodeInv: quat.create(), out: quat.create(),
    };

    constructor(private readonly _host: FaceHost) {
        this._random = seeded(hash(_host.id));
        this._nextBlink = 1 + this._random() * 3;
    }

    // ---- what it is -------------------------------------------------------------------------------------------

    /**
     * The face asset this face uses: the node's, else (Automatic) the first linked by a model in scope, else the
     * Standard face. Setting it sets the node's (null: Automatic): how a script swaps a face (a mask on, off).
     */
    get asset(): string { return this._faceId; }
    set asset(id: string | null) {
        this._host.asset = id || null;
        this._faceKey = '';
    }

    /** The face resolved now (its controls, morphs and bones), or null before its first frame. */
    get face(): CompiledFace | null { return this._face; }

    /** The controls the face binds. */
    get controls(): string[] { return this._face ? [...this._face.controls] : []; }

    /** Whether the face binds `control`. */
    has(control: string): boolean { return !!this._face?.controls.has(control); }

    /** Whether it drives its scope: the first Face node under its parent. */
    get active(): boolean { return this._active; }

    /** What its scope holds and what it lacks, for the inspector. */
    report(): FaceScopeReport {
        const missing: string[] = [];
        if (this._face) {
            const have = new Set(this._morphNames);
            for (const m of this._face.morphNames) if (!have.has(m)) missing.push(m);
        }
        return {
            active: this._active, asset: this._faceId,
            morphModels: this._models.map(m => m.name ?? m.id), rigs: this._rigs.map(r => r.node.name ?? r.node.id),
            missingMorphs: missing,
        };
    }

    /** Look at the scope again at the next frame (models added or removed), not within the next half second. */
    rescan(): void { this._scanIn = 0; this._owner = null; }

    // ---- what moves it ----------------------------------------------------------------------------------------

    /** Move `control` to `weight` (0..1) over `fade` seconds, added to what else moves it, and keep it there. */
    set(control: string, weight: number, fade = 0.15): void {
        if (!Number.isFinite(weight)) return;
        const s = this._manual.get(control) ?? { value: 0, target: 0, rate: 0 };
        s.target = clamp01(weight);
        s.rate = fade > 0 ? Math.abs(s.target - s.value) / fade : Infinity;
        this._manual.set(control, s);
    }

    /** What a script has set `control` to, now (0 when nothing has). */
    get(control: string): number { return this._manual.get(control)?.value ?? 0; }

    /** Let go of `control` (every control when none is named), fading back over `fade` seconds. */
    clear(control?: string, fade = 0.15): void {
        for (const name of control === undefined ? [...this._manual.keys()] : [control]) this.set(name, 0, fade);
    }

    /** What this placement holds `control` at (0..1), saved with its Face node; `null` (or 0) lets it go. */
    hold(control: string, weight: number | null): void {
        if (weight === null || !Number.isFinite(weight) || weight <= 0) this._held.delete(control);
        else this._held.set(control, Math.min(1, weight));
    }

    /** The controls this placement holds, and at what. */
    get held(): ReadonlyMap<string, number> { return this._held; }

    /** `control`'s value this frame, everything mixed (0 for one not moved). */
    valueOf(control: string): number { return this._controls.get(control) ?? 0; }

    /** Write `control` for this frame only, over everything (a Sequencer track). */
    writeFrame(control: string, weight: number): void {
        if (Number.isFinite(weight)) this._frame.set(control, { weight: clamp01(weight), tick: this._tick });
    }

    /** Lip sync's mouth this frame: control values (visemes), over the mouth; null stops. */
    setSpeech(values: ReadonlyMap<string, number> | null): void {
        this._speech.clear();
        if (values) for (const [k, v] of values) if (v > 0) this._speech.set(k, clamp01(v));
    }

    /**
     * Play a clip's control curves on the face, over the animation: a clip the character has (any of its models'),
     * by name. True when it was found.
     */
    play(name: string, options: FacePlayOptions = {}): boolean {
        const clip = this._clipNamed(name);
        if (!clip?.curves?.length) return false;
        const fade = Math.max(0, options.fade ?? 0.2);
        const target = clamp01(options.weight ?? 1);
        let duration = 0;
        for (const c of clip.curves) if (c.input.length) duration = Math.max(duration, c.input[c.input.length - 1]);
        const playing = this._clips.find(p => p.name === name);
        const p: PlayingClip = playing ?? { name, curves: clip.curves, duration, time: 0, speed: 1, loop: false, weight: 0, target: 0, rate: 0 };
        p.time = 0; p.curves = clip.curves; p.duration = duration;
        p.speed = options.speed ?? 1; p.loop = !!options.loop;
        p.target = target; p.rate = fade > 0 ? Math.abs(target - p.weight) / fade : Infinity;
        if (!playing) this._clips.push(p);
        return true;
    }

    /** Fade a playing face clip out (every one when none is named). */
    stop(name?: string, fade = 0.2): void {
        for (const p of this._clips) {
            if (name !== undefined && p.name !== name) continue;
            p.target = 0;
            p.rate = fade > 0 ? p.weight / fade : Infinity;
        }
    }

    /** The face clips playing now, by name. */
    get playing(): string[] { return this._clips.map(p => p.name); }

    /** Blink now (where blinking runs). */
    blink(): void { this._blinkAt = this._time; this._blinkTwice = false; }

    /** Look at a node or a world point; null looks ahead again. */
    lookAt(target: { worldTransform: mat4 } | ArrayLike<number> | null): void {
        if (!target) { this._lookAt = null; return; }
        if ('worldTransform' in (target as object)) this._lookAt = { node: target as { worldTransform: mat4 } };
        else { const p = target as ArrayLike<number>; this._lookAt = { point: vec3.fromValues(p[0], p[1], p[2]) }; }
    }

    // ---- a frame ----------------------------------------------------------------------------------------------

    /** One frame; `alive`: animation runs (blinks, darts and looks do then). */
    update(delta: number, alive: boolean): void {
        const dt = Math.max(0, Math.min(delta, 0.1));
        this._time += dt;
        this._tick++;
        this._scan();
        if (!this._active) { this._release(); return; }
        this._resolve();
        const face = this._face;
        if (!face) return;
        this._gatherCurves(face);

        const c = this._controls;
        c.clear();
        for (const [k, v] of this._anim) c.set(k, v);
        this._playClips(dt);
        const add = (k: string, v: number) => { if (v > 0) c.set(k, (c.get(k) ?? 0) + v); };
        for (const [k, v] of this._held) add(k, v);
        for (const [name, s] of this._manual) {
            if (s.value !== s.target) {
                const step = s.rate * dt;
                s.value = Math.abs(s.target - s.value) <= step ? s.target : s.value + Math.sign(s.target - s.value) * step;
            }
            if (s.value === 0 && s.target === 0) { this._manual.delete(name); continue; }
            add(name, s.value);
        }
        const hold = this._overrides(face);
        this._mixSpeech(face, hold.mouth);
        const def = face.def;
        if (alive) {
            if (this.life.blink && (this._host.blink ?? def.life?.blink ?? true)) this._updateBlink(hold.blink, add);
            this._updateGaze(dt, hold.look, add);
        } else this._releaseTurns();
        for (const [k, f] of this._frame) {
            if (f.tick < this._tick - 1) { this._frame.delete(k); continue; }
            c.set(k, f.weight);
        }
        for (const [k, v] of c) if (v > 1 || v < 0) c.set(k, clamp01(v));

        face.evaluate(c, this._out);
        this._writeMorphs();
        this._writeOffsets();
    }

    /** Take the face off every model it drives: morph weights, shared curves, bone offsets and turns. */
    dispose(): void {
        this._release();
        this._models = [];
        this._rigs = [];
        this._animators = [];
        this._owner = null;
    }

    // ---- the scope --------------------------------------------------------------------------------------------

    private _scan(): void {
        const owner = this._host.parent;
        if (owner === this._owner && this._scanIn-- > 0) return;
        this._scanIn = 30;
        this._owner = owner;
        const host = this._host as unknown;
        this._active = !!owner && owner.children.find(ch => ch.nodeType === 'face') === host;
        const models: FaceScopeNode[] = [], rigged: FaceScopeNode[] = [], animators: FaceAnimator[] = [];
        const names = new Set<string>();
        let linked: string | null = null;
        if (owner && this._active) {
            const hostEditorOwned = !!this._host.isEditorOwned;
            const walk = (n: FaceScopeNode, top: boolean) => {
                if (!top && n.isEditorOwned && !hostEditorOwned) return;
                // A nearer face owns its parent's subtree.
                if (!top && n.children.some(ch => ch.nodeType === 'face')) return;
                if (n.morphState) { models.push(n); for (const m of n.morphState.names) names.add(m); }
                if (n.animator) animators.push(n.animator);
                const skin = n.model?.skin;
                if (n.animator && skin?.nodeNames && !skin.morphOnly) rigged.push(n);
                if (!linked && n.faceAsset) linked = n.faceAsset;
                for (const ch of n.children) walk(ch, false);
            };
            walk(owner, true);
        }
        for (const old of this._models) if (!models.includes(old)) this._releaseModel(old);
        const rigs: FaceRig[] = [];
        for (const node of rigged) rigs.push(this._rigs.find(r => r.node === node) ?? this._rigOf(node));
        for (const old of this._rigs) if (!rigs.includes(old)) this._releaseRig(old);
        const sorted = [...names].sort();
        const changed = sorted.length !== this._morphNames.length || sorted.some((n, i) => n !== this._morphNames[i])
            || linked !== this._linked || rigs.length !== this._rigs.length || rigs.some((r, i) => r !== this._rigs[i]);
        this._models = models;
        this._rigs = rigs;
        this._animators = animators;
        this._morphNames = sorted;
        this._linked = linked;
        if (changed) this._scanVersion++;
    }

    private _rigOf(node: FaceScopeNode): FaceRig {
        const skin = node.model!.skin!;
        const boneIndex = new Map<string, number>();
        const jointNodes = new Set(skin.joints.map(j => j.nodeIndex));
        for (const [n, name] of skin.nodeNames!) if (jointNodes.has(n)) boneIndex.set(name, n);
        return { node, animator: node.animator!, skin, boneIndex, head: null, eyes: [], eyesInHead: null, turned: false, offset: false, offsets: new Map() };
    }

    /** A rig's head and eye bones for the face's look (the face's named bones over what the names give). */
    private _lookBones(rig: FaceRig): void {
        const skin = rig.skin;
        const jointOf = new Map(skin.joints.map((j, i) => [j.nodeIndex, i]));
        const bones = faceBonesOf([...rig.boneIndex].map(([name, n]) => [n, name] as [number, string]), this._face?.def.look?.bones);
        rig.eyes = [bones.eyeLeft, bones.eyeRight].filter((n): n is number => n !== undefined);
        rig.head = null;
        rig.eyesInHead = null;
        if (bones.head === undefined) return;
        const rest = restGlobal(skin, bones.head);
        const restInverse = mat4.invert(mat4.create(), rest) ?? mat4.create();
        rig.head = { joint: jointOf.get(bones.head)!, node: bones.head, restInverse };
        if (rig.eyes.length) {
            const at = vec3.create();
            for (const e of rig.eyes) vec3.add(at, at, mat4.getTranslation(vec3.create(), restGlobal(skin, e)));
            vec3.scale(at, at, 1 / rig.eyes.length);
            rig.eyesInHead = vec3.transformMat4(at, at, restInverse);
        }
    }

    private _resolve(): void {
        const id = this._host.asset ?? this._linked ?? STANDARD_FACE_ID;
        const key = `${id}\u0001${faceLibrary.version}\u0001${this._scanVersion}`;
        if (key === this._faceKey) return;
        this._faceKey = key;
        const face = faceLibrary.resolve(id, this._morphNames);
        this._face = face ?? faceLibrary.resolve(STANDARD_FACE_ID, this._morphNames);
        this._faceId = face ? id : STANDARD_FACE_ID;
        for (const rig of this._rigs) this._lookBones(rig);
    }

    private _clipNamed(name: string): { curves?: readonly FaceCurve[] } | null {
        const seen = new Set<unknown>();
        const find = (n: FaceScopeNode) => {
            const clips = n.model?.animations;
            if (!clips || seen.has(clips)) return null;
            seen.add(clips);
            return clips.find(c => c.name === name && c.curves?.length) ?? null;
        };
        for (const n of this._models) { const c = find(n); if (c) return c; }
        for (const r of this._rigs) { const c = find(r.node); if (c) return c; }
        return null;
    }

    // ---- mixing -----------------------------------------------------------------------------------------------

    private _gatherCurves(face: CompiledFace): void {
        this._anim.clear();
        this._shared.clear();
        this._consumed.clear();
        for (const a of this._animators) {
            const curves = a.curveValues;
            if (!curves) continue;
            for (const [name, v] of curves) {
                if (face.controls.has(name)) {
                    this._consumed.add(name);
                    if (!this._anim.has(name)) this._anim.set(name, v);
                } else if (!this._shared.has(name)) this._shared.set(name, v);
            }
        }
    }

    private _playClips(dt: number): void {
        if (!this._clips.length) return;
        const c = this._controls;
        const face = this._face!;
        for (const p of this._clips) {
            if (p.weight !== p.target) {
                const step = p.rate * dt;
                p.weight = Math.abs(p.target - p.weight) <= step ? p.target : p.weight + Math.sign(p.target - p.weight) * step;
            }
            p.time += dt * p.speed;
            if (p.duration > 0 && p.time >= p.duration) {
                if (p.loop) p.time %= p.duration;
                else if (p.target > 0) { p.time = p.duration; p.target = 0; p.rate = p.weight / 0.2; }
            }
            if (p.weight <= 0) continue;
            for (const curve of p.curves) {
                if (!face.controls.has(curve.name)) continue;
                const v = sampleCurve(curve, p.time);
                const under = c.get(curve.name) ?? 0;
                c.set(curve.name, under + (v - under) * p.weight);
            }
        }
        this._clips = this._clips.filter(p => p.weight > 0 || p.target > 0);
    }

    /** How much what is on holds back the blinks, the look and speech (1: not at all). */
    private _overrides(face: CompiledFace): { blink: number; look: number; mouth: number } {
        const out = { blink: 1, look: 1, mouth: 1 };
        for (const [name, w] of this._controls) {
            if (w <= 0) continue;
            const o = face.def.controls[name]?.overrides;
            if (!o) continue;
            for (const k of ['blink', 'look', 'mouth'] as const) {
                const kind = o[k];
                if (kind === 'block') { if (w > 0.5) out[k] = 0; }
                else if (kind === 'blend') out[k] = Math.min(out[k], 1 - Math.min(1, w));
            }
        }
        return out;
    }

    /** Speech over the mouth: the mouth's other motion eased back by the face's mouth blend, then the visemes. */
    private _mixSpeech(face: CompiledFace, mouth: number): void {
        if (!this._speech.size || mouth <= 0) return;
        const c = this._controls;
        const custom = face.def.custom;
        const back = 1 - (face.def.speech?.mouthBlend ?? FACE_DEFAULTS.mouthBlend) * mouth;
        for (const [k, v] of c) {
            const region = face.def.controls[k]?.region ?? faceControlInfo(k, custom)?.region;
            if (region === 'mouth' || region === 'jaw') c.set(k, v * back);
        }
        for (const [k, v] of this._speech) c.set(k, (c.get(k) ?? 0) + v * mouth);
    }

    private _updateBlink(factor: number, add: (k: string, v: number) => void): void {
        const t = this._time;
        const every = this._face?.def.life?.every ?? FACE_DEFAULTS.blinkEvery;
        if (this._blinkAt < 0 && t >= this._nextBlink) {
            this._blinkAt = t;
            this._blinkTwice = this._random() < 0.15;
        }
        if (this._blinkAt < 0) return;
        const s = t - this._blinkAt, length = BLINK_CLOSE + BLINK_HOLD + BLINK_OPEN;
        const shut = (s < BLINK_CLOSE ? s / BLINK_CLOSE : s < BLINK_CLOSE + BLINK_HOLD ? 1 : Math.max(0, 1 - (s - BLINK_CLOSE - BLINK_HOLD) / BLINK_OPEN)) * factor;
        if (this.has('blink')) add('blink', shut);
        else { add('blinkLeft', shut); add('blinkRight', shut); }
        if (s >= length) {
            if (this._blinkTwice) { this._blinkAt = t + 0.08; this._blinkTwice = false; }
            else { this._blinkAt = -1; this._nextBlink = t + every[0] + this._random() * (every[1] - every[0]); }
        }
    }

    // ---- the look ---------------------------------------------------------------------------------------------

    private _eyeBones(): boolean {
        const gaze = this._face?.def.look?.gaze ?? 'auto';
        return gaze !== 'morphs' && this._rigs.some(r => r.eyes.length > 0);
    }

    private _updateGaze(dt: number, factor: number, add: (k: string, v: number) => void): void {
        const def = this._face!.def;
        const limits = { ...FACE_DEFAULTS.limits, ...def.look?.limits };
        const darts = this.life.eyes && (this._host.eyeMovement ?? def.life?.eyes ?? true);
        if (!darts) { this._dart[0] = this._dart[1] = 0; }
        else if (this._time >= this._nextDart) {
            const wide = this._lookAt ? 0.25 : 1;
            this._dart[0] = (this._random() * 2 - 1) * 8 * wide;
            this._dart[1] = (this._random() * 2 - 1) * 5 * wide;
            this._nextDart = this._time + (this._lookAt ? 0.4 + this._random() * 1.1 : 0.8 + this._random() * 1.8);
        }
        const dir = this._lookDirection();
        const reference = this._reference();
        const follow = reference?.head ? clamp01(def.look?.follow ?? FACE_DEFAULTS.follow) : 0;
        let headYaw = 0, headPitch = 0;
        if (dir && follow > 0) {
            headYaw = Math.max(-limits.headYaw, Math.min(limits.headYaw, Math.atan2(dir[0], dir[2]) / DEG * follow));
            headPitch = Math.max(-limits.headPitch, Math.min(limits.headPitch, Math.atan2(dir[1], Math.hypot(dir[0], dir[2])) / DEG * follow));
        }
        const kh = 1 - Math.exp(-dt / HEAD_TAU);
        this._headAngles[0] = settle(this._headAngles[0] + (headYaw * factor - this._headAngles[0]) * kh);
        this._headAngles[1] = settle(this._headAngles[1] + (headPitch * factor - this._headAngles[1]) * kh);
        let yaw = 0, pitch = 0;
        if (dir) {
            const within = quat.invert(this._scratch.local, turnOf(this._scratch.local, this._headAngles[0], this._headAngles[1]));
            const d = vec3.transformQuat(this._scratch.dir, dir, within);
            if (d[2] > 0) { yaw = Math.atan2(d[0], d[2]) / DEG; pitch = Math.atan2(d[1], Math.hypot(d[0], d[2])) / DEG; }
        }
        this._gazeTarget[0] = Math.max(-limits.yaw, Math.min(limits.yaw, (yaw + this._dart[0]) * factor));
        this._gazeTarget[1] = Math.max(-limits.pitch, Math.min(limits.pitch, (pitch + this._dart[1]) * factor));
        const k = 1 - Math.exp(-dt / GAZE_TAU);
        this._gaze[0] = settle(this._gaze[0] + (this._gazeTarget[0] - this._gaze[0]) * k);
        this._gaze[1] = settle(this._gaze[1] + (this._gazeTarget[1] - this._gaze[1]) * k);
        const bones = this._eyeBones();
        if (!bones) {
            add('lookLeft', this._gaze[0] / limits.yaw);
            add('lookRight', -this._gaze[0] / limits.yaw);
            add('lookUp', this._gaze[1] / limits.pitch);
            add('lookDown', -this._gaze[1] / limits.pitch);
        }
        this._turnBones(bones);
    }

    private _lookDirection(): vec3 | null {
        const target = this._lookAt;
        if (!target) return null;
        const { m, eye } = this._scratch;
        this._headWorld(m, eye);
        const dir = vec3.create();
        if (target.node) mat4.getTranslation(dir, target.node.worldTransform);
        else vec3.copy(dir, target.point!);
        vec3.subtract(dir, dir, eye);
        const x = m[0] * dir[0] + m[1] * dir[1] + m[2] * dir[2];
        const y = m[4] * dir[0] + m[5] * dir[1] + m[6] * dir[2];
        const z = m[8] * dir[0] + m[9] * dir[1] + m[10] * dir[2];
        if (z <= 0) return null;
        return vec3.normalize(dir, vec3.set(dir, x, y, z));
    }

    private _headWorld(m: mat4, eye: vec3): void {
        const rig = this._reference();
        const head = rig?.head;
        if (rig && head) {
            const now = rig.animator.getUnturnedJointModelMatrix?.(head.joint) ?? rig.animator.getJointModelMatrix(head.joint);
            if (now) {
                mat4.multiply(m, rig.node.worldTransform, now);
                if (rig.eyesInHead) vec3.transformMat4(eye, rig.eyesInHead, m);
                else mat4.getTranslation(eye, m);
                mat4.multiply(this._scratch.turn, now, head.restInverse);
                mat4.multiply(m, rig.node.worldTransform, this._scratch.turn);
                normalizeColumns(m);
                return;
            }
        }
        mat4.copy(m, this._owner?.worldTransform ?? mat4.create());
        mat4.getTranslation(eye, m);
        normalizeColumns(m);
    }

    private _reference(): FaceRig | null {
        return this._rigs.find(r => r.head) ?? this._rigs.find(r => r.eyes.length) ?? null;
    }

    private _turnBones(eyes: boolean): void {
        const s = this._scratch;
        const headStill = Math.abs(this._headAngles[0]) < STILL && Math.abs(this._headAngles[1]) < STILL;
        const eyesStill = !eyes || (Math.abs(this._gaze[0]) < STILL && Math.abs(this._gaze[1]) < STILL);
        if (headStill && eyesStill) { this._releaseTurns(); return; }
        this._headWorld(s.m, s.eye);
        rotationOf(s.frame, s.m);
        conjugate(s.headTurn, s.frame, turnOf(s.local, this._headAngles[0], this._headAngles[1]));
        quat.multiply(s.eyeFrame, s.headTurn, s.frame);
        conjugate(s.eyeTurn, s.eyeFrame, turnOf(s.local, this._gaze[0], this._gaze[1]));
        for (const rig of this._rigs) {
            if (!rig.animator.setBoneTurns) continue;
            rotationOf(s.node, rig.node.worldTransform);
            quat.invert(s.nodeInv, s.node);
            const turns: { node: number; turn: quat }[] = [];
            const inModel = (q: quat) => quat.multiply(quat.create(), quat.multiply(s.out, s.nodeInv, q), s.node);
            if (rig.head && !headStill) turns.push({ node: rig.head.node, turn: inModel(s.headTurn) });
            if (eyes && !eyesStill) for (const e of rig.eyes) turns.push({ node: e, turn: inModel(s.eyeTurn) });
            rig.animator.setBoneTurns(turns.length ? turns : null);
            rig.turned = turns.length > 0;
        }
    }

    // ---- writing ----------------------------------------------------------------------------------------------

    private _writeMorphs(): void {
        const weights = this._out.morphs;
        const w = this._face?.def.wrinkles;
        const regions = w ? wrinkleWeights(w, c => this.valueOf(c), this._wrinkleWeights) : null;
        for (const model of this._models) {
            if (w && regions) {
                const was = model.wrinkle;
                if (was && was.normal === w.normal && was.mask === w.mask && was.base === w.base) for (let r = 0; r < 4; r++) was.weights[r] = regions[r];
                else model.wrinkle = { normal: w.normal, ...(w.mask ? { mask: w.mask } : {}), ...(w.base ? { base: w.base } : {}), weights: [...regions] };
            } else if (model.wrinkle) model.wrinkle = null;
            const state = model.morphState;
            if (!state) continue;
            state.shared = this._shared;
            state.consumed = this._consumed;
            const drivers = state.drivers;
            for (const name of drivers.keys()) if (!weights.has(name)) drivers.delete(name);
            for (const [name, weight] of weights) if (state.has(name)) drivers.set(name, weight);
        }
    }

    private _writeOffsets(): void {
        const bones = this._out.bones;
        for (const rig of this._rigs) {
            if (!rig.animator.setBoneOffsets) continue;
            rig.offsets.clear();
            for (const [name, d] of bones) {
                const node = rig.boneIndex.get(name);
                if (node !== undefined) rig.offsets.set(node, d);
            }
            if (rig.offsets.size) { rig.animator.setBoneOffsets(rig.offsets); rig.offset = true; }
            else if (rig.offset) { rig.animator.setBoneOffsets(null); rig.offset = false; }
        }
    }

    private _releaseModel(model: FaceScopeNode): void {
        if (model.wrinkle) model.wrinkle = null;
        const s = model.morphState;
        if (!s) return;
        s.drivers.clear();
        s.shared = null;
        s.consumed = null;
    }

    private _releaseRig(rig: FaceRig): void {
        if (rig.turned) { rig.animator.setBoneTurns?.(null); rig.turned = false; }
        if (rig.offset) { rig.animator.setBoneOffsets?.(null); rig.offset = false; }
    }

    private _releaseTurns(): void {
        for (const rig of this._rigs) if (rig.turned) { rig.animator.setBoneTurns?.(null); rig.turned = false; }
        this._headAngles[0] = this._headAngles[1] = 0;
    }

    private _release(): void {
        for (const m of this._models) this._releaseModel(m);
        for (const r of this._rigs) this._releaseRig(r);
    }
}
