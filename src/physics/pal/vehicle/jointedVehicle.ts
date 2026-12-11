import { clampTo as clamp, evaluatePolyline } from '../math';
import { rotate } from '../shapeBounds';
import type { BodyHandle, JointHandle, Out, V3 } from '../types';
import type { PhysicsWorld } from '../world';
import type { NormalizedVehicle, NormalizedWheel, VehicleInput } from './vehicleDesc';
import { wheelRight } from './vehicleDesc';
import { Gearbox } from './gearbox';
import { LeanController, leanSteerLimit, pitchRollLimitImpulse, wheelBaseOf, type LeanWheel } from './leanController';
import { effectiveMass } from './raycastDrive';
import { JOINT_STATE_SIZE, JS_POSITION, JS_VELOCITY } from '../joint/jointState';
import {
    VH_GEAR, VH_RPM, VH_SPEED, VH_WHEELS, W_ANGLE, W_CONTACT, W_LAT_SLIP, W_LENGTH, W_LONG_SLIP, W_NORMAL, W_OMEGA,
    W_POINT, W_STEER, wheelOffset,
} from './vehicleState';

// A vehicle on PHYSICAL wheels (VehicleDesc.wheelBodies): each wheel a body of its own, joined to the chassis by a
// six-axis joint (pal/types.ts JointDescV2) that holds it on its axle and lets it spin about it, slide up and down its
// suspension on a spring, and turn about its up as it steers. The wheels meet the ground as bodies do — their contacts'
// friction is the tyres' grip — so this keeps only what the joints cannot: the engine, the gearbox and the
// differentials (as a torque on each driven wheel), the brakes (each axle's motor held at
// rest, at most the brake's torque), the steering (the joint's held swing), the anti-roll bars, a bike's lean and the
// pitch/roll limit. Backend-neutral: it runs through the PhysicsWorld interface, every substep, in whichever world steps
// (the main thread's, or the physics worker's copy), so a copy steps exactly alike.

/** The bodies and joints of a vehicle's physical wheels, in its wheels' order. */
export interface JointedWheels {
    bodies: readonly BodyHandle[];
    joints: readonly JointHandle[];
}

/** One driven wheel's place in the drivetrain. */
interface Drive { wheel: number; share: number; ratio: number }

const TWO_PI = Math.PI * 2;
const RPM_PER_RAD_S = 60 / TWO_PI;
/** Below this ground speed (m/s) a wheel's slips read 0: they are ratios that blow up at rest. */
const SLIP_SPEED = 0.5;
/** A wheel's ground: a contact whose normal points this far up the chassis's up. */
const GROUND_COS = 0.2;
/** Below this speed (m/s) along a braked wheel, its brake holds the vehicle where it stands (holdBrakes). */
const HOLD_SPEED = 0.5;
/** Passes holdBrakes makes over the wheels, each seeing the chassis as the others left it. */
const HOLD_PASSES = 4;
/**
 * How fast a physical wheel is steered (rad/s): a wheel with a body turns to its steering over a few substeps, as a
 * driver's hands turn it, not in one (a wheel snapped round in a substep kicked a bike over).
 */
const STEER_RATE = 5;

/**
 * The mass wheel `i`'s spring carries: what that point of the chassis moves with along its up (as the virtual wheels'
 * springs are sized: raycastDrive.ts bulletWheelTuning), so a physical wheel's suspension sags and rings as a virtual one's.
 */
export function wheelSprungMass(vehicle: NormalizedVehicle, i: number, chassisMass: number, inertia: ArrayLike<number>, centerOfMass: ArrayLike<number>): number {
    const w = vehicle.wheels[i];
    const r = [w.position[0] - centerOfMass[0], w.position[1] - centerOfMass[1], w.position[2] - centerOfMass[2]];
    return effectiveMass(chassisMass, inertia, r, vehicle.up);
}

/** Where wheel `i`'s centre is at full extension, in the chassis frame (from its node origin). */
export function wheelRestCentre(w: NormalizedWheel): V3 {
    const d = w.suspensionDirection, l = w.suspensionMaxLength;
    return [w.position[0] + d[0] * l, w.position[1] + d[1] * l, w.position[2] + d[2] * l];
}

export class JointedVehicle {
    public readonly input: VehicleInput = { forward: 0, right: 0, brake: 0, handBrake: 0 };

    private readonly _drives: Drive[] = [];
    private readonly _gearbox: Gearbox;
    private readonly _right: V3;
    private readonly _left: V3;
    private readonly _n: number;
    private readonly _omega: number[];
    private readonly _angle: number[];
    private readonly _steer: number[];
    /** Where each wheel's steering is held (the joint's offset), moving toward the input at STEER_RATE. */
    private readonly _held: number[];
    private readonly _compression: number[];
    private readonly _compressionSpeed: number[];
    private readonly _load: number[];
    private readonly _contact: boolean[];
    private readonly _point: number[][];
    private readonly _normal: number[][];
    private readonly _longSlip: number[];
    private readonly _latSlip: number[];
    private readonly _driveTorque: number[];
    private readonly _brakeTorque: number[];
    private readonly _springK: number[];
    private readonly _springC: number[];
    private _rpm: number;
    private _freeRpm: number;
    private _lastRpm = 0;
    private _canShiftUp = true;
    private _speed = 0;
    private readonly _mass: number;
    private readonly _inertia: [number, number, number];
    private readonly _lean: LeanController | null;
    private readonly _leanWheels: LeanWheel[];
    private readonly _wheelBase: number;
    // Scratch.
    private readonly _state = new Array<number>(JOINT_STATE_SIZE).fill(0);
    private readonly _pose = [0, 0, 0, 0, 0, 0, 1];
    private readonly _com = [0, 0, 0, 0, 0, 0, 1];
    private readonly _vel = [0, 0, 0, 0, 0, 0];
    private readonly _a = [0, 0, 0];
    private readonly _b = [0, 0, 0];
    private readonly _c = [0, 0, 0];
    private readonly _j = [0, 0, 0];

    constructor(private readonly _world: PhysicsWorld, public readonly chassis: BodyHandle, public readonly vehicle: NormalizedVehicle,
                public readonly wheels: JointedWheels) {
        const n = this._n = vehicle.wheels.length;
        const zeros = () => new Array<number>(n).fill(0);
        this._omega = zeros(); this._angle = zeros(); this._steer = zeros(); this._held = zeros(); this._compression = zeros(); this._compressionSpeed = zeros();
        this._load = zeros(); this._longSlip = zeros(); this._latSlip = zeros(); this._driveTorque = zeros(); this._brakeTorque = zeros();
        this._contact = new Array<boolean>(n).fill(false);
        this._point = vehicle.wheels.map(() => [0, 0, 0]);
        this._normal = vehicle.wheels.map(() => [0, 1, 0]);
        this._right = wheelRight(vehicle);
        this._left = [-this._right[0], -this._right[1], -this._right[2]];
        this._gearbox = new Gearbox(vehicle);
        this._rpm = this._freeRpm = vehicle.engine.minRpm;
        const mp = _world.getMassProperties(chassis, { mass: 0, centerOfMass: [0, 0, 0], inertia: [0, 0, 0] });
        this._mass = mp.mass;
        this._inertia = [mp.inertia[0], mp.inertia[1], mp.inertia[2]];
        this._wheelBase = wheelBaseOf(vehicle);
        this._lean = vehicle.lean ? new LeanController(vehicle, this._inertia) : null;
        this._leanWheels = vehicle.wheels.map(() => ({ contact: false, suspensionForce: 0 }));
        // Each wheel's spring, as its joint holds it (the engine sized it the same way: wheelSprungMass).
        this._springK = zeros(); this._springC = zeros();
        vehicle.wheels.forEach((w, i) => {
            const m = wheelSprungMass(vehicle, i, mp.mass, mp.inertia, mp.centerOfMass), omega = TWO_PI * w.suspensionFrequency;
            this._springK[i] = m * omega * omega;
            this._springC[i] = 2 * w.suspensionDamping * m * omega;
        });
        const total = vehicle.differentials.reduce((s, d) => s + d.engineTorqueRatio, 0);
        for (const d of vehicle.differentials) {
            const share = total > 0 ? d.engineTorqueRatio / total : 0;
            const both = d.leftWheel >= 0 && d.rightWheel >= 0;
            if (d.leftWheel >= 0) this._drives.push({ wheel: d.leftWheel, share: share * (both ? d.leftRightSplit : 1), ratio: d.ratio });
            if (d.rightWheel >= 0) this._drives.push({ wheel: d.rightWheel, share: share * (both ? 1 - d.leftRightSplit : 1), ratio: d.ratio });
        }
    }

    public setInput(input: VehicleInput): void { Object.assign(this.input, input); }

    public get gear(): number { return this._gearbox.gear; }
    public get rpm(): number { return this._rpm; }

    /** Whether its chassis, wheels and joints are all still in the world. */
    public get whole(): boolean {
        const w = this._world;
        if (!w.hasBody(this.chassis)) return false;
        for (const b of this.wheels.bodies) if (!w.hasBody(b)) return false;
        return true;
    }

    /** Before the solve, each substep: steering, the engine's torques, the brakes, anti-roll and what holds it upright. */
    public preStep(dt: number): void {
        if (!(dt > 0) || !this.whole) return;
        const w = this._world, v = this.vehicle, wheels = v.wheels, input = this.input;
        if (!this._readJoints()) return;
        const forward = clamp(input.forward || 0, -1, 1), right = clamp(input.right || 0, -1, 1);
        const brake = clamp(input.brake || 0, 0, 1), handBrake = clamp(input.handBrake || 0, 0, 1);

        // Steering: Jolt's convention, the right input turning the wheel by −right × lock about its up, toward it at
        // STEER_RATE from where it is held now.
        const lock = leanSteerLimit(v, this._wheelBase, this._speed), turn = STEER_RATE * dt;
        for (let i = 0; i < this._n; i++) {
            if (!(wheels[i].maxSteerAngle > 0)) continue;
            const wanted = -right * Math.min(wheels[i].maxSteerAngle, lock), held = this._held[i];
            this._held[i] = held + clamp(wanted - held, -turn, turn);
            w.setJointOffset(this.wheels.joints[i], 4, this._held[i]);
        }

        // The engine and gearbox, from the driven wheels' own spin.
        this._gearbox.update(dt, forward, this._rpm, this._canShiftUp);
        const gearRatio = this._gearbox.ratio(this._gearbox.gear), clutch = this._gearbox.clutch;
        let clutchSpeed = 0;
        for (const d of this._drives) clutchSpeed += d.share * this._omega[d.wheel] * d.ratio;
        const coupledRpm = clutchSpeed * gearRatio * RPM_PER_RAD_S;
        const e = v.engine;
        const wanted = e.minRpm + Math.abs(forward) * (e.maxRpm - e.minRpm);
        this._freeRpm += (wanted - this._freeRpm) * Math.min(1, dt / Math.max(1e-3, e.inertia * 0.6));
        const coupled = clamp(coupledRpm, e.minRpm, e.maxRpm);
        this._rpm = gearRatio === 0 ? this._freeRpm : this._freeRpm + (coupled - this._freeRpm) * clutch;
        const torque = coupledRpm >= e.maxRpm && gearRatio !== 0 ? 0 : Math.abs(forward) * e.maxTorque * evaluatePolyline(e.torqueCurve, this._rpm / e.maxRpm);
        const engineDrag = forward === 0 && gearRatio !== 0 ? e.angularDamping * e.inertia * (this._rpm / RPM_PER_RAD_S) * clutch : 0;

        this._driveTorque.fill(0);
        for (let i = 0; i < this._n; i++) {
            const wh = wheels[i];
            this._brakeTorque[i] = Math.max(brake * wh.maxBrakeTorque, handBrake * wh.maxHandBrakeTorque) + wh.inertia * wh.angularDamping * Math.abs(this._omega[i]);
        }
        for (const d of this._drives) {
            const r = Math.abs(gearRatio) * d.ratio;
            this._driveTorque[d.wheel] += torque * clutch * Math.sign(gearRatio) * r * d.share;
            this._brakeTorque[d.wheel] += engineDrag * r * d.share;
        }

        // The chassis now.
        w.getTransform(this.chassis, this._pose);
        const q = [this._pose[3], this._pose[4], this._pose[5], this._pose[6]];
        for (let i = 0; i < this._n; i++) {
            // Drive: a torque about the wheel's (steered) axle. Its reaction on the chassis is left out, as a virtual
            // wheel's is (and Jolt's): the chassis squats only through its tyres' push. Reacted on a light chassis, a
            // spinning wheel's torque (the engine's through first gear) flipped the car over backwards.
            const axle = this._axle(q, this._steer[i], this._a);
            const t = this._driveTorque[i];
            if (t !== 0) w.applyTorque(this.wheels.bodies[i], [axle[0] * t, axle[1] * t, axle[2] * t]);
            // Brakes: the axle held at rest by its motor, with at most the brake's torque.
            const b = this._brakeTorque[i];
            w.setJointMotor(this.wheels.joints[i], 3, b > 0 ? { mode: 'velocity', target: 0, maxForce: b } : { mode: 'off' });
        }

        this._holdBrakes(dt, q);

        // Anti-roll: the more compressed side lifted, the other pulled down.
        const up = rotate(q, v.up[0], v.up[1], v.up[2], this._b);
        for (const bar of v.antiRollBars) {
            if (!this._contact[bar.leftWheel] || !this._contact[bar.rightWheel]) continue;
            const f = (this._compression[bar.leftWheel] - this._compression[bar.rightWheel]) * bar.stiffness;
            if (f === 0) continue;
            for (const [i, sign] of [[bar.leftWheel, 1], [bar.rightWheel, -1]] as const) {
                const at = this._attachment(i, this._c);
                const fx = up[0] * f * sign, fy = up[1] * f * sign, fz = up[2] * f * sign;
                w.getColliderFrame(this.chassis, this._com);
                w.applyForce(this.chassis, [fx, fy, fz], [at[0] - this._com[0], at[1] - this._com[1], at[2] - this._com[2]]);
                w.applyForce(this.wheels.bodies[i], [-fx, -fy, -fz]);
            }
        }

        // Upright: the lean controller and the pitch/roll limit, as a torque over this substep.
        w.getVelocity(this.chassis, this._vel);
        const linear = [this._vel[0], this._vel[1], this._vel[2]], angular = [this._vel[3], this._vel[4], this._vel[5]];
        const j = this._j;
        let tx = 0, ty = 0, tz = 0;
        if (this._lean) {
            for (let i = 0; i < this._n; i++) { this._leanWheels[i].contact = this._contact[i]; this._leanWheels[i].suspensionForce = this._load[i]; }
            if (this._lean.impulse(dt, this._leanWheels, this._steerOf(), q, linear, angular, j)) { tx += j[0]; ty += j[1]; tz += j[2]; }
        }
        if (pitchRollLimitImpulse(v, this._inertia, dt, q, angular, j)) { tx += j[0]; ty += j[1]; tz += j[2]; }
        if (tx !== 0 || ty !== 0 || tz !== 0) w.applyTorque(this.chassis, [tx / dt, ty / dt, tz / dt]);
    }

    /** After the solve, each substep: where each wheel touches, what it carries, its slips; the speed; the upshift gate. */
    public postStep(_dt: number): void {
        if (!this.whole || !this._readJoints()) return;
        const w = this._world, v = this.vehicle;
        w.getTransform(this.chassis, this._pose);
        w.getVelocity(this.chassis, this._vel);
        const q = [this._pose[3], this._pose[4], this._pose[5], this._pose[6]];
        const fw = rotate(q, v.forward[0], v.forward[1], v.forward[2], this._b);
        this._speed = this._vel[0] * fw[0] + this._vel[1] * fw[1] + this._vel[2] * fw[2];
        const up = rotate(q, v.up[0], v.up[1], v.up[2], this._c);
        const own = new Set<number>([this.chassis, ...this.wheels.bodies]);
        let spinning = false;
        for (let i = 0; i < this._n; i++) {
            const wheel = v.wheels[i], body = this.wheels.bodies[i];
            // Its ground: the contact facing most up, against anything but the vehicle itself.
            let best = GROUND_COS, nx = 0, ny = 0, nz = 0;
            w.forEachContactOf(body, (other, x, y, z) => {
                if (own.has(other)) return;
                // The normal points out of the wheel toward the other: the ground's is the other way.
                const facing = -(x * up[0] + y * up[1] + z * up[2]);
                if (facing > best) { best = facing; nx = -x; ny = -y; nz = -z; }
            });
            const contact = best > GROUND_COS;
            this._contact[i] = contact;
            this._load[i] = Math.max(0, this._springK[i] * this._compression[i] + this._springC[i] * this._compressionSpeed[i]);
            w.getColliderFrame(body, this._com);
            const p = this._point[i], n = this._normal[i];
            if (contact) {
                n[0] = nx; n[1] = ny; n[2] = nz;
                p[0] = this._com[0] - nx * wheel.radius; p[1] = this._com[1] - ny * wheel.radius; p[2] = this._com[2] - nz * wheel.radius;
                // Slips: the wheel's ground speed along its own forward and axle, against its rim's.
                w.getVelocity(body, this._vel);
                const axle = this._axle(q, this._steer[i], this._a);
                const f = [axle[1] * up[2] - axle[2] * up[1], axle[2] * up[0] - axle[0] * up[2], axle[0] * up[1] - axle[1] * up[0]];
                const long = this._vel[0] * f[0] + this._vel[1] * f[1] + this._vel[2] * f[2];
                const lat = this._vel[0] * axle[0] + this._vel[1] * axle[1] + this._vel[2] * axle[2];
                const rim = this._omega[i] * wheel.radius;
                const moving = Math.hypot(long, lat) > SLIP_SPEED;
                this._longSlip[i] = moving || Math.abs(rim) > SLIP_SPEED ? Math.abs(rim - long) / Math.max(Math.abs(long), 1e-3) : 0;
                this._latSlip[i] = moving ? Math.atan2(Math.abs(lat), Math.abs(long)) : 0;
            } else {
                p[0] = p[1] = p[2] = 0;
                n[0] = n[1] = n[2] = 0;
                this._longSlip[i] = this._latSlip[i] = 0;
            }
        }
        for (const d of this._drives) if (this._driveTorque[d.wheel] !== 0 && (!this._contact[d.wheel] || this._longSlip[d.wheel] > 0.1)) spinning = true;
        this._canShiftUp = !spinning && this._rpm >= this._lastRpm;
        this._lastRpm = this._rpm;
    }

    /**
     * A braked vehicle at rest held where it stands. A brake holds its wheel to the chassis and the tyre's grip holds the
     * wheel to the ground, but between a heavy chassis and a light wheel an iterative solver (cannon's, with no warm
     * start) leaves that chain unconverged, and a car on its hand brake crept down a slope at a quarter of a metre a
     * second. So, as the virtual wheels' brakes do (raycastDrive.ts holdBrakes), the chassis's own motion at each braked
     * wheel's contact (with the gravity this substep adds) is stopped by an impulse, within the brake, wheel after wheel.
     * Only nearly stopped: moving, the brakes stop it through the tyres alone.
     */
    private _holdBrakes(dt: number, q: ArrayLike<number>): void {
        const w = this._world, v = this.vehicle;
        let braked = false;
        for (let i = 0; i < this._n; i++) if (this._contact[i] && this._brakeTorque[i] > Math.abs(this._driveTorque[i])) braked = true;
        if (!braked) return;
        w.getColliderFrame(this.chassis, this._com);
        w.getVelocity(this.chassis, this._vel);
        const lin = [this._vel[0], this._vel[1], this._vel[2]], ang = [this._vel[3], this._vel[4], this._vel[5]];
        const g = w.gravity, up = rotate(q, v.up[0], v.up[1], v.up[2], [0, 0, 0]);
        const inv = [-q[0], -q[1], -q[2], q[3]], I = this._inertia, m = this._mass;
        const held = new Array<number>(this._n).fill(0), lr = [0, 0, 0], lf = [0, 0, 0], dw = [0, 0, 0];
        for (let pass = 0; pass < HOLD_PASSES; pass++) for (let i = 0; i < this._n; i++) {
            const brake = this._brakeTorque[i] - Math.abs(this._driveTorque[i]);
            if (!this._contact[i] || !(brake > 0)) continue;
            const wheel = v.wheels[i], budget = Math.min(brake / wheel.radius, this._load[i] * 2) * dt;
            if (!(budget > 0)) continue;
            const p = this._point[i], rx = p[0] - this._com[0], ry = p[1] - this._com[1], rz = p[2] - this._com[2];
            const axle = this._axle(q, this._steer[i], this._a);
            const f = [axle[1] * up[2] - axle[2] * up[1], axle[2] * up[0] - axle[0] * up[2], axle[0] * up[1] - axle[1] * up[0]];
            const vx = lin[0] + ang[1] * rz - ang[2] * ry, vy = lin[1] + ang[2] * rx - ang[0] * rz, vz = lin[2] + ang[0] * ry - ang[1] * rx;
            const long = vx * f[0] + vy * f[1] + vz * f[2] + (g[0] * f[0] + g[1] * f[1] + g[2] * f[2]) * dt;
            if (Math.abs(long) > HOLD_SPEED && held[i] === 0) continue;
            rotate(inv, rx, ry, rz, lr);
            rotate(inv, f[0], f[1], f[2], lf);
            const total = clamp(held[i] - long * effectiveMass(m, I, lr, lf), -budget, budget);
            const j = total - held[i];
            held[i] = total;
            if (j === 0) continue;
            w.applyImpulse(this.chassis, [f[0] * j, f[1] * j, f[2] * j], [rx, ry, rz]);
            // The chassis as this impulse leaves it, for the next wheel: v += j f / m, w += R I⁻¹ (r × j f) (local).
            lin[0] += f[0] * j / m; lin[1] += f[1] * j / m; lin[2] += f[2] * j / m;
            const tx = (lr[1] * lf[2] - lr[2] * lf[1]) * j, ty = (lr[2] * lf[0] - lr[0] * lf[2]) * j, tz = (lr[0] * lf[1] - lr[1] * lf[0]) * j;
            rotate(q, I[0] > 0 ? tx / I[0] : 0, I[1] > 0 ? ty / I[1] : 0, I[2] > 0 ? tz / I[2] : 0, dw);
            ang[0] += dw[0]; ang[1] += dw[1]; ang[2] += dw[2];
        }
    }

    /** Its state rows (vehicleState.ts). */
    public read(out: Out): void {
        const v = this.vehicle;
        out[VH_SPEED] = this._speed;
        out[VH_RPM] = this._rpm;
        out[VH_GEAR] = this._gearbox.gear;
        out[VH_WHEELS] = this._n;
        for (let i = 0; i < this._n; i++) {
            const o = wheelOffset(i), c = this._contact[i];
            out[o + W_CONTACT] = c ? 1 : 0;
            out[o + W_LENGTH] = v.wheels[i].suspensionMaxLength - this._compression[i];
            out[o + W_STEER] = this._steer[i];
            out[o + W_ANGLE] = this._angle[i];
            out[o + W_OMEGA] = this._omega[i];
            for (let k = 0; k < 3; k++) { out[o + W_POINT + k] = this._point[i][k]; out[o + W_NORMAL + k] = this._normal[i][k]; }
            out[o + W_LONG_SLIP] = this._longSlip[i];
            out[o + W_LAT_SLIP] = this._latSlip[i];
        }
    }

    /** Each wheel's joint as it stands: spin, compression, steering. False when a joint is gone. */
    private _readJoints(): boolean {
        const s = this._state;
        for (let i = 0; i < this._n; i++) {
            try { this._world.readJoint(this.wheels.joints[i], s); } catch { return false; }
            this._compression[i] = s[JS_POSITION + 1];
            this._compressionSpeed[i] = s[JS_VELOCITY + 1];
            this._steer[i] = s[JS_POSITION + 4];
            let angle = s[JS_POSITION + 3];
            angle -= Math.floor(angle / TWO_PI) * TWO_PI;
            this._angle[i] = angle;
            this._omega[i] = s[JS_VELOCITY + 3];
        }
        return true;
    }

    /** A wheel's axle in the world: the chassis's left (up × forward), turned by its steering about the up. */
    private _axle(q: ArrayLike<number>, steer: number, out: number[]): number[] {
        const v = this.vehicle, l = this._left, u = v.up, c = Math.cos(steer), s = Math.sin(steer);
        // Rodrigues about the (unit) up: l·c + (u × l)·s + u(u·l)(1 − c).
        const d = u[0] * l[0] + u[1] * l[1] + u[2] * l[2];
        const x = l[0] * c + (u[1] * l[2] - u[2] * l[1]) * s + u[0] * d * (1 - c);
        const y = l[1] * c + (u[2] * l[0] - u[0] * l[2]) * s + u[1] * d * (1 - c);
        const z = l[2] * c + (u[0] * l[1] - u[1] * l[0]) * s + u[2] * d * (1 - c);
        return rotate(q, x, y, z, out) as number[];
    }

    /** Wheel `i`'s attachment in the world. */
    private _attachment(i: number, out: number[]): number[] {
        const p = this.vehicle.wheels[i].position, pose = this._pose;
        rotate([pose[3], pose[4], pose[5], pose[6]], p[0], p[1], p[2], out);
        out[0] += pose[0]; out[1] += pose[1]; out[2] += pose[2];
        return out;
    }

    /** The steering's angle: the most-steered wheel's, signed. */
    private _steerOf(): number {
        let best = 0;
        for (const s of this._steer) if (Math.abs(s) > Math.abs(best)) best = s;
        return best;
    }
}
