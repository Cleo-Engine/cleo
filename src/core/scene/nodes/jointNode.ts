import { quat, vec3 } from "gl-matrix";
import { v4 as uuidv4 } from 'uuid';
import { Node } from "./node";
import { DEG2RAD, RAD2DEG, finiteOr } from "../../math";
import { PhysicsJoint, type PhysicsJointSpec } from "../../../physics/joint";
import type { JointAxis, JointAxisMode, JointFrame, JointMotor, Q4, V3 } from "../../../physics/pal/types";
import type { PhysicsBody } from "../../../physics/physicsBody";
import { eventChannelOr, hasScriptListeners, resolveEvent } from "../../events/hub";

/** What a Joint node joins its Collider to the other body with. */
export type JointType = 'fixed' | 'hinge' | 'slider' | 'ball' | 'coneTwist' | 'distance' | 'wheel' | 'sixDof';
export const JOINT_TYPES: readonly JointType[] = ['fixed', 'hinge', 'slider', 'ball', 'coneTwist', 'distance', 'wheel', 'sixDof'];
/** How a motor drives its axis: not at all, at a speed, or to a position. */
export type JointMotorMode = 'off' | 'speed' | 'position';
const MOTOR_MODES: readonly JointMotorMode[] = ['off', 'speed', 'position'];
const AXIS_MODES: readonly JointAxisMode[] = ['locked', 'free', 'limited'];

/** The channel a Joint node fires on unless it names another. */
export const JOINT_CHANNEL = 'joint';
/** The events a Joint node fires. */
export const JOINT_EVENTS = ['Break'] as const;

/** What a joint event carries. */
export interface JointEventInfo {
    source: 'joint';
    event: string;
    /** The Joint node. */
    node: JointNode;
    /** N and N·m holding it when it broke. */
    force: number;
    torque: number;
}

const L: JointAxis = { mode: 'locked' };
const F: JointAxis = { mode: 'free' };

/** The axis a type's motor, friction and main readings are on (JointAxisIndex): its turning or sliding axis. */
function mainAxis(type: JointType, motorAxis: number): number {
    switch (type) {
        case 'slider': case 'distance': return 0;
        case 'sixDof': return motorAxis;
        default: return 3;
    }
}

/**
 * A joint: it joins the body of the Collider it is under (A) to another Collider's (B: {@link connectedId}), or to
 * the world when that is empty, on every physics backend (physics/joint.ts, pal/types.ts JointDescV2). Where it is
 * when the scene starts is where the joint is: its +X is the joint's main axis (a hinge's, a slider's rail, a wheel's
 * axle, a cone's twist), its +Y the second (where a hinge reads 0, a wheel's suspension and steering).
 *
 * Types: Fixed (glued), Hinge (turns about X), Slider (slides along X), Ball (turns freely), Cone-Twist (turns within a
 * cone about X and a twist), Distance (stays between a min and max length from B), Wheel (spins about X, steers about
 * Y, springs along Y), 6-DOF (each axis locked, free or limited). Limits, springs, a motor, friction and a breaking
 * load as each type takes them; it fires `Break` on its channel (default `joint`) the frame it breaks.
 *
 * Like a Vehicle, it does its own work in `update` after its script's `onUpdate`.
 */
export class JointNode extends Node {
    public jointType: JointType = 'hinge';
    /** The node whose Collider it joins (its id), or null: the world. */
    public connectedId: string | null = null;
    /** Its two bodies collide with each other. */
    public collideConnected: boolean = false;
    /** The channel its events fire on ('' : `joint`). */
    public channel: string = '';

    // ---- limits ----

    /** Hinge, Slider: held within their range. */
    public limited: boolean = false;
    /** Hinge: degrees. */
    public minAngle: number = -45;
    public maxAngle: number = 45;
    /** Slider: metres along X. */
    public minPosition: number = -0.5;
    public maxPosition: number = 0.5;
    /** Cone-Twist: the half-angle of the cone its X stays in, and the twist either way, degrees. */
    public swingLimit: number = 45;
    public twistLimit: number = 20;
    /** Distance: metres between the anchors (a rope: 0 .. length; a rod: equal). */
    public minLength: number = 0;
    public maxLength: number = 1;
    /**
     * Distance: the other anchor, in this node's frame (it is on B, or in the world): the rope's far end. This node's
     * own position is the near end, on A.
     */
    public otherEnd: [number, number, number] = [0, 1, 0];
    /** 6-DOF: per axis (X, Y, Z sliding, then twist, swing Y, swing Z) locked, free or limited, and the range (m, degrees). */
    public axisModes: JointAxisMode[] = ['locked', 'locked', 'locked', 'locked', 'locked', 'locked'];
    public axisMin: number[] = [0, 0, 0, 0, 0, 0];
    public axisMax: number[] = [0, 0, 0, 0, 0, 0];

    // ---- spring ----

    /** Soft limits (Slider, Distance, 6-DOF sliding axes): Hz past a limit; 0 = hard. */
    public springFrequency: number = 0;
    public springDamping: number = 0.5;

    // ---- wheel ----

    /** Wheel: metres it may move up and down from where it is placed, along Y. */
    public suspensionTravel: number = 0.15;
    public suspensionFrequency: number = 1.5;
    public suspensionDamping: number = 0.5;
    /** Wheel: kg its spring carries; 0 = its share of the connected body's mass. */
    public sprungMass: number = 0;
    /** Wheel: degrees it is steered about Y (live). */
    public steerAngle: number = 0;

    // ---- motor ----

    public motorMode: JointMotorMode = 'off';
    /** deg/s or m/s (speed), degrees or metres (position), along the main axis (6-DOF: {@link motorAxis}). */
    public motorTarget: number = 0;
    /** N·m (turning) or N (sliding): the most the motor pushes with. */
    public motorMaxForce: number = 100;
    /** Position: its spring. */
    public motorFrequency: number = 2;
    public motorDamping: number = 1;
    /** 6-DOF: the axis its motor and friction act on (0..5). */
    public motorAxis: number = 3;
    /** N·m or N resisting motion on the main axis while the motor is off (Ball, Cone-Twist: every turning axis). */
    public friction: number = 0;

    // ---- breaking ----

    /** N: it breaks once the force holding it passes this; 0 never. */
    public breakForce: number = 0;
    /** N·m: as breakForce, for torque. */
    public breakTorque: number = 0;

    private _enabled = true;
    private _joint: PhysicsJoint | null = null;
    /**
     * Its frames on A and B, and a distance joint's far end on B, measured once when it is first built in a run (kept
     * through rebuilds).
     */
    private _frames: { a: JointFrame; b: JointFrame; end: JointFrame; bodyA: PhysicsBody; bodyB: PhysicsBody | null } | null = null;

    constructor(name: string, id: string = uuidv4()) {
        super(name, 'joint', id);
    }

    /** On (holding its bodies) or off. Live. */
    public get enabled(): boolean { return this._enabled; }
    public set enabled(on: boolean) {
        this._enabled = !!on;
        if (this._joint) this._joint.enabled = this._enabled;
    }

    /** The channel its events fire on. */
    public get eventChannel(): string { return eventChannelOr(this.channel, JOINT_CHANNEL); }

    /** The simulated joint, once the scene runs. */
    public get joint(): PhysicsJoint | null { return this._joint; }

    /** The node it is joined to (its Collider is B), or null for the world. */
    public get connected(): Node | null { return this.connectedId ? this._scene?.getNodeById(this.connectedId) ?? null : null; }

    /** Broken: its load passed {@link breakForce} or {@link breakTorque}. {@link reconnect} mends it. */
    public get broken(): boolean { return this._joint?.broken ?? false; }

    /** Degrees about its main turning axis (a hinge's, a wheel's spin, a cone's twist). */
    public get angle(): number { return (this._joint?.position(3) ?? 0) * RAD2DEG; }
    /** Metres along X (a slider), or a distance joint's length. */
    public get displacement(): number { return this._joint?.position(0) ?? 0; }
    /** Its main axis's speed: deg/s turning, m/s sliding. */
    public get speed(): number {
        const axis = mainAxis(this.jointType, this.motorAxis), v = this._joint?.velocity(axis) ?? 0;
        return axis >= 3 ? v * RAD2DEG : v;
    }
    /** N and N·m holding it over the last step. */
    public get force(): number { return this._joint?.force ?? 0; }
    public get torque(): number { return this._joint?.torque ?? 0; }

    /** Any axis's position (0..2 m, 3..5 degrees). */
    public positionOf(axis: number): number {
        const v = this._joint?.position(axis) ?? 0;
        return axis >= 3 ? v * RAD2DEG : v;
    }

    /** Set the motor's target and push it to the running joint (what a script drives a door or a wheel with). */
    public setMotorTarget(target: number): void {
        this.motorTarget = finiteOr(target, 0);
        this._pushMotor();
    }

    /** Steer a Wheel joint (degrees about Y). */
    public setSteer(degrees: number): void {
        this.steerAngle = finiteOr(degrees, 0);
        if (this._joint && this.jointType === 'wheel') this._joint.setOffset(4, this.steerAngle * DEG2RAD);
    }

    /** Make the joint again from what this node holds now (after editing it in Play), at the frames it was first made with. */
    public rebuild(): void {
        this._dropJoint();
    }

    /** Mend a broken joint, or re-measure where it holds its bodies: made again from where they are now. */
    public reconnect(): void {
        this._dropJoint();
        this._frames = null;
    }

    public update(delta: number, time: number): void {
        super.update(delta, time);
        this._sync();
    }

    public onDespawn(): void {
        this._dropJoint();
        this._frames = null;
    }

    // ---- the joint ----

    private _sync(): void {
        const scene = this._scene, physics = scene?.physics;
        if (!scene || !physics || scene.spawnRulesEnabled === false) return;
        const colliderA = this.collider;
        const a = colliderA?.ownBody ?? null;
        if (!colliderA || !a || !a.world) return;
        const target = this.connected;
        const colliderB = target ? target.collider : null;
        if (target && !colliderB) return;
        const b = colliderB ? colliderB.ownBody : null;
        if (colliderB && (!b || b.world !== a.world)) return;
        if (b === a) return;
        if (!this._frames || this._frames.bodyA !== a || this._frames.bodyB !== b) {
            this._dropJoint();
            this._frames = { ...this._measureFrames(colliderA, colliderB), bodyA: a, bodyB: b };
        }
        if (!this._joint) {
            const f = this._frames;
            const joint = new PhysicsJoint(this.describe(f.a, this.jointType === 'distance' ? f.end : f.b));
            joint.enabled = this._enabled;
            joint.onBreak = j => this._broke(j);
            this._joint = joint;
        }
        if (!physics.joints.has(this._joint)) physics.attachJoint(this._joint, a, b);
    }

    /**
     * This node's world pose as a frame on each Collider (B's in world space for none), and its {@link otherEnd} as a
     * point on B.
     */
    private _measureFrames(colliderA: Node, colliderB: Node | null): { a: JointFrame; b: JointFrame; end: JointFrame } {
        this.updateTransforms(this.parent ? this.parent.worldTransform : null);
        const q = quat.normalize(quat.create(), this.worldQuaternion), p = this.worldPosition;
        const o = this.otherEnd, end = vec3.transformQuat(vec3.create(), [o[0], o[1], o[2]], q);
        vec3.add(end, end, p);
        const frameIn = (n: Node | null, at: ArrayLike<number>): JointFrame => {
            if (!n) return { position: [at[0], at[1], at[2]], rotation: [q[0], q[1], q[2], q[3]] };
            const inv = quat.invert(quat.create(), n.worldQuaternion), np = n.worldPosition;
            const local = vec3.transformQuat(vec3.create(), [at[0] - np[0], at[1] - np[1], at[2] - np[2]], inv);
            const r = quat.normalize(quat.create(), quat.multiply(quat.create(), inv, q));
            return { position: [local[0], local[1], local[2]] as V3, rotation: [r[0], r[1], r[2], r[3]] as Q4 };
        };
        return { a: frameIn(colliderA, p), b: frameIn(colliderB, p), end: frameIn(colliderB, end) };
    }

    /** The joint as the physics layer takes it, between frames on A and B: what this node's settings say. */
    public describe(frameA: JointFrame, frameB: JointFrame): PhysicsJointSpec {
        const common = {
            collideConnected: this.collideConnected,
            ...(this.breakForce > 0 ? { breakForce: this.breakForce } : {}),
            ...(this.breakTorque > 0 ? { breakTorque: this.breakTorque } : {}),
            report: true,
        };
        if (this.jointType === 'distance') {
            const min = Math.max(0, Math.min(this.minLength, this.maxLength)), max = Math.max(0, this.minLength, this.maxLength);
            return {
                kind: 'distance', anchorA: frameA.position, anchorB: frameB.position, min, max, ...common,
                ...(this.springFrequency > 0 ? { spring: { frequency: this.springFrequency, damping: this.springDamping } } : {}),
            };
        }
        const axes = this._axes();
        return { kind: 'sixDof', frameA, frameB, axes, ...(this.jointType === 'wheel' ? { swing: 'pyramid' as const } : {}), ...common };
    }

    /** The six axes this node's type and settings make. */
    private _axes(): JointAxis[] {
        const rad = (deg: number) => finiteOr(deg, 0) * DEG2RAD;
        const spring = this.springFrequency > 0 ? { frequency: this.springFrequency, damping: this.springDamping } : undefined;
        const turning = this.friction > 0 ? { ...F, friction: this.friction } : F;
        let axes: JointAxis[] = [L, L, L, L, L, L];
        switch (this.jointType) {
            case 'fixed': break;
            case 'hinge':
                axes = [L, L, L, this.limited ? { mode: 'limited', min: rad(this.minAngle), max: rad(this.maxAngle) } : { ...F }, L, L];
                break;
            case 'slider':
                axes = [this.limited ? { mode: 'limited', min: this.minPosition, max: this.maxPosition, ...(spring ? { spring } : {}) } : { ...F }, L, L, L, L, L];
                break;
            case 'ball': axes = [L, L, L, turning, turning, turning]; break;
            case 'coneTwist': {
                const swing: JointAxis = { mode: 'limited', min: -rad(this.swingLimit), max: rad(this.swingLimit), friction: this.friction };
                axes = [L, L, L, { mode: 'limited', min: -rad(this.twistLimit), max: rad(this.twistLimit), friction: this.friction }, swing, { ...swing }];
                break;
            }
            case 'wheel': {
                const travel = Math.max(0, this.suspensionTravel);
                const mass = this.sprungMass > 0 ? this.sprungMass : this._autoSprungMass();
                const suspension: JointAxis = travel > 0
                    ? {
                        mode: 'limited', min: -travel, max: travel,
                        motor: { mode: 'position', target: 0, frequency: Math.max(0.05, this.suspensionFrequency), damping: Math.max(0, this.suspensionDamping), ...(mass > 0 ? { mass } : {}), maxForce: 1e9 },
                    }
                    : L;
                axes = [L, suspension, L, { ...F }, { mode: 'locked', offset: rad(this.steerAngle) }, L];
                break;
            }
            case 'sixDof':
                axes = [0, 1, 2, 3, 4, 5].map(i => {
                    const mode = this.axisModes[i] ?? 'locked';
                    if (mode !== 'limited') return { mode };
                    const scale = i >= 3 ? DEG2RAD : 1;
                    return { mode, min: finiteOr(this.axisMin[i], 0) * scale, max: finiteOr(this.axisMax[i], 0) * scale, ...(i < 3 && spring ? { spring } : {}) };
                });
                break;
        }
        // The motor and friction on the main axis (Ball and Cone-Twist carry their friction above).
        const main = mainAxis(this.jointType, this.motorAxis);
        if (this.jointType !== 'fixed' && this.jointType !== 'ball' && this.jointType !== 'coneTwist' && axes[main] && axes[main].mode !== 'locked') {
            axes[main] = { ...axes[main], motor: this._motor(), ...(this.friction > 0 ? { friction: this.friction } : {}) };
        }
        return axes;
    }

    /** This node's motor as the physics layer takes it (degrees made radians on a turning axis). */
    private _motor(): JointMotor {
        const axis = mainAxis(this.jointType, this.motorAxis), scale = axis >= 3 ? DEG2RAD : 1;
        const force = Math.max(0, finiteOr(this.motorMaxForce, 0));
        if (this.motorMode === 'speed') return { mode: 'velocity', target: finiteOr(this.motorTarget, 0) * scale, maxForce: force };
        if (this.motorMode === 'position') {
            return { mode: 'position', target: finiteOr(this.motorTarget, 0) * scale, frequency: Math.max(0.05, this.motorFrequency), damping: Math.max(0, this.motorDamping), maxForce: force };
        }
        return { mode: 'off' };
    }

    /** The motor as it is set now (mode, target, force, spring), onto the running joint. */
    public applyMotor(): void { this._pushMotor(); }

    /** The motor as it is set now, onto the running joint. */
    private _pushMotor(): void {
        if (!this._joint || this.jointType === 'fixed' || this.jointType === 'ball' || this.jointType === 'coneTwist' || this.jointType === 'distance') return;
        this._joint.setMotor(mainAxis(this.jointType, this.motorAxis), this._motor());
    }

    /** A wheel's share of the body it is joined to: that body's mass over the Wheel joints joined to it. */
    private _autoSprungMass(): number {
        const target = this.connected?.collider;
        const mass = (target as { mass?: number } | null | undefined)?.mass ?? 0;
        if (!(mass > 0) || !this._scene) return 0;
        let wheels = 0;
        for (const n of this._scene.nodes) {
            if (n instanceof JointNode && n.jointType === 'wheel' && n.connected?.collider === target) wheels++;
        }
        return mass / Math.max(1, wheels);
    }

    private _broke(joint: PhysicsJoint): void {
        if (!hasScriptListeners()) return;
        const [ch, name] = resolveEvent('Break', this.eventChannel);
        // At the node (an @eventListener on it or an ancestor hears it), then to the channel's listeners.
        const info: JointEventInfo = { source: 'joint', event: 'Break', node: this, force: joint.force, torque: joint.torque };
        ch.fire(name, [info], this);
    }

    private _dropJoint(): void {
        if (this._joint) this._scene?.physics?.detachJoint(this._joint);
        this._joint = null;
    }

    // ---- serialization ----

    protected _serializePayload(): any {
        return {
            jointType: this.jointType, connectedId: this.connectedId, collideConnected: this.collideConnected, enabled: this._enabled, channel: this.channel,
            limited: this.limited, minAngle: this.minAngle, maxAngle: this.maxAngle, minPosition: this.minPosition, maxPosition: this.maxPosition,
            swingLimit: this.swingLimit, twistLimit: this.twistLimit, minLength: this.minLength, maxLength: this.maxLength, otherEnd: [...this.otherEnd],
            axisModes: [...this.axisModes], axisMin: [...this.axisMin], axisMax: [...this.axisMax],
            springFrequency: this.springFrequency, springDamping: this.springDamping,
            suspensionTravel: this.suspensionTravel, suspensionFrequency: this.suspensionFrequency, suspensionDamping: this.suspensionDamping,
            sprungMass: this.sprungMass, steerAngle: this.steerAngle,
            motorMode: this.motorMode, motorTarget: this.motorTarget, motorMaxForce: this.motorMaxForce,
            motorFrequency: this.motorFrequency, motorDamping: this.motorDamping, motorAxis: this.motorAxis, friction: this.friction,
            breakForce: this.breakForce, breakTorque: this.breakTorque,
        };
    }

    public static readSettings(node: JointNode, json: any): void {
        const num = (v: unknown, fallback: number) => finiteOr(v, fallback);
        const nonNegative = (v: unknown, fallback: number) => (typeof v === 'number' && v >= 0 ? v : fallback);
        const bool = (v: unknown, fallback: boolean) => (typeof v === 'boolean' ? v : fallback);
        const six = (v: unknown, fallback: number[]) => (Array.isArray(v) && v.length === 6 ? v.map((x, i) => num(x, fallback[i])) : fallback);
        if (JOINT_TYPES.includes(json.jointType)) node.jointType = json.jointType;
        if (typeof json.connectedId === 'string' && json.connectedId) node.connectedId = json.connectedId;
        else if (json.connectedId === null) node.connectedId = null;
        node.collideConnected = bool(json.collideConnected, node.collideConnected);
        node._enabled = bool(json.enabled, node._enabled);
        if (typeof json.channel === 'string') node.channel = json.channel;
        node.limited = bool(json.limited, node.limited);
        node.minAngle = num(json.minAngle, node.minAngle);
        node.maxAngle = num(json.maxAngle, node.maxAngle);
        node.minPosition = num(json.minPosition, node.minPosition);
        node.maxPosition = num(json.maxPosition, node.maxPosition);
        node.swingLimit = nonNegative(json.swingLimit, node.swingLimit);
        node.twistLimit = nonNegative(json.twistLimit, node.twistLimit);
        node.minLength = nonNegative(json.minLength, node.minLength);
        node.maxLength = nonNegative(json.maxLength, node.maxLength);
        if (Array.isArray(json.otherEnd) && json.otherEnd.length === 3)
            node.otherEnd = [num(json.otherEnd[0], 0), num(json.otherEnd[1], 0), num(json.otherEnd[2], 0)];
        if (Array.isArray(json.axisModes) && json.axisModes.length === 6)
            node.axisModes = json.axisModes.map((m: unknown) => (AXIS_MODES.includes(m as JointAxisMode) ? m as JointAxisMode : 'locked'));
        node.axisMin = six(json.axisMin, node.axisMin);
        node.axisMax = six(json.axisMax, node.axisMax);
        node.springFrequency = nonNegative(json.springFrequency, node.springFrequency);
        node.springDamping = nonNegative(json.springDamping, node.springDamping);
        node.suspensionTravel = nonNegative(json.suspensionTravel, node.suspensionTravel);
        node.suspensionFrequency = nonNegative(json.suspensionFrequency, node.suspensionFrequency);
        node.suspensionDamping = nonNegative(json.suspensionDamping, node.suspensionDamping);
        node.sprungMass = nonNegative(json.sprungMass, node.sprungMass);
        node.steerAngle = num(json.steerAngle, node.steerAngle);
        if (MOTOR_MODES.includes(json.motorMode)) node.motorMode = json.motorMode;
        node.motorTarget = num(json.motorTarget, node.motorTarget);
        node.motorMaxForce = nonNegative(json.motorMaxForce, node.motorMaxForce);
        node.motorFrequency = nonNegative(json.motorFrequency, node.motorFrequency);
        node.motorDamping = nonNegative(json.motorDamping, node.motorDamping);
        if (Number.isInteger(json.motorAxis) && json.motorAxis >= 0 && json.motorAxis < 6) node.motorAxis = json.motorAxis;
        node.friction = nonNegative(json.friction, node.friction);
        node.breakForce = nonNegative(json.breakForce, node.breakForce);
        node.breakTorque = nonNegative(json.breakTorque, node.breakTorque);
    }

    public static parse(parent: Node, json: any): void {
        const node = new JointNode(json.name, json.id);
        JointNode.readSettings(node, json);
        Node.finishParse(node, parent, json);
    }
}
