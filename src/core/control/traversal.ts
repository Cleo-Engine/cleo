/**
 * What is in front of a character to go over, measured: an obstacle's near face, how high its top stands over the
 * character's floor, how deep the top is, whether there is room on it, and where the ground beyond is. Sorted into what
 * a character does with it, a hop over something low, a vault over a wall, a mantle up onto a ledge, and turned into
 * the target a motion-matched 'traverse' state picks its capture by and warps to (`Animator.setMotionTarget`).
 *
 * Everything is a cast through the physics world from where the character stands, the way it is driven (else the way
 * it faces), so it finds static walls, boxes and ledges as they are placed; nothing needs marking as traversable.
 */
import type { vec3 } from 'gl-matrix';
import type { PhysicsRaycastHit, PhysicsRaycastOptions } from '../../physics/physicsSystem';
import type { PhysicsBody } from '../../physics/physicsBody';
import type { MotionTarget } from '../../animation/animator';

/** What a character does with an obstacle in front of it. */
export type TraversalKind = 'hop' | 'vault' | 'mantle';

/** An obstacle found, and what to do with it. */
export interface TraversalFound {
    kind: TraversalKind;
    /** The target for the animator: distance, height, the way over, depth, landing and how far on (world units, degrees). */
    target: MotionTarget;
    /** World units to the obstacle's face: further than `reach`, it is coming but not yet in reach. */
    distance: number;
    inReach: boolean;
}

/** How far it looks, and what it goes over how. World units (metres), degrees. */
export interface TraversalOptions {
    /** How far ahead it looks for a face, standing. Default 1.4. */
    reach?: number;
    /** Seconds ahead, at the speed it goes, it looks further. Default 0.5. */
    lead?: number;
    /** The lowest top worth going over: lower, it steps over. Default 0.3. */
    lowest?: number;
    /** Tops lower than this are hopped. Default 0.65. */
    hopBelow?: number;
    /** The highest wall it vaults. Default 1.3. */
    vaultHeight?: number;
    /** The highest ledge it mantles onto. Default 1.6. */
    mantleHeight?: number;
    /** Tops at least this deep are stood on (mantled onto); thinner ones are gone over. Default 0.6. */
    standDepth?: number;
    /** How far the ground beyond may be lower for a vault or hop to drop to it. Default 1.5. */
    dropLimit?: number;
    /** Between the hips and the face as the hands meet the top. Default 0.4. */
    contactOffset?: number;
    /** How far onto a ledge it mantles before standing. Default 0.6. */
    climbOn?: number;
    /** Short of a top's far edge it stops on. Default 0.25. */
    edgeMargin?: number;
    /** Degrees off square to the face it still goes over. Default 55. */
    maxSlant?: number;
}

const DEFAULTS: Required<TraversalOptions> = {
    reach: 1.4, lead: 0.5, lowest: 0.3, hopBelow: 0.65, vaultHeight: 1.3, mantleHeight: 1.6, standDepth: 0.6,
    dropLimit: 1.5, contactOffset: 0.4, climbOn: 0.6, edgeMargin: 0.25, maxSlant: 55,
};

/** The physics a search casts through. */
export interface TraversalWorld {
    raycast(from: vec3 | number[], to: vec3 | number[], options?: PhysicsRaycastOptions): PhysicsRaycastHit | null;
}

/** Where the character is and which way it goes (world, unit, flat), its body to leave out, and its speed. */
export interface TraversalFrom {
    position: ArrayLike<number>;
    direction: [number, number];
    body: PhysicsBody | null;
    speed: number;
}

/**
 * The obstacle ahead and what to do with it, or null: nothing within `reach` (plus `lead` seconds at its speed, plus
 * `further`), too oblique, too high, a stair or slope to walk up, or no room on top.
 */
export function findTraversal(world: TraversalWorld, from: TraversalFrom, options: TraversalOptions = {}, further = 0): TraversalFound | null {
    const o = { ...DEFAULTS, ...options };
    const p = from.position, [dx, dz] = from.direction, ignore = from.body;
    const reach = o.reach + Math.max(0, from.speed) * o.lead;
    const look = reach + Math.max(0, further);
    const cast = (a: number[], b: number[]) => world.raycast(a, b, { ignore, groundOnly: true } as PhysicsRaycastOptions);
    const ground = cast([p[0], p[1] + 1, p[2]], [p[0], p[1] - 1, p[2]]);
    const feet = ground ? ground.point[1] : p[1];

    // The face: the nearest of rays at the shins, the waist and the chest.
    let face: { d: number; x: number; z: number; nx: number; nz: number } | null = null;
    for (const h of [o.lowest, 0.8, 1.3]) {
        const hit = cast([p[0], feet + h, p[2]], [p[0] + dx * look, feet + h, p[2] + dz * look]);
        if (!hit || hit.normal[1] > 0.5) continue;
        if (!face || hit.distance < face.d) face = { d: hit.distance, x: hit.point[0], z: hit.point[2], nx: hit.normal[0], nz: hit.normal[2] };
    }
    if (!face) return null;
    // Gone over the way it goes: how far that is off square (degrees, + with the face-on way to the left).
    const nl = Math.hypot(face.nx, face.nz) || 1;
    const ix = -face.nx / nl, iz = -face.nz / nl;
    const slant = Math.atan2(ix * dz - iz * dx, dx * ix + dz * iz) * 180 / Math.PI;
    if (Math.abs(slant) > o.maxSlant) return null;
    const square = Math.max(0.5, Math.cos(slant * Math.PI / 180));

    const lowest = feet - o.dropLimit - 0.5;
    const down = (ahead: number, top: number) =>
        cast([face!.x + dx * ahead, top, face!.z + dz * ahead], [face!.x + dx * ahead, lowest, face!.z + dz * ahead]);
    // The floor just short of the face already rising: stairs or a slope, walked up.
    const before = down(-0.15, feet + 0.6);
    if (before && before.point[1] - feet > 0.1) return null;
    const topHit = down(0.15, feet + o.mantleHeight + 0.6);
    if (!topHit) return null;
    const top = topHit.point[1], height = top - feet;
    if (height < o.lowest || height > Math.max(o.vaultHeight, o.mantleHeight)) return null;
    // How deep the top is: along it until the ground is no longer at its height (2 m and more: a ledge).
    let depth = 2;
    for (let ahead = 0.3; ahead <= 2 + 1e-6; ahead += 0.15) {
        const h = down(ahead, top + 0.5);
        if (!h || Math.abs(h.point[1] - top) > 0.15) { depth = ahead - 0.15; break; }
    }
    const beyond = depth < 2 ? down(depth + 0.4, top + 0.5) : null;
    const land = beyond ? beyond.point[1] - feet : -Infinity;
    const room = (ahead: number) => !world.raycast(
        [face!.x + dx * ahead, top + 0.1, face!.z + dz * ahead], [face!.x + dx * ahead, top + 1.8, face!.z + dz * ahead], { ignore } as PhysicsRaycastOptions);

    let kind: TraversalKind | null = null;
    let after: number | undefined;
    const overDrop = land >= -o.dropLimit && land <= 0.4;
    if (depth >= o.standDepth && height <= o.mantleHeight && room(Math.min(0.6, depth - 0.1))) {
        kind = 'mantle';
        after = o.contactOffset / square + Math.min(o.climbOn, Math.max(0.2, depth - o.edgeMargin));
    } else if (depth < o.standDepth && overDrop && height < o.hopBelow) {
        kind = 'hop';
    } else if (depth < o.standDepth && overDrop && height <= o.vaultHeight) {
        kind = 'vault';
    } else if (depth >= o.standDepth / 2 && height <= o.mantleHeight && room(depth / 2)) {
        // A wall over a bigger drop, wide enough to stand on: up onto it, short of the far edge.
        kind = 'mantle';
        after = o.contactOffset / square + Math.max(0.1, depth - o.edgeMargin);
    }
    if (!kind) return null;
    const target: MotionTarget = {
        distance: Math.max(0.15, face.d - o.contactOffset / square), height,
        yaw: Math.atan2(dx, dz) * 180 / Math.PI, slant, depth,
        ...(kind !== 'mantle' ? { land: Math.max(-o.dropLimit, Math.min(0, land)) } : {}),
        ...(after !== undefined ? { after } : {}),
    };
    return { kind, target, distance: face.d, inReach: face.d <= reach };
}
