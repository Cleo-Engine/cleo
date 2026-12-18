import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import './helpers/features';
import { CleoEngine } from '../src/core/engine';
import { Scene } from '../src/core/scene/scene';
import { TilemapNode } from '../src/core/scene/nodes/tilemapNode';
import { TileStampNode } from '../src/core/scene/nodes/tileStampNode';
import { parseNodeJson } from '../src/core/scene/nodes/parseNodeJson';
import { registerTemplates, clearTemplates } from '../src/core/scene/templates';
import { Tilemap } from '../src/graphics/tilemap/tilemap';
import { Tileset } from '../src/graphics/tilemap/tileset';
import { cellFlipX, cellRot90, cellTile, packCell } from '../src/graphics/tilemap/chunk';
import { stampAnchor, stampInto, stampCovers, stampedChunks } from '../src/graphics/tilemap/stamp';

// A tilemap inside a template is a stamp: its painted cells replace the scene's own map's cells on the layers with
// the same name, cell for cell from where its cell (0, 0) lands, the empty ones leaving the map's tiles alone.

function tileset(id: string): Tileset {
    const ts = new Tileset({ id, textureId: `${id}.png`, imageWidth: 64, imageHeight: 64, tileWidth: 16, tileHeight: 16, columns: 4, rows: 4 });
    ts.setMeta(5, { solid: true });
    return ts;
}

/** The scene's map: grass everywhere on Ground (tile 1), nothing on Walls, a Collision layer. */
function hostMap(): Tilemap {
    const tm = new Tilemap({ kind: 'orthogonal', cellWidth: 1, cellHeight: 1 });
    tm.registerTileset(tileset('world'));
    tm.addLayer({ name: 'Ground', tilesetId: 'world', order: 0 });
    tm.addLayer({ name: 'Walls', tilesetId: 'world', order: 1 });
    tm.addLayer({ name: 'Collision', tilesetId: 'world', order: 2, collision: true });
    tm.fillRect(0, -10, -10, 10, 10, 1);
    return tm;
}

/** A 3 x 2 house: floor (tile 2) on Ground, a wall row (tile 3, the middle one flipped) on Walls. */
function houseMap(cell = 1): Tilemap {
    const tm = new Tilemap({ kind: 'orthogonal', cellWidth: cell, cellHeight: cell });
    tm.registerTileset(tileset('world'));
    tm.addLayer({ name: 'ground', tilesetId: 'world' });
    tm.addLayer({ name: ' Walls ', tilesetId: 'world' });
    tm.fillRect(0, 0, 0, 2, 1, 2);
    tm.setTile(1, 0, 0, 3);
    tm.setTile(1, 1, 0, 3, { flipX: true, rot90: true });
    tm.setTile(1, 2, 0, 3);
    tm.setTint(1, 2, 0, 0xff0000ff);
    return tm;
}

const tile = (tm: Tilemap, layer: number, c: number, r: number) => cellTile(tm.getPacked(layer, c, r));

describe('stamping a tilemap onto another', () => {
    it('anchors at the host cell under the stamp cell (0, 0), whatever the stamp grid', () => {
        const host = hostMap();
        const stamp = houseMap(0.25);
        expect(stampAnchor(host, stamp)).toEqual([0, 0]);
        stamp.setOrigin([4.1, 2.1, 0] as any);
        const [x, y] = stamp.cellToWorld(0, 0);
        expect(Math.abs(x - 4.1)).toBeLessThan(0.25);
        expect(Math.abs(y - 2.1)).toBeLessThan(0.25);
        expect(stampAnchor(host, stamp)).toEqual(host.worldToCell(x, y));
        // Its cells land one host cell each: the 3 x 2 house covers 3 x 2 host cells, though its own are a quarter.
        stampInto(host, stamp, stampAnchor(host, stamp));
        const [ac, ar] = stampAnchor(host, stamp);
        expect(tile(host, 0, ac + 2, ar + 1)).toBe(2);
        expect(tile(host, 0, ac + 3, ar + 1)).toBe(1);
    });

    it('replaces the same-named layers\' cells, cell for cell, and leaves the rest of the map alone', () => {
        const host = hostMap();
        const targets = stampInto(host, houseMap(), [4, 4]);
        expect(targets.map(t => t.added)).toEqual([false, false]);
        expect(tile(host, 0, 4, 4)).toBe(2);
        expect(tile(host, 0, 6, 5)).toBe(2);
        expect(tile(host, 0, 7, 4)).toBe(1); // past the house: grass
        expect(tile(host, 0, 3, 4)).toBe(1);
        expect(tile(host, 1, 5, 4)).toBe(3);
        expect(tile(host, 1, 5, 5)).toBe(-1); // the house's empty wall cells leave the map's (empty) cells
        expect(host.layers.length).toBe(3);
    });

    it('carries each cell\'s turn and tint', () => {
        const host = hostMap();
        stampInto(host, houseMap(), [0, 0]);
        const packed = host.getPacked(1, 1, 0);
        expect(cellFlipX(packed)).toBe(true);
        expect(cellRot90(packed)).toBe(true);
        expect(host.layers[1].getTint(2, 0)).toBe(0xff0000ff);
        expect(host.layers[1].getTint(0, 0)).toBe(0);
    });

    it('keeps the host tile where the stamp cell is empty, and a later stamp wins where two overlap', () => {
        const host = hostMap();
        stampInto(host, houseMap(), [0, 0]);
        const other = houseMap();
        other.fillRect(0, 0, 0, 2, 1, -1);
        other.setTile(0, 0, 0, 9);
        stampInto(host, other, [2, 0]);
        expect(tile(host, 0, 2, 0)).toBe(9);
        expect(tile(host, 0, 1, 0)).toBe(2);
        expect(tile(host, 0, 3, 1)).toBe(1);
    });

    it('adds a layer the host has no name for, and registers its tileset', () => {
        const host = hostMap();
        const stamp = houseMap();
        stamp.registerTileset(tileset('roofs'));
        const roof = stamp.addLayer({ name: 'Roof', tilesetId: 'roofs', order: 7 });
        stamp.setTile(stamp.layers.indexOf(roof), 1, 1, 4);
        const targets = stampInto(host, stamp, [0, 0]);
        expect(targets[2]).toMatchObject({ added: true });
        const i = host.layerIndexById(targets[2].hostLayerId);
        expect(host.layers[i].cfg).toMatchObject({ name: 'Roof', tilesetId: 'roofs', order: 7 });
        expect(host.tilesetById('roofs')).not.toBeNull();
        expect(tile(host, i, 1, 1)).toBe(4);
    });

    it('with another tileset, clears the same-named layer under it and paints a companion layer over it', () => {
        const host = hostMap();
        const stamp = new Tilemap({ kind: 'orthogonal', cellWidth: 1, cellHeight: 1 });
        stamp.registerTileset(tileset('town'));
        stamp.addLayer({ name: 'Ground', tilesetId: 'town' });
        stamp.setTile(0, 0, 0, 6);
        const [target] = stampInto(host, stamp, [1, 1]);
        expect(target.added).toBe(true);
        const ground = host.layers[0];
        expect(ground.get(1, 1)).toBe(0);
        expect(tile(host, 0, 2, 1)).toBe(1);
        const i = host.layerIndexById(target.hostLayerId);
        expect(i).toBe(1); // right over Ground
        expect(host.layers[i].cfg).toMatchObject({ name: 'Ground', tilesetId: 'town', order: ground.cfg.order });
        expect(host.layers[i].cfg.zOffset).toBeGreaterThan(ground.cfg.zOffset);
        expect(tile(host, i, 1, 1)).toBe(6);
        // A second stamp from that tileset finds the companion rather than adding another.
        expect(stampInto(host, stamp, [5, 5])[0]).toMatchObject({ added: false, hostLayerId: target.hostLayerId });
    });

    it('collides: a stamp on the Collision layer makes the host solid there, and moves its version', () => {
        const host = hostMap();
        const stamp = new Tilemap({ kind: 'orthogonal', cellWidth: 1, cellHeight: 1 });
        stamp.registerTileset(tileset('world'));
        stamp.addLayer({ name: 'Collision', tilesetId: 'world' });
        stamp.setTile(0, 0, 0, 0);
        const version = host.version;
        expect(host.isSolid(3, 3)).toBe(false);
        stampInto(host, stamp, [3, 3]);
        expect(host.isSolid(3, 3)).toBe(true);
        expect(host.version).toBeGreaterThan(version);
    });

    it('knows the chunks and the cells it covers', () => {
        const stamp = houseMap();
        expect(stampedChunks(stamp, [31, 0]).sort()).toEqual([[0, 0], [1, 0]]);
        expect(stampCovers(stamp, [10, 10], 12, 11)).toBe(true);
        expect(stampCovers(stamp, [10, 10], 13, 10)).toBe(false);
        expect(packCell(0)).not.toBe(0);
    });
});

describe('TileStampNode: a template\'s tilemap spawned while the application runs', () => {
    let authoring = false;
    beforeEach(() => { authoring = CleoEngine.authoringMode; CleoEngine.authoringMode = false; });
    afterEach(() => { CleoEngine.authoringMode = authoring; clearTemplates(); });

    const T = { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] };
    const houseTemplate = () => ({
        id: 'h-root', name: 'House', type: 'node', ...T, children: [
            { id: 'h-map', name: 'Tiles', type: 'tileStamp', ...T, children: [], tileStamp: houseMap().serialize() },
            { id: 'h-occ', name: 'Occluder', type: 'node', ...T, children: [] },
        ],
    });

    it('lays its tiles onto the scene\'s tilemap when a copy is made, and stays an empty node', () => {
        const scene = new Scene();
        scene.addNode(new TilemapNode('World', hostMap()));
        scene.start();
        registerTemplates([{ id: 'tpl-house', name: 'House', node: houseTemplate() }]);
        const made = scene.instantiate('House', { position: [2, 3, 0] })!;
        const stamp = made.children.find(c => c.name === 'Tiles') as TileStampNode;
        expect(stamp).toBeInstanceOf(TileStampNode);
        expect(stamp.pending).toBe(false);
        const host = [...scene.tilemaps][0].tilemap;
        expect(scene.tilemaps.size).toBe(1);
        // Cell for cell from the host cell under the copy's cell (0, 0).
        const probe = houseMap();
        probe.setOrigin([2, 3, 0] as any);
        const [c, r] = stampAnchor(host, probe);
        expect(tile(host, 0, c, r)).toBe(2);
        expect(tile(host, 1, c + 1, r)).toBe(3);
        expect(made.children.map(n => n.name)).toEqual(['Tiles', 'Occluder']);
    });

    it('shows its tiles as a tilemap of its own in a scene with none', () => {
        const scene = new Scene();
        scene.start();
        registerTemplates([{ id: 'tpl-house', name: 'House', node: houseTemplate() }]);
        const made = scene.instantiate('House')!;
        const stamp = made.children.find(c => c.name === 'Tiles') as TileStampNode;
        expect(stamp.children[0]).toBeInstanceOf(TilemapNode);
        expect(tile((stamp.children[0] as TilemapNode).tilemap, 0, 1, 1)).toBe(2);
    });

    it('never lays anything while the scene is edited, and round-trips its data until laid', () => {
        CleoEngine.authoringMode = true;
        const scene = new Scene();
        scene.addNode(new TilemapNode('World', hostMap()));
        parseNodeJson(scene.root, houseTemplate());
        const stamp = scene.getNodeById('h-map') as TileStampNode;
        expect(stamp.layStamp()).toBe(false);
        expect(stamp.pending).toBe(true);
        expect((stamp as any)._serializePayload().tileStamp.layers.length).toBe(2);
    });
});

describe('TilemapNode.stamp', () => {
    it('is on by default and saved only when off', () => {
        const node = new TilemapNode('Map', hostMap());
        expect(node.stamp).toBe(true);
        expect('stamp' in (node as any)._serializePayload()).toBe(false);
        node.stamp = false;
        const json = { id: 'm', name: 'Map', type: 'tilemap', ...(node as any)._serializePayload(), children: [] };
        expect(json.stamp).toBe(false);
        const scene = new Scene();
        parseNodeJson(scene.root, json);
        expect((scene.getNodeById('m') as TilemapNode).stamp).toBe(false);
    });
});
