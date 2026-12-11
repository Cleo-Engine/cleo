import { Body, Constraint, Equation, Vec3, type World } from 'cannon-es';
import type { JointMotor, JointSpring } from '../types';
import type { JointRecordV2 } from '../joint/jointDesc';
import { heldRotation, mulQ, rotateV, swingTwist } from '../joint/jointDesc';
import type { JointState } from '../joint/jointState';

// The general joints (JointDescV2) on cannon, which has no slider, no six-axis joint, no limits on a hinge and no
// joint springs: built here from rows of its solver (Equation), solved with its contacts like its own constraints.
// Each row holds one number of the joint — a sliding or turning axis, the distance between two anchors — at a
// value (held), above or below one (a limit), toward one with a spring (soft limits, a position motor), or at a
// speed (a velocity motor, friction at 0). Rows are aimed, measured and switched on every substep (update), as
// cannon calls each constraint before it solves.
//
// Everything here is in cannon's own space: a body's position is its centre of mass, so a joint's frames are
// measured from it (CannonWorld moves the layer's node-origin frames there, and the physics worker's copy is sent
// them so). Leaf: cannon-es and the shared joint arithmetic.

/** How stiff a held row is: cannon's own constraints' SPOOK parameters, tuned per substep. */
const RIGID_STIFFNESS = 1e7, RIGID_RELAXATION = 4;
/** The most impulse a held row may push with in a substep: cannon's own constraints' default cap. */
const RIGID_IMPULSE = 1e6;

/** What a row's right-hand side is: a position error to remove (held, bound, sprung), or a speed to reach. */
const POSITION = 0, VELOCITY = 1;

/** One row: a number of the joint held, bounded, sprung or driven. Its accumulated impulse is kept for readback. */
export class JointRow extends Equation {
    public kind: number = POSITION;
    /** Position error (Held, Lower, Upper, Soft): what the row drives to 0. */
    public g = 0;
    /** Velocity target (Velocity). */
    public target = 0;
    /** The impulse the last solve applied (accumulated through its iterations). */
    public impulse = 0;
    /** Counted in the joint's loads (holding it together), not a motor or friction. */
    public load = false;
    /** Turning (its Jacobian is rotational only). */
    public angular = false;
    /** The world direction it acts along (for readback). */
    public readonly dir = new Vec3();

    constructor(a: Body, b: Body) {
        super(a, b, -RIGID_IMPULSE, RIGID_IMPULSE);
        this.enabled = false;
    }

    public override computeB(h: number): number {
        this.impulse = 0;
        const GW = this.computeGW(), GiMf = this.computeGiMf();
        if (this.kind === VELOCITY) return -(GW - this.target) * this.b - h * GiMf;
        return -this.g * this.a - GW * this.b - h * GiMf;
    }

    public override addToWlambda(deltalambda: number): void {
        this.impulse += deltalambda;
        super.addToWlambda(deltalambda);
    }
}

const _v = new Vec3(), _w = new Vec3();

/**
 * A general joint on cannon: its rows, and how they are aimed each substep from the record and the joint's runtime
 * state (motors, held offsets, on or off). `bodyB` is the world's static anchor for a joint to the world.
 */
export class CleoJoint extends Constraint {
    public readonly rows: JointRow[] = [];
    /** Its handle in the world that made it. */
    public handle = 0;
    /** Per sliding axis: held/lower/upper, motor, friction. */
    private readonly _lin: { held: JointRow | null; lower: JointRow | null; upper: JointRow | null; motor: JointRow | null; friction: JointRow | null }[] = [];
    /** Per turning axis (twist, swing Y, swing Z): the same. */
    private readonly _ang: { held: JointRow | null; lower: JointRow | null; upper: JointRow | null; motor: JointRow | null; friction: JointRow | null }[] = [];
    /** An elliptical cone on the swing. */
    private _cone: JointRow | null = null;
    /** Distance: below min, above max. */
    private _near: JointRow | null = null;
    private _far: JointRow | null = null;

    // Scratch, per joint.
    private readonly _qa = [0, 0, 0, 1];
    private readonly _qb = [0, 0, 0, 1];
    private readonly _qh = [0, 0, 0, 1];
    private readonly _heldQ = [0, 0, 0, 1];
    private readonly _pa = [0, 0, 0];
    private readonly _pb = [0, 0, 0];
    private readonly _t = [0, 0, 0];
    private readonly _st = [0, 0, 0];
    private readonly _x = [0, 0, 0];
    private readonly _y = [0, 0, 0];
    private readonly _z = [0, 0, 0];

    constructor(bodyA: Body, bodyB: Body, public readonly record: JointRecordV2, public readonly state: JointState) {
        super(bodyA, bodyB, { collideConnected: state.collideConnected, wakeUpBodies: true });
        const row = () => { const r = new JointRow(bodyA, bodyB); this.rows.push(r); this.equations.push(r); return r; };
        if (record.kind === 'distance') {
            this._near = row(); this._near.load = true;
            this._far = row(); this._far.load = true;
            return;
        }
        const axes = record.axes;
        for (let i = 0; i < 6; i++) {
            const a = axes[i];
            const set = {
                held: a.mode === 'locked' ? row() : null,
                lower: a.mode === 'limited' ? row() : null,
                upper: a.mode === 'limited' ? row() : null,
                motor: a.mode !== 'locked' ? row() : null,
                friction: a.mode !== 'locked' ? row() : null,
            };
            for (const r of [set.held, set.lower, set.upper]) if (r) { r.load = true; r.angular = i >= 3; }
            for (const r of [set.motor, set.friction]) if (r) r.angular = i >= 3;
            (i < 3 ? this._lin : this._ang).push(set);
        }
        // Held swings are each their own row, measured from B's held frame (swing-twist, not A's X kept perpendicular to
        // B's Y and Z: that has a false rest with A's X turned right round, and none of its pull at a quarter turn).
        if (record.swing === 'cone' && axes[4].mode === 'limited' && axes[5].mode === 'limited') {
            // An ellipse: one row on whichever way the swing leaves it, instead of each swing's own bounds.
            const y = this._ang[1], z = this._ang[2];
            this._cone = y.upper!;
            y.lower!.load = false; y.upper = y.lower = null;
            z.lower!.load = false; z.upper!.load = false; z.upper = z.lower = null;
        }
    }

    public override update(): void {
        const a = this.bodyA, b = this.bodyB;
        const world = (a.world ?? b.world) as World | null;
        const h = world?.dt ?? 1 / 60;
        // Off while either body is out of the world (a disabled body); the static world's anchor is in none.
        const on = this.state.active && !!a.world && (b === worldAnchorOf(b) || b.world === a.world);
        for (const r of this.rows) { r.enabled = false; if (!on) r.impulse = 0; }
        if (!on) return;
        const fa = this.record.frameA, fb = this.record.frameB;
        const qa = this._qa, qb = this._qb, pa = this._pa, pb = this._pb;
        const aq = a.quaternion, bq = b.quaternion;
        mulQ([aq.x, aq.y, aq.z, aq.w], fa.rotation, qa);
        mulQ([bq.x, bq.y, bq.z, bq.w], fb.rotation, qb);
        rotateV([aq.x, aq.y, aq.z, aq.w], fa.position[0], fa.position[1], fa.position[2], pa);
        pa[0] += a.position.x; pa[1] += a.position.y; pa[2] += a.position.z;
        rotateV([bq.x, bq.y, bq.z, bq.w], fb.position[0], fb.position[1], fb.position[2], pb);
        pb[0] += b.position.x; pb[1] += b.position.y; pb[2] += b.position.z;
        if (this.record.kind === 'distance') { this._distance(h); return; }
        this._sliding(h);
        this._turning(h);
    }

    // ---- distance ----

    private _distance(h: number): void {
        const r = this.record, pa = this._pa, pb = this._pb;
        const dx = pa[0] - pb[0], dy = pa[1] - pb[1], dz = pa[2] - pb[2];
        const len = Math.hypot(dx, dy, dz);
        if (len < 1e-9) return;
        const n = this._x;
        n[0] = dx / len; n[1] = dy / len; n[2] = dz / len;
        // A rod (no range, no spring) is one held row; otherwise a bound on each side.
        if (r.min === r.max && !r.spring) {
            this._aimLinear(this._near!, n, pa, pb, true);
            this._near!.g = len - r.min;
            this._held(this._near!, h);
            return;
        }
        for (const [row, bound, lower] of [[this._near!, r.min, true], [this._far!, r.max, false]] as const) {
            this._aimLinear(row, n, pa, pb, true);
            row.g = len - bound;
            this._bound(row, h, lower, row.computeGW(), r.spring, row.g);
        }
    }

    // ---- sliding axes ----

    private _sliding(h: number): void {
        const axes = this.record.axes, qb = this._qb, pa = this._pa, pb = this._pb, t = this._t, state = this.state;
        rotateV([-qb[0], -qb[1], -qb[2], qb[3]], pa[0] - pb[0], pa[1] - pb[1], pa[2] - pb[2], t);
        const n = this._x;
        for (let i = 0; i < 3; i++) {
            const set = this._lin[i], axis = axes[i];
            rotateV(qb, i === 0 ? 1 : 0, i === 1 ? 1 : 0, i === 2 ? 1 : 0, n);
            const pos = t[i];
            if (set.held) {
                this._aimLinear(set.held, n, pa, pa, false);
                set.held.g = pos - (state.offsets[i] ?? 0);
                this._held(set.held, h);
                continue;
            }
            if (set.lower && set.upper) {
                for (const [row, lower] of [[set.lower, true], [set.upper, false]] as const) {
                    this._aimLinear(row, n, pa, pa, false);
                    row.g = pos - (lower ? axis.min : axis.max);
                    this._bound(row, h, lower, row.computeGW(), axis.spring, row.g);
                }
            }
            this._drive(set.motor!, set.friction!, state.motors[i], axis.friction, pos, h, row => this._aimLinear(row, n, pa, pa, false));
        }
    }

    // ---- turning axes ----

    private _turning(h: number): void {
        const axes = this.record.axes, state = this.state, qa = this._qa, qb = this._qb, st = this._st;
        heldRotation(state.offsets, this._heldQ);
        mulQ(qb, this._heldQ, this._qh);
        const qh = this._qh;
        // A's frame in B's held frame: swing · twist.
        const rel = mulQ([-qh[0], -qh[1], -qh[2], qh[3]], qa, [0, 0, 0, 1]);
        swingTwist(rel, st);
        const x = rotateV(qa, 1, 0, 0, this._x), y = rotateV(qh, 0, 1, 0, this._y), z = rotateV(qh, 0, 0, 1, this._z);
        // Positions read absolute (a held offset included), as the shared measuring reads them.
        const pos = [st[0] + (state.offsets[3] ?? 0), st[1] + (state.offsets[4] ?? 0), st[2] + (state.offsets[5] ?? 0)];
        const dirs = [x, y, z];
        if (this._cone) {
            const ly = Math.max(1e-6, axes[4].max), lz = Math.max(1e-6, axes[5].max);
            const sy = st[1] + (state.offsets[4] ?? 0), sz = st[2] + (state.offsets[5] ?? 0);
            const e = Math.hypot(sy / ly, sz / lz);
            if (e > 1e-9) {
                let ny = sy / (ly * ly), nz = sz / (lz * lz);
                const nn = Math.hypot(ny, nz);
                ny /= nn; nz /= nn;
                const dir = [y[0] * ny + z[0] * nz, y[1] * ny + z[1] * nz, y[2] * ny + z[2] * nz];
                this._aimAngular(this._cone, dir);
                this._cone.g = (1 - 1 / e) * (ny * sy + nz * sz);
                this._bound(this._cone, h, false, this._cone.computeGW(), null, this._cone.g);
            }
        }
        for (let k = 0; k < 3; k++) {
            const set = this._ang[k], axis = axes[3 + k], dir = dirs[k];
            if (set.held) {
                this._aimAngular(set.held, dir);
                set.held.g = pos[k] - (state.offsets[3 + k] ?? 0);
                this._held(set.held, h);
                continue;
            }
            if (set.lower && set.upper) {
                for (const [row, lower] of [[set.lower, true], [set.upper, false]] as const) {
                    this._aimAngular(row, dir);
                    row.g = pos[k] - (lower ? axis.min : axis.max);
                    this._bound(row, h, lower, row.computeGW(), null, row.g);
                }
            }
            if (set.motor) this._drive(set.motor, set.friction!, state.motors[3 + k], axis.friction, pos[k], h, row => this._aimAngular(row, dir));
        }
    }

    // ---- rows ----

    /** A sliding row along `n` (unit, world) at A's point `pa`, B's lever to `pbPoint` (its own anchor, or A's point). */
    private _aimLinear(row: JointRow, n: ArrayLike<number>, pa: ArrayLike<number>, pbPoint: ArrayLike<number>, ownAnchor: boolean): void {
        const a = this.bodyA, b = this.bodyB, GA = row.jacobianElementA, GB = row.jacobianElementB;
        const rax = pa[0] - a.position.x, ray = pa[1] - a.position.y, raz = pa[2] - a.position.z;
        const pbx = ownAnchor ? pbPoint[0] : pa[0], pby = ownAnchor ? pbPoint[1] : pa[1], pbz = ownAnchor ? pbPoint[2] : pa[2];
        const rbx = pbx - b.position.x, rby = pby - b.position.y, rbz = pbz - b.position.z;
        GA.spatial.set(n[0], n[1], n[2]);
        GA.rotational.set(ray * n[2] - raz * n[1], raz * n[0] - rax * n[2], rax * n[1] - ray * n[0]);
        GB.spatial.set(-n[0], -n[1], -n[2]);
        GB.rotational.set(-(rby * n[2] - rbz * n[1]), -(rbz * n[0] - rbx * n[2]), -(rbx * n[1] - rby * n[0]));
        row.dir.set(n[0], n[1], n[2]);
        row.angular = false;
    }

    /** A turning row about `n` (world). */
    private _aimAngular(row: JointRow, n: ArrayLike<number>): void {
        const GA = row.jacobianElementA, GB = row.jacobianElementB;
        GA.spatial.set(0, 0, 0);
        GA.rotational.set(n[0], n[1], n[2]);
        GB.spatial.set(0, 0, 0);
        GB.rotational.set(-n[0], -n[1], -n[2]);
        row.dir.set(n[0], n[1], n[2]);
        row.angular = true;
    }

    /** A held row: rigid, both ways. */
    private _held(row: JointRow, h: number): void {
        row.kind = POSITION;
        row.setSpookParams(RIGID_STIFFNESS, RIGID_RELAXATION, h);
        row.minForce = -RIGID_IMPULSE;
        row.maxForce = RIGID_IMPULSE;
        row.enabled = true;
    }

    /**
     * A limit row: pushes only back inside (up from a lower bound, down from an upper), switched on when past its
     * bound or about to pass it this substep. Soft with a spring. False when it is off.
     */
    private _bound(row: JointRow, h: number, lower: boolean, speed: number, spring: JointSpring | null, g: number): boolean {
        const ahead = g + speed * h;
        if (lower ? (g > 0 && ahead > 0) : (g < 0 && ahead < 0)) return false;
        row.kind = POSITION;
        if (spring) this._spring(row, spring.frequency, spring.damping, spring.mass, h);
        else row.setSpookParams(RIGID_STIFFNESS, RIGID_RELAXATION, h);
        row.minForce = lower ? 0 : -RIGID_IMPULSE;
        row.maxForce = lower ? RIGID_IMPULSE : 0;
        row.enabled = true;
        return true;
    }

    /** An axis's motor (or, with its motor off, its friction). */
    private _drive(motorRow: JointRow, frictionRow: JointRow, motor: JointMotor, friction: number, pos: number, h: number, aim: (row: JointRow) => void): void {
        if (motor.mode !== 'off') {
            aim(motorRow);
            const cap = motor.maxForce * h;
            motorRow.minForce = -cap;
            motorRow.maxForce = cap;
            if (motor.mode === 'velocity') {
                motorRow.kind = VELOCITY;
                motorRow.target = motor.target;
                motorRow.setSpookParams(RIGID_STIFFNESS, RIGID_RELAXATION, h);
            } else {
                motorRow.kind = POSITION;
                motorRow.g = pos - motor.target;
                this._spring(motorRow, motor.frequency, motor.damping, motor.mass, h);
            }
            motorRow.enabled = cap > 0;
            return;
        }
        if (friction > 0) {
            aim(frictionRow);
            frictionRow.kind = VELOCITY;
            frictionRow.target = 0;
            frictionRow.setSpookParams(RIGID_STIFFNESS, RIGID_RELAXATION, h);
            frictionRow.minForce = -friction * h;
            frictionRow.maxForce = friction * h;
            frictionRow.enabled = true;
        }
    }

    /** SPOOK parameters for a spring at `frequency` Hz, `damping` ratio, sized for `mass` or the row's own effective mass. */
    private _spring(row: JointRow, frequency: number, damping: number, mass: number | undefined, h: number): void {
        const m = mass ?? effectiveMass(row);
        const omega = 2 * Math.PI * frequency;
        const k = Math.max(1e-9, m * omega * omega), c = 2 * damping * m * omega;
        row.setSpookParams(k, c / (k * h), h);
    }

    /** The loads the last solve held the joint with: force (N) and torque (N·m) into `out`. */
    public loads(h: number, out: number[]): void {
        let fx = 0, fy = 0, fz = 0, tx = 0, ty = 0, tz = 0;
        for (const r of this.rows) {
            if (!r.load || !r.enabled) continue;
            const d = r.dir, j = r.impulse;
            if (r.angular) { tx += d.x * j; ty += d.y * j; tz += d.z * j; }
            else { fx += d.x * j; fy += d.y * j; fz += d.z * j; }
        }
        const inv = h > 0 ? 1 / h : 0;
        out[0] = Math.hypot(fx, fy, fz) * inv;
        out[1] = Math.hypot(tx, ty, tz) * inv;
    }
}

/** The id a world's static anchor carries: no body of a world has it. */
const ANCHOR_ID = -1;

/**
 * A static body standing for the world in a joint to it (JointDescCommon.b null): never added to a world, so nothing
 * collides with it and the solver never moves it (no mass, no inertia). Made without taking an id from cannon's
 * counter, so the ids of the bodies made after it stay what they would have been.
 */
export function makeWorldAnchor(): Body {
    const counter = (Body as unknown as { idCounter: number });
    const next = counter.idCounter;
    const anchor = new Body({ mass: 0, type: Body.STATIC });
    counter.idCounter = next;
    (anchor as { id: number }).id = ANCHOR_ID;
    return anchor;
}

function worldAnchorOf(b: Body): Body | null { return b.id === ANCHOR_ID ? b : null; }

/** 1 / (J M⁻¹ Jᵀ) of a row, from its bodies' mass properties as they stand (before the solver refreshes them). */
function effectiveMass(row: JointRow): number {
    const a = row.bi, b = row.bj, GA = row.jacobianElementA, GB = row.jacobianElementB;
    let k = a.invMass * GA.spatial.lengthSquared() + b.invMass * GB.spatial.lengthSquared();
    a.invInertiaWorld.vmult(GA.rotational, _v);
    k += _v.dot(GA.rotational);
    b.invInertiaWorld.vmult(GB.rotational, _w);
    k += _w.dot(GB.rotational);
    return k > 1e-12 ? 1 / k : 0;
}
