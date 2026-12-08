// @vitest-environment node
import { describe, it, expect } from 'vitest';

// The model-import worker must be able to LOAD with no DOM. When it cannot, nothing reports it:
// importClient's `onerror` takes the failed start for "no worker available" and re-runs every job inline,
// so imports still work — on the main thread. A 120 MB FBX then froze Studio for over a minute.
// The cause was one import: the `cleo` barrel pulls in howler, whose browser ESM build throws at module
// evaluation in a worker ("HowlerGlobal is not defined"). Node loads howler's CommonJS build instead, so
// the barrel happens to load fine HERE — which is why the second test guards the import itself, and the
// first only proves the worker's own graph needs no DOM.

describe('the import worker', () => {
    it('loads its job module without a DOM', async () => {
        expect(typeof (globalThis as any).window).toBe('undefined');
        const jobs = await import('../src/workers/importJobs');
        expect(typeof jobs.runImportJob).toBe('function');
    });

    it('never imports the `cleo` barrel', async () => {
        const { readFileSync } = await import('fs');
        const source = readFileSync(new URL('../src/workers/importJobs.ts', import.meta.url), 'utf8');
        expect(source).not.toMatch(/from ['"]cleo['"]/);
    });
});

// The occlusion bake's workers (workers/occlusionBakeWorker.ts) follow the same rule: their job module loads with no
// DOM and reaches the engine's bake modules by path, never through the barrel.
describe('the occlusion bake worker', () => {
    it('loads its job module without a DOM, and bakes a map with it', async () => {
        expect(typeof (globalThis as any).window).toBe('undefined');
        const jobs = await import('../src/workers/occlusionBakeJobs');
        const { buildBakeBvh } = await import('../../../src/graphics/bake/bakeBvh');
        // An open floor quad: nothing above it, so the map is open everywhere.
        const floor = { positions: new Float32Array([0, 0, 0, 1, 0, 0, 1, 0, 1, 0, 0, 1]), normals: new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0]),
            lightmapUVs: new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]), indices: new Uint32Array([0, 2, 1, 0, 3, 2]) };
        const tracer = jobs.tracerFor(buildBakeBvh({ positions: new Float32Array(0), groups: new Int32Array(0), levels: new Int32Array(0) }));
        const map = jobs.runOcclusionJob(tracer, { id: 1, ...floor, size: 8, owner: { group: -1, level: 0 } }, { samples: 16, distance: 1 });
        expect(map.length).toBe(64);
        expect(Math.min(...map)).toBe(255);
    });

    it('never imports the `cleo` barrel', async () => {
        const { readFileSync } = await import('fs');
        for (const file of ['occlusionBakeJobs.ts', 'occlusionBakeWorker.ts']) {
            const source = readFileSync(new URL(`../src/workers/${file}`, import.meta.url), 'utf8');
            expect(source, file).not.toMatch(/from ['"]cleo['"]/);
        }
    });
});
