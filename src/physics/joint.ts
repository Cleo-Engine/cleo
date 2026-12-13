import type { PhysicsWorld } from './pal/world';
import type { PhysicsBody } from './physicsBody';
import type { BodyHandle, JointDescV2, JointHandle, JointMotor } from './pal/types';
import { JOINT_BROKEN, JOINT_ENABLED, JOINT_STATE_SIZE, JS_FLAGS, JS_FORCE, JS_POSITION, JS_TORQUE, JS_VELOCITY } from './pal/joint/jointState';

/** A general joint as the engine makes it: a JointDescV2 without its bodies (PhysicsSystem.attachJoint gives them). */
export type PhysicsJointSpec = JointDescV2 extends infer J ? J extends JointDescV2 ? Omit<J, 'a' | 'b'> : never : never;

const OFF: JointMotor = { mode: 'off' };

/**
 * A general joint between engine bodies (pal/types.ts JointDescV2: six axes with limits, springs and motors, or a
 * distance; to another body or to the world): the engine's handle on it, the way Vehicle is a vehicle's. It keeps
 * what it is made of and what has been changed on it since — motors, held offsets, on or off — builds it in whatever
 * world its bodies are in (again after a world clear, a backend change, or a body leaving and coming back, with the
 * same frames, so its limits stay where they were), and holds what the last step left it at.
 *
 * Frames are in each body's own frame, measured from its node origin; for a joint to the world, B's is in world space.
 * Readings are A relative to B in B's joint frame (see JointAxisIndex).
 */
export class PhysicsJoint {
    /** Called once, the frame it breaks (its load passed JointDescCommon.breakForce or breakTorque). */
    public onBreak: ((joint: PhysicsJoint) => void) | null = null;

    private _a: PhysicsBody | null = null;
    private _b: PhysicsBody | null = null;
    private _world: PhysicsWorld | null = null;
    private _built: { handle: JointHandle; a: BodyHandle; b: BodyHandle | null } | null = null;
    private _enabled = true;
    private _broken = false;
    private readonly _motors: JointMotor[];
    private readonly _offsets: (number | null)[];
    private readonly _state = new Array<number>(JOINT_STATE_SIZE).fill(0);

    constructor(public readonly spec: PhysicsJointSpec) {
        const axes = spec.kind === 'sixDof' ? spec.axes : [];
        this._motors = [0, 1, 2, 3, 4, 5].map(i => axes[i]?.motor ?? OFF);
        this._offsets = [0, 1, 2, 3, 4, 5].map(i => (axes[i]?.mode === 'locked' && axes[i]?.offset !== undefined ? axes[i]!.offset! : null));
        this._state[JS_FLAGS] = JOINT_ENABLED;
    }

    /** Body A, and B (null: the world). */
    public get bodyA(): PhysicsBody | null { return this._a; }
    public get bodyB(): PhysicsBody | null { return this._b; }

    /** Whether it is built in a world and simulated. */
    public get active(): boolean { return this._built !== null; }

    /** @internal Its handle in the world it is built in, or null. */
    public get handle(): JointHandle | null { return this._built?.handle ?? null; }

    /** On (pulling on its bodies) or off. A broken joint stays broken: {@link reset} mends it. */
    public get enabled(): boolean { return this._enabled; }
    public set enabled(on: boolean) {
        if (this._enabled === on) return;
        this._enabled = on;
        if (this._built && this._world) this._world.setJointEnabled(this._built.handle, on);
        this._wake();
    }

    /** Broken: its load passed its threshold, and it let go for good. */
    public get broken(): boolean { return this._broken; }

    /** Axis `i`'s motor (JointAxisIndex), or off. Any axis but a held one; nothing on a distance joint. */
    public motor(i: number): JointMotor { return this._motors[i] ?? OFF; }
    public setMotor(i: number, motor: JointMotor): void {
        if (i < 0 || i >= 6) return;
        this._motors[i] = motor;
        if (this._built && this._world) this._world.setJointMotor(this._built.handle, i, motor);
        this._wake();
    }

    /** Where a held axis made with an offset is held (a wheel's steering, axis 4). */
    public offset(i: number): number | null { return this._offsets[i] ?? null; }
    public setOffset(i: number, value: number): void {
        if (i < 0 || i >= 6 || this._offsets[i] === null || !Number.isFinite(value)) return;
        this._offsets[i] = value;
        if (this._built && this._world) this._world.setJointOffset(this._built.handle, i, value);
        this._wake();
    }

    /** Axis `i`'s position after the last step: m along a sliding axis, rad about a turning one (a distance joint: 0 is its length). */
    public position(i: number): number { return this._state[JS_POSITION + i] ?? 0; }
    /** Axis `i`'s speed, m/s or rad/s. */
    public velocity(i: number): number { return this._state[JS_VELOCITY + i] ?? 0; }
    /** N: the force holding it together over the last step, where measured (always for a joint that can break or reports). */
    public get force(): number { return this._state[JS_FORCE]; }
    /** N·m: the torque holding it. */
    public get torque(): number { return this._state[JS_TORQUE]; }

    /** The raw state row (pal/joint/jointState.ts). */
    public get state(): readonly number[] { return this._state; }

    /** Mend a broken joint: it is made again, holding its bodies from where they are now relative to its frames. */
    public reset(): void {
        this._broken = false;
        this._state[JS_FLAGS] = this._enabled ? JOINT_ENABLED : 0;
        this._unbuild();
    }

    // ---- for PhysicsSystem ----

    /** Join `a` to `b` (null: the world). */
    public _attach(a: PhysicsBody, b: PhysicsBody | null): void {
        if (this._a !== a || this._b !== b) this._unbuild();
        this._a = a;
        this._b = b;
    }

    public _detach(): void {
        this._unbuild();
        this._a = this._b = null;
    }

    /** Before a step (and before the worker's diff): build it where its bodies now are. */
    public _sync(): void {
        const a = this._a, b = this._b, world = a?.world ?? null;
        if (!a || !world || this._broken || (b && b.world !== world)) { this._unbuild(); return; }
        const built = this._built;
        if (built && this._world === world && built.a === a.handle && built.b === (b ? b.handle : null)
            && world.hasBody(built.a) && (built.b === null || world.hasBody(built.b))) return;
        this._unbuild();
        try {
            const spec = this._specNow();
            const handle = world.createJoint({ ...spec, a: a.handle, b: b ? b.handle : null } as JointDescV2);
            this._built = { handle, a: a.handle, b: b ? b.handle : null };
            this._world = world;
            if (!this._enabled) world.setJointEnabled(handle, false);
        } catch {
            this._built = null;
        }
    }

    /** After a step (or a worker's step landing): what it reached. True the frame it broke. */
    public _read(): boolean {
        if (!this._built || !this._world) return false;
        try { this._world.readJoint(this._built.handle, this._state); } catch { this._built = null; return false; }
        if (!this._broken && (this._state[JS_FLAGS] & JOINT_BROKEN)) {
            this._broken = true;
            return true;
        }
        return false;
    }

    /** What it is made of now: its spec with the motors and held offsets set since. */
    private _specNow(): PhysicsJointSpec {
        const spec = this.spec;
        if (spec.kind !== 'sixDof') return spec;
        const axes = spec.axes.map((axis, i) => {
            const out = { ...axis };
            if (axis.mode !== 'locked') out.motor = this._motors[i];
            if (this._offsets[i] !== null) out.offset = this._offsets[i]!;
            return out;
        });
        return { ...spec, axes };
    }

    private _wake(): void {
        for (const body of [this._a, this._b]) if (body?.world && body.isDynamic && body.isSleeping) body.wakeUp();
    }

    private _unbuild(): void {
        if (this._built && this._world) {
            try { this._world.destroyJoint(this._built.handle); } catch { /* went with its world */ }
        }
        this._built = null;
        this._world = null;
    }
}
