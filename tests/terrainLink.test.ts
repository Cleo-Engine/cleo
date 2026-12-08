import { describe, expect, it, beforeAll } from 'vitest';
import { setGLContext } from '../src/graphics/rhi/webgl2/glContext';
import { WebGL2Device } from '../src/graphics/rhi/webgl2/webgl2Device';
import { setDevice } from '../src/graphics/rhi/deviceHandle';
import { Terrain } from '../src/terrain/terrain';
import { decodeSparseDelta, encodeSparseDelta, resampleGrid } from '../src/terrain/terrainLink';
import { defaultBlendRule } from '../src/terrain/terrainLayers';
import { Material, TerrainMaterial } from '../src/graphics/material';

/**
 * A landscape linked to a Landscape Geometry asset keeps what was sculpted and painted on it as a difference from the
 * asset's shape, stored sparse: so an untouched landscape stores nothing, a reload measures its edits again from the
 * same base, and a new revision of the asset is taken in with the edits kept on top.
 */

beforeAll(() => {
    let n = 0;
    const constants: Record<string, number> = {
        UNSIGNED_SHORT: 0x1403, UNSIGNED_INT: 0x1405, ARRAY_BUFFER: 0x8892,
        ELEMENT_ARRAY_BUFFER: 0x8893, STATIC_DRAW: 0x88e4, FLOAT: 0x1406, TRIANGLES: 0x0004,
    };
    const objects = new Set(['createVertexArray', 'createBuffer', 'createTexture']);
    const gl = new Proxy({}, {
        get: (_t, key: string) => (key in constants ? constants[key]
            : objects.has(key) ? () => ({ id: ++n }) : () => undefined),
    });
    setGLContext(gl as any);
    setDevice(new WebGL2Device(gl as unknown as WebGL2RenderingContext));
});

const R = 65, M = 32;
const hill = (amp: number) => {
    const out = new Float32Array(R * R);
    for (let r = 0; r < R; r++) for (let c = 0; c < R; c++) out[r * R + c] = amp * Math.exp(-((c - 32) ** 2 + (r - 32) ** 2) / 300);
    return out;
};
const plane = (v: number) => new Uint8Array(M * M).fill(v);

function linked(base = hill(20)): Terrain {
    const t = new Terrain({ size: 128, resolution: R, chunkQuads: 16, maskResolution: M });
    const tm = TerrainMaterial.Create('basic', { color: [1, 1, 1] });
    tm.slots.push({ id: 'sand', name: 'Sand', material: Material.Basic({ color: [0.8, 0.7, 0.5] }), surfaceMaterialId: null,
                    tiling: 10, rule: defaultBlendRule(), allowFoliage: false, manual: true });
    t.layerStack.setBase(tm);
    t.setHeights(base);
    t.layerStack.writeChannel('sand', plane(100), M);
    t.setGeometryLink({ geometryId: 'geo', revision: 1, base: Float32Array.from(base), baseMasks: new Map([['sand', plane(100)]]) });
    return t;
}
const sand = (t: Terrain) => t.layerStack.masks.readPatch(t.layerStack.slotChannel('sand')!, t.layerStack.masks.fullRegion()).data;

describe('sparse differences', () => {
    it('round-trip within 16 bits of each tile\'s range, and store nothing for nothing', () => {
        const d = new Float32Array(100 * 100);
        d[50 * 100 + 50] = 2.5; d[51 * 100 + 50] = -1.25;
        const enc = encodeSparseDelta(d, 100, 1e-4, 32)!;
        expect(enc.tiles).toEqual([1 * 4 + 1]);
        const back = decodeSparseDelta(enc, 100);
        for (let i = 0; i < d.length; i++) expect(back[i]).toBeCloseTo(d[i], 3);
        expect(encodeSparseDelta(new Float32Array(100 * 100).fill(1e-5), 100, 1e-4)).toBeNull();
        expect(decodeSparseDelta(null, 10).every(v => v === 0)).toBe(true);
    });

    it('resample vertex grids edge to edge', () => {
        const g = resampleGrid([0, 1, 2, 3], 2, 3);
        expect(Array.from(g)).toEqual([0, 0.5, 1, 1, 1.5, 2, 2, 2.5, 3]);
    });
});

describe('a linked landscape', () => {
    it('saves no edits when it is the asset\'s shape, through a save and a load', () => {
        const t = linked();
        const json = JSON.parse(JSON.stringify(t.serialize()));
        expect(json.link).toMatchObject({ landscapeGeometryId: 'geo', revision: 1, maskSlots: ['sand'] });
        expect(json.link.heightDelta).toBeUndefined();
        expect(json.link.maskDelta).toBeUndefined();
        const back = Terrain.deserialize(json);
        expect(back.geometryLink?.geometryId).toBe('geo');
        const again = JSON.parse(JSON.stringify(back.serialize()));
        expect(again.link.heightDelta).toBeUndefined();
    });

    it('saves only the sculpted tiles, and measures them from the same base after a load', () => {
        const t = linked();
        const h = Float32Array.from(t.heights);
        h[10 * R + 10] += 3;
        t.setHeights(h);
        const mask = sand(t); mask[5] = 220;
        t.layerStack.writeChannel('sand', mask, M);
        const json = JSON.parse(JSON.stringify(t.serialize()));
        expect(json.link.heightDelta.tiles).toEqual([0]);
        expect(json.link.maskDelta.sand.tiles).toEqual([0]);
        const back = Terrain.deserialize(json);
        const delta = back.geometryHeightDelta()!;
        expect(delta[10 * R + 10]).toBeCloseTo(3, 2);
        expect(Math.abs(delta[40 * R + 40])).toBeLessThan(1e-3);
        expect(back.geometryLink!.baseMasks.get('sand')![5]).toBe(100);
    });

    it('takes a new revision of the asset with its own edits on top', () => {
        const t = linked();
        const h = Float32Array.from(t.heights);
        h[10 * R + 10] += 3;
        t.setHeights(h);
        const mask = sand(t); mask[5] = 220;
        t.layerStack.writeChannel('sand', mask, M);
        const taller = hill(40);
        t.rebaseGeometry({ revision: 2, base: taller, baseMasks: new Map([['sand', plane(50)]]) });
        expect(t.heights[32 * R + 32]).toBeCloseTo(40, 3);
        expect(t.heights[10 * R + 10]).toBeCloseTo(taller[10 * R + 10] + 3, 3);
        expect(sand(t)[5]).toBe(170);
        expect(sand(t)[6]).toBe(50);
        expect(t.geometryLink!.revision).toBe(2);
        expect(t.serialize().link.revision).toBe(2);
    });

    it('saves exactly as before when it follows no asset', () => {
        const t = new Terrain({ size: 128, resolution: R, chunkQuads: 16 });
        expect('link' in t.serialize()).toBe(false);
    });
});
