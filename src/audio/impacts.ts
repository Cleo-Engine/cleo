/**
 * Impact sounds: a moving collider that strikes something plays the surface's impact sound, as loud as the hit was
 * hard. Worked out from what the physics already reports — the first contact of two bodies, and how fast each was
 * moving just before (the motion record the physics keeps per body, sampled after the previous step) — so no physics
 * backend changes, and every backend sounds the same.
 *
 * Which surface: the faster body's own (a crate dropped on the floor knocks like wood), else what it hit (a ball
 * thrown at a metal door clangs), else the project's default. Quiet ones are skipped (under the surface's minimum
 * speed), and a body sounds at most once per {@link IMPACT_COOLDOWN} with at most {@link IMPACTS_PER_FRAME} a frame
 * in all: a crate settling or a pile collapsing does not machine-gun.
 *
 * Only dynamic colliders listen (a collider's `impactSounds`, on by default), and only once some surface has an impact
 * sound: a project with none pays nothing.
 */

import { vec3 } from 'gl-matrix';
import type { PhysicsBody } from '../physics/physicsBody';
import { bodyHooks } from '../physics/bodyHooks';
import { AudioManager } from './audioManager';
import { audioNow } from './sound';
import { impactLevel, resolveSurfaceId, surfaceLibrary, type SurfaceData, type SurfaceSceneLike } from './surfaces';

/** Seconds a body stays quiet after it sounded. */
export const IMPACT_COOLDOWN = 0.08;
/** The most impact sounds in one frame. */
export const IMPACTS_PER_FRAME = 6;
/** Seconds that count as one frame for {@link IMPACTS_PER_FRAME}. */
const FRAME_WINDOW = 1 / 60;

/**
 * The caps, pure: a body (only the moving ones are tracked: a floor struck by two crates at once sounds twice) is quiet
 * for {@link IMPACT_COOLDOWN} after it sounded, and a frame holds at most {@link IMPACTS_PER_FRAME}.
 */
export class ImpactGate {
    private readonly _last = new WeakMap<object, number>();
    private _windowStart = -Infinity;
    private _count = 0;

    constructor(public cooldown = IMPACT_COOLDOWN, public perFrame = IMPACTS_PER_FRAME) {}

    /** Whether a hit between `moving` (the bodies that move; static ones are left out) may sound at `now`; records it. */
    public allow(moving: readonly object[], now: number): boolean {
        for (const b of moving) {
            const last = this._last.get(b);
            if (last !== undefined && now - last < this.cooldown) return false;
        }
        if (now - this._windowStart >= FRAME_WINDOW) { this._windowStart = now; this._count = 0; }
        if (this._count >= this.perFrame) return false;
        this._count++;
        for (const b of moving) this._last.set(b, now);
        return true;
    }
}

/** A collider as the impacts read it (structural, so this module imports no node classes). */
interface ImpactNode {
    readonly nodeType?: string;
    readonly parent: ImpactNode | null;
    readonly surface?: string | null;
    readonly impactSounds?: boolean;
    readonly rawVelocity: vec3;
    readonly worldPosition: vec3;
    readonly scene: (SurfaceSceneLike & { soundsEnabled?: boolean }) | null;
    surfaceAt?(p: ArrayLike<number>): string | null;
}

const gate = new ImpactGate();
const listening = new WeakSet<PhysicsBody>();

/** The surface a body's node is made of: its nearest collider's, or a landscape's where it was struck; null if none says. */
function ownSurface(node: ImpactNode | null, scene: SurfaceSceneLike | null, at: ArrayLike<number>): SurfaceData | null {
    if (!node) {
        // A body with no node: the landscape's ground (or nothing).
        if (!scene) return null;
        for (const l of scene.landscapes) { const id = l.surfaceAt(at); if (id) return surfaceLibrary.get(id); }
        return null;
    }
    if (typeof node.surfaceAt === 'function') return surfaceLibrary.get(node.surfaceAt(at));
    for (let n: ImpactNode | null = node; n; n = n.parent) {
        if (n.nodeType === 'collider' && n.surface) return surfaceLibrary.get(n.surface);
    }
    return null;
}

/** Two bodies just touched: sound it, if it was hard enough and the caps allow. */
export function soundImpact(a: PhysicsBody, b: PhysicsBody, now = audioNow()): boolean {
    const nodeA = a.owner as unknown as ImpactNode | null;
    const nodeB = b.owner as unknown as ImpactNode | null;
    const scene = nodeA?.scene ?? nodeB?.scene ?? null;
    // Studio's authoring scene steps physics for its previews, silently.
    if (!scene || scene.soundsEnabled === false) return false;
    const va = a.mass > 0 && nodeA ? nodeA.rawVelocity : vec3.create();
    const vb = b.mass > 0 && nodeB ? nodeB.rawVelocity : vec3.create();
    const speed = vec3.distance(va, vb);
    const aFaster = vec3.length(va) >= vec3.length(vb);
    const faster = aFaster ? nodeA : nodeB, struck = aFaster ? nodeB : nodeA;
    const at = (faster ?? struck)?.worldPosition;
    if (!at) return false;

    const fallback = surfaceLibrary.get(resolveSurfaceId(null, at, null));
    let surface: SurfaceData | null = null;
    for (const s of [ownSurface(faster, scene, at), ownSurface(struck, scene, at), fallback]) {
        if (s?.impacts) { surface = s; break; }
    }
    if (!surface?.impacts) return false;
    const level = impactLevel(speed, surface.impactMinSpeed, surface.impactFullSpeed);
    if (level <= 0) return false;
    const moving: object[] = [];
    if (a.mass > 0) moving.push(a);
    if (b.mass > 0) moving.push(b);
    if (!gate.allow(moving, now)) return false;
    const choice = surface.impacts;
    AudioManager.Instance.playAt(choice.sampleId, at, {
        slice: choice.slice, volume: Math.min(1, level * Math.pow(10, choice.volume / 20)),
        pitchVariation: choice.pitchVariation, volumeVariation: choice.volumeVariation,
    });
    return true;
}

/** A body entered a world: a moving collider that may make an impact sound starts listening for its contacts. */
function onBodyEntered(body: PhysicsBody): void {
    if (listening.has(body) || !(body.mass > 0) || !surfaceLibrary.anyImpacts) return;
    const node = body.owner as unknown as ImpactNode | null;
    if (!node || node.nodeType !== 'collider' || node.impactSounds === false) return;
    listening.add(body);
    // Read when it strikes: the switch may have been turned off since.
    body.onCollide(other => { if (node.impactSounds !== false) soundImpact(body, other); });
}

bodyHooks.entered = onBodyEntered;
