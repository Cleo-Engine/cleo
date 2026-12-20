import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { Scene, CleoEngine, PhysicsSystem, NODE_BUILTINS } from '../src/cleo';
import type { CharacterNode, ColliderNode } from '../src/cleo';
import { TEST_PHYSICS } from './helpers/testPhysics';

// What a Character offers an animator to choose its motion by, with no script between (characterNode.ts): its gait
// (a slow walk on the Walk action, its usual pace, a sprint), the way it is asked to go against its facing, a turn on
// the spot and its jumps; and the settings a motion-matched third-person character needs: facing travel while it
// sprints, a higher jump at a sprint, and being put back after a fall off the edge of the world.

const FRAME = 1 / 60;
const R = 0.28, HEIGHT = 1.765;

let authoring = false;
const played: PhysicsSystem[] = [];
beforeEach(() => { authoring = CleoEngine.authoringMode; CleoEngine.authoringMode = false; });
afterEach(() => { CleoEngine.authoringMode = authoring; for (const p of played.splice(0)) p.dispose(); });

const box = (id: string, position: number[], size: number[]) => ({
    type: 'collider', id, name: id, position, rotation: [0, 0, 0], scale: [1, 1, 1],
    collider: { mass: 0, friction: 0.3, shapes: [{ type: 'box', width: size[0], height: size[1], depth: size[2], offset: [0, 0, 0], rotation: [0, 0, 0] }] },
    children: [],
});

/** Flat ground `size` metres across, and a Character in a capsule Collider at the origin, driven with no controller. */
function play(character: Record<string, unknown> = {}, size = 60) {
    const player = {
        type: 'collider', id: 'player:collider', name: 'Player Collider', position: [0, 0.01, 0], rotation: [0, 0, 0], scale: [1, 1, 1],
        collider: {
            mass: 75, friction: 0, restitution: 0, linearDamping: 0, angularDamping: 0, linearConstraints: [1, 1, 1], angularConstraints: [0, 0, 0],
            groundProbeDistance: 0.12, simulationMode: 'always',
            shapes: [{ type: 'capsule', radius: R, height: HEIGHT, numSegments: 16, offset: [0, HEIGHT / 2, 0], rotation: [0, 0, 0] }],
        },
        children: [{
            type: 'character', id: 'player', name: 'Player', position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1],
            walkSpeed: 3, runSpeed: 6, jumpSpeed: 4, acceleration: 0, facingMode: 'none', driveWithoutController: true, ...character,
        }],
    };
    const scene = new Scene();
    scene.parse({ scene: { id: 'root', name: 'root', type: 'node', position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1], children: [
        box('Ground', [0, -0.5, 0], [size, 1, size]), player,
    ] } }, true);
    const physics = new PhysicsSystem({ gravity: [0, -9.81, 0], backend: TEST_PHYSICS } as any);
    physics.initialize();
    physics.scene = scene;
    played.push(physics);
    scene.start();
    const ch = scene.findNode('Player') as CharacterNode;
    const collider = scene.findNode('Player Collider') as ColliderNode;
    let t = 0;
    const run = (seconds: number, each?: () => void) => {
        for (let k = 0; k < Math.round(seconds / FRAME); k++) {
            each?.();
            physics.update(FRAME);
            scene.update(FRAME, t * 1000, false);
            physics.endFrame(FRAME);
            t += FRAME;
        }
    };
    /** This frame's wish: a move ([right, forward] on a basis facing +Z), sprint and walk held, a jump pressed. */
    const drive = (move: [number, number], o: { sprint?: boolean; walk?: boolean; jump?: boolean; aimYaw?: number } = {}) => {
        const intent = ch.drive();
        intent.move = move; intent.basisYaw = 0; intent.aimYaw = o.aimYaw ?? 0;
        intent.sprint = !!o.sprint; intent.walk = !!o.walk;
        if (o.jump) intent.requests.jump = 0.15;
    };
    const speed = () => { const v = ch.velocity; return Math.hypot(v[0], v[2]); };
    const yaw = () => { const f = ch.worldForward; return Math.atan2(f[0], f[2]) * 180 / Math.PI; };
    return { scene, ch, collider, run, drive, speed, yaw };
}

describe('a Character\'s gait', () => {
    it('walks slowly on the Walk action, goes at its usual pace without it, and sprints', () => {
        const w = play({ slowWalkSpeed: 1.2 });
        expect(w.ch.gait).toBe(0);
        expect(w.ch.hasMoveInput).toBe(false);
        w.run(0.5, () => w.drive([0, 1], { walk: true }));
        expect(w.speed()).toBeCloseTo(1.2, 1);
        expect([w.ch.gait, w.ch.isWalking, w.ch.isSprinting]).toEqual([1, true, false]);
        w.run(0.5, () => w.drive([0, 1]));
        expect(w.speed()).toBeCloseTo(3, 1);
        expect(w.ch.gait).toBe(2);
        w.run(0.5, () => w.drive([0, 1], { sprint: true }));
        expect(w.speed()).toBeCloseTo(6, 1);
        expect([w.ch.gait, w.ch.isWalking, w.ch.isSprinting]).toEqual([3, false, true]);
        // Walk held with Sprint: it walks.
        w.run(0.5, () => w.drive([0, 1], { sprint: true, walk: true }));
        expect(w.speed()).toBeCloseTo(1.2, 1);
        expect(w.ch.gait).toBe(1);
    });

    it('has no slow walk without a slow walk speed: the Walk action does nothing', () => {
        const w = play();
        w.run(0.5, () => w.drive([0, 1], { walk: true }));
        expect(w.speed()).toBeCloseTo(3, 1);
        expect([w.ch.gait, w.ch.isWalking]).toEqual([2, false]);
    });

    it('says which way it is asked to go against its facing, positive to its left', () => {
        const w = play();
        const angle = (move: [number, number]) => { w.run(0.1, () => w.drive(move)); return w.ch.moveAngle; };
        expect(angle([0, 1])).toBeCloseTo(0, 3);
        expect(angle([-1, 0])).toBeCloseTo(90, 3);
        expect(angle([1, 0])).toBeCloseTo(-90, 3);
        expect(Math.abs(angle([0, -1]))).toBeCloseTo(180, 3);
        expect(angle([-1, 1])).toBeCloseTo(45, 3);
        w.run(0.1, () => w.drive([0, 0]));
        expect(w.ch.moveAngle).toBe(0);
    });

    it('offers all of it to an animator as built-in values, and nothing on another node', () => {
        const w = play({ slowWalkSpeed: 1.2 });
        w.run(0.2, () => w.drive([-1, 0], { walk: true }));
        expect(NODE_BUILTINS.gait.read(w.ch)).toBe(1);
        expect(NODE_BUILTINS.moveAngle.read(w.ch)).toBeCloseTo(90, 3);
        expect(NODE_BUILTINS.hasMoveInput.read(w.ch)).toBe(true);
        expect(NODE_BUILTINS.isWalking.read(w.ch)).toBe(true);
        expect(NODE_BUILTINS.jumpCount.counter).toBe(true);
        expect(NODE_BUILTINS.gait.read(w.collider)).toBe(0);
        expect(NODE_BUILTINS.isSprinting.read(w.collider)).toBe(false);
    });
});

describe('a Character sprinting', () => {
    it('faces where it goes while it sprints, and the aim otherwise, with its own sprint facing', () => {
        const w = play({ facingMode: 'aim', sprintFacingMode: 'velocity', turnSpeed: 3600 });
        w.run(0.5, () => w.drive([1, 0], { sprint: true }));
        expect(w.yaw()).toBeCloseTo(-90, 0);   // going right, facing right
        w.run(0.5, () => w.drive([1, 0]));
        expect(w.yaw()).toBeCloseTo(0, 0);     // strafing right, facing the aim
    });

    it('jumps higher at a sprint where it has a sprint jump speed, and counts its jumps', () => {
        const w = play({ sprintJumpSpeed: 6 });
        expect(w.ch.jumpCount).toBe(0);
        w.run(0.5, () => w.drive([0, 1]));
        expect(w.ch.takeOffSpeed).toBe(4);
        w.drive([0, 1], { jump: true });
        w.run(FRAME * 2, () => w.drive([0, 1]));
        expect(w.ch.jumpCount).toBe(1);
        let peak = 0;
        w.run(1.5, () => { w.drive([0, 1]); peak = Math.max(peak, w.collider.worldPosition[1]); });
        w.run(0.5, () => w.drive([0, 1], { sprint: true }));
        expect(w.ch.takeOffSpeed).toBe(6);
        w.drive([0, 1], { sprint: true, jump: true });
        let sprintPeak = 0;
        w.run(2, () => { w.drive([0, 1], { sprint: true }); sprintPeak = Math.max(sprintPeak, w.collider.worldPosition[1]); });
        expect(w.ch.jumpCount).toBe(2);
        // v² / 2g: 0.82 m against 1.83 m.
        expect(peak).toBeCloseTo(16 / (2 * 9.81), 0);
        expect(sprintPeak).toBeGreaterThan(peak * 1.8);
    });

    it('counts a jump wound up for once, as its wind-up begins', () => {
        const w = play({ jumpWindup: 0.2 });
        w.drive([0, 0], { jump: true });
        w.run(FRAME * 2);
        expect(w.ch.jumpCount).toBe(1);
        expect(w.ch.takeOffIn).toBeGreaterThan(0);
        w.run(1.5);
        expect(w.ch.jumpCount).toBe(1);
    });
});

describe('a Character standing', () => {
    it('reports a turn on the spot, to its side', () => {
        const w = play({ facingMode: 'aim', turnThreshold: 10, turnReleaseAngle: 1, turnSettleSeconds: 0.1, turnSettleFarSeconds: 0.1, turnInPlaceSpeed: 90 });
        w.run(0.3, () => w.drive([0, 0], { aimYaw: 60 }));
        expect(w.ch.turnInPlace).toBe(-1);   // the aim to its left: a left turn
        w.run(2, () => w.drive([0, 0], { aimYaw: 60 }));
        expect(w.ch.turnInPlace).toBe(0);
        expect(w.yaw()).toBeCloseTo(60, 0);
        w.run(0.3, () => w.drive([0, 0], { aimYaw: -100 }));
        expect(w.ch.turnInPlace).toBe(2);    // well round to its right: the far right turn
    });

    it('is put back where it first stood after falling its recover depth', () => {
        const fall = (character: Record<string, unknown>) => {
            const w = play(character, 4);
            w.run(0.3);
            let lowest = 0, backHome = false;
            w.run(4, () => {
                w.drive([0, 1], { sprint: true });
                const at = w.collider.worldPosition;
                lowest = Math.min(lowest, at[1]);
                if (lowest < -1 && Math.hypot(at[0], at[2]) < 0.5 && at[1] > -0.1) backHome = true;
            });
            return { lowest, backHome };
        };
        const kept = fall({ recoverBelow: 5 });
        expect(kept.backHome).toBe(true);
        expect(kept.lowest).toBeGreaterThan(-5.5);
        // Off: it falls as far as it falls.
        const off = fall({});
        expect(off.backHome).toBe(false);
        expect(off.lowest).toBeLessThan(-20);
    });

    it('keeps its new settings through a save, and writes none of them when they are off', () => {
        const w = play({ slowWalkSpeed: 1.2, sprintFacingMode: 'velocity', sprintJumpSpeed: 5, recoverBelow: 30 });
        const json = (w.ch as any)._serializePayload();
        expect(json).toMatchObject({ slowWalkSpeed: 1.2, sprintFacingMode: 'velocity', sprintJumpSpeed: 5, recoverBelow: 30 });
        const plain = (play().ch as any)._serializePayload();
        for (const k of ['slowWalkSpeed', 'sprintFacingMode', 'sprintJumpSpeed', 'recoverBelow']) expect(k in plain).toBe(false);
    });
});
