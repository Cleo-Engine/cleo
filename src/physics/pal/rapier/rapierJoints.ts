import type { ImpulseJoint, RigidBody, World } from '@dimforge/rapier3d-compat';
import type { JointMotor, JointSpring } from '../types';
import type { JointRecordV2 } from '../joint/jointDesc';
import { heldRotation, mulQ, rotateV } from '../joint/jointDesc';
import type { JointState } from '../joint/jointState';
import type { rapier } from './load';

// The general joints (JointDescV2) on Rapier: each one generic joint, its locked axes masked, its limits and motors
// set per axis (Rapier's impulse joints take them on any of the six axes, through the joint set, rapier.js wrapping
// them only for its one-axis joints); a distance joint a rope (Rapier's coupled linear axes, limited [min, max]).
//
//  - Body 1 is B (the world's anchor, a fixed body without colliders, for a joint to the world) and body 2 is A, so
//    Rapier's relative pose — frame 2 in frame 1 — is the layer's A relative to B.
//  - A held axis's offset (a wheel's steering) turns or moves B's frame, which Rapier then holds A's to.
//  - Rapier's limits are hard: a soft limit (a spring past it) is the axis's motor pulling to the bound it passed,
//    switched each substep (RapierJointV2.softStep).
//  - Rapier reports no joint impulse: loads are estimated from how the bodies moved (JointLoadEstimator).

type R = ReturnType<typeof rapier>;

/** Rapier's per-axis joint calls, on its joint set (rapier.js exposes them for unit joints only). */
interface RawJointSet {
    jointSetLimits(h: number, axis: number, min: number, max: number): void;
    jointConfigureMotorModel(h: number, axis: number, model: number): void;
    jointConfigureMotor(h: number, axis: number, targetPos: number, targetVel: number, stiffness: number, damping: number): void;
    jointSetMotorMaxForce(h: number, axis: number, maxForce: number): void;
}

/** How hard a velocity motor holds its speed (Rapier's motor damping, mass-normalised: 1/s). */
const VELOCITY_GAIN = 1e4;
/** Wide enough to be no limit at all. */
const UNLIMITED = 1e6;

const ACCELERATION = 0, FORCE = 1;

function rawSet(joint: ImpulseJoint): RawJointSet { return (joint as unknown as { rawSet: RawJointSet }).rawSet; }

/** B's frame as A is held to it: its anchor moved and its rotation turned by the held axes' offsets. */
function heldFrame(record: JointRecordV2, offsets: ArrayLike<number | null>): { anchor: { x: number; y: number; z: number }; rotation: { x: number; y: number; z: number; w: number } } {
    const fb = record.frameB;
    const lin = rotateV(fb.rotation, offsets[0] ?? 0, offsets[1] ?? 0, offsets[2] ?? 0, [0, 0, 0]);
    const q = mulQ(fb.rotation, heldRotation(offsets, [0, 0, 0, 1]), [0, 0, 0, 1]);
    return {
        anchor: { x: fb.position[0] + lin[0], y: fb.position[1] + lin[1], z: fb.position[2] + lin[2] },
        rotation: { x: q[0], y: q[1], z: q[2], w: q[3] },
    };
}

/** Build a general joint's Rapier joint, as its record and runtime state say now. `body1` is B (or the anchor). */
export function buildJointV2(R: R, world: World, body1: RigidBody, body2: RigidBody, record: JointRecordV2, state: JointState): ImpulseJoint {
    const fa = record.frameA;
    const anchor2 = { x: fa.position[0], y: fa.position[1], z: fa.position[2] };
    let joint: ImpulseJoint;
    if (record.kind === 'distance') {
        const fb = record.frameB;
        const anchor1 = { x: fb.position[0], y: fb.position[1], z: fb.position[2] };
        joint = world.createImpulseJoint(R.JointData.rope(Math.max(record.max, 1e-6), anchor1, anchor2), body1, body2, true);
        const raw = rawSet(joint);
        if (record.spring) raw.jointSetLimits(joint.handle, R.JointAxis.LinX, 0, UNLIMITED);
        else raw.jointSetLimits(joint.handle, R.JointAxis.LinX, record.min, record.max);
    } else {
        let mask = 0;
        for (let i = 0; i < 6; i++) if (record.axes[i].mode === 'locked') mask |= 1 << i;
        const held = heldFrame(record, state.offsets);
        joint = world.createImpulseJoint(R.JointData.generic(held.anchor, anchor2, { x: 1, y: 0, z: 0 }, mask), body1, body2, true);
        joint.setFrameX1(held.rotation);
        joint.setFrameX2({ x: fa.rotation[0], y: fa.rotation[1], z: fa.rotation[2], w: fa.rotation[3] });
        const raw = rawSet(joint);
        for (let i = 0; i < 6; i++) {
            const axis = record.axes[i];
            if (axis.mode === 'limited') {
                // A soft limit is not a hard one (softStep pulls back past it).
                if (axis.spring) raw.jointSetLimits(joint.handle, i, -UNLIMITED, UNLIMITED);
                else raw.jointSetLimits(joint.handle, i, axis.min, axis.max);
            }
            if (axis.mode !== 'locked') setMotor(joint, i, state.motors[i], axis.friction);
        }
    }
    joint.setContactsEnabled(state.collideConnected);
    return joint;
}

/** Move a joint's held frame to its offsets now (a wheel steered). */
export function setHeld(joint: ImpulseJoint, record: JointRecordV2, offsets: ArrayLike<number | null>): void {
    const held = heldFrame(record, offsets);
    joint.setLocalFrame1(held.anchor, held.rotation);
}

/** An axis's motor (or friction while it is off) onto a Rapier joint. */
export function setMotor(joint: ImpulseJoint, axis: number, motor: JointMotor, friction: number): void {
    const raw = rawSet(joint), h = joint.handle;
    if (motor.mode === 'velocity') {
        raw.jointConfigureMotorModel(h, axis, ACCELERATION);
        raw.jointConfigureMotor(h, axis, 0, motor.target, 0, VELOCITY_GAIN);
        raw.jointSetMotorMaxForce(h, axis, motor.maxForce);
    } else if (motor.mode === 'position') {
        springMotor(joint, axis, motor.target, motor, motor.maxForce);
    } else if (friction > 0) {
        raw.jointConfigureMotorModel(h, axis, ACCELERATION);
        raw.jointConfigureMotor(h, axis, 0, 0, 0, VELOCITY_GAIN);
        raw.jointSetMotorMaxForce(h, axis, friction);
    } else {
        raw.jointConfigureMotor(h, axis, 0, 0, 0, 0);
        raw.jointSetMotorMaxForce(h, axis, 0);
    }
}

/** A motor pulling an axis to `target` with a spring: mass-normalised (acceleration), or sized for its mass (force). */
function springMotor(joint: ImpulseJoint, axis: number, target: number, spring: JointSpring, maxForce: number): void {
    const raw = rawSet(joint), h = joint.handle;
    const omega = 2 * Math.PI * spring.frequency, zeta = spring.damping;
    if (spring.mass !== undefined) {
        raw.jointConfigureMotorModel(h, axis, FORCE);
        raw.jointConfigureMotor(h, axis, target, 0, spring.mass * omega * omega, 2 * zeta * spring.mass * omega);
    } else {
        raw.jointConfigureMotorModel(h, axis, ACCELERATION);
        raw.jointConfigureMotor(h, axis, target, 0, omega * omega, 2 * zeta * omega);
    }
    raw.jointSetMotorMaxForce(h, axis, maxForce);
}

/**
 * A soft limit's pull each substep: past a bound, the axis's motor springs it back to that bound; inside, its own
 * motor (or friction) again. `positions`: the axes measured now (readJoint's JS_POSITION onward; a distance joint's
 * first). `pulling`: per axis, which bound it pulls to now (-1 lower, 1 upper, 0 none), kept between substeps.
 */
export function softStep(joint: ImpulseJoint, record: JointRecordV2, state: JointState, positions: ArrayLike<number>, pulling: number[]): void {
    if (record.kind === 'distance') {
        const s = record.spring;
        if (!s) return;
        const d = positions[0];
        const side = d < record.min ? -1 : d > record.max ? 1 : 0;
        if (side === pulling[0]) return;
        pulling[0] = side;
        if (side === 0) { setMotor(joint, 0, { mode: 'off' }, 0); return; }
        springMotor(joint, 0, side < 0 ? record.min : record.max, s, 1e12);
        return;
    }
    for (let i = 0; i < 3; i++) {
        const axis = record.axes[i], s = axis.spring;
        if (axis.mode !== 'limited' || !s) continue;
        const p = positions[i];
        const side = p < axis.min ? -1 : p > axis.max ? 1 : 0;
        if (side === pulling[i]) continue;
        pulling[i] = side;
        if (side === 0) setMotor(joint, i, state.motors[i], axis.friction);
        else springMotor(joint, i, side < 0 ? axis.min : axis.max, s, 1e12);
    }
}

/** Whether a record has any soft limit to emulate. */
export function hasSoftLimits(record: JointRecordV2): boolean {
    if (record.kind === 'distance') return !!record.spring;
    for (let i = 0; i < 3; i++) if (record.axes[i].mode === 'limited' && record.axes[i].spring) return true;
    return false;
}
