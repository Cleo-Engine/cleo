import type { PhysicsBody } from "./physicsBody";

/**
 * What other systems hear about the physics world's bodies, without the physics depending on them: the audio's impact
 * sounds (audio/impacts.ts) learn of each body as it enters a world here. A leaf module, so neither side imports the
 * other.
 */
export const bodyHooks: {
    /** A body entered a world (PhysicsSystem._enterWorld). Called once per entry; must not throw into the physics. */
    entered: ((body: PhysicsBody) => void) | null;
} = { entered: null };
