import { stepLocomotion, type LocomotionSense, type LocomotionState, type LocomotionTuning } from '../../core/control/locomotion';
import type { ControlIntent } from '../../core/control/intent';

// ---------------------------------------------------------------------------
// The path a character means to take: where it will be, and which way it will face, a few moments from now.
// What a motion-matching search compares the database's paths against.
//
// A character driven by the locomotion step (the Character node) runs that same pure step forward on a copy of
// its state, with its intent as it is now: the path predicted is the path the body will then actually take,
// turns, ramps and turn friction included. Anything else (a body pushed by a script, an agent on a path) has its
// measured motion carried on: its speed and its rate of turn held. Positions come back in the character's own
// frame: x across (its left), z ahead, as the database measures them. Pure.
// ---------------------------------------------------------------------------

/** Where the character will be (`positions`, `[x, z]` per time) and which way it will face (`directions`, unit `[x, z]`). */
export interface PredictedPath {
    positions: number[];
    directions: number[];
    /** Where the character was (x, z per second back of the database's path history, furthest first), when known. */
    history?: number[];
}

const DEG = Math.PI / 180;

// A world-plane vector into the frame of a character facing `yaw` (radians): x across, z ahead.
function toLocal(x: number, z: number, yaw: number): [number, number] {
    const c = Math.cos(yaw), s = Math.sin(yaw);
    return [x * c - z * s, x * s + z * c];
}

/**
 * What the walk would be steered to at a point of the path: (`x`, `z`) the world offset from where it starts, `t` the
 * seconds from now it gets there (what moves, people, is met where it will be then), `intent` as held. Returns the
 * intent to walk on from there (see CharacterNode's obstacle avoidance).
 */
export type PathSteer = (x: number, z: number, intent: Readonly<ControlIntent>, t: number) => Readonly<ControlIntent>;

/** Seconds of path between two steerings in a prediction: a steer probes the world, so not every tick. */
export const PATH_STEER_EVERY = 0.2;

/**
 * The locomotion step run forward from now, `times` seconds ahead (in order), at `step` seconds a tick. The intent
 * is taken as held; requests (a jump) are left out, since a path is about where the feet go. `steer`, when given, is
 * asked every {@link PATH_STEER_EVERY} seconds of path which way the walk goes from there, so the path bends round
 * what the character would avoid.
 */
export function predictLocomotionPath(
    intent: Readonly<ControlIntent>, sense: Readonly<LocomotionSense>, tuning: Readonly<LocomotionTuning>,
    state: Readonly<LocomotionState>, times: readonly number[], step = 1 / 60, steer?: PathSteer,
): PredictedPath {
    const base: ControlIntent = { ...intent, requests: Object.fromEntries(Object.keys(intent.requests).map(k => [k, 0])) as ControlIntent['requests'] };
    let held: Readonly<ControlIntent> = base;
    let sinceSteer = Infinity;
    const startYaw = sense.bodyYaw * DEG;
    let yaw = sense.bodyYaw;
    let vx = sense.velocity[0], vz = sense.velocity[2];
    let x = 0, z = 0, t = 0;
    let st: LocomotionState = { ...state };
    const positions: number[] = [];
    const directions: number[] = [];
    const record = () => {
        const [lx, lz] = toLocal(x, z, startYaw);
        positions.push(lx, lz);
        const [dx, dz] = toLocal(Math.sin(yaw * DEG), Math.cos(yaw * DEG), startYaw);
        directions.push(dx, dz);
    };
    let next = 0;
    while (next < times.length && times[next] <= 0) { record(); next++; }
    const end = times.length ? times[times.length - 1] : 0;
    while (next < times.length && t < end + 1e-9) {
        if (steer && sinceSteer >= PATH_STEER_EVERY - 1e-9) { held = steer(x, z, base, t); sinceSteer = 0; }
        sinceSteer += step;
        const out = stepLocomotion(held, { ...sense, dt: step, bodyYaw: yaw, velocity: [vx, 0, vz], grounded: true }, tuning, st);
        st = out.next;
        vx = out.velocity[0]; vz = out.velocity[2];
        if (out.yaw !== null) yaw = out.yaw;
        x += vx * step; z += vz * step; t += step;
        while (next < times.length && times[next] <= t + 1e-9) { record(); next++; }
    }
    return { positions, directions };
}

/**
 * The path of a character keeping its measured motion: planar `velocity` (world `[x, z]`, units a second) and turn
 * rate (degrees a second, positive turning toward +X as the engine's yaw does), from facing `yawDeg`.
 */
export function extrapolatePath(velocity: readonly [number, number], turnRateDeg: number, yawDeg: number, times: readonly number[]): PredictedPath {
    const startYaw = yawDeg * DEG, w = turnRateDeg * DEG;
    // The velocity turns with the body: a circle at constant speed, the straight line when not turning.
    const [lvx, lvz] = toLocal(velocity[0], velocity[1], startYaw);
    const positions: number[] = [];
    const directions: number[] = [];
    for (const t of times) {
        const a = w * t;
        let x: number, z: number;
        if (Math.abs(w) < 1e-6) { x = lvx * t; z = lvz * t; }
        else {
            // ∫ R(w s) v ds, with R turning +z toward +x (the engine's yaw).
            const sa = Math.sin(a) / w, ca = (1 - Math.cos(a)) / w;
            x = lvx * sa + lvz * ca;
            z = -lvx * ca + lvz * sa;
        }
        positions.push(x, z);
        directions.push(Math.sin(a), Math.cos(a));
    }
    return { positions, directions };
}
