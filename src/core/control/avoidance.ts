// ---------------------------------------------------------------------------------------------------
// Steering a walking character clear of what is in its way: the wanted direction if it is clear, else the nearest
// clear one either side, so a post is passed on its open side and a wall met at a slant is walked along. Pure: the
// caller says how far each direction is clear (its rays, its people), so this runs inside a path prediction as well
// as on the frame, and is tested without physics.
// ---------------------------------------------------------------------------------------------------

/** How far the way in world direction (`dirX`, `dirZ`, unit) is clear, in world units; `Infinity` for all of it. */
export type ClearanceProbe = (dirX: number, dirZ: number) => number;

export interface SteerClearTuning {
    /** How far ahead a direction must be clear to be taken as it is. */
    reach: number;
    /** Degrees between the directions tried. */
    step: number;
    /** The most, in degrees, it turns off the wanted direction. Past it, it slows instead. */
    turnLimit: number;
    /** Below this much clear way the speed is down to nothing (the body's own reach: it stops short). */
    stopDistance: number;
}

export const STEER_CLEAR_DEFAULTS: SteerClearTuning = { reach: 1.2, step: 15, turnLimit: 75, stopDistance: 0.25 };

export interface SteerClearResult {
    x: number;
    z: number;
    /** The share of the speed to go at, 0..1: the wanted way's part of the way taken, less when none is clear. */
    scale: number;
    /** The side it turned to: +1 left, -1 right, 0 none. */
    side: -1 | 0 | 1;
}

/**
 * The direction to go instead of (`dirX`, `dirZ`). The wanted one when it is clear for `reach`; else the nearest clear
 * one either side, `step` degrees at a time up to `turnLimit`, trying the `prefer` side first at each angle (the side
 * it turned to last, so it does not dither in front of a post), at the part of its speed that still goes the wanted
 * way. When none is clear it takes the one clear furthest and slows by how short that is too.
 */
export function steerClear(
    dirX: number, dirZ: number, probe: ClearanceProbe, t: SteerClearTuning = STEER_CLEAR_DEFAULTS, prefer: -1 | 0 | 1 = 0,
): SteerClearResult {
    const ahead = probe(dirX, dirZ);
    if (!(ahead < t.reach)) return { x: dirX, z: dirZ, scale: 1, side: 0 };
    let best = { x: dirX, z: dirZ, clear: ahead, side: 0 as -1 | 0 | 1, angle: 0 };
    const step = Math.max(1, t.step), limit = Math.max(0, t.turnLimit);
    const first: -1 | 1 = prefer === -1 ? -1 : 1;
    for (let angle = step; angle <= limit + 1e-6; angle += step) {
        for (const side of [first, -first as -1 | 1]) {
            const a = side * angle * Math.PI / 180;
            // A positive angle turns LEFT: from +Z toward +X, the engine's yaw sense (+X is a character's left).
            const c = Math.cos(a), s = Math.sin(a);
            const x = dirX * c + dirZ * s, z = -dirX * s + dirZ * c;
            const clear = probe(x, z);
            // Turned away, it keeps only the part of its speed that still goes the wanted way: along a wall met head on
            // it drifts, past a post it hardly slows.
            if (!(clear < t.reach)) return { x, z, scale: Math.cos(angle * Math.PI / 180), side };
            if (clear > best.clear) best = { x, z, clear, side, angle };
        }
    }
    const span = Math.max(1e-6, t.reach - t.stopDistance);
    const scale = Math.max(0, Math.min(1, (best.clear - t.stopDistance) / span)) * Math.cos(best.angle * Math.PI / 180);
    return { x: best.x, z: best.z, scale, side: best.side };
}

/**
 * Whether what a ray at the hips met is a wall, or the riser of a step on stairs it can walk up: a ray `rise` lower
 * down (above a step) meets a stair's lower riser much nearer (`lowDistance`), so the two lie on a line no steeper
 * than `slopeLimit` degrees; a wall stands as near at both heights. Nothing met lower down (`null`): something at the
 * hips over open ground, a wall to the body all the same.
 */
export function isWallAhead(rise: number, hipDistance: number, lowDistance: number | null, slopeLimit: number): boolean {
    if (lowDistance === null) return true;
    const run = hipDistance - lowDistance;
    if (run <= 1e-6) return true;
    return Math.atan2(rise, run) * 180 / Math.PI > slopeLimit;
}

/**
 * How far along (`dirX`, `dirZ`) from (`x`, `z`) a body of `radius` gets before it touches a circle (a person standing
 * there, `r` round): `Infinity` when it passes clear.
 */
export function clearOfCircle(x: number, z: number, dirX: number, dirZ: number, radius: number, cx: number, cz: number, r: number): number {
    const ox = cx - x, oz = cz - z;
    const along = ox * dirX + oz * dirZ;
    const reach = radius + r;
    const across2 = ox * ox + oz * oz - along * along;
    if (across2 >= reach * reach) return Infinity;
    const hit = along - Math.sqrt(reach * reach - across2);
    // Already touching it: only the way away from it is clear.
    if (hit < 0) return along > 0 ? 0 : Infinity;
    return hit;
}

/**
 * The clear way a character going at `speed` wants ahead: `reach`, or as far as it goes in `lookAhead` seconds when that
 * is further, so the faster it goes the sooner it starts round what is in the way.
 */
export function avoidanceReach(speed: number, reach: number, lookAhead: number): number {
    return Math.max(0.1, reach, Math.max(0, speed) * Math.max(0, lookAhead));
}

/** A person to steer round: where they stand (world XZ), how wide, and how they move (units a second). */
export interface MovingCircle { x: number; z: number; r: number; vx: number; vz: number }

/**
 * How far along (`dirX`, `dirZ`) from (`x`, `z`) a body of `radius` going at `speed` gets before it touches a person who
 * keeps walking as they are (`p`), the body being there `t` seconds from now (a path's point: the person has walked on
 * by then): `Infinity` when the two pass clear. A person crossing ahead is met where they will be when the body gets
 * there, and one already in the way, walking out of it, blocks only until they are clear. Standing (`speed` near 0),
 * the way is as clear as it is to them now.
 */
export function clearOfMovingCircle(
    x: number, z: number, dirX: number, dirZ: number, speed: number, radius: number, p: Readonly<MovingCircle>, t = 0,
): number {
    const ox = p.x + p.vx * Math.max(0, t) - x, oz = p.z + p.vz * Math.max(0, t) - z;
    if (speed < 0.1) return clearOfCircle(0, 0, dirX, dirZ, radius, ox, oz, p.r);
    // Relative to the body: the person at (ox, oz), closing at w.
    const wx = p.vx - dirX * speed, wz = p.vz - dirZ * speed;
    const reach = radius + p.r;
    const a = wx * wx + wz * wz, b = 2 * (ox * wx + oz * wz), c = ox * ox + oz * oz - reach * reach;
    if (c < 0) {
        // Touching now: clear only if the gap is opening.
        return b >= 0 ? Infinity : 0;
    }
    if (a < 1e-9) return Infinity;
    const disc = b * b - 4 * a * c;
    if (disc < 0) return Infinity;
    const first = (-b - Math.sqrt(disc)) / (2 * a);
    // Their paths meet only behind it: clear.
    return first < 0 ? Infinity : speed * first;
}
