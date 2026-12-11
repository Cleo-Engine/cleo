import { clamp as clampRange } from '../core/math';
import type { PhysicsWorld } from './pal/world';
import { PhysicsBody } from './physicsBody';
import { PhysicsJoint } from './joint';
import type { PhysicsSystem } from './physicsSystem';
import type { Node } from '../core/scene/nodes/node';
import type { BodyHandle, JointAxis, JointHandle } from './pal/types';
import { normalizeVehicle, wheelRight, type NormalizedVehicle, type VehicleDesc, type VehicleHandle, type VehicleInput } from './pal/vehicle/vehicleDesc';
import { wheelRestCentre, wheelSprungMass } from './pal/vehicle/jointedVehicle';
import { basisQuat } from './pal/jointFrames';
import { rotate } from './pal/shapeBounds';
import {
    VH_GEAR, VH_RPM, VH_SPEED, W_ANGLE, W_CONTACT, W_LAT_SLIP, W_LENGTH, W_LONG_SLIP, W_NORMAL, W_OMEGA, W_POINT, W_STEER,
    restingState, vehicleStateSize, wheelOffset,
} from './pal/vehicle/vehicleState';

/** Below this speed (m/s) a throttle the other way reverses instead of braking. */
const REVERSE_SPEED = 1;

/**
 * A vehicle's wheels as bodies of their own (VehicleDesc.wheelBodies): each wheel's mass (kg), and the node each
 * belongs to (what a ray that hits it reports).
 */
export interface PhysicalWheels {
    masses: readonly number[];
    owners?: readonly (Node | null)[];
}

/** How far up a tyre's friction is from the tyre curves' grip: what its contact with the ground grips with. */
const peakOf = (points: readonly (readonly [number, number])[]): number => points.reduce((m, p) => Math.max(m, p[1]), 0);

/** One wheel as a script reads it, after the last step. */
export interface VehicleWheelState {
    /** On the ground. */
    grounded: boolean;
    /** Attachment to wheel centre, m. */
    suspensionLength: number;
    /** 0 fully extended .. 1 fully compressed. */
    compression: number;
    /** Radians, positive LEFT (the engine's counter-clockwise convention). */
    steerAngle: number;
    /** Radians about the axle, positive rolling forward, and its rate (rad/s). */
    rotation: number;
    angularVelocity: number;
    /** World space, where it touches (zero in the air), and the ground's normal there. */
    contactPoint: [number, number, number];
    contactNormal: [number, number, number];
    /** Slip ratio, and slip angle in radians. */
    longitudinalSlip: number;
    lateralSlip: number;
}

/**
 * A vehicle on an engine body: virtual wheels that carry, drive, brake and steer it (see
 * pal/vehicle/vehicleDesc.ts for what a description holds and how each backend builds it). The engine's
 * handle on it, the way a PhysicsBody is a body's: it keeps the description and the driver's input, builds
 * the vehicle in whatever world its chassis is in (again after a world clear, a backend change, or the
 * chassis leaving and coming back), and holds what the last step left it at.
 *
 * Driving: set {@link throttle} (-1 .. 1), {@link steer} (-1 left .. 1 right), {@link brake} and
 * {@link handBrake} (0 .. 1). By default the throttle is a driver's pedal pair: held against the way the
 * vehicle rolls it brakes, and reverses once nearly stopped ({@link autoReverse}).
 */
export class Vehicle {
    public readonly vehicle: NormalizedVehicle;
    /** -1 (full reverse) .. 1 (full throttle). */
    public throttle = 0;
    /** -1 (full left) .. 1 (full right). */
    public steer = 0;
    /** 0 .. 1. */
    public brake = 0;
    /** 0 .. 1. */
    public handBrake = 0;
    /**
     * A throttle against the direction of travel brakes until the vehicle is nearly stopped, then drives
     * that way (a road car's pedals). False: the throttle goes straight to the gearbox, which reverses.
     */
    public autoReverse = true;

    private _chassis: PhysicsBody | null = null;
    private _system: PhysicsSystem | null = null;
    private _world: PhysicsWorld | null = null;
    private _built: { handle: VehicleHandle; chassis: BodyHandle; wheels: BodyHandle[] } | null = null;
    /** Physical wheels: their bodies and joints while it is in a world. */
    private _wheelBodies: PhysicsBody[] = [];
    private _wheelJoints: PhysicsJoint[] = [];
    private readonly _state: number[];
    private readonly _input: VehicleInput = { forward: 0, right: 0, brake: 0, handBrake: 0 };
    private readonly _wheels: VehicleWheelState[];

    /** `physical`: its wheels are bodies on joints (jointedVehicle.ts); without it, virtual wheels. */
    constructor(desc: Omit<VehicleDesc, 'chassis'>, public readonly physical: PhysicalWheels | null = null) {
        this.vehicle = normalizeVehicle(desc);
        this._state = new Array<number>(vehicleStateSize(this.vehicle.wheels.length)).fill(0);
        restingState(this.vehicle.wheels.map(w => w.suspensionMaxLength), this._state);
        this._wheels = this.vehicle.wheels.map(w => ({
            grounded: false, suspensionLength: w.suspensionMaxLength, compression: 0, steerAngle: 0, rotation: 0,
            angularVelocity: 0, contactPoint: [0, 0, 0], contactNormal: [0, 1, 0], longitudinalSlip: 0, lateralSlip: 0,
        }));
    }

    /** The body it carries, or null. */
    public get chassis(): PhysicsBody | null { return this._chassis; }

    /** Whether it is built in a world and simulated. */
    public get active(): boolean { return this._built !== null; }

    /** Forward speed, m/s (negative backing up). */
    public get speed(): number { return this._state[VH_SPEED]; }
    public get rpm(): number { return this._state[VH_RPM]; }
    /** The gear engaged: 1, 2, … forward, -1 reverse, 0 neutral. */
    public get gear(): number { return this._state[VH_GEAR]; }
    /**
     * The brake as the world's vehicle was last handed it, 0 .. 1: {@link brake}, raised by a throttle held against
     * the way it rolls ({@link autoReverse}). 0 before it is built.
     */
    public get brakeApplied(): number { return this._built ? this._input.brake : 0; }
    public get wheelCount(): number { return this._wheels.length; }

    /** Wheel `i` after the last step. The object is kept and rewritten: copy what you keep. */
    public wheel(i: number): VehicleWheelState { return this._wheels[i]; }

    /** The raw state rows (pal/vehicle/vehicleState.ts). */
    public get state(): readonly number[] { return this._state; }

    /** Physical wheels: each wheel's body and joint, in the wheels' order, while it is in a world (empty otherwise). */
    public get wheelBodies(): readonly PhysicsBody[] { return this._wheelBodies; }
    public get wheelJoints(): readonly PhysicsJoint[] { return this._wheelJoints; }

    // ---- for PhysicsSystem ----

    /** Carry `chassis` (a dynamic body), in `system`'s world (what physical wheels are added to). */
    public _attach(chassis: PhysicsBody, system: PhysicsSystem | null = null): void {
        if (this._chassis !== chassis) this._unbuild();
        this._chassis = chassis;
        this._system = system;
    }

    public _detach(): void {
        this._unbuild();
        this._chassis = null;
    }

    /**
     * Before a step (and before the worker's diff): build it where its chassis now is, and hand the world
     * this frame's input.
     */
    public _sync(): void {
        const body = this._chassis;
        const world = body?.world ?? null;
        if (!body || !world || !(body.mass > 0)) { this._unbuild(); return; }
        if (!this._built || this._world !== world || this._built.chassis !== body.handle || !world.hasBody(this._built.chassis)
            || this._built.wheels.some(h => !world.hasBody(h))) {
            this._unbuild();
            try {
                const wheels = this.physical ? this._buildWheels(body, world) : null;
                if (this.physical && !wheels) return;
                this._built = {
                    handle: world.createVehicle({
                        ...this.vehicle, lean: this.vehicle.lean ?? undefined, chassis: body.handle,
                        ...(wheels ? { wheelBodies: wheels.bodies, wheelJoints: wheels.joints } : {}),
                    }),
                    chassis: body.handle, wheels: wheels ? wheels.bodies : [],
                };
                this._world = world;
            } catch {
                this._built = null;
                return;
            }
        }
        this._driverInput(this._input);
        world.setVehicleInput(this._built.handle, this._input);
        if ((this._input.forward !== 0 || this._input.right !== 0) && body.isSleeping) body.wakeUp();
    }

    /** After a step (or a worker's step landing): what it reached. */
    public _read(): void {
        if (!this._built || !this._world) return;
        try { this._world.readVehicle(this._built.handle, this._state); } catch { this._built = null; return; }
        const s = this._state;
        for (let i = 0; i < this._wheels.length; i++) {
            const w = this._wheels[i], o = wheelOffset(i), d = this.vehicle.wheels[i];
            w.grounded = s[o + W_CONTACT] !== 0;
            w.suspensionLength = s[o + W_LENGTH];
            const travel = d.suspensionMaxLength - d.suspensionMinLength;
            w.compression = travel > 0 ? Math.min(1, Math.max(0, (d.suspensionMaxLength - w.suspensionLength) / travel)) : 0;
            w.steerAngle = s[o + W_STEER];
            w.rotation = s[o + W_ANGLE];
            w.angularVelocity = s[o + W_OMEGA];
            for (let k = 0; k < 3; k++) { w.contactPoint[k] = s[o + W_POINT + k]; w.contactNormal[k] = s[o + W_NORMAL + k]; }
            w.longitudinalSlip = s[o + W_LONG_SLIP];
            w.lateralSlip = s[o + W_LAT_SLIP];
        }
    }

    /** The pedals and wheel as the world's vehicle takes them (Jolt's: forward, right, brake, hand brake). */
    private _driverInput(out: VehicleInput): void {
        const clamp = (v: number, lo: number, hi: number) => (Number.isFinite(v) ? clampRange(v, lo, hi) : 0);
        let forward = clamp(this.throttle, -1, 1), brake = clamp(this.brake, 0, 1);
        if (this.autoReverse && forward !== 0) {
            const speed = this._state[VH_SPEED];
            // Against the way it rolls: brake first, drive the other way once nearly stopped.
            if (Math.sign(forward) !== Math.sign(speed) && Math.abs(speed) > REVERSE_SPEED) {
                brake = Math.max(brake, Math.abs(forward));
                forward = 0;
            }
        }
        out.forward = forward;
        out.right = clamp(this.steer, -1, 1);
        out.brake = brake;
        out.handBrake = clamp(this.handBrake, 0, 1);
    }

    /**
     * Physical wheels in `world`: a body per wheel at its centre (fully extended, turned as the chassis is), on a joint
     * that holds it on its axle (X: the chassis's up × forward), lets it slide up its suspension (Y: from full extension
     * up its travel, sprung for the mass that point of the chassis carries) and turns it about its up as it steers.
     * Null when they cannot be built (no system to add them to, a joint not made).
     */
    private _buildWheels(chassis: PhysicsBody, world: PhysicsWorld): { bodies: BodyHandle[]; joints: JointHandle[] } | null {
        const system = this._system, physical = this.physical;
        if (!system || !physical) return null;
        const v = this.vehicle, n = v.wheels.length;
        const up = v.up, left = wheelRight(v).map(x => -x);
        // The joints' frame: X the axle, Y the up, Z forward (in the chassis, and in the wheel, made turned as it).
        const frame = basisQuat(left, up, [left[1] * up[2] - left[2] * up[1], left[2] * up[0] - left[0] * up[2], left[0] * up[1] - left[1] * up[0]]);
        const mp = world.getMassProperties(chassis.handle, { mass: 0, centerOfMass: [0, 0, 0], inertia: [0, 0, 0] });
        const cp = chassis.position.toArray(), cq = chassis.quaternion.toArray();
        const cv = chassis.velocity.toArray(), cw = chassis.angularVelocity.toArray();
        const com = [0, 0, 0, 0, 0, 0, 1];
        world.getColliderFrame(chassis.handle, com);
        // A wheel's body is a sphere of its radius. A cylinder across the axle (the tyre's shape) pulled the car to one
        // side at speed on Rapier and Jolt (its contacts with the ground are not even across its width), and rolls on
        // cannon as the polyhedron it is made of; a sphere rolls true on all three, and leans with a bike.
        for (let i = 0; i < n; i++) {
            const w = v.wheels[i], centre = wheelRestCentre(w);
            const at = rotate(cq, centre[0], centre[1], centre[2], [0, 0, 0]);
            const p = [cp[0] + at[0], cp[1] + at[1], cp[2] + at[2]];
            const owner = physical.owners?.[i] ?? null;
            const wheel = new PhysicsBody({
                name: owner?.name ?? `wheel ${i + 1}`, owner, mass: Math.max(0.1, physical.masses[i] ?? 20),
                position: p, quaternion: cq, linearDamping: 0, angularDamping: 0,
                friction: peakOf(w.longitudinalFriction), restitution: 0, frictionCombine: 'max',
                group: chassis.collisionFilterGroup, mask: chassis.collisionFilterMask, motionQuality: 'linearCast',
            });
            wheel.addCollider({ shape: { kind: 'sphere', radius: w.radius } });
            system.addBody(wheel);
            // Moving as that point of the chassis does.
            const rx = p[0] - com[0], ry = p[1] - com[1], rz = p[2] - com[2];
            wheel.velocity.set(cv[0] + cw[1] * rz - cw[2] * ry, cv[1] + cw[2] * rx - cw[0] * rz, cv[2] + cw[0] * ry - cw[1] * rx);
            this._wheelBodies.push(wheel);
            const travel = Math.max(0, w.suspensionMaxLength - w.suspensionMinLength);
            const sprung = wheelSprungMass(v, i, mp.mass, mp.inertia, mp.centerOfMass);
            const suspension: JointAxis = {
                mode: 'limited', min: 0, max: Math.max(travel, 1e-4),
                motor: {
                    mode: 'position', target: 0, frequency: w.suspensionFrequency, damping: w.suspensionDamping, mass: sprung,
                    maxForce: Number.isFinite(w.maxSuspensionForce) ? w.maxSuspensionForce : 1e9,
                },
            };
            const joint = new PhysicsJoint({
                kind: 'sixDof', frameA: { position: [0, 0, 0], rotation: [frame[0], frame[1], frame[2], frame[3]] },
                frameB: { position: centre, rotation: [frame[0], frame[1], frame[2], frame[3]] },
                axes: [{ mode: 'locked' }, suspension, { mode: 'locked' }, { mode: 'free' }, { mode: 'locked', offset: 0 }, { mode: 'locked' }],
                swing: 'pyramid', collideConnected: false,
            });
            system.attachJoint(joint, wheel, chassis);
            joint._sync();
            this._wheelJoints.push(joint);
        }
        const joints = this._wheelJoints.map(j => j.handle);
        if (joints.some(j => j === null)) return null;
        return { bodies: this._wheelBodies.map(b => b.handle), joints: joints as JointHandle[] };
    }

    private _unbuild(): void {
        if (this._built && this._world) {
            try { this._world.destroyVehicle(this._built.handle); } catch { /* went with its world */ }
        }
        this._built = null;
        this._world = null;
        // Physical wheels go with it (made again where the chassis is when it is built again).
        const system = this._system;
        for (const j of this._wheelJoints) system ? system.detachJoint(j) : j._detach();
        for (const b of this._wheelBodies) system?.removeBody(b);
        this._wheelJoints = [];
        this._wheelBodies = [];
    }
}
