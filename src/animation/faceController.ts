/**
 * A character's face, driven by SLOT (see faceProfile.ts): what a script sets (`face.set('happy', 1)`), faded in and
 * out; a living face's blinking and eye darts; and where its eyes look (`face.lookAt(node)`). Each frame the slots'
 * weights become morph weights through the profile and are ADDED to every morph model under the face's node (its
 * head, teeth and lashes alike: MorphState drivers), over what the asset's defaults, the animation and the held
 * values give.
 *
 * The node that carries the profile owns the controller (Node.faceProfile); the models it drives are found under
 * it. The eyes' place and facing come from a head bone when the skeleton has one, so a look follows the head as the
 * animation turns it; the face is taken to look along its model's +Z at rest. Blinking and eye darts run only where
 * animation does (a playing game, not Studio's authoring view); slots set by hand apply everywhere.
 */
import { mat4, vec3 } from 'gl-matrix';
import { faceMorphWeights, type FaceProfile } from './faceProfile';
import type { MorphState } from './morphState';

/** What the controller needs of a node: duck-typed, so this module never imports the scene graph (a cycle). */
interface FaceNode {
    readonly id: string;
    readonly children: readonly FaceNode[];
    readonly worldTransform: mat4;
    readonly isEditorOwned?: boolean;
    readonly morphState?: MorphState | null;
    readonly animator?: { getJointModelMatrix(joint: number): mat4 | null } | null;
    readonly model?: { skin?: { joints: { nodeIndex: number }[]; nodeNames?: Map<number, string> } | null } | null;
    readonly position?: ArrayLike<number>;
}

/** How far the eyes turn, degrees: side to side, and up and down. */
const MAX_YAW = 30, MAX_PITCH = 22;
/** A blink: closing, held shut, opening (s). */
const BLINK_CLOSE = 0.06, BLINK_HOLD = 0.04, BLINK_OPEN = 0.12;
/** How quickly the eyes reach where they are going (s): a dart is fast. */
const GAZE_TAU = 0.035;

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

export class FaceController {
    /** The blinking and eye darts, each on unless the profile turns it off; scripts may change them. */
    readonly life: { blink: boolean; eyes: boolean };
    private readonly _manual = new Map<string, ManualSlot>();
    private readonly _slots = new Map<string, number>();
    private readonly _morphWeights = new Map<string, number>();
    private _models: FaceNode[] = [];
    private _scanIn = 0;
    private readonly _random: () => number;
    private _time = 0;
    // Blinking.
    private _nextBlink: number;
    private _blinkAt = -1;
    private _blinkTwice = false;
    // Where the eyes are going (yaw, pitch in degrees, + is the character's left and up) and where they are.
    private _gaze = [0, 0];
    private _gazeTarget = [0, 0];
    private _dart = [0, 0];
    private _nextDart = 0.5;
    private _lookAt: { node?: { worldTransform: mat4 }; point?: vec3 } | null = null;
    private readonly _scratch = { m: mat4.create(), turn: mat4.create(), eye: vec3.create(), dir: vec3.create() };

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

    /** Blink now (where blinking runs: see {@link life}). */
    blink(): void { this._blinkAt = this._time; this._blinkTwice = false; }

    /** Look at a node or a world point; null looks ahead again. */
    lookAt(target: { worldTransform: mat4 } | ArrayLike<number> | null): void {
        if (!target) { this._lookAt = null; return; }
        if ('worldTransform' in (target as object)) this._lookAt = { node: target as { worldTransform: mat4 } };
        else { const p = target as ArrayLike<number>; this._lookAt = { point: vec3.fromValues(p[0], p[1], p[2]) }; }
    }

    /**
     * One frame: fades, then (when `alive`: a playing game) blinking, eye darts and the look; then the morphs. The
     * slots' weights become morph weights, added to every morph model under the face's node.
     */
    update(delta: number, alive: boolean): void {
        const dt = Math.max(0, Math.min(delta, 0.1));
        this._time += dt;
        const slots = this._slots;
        slots.clear();
        for (const [name, s] of this._manual) {
            if (s.value !== s.target) {
                const step = s.rate * dt;
                s.value = Math.abs(s.target - s.value) <= step ? s.target : s.value + Math.sign(s.target - s.value) * step;
            }
            if (s.value === 0 && s.target === 0) { this._manual.delete(name); continue; }
            slots.set(name, s.value);
        }
        if (alive) {
            this._updateBlink();
            this._updateGaze(dt);
        }
        this._write(faceMorphWeights(this._profile, slots, this._morphWeights));
    }

    /** Take the face's weights off every model it drives. */
    dispose(): void {
        for (const model of this._models) model.morphState?.drivers.clear();
        this._models = [];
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

    private _updateGaze(dt: number): void {
        if (!this.life.eyes) return;
        // Small darts about where the eyes are going: wider with nothing to look at.
        if (this._time >= this._nextDart) {
            const wide = this._lookAt ? 0.25 : 1;
            this._dart[0] = (this._random() * 2 - 1) * 8 * wide;
            this._dart[1] = (this._random() * 2 - 1) * 5 * wide;
            this._nextDart = this._time + (this._lookAt ? 0.4 + this._random() * 1.1 : 0.8 + this._random() * 1.8);
        }
        const look = this._lookAngles();
        this._gazeTarget[0] = Math.max(-MAX_YAW, Math.min(MAX_YAW, (look ? look[0] : 0) + this._dart[0]));
        this._gazeTarget[1] = Math.max(-MAX_PITCH, Math.min(MAX_PITCH, (look ? look[1] : 0) + this._dart[1]));
        const k = 1 - Math.exp(-dt / GAZE_TAU);
        this._gaze[0] += (this._gazeTarget[0] - this._gaze[0]) * k;
        this._gaze[1] += (this._gazeTarget[1] - this._gaze[1]) * k;
        this._add('lookLeft', this._gaze[0] / MAX_YAW);
        this._add('lookRight', -this._gaze[0] / MAX_YAW);
        this._add('lookUp', this._gaze[1] / MAX_PITCH);
        this._add('lookDown', -this._gaze[1] / MAX_PITCH);
    }

    /** The look's yaw and pitch (degrees) in the head's frame, or null with nothing to look at (or behind it). */
    private _lookAngles(): [number, number] | null {
        const target = this._lookAt;
        if (!target) return null;
        const { m, eye, dir } = this._scratch;
        if (!this._headWorld(m, eye)) return null;
        if (target.node) mat4.getTranslation(dir, target.node.worldTransform);
        else vec3.copy(dir, target.point!);
        vec3.subtract(dir, dir, eye);
        // Into the head's frame: +Z ahead, +Y up, +X its left.
        const x = m[0] * dir[0] + m[1] * dir[1] + m[2] * dir[2];
        const y = m[4] * dir[0] + m[5] * dir[1] + m[6] * dir[2];
        const z = m[8] * dir[0] + m[9] * dir[1] + m[10] * dir[2];
        if (z <= 0) return null;
        const deg = 180 / Math.PI;
        return [Math.atan2(x, z) * deg, Math.atan2(y, Math.hypot(x, z)) * deg];
    }

    /**
     * The head's world frame into `m` (rotation only, columns normalized) and its place into `eye`: through a head
     * bone when a model under the face has one (its turn since rest, applied to the model's axes, since the face
     * looks along the model's +Z at rest and a bone's own axes are its rig's business), else the face's node.
     */
    private _headWorld(m: mat4, eye: vec3): boolean {
        const head = this._headBone();
        if (head) {
            const now = head.node.animator?.getJointModelMatrix(head.joint) ?? head.rest;
            const turn = this._scratch.turn;
            mat4.multiply(m, head.node.worldTransform, now);
            mat4.getTranslation(eye, m);
            mat4.multiply(turn, now, head.restInverse);
            mat4.multiply(m, head.node.worldTransform, turn);
        } else {
            mat4.copy(m, this._root.worldTransform);
            mat4.getTranslation(eye, m);
        }
        for (const c of [0, 4, 8]) {
            const l = Math.hypot(m[c], m[c + 1], m[c + 2]) || 1;
            m[c] /= l; m[c + 1] /= l; m[c + 2] /= l;
        }
        return true;
    }

    private _head: { node: FaceNode; joint: number; rest: mat4; restInverse: mat4 } | null | undefined;
    /** The first model under the face whose skeleton names a head bone, its joint and its model matrix at rest. */
    private _headBone(): { node: FaceNode; joint: number; rest: mat4; restInverse: mat4 } | null {
        if (this._head !== undefined) return this._head;
        this._head = null;
        for (const node of this._models) {
            const skin = node.model?.skin;
            if (!skin?.nodeNames) continue;
            const joint = skin.joints.findIndex(j => /(^|[^a-z])head$/i.test((skin.nodeNames!.get(j.nodeIndex) ?? '').replace(/[_\-.:\s]+/g, ' ').trim()));
            if (joint < 0) continue;
            const rest = node.animator?.getJointModelMatrix(joint);
            if (!rest) continue;
            this._head = { node, joint, rest: mat4.clone(rest), restInverse: mat4.invert(mat4.create(), rest) ?? mat4.create() };
            break;
        }
        return this._head;
    }

    // ---- morphs -------------------------------------------------------------------------------------------------

    /** Every model under the face with morphs, looked for again now and then (parts come and go). */
    private _morphModels(): FaceNode[] {
        if (this._scanIn-- > 0) return this._models;
        this._scanIn = 30;
        const found: FaceNode[] = [];
        const walk = (n: FaceNode) => {
            if (n.isEditorOwned) return;
            if (n.morphState) found.push(n);
            for (const c of n.children) walk(c);
        };
        walk(this._root);
        // A model that left: take the face's weights off it.
        for (const old of this._models) if (!found.includes(old)) old.morphState?.drivers.clear();
        if (found.length !== this._models.length || found.some((n, i) => n !== this._models[i])) this._head = undefined;
        this._models = found;
        return found;
    }

    private _write(weights: ReadonlyMap<string, number>): void {
        for (const model of this._morphModels()) {
            const state = model.morphState;
            if (!state) continue;
            const drivers = state.drivers;
            for (const name of drivers.keys()) if (!weights.has(name)) drivers.delete(name);
            for (const [name, weight] of weights) if (state.has(name)) drivers.set(name, weight);
        }
    }
}
