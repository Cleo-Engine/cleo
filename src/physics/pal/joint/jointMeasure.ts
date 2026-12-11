import type { BodyHandle, Out } from '../types';
import type { PhysicsWorld } from '../world';
import type { JointRecordV2 } from './jointDesc';
import { heldRotation, mulQ, relQ, rotateV, swingTwist } from './jointDesc';
import { JS_POSITION, JS_VELOCITY } from './jointState';

// Where a general joint stands, measured from its bodies the same way on every backend (and on the main thread
// while the physics worker steps): each axis's position and speed, A relative to B in B's joint frame (see
// JointAxisIndex). Through the PhysicsWorld interface only.

const poseA = new Array(7).fill(0), poseB = new Array(7).fill(0);
const velA = new Array(6).fill(0), velB = new Array(6).fill(0);
const comA = new Array(7).fill(0), comB = new Array(7).fill(0);
const qa = [0, 0, 0, 1], qb = [0, 0, 0, 1], qr = [0, 0, 0, 1], held = [0, 0, 0, 1];
const pa = [0, 0, 0], pb = [0, 0, 0], d = [0, 0, 0], t = [0, 0, 0], st = [0, 0, 0];
const ax = [0, 0, 0], by = [0, 0, 0], bz = [0, 0, 0];

/** A body's pose (node origin) and its centre of mass's, and its velocity; the static world's for null. */
function read(world: PhysicsWorld, h: BodyHandle | null, pose: number[], com: number[], vel: number[]): void {
    if (h === null) {
        pose[0] = pose[1] = pose[2] = 0; pose[3] = pose[4] = pose[5] = 0; pose[6] = 1;
        com[0] = com[1] = com[2] = 0;
        for (let i = 0; i < 6; i++) vel[i] = 0;
        return;
    }
    world.getTransform(h, pose);
    world.getColliderFrame(h, com);
    world.getVelocity(h, vel);
}

/**
 * The joint's six axes into `out` (JS_POSITION and JS_VELOCITY onward): positions in B's joint frame (a held axis
 * reads where it is, its offset included: a wheel's steering reads its steer angle), speeds of A's frame relative
 * to B's. `offsets`: each axis's held offset now (JointState.offsets), which the swing-twist is measured about.
 */
export function measureJoint(world: PhysicsWorld, record: JointRecordV2, a: BodyHandle, b: BodyHandle | null, offsets: ArrayLike<number | null>, out: Out): void {
    read(world, a, poseA, comA, velA);
    read(world, b, poseB, comB, velB);
    // Each frame in the world.
    const fa = record.frameA, fb = record.frameB;
    mulQ([poseA[3], poseA[4], poseA[5], poseA[6]], fa.rotation, qa);
    mulQ([poseB[3], poseB[4], poseB[5], poseB[6]], fb.rotation, qb);
    rotateV([poseA[3], poseA[4], poseA[5], poseA[6]], fa.position[0], fa.position[1], fa.position[2], pa);
    pa[0] += poseA[0]; pa[1] += poseA[1]; pa[2] += poseA[2];
    rotateV([poseB[3], poseB[4], poseB[5], poseB[6]], fb.position[0], fb.position[1], fb.position[2], pb);
    pb[0] += poseB[0]; pb[1] += poseB[1]; pb[2] += poseB[2];
    d[0] = pa[0] - pb[0]; d[1] = pa[1] - pb[1]; d[2] = pa[2] - pb[2];

    // Velocity of A's frame point, and of the point of B under it.
    const rax = pa[0] - comA[0], ray = pa[1] - comA[1], raz = pa[2] - comA[2];
    const rbx = pa[0] - comB[0], rby = pa[1] - comB[1], rbz = pa[2] - comB[2];
    const vx = velA[0] + velA[4] * raz - velA[5] * ray - (velB[0] + velB[4] * rbz - velB[5] * rby);
    const vy = velA[1] + velA[5] * rax - velA[3] * raz - (velB[1] + velB[5] * rbx - velB[3] * rbz);
    const vz = velA[2] + velA[3] * ray - velA[4] * rax - (velB[2] + velB[3] * rby - velB[4] * rbx);
    const wx = velA[3] - velB[3], wy = velA[4] - velB[4], wz = velA[5] - velB[5];

    if (record.kind === 'distance') {
        const len = Math.hypot(d[0], d[1], d[2]);
        out[JS_POSITION] = len;
        out[JS_VELOCITY] = len > 1e-9 ? (vx * d[0] + vy * d[1] + vz * d[2]) / len : 0;
        for (let i = 1; i < 6; i++) { out[JS_POSITION + i] = 0; out[JS_VELOCITY + i] = 0; }
        return;
    }

    // Sliding: along B's frame axes.
    const inv = [-qb[0], -qb[1], -qb[2], qb[3]];
    rotateV(inv, d[0], d[1], d[2], t);
    out[JS_POSITION] = t[0]; out[JS_POSITION + 1] = t[1]; out[JS_POSITION + 2] = t[2];
    rotateV(inv, vx, vy, vz, t);
    out[JS_VELOCITY] = t[0]; out[JS_VELOCITY + 1] = t[1]; out[JS_VELOCITY + 2] = t[2];

    // Turning: swing · twist of A's frame in B's. A held swing or twist is read from where it is held.
    heldRotation(offsets, held);
    const heldB = mulQ(qb, held, [0, 0, 0, 1]);
    relQ(heldB, qa, qr);
    swingTwist(qr, st);
    out[JS_POSITION + 3] = st[0] + (offsets[3] ?? 0);
    out[JS_POSITION + 4] = st[1] + (offsets[4] ?? 0);
    out[JS_POSITION + 5] = st[2] + (offsets[5] ?? 0);
    // The twist turns about A's X, the swings about B's Y and Z.
    rotateV(qa, 1, 0, 0, ax);
    rotateV(qb, 0, 1, 0, by);
    rotateV(qb, 0, 0, 1, bz);
    out[JS_VELOCITY + 3] = wx * ax[0] + wy * ax[1] + wz * ax[2];
    out[JS_VELOCITY + 4] = wx * by[0] + wy * by[1] + wz * by[2];
    out[JS_VELOCITY + 5] = wx * bz[0] + wy * bz[1] + wz * bz[2];
}
