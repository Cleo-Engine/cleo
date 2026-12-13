import type { JointAxis, JointDescV2, JointFrame, JointMotor, JointSpring, Q4, V3 } from '../types';

// The general joints (JointDescV2) as every backend builds them: checked, defaulted and flattened into plain data
// (a JointRecordV2) that a world keeps, a copy in the physics worker is sent, and the shared measuring reads.
// Leaf: types only, nothing outside src/physics.

/** One axis of a six-axis joint, every field set (see JointAxis). */
export interface NormalizedAxis {
    mode: 'locked' | 'free' | 'limited';
    /** `limited`: the range (a cone's swing: -half..half). */
    min: number;
    max: number;
    /** `limited`, sliding axes only: soft limits. */
    spring: JointSpring | null;
    /** As made; changed later through setJointMotor (the joint's runtime state, not this). */
    motor: JointMotor;
    friction: number;
    /** `locked` and moveable (setJointOffset): where it is held. Null: at 0, for good. */
    offset: number | null;
}

/**
 * A general joint as a world keeps it, its bodies aside (the backend's record names them). Frames are in each
 * body's frame from its node origin (a backend that measures from the centre of mass moves them itself). A
 * distance joint's frames are its anchors, unturned.
 */
export interface JointRecordV2 {
    kind: 'sixDof' | 'distance';
    frameA: JointFrame;
    frameB: JointFrame;
    /** Six axes (see JointAxisIndex); a distance joint's are all free. */
    axes: NormalizedAxis[];
    swing: 'cone' | 'pyramid';
    /** Distance: the range of the anchors' distance, and its spring (soft limits). */
    min: number;
    max: number;
    spring: JointSpring | null;
    /** N and N·m; Infinity: never breaks. */
    breakForce: number;
    breakTorque: number;
    /** Its loads are measured (break thresholds, or asked for). */
    report: boolean;
    /**
     * The mass or inertia each axis moves (joint/jointMass.ts), worked out when the joint was made: what a spring or
     * position motor that names no mass is sized for. Absent: sized by each backend's own effective mass.
     */
    masses?: number[];
}

const OFF: JointMotor = { mode: 'off' };
const FREE: NormalizedAxis = { mode: 'free', min: 0, max: 0, spring: null, motor: OFF, friction: 0, offset: null };
const IDENTITY: Q4 = [0, 0, 0, 1];
/** The most a motor or friction may push with (a finite stand-in for "as hard as it takes"). */
export const MAX_JOINT_FORCE = 1e12;

const finite = (x: number | undefined, fallback: number): number => (x !== undefined && Number.isFinite(x) ? x : fallback);

function unit(q: Q4 | undefined): Q4 {
    if (!q) return IDENTITY;
    const n = Math.hypot(q[0], q[1], q[2], q[3]);
    return n > 1e-12 ? [q[0] / n, q[1] / n, q[2] / n, q[3] / n] : IDENTITY;
}

function vec(v: V3 | undefined): V3 { return v ? [finite(v[0], 0), finite(v[1], 0), finite(v[2], 0)] : [0, 0, 0]; }

function frame(f: JointFrame | undefined): JointFrame { return { position: vec(f?.position), rotation: unit(f?.rotation) }; }

export function normalizeSpring(s: JointSpring | undefined | null): JointSpring | null {
    if (!s || !(s.frequency > 0)) return null;
    const out: JointSpring = { frequency: s.frequency, damping: Math.max(0, finite(s.damping, 0)) };
    if (s.mass !== undefined && s.mass > 0 && Number.isFinite(s.mass)) out.mass = s.mass;
    return out;
}

export function normalizeMotor(m: JointMotor | undefined | null): JointMotor {
    if (!m || m.mode === 'off') return OFF;
    const maxForce = Math.min(MAX_JOINT_FORCE, Math.max(0, m.maxForce > 0 || m.maxForce === Infinity ? m.maxForce : 0));
    if (!(maxForce > 0)) return OFF;
    if (m.mode === 'velocity') return { mode: 'velocity', target: finite(m.target, 0), maxForce };
    if (!(m.frequency > 0)) return OFF;
    const out: JointMotor = { mode: 'position', target: finite(m.target, 0), frequency: m.frequency, damping: Math.max(0, finite(m.damping, 0)), maxForce };
    if (m.mass !== undefined && m.mass > 0 && Number.isFinite(m.mass)) out.mass = m.mass;
    return out;
}

function axis(a: JointAxis | undefined, index: number): NormalizedAxis {
    if (!a) return { ...FREE, mode: 'locked' };
    let mode: NormalizedAxis['mode'] = a.mode === 'free' || a.mode === 'limited' ? a.mode : 'locked';
    let min = finite(a.min, 0), max = finite(a.max, 0);
    if (min > max) [min, max] = [max, min];
    let offset: number | null = mode === 'locked' && a.offset !== undefined && Number.isFinite(a.offset) ? a.offset : null;
    // A range of nothing is an axis held where it is.
    if (mode === 'limited' && max - min < 1e-9) { mode = 'locked'; offset = min; }
    return {
        mode,
        min: mode === 'limited' ? min : 0,
        max: mode === 'limited' ? max : 0,
        spring: mode === 'limited' && index < 3 ? normalizeSpring(a.spring) : null,
        motor: mode === 'locked' ? OFF : normalizeMotor(a.motor),
        friction: mode === 'locked' ? 0 : Math.min(MAX_JOINT_FORCE, Math.max(0, finite(a.friction, 0))),
        offset,
    };
}

/** A general joint's description, checked and defaulted. */
export function normalizeJoint(desc: JointDescV2): JointRecordV2 {
    const breakForce = desc.breakForce !== undefined && desc.breakForce > 0 ? desc.breakForce : Infinity;
    const breakTorque = desc.breakTorque !== undefined && desc.breakTorque > 0 ? desc.breakTorque : Infinity;
    const report = !!desc.report || Number.isFinite(breakForce) || Number.isFinite(breakTorque);
    if (desc.kind === 'distance') {
        let min = Math.max(0, finite(desc.min, 0)), max = Math.max(0, finite(desc.max, min));
        if (min > max) [min, max] = [max, min];
        return {
            kind: 'distance',
            frameA: { position: vec(desc.anchorA), rotation: IDENTITY }, frameB: { position: vec(desc.anchorB), rotation: IDENTITY },
            axes: [0, 1, 2, 3, 4, 5].map(() => ({ ...FREE })), swing: 'cone',
            min, max, spring: normalizeSpring(desc.spring), breakForce, breakTorque, report,
        };
    }
    const axes = [0, 1, 2, 3, 4, 5].map(i => axis(desc.axes[i], i));
    // A cone is symmetric: its half angles are the larger magnitude of each swing's range.
    let swing: 'cone' | 'pyramid' = desc.swing === 'pyramid' ? 'pyramid' : 'cone';
    // A held swing that can be moved (a wheel's steering) needs each swing on its own.
    if (axes[4].offset !== null || axes[5].offset !== null) swing = 'pyramid';
    if (swing === 'cone') for (const i of [4, 5]) {
        const a = axes[i];
        if (a.mode !== 'limited') continue;
        const half = Math.max(Math.abs(a.min), Math.abs(a.max));
        a.min = -half; a.max = half;
    }
    return {
        kind: 'sixDof', frameA: frame(desc.frameA), frameB: frame(desc.frameB), axes, swing,
        min: 0, max: 0, spring: null, breakForce, breakTorque, report,
    };
}

/** Whether a joint's limited swing is held by a cone: both swings limited (or one held), symmetric. */
export function isConeSwing(record: JointRecordV2): boolean {
    return record.swing === 'cone' && record.axes[4].mode !== 'free' && record.axes[5].mode !== 'free'
        && (record.axes[4].mode === 'limited' || record.axes[5].mode === 'limited');
}

// ---- quaternion and frame arithmetic (plain numbers, [x y z w]) ----

/** `q` applied to `v`, into `out`. */
export function rotateV(q: ArrayLike<number>, x: number, y: number, z: number, out: number[], at = 0): number[] {
    const qx = q[0], qy = q[1], qz = q[2], qw = q[3];
    const tx = 2 * (qy * z - qz * y), ty = 2 * (qz * x - qx * z), tz = 2 * (qx * y - qy * x);
    out[at] = x + qw * tx + (qy * tz - qz * ty);
    out[at + 1] = y + qw * ty + (qz * tx - qx * tz);
    out[at + 2] = z + qw * tz + (qx * ty - qy * tx);
    return out;
}

/** `a · b`, into `out`. */
export function mulQ(a: ArrayLike<number>, b: ArrayLike<number>, out: number[]): number[] {
    const ax = a[0], ay = a[1], az = a[2], aw = a[3], bx = b[0], by = b[1], bz = b[2], bw = b[3];
    out[0] = aw * bx + ax * bw + ay * bz - az * by;
    out[1] = aw * by - ax * bz + ay * bw + az * bx;
    out[2] = aw * bz + ax * by - ay * bx + az * bw;
    out[3] = aw * bw - ax * bx - ay * by - az * bz;
    return out;
}

/** `conj(a) · b`: b seen from a. */
export function relQ(a: ArrayLike<number>, b: ArrayLike<number>, out: number[]): number[] {
    return mulQ([-a[0], -a[1], -a[2], a[3]], b, out);
}

/** The rotation by the rotation vector (x, y, z) (axis times angle), into `out`. */
export function fromRotationVector(x: number, y: number, z: number, out: number[]): number[] {
    const angle = Math.hypot(x, y, z);
    if (angle < 1e-12) { out[0] = x / 2; out[1] = y / 2; out[2] = z / 2; out[3] = 1; return out; }
    const s = Math.sin(angle / 2) / angle;
    out[0] = x * s; out[1] = y * s; out[2] = z * s; out[3] = Math.cos(angle / 2);
    return out;
}

/**
 * A relative rotation `q` (A's joint frame in B's) as swing · twist, twist about X: into `out`, [twist, swingY,
 * swingZ] radians, the swing as a rotation vector in B's frame (its Y and Z parts). Twist in (-π, π].
 */
export function swingTwist(q: ArrayLike<number>, out: number[], at = 0): number[] {
    let qx = q[0], qy = q[1], qz = q[2], qw = q[3];
    if (qw < 0) { qx = -qx; qy = -qy; qz = -qz; qw = -qw; }
    const tn = Math.hypot(qx, qw);
    let tx = 0, tw = 1;
    if (tn > 1e-9) { tx = qx / tn; tw = qw / tn; }
    out[at] = 2 * Math.atan2(tx, tw);
    // swing = q · conj(twist): its X part is 0.
    const sy = qy * tw - qz * tx, sz = qz * tw + qy * tx, sw = qw * tw + qx * tx;
    const sn = Math.hypot(sy, sz);
    if (sn < 1e-12) { out[at + 1] = 2 * sy; out[at + 2] = 2 * sz; return out; }
    const angle = 2 * Math.atan2(sn, sw);
    out[at + 1] = angle * sy / sn;
    out[at + 2] = angle * sz / sn;
    return out;
}

/**
 * The rotation a joint's held axes hold A at, relative to B: the swing offsets' rotation, then the twist's
 * (each 0 when the axis has none). B's frame turned by this is where A's frame is held.
 */
export function heldRotation(offsets: ArrayLike<number | null>, out: number[]): number[] {
    const ot = offsets[3] ?? 0, oy = offsets[4] ?? 0, oz = offsets[5] ?? 0;
    const swing = fromRotationVector(0, oy, oz, [0, 0, 0, 1]);
    const twist = [Math.sin(ot / 2), 0, 0, Math.cos(ot / 2)];
    return mulQ(swing, twist, out);
}
