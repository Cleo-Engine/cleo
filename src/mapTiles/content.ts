// What one Map Tiles node holds: the tiles of its sources, the surfaces they lie on, and each frame's choice of them.
//
// Three layers of tiles: the pictures, a second layer of pictures over them, and the heights. A tile on screen takes from
// each the nearest one that has come, its own or one above it, so the map is whole from the first few tiles on and only
// sharpens. Its surface is a grid of 32 squares a side, so a terrain tile of 512 pixels serves the tiles four zooms below
// it: a view needs few of them.
//
// When a source or its day changes, the new layer is read behind the one on screen and takes its place once everything
// the view needs of it is here.

import { MapFrame, tileMetres, tileXOf, tileYOf, longitudeOf, latitudeOf, type MapPosition } from "./geo";
import { decodePicture, decodeTerrain, freePicture, type TilePicture } from "./decode";
import { sampleHeight, type HeightTile } from "./heights";
import { TileLayer, TileLoader, type FoundTile, type TileContent, type TileReader, type TileWant } from "./loader";
import { buildTileMesh, raycastTile, standingHeight, TILE_SEGMENTS, type TileHeights, type TileMesh } from "./mesh";
import { rootZoom, selectTiles, tileKey, type TileBox, type TileRef, type TileView } from "./select";
import type { MapSourceDef } from "./sources";

/** Something on the GPU, made by the render pass for a tile and let go of with it. */
export interface GpuPart { free(): void }

/** A picture tile's content: the picture until the render pass has uploaded it, then its texture. */
export interface PictureTile {
    picture: TilePicture | null;
    texture: GpuPart | null;
}

/** A tile's surface, and its vertex buffer once the render pass made it. */
export interface TileSurface {
    mesh: TileMesh;
    /** The heights it was built from. */
    from: HeightTile | null;
    buffer: GpuPart | null;
    used: number;
}

export interface DrawnTile {
    ref: TileRef;
    surface: TileSurface;
    /** Its pictures; null: none there. */
    base: FoundTile<PictureTile> | null;
    overlay: FoundTile<PictureTile> | null;
}

export interface MapSettings {
    latitude: number;
    longitude: number;
    /** What the origin's height stands for (metres above sea level); null: the ground there. */
    height: number | null;
    radius: number;
    imagery: MapSourceDef | null;
    overlay: MapSourceDef | null;
    terrain: MapSourceDef | null;
    /** The day dated sources are asked for. */
    date: string;
    exaggeration: number;
    detail: number;
    maxZoom: number;
    /** Bytes of pictures kept on the GPU. */
    budget: number;
}

/** A texel covers at most this many pixels at Detail 1, and past the pictures' last zoom a grid square this many. */
const TEXEL_PIXELS = 1.5;
const SQUARE_PIXELS = 24;
/** The same without pictures: the relief is all there is to see. */
const BARE_SQUARE_PIXELS = 10;
/** Surfaces built a frame: for tiles about to be drawn, and again for tiles whose heights got better. */
const SURFACES_PER_FRAME = 24;
const REBUILDS_PER_FRAME = 8;
/** Surfaces kept past the drawn ones, for a view that turns back. */
const SURFACES_KEPT = 1024;
/** Bytes of heights kept. */
const HEIGHTS_BUDGET = 96 << 20;
/** The share of the budget one view may draw: the rest keeps what it drew before, and the tiles above. */
const DRAWN_SHARE = 0.75;
/** A new layer takes over after this long even while tiles of it are still to come (a view that never rests). */
const SWAP_AFTER_MS = 10_000;
/** The zoom the ground under the place is read at: a few metres a pixel, and most of the world has it. */
const GROUND_ZOOM = 14;

/** One of the map's layers: what is drawn, and what is being read to take its place. */
class LayerSlot<T> {
    public layer: TileLayer<T> | null = null;
    public next: TileLayer<T> | null = null;
    private _since = 0;

    constructor(private readonly _decode: (source: MapSourceDef) => (file: Blob) => Promise<TileContent<T>>,
                private readonly _free: (content: T) => void) {}

    /** Hold `source` on `date`. */
    public follow(source: MapSourceDef | null, date: string, now: number): void {
        const day = source?.url.includes('{date}') ? date : '';
        const same = (l: TileLayer<T> | null) => !!l && !!source && l.date === day && sameSource(l.source, source);
        if (!source || !source.url) { this.clear(); return; }
        if (same(this.layer)) { this.next?.dispose(); this.next = null; return; }
        if (same(this.next)) return;
        const made = new TileLayer<T>(source, day, this._decode(source), this._free);
        this.next?.dispose();
        this.next = null;
        if (this.layer && this.layer.arrived > 0) { this.next = made; this._since = now; }
        else { this.layer?.dispose(); this.layer = made; }
    }

    /** Put the new layer in once `settled`, or once it has taken too long and has something to show. */
    public swap(settled: boolean, now: number): void {
        const next = this.next;
        if (!next || !(settled || (now - this._since > SWAP_AFTER_MS && next.arrived > 0))) return;
        this.layer?.dispose();
        this.layer = next;
        this.next = null;
    }

    /** What is drawn and what is coming. */
    public get layers(): TileLayer<T>[] { return [this.layer, this.next].filter((l): l is TileLayer<T> => !!l); }

    public clear(): void {
        this.layer?.dispose();
        this.next?.dispose();
        this.layer = this.next = null;
    }
}

const sameSource = (a: MapSourceDef, b: MapSourceDef) => a === b || JSON.stringify(a) === JSON.stringify(b);

const freePictureTile = (tile: PictureTile) => {
    if (tile.picture) freePicture(tile.picture);
    tile.picture = null;
    tile.texture?.free();
    tile.texture = null;
};
const uploaded = (tile: PictureTile) => tile.texture !== null;

export class MapContent {
    /** Pictures that came and wait for the render pass to upload them. */
    private _arrivals: PictureTile[] = [];
    private readonly _decodePicture = () => async (file: Blob): Promise<TileContent<PictureTile>> => {
        const { content, bytes } = await decodePicture(file);
        const tile: PictureTile = { picture: content, texture: null };
        this._arrivals.push(tile);
        return { content: tile, bytes };
    };
    private readonly _base = new LayerSlot<PictureTile>(this._decodePicture, freePictureTile);
    private readonly _overlay = new LayerSlot<PictureTile>(this._decodePicture, freePictureTile);
    private readonly _terrain = new LayerSlot<HeightTile>(source => decodeTerrain(source.heights), () => {});
    private readonly _surfaces = new Map<number, TileSurface>();
    private readonly _loader: TileLoader;
    private _frame: MapFrame | null = null;
    private _exaggeration = 1;
    private _drawn: DrawnTile[] = [];
    private _toCome = 0;
    private _capped = false;
    /** The frame being chosen for. */
    private _at = 0;

    constructor(read?: TileReader, private readonly _now: () => number = () => Date.now()) {
        this._loader = new TileLoader(read, _now);
    }

    /** The tiles the last {@link choose} drew. */
    public get drawn(): readonly DrawnTile[] { return this._drawn; }
    /** Tiles the last view wants that are still to come. */
    public get toCome(): number { return this._toCome; }
    /** Whether the memory budget kept the last view from drawing all the detail it would. */
    public get capped(): boolean { return this._capped; }
    /** The metres round the place, once its height is known. */
    public get frame(): MapFrame | null { return this._frame; }
    /** Bytes of pictures held. */
    public get pictureBytes(): number { return [...this._base.layers, ...this._overlay.layers].reduce((sum, l) => sum + l.bytes, 0); }

    /** The sources whose tiles are on screen. */
    public get sources(): MapSourceDef[] {
        const out: MapSourceDef[] = [];
        if (this._drawn.length === 0) return out;
        for (const layer of [this._base.layer, this._overlay.layer, this._terrain.layer]) if (layer && layer.arrived > 0) out.push(layer.source);
        return out;
    }

    /** What keeps a source's tiles from showing, for the one who set it; null while all is well. */
    public get problem(): string | null {
        for (const slot of [this._base, this._overlay, this._terrain] as LayerSlot<unknown>[]) {
            const layer = slot.next ?? slot.layer;
            if (!layer || layer.arrived > 0) continue;
            if (layer.problem) return `${layer.source.name}: ${layer.problem}`;
            if (layer.missed > 0) return `${layer.source.name}: no tile here${layer.date ? ` for ${layer.date}` : ''}`;
        }
        return null;
    }

    /** The next `count` pictures to upload, oldest first: the render pass gives each its texture. */
    public takeArrivals(count: number): PictureTile[] {
        // One let go of while it waited has no picture any more.
        this._arrivals = this._arrivals.filter(t => t.picture !== null);
        return this._arrivals.splice(0, Math.max(0, count));
    }

    /** Choose the tiles `view` draws and ask for what they lack. Returns the tiles to draw. */
    public choose(settings: MapSettings, view: TileView, frame: number): readonly DrawnTile[] {
        const now = this._now();
        this._at = frame;
        this._base.follow(settings.imagery, settings.date, now);
        this._overlay.follow(settings.overlay, settings.date, now);
        this._terrain.follow(settings.terrain, settings.date, now);
        const wants: TileWant[] = [];
        if (!this._place(settings, wants)) {
            this._drawn = [];
            this._toCome = this._loader.update(wants, frame);
            return this._drawn;
        }

        const base = this._base.layer, overlay = this._overlay.layer, terrain = this._terrain.layer;
        const deepest = (l: TileLayer<unknown> | null) => (l ? l.source.maxZoom : 0);
        const imageryZoom = Math.min(settings.maxZoom, Math.max(deepest(base), deepest(overlay)));
        const shapeZoom = Math.min(settings.maxZoom, terrain ? terrain.source.maxZoom + shapeShift(terrain.source) : 0);
        const texels = Math.max(base?.source.tileSize ?? 256, overlay?.source.tileSize ?? 256);
        const root = rootZoom(settings.latitude, settings.radius, base?.source.minZoom ?? 0);
        const layersDrawn = Math.max(1, (base ? 1 : 0) + (overlay ? 1 : 0));
        const maxTiles = Math.min(1024, Math.max(32, Math.floor((settings.budget * DRAWN_SHARE) / (((texels * texels * 16) / 3) * layersDrawn))));
        let builds = SURFACES_PER_FRAME;
        const selection = selectTiles(view, {
            latitude: settings.latitude, longitude: settings.longitude, radius: settings.radius,
            rootZoom: root, imageryZoom, shapeZoom, texels, maxTiles,
            texelPixels: TEXEL_PIXELS / Math.max(0.1, settings.detail), squarePixels: (base || overlay ? SQUARE_PIXELS : BARE_SQUARE_PIXELS) / Math.max(0.1, settings.detail),
            box: (z, x, y) => this._box(z, x, y),
            ready: (z, x, y) => {
                if (this._surfaces.has(tileKey(z, x, y))) return true;
                if (builds <= 0) return false;
                builds--;
                this._build(z, x, y);
                return true;
            },
        });
        this._capped = selection.capped;

        // What the tiles on screen want first is whatever covers the map at all; then heights, then their own pictures;
        // last the pictures of the tiles above, for when the view backs away.
        const reach = 2 * settings.radius;
        const ask = (t: TileRef, leaf: boolean) => {
            const near = Math.min(0.99, distance(view.eye, this._box(t.z, t.x, t.y)) / reach);
            const priority = t.z <= root + 1 ? t.z - root : leaf ? 100 + near : 200 + t.z;
            for (const [slot, later] of [[this._base, 0], [this._overlay, 1]] as const) {
                for (const layer of slot.layers) wantTile(wants, layer, t, t.z, priority + later + (layer === slot.next ? 2 : 0));
            }
            for (const layer of this._terrain.layers) wantTile(wants, layer, t, heightZoom(layer.source, t.z), 50 + near + (layer === this._terrain.next ? 2 : 0));
        };
        for (const t of selection.draw) ask(t, true);
        for (const t of selection.split) ask(t, false);
        this._toCome = this._loader.update(wants, frame);
        for (const slot of [this._base, this._overlay, this._terrain] as LayerSlot<unknown>[]) {
            const next = slot.next;
            if (!next) continue;
            slot.swap(this._arrivals.length === 0 && selection.draw.every(t => {
                const z = slot === this._terrain as LayerSlot<unknown> ? heightZoom(next.source, t.z) : t.z;
                return next.settled(z, Math.floor(t.x / 2 ** (t.z - z)), Math.floor(t.y / 2 ** (t.z - z)));
            }), now);
        }

        let rebuilds = REBUILDS_PER_FRAME;
        const drawn: DrawnTile[] = [];
        for (const t of selection.draw) {
            const key = tileKey(t.z, t.x, t.y);
            let surface = this._surfaces.get(key);
            if (surface && rebuilds > 0 && this._outdated(t, surface)) { rebuilds--; surface = undefined; }
            surface ??= this._build(t.z, t.x, t.y);
            surface.used = frame;
            const found = {
                base: this._base.layer?.find(t.z, t.x, t.y, uploaded) ?? null,
                overlay: this._overlay.layer?.find(t.z, t.x, t.y, uploaded) ?? null,
            };
            for (const f of [found.base, found.overlay]) if (f) f.tile.used = frame;
            // Nothing to show there yet, but something is on its way, or here and not uploaded: a moment away.
            const layer = this._base.layer;
            if (layer && !found.base && (!layer.settled(t.z, t.x, t.y) || layer.find(t.z, t.x, t.y))) continue;
            drawn.push({ ref: t, surface, ...found });
        }
        this._drawn = drawn;
        this._loader.evict([...this._base.layers, ...this._overlay.layers], settings.budget, frame);
        this._loader.evict(this._terrain.layers, HEIGHTS_BUDGET, frame);
        this._trimSurfaces(frame);
        return drawn;
    }

    /** The ground's height at a place, metres above sea level, from the best heights read there; null before any. */
    public heightAt(latitude: number, longitude: number): number | null {
        const layer = this._terrain.layer;
        if (!layer) return null;
        const z = layer.source.maxZoom;
        const x = tileXOf(longitude, z), y = tileYOf(latitude, z);
        const column = ((Math.floor(x) % 2 ** z) + 2 ** z) % 2 ** z, row = Math.min(2 ** z - 1, Math.floor(y));
        const found = layer.find(z, column, row);
        return found ? sampleHeight(found.tile.content!, found.u + (x - Math.floor(x)) * found.span, found.v + (y - row) * found.span) : null;
    }

    /** Where a place is in the map's frame, `height` in metres above sea level (null: on the ground). Null before the map has a frame. */
    public toLocal(latitude: number, longitude: number, height: number | null): [number, number, number] | null {
        if (!this._frame) return null;
        const h = height ?? this.heightAt(latitude, longitude) ?? 0;
        const out = [0, 0, 0];
        this._frame.toLocal(latitude, longitude, standingHeight(h, this._frame.height, this._exaggeration), out);
        return out as [number, number, number];
    }

    /** The place at a point of the map's frame. */
    public toMap(x: number, y: number, z: number): MapPosition | null {
        if (!this._frame) return null;
        const at = this._frame.toMap(x, y, z);
        const e = this._exaggeration;
        return { ...at, height: e > 0 ? this._frame.height + (at.height - this._frame.height) / e : this._frame.height };
    }

    /** Where a ray (`dir` a unit vector) first meets the drawn ground, as a distance along it. */
    public raycast(origin: ArrayLike<number>, dir: ArrayLike<number>, maxT: number, radius: number): number | null {
        let best: number | null = null;
        for (const t of this._drawn) {
            const at = raycastTile(t.surface.mesh, origin, dir, best ?? maxT);
            if (at === null) continue;
            // Past the map's edge there is a surface but nothing drawn on it.
            if (Math.hypot(origin[0] + dir[0] * at, origin[2] + dir[2] * at) > radius) continue;
            best = at;
        }
        return best;
    }

    /** Stop reading, and let go of every tile and surface: what is drawn next is read again. */
    public release(): void {
        this._base.clear();
        this._overlay.clear();
        this._terrain.clear();
        this._clearSurfaces();
        this._arrivals = [];
        this._frame = null;
        this._drawn = [];
        this._toCome = 0;
    }

    // ---------------------------------------------------------------------------------------------

    /** The frame of the settings' place: false until the height of the ground there is known, when it is what is wanted. */
    private _place(s: MapSettings, wants: TileWant[]): boolean {
        let height = s.height;
        if (height === null) {
            const layer = this._terrain.layer;
            height = 0;
            if (layer) {
                const z = Math.min(GROUND_ZOOM, layer.source.maxZoom);
                const tx = tileXOf(s.longitude, z), ty = tileYOf(s.latitude, z);
                const x = ((Math.floor(tx) % 2 ** z) + 2 ** z) % 2 ** z, y = Math.min(2 ** z - 1, Math.floor(ty));
                // This tile, or the ones above it as it turns out they are the best there is.
                let ask = z;
                while (ask > layer.source.minZoom && layer.tile(ask, x >> (z - ask), y >> (z - ask)).state === 'missing') ask--;
                wants.push({ layer, z: ask, x: x >> (z - ask), y: y >> (z - ask), priority: -1 });
                const found = layer.find(ask, x >> (z - ask), y >> (z - ask));
                const tile = layer.tile(ask, x >> (z - ask), y >> (z - ask));
                if (found && found.tile === tile) {
                    const u = (tx - Math.floor(tx) + (x % 2 ** (z - ask))) / 2 ** (z - ask), v = (ty - y + (y % 2 ** (z - ask))) / 2 ** (z - ask);
                    height = sampleHeight(tile.content!, u, v);
                } else if (tile.state !== 'missing' && tile.tries === 0) {
                    // On its way. Should it fail, the map is drawn at sea level rather than not at all.
                    if (this._frame === null || this._frame.latitude !== s.latitude || this._frame.longitude !== s.longitude) return false;
                    height = this._frame.height;
                }
            }
        }
        const f = this._frame;
        if (!f || f.latitude !== s.latitude || f.longitude !== s.longitude || f.height !== height || this._exaggeration !== s.exaggeration) {
            this._frame = new MapFrame(s.latitude, s.longitude, height);
            this._exaggeration = s.exaggeration;
            this._clearSurfaces();
        }
        return true;
    }

    /** The best heights here for tile `z`/`x`/`y`: the terrain tile its grid is as fine as, or the nearest above it. */
    private _heights(z: number, x: number, y: number): TileHeights | null {
        const layer = this._terrain.layer;
        if (!layer) return null;
        const zoom = heightZoom(layer.source, z);
        const n = 2 ** (z - zoom);
        const px = Math.floor(x / n), py = Math.floor(y / n);
        const found = layer.find(zoom, px, py);
        if (!found) return null;
        found.tile.used = this._at;
        return { tile: found.tile.content!, u: found.u + (x / n - px) * found.span, v: found.v + (y / n - py) * found.span, span: found.span / n };
    }

    /** Whether better heights than the surface's have come. */
    private _outdated(t: TileRef, surface: TileSurface): boolean {
        const best = this._heights(t.z, t.x, t.y);
        return (best?.tile ?? null) !== surface.from && (!!best || !this._terrain.layer);
    }

    private _build(z: number, x: number, y: number): TileSurface {
        const key = tileKey(z, x, y);
        const heights = this._heights(z, x, y);
        const middle = latitudeOf(y + 0.5, z);
        const mesh = buildTileMesh(this._frame!, z, x, y, heights, this._frame!.height, this._exaggeration, tileMetres(middle, z));
        this._surfaces.get(key)?.buffer?.free();
        const surface: TileSurface = { mesh, from: heights?.tile ?? null, buffer: null, used: this._at };
        this._surfaces.set(key, surface);
        return surface;
    }

    /** Tile `z`/`x`/`y`'s box in the frame: its surface's, or, before it has one, where its heights can be. */
    private _box(z: number, x: number, y: number): TileBox {
        const surface = this._surfaces.get(tileKey(z, x, y));
        if (surface) return surface.mesh;
        const frame = this._frame!;
        const best = this._heights(z, x, y)?.tile;
        const low = standingHeight(best?.min ?? 0, frame.height, this._exaggeration), high = standingHeight(best?.max ?? 0, frame.height, this._exaggeration);
        const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity], p = [0, 0, 0];
        for (let i = 0; i < 9; i++) {
            const latitude = latitudeOf(y + ((i / 3) | 0) / 2, z), longitude = longitudeOf(x + (i % 3) / 2, z);
            for (const h of [low, high]) {
                frame.toLocal(latitude, longitude, h, p);
                for (let a = 0; a < 3; a++) { min[a] = Math.min(min[a], p[a]); max[a] = Math.max(max[a], p[a]); }
            }
        }
        return { min, max };
    }

    private _clearSurfaces(): void {
        for (const s of this._surfaces.values()) s.buffer?.free();
        this._surfaces.clear();
    }

    private _trimSurfaces(frame: number): void {
        if (this._surfaces.size <= SURFACES_KEPT) return;
        const old = [...this._surfaces].filter(([, s]) => s.used < frame).sort((a, b) => a[1].used - b[1].used);
        for (const [key, s] of old) {
            if (this._surfaces.size <= SURFACES_KEPT) return;
            s.buffer?.free();
            this._surfaces.delete(key);
        }
    }
}

/** Zooms between a tile and the terrain tile whose pixels its grid is as fine as. */
function shapeShift(source: MapSourceDef): number {
    return Math.round(Math.log2(source.tileSize / TILE_SEGMENTS));
}

/** The zoom of the source's tiles that zoom `z` stands on: as fine as its grid, never deeper than itself. */
function heightZoom(source: MapSourceDef, z: number): number {
    return Math.max(0, Math.min(z, Math.max(source.minZoom, z - shapeShift(source))));
}

/** Ask for `layer`'s tile at `zoom` (or its last, or its first) that covers `t`, unless `t` is above all of them. */
function wantTile(wants: TileWant[], layer: TileLayer<any>, t: TileRef, zoom: number, priority: number): void {
    const z = Math.min(layer.source.maxZoom, Math.max(layer.source.minZoom, zoom, 0));
    if (z > t.z) return;
    // Known to be missing: the nearest above it that may not be.
    for (let at = z; at >= layer.source.minZoom; at--) {
        const n = 2 ** (t.z - at);
        const x = Math.floor(t.x / n), y = Math.floor(t.y / n);
        if (layer.tiles.get(tileKey(at, x, y))?.state === 'missing') continue;
        wants.push({ layer, z: at, x, y, priority });
        return;
    }
}

function distance(eye: ArrayLike<number>, box: TileBox): number {
    let sum = 0;
    for (let a = 0; a < 3; a++) {
        const d = Math.max(box.min[a] - eye[a], 0, eye[a] - box.max[a]);
        sum += d * d;
    }
    return Math.sqrt(sum);
}
