import { describe, expect, it } from 'vitest';
import { buildBakeBvh, BakeTracer, type BakeTriangles } from '../src/graphics/bake/bakeBvh';
import { rasterizeUv, lightmapOverlap } from '../src/graphics/bake/uvRaster';
import { bakeOcclusion, receiverResolution, surfaceAreas } from '../src/graphics/bake/occlusionBake';
import { packAtlas } from '../src/graphics/bake/atlasPack';
import { decodeOcclusionBake, encodeOcclusionBake, geometryKey, occlusionSignature } from '../src/graphics/bake/occlusionBakeFormat';
import { applyLightmapUnwrap } from '../src/graphics/bake/lightmapUnwrapApply';
import { Geometry } from '../src/core/geometry';

/**
 * Baked ambient occlusion (graphics/bake/): a BVH over the scene's static triangles, a receiver rasterized in its
 * lightmap uvs, hemisphere rays per texel, the maps packed into atlas pages and saved as a `.cgao`.
 */

/** Triangles from quads given as four corners each (counter-clockwise seen from the front). */
function quads(list: number[][][], group = -1, level = 0): BakeTriangles {
    const positions: number[] = [];
    for (const [a, b, c, d] of list) positions.push(...a, ...b, ...c, ...a, ...c, ...d);
    const n = positions.length / 9;
    return { positions: new Float32Array(positions), groups: new Int32Array(n).fill(group), levels: new Int32Array(n).fill(level) };
}

function concat(...sets: BakeTriangles[]): BakeTriangles {
    const total = sets.reduce((s, t) => s + t.groups.length, 0);
    const out: BakeTriangles = { positions: new Float32Array(total * 9), groups: new Int32Array(total), levels: new Int32Array(total) };
    let at = 0;
    for (const s of sets) {
        out.positions.set(s.positions, at * 9); out.groups.set(s.groups, at); out.levels.set(s.levels, at);
        at += s.groups.length;
    }
    return out;
}

/** A floor quad receiver at y = 0 from (x0, z0) to (x1, z1), its lightmap uvs the whole square. */
function floorReceiver(x0: number, z0: number, x1: number, z1: number) {
    return {
        positions: new Float32Array([x0, 0, z0, x1, 0, z0, x1, 0, z1, x0, 0, z1]),
        normals: new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0]),
        lightmapUVs: new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]),
        indices: new Uint32Array([0, 2, 1, 0, 3, 2]),
    };
}

const owner = { group: -1, level: 0 };

describe('the bake BVH', () => {
    // A quad at z = 0 facing +z.
    const plate = quads([[[-1, -1, 0], [1, -1, 0], [1, 1, 0], [-1, 1, 0]]]);

    it('finds the nearest hit, tells front from back, and stops at tMax', () => {
        const tracer = new BakeTracer(buildBakeBvh(plate));
        expect(tracer.nearest(0, 0, 2, 0, 0, -1, 10, owner)).toBeCloseTo(2);
        expect(tracer.back).toBe(false);
        expect(tracer.nearest(0, 0, -3, 0, 0, 1, 10, owner)).toBeCloseTo(3);
        expect(tracer.back).toBe(true);
        expect(tracer.nearest(0, 0, 2, 0, 0, -1, 1.5, owner)).toBe(Infinity);
        expect(tracer.nearest(5, 0, 2, 0, 0, -1, 10, owner)).toBe(Infinity);
        expect(new BakeTracer(buildBakeBvh(quads([]))).nearest(0, 0, 0, 0, 0, 1, 1, owner)).toBe(Infinity);
    });

    it('lets a LOD level be shadowed by itself and by other objects\' first levels only', () => {
        const level1 = quads([[[-1, -1, 0], [1, -1, 0], [1, 1, 0], [-1, 1, 0]]], 5, 1);
        const tracer = new BakeTracer(buildBakeBvh(level1));
        const ray = (o: { group: number; level: number }) => tracer.nearest(0, 0, 1, 0, 0, -1, 10, o);
        expect(ray({ group: 5, level: 1 })).toBeCloseTo(1);
        expect(ray({ group: 5, level: 0 })).toBe(Infinity);
        expect(ray({ group: -1, level: 0 })).toBe(Infinity);
        const level0 = new BakeTracer(buildBakeBvh(quads([[[-1, -1, 0], [1, -1, 0], [1, 1, 0], [-1, 1, 0]]], 5, 0)));
        expect(level0.nearest(0, 0, 1, 0, 0, -1, 10, { group: 7, level: 2 })).toBeCloseTo(1);
    });

    it('agrees with brute force over a heap of random triangles', () => {
        let seed = 7;
        const rnd = () => ((seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296);
        const n = 400;
        const positions = new Float32Array(n * 9);
        for (let t = 0; t < n; t++) {
            const cx = rnd() * 20 - 10, cy = rnd() * 20 - 10, cz = rnd() * 20 - 10;
            for (let k = 0; k < 9; k++) positions[t * 9 + k] = [cx, cy, cz][k % 3] + rnd() * 2 - 1;
        }
        const tris = { positions, groups: new Int32Array(n).fill(-1), levels: new Int32Array(n) };
        const tracer = new BakeTracer(buildBakeBvh(tris));
        const brute = new BakeTracer({ bounds: new Float32Array([-1e9, -1e9, -1e9, 1e9, 1e9, 1e9]), meta: new Int32Array([n, 0]),
            ...(() => { const b = buildBakeBvh(tris); return { tris: b.tris, groups: b.groups, levels: b.levels }; })() });
        for (let r = 0; r < 300; r++) {
            const ox = rnd() * 24 - 12, oy = rnd() * 24 - 12, oz = rnd() * 24 - 12;
            let dx = rnd() - 0.5, dy = rnd() - 0.5, dz = rnd() - 0.5;
            const l = Math.hypot(dx, dy, dz); dx /= l; dy /= l; dz /= l;
            const a = tracer.nearest(ox, oy, oz, dx, dy, dz, 30, owner);
            const b = brute.nearest(ox, oy, oz, dx, dy, dz, 30, owner);
            if (b === Infinity) expect(a).toBe(Infinity);
            else expect(a).toBeCloseTo(b, 4);
        }
    });
});

describe('the uv raster', () => {
    it('covers the charts and interpolates the surface', () => {
        const r = rasterizeUv(floorReceiver(0, 0, 4, 4), 8, 8);
        expect([...r.covered].every(c => c === 1)).toBe(true);
        // Texel (0, 0) centre at uv (1/16, 1/16): world (0.25, 0, 0.25).
        expect(r.position[0]).toBeCloseTo(0.25); expect(r.position[2]).toBeCloseTo(0.25);
        expect(r.normal[1]).toBeCloseTo(1);
        expect(r.texelWorldSize).toBeCloseTo(0.5);
    });

    it('measures overlap and leaving [0, 1]', () => {
        const quad = new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]);
        expect(lightmapOverlap(quad, new Uint32Array([0, 2, 1, 0, 3, 2])).overlap).toBe(0);
        expect(lightmapOverlap(quad, new Uint32Array([0, 2, 1, 0, 2, 1])).overlap).toBeGreaterThan(0.9);
        expect(lightmapOverlap(new Float32Array([0, 0, 1.5, 0, 1, 1]), new Uint32Array([0, 1, 2])).outside).toBe(true);
    });
});

describe('baking occlusion', () => {
    const floor = floorReceiver(-4, -4, 4, 4);
    const floorTris = quads([[[-4, 0, -4], [-4, 0, 4], [4, 0, 4], [4, 0, -4]]]);
    // A wall at x = 0 facing -x, standing on the floor.
    const wall = quads([[[0, 0, -4], [0, 0, 4], [0, 3, 4], [0, 3, -4]]]);
    const settings = { samples: 64, distance: 1.5 };

    it('leaves an open floor open', () => {
        const tracer = new BakeTracer(buildBakeBvh(floorTris));
        const map = bakeOcclusion(tracer, rasterizeUv(floor, 16, 16), owner, settings);
        expect(Math.min(...map.data)).toBe(255);
    });

    it('darkens the floor at the foot of a wall and not far from it', () => {
        const tracer = new BakeTracer(buildBakeBvh(concat(floorTris, wall)));
        const map = bakeOcclusion(tracer, rasterizeUv(floor, 32, 32), owner, settings);
        // Row 16 (z near 0): column 15 sits just left of the wall (x = -0.125), column 2 far from it (x = -3.4).
        const near = map.data[16 * 32 + 15], far = map.data[16 * 32 + 2];
        expect(near).toBeLessThan(200);
        expect(far).toBe(255);
        // Right of the wall it is dark too (the wall is two-sided to the rays).
        expect(map.data[16 * 32 + 16]).toBeLessThan(200);
    });

    it('fills the texels inside a solid from the ones outside, and bakes the same bytes twice', () => {
        // A closed box over x in [1, 3]: its faces point outward, so a floor texel inside it sees back faces.
        const box = quads([
            [[1, 0.5, -4], [3, 0.5, -4], [3, 0.5, 4], [1, 0.5, 4]],      // top, facing +y
            [[1, -0.5, -4], [1, -0.5, 4], [3, -0.5, 4], [3, -0.5, -4]],  // bottom, facing -y
            [[1, -0.5, -4], [1, 0.5, -4], [1, 0.5, 4], [1, -0.5, 4]],    // x = 1, facing -x
            [[3, -0.5, -4], [3, -0.5, 4], [3, 0.5, 4], [3, 0.5, -4]],    // x = 3, facing +x
        ]);
        const tracer = new BakeTracer(buildBakeBvh(concat(floorTris, box)));
        const a = bakeOcclusion(tracer, rasterizeUv(floor, 32, 32), owner, settings, 3);
        const b = bakeOcclusion(tracer, rasterizeUv(floor, 32, 32), owner, settings, 3);
        expect([...a.data]).toEqual([...b.data]);
        // Inside the box (x = 2): filled from the box's edges, not black.
        expect(a.data[16 * 32 + 24]).toBeGreaterThan(0);
    });

    it('sizes a receiver by its area and its charts', () => {
        expect(receiverResolution(16, 1, 10)).toBe(40);
        expect(receiverResolution(16, 0.25, 10)).toBe(80);
        expect(receiverResolution(1e6, 1, 10)).toBe(512);
        expect(receiverResolution(0, 1, 10)).toBe(8);
        const areas = surfaceAreas(floor.positions, floor.lightmapUVs, floor.indices);
        expect(areas.world).toBeCloseTo(64);
        expect(areas.uv).toBeCloseTo(1);
    });
});

describe('the atlas', () => {
    it('packs rects onto pages without overlapping, inside the page', () => {
        let seed = 3;
        const rnd = () => ((seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296);
        const rects = Array.from({ length: 120 }, () => ({ width: 8 + Math.floor(rnd() * 120), height: 8 + Math.floor(rnd() * 120) }));
        const { placements, pages } = packAtlas(rects, 512, 2);
        expect(pages).toBeGreaterThan(1);
        for (let i = 0; i < rects.length; i++) {
            const p = placements[i];
            expect(p.x).toBeGreaterThanOrEqual(2);
            expect(p.y).toBeGreaterThanOrEqual(2);
            expect(p.x + rects[i].width).toBeLessThanOrEqual(510);
            expect(p.y + rects[i].height).toBeLessThanOrEqual(510);
            for (let j = 0; j < i; j++) {
                const q = placements[j];
                if (q.page !== p.page) continue;
                const apart = p.x + rects[i].width + 4 <= q.x || q.x + rects[j].width + 4 <= p.x
                    || p.y + rects[i].height + 4 <= q.y || q.y + rects[j].height + 4 <= p.y;
                expect(apart, `rects ${i} and ${j}`).toBe(true);
            }
        }
    });
});

describe('the .cgao file', () => {
    it('round-trips its pages and entries', async () => {
        const data = new Uint8Array(2 * 64 * 64).map((_, i) => (i * 7) & 255);
        const entries = [{ node: 'n1', signature: 'abc', page: 1, x: 2, y: 3, w: 10, h: 12 }];
        const unwraps = [{ key: 'k', vertexMap: new Uint32Array([0, 1, 2, 2]), indices: new Uint32Array([0, 1, 3]), lightmapUVs: new Float32Array([0, 0, 1, 0, 1, 1, 0.5, 0.5]) }];
        const bytes = await encodeOcclusionBake({ pageSize: 64, pages: 2, distance: 1.5, samples: 128, entries, data, unwraps });
        const back = await decodeOcclusionBake(bytes);
        expect(back.entries).toEqual(entries);
        expect([...back.data]).toEqual([...data]);
        expect(back.distance).toBe(1.5);
        expect(back.unwraps[0].key).toBe('k');
        expect([...back.unwraps[0].vertexMap]).toEqual([0, 1, 2, 2]);
        expect([...back.unwraps[0].indices]).toEqual([0, 1, 3]);
        expect([...back.unwraps[0].lightmapUVs]).toEqual([0, 0, 1, 0, 1, 1, 0.5, 0.5]);
        await expect(decodeOcclusionBake(new Uint8Array(32))).rejects.toThrow(/not an occlusion bake/);
    });

    it('signs what a node was: a move or a new unwrap changes it', () => {
        const world = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
        const uvs = new Float32Array([0, 0, 1, 0, 1, 1]);
        const a = occlusionSignature(world, 3, 3, uvs);
        expect(occlusionSignature(world, 3, 3, uvs)).toBe(a);
        expect(occlusionSignature([...world.slice(0, 12), 0.01, 0, 0, 1], 3, 3, uvs)).not.toBe(a);
        expect(occlusionSignature(world, 3, 3, new Float32Array([0, 0, 1, 0, 1, 0.5]))).not.toBe(a);
    });
});

describe('applying an unwrap', () => {
    it('re-indexes the mesh through the vertex map, keeping the triangles in order, and keys meshes by content', () => {
        const g = new Geometry(new Float32Array([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0]), new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]),
            new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]), undefined, undefined, new Uint32Array([0, 1, 2, 0, 2, 3]));
        const key = geometryKey(g.positions, g.indices);
        expect(geometryKey(g.positions, new Uint32Array([0, 2, 1, 0, 2, 3]))).not.toBe(key);
        // Vertex 2 split in two (a seam).
        const out = applyLightmapUnwrap(g, { vertexMap: new Uint32Array([0, 1, 2, 3, 2]), indices: new Uint32Array([0, 1, 2, 0, 4, 3]),
            lightmapUVs: new Float32Array([0, 0, 0.5, 0, 0.5, 0.5, 0, 1, 1, 1]) });
        expect(out.vertexCount).toBe(5);
        expect(out.hasLightmapUVs).toBe(true);
        expect([...out.positions.subarray(12, 15)]).toEqual([1, 1, 0]);
        expect([...out.uvs.subarray(8, 10)]).toEqual([1, 1]);
        expect([...out.indices]).toEqual([0, 1, 2, 0, 4, 3]);
    });
});
