// Which tiles a view draws: the map's square split in four, and each part again, while a tile's picture is coarser on
// screen than it should be. Near the camera the tiles are deep and small, far away they are few and wide.
//
// A tile is drawn OR split, never both, so no two tiles ever cover the same ground. And it is split only once all its
// visible parts can be drawn: until then it stays, so refining never opens a hole.

import { tileXOf, tileYOf, wrapTileX, MAX_MAP_ZOOM, tileMetres } from "./geo";
import { TILE_SEGMENTS } from "./mesh";

export interface TileRef { z: number; x: number; y: number }

/** A box in the map's frame. */
export interface TileBox { min: ArrayLike<number>; max: ArrayLike<number> }

/** A tile as one number (x and y below 2^22, z below 32): what every table of tiles is keyed by. */
export function tileKey(z: number, x: number, y: number): number {
    return (x * 4194304 + y) * 32 + z;
}

export interface TileView {
    /** The eye, in the map's frame. */
    eye: ArrayLike<number>;
    /** Pixels a length of 1 covers at distance 1 (perspective), or pixels per unit (orthographic). */
    projScale: number;
    orthographic: boolean;
    inView(box: TileBox): boolean;
}

export interface TileSelectOptions {
    latitude: number;
    longitude: number;
    /** How far round the place the map goes, metres. */
    radius: number;
    /** The zoom to start from (see {@link rootZoom}). */
    rootZoom: number;
    /** The deepest zoom the pictures have, and the deepest the heights still add shape at. */
    imageryZoom: number;
    shapeZoom: number;
    /** A tile's side in texels. */
    texels: number;
    /** Split while a texel covers more pixels than this, and, past the pictures' last zoom, while a grid square does. */
    texelPixels: number;
    squarePixels: number;
    /** The most tiles drawn. */
    maxTiles: number;
    box(z: number, x: number, y: number): TileBox;
    /** Whether the tile can be drawn now (its surface is built, or can be this frame). */
    ready(z: number, x: number, y: number): boolean;
}

export interface TileSelection {
    /** The tiles to draw. */
    draw: TileRef[];
    /** The tiles split on the way down: their pictures are wanted too, for when the view backs away. */
    split: TileRef[];
    /** Whether the tile limit stopped it. */
    capped: boolean;
}

/**
 * The zoom whose tiles are about as wide as the map: at most four of them hold it. Whatever the sources have: past
 * their last zoom a tile shows a part of the one above, and a tile much wider than the map would lie flat where the
 * Earth curves, kilometres under it.
 */
export function rootZoom(latitude: number, radius: number, minZoom: number): number {
    const z = Math.floor(Math.log2(tileMetres(latitude, 0) / Math.max(1, 2 * radius)));
    return Math.min(MAX_MAP_ZOOM, Math.max(0, minZoom, z));
}

/** The tiles of zoom `z` a map of `radius` metres round a place touches, by its square. */
export function rootTiles(latitude: number, longitude: number, radius: number, z: number): TileRef[] {
    const reach = radius / tileMetres(latitude, z);
    const cx = tileXOf(longitude, z), cy = tileYOf(latitude, z);
    const n = 2 ** z;
    const out: TileRef[] = [];
    const seen = new Set<number>();
    for (let y = Math.max(0, Math.floor(cy - reach)); y <= Math.min(n - 1, Math.floor(cy + reach)); y++) {
        for (let x = Math.floor(cx - reach); x <= Math.floor(cx + reach); x++) {
            const column = wrapTileX(x, z);
            const key = tileKey(z, column, y);
            if (!seen.has(key)) { seen.add(key); out.push({ z, x: column, y }); }
        }
    }
    return out;
}

/** The distance from `eye` to the box; 0 inside it. */
function boxDistance(eye: ArrayLike<number>, box: TileBox): number {
    let sum = 0;
    for (let a = 0; a < 3; a++) {
        const d = Math.max(box.min[a] - eye[a], 0, eye[a] - box.max[a]);
        sum += d * d;
    }
    return Math.sqrt(sum);
}

/** Whether any of the box lies within `radius` of the place, seen from above. */
function inReach(box: TileBox, radius: number): boolean {
    const dx = Math.max(box.min[0], 0, -box.max[0]), dz = Math.max(box.min[2], 0, -box.max[2]);
    return dx * dx + dz * dz <= radius * radius;
}

export function selectTiles(view: TileView, o: TileSelectOptions): TileSelection {
    const draw: TileRef[] = [], split: TileRef[] = [];
    let capped = false;
    const visible = (t: TileRef) => {
        const box = o.box(t.z, t.x, t.y);
        return inReach(box, o.radius) && view.inView(box);
    };
    const tooCoarse = (t: TileRef) => {
        if (t.z >= o.imageryZoom && t.z >= o.shapeZoom) return false;
        const box = o.box(t.z, t.x, t.y);
        // A metre there, in pixels.
        const scale = view.orthographic ? view.projScale : view.projScale / Math.max(1, boxDistance(view.eye, box));
        const width = Math.max(box.max[0] - box.min[0], box.max[2] - box.min[2]);
        if (t.z < o.imageryZoom && (width / o.texels) * scale > o.texelPixels) return true;
        return t.z < o.shapeZoom && (width / TILE_SEGMENTS) * scale > o.squarePixels;
    };
    // Level by level, so that when the limit is reached what is left out is detail, evenly, not a corner of the map.
    let level = rootTiles(o.latitude, o.longitude, o.radius, o.rootZoom).filter(visible);
    let count = level.length;
    while (level.length > 0) {
        const next: TileRef[] = [];
        for (const t of level) {
            if (!tooCoarse(t)) { draw.push(t); continue; }
            const children: TileRef[] = [];
            for (let i = 0; i < 4; i++) {
                const child = { z: t.z + 1, x: t.x * 2 + (i & 1), y: t.y * 2 + (i >> 1) };
                if (visible(child)) children.push(child);
            }
            if (count - 1 + children.length > o.maxTiles) { capped = true; draw.push(t); continue; }
            // Every part asked, not only up to the first that is not ready: each one asked for is built.
            let ready = true;
            for (const c of children) if (!o.ready(c.z, c.x, c.y)) ready = false;
            if (!ready) { draw.push(t); continue; }
            split.push(t);
            count += children.length - 1;
            next.push(...children);
        }
        level = next;
    }
    return { draw, split, capped };
}
