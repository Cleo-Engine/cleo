// The Joint node's declared properties (see declare.ts), documented on the joints page (docs/studio/joints.md). Each
// type shows its own sections. A joint already holding its bodies in Play is made again from what it holds now (at the
// frames it was first made with) when anything but its motor, steering or on-off changes: those reach it live.

import { Vec2, Vec3 } from '../core/scripting/fieldTypes';
import { Choice } from '../core/properties/types';
import { Node } from '../core/scene/nodes/node';
import { JointNode, JOINT_TYPES, type JointType } from '../core/scene/nodes/jointNode';
import type { JointAxisMode } from '../physics/pal/types';
import { declareProperties, nodeIdAccess, numberChoiceAccess, type PropertyDeclaration } from './declare';

const whole = (v: number) => v.toFixed(0);

/** Every change but the live ones builds the joint again. */
function rebuilding(decl: PropertyDeclaration<JointNode>): PropertyDeclaration<JointNode> {
    return {
        ...decl,
        set: (n, v) => {
            if (decl.set) decl.set(n, v); else (n as any)[decl.key] = v;
            n.rebuild();
        },
    };
}
const rebuild = (decls: PropertyDeclaration<JointNode>[]) => decls.map(rebuilding);

/** A motor setting: pushed to the running joint. */
function motor(decl: PropertyDeclaration<JointNode>): PropertyDeclaration<JointNode> {
    return {
        ...decl,
        set: (n, v) => {
            if (decl.set) decl.set(n, v); else (n as any)[decl.key] = v;
            n.applyMotor();
        },
    };
}

const is = (...types: JointType[]) => (n: JointNode) => types.includes(n.jointType);
const motorized = is('hinge', 'slider', 'wheel', 'sixDof');

/** What a joint may be connected to: another Collider (or a node in one), never its own. */
function connectable(joint: JointNode, candidate: any): boolean {
    const own = joint.collider;
    const other = candidate?.collider as Node | null | undefined;
    return !!other && other !== own;
}

const TYPE_LABELS: Record<JointType, string> = {
    fixed: 'Fixed', hinge: 'Hinge', slider: 'Slider', ball: 'Ball', coneTwist: 'Cone-Twist', distance: 'Distance', wheel: 'Wheel', sixDof: '6-DOF',
};
const AXES = ['X', 'Y', 'Z', 'Twist', 'Swing Y', 'Swing Z'] as const;
const AXIS_MODE = Choice(['locked', 'free', 'limited'], ['Locked', 'Free', 'Limited']);

/** A 6-DOF axis's mode row and, while limited, its range (metres, or degrees turning). */
function axisRows(i: number): PropertyDeclaration<JointNode>[] {
    const turning = i >= 3;
    return [
        { key: `axisModes.${i}`, label: AXES[i], type: AXIS_MODE, get: n => n.axisModes[i], set: (n, v) => { n.axisModes = n.axisModes.map((m, k) => (k === i ? v as JointAxisMode : m)); } },
        { key: `axisRange.${i}`, label: `${AXES[i]} range`, type: Vec2, step: turning ? 1 : 0.01, when: n => n.axisModes[i] === 'limited',
          get: n => [n.axisMin[i], n.axisMax[i]],
          set: (n, v) => {
              const r = v as number[];
              const lo = Math.min(Number(r[0]), Number(r[1])), hi = Math.max(Number(r[0]), Number(r[1]));
              n.axisMin = n.axisMin.map((x, k) => (k === i ? lo : x));
              n.axisMax = n.axisMax.map((x, k) => (k === i ? hi : x));
          } },
    ];
}

declareProperties(JointNode, 'Joint', [
    { title: '', props: [
        ...rebuild([
            { key: 'jointType', label: 'Type', type: Choice([...JOINT_TYPES], JOINT_TYPES.map(t => TYPE_LABELS[t])) },
            { key: 'connectedId', label: 'Connected to', type: Node, accepts: connectable, ...nodeIdAccess('connectedId') },
            { key: 'collideConnected', label: 'Collide connected', type: Boolean },
        ]),
        { key: 'enabled', type: Boolean },
        { key: 'channel', type: String },
    ] },
    { title: 'Limits', when: is('hinge', 'slider', 'coneTwist', 'distance', 'sixDof'), props: rebuild([
        { key: 'limited', type: Boolean, when: is('hinge', 'slider') },
        { key: 'minAngle', label: 'Min angle', type: Number, min: -180, max: 180, step: 1, readout: whole, when: n => n.jointType === 'hinge' && n.limited },
        { key: 'maxAngle', label: 'Max angle', type: Number, min: -180, max: 180, step: 1, readout: whole, when: n => n.jointType === 'hinge' && n.limited },
        { key: 'minPosition', label: 'Min position', type: Number, step: 0.01, when: n => n.jointType === 'slider' && n.limited },
        { key: 'maxPosition', label: 'Max position', type: Number, step: 0.01, when: n => n.jointType === 'slider' && n.limited },
        { key: 'swingLimit', label: 'Swing limit', type: Number, min: 0, max: 179, step: 1, readout: whole, when: is('coneTwist') },
        { key: 'twistLimit', label: 'Twist limit', type: Number, min: 0, max: 179, step: 1, readout: whole, when: is('coneTwist') },
        { key: 'minLength', label: 'Min length', type: Number, min: 0, step: 0.01, when: is('distance') },
        { key: 'maxLength', label: 'Max length', type: Number, min: 0, step: 0.01, when: is('distance') },
        { key: 'otherEnd', label: 'Other end', type: Vec3, step: 0.05, when: is('distance') },
        ...[0, 1, 2, 3, 4, 5].flatMap(i => axisRows(i).map(r => ({ ...r, when: (n: JointNode) => n.jointType === 'sixDof' && (r.when ? r.when(n) : true) }))),
    ]) },
    { title: 'Spring', when: n => (n.jointType === 'slider' && n.limited) || n.jointType === 'distance'
        || (n.jointType === 'sixDof' && n.axisModes.slice(0, 3).includes('limited')), props: rebuild([
        { key: 'springFrequency', label: 'Spring', type: Number, min: 0, max: 20, step: 0.1 },
        { key: 'springDamping', label: 'Spring damping', type: Number, min: 0, max: 2, step: 0.01, when: n => n.springFrequency > 0 },
    ]) },
    { title: 'Suspension', when: is('wheel'), props: rebuild([
        { key: 'suspensionTravel', label: 'Travel', type: Number, min: 0, max: 1, step: 0.01 },
        { key: 'suspensionFrequency', label: 'Frequency', type: Number, min: 0.3, max: 10, step: 0.05 },
        { key: 'suspensionDamping', label: 'Damping', type: Number, min: 0, max: 2, step: 0.01 },
        { key: 'sprungMass', label: 'Sprung mass', type: Number, min: 0, max: 5000, step: 10, readout: whole },
    ]) },
    { title: 'Steering', when: is('wheel'), props: [
        { key: 'steerAngle', label: 'Steer angle', type: Number, min: -60, max: 60, step: 1, readout: whole, set: (n, v) => n.setSteer(Number(v)) },
    ] },
    { title: 'Motor', when: motorized, props: [
        motor({ key: 'motorMode', label: 'Motor', type: Choice(['off', 'speed', 'position'], ['Off', 'Speed', 'Position']) }),
        ...rebuild([{ key: 'motorAxis', label: 'Motor axis', type: Choice(['0', '1', '2', '3', '4', '5'], [...AXES]), when: is('sixDof'), ...numberChoiceAccess<JointNode>('motorAxis') }]),
        { key: 'motorTarget', label: 'Target', type: Number, step: 0.1, when: n => n.motorMode !== 'off', set: (n, v) => n.setMotorTarget(Number(v)) },
        motor({ key: 'motorMaxForce', label: 'Max force', type: Number, min: 0, step: 10, when: n => n.motorMode !== 'off' }),
        motor({ key: 'motorFrequency', label: 'Motor frequency', type: Number, min: 0.05, max: 20, step: 0.05, when: n => n.motorMode === 'position' }),
        motor({ key: 'motorDamping', label: 'Motor damping', type: Number, min: 0, max: 2, step: 0.01, when: n => n.motorMode === 'position' }),
    ] },
    { title: 'Friction', when: is('hinge', 'slider', 'ball', 'coneTwist', 'wheel', 'sixDof'), props: rebuild([
        { key: 'friction', type: Number, min: 0, step: 0.1 },
    ]) },
    { title: 'Break', props: rebuild([
        { key: 'breakForce', label: 'Break force', type: Number, min: 0, step: 10, readout: whole },
        { key: 'breakTorque', label: 'Break torque', type: Number, min: 0, step: 10, readout: whole },
    ]) },
], { kind: 'physics', docs: 'studio/joints' });
