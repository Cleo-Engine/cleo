// Map tiles on their way in. A TileLayer holds the tiles of one source (on one day); a TileLoader reads the ones a view
// wants, the most wanted first, a few at once, and gives up on the ones the view has moved away from.
//
// What a service answers for a tile it does not have differs: a 404, a 204, an error page. All of them mean the same
// here: there is none, the tile above it is drawn in its place, and it is not asked for again. Only what may pass (no
// connection, a busy server) is asked for again, less and less often.

import { mapSourceHasTile, mapTileUrl, type MapSourceDef } from "./sources";
import { tileKey } from "./select";

export type TileState = 'waiting' | 'loading' | 'ready' | 'missing';

export interface MapTile<T> {
    readonly z: number;
    readonly x: number;
    readonly y: number;
    state: TileState;
    content: T | null;
    bytes: number;
    /** The frame it was last drawn or wanted, and how much it was wanted then (lower: sooner). */
    used: number;
    priority: number;
    tries: number;
    retryAt: number;
    abort: AbortController | null;
}

/** A tile found for another below it: which, and the part of it (0..1 from its north-west corner) that one covers. */
export interface FoundTile<T> { tile: MapTile<T>; u: number; v: number; span: number }

export interface TileContent<T> { content: T; bytes: number }

/** Reads a tile's file. Null: the service has none there. Throws what may pass, to be tried again. */
export type TileReader = (url: string, signal: AbortSignal) => Promise<Blob | null>;

/** What another try may mend: no connection, or a server that is busy. `after`: the seconds it asked us to wait. */
export class TileReadError extends Error {
    constructor(message: string, public readonly after = 0) { super(message); }
}

/**
 * What to ask for to read `url`. A web address, or a path beside the application, is asked for as it is. A folder on
 * this computer (`file:///D:/tiles/…`, or as Windows writes it, `D:\tiles\…`) is one a page may not read: the desktop
 * application reads it for its own page, tiles alone (applications/app-kit/desktop/appProtocol.js).
 */
export function tileAddress(url: string): string {
    const windows = /^([a-z]:)[\\/]+(.*)$/i.exec(url);
    const path = windows ? `${windows[1]}/${windows[2].split(/[\\/]+/).map(encodeURIComponent).join('/')}` : /^file:\/*(.*)$/i.exec(url)?.[1];
    if (path === undefined) return url;
    if (globalThis.location?.protocol !== 'app:') throw new Error('a folder on this computer opens in a desktop application only');
    return new URL(`/cleo-disk/${path}`, globalThis.location.href).href;
}

/** The usual reader: a request to the address. */
export const fetchTile: TileReader = async (url, signal) => {
    const response = await fetch(tileAddress(url), { signal });
    if (response.status === 200) {
        const blob = await response.blob();
        // A page saying "not found" with a 200, or nothing: no tile.
        return blob.size > 0 && !/^text\/|json|xml/i.test(blob.type) ? blob : null;
    }
    if (response.status === 408 || response.status === 429 || response.status >= 500)
        throw new TileReadError(`the server answered ${response.status}`, Number(response.headers.get('Retry-After')) || 0);
    return null;
};

export class TileLayer<T> {
    public readonly tiles = new Map<number, MapTile<T>>();
    /** Tiles that came, and that could not be had: a source none of whose tiles come is a wrong address. */
    public arrived = 0;
    public missed = 0;
    /** Why the last tile that failed did. */
    public problem: string | null = null;
    /** Goes up as a tile comes or turns out missing. */
    public version = 0;

    constructor(public readonly source: MapSourceDef, public readonly date: string,
                public readonly decode: (file: Blob) => Promise<TileContent<T>>,
                public readonly free: (content: T) => void) {}

    public tile(z: number, x: number, y: number): MapTile<T> {
        const key = tileKey(z, x, y);
        let tile = this.tiles.get(key);
        if (!tile) {
            tile = {
                z, x, y, state: mapSourceHasTile(this.source, z, x, y) ? 'waiting' : 'missing',
                content: null, bytes: 0, used: -1, priority: 0, tries: 0, retryAt: 0, abort: null,
            };
            this.tiles.set(key, tile);
        }
        return tile;
    }

    /** The nearest tile that has come, at `z`/`x`/`y` or above it, and the part of it that covers it. */
    public find(z: number, x: number, y: number, usable: (content: T) => boolean = () => true): FoundTile<T> | null {
        for (let up = Math.max(0, z - this.source.maxZoom); z - up >= this.source.minZoom; up++) {
            const n = 2 ** up;
            const px = Math.floor(x / n), py = Math.floor(y / n);
            const tile = this.tiles.get(tileKey(z - up, px, py));
            if (tile && tile.state === 'ready' && usable(tile.content!)) return { tile, u: x / n - px, v: y / n - py, span: 1 / n };
        }
        return null;
    }

    /** Whether nothing more is coming for `z`/`x`/`y`: its tile came, or it and what is above it are known to be missing. */
    public settled(z: number, x: number, y: number): boolean {
        for (let up = Math.max(0, z - this.source.maxZoom); z - up >= this.source.minZoom; up++) {
            const n = 2 ** up;
            const px = Math.floor(x / n), py = Math.floor(y / n);
            const tile = this.tiles.get(tileKey(z - up, px, py));
            if (tile ? tile.state !== 'missing' : mapSourceHasTile(this.source, z - up, px, py)) return tile?.state === 'ready';
        }
        return true;
    }

    public get bytes(): number {
        let sum = 0;
        for (const t of this.tiles.values()) sum += t.bytes;
        return sum;
    }

    /** Let go of one tile's content: it is read again when it is wanted again. */
    public drop(tile: MapTile<T>): void {
        if (tile.content !== null) this.free(tile.content);
        tile.content = null;
        tile.bytes = 0;
        this.tiles.delete(tileKey(tile.z, tile.x, tile.y));
    }

    public dispose(): void {
        for (const t of this.tiles.values()) {
            t.abort?.abort();
            t.abort = null;
            if (t.content !== null) this.free(t.content);
            t.content = null;
        }
        this.tiles.clear();
    }
}

export interface TileWant { layer: TileLayer<any>; z: number; x: number; y: number; priority: number }

/** Reads at once. Services share a connection between them; past this a server only queues them. */
const READS_AT_ONCE = 12;
/** Frames a read goes on after its tile was last wanted: a camera that sways does not start it over. */
const KEEP_READING_FRAMES = 30;
const MAX_TRIES = 6;
/** How long a tile that failed every try is taken for missing, before it is tried once more: a line that was down for the night. */
const TRY_AGAIN_MS = 5 * 60_000;

export class TileLoader {
    private readonly _loading = new Set<{ layer: TileLayer<any>; tile: MapTile<any> }>();
    /** Tiles given up on for now, the longest ago first. */
    private _failed: { layer: TileLayer<any>; tile: MapTile<any> }[] = [];

    constructor(private readonly _read: TileReader = fetchTile, private readonly _now: () => number = () => Date.now()) {}

    /** Reads under way. */
    public get loading(): number { return this._loading.size; }

    /** Take this frame's wants: start the most wanted that are not here, stop the ones no longer wanted. Returns how many are still to come. */
    public update(wants: readonly TileWant[], frame: number): number {
        const start: { layer: TileLayer<any>; tile: MapTile<any> }[] = [];
        const now = this._now();
        let missing = 0;
        while (this._failed.length > 0 && this._failed[0].tile.retryAt <= now) {
            const { layer, tile } = this._failed.shift()!;
            if (tile.state === 'missing') { tile.state = 'waiting'; layer.version++; }
        }
        for (const w of wants) {
            const tile = w.layer.tile(w.z, w.x, w.y);
            if (tile.used !== frame) { tile.used = frame; tile.priority = w.priority; }
            else tile.priority = Math.min(tile.priority, w.priority);
            if (tile.state === 'waiting' || tile.state === 'loading') missing++;
            if (tile.state === 'waiting' && tile.retryAt <= now) start.push({ layer: w.layer, tile });
        }
        for (const read of this._loading) {
            if (frame - read.tile.used <= KEEP_READING_FRAMES) continue;
            read.tile.abort?.abort();
        }
        if (this._loading.size < READS_AT_ONCE && start.length > 0) {
            start.sort((a, b) => a.tile.priority - b.tile.priority);
            for (const s of start) {
                if (this._loading.size >= READS_AT_ONCE) break;
                if (s.tile.state === 'waiting') void this._load(s.layer, s.tile);
            }
        }
        return missing;
    }

    /** Let go of the tiles longest out of use until `layers` hold at most `budget` bytes. What this frame uses stays. */
    public evict(layers: readonly TileLayer<any>[], budget: number, frame: number): void {
        let bytes = 0;
        for (const l of layers) bytes += l.bytes;
        if (bytes <= budget) return;
        const old: { layer: TileLayer<any>; tile: MapTile<any> }[] = [];
        for (const layer of layers) for (const tile of layer.tiles.values()) if (tile.state === 'ready' && tile.used < frame) old.push({ layer, tile });
        old.sort((a, b) => a.tile.used - b.tile.used);
        for (const o of old) {
            if (bytes <= budget) return;
            bytes -= o.tile.bytes;
            o.layer.drop(o.tile);
        }
    }

    private async _load(layer: TileLayer<any>, tile: MapTile<any>): Promise<void> {
        const read = { layer, tile };
        const abort = new AbortController();
        tile.state = 'loading';
        tile.abort = abort;
        this._loading.add(read);
        try {
            const file = await this._read(mapTileUrl(layer.source, tile.z, tile.x, tile.y, layer.date), abort.signal);
            const made = file && !abort.signal.aborted ? await layer.decode(file) : null;
            if (abort.signal.aborted) {
                if (made) layer.free(made.content);
                tile.state = 'waiting';
                return;
            }
            if (made) {
                tile.content = made.content;
                tile.bytes = made.bytes;
                tile.state = 'ready';
                layer.arrived++;
            } else {
                tile.state = 'missing';
                layer.missed++;
            }
            layer.version++;
        } catch (error) {
            tile.state = 'waiting';
            if (abort.signal.aborted) return;
            layer.problem = error instanceof Error ? error.message : String(error);
            tile.tries++;
            if (tile.tries >= MAX_TRIES) {
                tile.state = 'missing';
                tile.retryAt = this._now() + TRY_AGAIN_MS;
                this._failed.push(read);
                layer.missed++;
                layer.version++;
                return;
            }
            const wait = error instanceof TileReadError && error.after > 0 ? error.after : 2 ** tile.tries;
            tile.retryAt = this._now() + Math.min(120, wait) * 1000;
        } finally {
            tile.abort = null;
            this._loading.delete(read);
        }
    }
}
