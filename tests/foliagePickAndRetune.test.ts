import { describe, expect, it, beforeAll } from 'vitest';
import { setGLContext } from '../src/graphics/rhi/webgl2/glContext';
import { WebGL2Device } from '../src/graphics/rhi/webgl2/webgl2Device';
import { setDevice } from '../src/graphics/rhi/deviceHandle';
import { Terrain } from '../src/terrain/terrain';
import { FoliageLayer } from '../src/terrain/foliage';
import { Model } from '../src/graphics/model';
import { Geometry } from '../src/core/geometry';
import { Material, TerrainMaterial, TerrainFoliageRule, TerrainMaterialSlot } from '../src/graphics/material';
import { defaultBlendRule } from '../src/terrain/terrainLayers';

// Studio's right-click on a plant in Landscape mode: which instance a ray picks (Terrain.pickFoliage), and the
// popup's density, which thins or thickens a layer where it stands instead of re-scattering the landscape
// (Terrain.retuneFoliageDensity).

beforeAll(() => {
    let n = 0;
    const constants: Record<string, number> = {
        UNSIGNED_SHORT: 0x1403, UNSIGNED_INT: 0x1405, ARRAY_BUFFER: 0x8892,
        ELEMENT_ARRAY_BUFFER: 0x8893, STATIC_DRAW: 0x88e4, FLOAT: 0x1406, TRIANGLES: 0x0004,
    };
    const objects = new Set(['createVertexArray', 'createBuffer', 'createTexture']);
    const gl = new Proxy({}, {
        get: (_t, key: string) => (key in constants ? constants[key]
            : objects.has(key) ? () => ({ id: ++n })
            : () => undefined),
    });
    setGLContext(gl as any);
    setDevice(new WebGL2Device(gl as unknown as WebGL2RenderingContext));
});

/** A 2 m wide, 4 m tall box-ish "tree" standing on its base. */
const treeJson = () => new Model(new Geometry(
    [[-1, 0, -1], [1, 0, -1], [1, 4, 1], [-1, 4, 1]], [[0, 0, 1], [0, 0, 1], [0, 0, 1], [0, 0, 1]],
    [[0, 0], [1, 0], [1, 1], [0, 1]], [], [], [0, 1, 2, 0, 2, 3],
), Material.Basic({ color: [1, 1, 1] })).serialize();

const rule = (name: string, id: string, density = 0.05): TerrainFoliageRule =>
    ({ kind: 'mesh', id, name, models: [treeJson()], density, minScale: 1, maxScale: 1 } as TerrainFoliageRule);

const slot = (id: string): TerrainMaterialSlot => ({
    id, name: id, material: Material.Basic({ color: [0.5, 0.4, 0.3] }), surfaceMaterialId: null, tiling: 20,
    rule: defaultBlendRule(), allowFoliage: true, manual: true,
});

/** A flat 64 m landscape: grass everywhere with the trees on it, a road disc at (16, 0) that keeps them off. */
function landscape(): { terrain: Terrain; layer: FoliageLayer } {
    const terrain = new Terrain({ size: 64, resolution: 65 });
    const tm = TerrainMaterial.Create('basic', {});
    tm.slots.push(slot('grass'), slot('road'));
    tm.slots[0].foliageInclude = [rule('oak', 'oak-1')];
    terrain.layerStack.setBase(tm);
    terrain.layerStack.fillMask('grass', 1);
    terrain.layerStack.paint('road', { brush: { x: 16, z: 0, radius: 8, falloff: 0 }, amount: 1, target: 1 } as any);
    // Placed by hand, the way a region is authored: a row of trees, nothing elsewhere.
    terrain.refreshFoliagePrototypes({ scatterNewRules: false });
    const layer = FoliageLayer.fromRule(tm.slots[0].foliageInclude![0]);
    (terrain as any)._foliageByKey.set(layer.key, layer);
    (terrain as any)._adoptFoliage(layer);
    for (let i = 0; i < 40; i++) layer.pushInstance(-20 + (i % 10) * 3, 0, -20 + Math.floor(i / 10) * 3, 0, 1);
    layer.commit();
    return { terrain, layer };
}

describe('picking a plant', () => {
    it('picks the tree the ray enters, as it stands, and not one behind it', () => {
        const { terrain, layer } = landscape();
        // From the side at trunk height, along +X through the first row (z = -20): the first tree is at x = -20.
        const hit = terrain.pickFoliage([-40, 2, -20], [1, 0, 0]);
        expect(hit?.layer).toBe(layer);
        const rec: number[] = [];
        layer.instanceAt(hit!.index, rec);
        expect([rec[0], rec[2]]).toEqual([-20, -20]);
        expect(hit!.distance).toBeCloseTo(19, 0); // entered the box's near face (half width 1)
    });

    it('picks from above through the crown, and misses open ground', () => {
        const { terrain } = landscape();
        const hit = terrain.pickFoliage([-14.2, 30, -17.1], [0, -1, 0]);
        expect(hit).not.toBeNull();
        expect(terrain.pickFoliage([10, 30, 20], [0, -1, 0])).toBeNull();
    });

    it('falls back to the plant standing nearest the ground hit', () => {
        const { terrain } = landscape();
        // Straight down in the 1 m gap between two trees (bases at x = -20 and -17), 1.5 m from either base.
        expect(terrain.pickFoliage([-18.5, 30, -20], [0, -1, 0], { nearRadius: 2.5 })).not.toBeNull();
        expect(terrain.pickFoliage([-18.5, 30, -20], [0, -1, 0], { nearRadius: 0.1 })).toBeNull();
    });

    it('ignores what is not drawn: thinned out, or past the cull distance', () => {
        const { terrain, layer } = landscape();
        layer.cullDistance = 5;
        expect(terrain.pickFoliage([-40, 2, -20], [1, 0, 0], { nearRadius: 0 })).toBeNull();
        layer.cullDistance = 0;
        layer.densityScale = 0;
        expect(terrain.pickFoliage([-40, 2, -20], [1, 0, 0], { nearRadius: 0 })).toBeNull();
    });
});

describe('density in place', () => {
    it('thins to a share of the plants, the same subset every time, and ratio 1 is the baseline', () => {
        const { terrain, layer } = landscape();
        const baseline = layer.instanceRecords();
        terrain.retuneFoliageDensity(layer, baseline, 0.5);
        const half = layer.instanceRecords();
        expect(layer.count).toBeGreaterThan(8);
        expect(layer.count).toBeLessThan(32);
        // Every kept one stands where it stood.
        for (let i = 0; i < half.length; i += 5)
            expect(baseline.some((_, j) => j % 5 === 0 && baseline[j] === half[i] && baseline[j + 2] === half[i + 2])).toBe(true);
        terrain.retuneFoliageDensity(layer, baseline, 0.25);
        expect(layer.count).toBeLessThanOrEqual(half.length / 5);
        terrain.retuneFoliageDensity(layer, baseline, 0.5);
        expect(layer.instanceRecords()).toEqual(half);
        terrain.retuneFoliageDensity(layer, baseline, 1);
        expect(layer.instanceRecords()).toEqual(baseline);
    });

    it('thickens near where the plants already grow, never where the rule may not', () => {
        const { terrain, layer } = landscape();
        const baseline = layer.instanceRecords();
        terrain.retuneFoliageDensity(layer, baseline, 2);
        expect(layer.count).toBeGreaterThan(60);
        const all = layer.instanceRecords();
        expect(all.slice(0, baseline.length)).toEqual(baseline);
        for (let i = baseline.length; i < all.length; i += 5) {
            // Near the hand-placed block (x, z in -20..7 and -20..-11), not scattered over the landscape.
            expect(all[i]).toBeGreaterThan(-28);
            expect(all[i]).toBeLessThan(15);
            expect(all[i + 2]).toBeGreaterThan(-28);
            expect(all[i + 2]).toBeLessThan(-3);
            // Off the road.
            expect(Math.hypot(all[i] - 16, all[i + 2])).toBeGreaterThan(8);
        }
        // A higher ratio adds to the same twins.
        terrain.retuneFoliageDensity(layer, baseline, 3);
        expect(layer.instanceRecords().slice(0, all.length)).toEqual(all);
    });

    it('never grows past the road a plant may not stand on', () => {
        const { terrain, layer } = landscape();
        layer.setInstances([14, 0, 0, 0, 1, 18, 0, 0, 0, 1]); // two on the road (hand-placed anyway)
        terrain.retuneFoliageDensity(layer, layer.instanceRecords(), 4);
        const all = layer.instanceRecords();
        for (let i = 10; i < all.length; i += 5) expect(Math.hypot(all[i] - 16, all[i + 2])).toBeGreaterThan(8);
    });
});
