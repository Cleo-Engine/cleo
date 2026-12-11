import type { BodyHandle, JointMotor, MassProperties } from '../types';
import type { PhysicsWorld } from '../world';
import type { JointRecordV2 } from './jointDesc';
import { mulQ, rotateV } from './jointDesc';

// What a general joint's springs are sized for when they name no mass (JointSpring.mass): the mass or inertia each
// axis actually moves, worked out once when the joint is made, the same way on every backend. A hinge's spring meets
// its door's inertia about the HINGE (its own about its centre and its mass carried round the axis: what the held
// sliding axes make it), not about its centre alone — which is what a backend's own "frequency" spring is sized for,
// and a door hung half a metre from its hinge then rang at a third of its frequency, underdamped. The mass is written
// into the record, so a copy (the physics worker's) springs exactly alike.

/** What the sizing reads: getMassProperties, poses, and the principal frame where a backend sorts its axes. */
interface MassBodies {
    getMassProperties(h: BodyHandle, out: MassProperties): MassProperties;
    getTransform(h: BodyHandle, out: { [i: number]: number }): void;
    getColliderFrame(h: BodyHandle, out: { [i: number]: number }): number;
    inertiaFrame?(h: BodyHandle, out: { [i: number]: number }): void;
}

const mp: MassProperties = { mass: 0, centerOfMass: [0, 0, 0], inertia: [0, 0, 0] };
const pose = [0, 0, 0, 0, 0, 0, 1], com = [0, 0, 0, 0, 0, 0, 1], frame = [0, 0, 0, 1];

/** One body as the sizing sees it: its mass, centre of mass, and world inertia (row-major 3x3); null when immovable. */
function bodyOf(world: MassBodies, h: BodyHandle | null): { mass: number; com: number[]; inertia: number[] } | null {
    if (h === null) return null;
    world.getMassProperties(h, mp);
    if (!(mp.mass > 0)) return null;
    world.getTransform(h, pose);
    world.getColliderFrame(h, com);
    frame[0] = frame[1] = frame[2] = 0; frame[3] = 1;
    world.inertiaFrame?.(h, frame);
    const q = mulQ([pose[3], pose[4], pose[5], pose[6]], frame, [0, 0, 0, 1]);
    const axes = [rotateV(q, 1, 0, 0, [0, 0, 0]), rotateV(q, 0, 1, 0, [0, 0, 0]), rotateV(q, 0, 0, 1, [0, 0, 0])];
    const I = new Array(9).fill(0);
    for (let k = 0; k < 3; k++) {
        const a = axes[k], d = mp.inertia[k] > 0 ? mp.inertia[k] : 0;
        for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) I[r * 3 + c] += d * a[r] * a[c];
    }
    return { mass: mp.mass, com: [com[0], com[1], com[2]], inertia: I };
}

/** A body's inertia about the axis `n` through `p` (n unit, world): about its centre, plus its mass carried round when `pivot`. */
function inertiaAbout(b: { mass: number; com: number[]; inertia: number[] }, n: number[], p: number[], pivot: boolean): number {
    const I = b.inertia;
    let about = 0;
    for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) about += n[r] * I[r * 3 + c] * n[c];
    if (!pivot) return about;
    const rx = p[0] - b.com[0], ry = p[1] - b.com[1], rz = p[2] - b.com[2];
    const along = rx * n[0] + ry * n[1] + rz * n[2];
    const across = rx * rx + ry * ry + rz * rz - along * along;
    return about + b.mass * Math.max(0, across);
}

/** Two movers in series (the joint moves them apart): 1 / (1/x + 1/y), an immovable one (0 or null) left out. */
function series(x: number, y: number): number {
    const ix = x > 0 ? 1 / x : 0, iy = y > 0 ? 1 / y : 0;
    return ix + iy > 0 ? 1 / (ix + iy) : 0;
}

/**
 * The mass (sliding axes, and a distance joint's) or inertia (turning axes) each of a joint's axes moves, as its
 * bodies stand now: [6] numbers, 0 where nothing can move.
 */
export function jointAxisMasses(world: MassBodies | PhysicsWorld, record: JointRecordV2, a: BodyHandle, b: BodyHandle | null): number[] {
    const w = world as MassBodies;
    const A = bodyOf(w, a), B = bodyOf(w, b);
    const out = [0, 0, 0, 0, 0, 0];
    const linear = series(A?.mass ?? 0, B?.mass ?? 0);
    out[0] = out[1] = out[2] = linear;
    if (record.kind === 'distance') return out;
    // The joint's point and axes in the world, from A's frame (they coincide with B's while it holds).
    w.getTransform(a, pose);
    const qa = mulQ([pose[3], pose[4], pose[5], pose[6]], record.frameA.rotation, [0, 0, 0, 1]);
    const p = rotateV([pose[3], pose[4], pose[5], pose[6]], record.frameA.position[0], record.frameA.position[1], record.frameA.position[2], [0, 0, 0]);
    p[0] += pose[0]; p[1] += pose[1]; p[2] += pose[2];
    // Turning about the joint's point when its sliding axes hold it there.
    const pivot = record.axes[0].mode === 'locked' && record.axes[1].mode === 'locked' && record.axes[2].mode === 'locked';
    for (let k = 0; k < 3; k++) {
        const n = rotateV(qa, k === 0 ? 1 : 0, k === 1 ? 1 : 0, k === 2 ? 1 : 0, [0, 0, 0]);
        out[3 + k] = series(A ? inertiaAbout(A, n, p, pivot) : 0, B ? inertiaAbout(B, n, p, pivot) : 0);
    }
    return out;
}

/**
 * The record with every spring that names no mass sized for its axis's (`masses`, from jointAxisMasses), and the
 * masses kept (JointRecordV2.masses) for motors set later. In place; returns it.
 */
export function sizeJointSprings(record: JointRecordV2, masses: number[]): JointRecordV2 {
    record.masses = masses.slice();
    if (record.kind === 'distance') {
        if (record.spring && record.spring.mass === undefined && masses[0] > 0) record.spring = { ...record.spring, mass: masses[0] };
        return record;
    }
    record.axes.forEach((axis, i) => {
        if (axis.spring && axis.spring.mass === undefined && masses[i] > 0) axis.spring = { ...axis.spring, mass: masses[i] };
        axis.motor = sizedMotor(axis.motor, masses[i]);
    });
    return record;
}

/** A position motor that names no mass, sized for `mass` (0: left mass-normalised). */
export function sizedMotor(motor: JointMotor, mass: number | undefined): JointMotor {
    if (motor.mode !== 'position' || motor.mass !== undefined || !(mass !== undefined && mass > 0)) return motor;
    return { ...motor, mass };
}
