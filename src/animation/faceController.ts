/**
 * A character's face, driven by SLOT (see faceProfile.ts): what a script sets (`face.set('happy', 1)`), faded in and
 * out; what the placement holds (`face.hold('happy', 0.3)`, saved with the node); a living face's blinking and eye
 * darts; and where its eyes look (`face.lookAt(node)`). Each frame the slots' weights become morph weights through
 * the profile and are ADDED to every morph model under the face's node (its head, teeth and lashes alike:
 * MorphState drivers), over what the asset's defaults, the animation and the held morph values give.
 *
 * The node that carries the profile owns the controller (Node.faceProfile); the models it drives are found under
 * it. A look turns the head bone part of the way (the profile's headFollow) and the eyes the rest: their bones when
 * the skeleton has eye bones, else the look slots' morphs (the profile's gaze says which). The face is taken to
 * look along its model's +Z at rest; the head's turn since rest carries that frame, so a look follows the head as
 * the animation turns it. Blinking, eye darts and looks run only where animation does (a playing game, not
 * Studio's authoring view); slots set or held by hand apply everywhere.
 */
import { mat3, mat4, quat, vec3 } from 'gl-matrix';
import { DEFAULT_HEAD_FOLLOW, faceBonesOf, faceMorphWeights, type FaceProfile } from './faceProfile';
import type { MorphState } from './morphState';

/** A model's animator, as far as a face uses it (duck-typed: animator.ts). */
interface FaceAnimator {
    getJointModelMatrix(joint: number): mat4 | null;
    getUnturnedJointModelMatrix?(joint: number): mat4 | null;
    setBoneTurns?(turns: readonly { node: number; turn: quat }[] | null): void;
}

/** What the controller needs of a node: duck-typed, so this module never imports the scene graph (a cycle). */
interface FaceNode {
    readonly id: string;
    readonly children: readonly FaceNode[];
    readonly worldTransform: mat4;
    readonly isEditorOwned?: boolean;
    readonly morphState?: MorphState | null;
    readonly animator?: FaceAnimator | null;
    readonly model?: {
        skin?: {
            joints: { nodeIndex: number }[];
            nodeNames?: Map<number, string>;
            nodeParents?: Map<number, number>;
            nodeTransforms?: Map<number, mat4>;
            morphOnly?: boolean;
        } | null;
    } | null;
}

/** A skinned model under the face whose skeleton has a head or eye bones: what a look turns on it. */
interface FaceRig {
    node: FaceNode;
    animator: FaceAnimator;
    /** The head's joint and node, and its model matrix at rest, inverted. */
    head: { joint: number; node: number; restInverse: mat4 } | null;
    /** The eye bones' nodes. */
    eyes: number[];
    /** The eyes' midpoint in the head's frame at rest (where a look is taken from). */
    eyesInHead: vec3 | null;
    /** Turns were set on it (to let go of). */
    turned: boolean;
}

/** How far the eyes turn, degrees: side to side, and up and down. */
const MAX_YAW = 30, MAX_PITCH = 22;
/** How far the head turns toward a look, degrees. */
const HEAD_MAX_YAW = 60, HEAD_MAX_PITCH = 30;
/** A blink: closing, held shut, opening (s). */
const BLINK_CLOSE = 0.06, BLINK_HOLD = 0.04, BLINK_OPEN = 0.12;
/** How quickly the eyes reach where they are going (s): a dart is fast. The head is slower. */
const GAZE_TAU = 0.035, HEAD_TAU = 0.25;
/** Below this (degrees) a turn is none. */
const STILL = 0.01;
const DEG = Math.PI / 180;

/** A small seeded random source, so a face's blinks and darts are the same from one run to the next. */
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

/** A slot set by hand: where it is, where it is going, and how fast (per second). */
interface ManualSlot { value: number; target: number; rate: number }

/** The model matrix of a skeleton node at rest: its node transforms multiplied down from the top. */
function restGlobal(skin: NonNullable<NonNullable<FaceNode['model']>['skin']>, node: number): mat4 {
    const chain: number[] = [];
    for (let n: number | undefined = node; n !== undefined && chain.length < 256; n = skin.nodeParents?.get(n)) chain.unshift(n);
    const m = mat4.create();
    for (const n of chain) {
        const t = skin.nodeTransforms?.get(n);
        if (t) mat4.multiply(m, m, t);
    }
    return m;
}

/** A matrix's rotation as a quaternion, its columns normalized (a scaled node turns as its axes do). */
function rotationOf(out: quat, m: mat4): quat {
    const r = mat3.fromMat4(mat3.create(), m);
    for (const c of [0, 3, 6]) {
        const l = Math.hypot(r[c], r[c + 1], r[c + 2]) || 1;
        r[c] /= l; r[c + 1] /= l; r[c + 2] /= l;
    }
    return quat.normalize(out, quat.fromMat3(out, r));
}

/** A turn by yaw (about up, + to the left) and pitch (+ up), degrees, in a frame looking along +Z. */
function turnOf(out: quat, yaw: number, pitch: number): quat {
    const y = quat.setAxisAngle(quat.create(), [0, 1, 0], yaw * DEG);
    const p = quat.setAxisAngle(quat.create(), [1, 0, 0], -pitch * DEG);
    return quat.multiply(out, y, p);
}

/** `frame * turn * frame^-1`: a turn written in a frame, in the frame's parent. */
function conjugate(out: quat, frame: quat, turn: quat): quat {
    const inv = quat.invert(quat.create(), frame);
    quat.multiply(out, frame, turn);
    return quat.multiply(out, out, inv);
}

export class FaceController {
    /** The blinking and eye darts, each on unless the profile turns it off; scripts may change them. */
    readonly life: { blink: boolean; eyes: boolean };
    private readonly _manual = new Map<string, ManualSlot>();
    private readonly _held = new Map<string, number>();
    private readonly _slots = new Map<string, number>();
    private readonly _morphWeights = new Map<string, number>();
    private _models: FaceNode[] = [];
    private _rigs: FaceRig[] = [];
    private _scanIn = 0;
    private readonly _random: () => number;
    private _time = 0;
    // Blinking.
    private _nextBlink: number;
    private _blinkAt = -1;
    private _blinkTwice = false;
    // The look: yaw and pitch in degrees, + is the character's left and up. The head's turn toward it, and the
    // eyes' within the turned head, where they are going and where they are.
    private _head = [0, 0];
    private _gaze = [0, 0];
    private _gazeTarget = [0, 0];
    private _dart = [0, 0];
    private _nextDart = 0.5;
    private _lookAt: { node?: { worldTransform: mat4 }; point?: vec3 } | null = null;
    private readonly _scratch = {
        m: mat4.create(), turn: mat4.create(), eye: vec3.create(), dir: vec3.create(),
        frame: quat.create(), local: quat.create(), headTurn: quat.create(), eyeFrame: quat.create(), eyeTurn: quat.create(),
        node: quat.create(), nodeInv: quat.create(), out: quat.create(),
    };

    constructor(private readonly _root: FaceNode, private _profile: FaceProfile) {
        this.life = { blink: _profile.life?.blink !== false, eyes: _profile.life?.eyes !== false };
        this._random = seeded(hash(_root.id));
        this._nextBlink = 1 + this._random() * 3;
    }

    get profile(): FaceProfile { return this._profile; }
    set profile(profile: FaceProfile) {
        this._profile = profile;
        this.life.blink = profile.life?.blink !== false;
        this.life.eyes = profile.life?.eyes !== false;
        this._scanIn = 0;
    }

    /** The slots this face binds. */
    get slots(): string[] { return Object.keys(this._profile.slots); }

    /** Whether the face binds `slot`. */
    has(slot: string): boolean { return !!this._profile.slots[slot]; }

    /** Move `slot` to `weight` (0..1) over `fade` seconds and hold it there. */
    set(slot: string, weight: number, fade = 0.15): void {
        if (!Number.isFinite(weight)) return;
        const s = this._manual.get(slot) ?? { value: 0, target: 0, rate: 0 };
        s.target = Math.max(0, Math.min(1, weight));
        s.rate = fade > 0 ? Math.abs(s.target - s.value) / fade : Infinity;
        this._manual.set(slot, s);
    }

    /** What a script has set `slot` to, now (0 when nothing has). */
    get(slot: string): number { return this._manual.get(slot)?.value ?? 0; }

    /** Let go of `slot` (every slot when none is named), fading back over `fade` seconds. */
    clear(slot?: string, fade = 0.15): void {
        for (const name of slot === undefined ? [...this._manual.keys()] : [slot]) this.set(name, 0, fade);
    }

    /**
     * What this placement holds `slot` at (0..1), saved with its node: the slot's weight with nothing else moving it,
     * under what scripts set and the living face adds. `null` (or 0) lets it go.
     */
    hold(slot: string, weight: number | null): void {
        if (weight === null || !Number.isFinite(weight) || weight <= 0) this._held.delete(slot);
        else this._held.set(slot, Math.min(1, weight));
    }

    /** The slots this placement holds, and at what. */
    get held(): ReadonlyMap<string, number> { return this._held; }

    /** Blink now (where blinking runs: see {@link life}). */
    blink(): void { this._blinkAt = this._time; this._blinkTwice = false; }

    /** Look at a node or a world point; null looks ahead again. */
    lookAt(target: { worldTransform: mat4 } | ArrayLike<number> | null): void {
        if (!target) { this._lookAt = null; return; }
        if ('worldTransform' in (target as object)) this._lookAt = { node: target as { worldTransform: mat4 } };
        else { const p = target as ArrayLike<number>; this._lookAt = { point: vec3.fromValues(p[0], p[1], p[2]) }; }
    }

    /**
     * One frame: fades, then (when `alive`: a playing game) blinking, eye darts and the look; then the morphs and
     * the bones. The slots' weights become morph weights, added to every morph model under the face's node.
     */
    update(delta: number, alive: boolean): void {
        const dt = Math.max(0, Math.min(delta, 0.1));
        this._time += dt;
        this._scan();
        const slots = this._slots;
        slots.clear();
        for (const [name, weight] of this._held) slots.set(name, weight);
        for (const [name, s] of this._manual) {
            if (s.value !== s.target) {
                const step = s.rate * dt;
                s.value = Math.abs(s.target - s.value) <= step ? s.target : s.value + Math.sign(s.target - s.value) * step;
            }
            if (s.value === 0 && s.target === 0) { this._manual.delete(name); continue; }
            this._add(name, s.value);
        }
        if (alive) {
            this._updateBlink();
            this._updateGaze(dt);
        } else this._letGo();
        this._write(faceMorphWeights(this._profile, slots, this._morphWeights));
    }

    /** Take the face's weights off every model it drives, and its turns off their bones. */
    dispose(): void {
        for (const model of this._models) model.morphState?.drivers.clear();
        this._letGo();
        this._models = [];
        this._rigs = [];
    }

    // ---- life ---------------------------------------------------------------------------------------------------

    private _add(slot: string, weight: number): void {
        if (weight <= 0) return;
        this._slots.set(slot, Math.min(1, (this._slots.get(slot) ?? 0) + weight));
    }

    private _updateBlink(): void {
        if (!this.life.blink) return;
        const t = this._time;
        if (this._blinkAt < 0 && t >= this._nextBlink) {
            this._blinkAt = t;
            this._blinkTwice = this._random() < 0.15;
        }
        if (this._blinkAt < 0) return;
        const s = t - this._blinkAt, length = BLINK_CLOSE + BLINK_HOLD + BLINK_OPEN;
        const shut = s < BLINK_CLOSE ? s / BLINK_CLOSE : s < BLINK_CLOSE + BLINK_HOLD ? 1 : Math.max(0, 1 - (s - BLINK_CLOSE - BLINK_HOLD) / BLINK_OPEN);
        if (this.has('blink')) this._add('blink', shut);
        else { this._add('blinkLeft', shut); this._add('blinkRight', shut); }
        if (s >= length) {
            if (this._blinkTwice) { this._blinkAt = t + 0.08; this._blinkTwice = false; }
            else { this._blinkAt = -1; this._nextBlink = t + 2 + this._random() * 4; }
        }
    }

    /** Whether the eyes turn by their bones: where the skeleton has eye bones, unless the profile says morphs. */
    private _eyeBones(): boolean {
        return this._profile.gaze !== 'morphs' && this._rigs.some(r => r.eyes.length > 0);
    }

    private _updateGaze(dt: number): void {
        // Small darts about where the eyes are going: wider with nothing to look at.
        if (!this.life.eyes) { this._dart[0] = this._dart[1] = 0; }
        else if (this._time >= this._nextDart) {
            const wide = this._lookAt ? 0.25 : 1;
            this._dart[0] = (this._random() * 2 - 1) * 8 * wide;
            this._dart[1] = (this._random() * 2 - 1) * 5 * wide;
            this._nextDart = this._time + (this._lookAt ? 0.4 + this._random() * 1.1 : 0.8 + this._random() * 1.8);
        }
        const dir = this._lookDirection();
        // The head takes its share of the look, slowly.
        const reference = this._reference();
        const follow = reference?.head ? Math.max(0, Math.min(1, this._profile.headFollow ?? DEFAULT_HEAD_FOLLOW)) : 0;
        let headYaw = 0, headPitch = 0;
        if (dir && follow > 0) {
            headYaw = Math.max(-HEAD_MAX_YAW, Math.min(HEAD_MAX_YAW, Math.atan2(dir[0], dir[2]) / DEG * follow));
            headPitch = Math.max(-HEAD_MAX_PITCH, Math.min(HEAD_MAX_PITCH, Math.atan2(dir[1], Math.hypot(dir[0], dir[2])) / DEG * follow));
        }
        const kh = 1 - Math.exp(-dt / HEAD_TAU);
        this._head[0] = settle(this._head[0] + (headYaw - this._head[0]) * kh);
        this._head[1] = settle(this._head[1] + (headPitch - this._head[1]) * kh);
        // The eyes the rest, within the head as it is turned now.
        let yaw = 0, pitch = 0;
        if (dir) {
            const within = quat.invert(this._scratch.local, turnOf(this._scratch.local, this._head[0], this._head[1]));
            const d = vec3.transformQuat(this._scratch.dir, dir, within);
            if (d[2] > 0) { yaw = Math.atan2(d[0], d[2]) / DEG; pitch = Math.atan2(d[1], Math.hypot(d[0], d[2])) / DEG; }
        }
        this._gazeTarget[0] = Math.max(-MAX_YAW, Math.min(MAX_YAW, yaw + this._dart[0]));
        this._gazeTarget[1] = Math.max(-MAX_PITCH, Math.min(MAX_PITCH, pitch + this._dart[1]));
        const k = 1 - Math.exp(-dt / GAZE_TAU);
        this._gaze[0] = settle(this._gaze[0] + (this._gazeTarget[0] - this._gaze[0]) * k);
        this._gaze[1] = settle(this._gaze[1] + (this._gazeTarget[1] - this._gaze[1]) * k);
        const bones = this._eyeBones();
        if (!bones) {
            this._add('lookLeft', this._gaze[0] / MAX_YAW);
            this._add('lookRight', -this._gaze[0] / MAX_YAW);
            this._add('lookUp', this._gaze[1] / MAX_PITCH);
            this._add('lookDown', -this._gaze[1] / MAX_PITCH);
        }
        this._turnBones(bones);
    }

    /** The look's direction (unit) in the head's frame (+Z ahead, +Y up, +X its left), or null with nothing to look at (or behind it). */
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

    /**
     * The head's world frame into `m` (rotation only, columns normalized) and where the eyes are into `eye`: through
     * the head bone of the first model under the face that has one (its turn since rest, applied to the model's
     * axes, since the face looks along the model's +Z at rest and a bone's own axes are its rig's business), as the
     * pose left it before the face turned it; else the face's node.
     */
    private _headWorld(m: mat4, eye: vec3): void {
        const rig = this._reference();
        const head = rig?.head;
        if (rig && head) {
            const now = rig.animator.getUnturnedJointModelMatrix?.(head.joint) ?? rig.animator.getJointModelMatrix(head.joint);
            if (now) {
                const turn = this._scratch.turn;
                mat4.multiply(m, rig.node.worldTransform, now);
                if (rig.eyesInHead) vec3.transformMat4(eye, rig.eyesInHead, m);
                else mat4.getTranslation(eye, m);
                mat4.multiply(turn, now, head.restInverse);
                mat4.multiply(m, rig.node.worldTransform, turn);
                normalizeColumns(m);
                return;
            }
        }
        mat4.copy(m, this._root.worldTransform);
        mat4.getTranslation(eye, m);
        normalizeColumns(m);
    }

    /** The rig a look is taken from: the first with a head bone, else the first with eyes. */
    private _reference(): FaceRig | null {
        return this._rigs.find(r => r.head) ?? this._rigs[0] ?? null;
    }

    /**
     * The head's turn, and the eyes' when `eyes`, on every rig under the face: written in the face's frame, turned
     * into world space through the head as the pose left it, and into each model's own.
     */
    private _turnBones(eyes: boolean): void {
        const s = this._scratch;
        const headStill = Math.abs(this._head[0]) < STILL && Math.abs(this._head[1]) < STILL;
        const eyesStill = !eyes || (Math.abs(this._gaze[0]) < STILL && Math.abs(this._gaze[1]) < STILL);
        if (headStill && eyesStill) { this._letGo(); return; }
        this._headWorld(s.m, s.eye);
        rotationOf(s.frame, s.m);
        conjugate(s.headTurn, s.frame, turnOf(s.local, this._head[0], this._head[1]));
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

    /** Take the face's turns off every bone it turned. */
    private _letGo(): void {
        for (const rig of this._rigs) {
            if (!rig.turned) continue;
            rig.animator.setBoneTurns?.(null);
            rig.turned = false;
        }
        this._head[0] = this._head[1] = 0;
    }

    // ---- what the face drives -----------------------------------------------------------------------------------

    /**
     * The models under the face: those with morphs, and the skinned ones whose skeletons have a head or eye bones.
     * Looked for again now and then (parts come and go).
     */
    private _scan(): void {
        if (this._scanIn-- > 0) return;
        this._scanIn = 30;
        const found: FaceNode[] = [];
        const rigged: FaceNode[] = [];
        const walk = (n: FaceNode) => {
            if (n.isEditorOwned) return;
            if (n.morphState) found.push(n);
            const skin = n.model?.skin;
            if (n.animator && skin?.nodeNames && !skin.morphOnly) rigged.push(n);
            for (const c of n.children) walk(c);
        };
        walk(this._root);
        // A model that left: take the face's weights and turns off it.
        for (const old of this._models) if (!found.includes(old)) old.morphState?.drivers.clear();
        this._models = found;
        const kept = new Map(this._rigs.map(r => [r.node, r]));
        const rigs: FaceRig[] = [];
        for (const node of rigged) {
            const rig = this._rigOf(node, kept.get(node));
            if (rig) rigs.push(rig);
        }
        for (const old of this._rigs) if (old.turned && !rigs.includes(old)) old.animator.setBoneTurns?.(null);
        this._rigs = rigs;
    }

    /** A skinned model's head and eye bones (joints only: the pose turns nothing else), or null with neither. */
    private _rigOf(node: FaceNode, old: FaceRig | undefined): FaceRig | null {
        const skin = node.model!.skin!;
        const animator = node.animator!;
        const jointOf = new Map(skin.joints.map((j, i) => [j.nodeIndex, i]));
        const names: [number, string][] = [];
        for (const [n, name] of skin.nodeNames!) if (jointOf.has(n)) names.push([n, name]);
        const bones = faceBonesOf(names, this._profile.bones);
        const eyes = [bones.eyeLeft, bones.eyeRight].filter((n): n is number => n !== undefined);
        if (bones.head === undefined && !eyes.length) {
            if (old?.turned) animator.setBoneTurns?.(null);
            return null;
        }
        let head: FaceRig['head'] = null, eyesInHead: vec3 | null = null;
        if (bones.head !== undefined) {
            const rest = restGlobal(skin, bones.head);
            const restInverse = mat4.invert(mat4.create(), rest) ?? mat4.create();
            head = { joint: jointOf.get(bones.head)!, node: bones.head, restInverse };
            if (eyes.length) {
                eyesInHead = vec3.create();
                for (const e of eyes) vec3.add(eyesInHead, eyesInHead, mat4.getTranslation(vec3.create(), restGlobal(skin, e)));
                vec3.scale(eyesInHead, eyesInHead, 1 / eyes.length);
                vec3.transformMat4(eyesInHead, eyesInHead, restInverse);
            }
        }
        if (old && old.animator === animator && old.head?.node === head?.node && old.eyes.join() === eyes.join()) {
            old.head = head; old.eyesInHead = eyesInHead;
            return old;
        }
        if (old?.turned) animator.setBoneTurns?.(null);
        return { node, animator, head, eyes, eyesInHead, turned: false };
    }

    private _write(weights: ReadonlyMap<string, number>): void {
        for (const model of this._models) {
            const state = model.morphState;
            if (!state) continue;
            const drivers = state.drivers;
            for (const name of drivers.keys()) if (!weights.has(name)) drivers.delete(name);
            for (const [name, weight] of weights) if (state.has(name)) drivers.set(name, weight);
        }
    }
}

/** An angle close enough to nothing is nothing (so a face at rest lets go of its bones). */
function settle(degrees: number): number { return Math.abs(degrees) < 1e-3 ? 0 : degrees; }

function normalizeColumns(m: mat4): void {
    for (const c of [0, 4, 8]) {
        const l = Math.hypot(m[c], m[c + 1], m[c + 2]) || 1;
        m[c] /= l; m[c + 1] /= l; m[c + 2] /= l;
    }
}
