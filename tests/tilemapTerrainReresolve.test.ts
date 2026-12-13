import { describe, it, expect } from 'vitest';
import { Tilemap } from '../src/graphics/tilemap/tilemap';
import { Tileset } from '../src/graphics/tilemap/tileset';

// Erasing a terrain tile (or painting a plain one over it) leaves its neighbours' edges facing a tile that is gone:
// re-resolving the cells around it joins the terrain up again, each neighbour by its own terrain's rules.

// An 'edge' terrain: the mask is N=1, E=2, S=4, W=8. Tiles 0..15 are the 16 masks; tile 20 is plain.
function setup() {
    const ts = new Tileset({ id: 'ts', textureId: 'a', imageWidth: 64, imageHeight: 64, tileWidth: 8, tileHeight: 8, columns: 8, rows: 8 });
    const tiles: Record<number, number[]> = {};
    for (let m = 0; m < 16; m++) { tiles[m] = [m]; ts.setMeta(m, { terrain: { id: 1, mask: m } }); }
    ts.terrains.push({ id: 1, name: 'grass', kind: 'edge', tiles });
    const tm = new Tilemap({ kind: 'orthogonal', cellWidth: 1, cellHeight: 1 });
    tm.registerTileset(ts);
    tm.addLayer({ name: 'Ground', tilesetId: 'ts' });
    return tm;
}
const row = (tm: Tilemap, cols: number[], r = 0) => cols.map(c => tm.getTile(0, c, r)?.tileIndex ?? -1);

describe('re-resolving a terrain around a changed cell', () => {
    it('closes the ends of a run when its middle is erased', () => {
        const tm = setup();
        for (const c of [0, 1, 2]) tm.applyAutoTile(0, c, 0, 1);
        // W end (E neighbour only), middle (E and W), E end (W only).
        expect(row(tm, [0, 1, 2])).toEqual([2, 10, 8]);
        tm.eraseTile(0, 1, 0);
        tm.reresolveTerrainAround(0, 1, 0);
        expect(row(tm, [0, 1, 2])).toEqual([0, -1, 0]);
    });

    it('treats a plain tile painted into the run as not of the terrain', () => {
        const tm = setup();
        for (const c of [0, 1]) tm.applyAutoTile(0, c, 0, 1);
        tm.setTile(0, 1, 0, 20);
        tm.reresolveTerrainAround(0, 1, 0);
        expect(row(tm, [0, 1])).toEqual([0, 20]);
    });

    it('records what it rewrites, and leaves a map with no terrains alone', () => {
        const tm = setup();
        for (const c of [0, 1]) tm.applyAutoTile(0, c, 0, 1);
        const { edits } = tm.recordEdits(() => { tm.eraseTile(0, 1, 0); tm.reresolveTerrainAround(0, 1, 0); });
        expect(edits.map(e => [e.col, e.row])).toEqual([[1, 0], [0, 0]]);
        tm.applyEdits(edits, true);
        expect(row(tm, [0, 1])).toEqual([2, 8]);

        const plain = new Tilemap({ kind: 'orthogonal', cellWidth: 1, cellHeight: 1 });
        plain.addLayer({ name: 'Ground' });
        plain.setTile(0, 0, 0, 3);
        expect(() => plain.reresolveTerrainAround(0, 1, 0)).not.toThrow();
        expect(plain.getTile(0, 0, 0)?.tileIndex).toBe(3);
    });
});
