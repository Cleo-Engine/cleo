import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import './helpers/features';
import { CleoEngine } from '../src/core/engine';
import { Scene } from '../src/core/scene/scene';
import { CharacterBody2DNode } from '../src/core/scene/nodes/characterBody2DNode';
import { Body2DNode } from '../src/core/scene/nodes/body2DNode';
import { TilemapNode } from '../src/core/scene/nodes/tilemapNode';
import { Tilemap } from '../src/graphics/tilemap/tilemap';
import { Tileset } from '../src/graphics/tilemap/tileset';

// The 2D physics' budget with shapes in the world: 50 bodies walking and jumping among 300 static circle, capsule
// and polygon colliders over a 200 x 100 map of which a fifth is shaped tiles. A step should cost well under a
// millisecond; the guard below is loose (a busy CI machine) and catches what would blow it many times over -- every
// body walking every shape, shapes rebuilt every step, a hash rebuilt per query.

let authoring = false;
beforeEach(() => { authoring = CleoEngine.authoringMode; CleoEngine.authoringMode = false; });
afterEach(() => { CleoEngine.authoringMode = authoring; });

/** What one step of World2D may cost at most here, milliseconds (the median of many). */
const STEP_BUDGET_MS = 4;

function bigLevel() {
    let seed = 11;
    const rand = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    const scene = new Scene();
    scene.dimension = '2D';
    const ts = new Tileset({ id: 'ts', textureId: 'ts.png', imageWidth: 64, imageHeight: 16, tileWidth: 16, tileHeight: 16, columns: 4, rows: 1 });
    ts.setMeta(0, { solid: true });
    ts.setMeta(1, { solid: true, shape: [0, 0, 1, 0, 1, 0.5, 0, 0.5] });
    ts.setMeta(2, { solid: true, shape: [0, 0, 1, 0, 1, 1] });
    ts.setMeta(3, { solid: true, shape: [0.25, 0, 0.75, 0, 1, 0.25, 1, 0.75, 0.75, 1, 0.25, 1, 0, 0.75, 0, 0.25] });
    const map = new Tilemap({ kind: 'orthogonal', cellWidth: 1, cellHeight: 1 });
    map.registerTileset(ts);
    map.addLayer({ tilesetId: 'ts' });
    // 200 x 100 cells: a floor, ledges every few rows, a fifth of the painted cells shaped.
    for (let row = 0; row < 100; row++) {
        for (let col = 0; col < 200; col++) {
            const floor = row === 99 || col === 0 || col === 199 || (row % 8 === 0 && (col % 23) < 14);
            if (!floor) continue;
            map.setTile(0, col, row, rand() < 0.2 ? 1 + Math.floor(rand() * 3) : 0);
        }
    }
    scene.addNode(new TilemapNode('Map', map));
    for (let i = 0; i < 300; i++) {
        const c = new Body2DNode(`Shape ${i}`);
        c.shape = (['circle', 'capsule', 'polygon'] as const)[i % 3];
        c.radius = 0.4 + rand();
        c.size = [0.5 + rand() * 2, 0.5 + rand() * 2];
        c.points = [-1, -0.3, 1, -0.3, 0.6, 0.4, -0.6, 0.4];
        c.setPosition([rand() * 200, -rand() * 100, 0]);
        c.setRotation([0, 0, rand() * 90]);
        scene.addNode(c);
    }
    const bodies: CharacterBody2DNode[] = [];
    for (let i = 0; i < 50; i++) {
        const b = new CharacterBody2DNode(`Body ${i}`);
        b.driveWithoutController = true;
        b.setPosition([5 + rand() * 190, -rand() * 90, 0]);
        scene.addNode(b);
        bodies.push(b);
    }
    scene.start();
    return { scene, bodies, rand };
}

describe('2D physics with shapes, at scale', () => {
    it(`steps 50 bodies among 300 shapes and a 200 x 100 map within ${STEP_BUDGET_MS} ms`, () => {
        const { scene, bodies, rand } = bigLevel();
        const world = scene.physics2D!;
        const dt = 1 / 60;
        const drive = () => {
            for (const b of bodies) {
                const intent = b.drive();
                intent.move[0] = Math.sin(b.position[0] * 0.3 + b.position[1]) > 0 ? 1 : -1;
                if (rand() < 0.02) intent.requests.jump = 0.1;
            }
        };
        // Warm up: the shapes are built and indexed, the JIT settles.
        for (let i = 0; i < 60; i++) { drive(); world.step(dt, scene); }
        const times: number[] = [];
        for (let i = 0; i < 120; i++) {
            drive();
            const t0 = performance.now();
            world.step(dt, scene);
            times.push(performance.now() - t0);
        }
        times.sort((a, b) => a - b);
        const median = times[times.length >> 1];
        console.log(`World2D.step with shapes: median ${median.toFixed(3)} ms, p90 ${times[Math.floor(times.length * 0.9)].toFixed(3)} ms`);
        expect(median).toBeLessThan(STEP_BUDGET_MS);
        // Nobody fell out of the world: the floor and the shapes held them.
        for (const b of bodies) expect(b.position[1]).toBeGreaterThan(-101);
    });
});
