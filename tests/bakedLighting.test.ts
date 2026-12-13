import { describe, expect, it } from 'vitest';
import { readFileSync } from 'fs';
import { buildBakeBvh, BakeTracer, type BakeTriangles } from '../src/graphics/bake/bakeBvh';
import { rasterizeUv } from '../src/graphics/bake/uvRaster';
import { gatherLightmapHits, finishLightmap, gatherRays, PALETTE_STRIDE, HIT_FRONT, HIT_MISS } from '../src/graphics/bake/lightmapGather';
import { decodeOcclusionBake, encodeOcclusionBake, LIGHTING_RATIO, type OcclusionBake } from '../src/graphics/bake/occlusionBakeFormat';
import { tracePhotons, traceEmitterPhotons, photonIrradiance, HIT_PHOTON } from '../src/graphics/bake/lightmapPhotons';
import { BakedOcclusion } from '../src/graphics/bake/occlusionAssignments';
import { packObjectRecord, OBJECT_RECORD_FLOATS } from '../src/graphics/objectData';
import { bakedLightMatches, type GiLightInputs } from '../src/graphics/render/gi/giJobs';
import { decodeRGBE, encodeRGBE } from '../src/graphics/shProject';
import { floatToHalf, halfToFloat, octDecode } from '../src/core/math';
import { DEFAULT_OCCLUSION_MAPS, parseOcclusionMaps } from '../src/core/scene/nodes/giVolumeNode';

/**
 * Baked indirect lighting (light bakes phase 2): a lighting map's texels cast rays into the scene's BVH, what they
 * meet is written as GI hit caches for the GPU to light like the probes' own, and the light is saved in the `.cgao`
 * (version 2) beside the occlusion, applied only while the scene's light is the one it was baked with.
 */

/** Triangles from quads given as four corners each (counter-clockwise seen from the front), all of `material`. */
function quads(list: number[][][], material = 0): BakeTriangles & { materials: Uint16Array } {
    const positions: number[] = [];
    for (const [a, b, c, d] of list) positions.push(...a, ...b, ...c, ...a, ...c, ...d);
    const n = positions.length / 9;
    return { positions: new Float32Array(positions), groups: new Int32Array(n).fill(-1), levels: new Int32Array(n),
             materials: new Uint16Array(n).fill(material) };
}

const floor = {
    positions: new Float32Array([0, 0, 0, 1, 0, 0, 1, 0, 1, 0, 0, 1]),
    normals: new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0]),
    lightmapUVs: new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]),
    indices: new Uint32Array([0, 2, 1, 0, 3, 2]),
};
const owner = { group: -1, level: 0 };
// Two materials: a grey floor, a white glowing ceiling.
const palette = new Float32Array([0.5, 0.5, 0.5, 0, 0, 0, 0.9, 0.9, 0.9, 4, 2, 1]);

describe('the bake BVH, for the light', () => {
    it('says which triangle a ray met, by its index in the input, and carries the materials', () => {
        // Ten plates along z, built out of order by the SAH; each is its own material.
        const list: number[][][] = [];
        for (let i = 0; i < 10; i++) list.push([[-1, -1, i], [1, -1, i], [1, 1, i], [-1, 1, i]]);
        const tris = quads(list);
        for (let t = 0; t < tris.materials.length; t++) tris.materials[t] = Math.floor(t / 2);
        const bvh = buildBakeBvh(tris);
        const tracer = new BakeTracer(bvh);
        const t = tracer.nearest(0.2, 0.1, 6.5, 0, 0, -1, 100, owner);
        expect(t).toBeCloseTo(0.5);
        expect(Math.floor(bvh.ids[tracer.tri] / 2)).toBe(6);
        expect(bvh.materials[tracer.tri]).toBe(6);
        tracer.nearest(5, 5, 5, 0, 0, 1, 100, owner);
        expect(tracer.tri).toBe(-1);
    });
});

describe('a lighting map gather', () => {
    it('records the glowing ceiling a floor texel sees: front hits facing down, its glow, where it was met', () => {
        // The ceiling faces DOWN (clockwise seen from above), 2 m up, far wider than the floor.
        const ceiling = quads([[[-20, 2, -20], [20, 2, -20], [20, 2, 20], [-20, 2, 20]]], 1);
        const bvh = buildBakeBvh(ceiling);
        const raster = rasterizeUv(floor, 4, 4);
        const hits = gatherLightmapHits(new BakeTracer(bvh), bvh, raster, owner, palette, { rays: 16, distance: 50 }, 1);
        expect(hits.rays).toBe(16);
        expect(hits.texels.length).toBe(16);
        let front = 0;
        for (let r = 0; r < hits.texels.length * hits.rays; r++) {
            if (hits.position[r * 4 + 3] !== HIT_FRONT) continue;
            front++;
            expect(hits.position[r * 4 + 1]).toBeCloseTo(2, 3);
            const n = octDecode(hits.b[r * 4] / 255 * 2 - 1, hits.b[r * 4 + 1] / 255 * 2 - 1);
            expect(n[1]).toBeLessThan(-0.98);
            const e = decodeRGBE(hits.c[r * 4], hits.c[r * 4 + 1], hits.c[r * 4 + 2], hits.c[r * 4 + 3]);
            expect(e[0]).toBeCloseTo(4, 1);
            expect(e[2]).toBeCloseTo(1, 1);
            expect(hits.a[r * 4 + 3]).toBe(255);
            expect(hits.a[r * 4] / 255).toBeCloseTo(Math.sqrt(0.9), 1);
        }
        // Every ray goes up into a ceiling 20 m wide on each side: nearly all of them meet it.
        expect(front).toBeGreaterThan(hits.texels.length * hits.rays * 0.95);
        expect([...hits.inside].every(v => v === 0)).toBe(true);
        // The same scene gathers the same bytes.
        const again = gatherLightmapHits(new BakeTracer(bvh), bvh, raster, owner, palette, { rays: 16, distance: 50 }, 1);
        expect(again.b).toEqual(hits.b);
    });

    it('sees the sky where nothing is above, each miss carrying its direction', () => {
        const bvh = buildBakeBvh(quads([]));
        const hits = gatherLightmapHits(new BakeTracer(bvh), bvh, rasterizeUv(floor, 2, 2), owner, palette, { rays: 9, distance: 50 }, 0);
        for (let r = 0; r < hits.texels.length * hits.rays; r++) {
            expect(hits.position[r * 4 + 3]).toBe(HIT_MISS);
            const d = [hits.position[r * 4], hits.position[r * 4 + 1], hits.position[r * 4 + 2]];
            expect(Math.hypot(d[0], d[1], d[2])).toBeCloseTo(1, 4);
            expect(d[1]).toBeGreaterThan(0);
        }
        expect(gatherRays(64)).toBe(64);
        expect(gatherRays(128)).toBe(121);
    });

    it('flags a texel inside a closed box (its rays meet back faces) and fills it from its neighbours', () => {
        // A box round the floor's first column (x < 0.2) whose faces point OUT: from inside, every ray meets a back face.
        const [x0, y0, z0, x1, y1, z1] = [-1, -0.5, -1, 0.2, 1, 2];
        const c = [(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2];
        const faces = [
            [[x0, y0, z0], [x0, y1, z0], [x0, y1, z1], [x0, y0, z1]], [[x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [x1, y0, z1]],
            [[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]], [[x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1]],
            [[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0]], [[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]],
        ].map(q => {
            // Counter-clockwise seen from OUTSIDE: e1 x e2 points away from the centre.
            const e1 = q[1].map((v, i) => v - q[0][i]), e2 = q[2].map((v, i) => v - q[0][i]);
            const n = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
            const out = q[0].map((v, i) => v - c[i]);
            return n[0] * out[0] + n[1] * out[1] + n[2] * out[2] > 0 ? q : [...q].reverse();
        });
        const box = quads(faces);
        const bvh = buildBakeBvh(box);
        const hits = gatherLightmapHits(new BakeTracer(bvh), bvh, rasterizeUv(floor, 4, 4), owner, palette, { rays: 16, distance: 50 }, 0);
        const insideTexels = [...hits.texels].filter((_, k) => hits.inside[k]);
        // The first column (x < 0.25) is in the box; the rest is not.
        expect(insideTexels.length).toBeGreaterThan(0);
        for (const t of insideTexels) expect(t % 4).toBe(0);
        const irradiance = new Float32Array(hits.texels.length * 3);
        hits.texels.forEach((_, k) => { if (!hits.inside[k]) irradiance.set([1, 2, 3], k * 3); });
        const map = finishLightmap(hits, irradiance);
        for (const t of insideTexels) expect([map[t * 3], map[t * 3 + 1], map[t * 3 + 2]].map(v => +v.toFixed(3))).toEqual([1, 2, 3]);
    });
});

describe('photons, for the light that comes from small bright places', () => {
    // A floor at y = 0 facing up (material 0) and a ceiling at y = 2 facing down (material 1), 40 m wide.
    const room = () => {
        const floor = quads([[[-20, 0, -20], [-20, 0, 20], [20, 0, 20], [20, 0, -20]]], 0);
        const ceiling = quads([[[-20, 2, -20], [20, 2, -20], [20, 2, 20], [-20, 2, 20]]], 1);
        const positions = new Float32Array([...floor.positions, ...ceiling.positions]);
        const n = positions.length / 9;
        return buildBakeBvh({ positions, groups: new Int32Array(n).fill(-1), levels: new Int32Array(n), materials: new Uint16Array([0, 0, 1, 1]) });
    };

    it('shoots the photons of a lamp, each standing for the patch its solid angle covers, and bounces them once', () => {
        const bvh = room();
        const light = { index: 7, position: [0, 1, 0] as [number, number, number], direction: [0, -1, 0] as [number, number, number], cone: -1, range: 50 };
        const batch = tracePhotons(new BakeTracer(bvh), light, 4096, palette, 50, 0);
        // Nearly every photon meets the floor or the ceiling, then the other one (a few graze off past the edges).
        expect(batch.count).toBeGreaterThan(4096 * 0.9);
        const dOmega = 4 * Math.PI / 4096;
        for (let i = 0; i < batch.count; i += 97) {
            expect(batch.position[i * 4 + 3]).toBe(HIT_PHOTON);
            expect(batch.c[i * 4] + 256 * batch.c[i * 4 + 1]).toBe(7);
            const y = batch.position[i * 4 + 1];
            const d2 = batch.position[i * 4] ** 2 + (y - 1) ** 2 + batch.position[i * 4 + 2] ** 2;
            const cos = Math.max(0.1, 1 / Math.sqrt(d2));    // the lamp is 1 m from either plane
            expect(batch.area[i] * cos / d2).toBeCloseTo(dOmega, 6);
            // It lands on the other plane, facing back at it.
            const lands = batch.landing[i * 6 + 1], ny = batch.landing[i * 6 + 4];
            expect(Math.abs(lands - (y < 1 ? 2 : 0))).toBeLessThan(1e-3);
            expect(Math.sign(ny)).toBe(y < 1 ? -1 : 1);
        }
    });

    it('lights a floor from a glowing panel as the form factor says', () => {
        // A 1 m glowing square 1 m above a floor, facing it: E/pi under it is its form factor times its radiance.
        const square = quads([[[-0.5, 1, -0.5], [0.5, 1, -0.5], [0.5, 1, 0.5], [-0.5, 1, 0.5]]], 1);
        const floor = quads([[[-5, 0, -5], [-5, 0, 5], [5, 0, 5], [5, 0, -5]]], 0);
        const positions = new Float32Array([...square.positions, ...floor.positions]);
        const bvh = buildBakeBvh({ positions, groups: new Int32Array(4).fill(-1), levels: new Int32Array(4), materials: new Uint16Array([1, 1, 0, 0]) });
        const glow = new Float32Array([0.5, 0.5, 0.5, 0, 0, 0, 0, 0, 0, 1, 1, 1]);
        const photons = traceEmitterPhotons(new BakeTracer(bvh), glow, 1 << 18, 50, 1);
        const at = new Float32Array([0.3, 0, 0.2]);
        const E = photonIrradiance(photons.landing, photons.power, at, new Float32Array([0, 1, 0]), new Float32Array([0.2]));
        let ff = 0;
        const n = 200;
        for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
            const x = -0.5 + (i + 0.5) / n - 0.3, z = -0.5 + (j + 0.5) / n - 0.2, d2 = x * x + z * z + 1;
            ff += 1 / (Math.PI * d2 * d2) / (n * n);
        }
        expect(Math.abs(E[0] - ff) / ff).toBeLessThan(0.06);
        // Nothing glows: no photons.
        expect(traceEmitterPhotons(new BakeTracer(bvh), palette.map((v, i) => (i % 6 >= 3 ? 0 : v)), 1000, 50).count).toBe(0);
    });

    it('turns photons into irradiance by their density on the surface the texel is on', () => {
        // 100 x 100 photons of power 1 spread evenly over 10 x 10 m: E = 100 a square metre, E/pi = 31.8.
        const landing: number[] = [], power: number[] = [];
        for (let i = 0; i < 100; i++) for (let j = 0; j < 100; j++) { landing.push(-5 + (i + 0.5) / 10, 0, -5 + (j + 0.5) / 10, 0, 1, 0); power.push(1, 1, 1); }
        const E = photonIrradiance(new Float32Array(landing), new Float32Array(power), new Float32Array([0, 0, 0, 0, 0.5, 0, 0, 0, 0]),
                                   new Float32Array([0, 1, 0, 0, 1, 0, 0, -1, 0]), new Float32Array([0.5, 0.5, 0.5]));
        expect(Math.abs(E[0] - 100 / Math.PI) / (100 / Math.PI)).toBeLessThan(0.05);
        // Half a metre above the floor, or facing away from it, nothing landed.
        expect(E[3]).toBe(0);
        expect(E[6]).toBe(0);
    });
});

describe('the baked lighting format and its runtime', () => {
    const light: GiLightInputs = { sunDir: [0, 1, 0], sunIntensity: 100, skyL0: 3, lightSignature: 1234 };

    it('round-trips a version 2 bake with its lighting pages, and writes one without lighting as version 1', async () => {
        const page = 4, litPage = page / LIGHTING_RATIO;
        const halves = new Uint16Array(litPage * litPage * 3).map((_, i) => floatToHalf(i * 0.25));
        const bake: OcclusionBake = {
            pageSize: page, pages: 1, distance: 1.5, samples: 64, data: new Uint8Array(16).fill(200), unwraps: [],
            entries: [{ node: 'a', signature: 's', page: 0, x: 0, y: 0, w: 4, h: 4, light: { page: 0, x: 0, y: 0 } },
                      { node: 'b', signature: 't', page: 0, x: 0, y: 0, w: 4, h: 4, light: { page: 3, x: 0, y: 0 } }],
            lighting: { pageSize: litPage, pages: 1, rays: 64, light: { ...light, sunDir: [0, 1, 0] }, additive: true, data: halves },
            sceneKey: 'k1',
        };
        const bytes = await encodeOcclusionBake(bake);
        expect(new DataView(bytes.buffer).getUint32(4, true)).toBe(2);
        const back = await decodeOcclusionBake(bytes);
        expect(back.lighting?.additive).toBe(true);
        expect(back.lighting?.light.lightSignature).toBe(1234);
        expect([...back.lighting!.data].map(halfToFloat)).toEqual([...halves].map(halfToFloat));
        expect(back.entries[0].light).toEqual({ page: 0, x: 0, y: 0 });
        // A lighting rectangle on a page the bake does not have is dropped, its occlusion kept.
        expect(back.entries[1].light).toBeUndefined();
        expect(back.sceneKey).toBe('k1');
        const plain = await encodeOcclusionBake({ ...bake, lighting: null });
        expect(new DataView(plain.buffer).getUint32(4, true)).toBe(1);
        expect((await decodeOcclusionBake(plain)).lighting).toBeNull();
    });

    it('holds only while the light is the one it was baked with', () => {
        expect(bakedLightMatches(light, { ...light }, 5)).toBe(true);
        expect(bakedLightMatches(light, { ...light, lightSignature: 99 }, 5)).toBe(false);
        expect(bakedLightMatches(light, { ...light, sunIntensity: 105 }, 5)).toBe(false);
        expect(bakedLightMatches(light, { ...light, sunIntensity: 101 }, 5)).toBe(true);
        const turned = (deg: number) => [Math.sin(deg * Math.PI / 180), Math.cos(deg * Math.PI / 180), 0];
        expect(bakedLightMatches(light, { ...light, sunDir: turned(2) }, 5)).toBe(true);
        expect(bakedLightMatches(light, { ...light, sunDir: turned(8) }, 5)).toBe(false);
        expect(bakedLightMatches(light, { ...light, sunDir: null }, 5)).toBe(false);
    });

    it('rides in the object record: the lighting offset and layer in t7.yzw, its multiplier in t4.w', () => {
        const node = {};
        BakedOcclusion.set(node, [0.25, 0.25, 0.5, 0, 2, 0.125, 0.75, 3, 1.5]);
        const out = new Float32Array(OBJECT_RECORD_FLOATS);
        packObjectRecord(out, 0, new Float32Array(16), 0, false, 0, 1, 1, 0, 0, BakedOcclusion.get(node));
        expect([...out.subarray(24, 32)]).toEqual([0.25, 0.25, 0.5, 0, 2, 0.125, 0.75, 3]);
        expect(out[19]).toBe(1.5);
        // Occlusion alone: no light.
        BakedOcclusion.set(node, [0.25, 0.25, 0.5, 0, 2]);
        packObjectRecord(out, 0, new Float32Array(16), 0, false, 0, 1, 1, 0, 0, BakedOcclusion.get(node));
        expect([...out.subarray(29, 32)]).toEqual([0, 0, 0]);
        expect(out[19]).toBe(0);
    });

    it('decodes the RGBE bytes the GPU gather reads back, and the half floats the pages hold', () => {
        for (const c of [[0.001, 0.5, 2], [100, 30, 7]]) {
            const e = encodeRGBE(c[0], c[1], c[2]);
            const back = decodeRGBE(e[0], e[1], e[2], e[3]);
            for (let i = 0; i < 3; i++) expect(Math.abs(back[i] - c[i])).toBeLessThan(Math.max(...c) / 200);
        }
        expect(decodeRGBE(0, 0, 0, 0)).toEqual([0, 0, 0]);
        for (const v of [0, 0.5, 3.25, 1000]) expect(halfToFloat(floatToHalf(v))).toBeCloseTo(v, 1);
    });

    it('is opt-in on a volume, saved only when set', () => {
        expect(DEFAULT_OCCLUSION_MAPS.indirect).toBe(false);
        const s = parseOcclusionMaps({ indirect: true, indirectRays: 144, indirectEnabled: false });
        expect([s.indirect, s.indirectRays, s.indirectEnabled]).toEqual([true, 144, false]);
        expect(parseOcclusionMaps({ indirectRays: 100 }).indirectRays).toBe(64);
    });
});

describe('the baked lighting shaders', () => {
    const wgsl = (file: string) => readFileSync(new URL(`../src/graphics/shaders/wgsl/${file}`, import.meta.url), 'utf8');

    it('light a lightmap hit with the probes\' own code', () => {
        expect(wgsl('giRadiance.wgsl')).toMatch(/giHitRadiance\(P, N, albedo, emissive, d\)/);
        expect(wgsl('lightmapRadiance.wgsl')).toMatch(/giHitRadiance\(hitP\.xyz, N, albedo, emissive, d\)/);
        expect(wgsl('chunks/giHitLight.wgsl')).toMatch(/fn giHitRadiance/);
    });

    it('carry baked light through the emissive channel, flagged by bit 7 of the extras slot', () => {
        const gbuffer = wgsl('chunks/pbrGBuffer.wgsl');
        expect(gbuffer).toMatch(/out\.gExtras\.r = out\.gExtras\.r \+ 128\.0 \/ 255\.0/);
        // Only where the material glows nothing, and never in a capture.
        expect(gbuffer).toMatch(/u_material\.bakedLighting != 0 && in\.bakedLightUv\.z > 0\.5 && dot\(emissive, emissive\) <= 0\.0/);
        const deferred = wgsl('deferredLighting.wgsl');
        expect(deferred).toMatch(/let bakedLight = gExtrasTexel\.r > 0\.45/);
        expect(deferred).toMatch(/i32\(round\(gExtrasTexel\.x \* 255\.0\)\) & 127/);
        // It takes the volumes' place and keeps their share of the fill (none under an additive volume).
        expect(deferred).toMatch(/if \(bakedLight\) \{ gi = vec4<f32>\(max\(emissiveAO\.rgb, vec3<f32>\(0\.0\)\) \* u_lighting\.u_preExposure, gi\.a\); \}/);
    });
});
