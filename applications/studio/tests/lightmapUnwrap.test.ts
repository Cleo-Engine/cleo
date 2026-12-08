import { describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';
import { remapAttribute, unwrapLightmap, unwrapResolution, type XatlasApi } from '../src/utils/lightmapUnwrap';
import { lightmapOverlap } from '../../../src/graphics/bake/uvRaster';

/**
 * Lightmap uvs made by xatlas (utils/lightmapUnwrap.ts), through xatlasjs' Node build: what Studio's worker runs.
 * The charts must land in [0, 1], never overlap, and the re-indexed mesh must be the same surface.
 */

const require = createRequire(import.meta.url);

async function xatlas(): Promise<XatlasApi> {
    const createXAtlasModule = require('xatlasjs/dist/node/xatlas.js');
    const { Api } = await import('xatlasjs/dist/node/api.mjs' as string);
    const XatlasApiClass = Api(createXAtlasModule);
    return new Promise(resolve => { const api: XatlasApi = new XatlasApiClass(() => resolve(api)); });
}

/** A unit cube with its own vertices per face. */
function cube(): { positions: Float32Array; indices: Uint32Array } {
    const faces = [
        [[0, 0, 0], [0, 1, 0], [1, 1, 0], [1, 0, 0]], [[0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]],
        [[0, 0, 0], [0, 0, 1], [0, 1, 1], [0, 1, 0]], [[1, 0, 0], [1, 1, 0], [1, 1, 1], [1, 0, 1]],
        [[0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1]], [[0, 1, 0], [0, 1, 1], [1, 1, 1], [1, 1, 0]],
    ];
    const positions: number[] = [], indices: number[] = [];
    for (const f of faces) {
        const b = positions.length / 3;
        for (const v of f) positions.push(...v);
        indices.push(b, b + 1, b + 2, b, b + 2, b + 3);
    }
    return { positions: new Float32Array(positions), indices: new Uint32Array(indices) };
}

/** An L of two boxes sharing a wall, welded: charts must split along its creases. */
function lShape(): { positions: Float32Array; indices: Uint32Array } {
    const a = cube(), b = cube();
    for (let i = 0; i < b.positions.length; i += 3) b.positions[i] += 1;
    for (let i = 0; i < b.positions.length; i += 3) b.positions[i + 2] *= 2;
    const positions = new Float32Array([...a.positions, ...b.positions]);
    const indices = new Uint32Array([...a.indices, ...b.indices.map(i => i + 24)]);
    return { positions, indices };
}

describe('lightmap unwrap (xatlas)', () => {
    it('lays a cube out in [0, 1] with no two charts overlapping, the same surface re-indexed', async () => {
        const api = await xatlas();
        const mesh = cube();
        const out = (await unwrapLightmap(api, mesh.positions, mesh.indices, { resolution: 64, padding: 2 }))!;
        expect(out).not.toBeNull();
        expect(out.indices.length).toBe(mesh.indices.length);
        const { overlap, outside } = lightmapOverlap(out.lightmapUVs, out.indices, 128);
        expect(outside).toBe(false);
        expect(overlap).toBe(0);
        // Every new triangle is an old one: the same corners, through the vertex map.
        const positions = remapAttribute(mesh.positions, 3, out.vertexMap);
        const corners = (P: Float32Array, I: Uint32Array) => Array.from({ length: I.length / 3 }, (_, t) =>
            [0, 1, 2].map(k => Array.from(P.subarray(I[t * 3 + k] * 3, I[t * 3 + k] * 3 + 3)).join(',')).sort().join('|')).sort();
        expect(corners(positions, out.indices)).toEqual(corners(mesh.positions, mesh.indices));
    });

    it('unwraps an L-shape without overlap, and refuses what xatlasjs cannot take', async () => {
        const api = await xatlas();
        const mesh = lShape();
        const out = (await unwrapLightmap(api, mesh.positions, mesh.indices, { resolution: 128 }))!;
        expect(lightmapOverlap(out.lightmapUVs, out.indices, 128).overlap).toBe(0);
        expect(await unwrapLightmap(api, new Float32Array(9 * 30000), new Uint32Array([0, 1, 2]))).toBeNull();
    });

    it('aims its packing near the bake resolution', () => {
        expect(unwrapResolution(16, 10)).toBe(50);
        expect(unwrapResolution(0, 10)).toBe(32);
        expect(unwrapResolution(1e6, 10)).toBe(512);
    });
});
