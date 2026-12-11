import type { BodyHandle, JointMotor, Out } from '../types';
import type { JointRecordV2 } from './jointDesc';
import { normalizeMotor } from './jointDesc';
import { sizedMotor } from './jointMass';

// What a general joint reads back (PhysicsWorld.readJoint), and the runtime state a world keeps for each: the
// same on every backend, so the physics worker's copy (jointCopy.ts) sends and lands it the same way.

/** readJoint's layout: [flags, position ×6, velocity ×6, force, torque]. */
export const JS_FLAGS = 0;
/** Per axis (JointAxisIndex): m along the sliding axes, rad about the turning ones (a distance joint: [distance, 0…]). */
export const JS_POSITION = 1;
/** Per axis: m/s, rad/s. */
export const JS_VELOCITY = 7;
/** N: the force holding the joint together (motors and friction aside), over the last substep. */
export const JS_FORCE = 13;
/** N·m: the torque holding it. */
export const JS_TORQUE = 14;
export const JOINT_STATE_SIZE = 15;

/** JS_FLAGS bits. */
export const JOINT_ENABLED = 1, JOINT_BROKEN = 2;

/**
 * A general joint's runtime state in a world: what it was made of, its bodies, what has been changed on it since
 * (motors, held offsets, on or off — `version` counts those, for a copy to send), and its last loads.
 */
export class JointState {
    public readonly motors: JointMotor[];
    public readonly offsets: (number | null)[];
    public enabled = true;
    public broken = false;
    /** Bumped by every change made after it was built: setJointEnabled, setJointMotor, setJointOffset. */
    public version = 0;
    /** The last substep's loads (N, N·m), where measured (record.report). */
    public force = 0;
    public torque = 0;
    /** Loads and the broken flag a copy's step landed (the physics worker): what readJoint answers, until it steps itself. */
    public landed = false;

    constructor(public readonly record: JointRecordV2, public readonly a: BodyHandle, public readonly b: BodyHandle | null, public readonly collideConnected: boolean) {
        this.motors = record.axes.map(x => x.motor);
        this.offsets = record.axes.map(x => x.offset);
    }

    /** Pulling on its bodies: on, and not broken. */
    public get active(): boolean { return this.enabled && !this.broken; }

    /** Whether axis `i` takes a motor (anything but a held axis; none on a distance joint). */
    public motorable(i: number): boolean {
        return this.record.kind === 'sixDof' && i >= 0 && i < 6 && this.record.axes[i].mode !== 'locked';
    }

    /** Set axis `i`'s motor; false when the axis takes none or it is unchanged. */
    public setMotor(i: number, motor: JointMotor): boolean {
        if (!this.motorable(i)) return false;
        const m = sizedMotor(normalizeMotor(motor), this.record.masses?.[i]), was = this.motors[i];
        if (sameMotor(m, was)) return false;
        this.motors[i] = m;
        this.version++;
        return true;
    }

    /** Set axis `i`'s held offset; false when it has none (made without one) or it is unchanged. */
    public setOffset(i: number, value: number): boolean {
        if (i < 0 || i >= 6 || this.offsets[i] === null || !Number.isFinite(value) || this.offsets[i] === value) return false;
        this.offsets[i] = value;
        this.version++;
        return true;
    }

    public setEnabled(enabled: boolean): boolean {
        if (this.enabled === enabled) return false;
        this.enabled = enabled;
        this.version++;
        return true;
    }

    /** The flags word (JS_FLAGS). */
    public get flags(): number { return (this.enabled ? JOINT_ENABLED : 0) | (this.broken ? JOINT_BROKEN : 0); }
}

export function sameMotor(a: JointMotor, b: JointMotor): boolean {
    if (a.mode !== b.mode) return false;
    if (a.mode === 'off' || b.mode === 'off') return true;
    if (a.target !== b.target || a.maxForce !== b.maxForce) return false;
    if (a.mode === 'position' && b.mode === 'position') return a.frequency === b.frequency && a.damping === b.damping && a.mass === b.mass;
    return true;
}

/** The loads and flags into a readJoint row (the measured geometry is written separately). */
export function writeLoads(state: JointState, out: Out): void {
    out[JS_FLAGS] = state.flags;
    out[JS_FORCE] = state.force;
    out[JS_TORQUE] = state.torque;
}

/**
 * Whether the loads just measured break the joint: it lets go for good (latched; the backend stops it pulling).
 * True the substep it breaks. Counted as a change (`version`): a copy that took over is told it is broken.
 */
export function checkBreak(state: JointState): boolean {
    if (state.broken || !state.enabled) return false;
    const r = state.record;
    if (!(state.force > r.breakForce) && !(state.torque > r.breakTorque)) return false;
    state.broken = true;
    state.version++;
    return true;
}
