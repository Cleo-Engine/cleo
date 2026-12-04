import { describe, it, expect } from 'vitest';
import { Tilemap } from '../src/graphics/tilemap/tilemap';
import { TilemapLayer } from '../src/graphics/tilemap/tilemapLayer';
import { cellTile } from '../src/graphics/tilemap/chunk';

// A tile layer is named by a stable id, so Studio's undo finds the right layer after layers are added, removed or
// reordered; and a layer stack can be put back as it was, in place.

function map(): Tilemap {
    const tm = new Tilemap({ kind: 'orthogonal', cellWidth: 1, cellHeight: 1 });
    tm.addLayer({ name: 'Ground' });
    tm.addLayer({ name: 'Walls' });
    tm.addLayer({ name: 'Decor' });
    return tm;
}

const names = (tm: Tilemap) => tm.layers.map(l => l.cfg.name);

describe('tile layer ids', () => {
    it('gives every layer an id, unique in its map, and keeps it through a save and a load', () => {
        const tm = map();
        const ids = tm.layers.map(l => l.cfg.id);
        expect(new Set(ids).size).toBe(3);
        for (const id of ids) expect(id).toMatch(/^l_[0-9a-z]+$/);
        const back = Tilemap.deserialize(JSON.parse(JSON.stringify(tm.serialize())));
        expect(back.layers.map(l => l.cfg.id)).toEqual(ids);
        expect(back.layerIndexById(ids[2])).toBe(2);
        expect(back.layerById(ids[1])?.cfg.name).toBe('Walls');
        expect(back.layerIndexById('l_missing')).toBe(-1);
    });

    it('gives ids to a map saved without them, and new ids to duplicates', () => {
        const json = map().serialize();
        for (const l of json.layers) delete l.id;
        json.layers[2].id = 'l_same';
        json.layers[1].id = 'l_same';
        const back = Tilemap.deserialize(json);
        const ids = back.layers.map(l => l.cfg.id);
        expect(new Set(ids).size).toBe(3);
        expect(ids.every(id => id.startsWith('l_'))).toBe(true);
    });

    it('keeps the cells out of a parsed layer\'s settings, and writes a lock only when set', () => {
        const tm = map();
        tm.setTile(0, 1, 1, 3);
        const layer = TilemapLayer.parse(tm.layers[0].serialize());
        expect((layer.cfg as any).chunks).toBeUndefined();
        expect(cellTile(layer.get(1, 1))).toBe(3);
        expect('locked' in tm.layers[0].serialize()).toBe(false);
        tm.layers[0].cfg.locked = true;
        expect(tm.layers[0].serialize().locked).toBe(true);
    });

    it('keeps the entity layer on the same layer when layers move or one below it goes', () => {
        const tm = map();
        tm.entityLayer = 1; // Walls
        tm.moveLayer(1, 2);
        expect(names(tm)).toEqual(['Ground', 'Decor', 'Walls']);
        expect(tm.layers[tm.entityLayer].cfg.name).toBe('Walls');
        tm.removeLayer(0);
        expect(tm.layers[tm.entityLayer].cfg.name).toBe('Walls');
    });

    it('replays a stroke onto the layer named, wherever it now is', () => {
        const tm = map();
        const { edits } = tm.recordEdits(() => tm.setTile(1, 4, 4, 7));
        const wallsId = tm.layers[1].cfg.id;
        tm.applyEdits(edits, true);
        tm.moveLayer(1, 0); // Walls is now first
        tm.applyEdits(edits, false, tm.layerIndexById(wallsId));
        expect(cellTile(tm.layerById(wallsId)!.get(4, 4))).toBe(7);
        expect(cellTile(tm.layers[1].get(4, 4))).toBe(-1);
    });
});

describe('layer snapshots', () => {
    it('puts back settings and order without touching the cells when taken without them', () => {
        const tm = map();
        tm.setTile(0, 0, 0, 5);
        const ground = tm.layers[0];
        const before = tm.snapshotLayers();
        ground.cfg.name = 'Renamed';
        ground.cfg.opacity = 0.5;
        tm.moveLayer(0, 2);
        tm.setTile(2, 1, 0, 6); // a stroke after the snapshot: a settings undo leaves it
        tm.restoreLayers(before);
        expect(names(tm)).toEqual(['Ground', 'Walls', 'Decor']);
        expect(tm.layers[0]).toBe(ground);
        expect(ground.cfg.opacity).toBe(1);
        expect(cellTile(ground.get(1, 0))).toBe(6);
    });

    it('brings a removed layer back with its cells and tints, and drops an added one', () => {
        const tm = map();
        tm.setTile(1, 2, 3, 9);
        tm.setTint(1, 2, 3, 0xff0000ff);
        tm.entityLayer = 1;
        const before = tm.snapshotLayers(true);
        tm.removeLayer(1);
        tm.addLayer({ name: 'Extra' });
        expect(names(tm)).toEqual(['Ground', 'Decor', 'Extra']);
        tm.restoreLayers(before);
        expect(names(tm)).toEqual(['Ground', 'Walls', 'Decor']);
        expect(cellTile(tm.layers[1].get(2, 3))).toBe(9);
        expect(tm.layers[1].getTint(2, 3)).toBe(0xff0000ff);
        expect(tm.layers[1].tileCount).toBe(1);
        expect(tm.entityLayer).toBe(1);
    });

    it('copies what it keeps, so later edits never reach into a snapshot', () => {
        const tm = map();
        tm.setTile(0, 0, 0, 1);
        const snap = tm.snapshotLayers(true);
        tm.setTile(0, 0, 0, 2);
        tm.layers[0].cfg.parallax[0] = 0.5;
        tm.restoreLayers(snap);
        expect(cellTile(tm.layers[0].get(0, 0))).toBe(1);
        expect(tm.layers[0].cfg.parallax).toEqual([1, 1]);
        // And the restored settings are the map's own copy, not the snapshot's.
        tm.layers[0].cfg.parallax[1] = 0.25;
        tm.restoreLayers(snap);
        expect(tm.layers[0].cfg.parallax).toEqual([1, 1]);
    });

    it('dims a layer for Studio by rebuilding only when the value changes', () => {
        const tm = map();
        tm.setTile(0, 0, 0, 1);
        const layer = tm.layers[0];
        for (const c of layer.chunks.values()) c.meshDirty = false;
        layer.setEditorAlpha(1);
        expect([...layer.chunks.values()].some(c => c.meshDirty)).toBe(false);
        layer.setEditorAlpha(0.35);
        expect([...layer.chunks.values()].every(c => c.meshDirty)).toBe(true);
        // Studio-only, so never saved.
        expect(JSON.stringify(layer.serialize())).not.toContain('editor');
    });
});
