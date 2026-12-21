/**
 * Footsteps, and the `Surfaces` script API: a step under a node plays the footstep sound of what it stands on (the
 * surface resolver in surfaces.ts: water, the collider stood on, the landscape's dominant surface, the project's
 * default), as loud as the walker's pace. A FootstepsNode does this on its character's clip markers; a script can call
 * `Surfaces.footstep(this)` from anything.
 */

import { vec3 } from 'gl-matrix';
import type { Node } from '../core/scene/nodes/node';
import type { PhysicsBody } from '../physics/physicsBody';
import { AudioManager } from './audioManager';
import {
    impactLevel, resolveSurfaceId, stepLevel, surfaceLibrary, type SoundChoice, type SurfaceData, type SurfaceSceneLike,
} from './surfaces';

/** How far above the foot the ground ray starts, metres: a foot a little sunk into a slope still finds it. */
const RAY_LIFT = 0.5;

export interface FootstepOptions {
    /** m/s the walker moves at; by default measured (its body's speed). */
    speed?: number;
    /** 0..1 on top of the pace's level. */
    volume?: number;
    /** Where the foot is (world); the node's position by default. */
    position?: ArrayLike<number>;
    /** 0..1: how loud a step at a standstill is, against a step at `fullSpeed`. 0.35 by default. */
    quiet?: number;
    /** m/s at which steps are at their full level. 5 by default. */
    fullSpeed?: number;
    /** Metres below the foot the ground is looked for. 1 by default. */
    rayLength?: number;
    /** The surface (an id) for ground that names none, before the project's default. */
    fallback?: string | null;
}

/** The scene parts the footsteps read: the resolver's, and the physics to find the ground with. */
type StepScene = SurfaceSceneLike & {
    readonly soundsEnabled?: boolean;
    readonly physics?: { raycast(from: vec3, to: vec3, options?: { ignore?: PhysicsBody | null }): { point: vec3; node: Node | null } | null } | null;
};

/** The walker a node belongs to: the first of it and its ancestors with a body (a character's is its collider's). */
function walkerBody(node: Node): { body: PhysicsBody | null; speedOf: Node | null } {
    for (let n: Node | null = node; n; n = n.parent) {
        const body = (n as unknown as { body?: PhysicsBody | null }).body;
        if (body) return { body, speedOf: n };
    }
    return { body: null, speedOf: null };
}

/** The surface a sound choice comes from: the first of `ids` that has `kind`. */
function choiceFrom(ids: readonly (string | null | undefined)[], kind: 'footsteps' | 'impacts'): { surface: SurfaceData; choice: SoundChoice } | null {
    for (const id of ids) {
        const surface = surfaceLibrary.get(id);
        const choice = surface?.[kind];
        if (surface && choice) return { surface, choice };
    }
    return null;
}

/**
 * Play one footstep under `node`: the ground found with a ray down from its position, its surface's footstep sound at
 * the point struck, as loud as the pace. Returns the surface stepped on (null when nothing makes a sound there, or the
 * scene has its sound off — Studio while authoring).
 */
export function playFootstep(node: Node, options: FootstepOptions = {}): SurfaceData | null {
    const scene = node.scene as unknown as StepScene | null;
    if (!scene || scene.soundsEnabled === false) return null;
    const p = options.position ?? node.worldPosition;
    const { body, speedOf } = walkerBody(node);
    const length = Math.max(0.05, options.rayLength ?? 1);
    const from = vec3.fromValues(p[0], p[1] + RAY_LIFT, p[2]);
    const to = vec3.fromValues(p[0], p[1] - length, p[2]);
    const hit = scene.physics?.raycast(from, to, { ignore: body }) ?? null;
    const at = hit ? hit.point : vec3.fromValues(p[0], p[1], p[2]);
    // A hit is what was stood on (null: the landscape); no hit is a point alone.
    const id = resolveSurfaceId(scene, at, hit ? (hit.node as never) : undefined);
    const found = choiceFrom([id === surfaceLibrary.defaultId ? null : id, options.fallback, surfaceLibrary.defaultId], 'footsteps');
    if (!found) return null;
    const speed = options.speed ?? (speedOf ? speedOf.currentSpeed : 0);
    const level = stepLevel(speed, options.quiet ?? 0.35, options.fullSpeed ?? 5) * Math.min(1, Math.max(0, options.volume ?? 1));
    const { choice } = found;
    AudioManager.Instance.playAt(choice.sampleId, at, {
        slice: choice.slice, volume: Math.min(1, level * Math.pow(10, choice.volume / 20)),
        pitchVariation: choice.pitchVariation, volumeVariation: choice.volumeVariation,
    });
    return found.surface;
}

/**
 * Play a surface's impact sound at a world point, as loud as a hit at `speed` m/s on it. For a script's own hits (a
 * sword on a shield, a bullet's ricochet); moving colliders sound their own (impacts.ts). Returns whether it played.
 */
export function playImpact(surface: string | SurfaceData | null, position: ArrayLike<number>, speed: number): boolean {
    const s = typeof surface === 'string' ? surfaceLibrary.get(surface) : surface;
    const found = s?.impacts ? { surface: s, choice: s.impacts } : choiceFrom([surfaceLibrary.defaultId], 'impacts');
    if (!found) return false;
    const level = impactLevel(speed, found.surface.impactMinSpeed, found.surface.impactFullSpeed);
    if (level <= 0) return false;
    const { choice } = found;
    return AudioManager.Instance.playAt(choice.sampleId, position, {
        slice: choice.slice, volume: Math.min(1, level * Math.pow(10, choice.volume / 20)),
        pitchVariation: choice.pitchVariation, volumeVariation: choice.volumeVariation,
    }) !== null;
}

/**
 * The project's surfaces, for scripts: what a point is made of, a footstep under a node, a hit on a surface.
 *
 *   const ground = Surfaces.at(this.worldPosition, { scene: this.scene })   // { id, name, footsteps, impacts, … }
 *   Surfaces.footstep(this, { speed: 3 })
 *   Surfaces.impact('metal', hit.point, 6)
 */
export const Surfaces = {
    /** A surface by id. */
    get(id: string | null | undefined): SurfaceData | null { return surfaceLibrary.get(id); },
    /** A surface by name, case ignored. */
    byName(name: string): SurfaceData | null { return surfaceLibrary.byName(name); },
    /** Every surface the application has. */
    get list(): SurfaceData[] { return surfaceLibrary.list; },
    /** The project's default surface. */
    get default(): SurfaceData | null { return surfaceLibrary.get(surfaceLibrary.defaultId); },
    /**
     * What a world point is made of. `hit`: the node a ray struck there (null for the landscape), which is what names
     * the surface; without it the landscape under the point answers. The project's default where nothing says.
     */
    at(point: ArrayLike<number>, from: { scene?: unknown; hit?: Node | null } = {}): SurfaceData | null {
        const scene = (from.scene ?? (from.hit ? from.hit.scene : null)) as SurfaceSceneLike | null;
        return surfaceLibrary.get(resolveSurfaceId(scene, point, from.hit as never));
    },
    /** Play a footstep under `node` (see FootstepOptions). Returns the surface stepped on. */
    footstep(node: Node, options?: FootstepOptions): SurfaceData | null { return playFootstep(node, options); },
    /** Play a surface's impact sound at a point, as loud as a hit at `speed` m/s. */
    impact(surface: string | SurfaceData | null, position: ArrayLike<number>, speed: number): boolean {
        return playImpact(surface, position, speed);
    },
};
