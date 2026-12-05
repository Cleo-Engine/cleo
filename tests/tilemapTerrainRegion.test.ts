import { describe, it, expect } from 'vitest';
import { Tilemap } from '../src/graphics/tilemap/tilemap';
import { Tileset } from '../src/graphics/tilemap/tileset';

// Painting a terrain over many cells at once resolves them against the finished shape, as painting them one by one
// would; and a re-sliced tileset's new numbers can be laid over a layer's cells, keeping their turns and tints.

// An 'edge' terrain: the mask is N=1, E=2, S=4, W=8. Tiles 0..15 are the 16 masks; tile 20 is plain.
function setup() {
    const ts = new Tileset({ id: 'ts', textureId: 'a', imageWidth: 64, imageHeight: 64, tileWidth: 8, tileHeight: 8, columns: 8, rows: 8 });
    const tiles: Record<number, number[]> = {};
    for (let m = 0; m < 16; m++) { tiles[m] = [m]; ts.setMeta(m, { terrain: { id: 1, mask: m } }); }
    ts.terrains.push({ id: 1, name: 'grass', kind: 'edge', tiles });
    const tm = new Tilemap({ kind: 'orthogonal', cellWidth: 1, cellHeight: 1 });
    tm.registerTileset(ts);
    tm.addLayer({ name: 'Ground', tilesetId: 'ts' });
    tm.addLayer({ name: 'Other', tilesetId: 'ts' });
    return tm;
}
const at = (tm: Tilemap, c: number, r: number, layer = 0) => tm.getTile(layer, c, r)?.tileIndex ?? -1;
const rect = (c0: number, r0: number, c1: number, r1: number) => {
    const out: [number, number][] = [];
    for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) out.push([c, r]);
    return out;
};

describe('paintTerrainRegion', () => {
    it('joins a block up the same as painting it cell by cell', () => {
        const a = setup(), b = setup();
        const cells = rect(0, 0, 3, 2);
        a.paintTerrainRegion(0, cells, 1);
        for (const [c, r] of cells) b.applyAutoTile(0, c, r, 1);
        for (const [c, r] of rect(-1, -1, 4, 3)) expect(at(a, c, r), `${c},${r}`).toBe(at(b, c, r));
        // The middle of the block has all four sides.
        expect(at(a, 1, 1)).toBe(15);
    });

    it('re-resolves the terrain already beside the region, and leaves plain tiles alone', () => {
        const tm = setup();
        tm.applyAutoTile(0, 0, 0, 1);
        tm.setTile(0, 3, 0, 20);
        tm.paintTerrainRegion(0, [[1, 0], [2, 0]], 1);
        expect([0, 1, 2, 3].map(c => at(tm, c, 0))).toEqual([2, 10, 8, 20]);
    });

    it('is one recorded edit, and a no-op without the terrain or the cells', () => {
        const tm = setup();
        const { edits } = tm.recordEdits(() => tm.paintTerrainRegion(0, rect(0, 0, 1, 0), 1));
        expect(edits.length).toBeGreaterThanOrEqual(2);
        tm.paintTerrainRegion(0, rect(5, 5, 6, 6), 99);
        tm.paintTerrainRegion(0, [], 1);
        expect(at(tm, 5, 5)).toBe(-1);
    });
});

describe('remapLayerTiles', () => {
    it('moves every cell to its tile’s new number, keeping its turn and tint', () => {
        const tm = setup();
        tm.setTile(0, 0, 0, 1, { flipX: true, rot90: true });
        tm.setTile(0, 40, -7, 2); // another chunk
        tm.setTint(0, 0, 0, 0xff0000ff);
        tm.setTile(1, 0, 0, 1);
        const remap = [0, 5, 6];
        expect(tm.remapLayerTiles(0, remap)).toBe(2);
        expect(tm.getTile(0, 0, 0)).toEqual({ tileIndex: 5, flipX: true, flipY: false, rot90: true });
        expect(tm.layers[0].getTint(0, 0)).toBe(0xff0000ff);
        expect(at(tm, 40, -7)).toBe(6);
        expect(at(tm, 0, 0, 1)).toBe(1); // only the layer asked
    });

    it('clears a cell whose tile is gone, or past the remap’s end', () => {
        const tm = setup();
        tm.setTile(0, 0, 0, 1);
        tm.setTile(0, 1, 0, 9);
        tm.setTile(0, 2, 0, 0);
        expect(tm.remapLayerTiles(0, [0, -1])).toBe(2);
        expect([0, 1, 2].map(c => at(tm, c, 0))).toEqual([-1, -1, 0]);
    });

    it('is undoable as one recorded edit, and changes nothing for the identity', () => {
        const tm = setup();
        tm.setTile(0, 0, 0, 1);
        expect(tm.remapLayerTiles(0, [0, 1, 2])).toBe(0);
        const { edits } = tm.recordEdits(() => tm.remapLayerTiles(0, [0, 3]));
        expect(edits).toHaveLength(1);
        expect(tm.remapLayerTiles(7, [0])).toBe(0);
    });
});
