import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { Scene, CleoEngine, PhysicsSystem } from '../src/cleo';
import type { CharacterNode } from '../src/cleo';
import { TEST_PHYSICS } from './helpers/testPhysics';

// A Character the animation carried over an obstacle (CharacterNode `traverseHold`) comes back facing however the
// frames left it; where it is aimed may be well off that. Its turning eases back in over half a second instead of
// whipping it round at its full turn speed the moment the hold lets go.

const FRAME = 1 / 60;
const R = 0.28, HEIGHT = 1.765, MASS = 75;

let authoring = false;
const played: PhysicsSystem[] = [];
beforeEach(() => { authoring = CleoEngine.authoringMode; CleoEngine.authoringMode = false; });
afterEach(() => { CleoEngine.authoringMode = authoring; for (const p of played.splice(0)) p.dispose(); });

function play() {
    const ground = {
        type: 'collider', id: 'ground', name: 'Ground', position: [0, -0.5, 0], rotation: [0, 0, 0], scale: [1, 1, 1],
        collider: { mass: 0, friction: 0.3, shapes: [{ type: 'box', width: 40, height: 1, depth: 40, offset: [0, 0, 0], rotation: [0, 0, 0] }] },
        children: [],
    };
    const player = {
        type: 'collider', id: 'player:collider', name: 'Player Collider', position: [0, 0.01, 0], rotation: [0, 0, 0], scale: [1, 1, 1],
        collider: {
            mass: MASS, friction: 0, restitution: 0, linearDamping: 0, angularDamping: 0, linearConstraints: [1, 1, 1], angularConstraints: [0, 0, 0],
            groundProbeDistance: 0.12, simulationMode: 'always',
            shapes: [{ type: 'capsule', radius: R, height: HEIGHT, numSegments: 16, offset: [0, HEIGHT / 2, 0], rotation: [0, 0, 0] }],
        },
        children: [{
            type: 'character', id: 'player', name: 'Player', position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1],
            walkSpeed: 1, runSpeed: 2.5, acceleration: 8, turnSpeed: 540, turnInPlaceSpeed: 300, turnThreshold: 30,
            facingMode: 'aim', driveWithoutController: true,
        }],
    };
    const scene = new Scene();
    scene.parse({ scene: { id: 'root', name: 'root', type: 'node', position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1], children: [ground, player] } }, true);
    const physics = new PhysicsSystem({ gravity: [0, -9.81, 0], backend: TEST_PHYSICS } as any);
    physics.initialize();
    physics.scene = scene;
    played.push(physics);
    scene.start();
    const character = scene.findNode('Player') as CharacterNode;
    let t = 0;
    const yaw = () => { const f = character.worldForward; return Math.atan2(f[0], f[2]) * 180 / Math.PI; };
    const run = (seconds: number, each?: () => void) => {
        for (let k = 0; k < Math.round(seconds / FRAME); k++) {
            each?.();
            physics.update(FRAME);
            scene.update(FRAME, t * 1000, false);
            physics.endFrame(FRAME);
            t += FRAME;
        }
    };
    /** Running ahead (+Z), aimed straight ahead. */
    const drive = () => { const intent = character.drive(); intent.move = [0, 1]; intent.basisYaw = 0; intent.aimYaw = 0; };
    return { character, run, drive, yaw };
}

describe('a character the animation let go of', () => {
    it('turns back to where it is aimed over a moment, not at once', () => {
        const p = play();
        p.run(0.5, p.drive);
        expect(Math.abs(p.yaw())).toBeLessThan(2);
        // Carried over something, the frames leave it facing 70 degrees off its aim.
        p.character.traverseHold = true;
        p.run(0.2, () => { p.drive(); (p.character.parent as any).setWorldQuaternion([0, Math.sin(35 * Math.PI / 180), 0, Math.cos(35 * Math.PI / 180)]); });
        p.character.traverseHold = false;
        const yaws: number[] = [];
        p.run(0.8, () => { p.drive(); yaws.push(p.yaw()); });
        expect(yaws[0], TEST_PHYSICS).toBeGreaterThan(60);
        // No faster than about 200 degrees a second at first (540 at its full speed).
        expect(yaws[0] - yaws[6]).toBeLessThan(200 * 6 * FRAME);
        // And back on its aim within the moment.
        expect(Math.abs(yaws[yaws.length - 1]), TEST_PHYSICS).toBeLessThan(3);
    });
});
