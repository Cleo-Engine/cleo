import type { JointHandle, JointMotor } from '../types';
import type { JointState } from './jointState';
import { JOINT_BROKEN } from './jointState';

// General joints in the physics worker's copy of a world (pal/replication.ts), the same on every backend. A joint
// itself is copied as what it was built from (with the bodies, by each backend's mirror); what changes on it after —
// a motor, a held offset (steering), on or off, broken — goes along with each step as a row, only for the joints it
// changed on (JointState.version). Each step's loads and broken flags come back for the joints that are measured
// (JointRecordV2.report), and the main thread's world answers readJoint from them until it steps itself.

/** What a backend world offers for its general joints to be copied. */
export interface CopiedJoints {
    /** The general joints and their runtime state. */
    jointStates(): IterableIterator<[number, JointState]>;
    /** A joint's loads and flags as a step elsewhere left them (the worker's): what readJoint answers until it steps. */
    landJoint(j: JointHandle, flags: number, force: number, torque: number): void;
    setJointEnabled(j: JointHandle, enabled: boolean): void;
    setJointMotor(j: JointHandle, axis: number, motor: JointMotor): void;
    setJointOffset(j: JointHandle, axis: number, value: number): void;
}

/** [id, enabled, broken, offset ×6 (NaN: none), motor ×6 of [mode, target, maxForce, frequency, damping, mass]]. */
const MOTOR = 6;
export const JOINT_INPUT_ROW = 3 + 6 + 6 * MOTOR;
/** [id, flags, force, torque]. */
export const JOINT_REPORT_ROW = 4;

const MODE_OFF = 0, MODE_VELOCITY = 1, MODE_POSITION = 2;

function writeMotor(m: JointMotor, out: number[]): void {
    if (m.mode === 'off') { out.push(MODE_OFF, 0, 0, 0, 0, 0); return; }
    if (m.mode === 'velocity') { out.push(MODE_VELOCITY, m.target, m.maxForce, 0, 0, 0); return; }
    out.push(MODE_POSITION, m.target, m.maxForce, m.frequency, m.damping, m.mass ?? 0);
}

function readMotor(row: ArrayLike<number>, at: number): JointMotor {
    const mode = row[at];
    if (mode === MODE_VELOCITY) return { mode: 'velocity', target: row[at + 1], maxForce: row[at + 2] };
    if (mode === MODE_POSITION) {
        const m: JointMotor = { mode: 'position', target: row[at + 1], maxForce: row[at + 2], frequency: row[at + 3], damping: row[at + 4] };
        if (row[at + 5] > 0) m.mass = row[at + 5];
        return m;
    }
    return { mode: 'off' };
}

/** The main thread's end. */
export class JointMirror {
    /** Each joint's version last sent (0: as built). */
    private readonly _sent = new Map<number, number>();

    constructor(private readonly _world: CopiedJoints) {}

    /** After the joints' own adds: the rows of the joints changed since they were last sent. Undefined with none. */
    public diff(): Float64Array | undefined {
        let rows: number[] | null = null;
        const live = new Set<number>();
        for (const [id, s] of this._world.jointStates()) {
            live.add(id);
            const sent = this._sent.get(id) ?? 0;
            if (s.version === sent) continue;
            this._sent.set(id, s.version);
            rows ??= [];
            rows.push(id, s.enabled ? 1 : 0, s.broken ? 1 : 0);
            for (let i = 0; i < 6; i++) rows.push(s.offsets[i] ?? NaN);
            for (let i = 0; i < 6; i++) writeMotor(s.motors[i], rows);
        }
        for (const id of [...this._sent.keys()]) if (!live.has(id)) this._sent.delete(id);
        return rows ? Float64Array.from(rows) : undefined;
    }

    /** A step's report rows (JointReplica.report) into the world's joints. */
    public apply(rows: Float64Array | undefined): void {
        if (!rows) return;
        for (let o = 0; o < rows.length; o += JOINT_REPORT_ROW) {
            this._world.landJoint(rows[o] as JointHandle, rows[o + 1], rows[o + 2], rows[o + 3]);
        }
    }

    public clear(): void { this._sent.clear(); }
}

/** What a world offers its copy's joints beyond CopiedJoints: breaking one as the original did. */
export interface ReplicaJoints extends CopiedJoints {
    breakJoint(j: JointHandle): void;
}

/** The worker's end. `joints`: the copy's joints, the main thread's id → the copy's own handle. */
export class JointReplica {
    private readonly _report: number[] = [];

    constructor(private readonly _world: ReplicaJoints, private readonly _joints: () => Iterable<[number, JointHandle]>, private readonly _jointOf: (id: number) => JointHandle | undefined) {}

    /** After the joints are added. */
    public receive(rows: Float64Array | undefined): void {
        if (!rows) return;
        const w = this._world;
        for (let o = 0; o < rows.length; o += JOINT_INPUT_ROW) {
            const j = this._jointOf(rows[o]);
            if (j === undefined) continue;
            w.setJointEnabled(j, rows[o + 1] !== 0);
            if (rows[o + 2] !== 0) w.breakJoint(j);
            for (let i = 0; i < 6; i++) {
                const offset = rows[o + 3 + i];
                if (offset === offset) w.setJointOffset(j, i, offset);
                w.setJointMotor(j, i, readMotor(rows, o + 9 + i * MOTOR));
            }
        }
    }

    /** The measured joints' loads and flags after a step: [id, flags, force, torque] per joint. Undefined with none. */
    public report(): Float64Array | undefined {
        const out = this._report;
        out.length = 0;
        const states = new Map<number, JointState>();
        for (const [id, s] of this._world.jointStates()) states.set(id, s);
        for (const [mainId, j] of this._joints()) {
            const s = states.get(j);
            if (!s || !s.record.report) continue;
            out.push(mainId, s.flags, s.force, s.torque);
        }
        return out.length ? Float64Array.from(out) : undefined;
    }
}

/** Whether a flags word (JS_FLAGS) says broken. */
export function isBrokenFlags(flags: number): boolean { return (flags & JOINT_BROKEN) !== 0; }
