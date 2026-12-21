import type { vec3 } from 'gl-matrix';
import type { PhysicsRaycastHit, PhysicsRaycastOptions } from './physicsSystem';
import type { OverlapHit, OverlapOptions } from './overlap';
import type { PhysicsBody } from './physicsBody';

/** The two points where the frame loop hands control to the active physics world. */
export interface PhysicsStepper {
    update(delta: number, scale: number): void;
    endFrame(delta: number, nextScale: number): void;
}

/** Audio occlusion and weapon tests only need the nearest hit. */
export interface RaycastQuery {
    raycast(from: vec3, to: vec3, options?: PhysicsRaycastOptions): PhysicsRaycastHit | null;
}

/** A carried prop tests the path swept by its inner sphere. */
export interface SphereSweepQuery {
    sweepSphere(from: ArrayLike<number>, to: ArrayLike<number>, radius: number,
        options?: OverlapOptions<PhysicsBody>): OverlapHit<PhysicsBody>[];
}
