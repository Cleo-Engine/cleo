// Tile stamps: one map's painted cells laid onto another, as a brush lays a block. What a tilemap inside a template
// does to the scene's own map (the host) when the template is placed: Studio previews it, a build bakes it in, and a
// copy spawned while the application runs (TileStampNode) writes it then. One function, so the three agree.
//
// The stamp is laid cell for cell: its cell (c, r) lands on the host's cell (anchor + c, anchor + r), whatever its own
// cell size or grid kind, so a house drawn on any grid fits the map it is placed on.

import { CELL_EMPTY, CHUNK_SIZE, chunkCoord } from './chunk';
import type { Tilemap } from './tilemap';
import type { TilemapLayer, TilemapLayerConfig } from './tilemapLayer';

/** How far over a companion layer sits from the layer it shares a name with, so the two never z-fight. */
const COMPANION_Z = 0.001;

/** A layer name as stamps match it: trimmed, case ignored. */
export function stampLayerKey(name: string | null | undefined): string {
    return (name ?? '').trim().toLowerCase();
}

/**
 * The host cell the stamp's cell (0, 0) lands on: the one under that cell's world centre. Both maps' origins must
 * already be their nodes' world positions (`Tilemap.setOrigin`).
 */
export function stampAnchor(host: Tilemap, stamp: Tilemap): [number, number] {
    const [x, y] = stamp.cellToWorld(0, 0);
    return host.worldToCell(x, y);
}

/** What one stamp layer writes to: the host layer that takes its cells, and whether it was added for it. */
export interface StampLayerTarget {
    /** The stamp layer's index on the stamp. */
    stampLayer: number;
    /** The host layer's id. */
    hostLayerId: string;
    /** The host had no layer with this name and tileset, so one was added. */
    added: boolean;
}

/**
 * The host layer a stamp layer writes into, made when the host has none: the layer with the same name and tileset;
 * else a companion over the first layer with the name, in its band and with its settings but the stamp's tileset; else
 * a copy of the stamp layer's own settings, at the end of the stack.
 */
export function matchStampLayer(host: Tilemap, stamp: Tilemap, stampLayer: number): { layer: TilemapLayer; added: boolean } {
    const src = stamp.layers[stampLayer];
    const key = stampLayerKey(src.cfg.name);
    const tilesetId = src.cfg.tilesetId;
    const named = host.layers.filter(l => stampLayerKey(l.cfg.name) === key);
    const same = named.find(l => l.cfg.tilesetId === tilesetId);
    if (same) return { layer: same, added: false };

    const tileset = stamp.tilesetById(tilesetId);
    if (tileset && !host.tilesetById(tileset.id)) host.registerTileset(tileset);

    const base = named[0];
    const cfg: Partial<TilemapLayerConfig> = base
        ? { ...base.cfg, id: '', locked: undefined, tilesetId, zOffset: base.cfg.zOffset + COMPANION_Z,
            parallax: [base.cfg.parallax[0], base.cfg.parallax[1]] }
        : { ...src.cfg, id: '', locked: undefined, parallax: [src.cfg.parallax[0], src.cfg.parallax[1]] };
    const layer = host.addLayer(cfg);
    // A companion goes right over the layer it shares a name with, so it draws after it in their band.
    if (base) host.moveLayer(host.layers.length - 1, host.layers.indexOf(base) + 1);
    return { layer, added: true };
}

/**
 * Lay `stamp`'s painted cells onto `host` at `anchor` (see {@link stampAnchor}). For each stamp layer with cells:
 * every host layer with its name loses its cells under the stamp's, and the matching layer ({@link matchStampLayer})
 * takes the stamp's cells with their turns and tints. An empty stamp cell leaves the host's tile as it is. The writes
 * go through the map's own write path, so meshes, colliders and the 2D physics' view of the map follow at once.
 * Returns where each stamp layer went.
 */
export function stampInto(host: Tilemap, stamp: Tilemap, anchor: readonly [number, number]): StampLayerTarget[] {
    const [ac, ar] = anchor;
    const targets: StampLayerTarget[] = [];
    host.beginEdit();
    try {
        for (let s = 0; s < stamp.layers.length; s++) {
            const src = stamp.layers[s];
            if (src.tileCount === 0) continue;
            const { layer: target, added } = matchStampLayer(host, stamp, s);
            const key = stampLayerKey(src.cfg.name);
            // Indices taken after the match: adding a layer may have moved the others.
            const erase: number[] = [];
            host.layers.forEach((l, i) => { if (l !== target && stampLayerKey(l.cfg.name) === key) erase.push(i); });
            const t = host.layers.indexOf(target);

            for (const chunk of src.chunks.values()) {
                if (chunk.count === 0) continue;
                for (let i = 0; i < chunk.cells.length; i++) {
                    const packed = chunk.cells[i];
                    if (packed === CELL_EMPTY) continue;
                    const c = chunk.cx * CHUNK_SIZE + (i % CHUNK_SIZE) + ac;
                    const r = chunk.cy * CHUNK_SIZE + Math.floor(i / CHUNK_SIZE) + ar;
                    for (const e of erase) host.eraseTile(e, c, r);
                    host.setPacked(t, c, r, packed);
                    host.setTint(t, c, r, chunk.tint ? chunk.tint[i] : 0);
                }
            }
            targets.push({ stampLayer: s, hostLayerId: target.cfg.id, added });
        }
    } finally {
        host.endEdit();
    }
    return targets;
}

/** The chunks (as cx, cy pairs) of the host cells a stamp at `anchor` covers, on any layer. */
export function stampedChunks(stamp: Tilemap, anchor: readonly [number, number]): [number, number][] {
    const [ac, ar] = anchor;
    const seen = new Set<string>();
    const out: [number, number][] = [];
    for (const layer of stamp.layers) {
        for (const chunk of layer.chunks.values()) {
            if (chunk.count === 0) continue;
            for (let i = 0; i < chunk.cells.length; i++) {
                if (chunk.cells[i] === CELL_EMPTY) continue;
                const cx = chunkCoord(chunk.cx * CHUNK_SIZE + (i % CHUNK_SIZE) + ac);
                const cy = chunkCoord(chunk.cy * CHUNK_SIZE + Math.floor(i / CHUNK_SIZE) + ar);
                const k = `${cx},${cy}`;
                if (seen.has(k)) continue;
                seen.add(k);
                out.push([cx, cy]);
            }
        }
    }
    return out;
}

/** Whether the stamp has a painted cell at host cell (col, row) when laid at `anchor`. */
export function stampCovers(stamp: Tilemap, anchor: readonly [number, number], col: number, row: number): boolean {
    const c = col - anchor[0], r = row - anchor[1];
    for (const layer of stamp.layers) {
        if (!layer.cfg.visible) continue;
        if (layer.get(c, r) !== CELL_EMPTY) return true;
    }
    return false;
}
