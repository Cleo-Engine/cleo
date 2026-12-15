import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { Scene, CleoEngine, PhysicsSystem } from '../src/cleo';
import type { CharacterNode } from '../src/cleo';
import { TEST_PHYSICS } from './helpers/testPhysics';

// A Character with a jump wind-up (`jumpWindup`) waits that long between Jump and leaving the ground, jumping
// (`isJumping`) and going on its way meanwhile, so its animation crouches and pushes off first. An animation playing a
// captured wind-up may cut it shorter (`takeOffIn`), never longer. And coming down at a run it lands on the ground,
// not hanging over it by its ground probe's reach.

const FRAME = 1 / 60;
const R = 0.28, HEIGHT = 1.765, MASS = 75;

let authoring = false;
const played: PhysicsSystem[] = [];
beforeEach(() => { authoring = CleoEngine.authoringMode; CleoEngine.authoringMode = false; });
afterEach(() => { CleoEngine.authoringMode = authoring; for (const p of played.splice(0)) p.dispose(); });

function play(windup: number) {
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
            walkSpeed: 1, runSpeed: 3, jumpSpeed: 2.5, jumpWindup: windup, acceleration: 8, facingMode: 'aim', driveWithoutController: true,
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
    const rows: { t: number; y: number; vy: number; speed: number; jumping: boolean; left: number }[] = [];
    const run = (seconds: number, each?: () => void) => {
        for (let k = 0; k < Math.round(seconds / FRAME); k++) {
            each?.();
            physics.update(FRAME);
            scene.update(FRAME, t * 1000, false);
            physics.endFrame(FRAME);
            t += FRAME;
            const v = character.velocity;
            rows.push({ t, y: character.worldPosition[1], vy: v[1], speed: Math.hypot(v[0], v[2]), jumping: character.isJumping, left: character.takeOffIn });
        }
    };
    /** Running ahead (+Z), aimed straight ahead; `jump`: asked to jump this frame. */
    const drive = (jump = false) => {
        const intent = character.drive(); intent.move = [0, 1]; intent.basisYaw = 0; intent.aimYaw = 0; intent.sprint = true;
        if (jump) intent.requests.jump = 0.15;
    };
    return { character, run, drive, rows };
}

/** The frame (index into rows from `from`) it starts going up. */
const leaves = (rows: { vy: number }[], from: number) => rows.findIndex((r, k) => k >= from && r.vy > 1);

describe('a jump wound up for', () => {
    it('leaves the ground at once with no wind-up', () => {
        const p = play(0);
        p.run(1, () => p.drive());
        const from = p.rows.length;
        p.run(0.05, () => p.drive(true));
        p.run(1, () => p.drive());
        expect(leaves(p.rows, from) - from).toBeLessThanOrEqual(1);
    });

    it('waits its wind-up, jumping and running on meanwhile, then leaves at its jump speed', () => {
        const p = play(0.25);
        p.run(1, () => p.drive());
        const from = p.rows.length;
        p.run(1 / 60, () => p.drive(true));
        p.run(1.2, () => p.drive());
        const off = leaves(p.rows, from);
        expect((off - from) * FRAME, TEST_PHYSICS).toBeGreaterThan(0.22);
        expect((off - from) * FRAME, TEST_PHYSICS).toBeLessThan(0.3);
        const winding = p.rows.slice(from, off);
        expect(winding.every(r => r.jumping)).toBe(true);
        expect(Math.max(...winding.map(r => Math.abs(r.y)))).toBeLessThan(0.05);
        expect(Math.min(...winding.map(r => r.speed))).toBeGreaterThan(2.5);
        expect(p.rows[off].vy, TEST_PHYSICS).toBeGreaterThan(2);
        expect(p.rows[off].vy).toBeLessThanOrEqual(2.5 + 1e-6);
        // Up about v^2 / 2g, and down again.
        const top = Math.max(...p.rows.slice(off).map(r => r.y));
        expect(top, TEST_PHYSICS).toBeGreaterThan(0.25);
        expect(top, TEST_PHYSICS).toBeLessThan(0.4);
        expect(p.rows[p.rows.length - 1].jumping).toBe(false);
    });

    it('leaves sooner when its animation cuts the wind-up shorter, and never later', () => {
        const p = play(0.3);
        p.run(1, () => p.drive());
        const from = p.rows.length;
        p.run(1 / 60, () => p.drive(true));
        expect(p.character.takeOffIn).toBeGreaterThan(0.25);
        p.character.takeOffIn = 0.1;
        p.character.takeOffIn = 0.5;
        expect(p.character.takeOffIn).toBeCloseTo(0.1, 5);
        p.run(1, () => p.drive());
        const off = leaves(p.rows, from);
        expect((off - from) * FRAME, TEST_PHYSICS).toBeLessThan(0.16);
    });
});

describe('a jump at a run', () => {
    it('comes down on the ground, not over it by its ground probe', () => {
        const p = play(0);
        p.run(1, () => p.drive());
        const from = p.rows.length;
        p.run(1 / 60, () => p.drive(true));
        p.run(1.2, () => p.drive());
        const off = leaves(p.rows, from);
        // Where it comes back within its ground probe's reach (0.12) of the floor, falling.
        const touch = p.rows.findIndex((r, k) => k > off + 10 && r.y < 0.12 && p.rows[k - 1].vy < -0.5);
        expect(touch, TEST_PHYSICS).toBeGreaterThan(off);
        // Within a few frames it stands on the floor, still running.
        const settled = p.rows.slice(touch + 4, touch + 30);
        expect(Math.max(...settled.map(r => r.y)), TEST_PHYSICS).toBeLessThan(0.02);
        expect(Math.min(...settled.map(r => r.speed)), TEST_PHYSICS).toBeGreaterThan(2.5);
    });
});
